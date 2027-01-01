"""Trigger-driven SMS notifications — the engine behind the
Communications and Communication Settings pages.

`CommunicationTemplate` rows bind a message to a trigger (CHECKOUT /
DELIVERY / STOCK / REPORT) plus an optional event qualifier (DELIVERED
under DELIVERY, LOW under STOCK… — "" matches every event). Only
ACTIVE templates send; every attempt lands on `CommunicationLog` with
its status, which is what the Communications page lists.

The gateway is configured in the POS defaults `apis` group — the same
block the Settings modal's "API keys" tab edits (`sms_provider`,
`sms_username`, `sms_api_key`, `sms_sender_id`, `sms_api_url` for a
custom gateway). Sends run on a daemon thread after the triggering
transaction commits, so a till checkout never waits on the SMS
provider, and a gateway hiccup can never break a sale.
"""

import base64
import datetime
import json
import logging
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from decimal import Decimal

from django.db import connections, transaction
from django.db.models import (
    Case,
    CharField,
    DecimalField,
    Q,
    Sum,
    Value,
    When,
)
from django.db.models.functions import Coalesce
from django.utils import timezone

from inventory.utils import normalize_phone

from .models import (
    Branch,
    CommunicationLog,
    CommunicationTemplate,
    Delivery,
    Sale,
    TillSession,
    pos_defaults,
    sale_kinds_q,
)
from .portal import portal_url

logger = logging.getLogger(__name__)

Trigger = CommunicationTemplate.Trigger
TplStatus = CommunicationTemplate.Status
LogStatus = CommunicationLog.Status

# The sub-events each trigger fires — "" means "every event under the
# trigger". Mirrored to the settings UI through the templates endpoint's
# `meta` block (dropdown + per-trigger placeholder hints).
TRIGGER_META = {
    Trigger.CHECKOUT: {
        "label": "Checkout",
        "hint": "When a sale is completed at the till.",
        "client": True,
        "events": {
            "": "Every checkout",
            "SALE": "Sale",
            "CREDIT": "Credit sale",
            "GIFT": "Gift",
        },
        "placeholders": [
            "client", "receipt", "kind", "items", "total", "paid",
            "balance", "payment", "portal", "branch", "company",
            "date", "time", "served_by",
        ],
    },
    Trigger.DELIVERY: {
        "label": "Delivery",
        "hint": "When a dispatched order moves status.",
        "client": True,
        "events": {
            "": "Every delivery update",
            "DISPATCHED": "Delivery booked",
            "EN_ROUTE": "On the way",
            "DELIVERED": "Delivered",
            "CANCELLED": "Cancelled",
        },
        "placeholders": [
            "client", "receipt", "items", "total", "paid", "balance",
            "portal", "address", "rider", "eta", "status", "branch",
            "company", "date", "time",
        ],
    },
    Trigger.STOCK: {
        "label": "Stock",
        "hint": "When stock is received, issued or runs low.",
        "client": False,
        "events": {
            "": "Every stock event",
            "IN": "Stock received",
            "OUT": "Stock issued",
            "TRADE": "Trade out",
            "TRANSFER": "Stock transferred",
            "LOW": "Low stock alert",
        },
        "placeholders": [
            "items", "action", "reason", "branch", "company", "date",
            "time", "served_by",
        ],
    },
    Trigger.REPORT: {
        "label": "Report",
        "hint": "When a till session closes — the end-of-day summary.",
        "client": False,
        "events": {
            "": "Every report",
            "TILL_CLOSE": "Till closed (daily report)",
        },
        "placeholders": [
            "branch", "company", "date", "time", "collected",
            "sales_collected", "pending", "credits", "gifts",
            "total_sales", "expenses", "stock_bought", "sales",
            "expected", "counted", "variance", "closed_by",
        ],
    },
    # Manual sends never fire — these rows are the Compose popup's
    # drafts, and `event` carries the client group they were written
    # for ("" reads as "any group").
    Trigger.MANUAL: {
        "label": "Manual send",
        "hint": "Drafts the Communications page's Compose popup offers "
        "— they only send when a staff member broadcasts them.",
        "client": True,
        "events": {
            "": "Any client group",
            "SALE": "Sales clients",
            "CREDIT": "Credit clients",
            "QUOTATION": "Quotation clients",
            "GIFT": "Gift clients",
        },
        "placeholders": [
            "client", "receipts", "total", "balance", "days", "item",
            "offers", "portal", "company", "date", "time",
        ],
    },
}

STOCK_EVENT = {
    "STOCK_IN": "IN",
    "STOCK_OUT": "OUT",
    "TRADE_OUT": "TRADE",
    "TRADE_IN": "TRADE",
    "TRANSFER": "TRANSFER",
    "TRANSFER_IN": "TRANSFER",
    "PRODUCED": "PRODUCED",
}

_DELIVERY_STATUS_WORDS = {
    "DISPATCHED": "booked for delivery",
    "EN_ROUTE": "on the way",
    "DELIVERED": "delivered",
    "CANCELLED": "cancelled",
}

_STOCK_ACTION_WORDS = {
    "IN": "received into stock",
    "OUT": "issued out of stock",
    "TRADE": "traded out",
    "TRANSFER": "transferred",
    "LOW": "below alert level",
}


def _money(value):
    try:
        return f"{Decimal(str(value or 0)):,.2f}"
    except Exception:
        return "0.00"


def _fmt_date(dt):
    return timezone.localtime(dt).strftime("%d %b %Y") if dt else ""


def _fmt_time(dt):
    return timezone.localtime(dt).strftime("%H:%M") if dt else ""


def _fmt_eta(seconds):
    """'about 45 min' / 'about 1 h 20 min' — for the delivery texts."""
    if not seconds:
        return "soon"
    m = int(round(seconds / 60))
    if m < 60:
        return f"about {m} min"
    h, m = divmod(m, 60)
    return f"about {h} h {m} min" if m else f"about {h} h"


def company_name():
    name = (pos_defaults().get("company") or {}).get("name")
    return str(name).strip() if name else "My Accountant"


def _items_summary(lines, limit=3):
    """'2× Bread, 1× Milk +3 more' — the basket in a few words."""
    parts = []
    total = 0
    for l in lines:
        total += 1
        if len(parts) < limit:
            qty = Decimal(str(l.qty)).normalize()
            parts.append(f"{qty}× {l.item_name}")
    if total > limit:
        parts.append(f"+{total - limit} more")
    return ", ".join(parts) or "items"


def _payments_summary(sale):
    paid = [
        f"{p.get_mode_display()} {_money(p.amount)}"
        for p in sale.payments.all()
    ]
    return ", ".join(paid) or "unpaid"


_PLACEHOLDER = re.compile(r"\{([a-z_]+)\}")


def render(text, ctx):
    """Fill `{placeholder}` tokens from ctx — unknown tokens stay
    verbatim so a typo is visible in the sent text/log, not swallowed."""
    def sub(m):
        key = m.group(1)
        return str(ctx.get(key, m.group(0)))
    return _PLACEHOLDER.sub(sub, text or "")


def _extra_recipients(raw):
    """Comma/semicolon-separated numbers from the template's recipients
    field — normalised to +254 form, unparseable entries dropped."""
    out = []
    for part in re.split(r"[,;]", raw or ""):
        num = normalize_phone(part.strip())
        if num and num not in out:
            out.append(num)
    return out


def _branch_staff_phones(branch):
    """Phones of the branch's approved managers + store managers —
    the low-stock alert's audience."""
    if not branch:
        return []
    from accounts.models import User

    out = []
    for u in User.objects.filter(
        branches=branch,
        role__in=(User.Role.BRANCH_MANAGER, User.Role.BRANCH_STORE_MANAGER),
        status=User.Status.APPROVED,
    ):
        num = normalize_phone(u.phone)
        if num and num not in out:
            out.append(num)
    return out


def _admin_phones():
    """Phones of every approved admin — e.g. the till-close report."""
    from accounts.models import User

    out = []
    for u in User.objects.filter(
        role=User.Role.ADMIN, status=User.Status.APPROVED
    ):
        num = normalize_phone(u.phone)
        if num and num not in out:
            out.append(num)
    return out


# ------------------------------------------------------------------
# Gateway
# ------------------------------------------------------------------

def sms_cfg():
    """The `apis` defaults group, normalised for the senders."""
    apis = pos_defaults().get("apis") or {}
    return {
        "provider": (apis.get("sms_provider") or "").strip(),
        "username": (apis.get("sms_username") or "").strip(),
        "api_key": (apis.get("sms_api_key") or "").strip(),
        "sender_id": (apis.get("sms_sender_id") or "").strip(),
        "api_url": (apis.get("sms_api_url") or "").strip(),
    }


GATEWAY_UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)


def _post(url, *, body, headers, timeout=15, attempts=2):
    # urllib's default UA is Cloudflare-1010-banned on gateways like
    # BlessedTexts — send a browser signature on every request, and
    # don't ask to keep the socket alive. A socket that drops mid-write
    # (broken pipe / reset / remote close — a middlebox or the
    # gateway's anti-flood tripping on a send burst) gets one retry on
    # a fresh connection; an HTTP answer, even an error, returns as-is.
    last = None
    for attempt in range(attempts):
        try:
            req = urllib.request.Request(
                url,
                data=body,
                headers={
                    "User-Agent": GATEWAY_UA,
                    "Connection": "close",
                    **headers,
                },
            )
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return resp.status, resp.read()
        except urllib.error.HTTPError:
            raise
        except Exception as e:
            last = e
            if attempt + 1 < attempts:
                time.sleep(0.8)
    raise last


def _send_africastalking(cfg, to, message):
    username = cfg["username"] or "sandbox"
    base = cfg["api_url"].rstrip("/") or (
        "https://api.sandbox.africastalking.com"
        if username == "sandbox"
        else "https://api.africastalking.com"
    )
    form = {"username": username, "to": to, "message": message}
    if cfg["sender_id"]:
        form["from"] = cfg["sender_id"]
    _, raw = _post(
        base + "/version1/messaging",
        body=urllib.parse.urlencode(form).encode(),
        headers={
            "apiKey": cfg["api_key"],
            "Accept": "application/json",
            "Content-Type": "application/x-www-form-urlencoded",
        },
    )
    data = json.loads(raw or b"{}")
    recipients = (
        (data.get("SMSMessageData") or {}).get("Recipients") or []
    )
    if not recipients:
        return False, (data.get("SMSMessageData") or {}).get(
            "Message", "No recipients in gateway response"
        )
    bad = [
        r
        for r in recipients
        if r.get("status") != "Success"
        and r.get("statusCode") not in (100, 101, 102)
    ]
    if bad:
        r = bad[0]
        return False, r.get("status") or f"code {r.get('statusCode')}"
    return True, recipients[0].get("status", "Success")


def _send_twilio(cfg, to, message):
    sid = cfg["username"]
    if not sid or not cfg["sender_id"]:
        return False, "Twilio needs the account SID and a from number."
    _, raw = _post(
        f"https://api.twilio.com/2010-04-01/Accounts/{sid}/Messages.json",
        body=urllib.parse.urlencode(
            {"To": to, "From": cfg["sender_id"], "Body": message}
        ).encode(),
        headers={
            "Authorization": "Basic "
            + base64.b64encode(
                f"{sid}:{cfg['api_key']}".encode()
            ).decode(),
            "Content-Type": "application/x-www-form-urlencoded",
        },
    )
    data = json.loads(raw or b"{}")
    if data.get("sid"):
        return True, f"Twilio {data['sid']}"
    return False, data.get("message") or "Twilio rejected the message"


def _send_blessedtexts(cfg, to, message):
    if not cfg["sender_id"]:
        return False, "BlessedTexts needs the sender ID."
    base = (
        cfg["api_url"].rstrip("/").removesuffix("/sendsms")
        or "https://sms.blessedtexts.com/api/sms/v1"
    )
    _, raw = _post(
        base + "/sendsms",
        body=json.dumps(
            {
                "api_key": cfg["api_key"],
                "sender_id": cfg["sender_id"],
                "message": message,
                "phone": to.lstrip("+"),
            }
        ).encode(),
        headers={
            "Content-Type": "application/json",
            "Accept": "application/json",
        },
    )
    data = json.loads(raw or b"{}")
    # A real send answers a per-message array ([{status_code, ...}]);
    # auth/validation failures come back as a bare object.
    if isinstance(data, list):
        data = data[0] if data else {}
    if not isinstance(data, dict):
        data = {}
    if str(data.get("status_code")) == "1000":
        return True, data.get("status_desc") or "Sent"
    return False, (
        data.get("status_desc") or "BlessedTexts rejected the message"
    )


def _send_generic(cfg, to, message):
    if not cfg["api_url"]:
        return (
            False,
            "Provider 'other' needs an endpoint URL — set the "
            "SMS endpoint under Settings → API keys.",
        )
    _, raw = _post(
        cfg["api_url"],
        body=json.dumps(
            {
                "to": to,
                "from": cfg["sender_id"],
                "message": message,
            }
        ).encode(),
        headers={
            "Authorization": f"Bearer {cfg['api_key']}",
            "Content-Type": "application/json",
            "Accept": "application/json",
        },
    )
    return True, (raw or b"OK")[:120].decode("utf-8", "replace")


def send_sms(to, message):
    """One SMS through the configured gateway → (ok, detail)."""
    cfg = sms_cfg()
    if not cfg["provider"]:
        return (
            False,
            "No SMS provider configured — set one under "
            "Settings → API keys.",
        )
    if not cfg["api_key"]:
        return (
            False,
            "SMS API key missing — set it under Settings → API keys.",
        )
    try:
        if cfg["provider"] == "africastalking":
            return _send_africastalking(cfg, to, message)
        if cfg["provider"] == "twilio":
            return _send_twilio(cfg, to, message)
        if cfg["provider"] == "blessedtexts":
            return _send_blessedtexts(cfg, to, message)
        return _send_generic(cfg, to, message)
    except urllib.error.HTTPError as e:
        try:
            detail = e.read()[:200].decode("utf-8", "replace")
        except Exception:
            detail = str(e.reason or e)
        return False, f"HTTP {e.code}: {detail}"
    except Exception as e:
        return False, str(e)[:200]


# ------------------------------------------------------------------
# Credit balance
# ------------------------------------------------------------------

def _balance_africastalking(cfg):
    """GET {base}/version1/user → {"UserData": {"balance": "KES …"}}."""
    username = cfg["username"] or "sandbox"
    base = cfg["api_url"].rstrip("/") or (
        "https://api.sandbox.africastalking.com"
        if username == "sandbox"
        else "https://api.africastalking.com"
    )
    # _post with body=None issues a GET.
    _, raw = _post(
        f"{base}/version1/user?"
        + urllib.parse.urlencode({"username": username}),
        body=None,
        headers={
            "apiKey": cfg["api_key"],
            "Accept": "application/json",
        },
    )
    data = json.loads(raw or b"{}")
    bal = ((data.get("UserData") or {}).get("balance") or "").strip()
    if not bal:
        return False, "No balance in gateway response"
    return True, bal


def _balance_twilio(cfg):
    """GET /Accounts/{sid}/Balance.json → {"balance", "currency"}."""
    sid = cfg["username"]
    if not sid:
        return False, "Twilio needs the account SID."
    _, raw = _post(
        f"https://api.twilio.com/2010-04-01/Accounts/{sid}/Balance.json",
        body=None,
        headers={
            "Authorization": "Basic "
            + base64.b64encode(
                f"{sid}:{cfg['api_key']}".encode()
            ).decode(),
            "Accept": "application/json",
        },
    )
    data = json.loads(raw or b"{}")
    if data.get("balance") in (None, ""):
        return False, data.get("message") or "No balance in gateway response"
    cur = (data.get("currency") or "").strip()
    return True, f"{cur} {_money(data['balance'])}".strip()


def _balance_blessedtexts(cfg):
    """POST {base}/credit-balance {"api_key"} → {"status", "balance"}
    — the credit endpoint on this white-label platform."""
    base = (
        cfg["api_url"].rstrip("/").removesuffix("/sendsms")
        or "https://sms.blessedtexts.com/api/sms/v1"
    )
    _, raw = _post(
        base + "/credit-balance",
        body=json.dumps({"api_key": cfg["api_key"]}).encode(),
        headers={
            "Content-Type": "application/json",
            "Accept": "application/json",
        },
    )
    data = json.loads(raw or b"{}")
    if isinstance(data, list):
        data = data[0] if data else {}
    if not isinstance(data, dict):
        data = {}
    bal = data.get("balance")
    if bal in (None, ""):
        return False, (
            data.get("status_desc")
            or data.get("message")
            or "No balance in gateway response"
        )
    try:
        bal = f"{Decimal(str(bal)):,}"
    except Exception:
        bal = str(bal)
    return True, bal


# Providers with a balance lookup — 'other' gateways have no standard
# endpoint for it.
BALANCE_PROVIDERS = ("africastalking", "twilio", "blessedtexts")

# The page polls this on open/refresh — keep the last answer for a
# minute so rapid refreshes can't turn into a burst on the gateway.
_balance_cache = {"at": 0.0, "key": None, "data": None}
_BALANCE_TTL = 60.0


def sms_balance():
    """Remaining SMS credit on the configured gateway → a dict for the
    Communications page's balance card:
    {"provider", "supported", "ok", "balance", "detail"}. `balance` is
    a display string ("KES 1,188.04", "USD 16.12", "523") — the
    provider's own currency/units. Errors land in `detail`; gateways
    without a balance API answer supported=False."""
    cfg = sms_cfg()
    provider = cfg["provider"]
    out = {
        "provider": provider,
        "supported": provider in BALANCE_PROVIDERS,
        "ok": False,
        "balance": "",
        "detail": "",
    }
    if not provider or not cfg["api_key"]:
        out["detail"] = "No SMS provider configured"
        return out
    if not out["supported"]:
        out["detail"] = "No balance lookup for this provider"
        return out
    key = (provider, cfg["username"], cfg["api_key"], cfg["api_url"])
    now = time.monotonic()
    hit = _balance_cache["data"]
    if (
        hit is not None
        and _balance_cache["key"] == key
        and now - _balance_cache["at"] < _BALANCE_TTL
    ):
        return hit
    try:
        if provider == "africastalking":
            ok, bal = _balance_africastalking(cfg)
        elif provider == "twilio":
            ok, bal = _balance_twilio(cfg)
        else:
            ok, bal = _balance_blessedtexts(cfg)
        out["ok"] = ok
        if ok:
            out["balance"] = bal
        else:
            out["detail"] = bal
    except urllib.error.HTTPError as e:
        try:
            detail = e.read()[:200].decode("utf-8", "replace")
        except Exception:
            detail = str(e.reason or e)
        out["detail"] = f"HTTP {e.code}: {detail}"
    except Exception as e:
        out["detail"] = str(e)[:200]
    _balance_cache.update(at=now, key=key, data=out)
    return out


# ------------------------------------------------------------------
# Dispatch
# ------------------------------------------------------------------

def _log(template, trigger, event, recipient, message, status, detail,
         *, dedupe="", sale=None, delivery=None, branch=None):
    return CommunicationLog.objects.create(
        template=template,
        template_name=template.name if template else "",
        trigger=trigger,
        event=event,
        recipient=recipient,
        message=message,
        status=status,
        detail=detail[:300],
        dedupe_key=dedupe,
        sale=sale,
        delivery=delivery,
        branch=branch,
    )


def _send_templates(trigger, event, ctx, *, client_phone="", dedupe="",
                    sale=None, delivery=None, branch=None):
    """Render + send every ACTIVE template matching the trigger/event,
    logging each outcome. `dedupe` (e.g. 'sale:42:checkout') keeps a
    replayed trigger — an offline-queue retry — from texting twice."""
    templates = CommunicationTemplate.objects.filter(
        trigger=trigger, status=TplStatus.ACTIVE
    ).filter(Q(event="") | Q(event=event))
    for t in templates:
        recipients = []
        sources = []
        if t.send_to_client and client_phone:
            sources.append(client_phone)
        if t.send_to_branch_phone:
            sources += _extra_recipients(
                branch.contact if branch else ""
            )
        if t.send_to_branch_staff:
            sources += _branch_staff_phones(branch)
        if t.send_to_admin:
            sources += _admin_phones()
        for r in sources + _extra_recipients(t.recipients):
            if r not in recipients:
                recipients.append(r)
        message = render(t.message, ctx)
        if not recipients:
            _log(
                t, trigger, event, "", message, LogStatus.SKIPPED,
                "No recipient — client has no phone"
                if t.send_to_client
                else "No recipients configured",
                dedupe=dedupe, sale=sale, delivery=delivery,
                branch=branch,
            )
            continue
        for recipient in recipients:
            if dedupe and CommunicationLog.objects.filter(
                dedupe_key=dedupe,
                template=t,
                recipient=recipient,
                status=LogStatus.SENT,
            ).exists():
                continue
            ok, detail = send_sms(recipient, message)
            _log(
                t, trigger, event, recipient, message,
                LogStatus.SENT if ok else LogStatus.FAILED,
                detail,
                dedupe=dedupe, sale=sale, delivery=delivery,
                branch=branch,
            )


def _async(fn, *args):
    """Run the send off the request thread — the till never waits on
    the gateway. Django hands each thread its own DB connection; drop
    it when done so it can't hold a lock on SQLite."""

    def work():
        try:
            fn(*args)
        except Exception:
            logger.exception("communication trigger failed")
        finally:
            connections.close_all()

    threading.Thread(target=work, daemon=True).start()


# ------------------------------------------------------------------
# Compose — manual broadcasts to a picked client group
# ------------------------------------------------------------------

COMPOSE_KINDS = (
    Sale.Kind.SALE,
    Sale.Kind.CREDIT,
    Sale.Kind.QUOTATION,
    Sale.Kind.GIFT,
)


def compose_audience(
    *,
    kind,
    item="",
    items=None,
    offers=None,
    branch_id=None,
    start=None,
    end=None,
    followup=False,
    days_min=None,
    days_max=None,
    amount_min=None,
    amount_max=None,
    preview=50,
    q="",
):
    """Resolve the Compose popup's client group to phone-having
    recipients, each carrying the ctx its message renders against.

    Filters: `kind` bucket of uncancelled sales with a client; `item`/
    `items` narrows to buyers of the named product(s) — a union match
    on the receipt's item_name snapshot because the same product is a
    different StoreItem row per branch, so name-matching catches
    buyers across every branch; start/end bound the sales window; a
    credit `followup` keeps unpaid credits only; `days_*` bounds how
    long the sale has stood and `amount_*` bounds its balance
    (credits) or total (the rest). `offers` — the popup's offer rows
    `[{name, price}]` — fills the {item}/{offers} ctx so the keyed-in
    prices land in every text. `preview` caps the client list for the
    audience preview — pass None when the send needs everyone; `q`
    narrows that list by client name/phone (a finder —
    `count`/`matching` stay group-wide so the send still resolves
    everyone unless the caller trims the rows). Clients without
    a usable number are counted in `no_phone` and excluded: a text
    can't go to a number that isn't there.
    """
    qs = (
        Sale.objects.filter(
            kind=kind, cancelled_at__isnull=True, client__isnull=False
        )
        .select_related("client")
        .prefetch_related("payments")
    )
    if branch_id:
        qs = qs.filter(branch_id=branch_id)
    from accounts.utils import filter_date_range

    qs = filter_date_range(qs, start, end)
    names = list(
        dict.fromkeys([*(items or []), *([item] if item else [])])
    )
    if names:
        item_q = Q()
        for n in names:
            item_q |= Q(lines__item_name__iexact=n)
        qs = qs.filter(item_q).distinct()

    offer_names = [o["name"] for o in offers or []]
    offers_text = ", ".join(
        (
            f"{o['name']} @ KES {_money(o['price'])}"
            if o.get("price") is not None
            else o["name"]
        )
        for o in offers or []
    )
    ctx_item = ", ".join(offer_names or names)

    now = timezone.now()
    clients = {}
    matched_sales = 0
    for sale in qs:
        balance = sale.balance
        age = (now - sale.created_at).days
        if kind == Sale.Kind.CREDIT and followup and balance <= 0:
            continue
        if days_min is not None and age < days_min:
            continue
        if days_max is not None and age > days_max:
            continue
        amount = balance if kind == Sale.Kind.CREDIT else sale.total
        if amount_min is not None and amount < amount_min:
            continue
        if amount_max is not None and amount > amount_max:
            continue
        matched_sales += 1
        row = clients.get(sale.client_id)
        if row is None:
            row = clients[sale.client_id] = {
                "client_id": sale.client_id,
                "name": sale.client.name,
                "phone": sale.client.phone or "",
                # The client's public account page — mints the portal
                # token so manual sends can drop {portal} too.
                "portal": portal_url(sale.client),
                "receipts": 0,
                "total": Decimal("0"),
                "balance": Decimal("0"),
                "oldest": sale.created_at,
            }
        row["receipts"] += 1
        row["total"] += sale.total
        row["balance"] += balance
        if sale.created_at < row["oldest"]:
            row["oldest"] = sale.created_at

    out, no_phone = [], 0
    for row in sorted(clients.values(), key=lambda r: r["name"].lower()):
        phone = normalize_phone(row["phone"])
        if not phone:
            no_phone += 1
            continue
        row["phone"] = phone
        row["days"] = (now - row["oldest"]).days
        row["ctx"] = {
            "client": row["name"],
            "receipts": row["receipts"],
            "total": _money(row["total"]),
            "balance": _money(row["balance"]),
            "days": row["days"],
            "item": ctx_item,
            "offers": offers_text,
            "portal": row["portal"],
            "company": company_name(),
            "date": _fmt_date(now),
            "time": _fmt_time(now),
        }
        out.append(row)

    needle = (q or "").strip().lower()
    shown = (
        [
            r
            for r in out
            if needle in r["name"].lower() or needle in r["phone"]
        ]
        if needle
        else out
    )

    return {
        "kind": kind,
        "matched_sales": matched_sales,
        "count": len(out),
        "matching": len(shown),
        "no_phone": no_phone,
        "clients": shown if preview is None else shown[:preview],
        "sample_ctx": out[0]["ctx"] if out else {},
    }


# Batches this process is driving right now — resume_queued_sends
# skips keys already running here so polls can't stack a second worker
# on one batch (a worker in ANOTHER Passenger process is fine — the
# per-row claim keeps two drivers from ever texting the same row).
_running_batches = set()
_running_lock = threading.Lock()

# A claim is a stale send attempt — a crashed worker can leave a row
# parked in SENDING past this before it's picked back up.
_CLAIM_STALE = datetime.timedelta(minutes=2)


def _claimable(now):
    """Rows a send driver may pick up: waiting QUEUED rows, SENDING
    claims gone stale (the worker died mid-text) and rows the
    QUEUED-sweeper marked 'Send didn't finish' — a live batch heals
    those itself rather than stranding them for manual resend."""
    return (
        Q(status=LogStatus.QUEUED)
        | Q(status=LogStatus.SENDING, updated_at__lt=now - _CLAIM_STALE)
        | Q(
            status=LogStatus.FAILED,
            detail="Send didn't finish — resend to retry",
        )
    )


def _drive(scope, tag):
    """Send rows matching `scope(now)` oldest-first — the initial
    broadcast, a resume and a resend are the same loop: each row
    already carries its rendered message, so a worker that takes over
    mid-run needs nothing else. The claim is a single conditional
    UPDATE — a racing driver updates 0 rows and moves on, so two
    processes can share a batch but never double-send a recipient.
    One bad recipient can't sink the batch: every row lands its own
    verdict."""
    i = 0
    try:
        while True:
            now = timezone.now()
            pk = (
                CommunicationLog.objects.filter(scope(now))
                .order_by("id")
                .values_list("pk", flat=True)
                .first()
            )
            if pk is None:
                return
            if i:
                # The short pace keeps a big broadcast under the
                # gateway's anti-flood floor — back-to-back posts get
                # their sockets dropped mid-write (broken pipe).
                time.sleep(0.25)
            # Resend-queued rows keep their RESEND — marker through
            # the claim so the verdict lands with the retry prefix.
            claimed = CommunicationLog.objects.filter(
                scope(now), pk=pk
            ).update(
                status=LogStatus.SENDING,
                detail=Case(
                    When(
                        detail="Resend queued",
                        then=Value("RESEND — Sending…"),
                    ),
                    default=Value("Sending…"),
                    output_field=CharField(),
                ),
                updated_at=now,
            )
            if not claimed:
                continue
            log = CommunicationLog.objects.get(pk=pk)
            prefix = (
                "RESEND — " if log.detail.startswith("RESEND") else ""
            )
            try:
                ok, detail = send_sms(log.recipient, log.message)
                CommunicationLog.objects.filter(pk=pk).update(
                    status=LogStatus.SENT if ok else LogStatus.FAILED,
                    detail=f"{prefix}{detail}"[:300],
                    updated_at=timezone.now(),
                )
            except Exception:
                logger.exception(
                    "compose send failed for %s", log.recipient
                )
                try:
                    CommunicationLog.objects.filter(pk=pk).update(
                        status=LogStatus.FAILED,
                        detail=(
                            f"{prefix}Send crashed before completing"
                        ),
                        updated_at=timezone.now(),
                    )
                except Exception:
                    logger.exception(
                        "compose log failed for %s", log.recipient
                    )
            i += 1
    finally:
        with _running_lock:
            _running_batches.discard(tag)


def _start_batch(dedupe):
    """Spawn this batch's driver unless one is already running here."""
    with _running_lock:
        if dedupe in _running_batches:
            return
        _running_batches.add(dedupe)
    _async(
        _drive,
        lambda now: _claimable(now) & Q(dedupe_key=dedupe),
        dedupe,
    )


def _start_ids(ids):
    """Drive specific rows — the resend path for dedupe-less logs."""
    tag = "ids:" + ",".join(str(i) for i in sorted(ids))
    with _running_lock:
        if tag in _running_batches:
            return
        _running_batches.add(tag)
    _async(_drive, lambda now: _claimable(now) & Q(pk__in=ids), tag)


def resume_queued_sends():
    """Re-drive batches that still have claimable rows — a broadcast's
    send thread dies with its Passenger process (idle recycle, deploy
    restart), but the QUEUED rows survive; the next request that spots
    them starts a fresh driver."""
    keys = (
        CommunicationLog.objects.filter(_claimable(timezone.now()))
        .exclude(dedupe_key="")
        .values_list("dedupe_key", flat=True)
        .distinct()
    )
    for key in keys:
        _start_batch(key)


def broadcast(audience, message, event, *, template_id=None):
    """Queue a Compose send off the request thread — each recipient's
    message renders against its own ctx, every attempt logs as
    trigger=MANUAL so the Communications page can filter manual sends
    apart from the automatic triggers. `batch` groups the run's rows
    under one dedupe key so the log detail can list every recipient
    the broadcast went to.

    Every row lands QUEUED before the send thread starts — the batch
    shows on the Communications page the instant Send returns, and a
    recipient whose send never runs (a killed worker) stays a visible
    QUEUED row rather than vanishing from the log."""
    batch = uuid.uuid4().hex[:12]
    dedupe = f"compose:{batch}"
    tpl = (
        CommunicationTemplate.objects.filter(
            pk=template_id, trigger=Trigger.MANUAL
        ).first()
        if template_id
        else None
    )
    rows = [
        CommunicationLog(
            template=tpl,
            template_name=tpl.name if tpl else "",
            trigger=Trigger.MANUAL,
            event=event,
            recipient=r["phone"],
            message=render(message, r["ctx"]),
            status=LogStatus.QUEUED,
            detail="Queued",
            dedupe_key=dedupe,
        )
        for r in audience
    ]
    CommunicationLog.objects.bulk_create(rows)

    transaction.on_commit(lambda: _start_batch(dedupe))
    return dedupe


def resend_logs(log_ids):
    """Retry failed sends off the request thread — the Communications
    page's Resend action. Retried rows flip back to QUEUED up front —
    the FAILED badge lifts the moment the click lands — then the same
    resumable driver sends them: dedupe-keyed rows ride their batch's
    worker, dedupe-less rows a scoped one, so a killed process just
    resumes the retries. Verdicts keep the `RESEND —` detail prefix
    and stamp a fresh timestamp, so the log lists each recipient once
    — not once per attempt."""
    rows = list(
        CommunicationLog.objects.filter(
            pk__in=log_ids, status=LogStatus.FAILED
        ).exclude(recipient="")
    )
    if not rows:
        return {"queued": 0, "skipped": len(log_ids)}

    now = timezone.now()
    CommunicationLog.objects.filter(pk__in=[r.pk for r in rows]).update(
        status=LogStatus.QUEUED,
        detail="Resend queued",
        created_at=now,
        updated_at=now,
    )
    keys = {r.dedupe_key for r in rows if r.dedupe_key}
    ids = [r.pk for r in rows if not r.dedupe_key]

    def run():
        for key in keys:
            _start_batch(key)
        if ids:
            _start_ids(ids)

    transaction.on_commit(run)
    return {"queued": len(rows), "skipped": len(log_ids) - len(rows)}


# ------------------------------------------------------------------
# Contexts — the values placeholders resolve to
# ------------------------------------------------------------------

def _sale_ctx(sale):
    return {
        "client": sale.client.name if sale.client_id else "customer",
        "receipt": sale.receipt_label,
        "kind": sale.get_kind_display(),
        "items": _items_summary(sale.lines.all()),
        "total": _money(sale.total),
        "paid": _money(sale.amount_paid),
        "balance": _money(sale.balance),
        "payment": _payments_summary(sale),
        # Public client-account link — mints the client's portal token
        # on first use; "" while no public base URL is configured.
        "portal": (
            portal_url(sale.client, sale) if sale.client_id else ""
        ),
        "branch": sale.branch.name if sale.branch_id else "",
        "company": company_name(),
        "date": _fmt_date(sale.created_at),
        "time": _fmt_time(sale.created_at),
        "served_by": (
            sale.served_by.full_name if sale.served_by_id else ""
        ),
    }


def _delivery_ctx(delivery, event):
    ctx = _sale_ctx(delivery.sale)
    ctx.update(
        {
            "address": delivery.address,
            "rider": (
                delivery.rider.full_name
                if delivery.rider_id
                else "our rider"
            ),
            "eta": _fmt_eta(delivery.eta_seconds),
            "status": _DELIVERY_STATUS_WORDS.get(
                event, delivery.get_status_display()
            ),
        }
    )
    return ctx


def _stock_ctx(movements, branch, actor_name):
    first = movements[0]
    event = STOCK_EVENT.get(first.kind, first.kind)
    names = [
        f"{Decimal(str(m.qty)).normalize()} {m.item.unit_of_measure} "
        f"{m.item.name}".replace("  ", " ").strip()
        for m in movements[:3]
    ]
    if len(movements) > 3:
        names.append(f"+{len(movements) - 3} more")
    return event, {
        "items": ", ".join(names),
        "action": _STOCK_ACTION_WORDS.get(event, first.get_kind_display()),
        "reason": first.reason or "",
        "branch": branch.name if branch else "Main store",
        "company": company_name(),
        "date": _fmt_date(first.created_at),
        "time": _fmt_time(first.created_at),
        "served_by": actor_name or "",
    }


def _till_paper_totals(session):
    """Paper side of the till's coverage window — the same split the
    session report's Confirmed/Pending/Credit/Gift rows reconcile to:
    money collected on the window's sale receipts + the still-owed
    balance + credit + gift receipt values = total sold. The close
    view only computes the `rows_only` money flow, so the report text
    resolves these itself (off-thread — no request cost)."""
    end = session.closed_at or timezone.now()
    prev = TillSession.objects.filter(closed_at__lt=session.opened_at)
    if session.branch_id is None:
        prev = prev.filter(branch__isnull=True)
    else:
        prev = prev.filter(branch_id=session.branch_id)
    prev = prev.order_by("-closed_at").first()
    start = prev.closed_at if prev else None
    live_at_end = Q(cancelled_at__isnull=True) | Q(cancelled_at__gt=end)
    qs = (
        Sale.objects.filter(created_at__lte=end)
        .filter(live_at_end)
        .annotate(
            paid_to=Coalesce(
                Sum(
                    "payments__amount",
                    filter=Q(payments__created_at__lte=end),
                ),
                Decimal("0"),
                output_field=DecimalField(),
            )
        )
    )
    if start is not None:
        qs = qs.filter(created_at__gte=start)
    if session.branch_id is not None:
        qs = qs.filter(branch_id=session.branch_id)
    qs = qs.filter(
        sale_kinds_q(
            list(Branch.objects.only("pos_settings")), pos_defaults()
        )
    )
    collected = pending = credits = gifts = Decimal("0")
    for s in qs:
        if s.kind == Sale.Kind.SALE:
            collected += s.paid_to
            pending += max(s.total - s.paid_to, Decimal("0"))
        elif s.kind == Sale.Kind.CREDIT:
            credits += s.total
        elif s.kind == Sale.Kind.GIFT:
            gifts += s.total
    return {
        "sales_collected": collected,
        "pending": pending,
        "credits": credits,
        "gifts": gifts,
        "total_sales": collected + pending + credits + gifts,
    }


def _till_ctx(session, flow_rows, paper):
    def total(key):
        return sum(
            (Decimal(str(v)) for v in (flow_rows.get(key) or {}).values()),
            Decimal("0"),
        )

    counted = sum(
        (Decimal(str(v)) for v in session.closing_counts.values()),
        Decimal("0"),
    )
    expected = total("expected")
    return {
        "branch": session.branch.name if session.branch_id else "General till",
        "company": company_name(),
        "date": _fmt_date(session.closed_at),
        "time": _fmt_time(session.closed_at),
        "collected": _money(total("collected")),
        "sales": _money(total("sales")),
        "sales_collected": _money(paper["sales_collected"]),
        "pending": _money(paper["pending"]),
        "credits": _money(paper["credits"]),
        "gifts": _money(paper["gifts"]),
        "total_sales": _money(paper["total_sales"]),
        "expenses": _money(total("expenses")),
        "stock_bought": _money(total("stock_purchases")),
        "expected": _money(expected),
        "counted": _money(counted),
        "variance": _money(counted - expected),
        "closed_by": (
            session.closed_by.full_name if session.closed_by_id else ""
        ),
    }


def _low_ctx(item, branch, actor_name):
    qty = item.stock_qty or Decimal("0")
    level = item.low_stock_level or Decimal("0")
    return {
        "items": (
            f"{item.name} — {Decimal(str(qty)).normalize()} "
            f"{item.unit_of_measure} left (alert at "
            f"{Decimal(str(level)).normalize()})"
        ),
        "action": _STOCK_ACTION_WORDS["LOW"],
        "reason": "LOW STOCK",
        "branch": branch.name if branch else "Main store",
        "company": company_name(),
        "date": _fmt_date(timezone.now()),
        "time": _fmt_time(timezone.now()),
        "served_by": actor_name or "",
    }


# ------------------------------------------------------------------
# Triggers — called from the views/serializers; always via _queue so
# they wait for the surrounding commit, then run on a daemon thread.
# ------------------------------------------------------------------

def notify_sale(sale_id):
    """A checkout completed — the receipt text to the client, plus the
    'delivery booked' and 'on the way' texts when the sale was ticked
    Deliver (the run starts at sale — the rider never clicks start).
    Also the place POS sales' stock-outs get their low-stock check."""
    transaction.on_commit(lambda: _async(_sale_messages, sale_id))


def _sale_messages(sale_id):
    sale = (
        Sale.objects.select_related(
            "client", "branch", "served_by", "delivery__rider"
        )
        .prefetch_related("lines", "payments")
        .get(pk=sale_id)
    )
    if sale.kind == Sale.Kind.QUOTATION:
        return
    ctx = _sale_ctx(sale)
    client_phone = (
        normalize_phone(sale.client.phone) if sale.client_id else ""
    )
    _send_templates(
        Trigger.CHECKOUT,
        sale.kind,
        ctx,
        client_phone=client_phone,
        dedupe=f"sale:{sale.pk}:checkout",
        sale=sale,
        branch=sale.branch,
    )
    delivery = getattr(sale, "delivery", None)
    if delivery is not None:
        _send_templates(
            Trigger.DELIVERY,
            "DISPATCHED",
            _delivery_ctx(delivery, "DISPATCHED"),
            client_phone=client_phone,
            dedupe=f"delivery:{delivery.pk}:DISPATCHED",
            sale=sale,
            delivery=delivery,
            branch=sale.branch,
        )
        # The run starts at checkout — no rider click — so the "on the
        # way" text goes out with the booking confirmation.
        _send_templates(
            Trigger.DELIVERY,
            "EN_ROUTE",
            _delivery_ctx(delivery, "EN_ROUTE"),
            client_phone=client_phone,
            dedupe=f"delivery:{delivery.pk}:EN_ROUTE",
            sale=sale,
            delivery=delivery,
            branch=sale.branch,
        )
    _low_stock_check(
        [l.item_id for l in sale.lines.all()],
        sale.branch_id,
        ctx["served_by"],
    )


def notify_delivery(delivery_id, event):
    """A delivery moved — EN_ROUTE when a pre-start ticket starts
    (deliveries are born EN_ROUTE — the sale's send carries that text),
    DELIVERED on completion/confirmation, CANCELLED on cancel."""
    transaction.on_commit(
        lambda: _async(_delivery_messages, delivery_id, event)
    )


def _delivery_messages(delivery_id, event):
    delivery = (
        Delivery.objects.select_related(
            "sale", "sale__client", "sale__branch", "sale__served_by",
            "rider", "branch",
        )
        .prefetch_related("sale__lines", "sale__payments")
        .get(pk=delivery_id)
    )
    sale = delivery.sale
    _send_templates(
        Trigger.DELIVERY,
        event,
        _delivery_ctx(delivery, event),
        client_phone=(
            normalize_phone(sale.client.phone) if sale.client_id else ""
        ),
        dedupe=f"delivery:{delivery.pk}:{event}",
        sale=sale,
        delivery=delivery,
        branch=delivery.branch,
    )


def notify_stock(movement_ids, branch_id, actor_name):
    """A manual stock submission (stock in / out / trade) — the
    movement text, then a low-stock check on the moved items."""
    transaction.on_commit(
        lambda: _async(
            _stock_messages, list(movement_ids), branch_id, actor_name
        )
    )


def _stock_messages(movement_ids, branch_id, actor_name):
    from inventory.models import StockMovement

    movements = list(
        StockMovement.objects.filter(pk__in=movement_ids)
        .select_related("item")
        .order_by("id")
    )
    if not movements:
        return
    branch = (
        Branch.objects.filter(pk=branch_id).first() if branch_id else None
    )
    event, ctx = _stock_ctx(movements, branch, actor_name)
    _send_templates(
        Trigger.STOCK, event, ctx, dedupe=f"stock:{movement_ids[0]}",
        branch=branch,
    )
    _low_stock_check(
        [m.item_id for m in movements], branch_id, actor_name
    )


def notify_low_stock(item_ids, branch_id, actor_name):
    """Items whose stock may have dipped under their alert level —
    checked after sales and movements; one message per item per day."""
    transaction.on_commit(
        lambda: _async(_low_stock_check, list(item_ids), branch_id,
                       actor_name)
    )


def _low_stock_check(item_ids, branch_id, actor_name):
    from inventory.models import StoreItem

    branch = (
        Branch.objects.filter(pk=branch_id).first() if branch_id else None
    )
    today = timezone.localdate().isoformat()
    for item in StoreItem.objects.filter(
        pk__in=item_ids,
        low_stock_alert=True,
        low_stock_level__isnull=False,
    ):
        if (item.stock_qty or Decimal("0")) > item.low_stock_level:
            continue
        _send_templates(
            Trigger.STOCK,
            "LOW",
            _low_ctx(item, branch, actor_name),
            dedupe=f"low:{item.pk}:{today}",
            branch=branch,
        )


def notify_till_close(session_id, flow_rows):
    """A till session closed — the end-of-day report text."""
    transaction.on_commit(
        lambda: _async(_till_messages, session_id, flow_rows)
    )


def _till_messages(session_id, flow_rows):
    session = TillSession.objects.select_related(
        "branch", "closed_by"
    ).get(pk=session_id)
    _send_templates(
        Trigger.REPORT,
        "TILL_CLOSE",
        _till_ctx(session, flow_rows, _till_paper_totals(session)),
        dedupe=f"till:{session.pk}:close",
        branch=session.branch,
    )


# ------------------------------------------------------------------
# Defaults + test context
# ------------------------------------------------------------------

DEFAULT_TEMPLATES = [
    {
        "trigger": Trigger.CHECKOUT,
        "event": "",
        "name": "Checkout thank-you",
        "send_to_client": True,
        "message": (
            "Dear {client}, thank you for shopping at {company} "
            "({branch}). Your receipt {receipt} of {date}: {items}. "
            "Total KES {total}; paid KES {paid} via {payment}; "
            "balance KES {balance}. View your account: {portal}. "
            "We value your business — karibu tena!"
        ),
    },
    {
        "trigger": Trigger.DELIVERY,
        "event": "DISPATCHED",
        "name": "Delivery booked",
        "send_to_client": True,
        "message": (
            "Dear {client}, your order {receipt} from {company} "
            "({branch}) worth KES {total} has been booked for delivery "
            "to {address}. We will let you know once {rider} is on the "
            "way. For enquiries contact {branch}. Thank you for "
            "choosing {company}."
        ),
    },
    {
        "trigger": Trigger.DELIVERY,
        "event": "EN_ROUTE",
        "name": "Order on the way",
        "send_to_client": True,
        "message": (
            "Dear {client}, good news — your {company} order {receipt} "
            "(KES {total}) is on the way to {address}. Rider: {rider}, "
            "arriving {eta}. Please have KES {balance} ready if not "
            "yet paid. Thank you!"
        ),
    },
    {
        "trigger": Trigger.DELIVERY,
        "event": "DELIVERED",
        "name": "Order delivered",
        "send_to_client": True,
        "message": (
            "Dear {client}, your order {receipt} from {company} "
            "({branch}) has been delivered to {address}. Total KES "
            "{total}; paid KES {paid}; balance KES {balance}. Thank "
            "you for shopping with us — we look forward to serving "
            "you again."
        ),
    },
    {
        "trigger": Trigger.STOCK,
        "event": "IN",
        "name": "Stock received",
        "send_to_branch_phone": True,
        "message": (
            "STOCK IN — {company} {branch}: {items} received on "
            "{date} at {time}, recorded by {served_by}. Stock levels "
            "updated in My Accountant."
        ),
    },
    {
        "trigger": Trigger.STOCK,
        "event": "OUT",
        "name": "Stock issued",
        "send_to_branch_phone": True,
        "message": (
            "STOCK OUT — {company} {branch}: {items} issued on {date} "
            "at {time}. Reason: {reason}. Recorded by {served_by}. "
            "Stock levels updated in My Accountant."
        ),
    },
    {
        "trigger": Trigger.STOCK,
        "event": "TRADE",
        "name": "Stock traded",
        "send_to_branch_phone": True,
        "message": (
            "STOCK TRADE — {company} {branch}: {items} traded out on "
            "{date} at {time} by {served_by}. {reason}. Stock levels "
            "updated in My Accountant."
        ),
    },
    {
        "trigger": Trigger.STOCK,
        "event": "TRANSFER",
        "name": "Stock transferred",
        "send_to_branch_phone": True,
        "message": (
            "STOCK TRANSFER — {company} {branch}: {items} transferred "
            "on {date} at {time} by {served_by}. {reason}. Stock "
            "levels updated in My Accountant."
        ),
    },
    {
        "trigger": Trigger.STOCK,
        "event": "LOW",
        "name": "Low stock alert",
        "send_to_branch_staff": True,
        "send_to_admin": True,
        "message": (
            "LOW STOCK ALERT — {company} {branch}: {items} on {date} "
            "at {time}. Please restock soon to avoid running out. "
            "— My Accountant"
        ),
    },
    {
        "trigger": Trigger.REPORT,
        "event": "TILL_CLOSE",
        "name": "End-of-day till report",
        "send_to_admin": True,
        "message": (
            "{company} — {branch} daily report for {date}: collected "
            "KES {sales_collected} + credits KES {credits} + gifts "
            "KES {gifts} + pending KES {pending} = total sales KES "
            "{total_sales}. Expenses KES {expenses}; stock bought "
            "KES {stock_bought}. Expected in drawer KES {expected}; "
            "counted KES {counted}; variance KES {variance}. Till "
            "closed by {closed_by} at {time}."
        ),
    },
    # Compose drafts — the starting points the manual-send popup offers
    # per client group; staff pick one, edit and broadcast.
    {
        "trigger": Trigger.MANUAL,
        "event": "SALE",
        "name": "Customer thank-you",
        "message": (
            "Dear {client}, thank you for shopping at {company}. We "
            "appreciate your business and look forward to serving you "
            "again — karibu tena!"
        ),
    },
    {
        "trigger": Trigger.MANUAL,
        "event": "SALE",
        "name": "Item restock offer",
        "message": (
            "Dear {client}, good news from {company} — {item} is back "
            "in stock! Visit us soon or call to reserve yours. Thank "
            "you for shopping with us."
        ),
    },
    {
        "trigger": Trigger.MANUAL,
        "event": "CREDIT",
        "name": "Payment reminder",
        "message": (
            "Dear {client}, a friendly reminder from {company}: your "
            "credit balance of KES {balance} has been outstanding for "
            "{days} days. Kindly settle at your earliest convenience. "
            "Thank you."
        ),
    },
    {
        "trigger": Trigger.MANUAL,
        "event": "CREDIT",
        "name": "Credit account update",
        "message": (
            "Dear {client}, this is {company}. Your credit account "
            "stands at KES {balance} across {receipts} receipt(s). "
            "Reach us anytime — thank you for your business."
        ),
    },
    {
        "trigger": Trigger.MANUAL,
        "event": "QUOTATION",
        "name": "Quotation follow-up",
        "message": (
            "Dear {client}, thank you for your interest in {company}. "
            "Your quotation (KES {total}) is still open — we would be "
            "glad to serve you. Karibu!"
        ),
    },
    {
        "trigger": Trigger.MANUAL,
        "event": "GIFT",
        "name": "Gift follow-up",
        "message": (
            "Dear {client}, we hope you enjoyed your gift from "
            "{company}. Thank you for being part of us — we look "
            "forward to serving you again."
        ),
    },
]


def seed_templates():
    """Insert the draft defaults — run once by the migration. Existing
    rows are never touched (an edited or deleted default stays so)."""
    for spec in DEFAULT_TEMPLATES:
        CommunicationTemplate.objects.get_or_create(
            trigger=spec["trigger"],
            event=spec["event"],
            name=spec["name"],
            defaults={
                "message": spec["message"],
                "status": TplStatus.DRAFT,
                "send_to_client": spec.get("send_to_client", False),
                "send_to_branch_phone": spec.get(
                    "send_to_branch_phone", False
                ),
                "send_to_branch_staff": spec.get(
                    "send_to_branch_staff", False
                ),
                "send_to_admin": spec.get("send_to_admin", False),
                "recipients": "",
            },
        )


def sample_ctx(trigger):
    """Test-send context — canned values so a trial SMS reads like the
    real thing without needing a live record."""
    base = {
        "client": "Jane Mwangi",
        "receipt": "SALE-00123",
        "kind": "Sale",
        "items": "2× Bread, 1× Milk",
        "total": "1,250.00",
        "paid": "1,250.00",
        "balance": "0.00",
        "payment": "M-Pesa 1,250.00",
        "portal": "https://example.com/portal/x7Kd9Pq2Mn4Rs8Tv3Wz6Yb1A/doc/123",
        "address": "Mombasa Road, Nairobi",
        "rider": "Peter Otieno",
        "eta": "about 25 min",
        "status": "on the way",
        "action": "received into stock",
        "reason": "SUPPLIER DELIVERY",
        "collected": "45,800.00",
        "sales": "44,200.00",
        "sales_collected": "44,200.00",
        "pending": "2,400.00",
        "credits": "5,000.00",
        "gifts": "800.00",
        "total_sales": "52,400.00",
        "expenses": "3,000.00",
        "stock_bought": "10,000.00",
        "expected": "46,300.00",
        "counted": "46,300.00",
        "variance": "0.00",
        "closed_by": "Mary Njeri",
        "served_by": "Mary Njeri",
        "branch": "Main Branch",
        "company": company_name(),
        "date": _fmt_date(timezone.now()),
        "time": _fmt_time(timezone.now()),
        # Compose (manual sends)
        "receipts": "3",
        "days": "45",
        "item": "Bread 400g",
    }
    return base
