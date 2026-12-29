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
import urllib.error
import urllib.parse
import urllib.request
from decimal import Decimal

from django.db import connections, transaction
from django.db.models import Q
from django.utils import timezone

from inventory.utils import normalize_phone

from .models import (
    Branch,
    CommunicationLog,
    CommunicationTemplate,
    Delivery,
    Sale,
    pos_defaults,
)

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
            "balance", "payment", "branch", "company", "date", "time",
            "served_by",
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
            "address", "rider", "eta", "status", "branch", "company",
            "date", "time",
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
            "branch", "company", "date", "time", "collected", "sales",
            "expected", "counted", "variance", "closed_by",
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


def _post(url, *, body, headers, timeout=15):
    req = urllib.request.Request(url, data=body, headers=headers)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.status, resp.read()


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
        if t.send_to_client and client_phone:
            recipients.append(client_phone)
        for r in _extra_recipients(t.recipients):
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
# Contexts — the values placeholders resolve to
# ------------------------------------------------------------------

def _sale_ctx(sale):
    return {
        "client": sale.client.name if sale.client_id else "customer",
        "receipt": sale.receipt_no,
        "kind": sale.get_kind_display(),
        "items": _items_summary(sale.lines.all()),
        "total": _money(sale.total),
        "paid": _money(sale.amount_paid),
        "balance": _money(sale.balance),
        "payment": _payments_summary(sale),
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


def _till_ctx(session, flow_rows):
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
    'delivery booked' text when the sale was ticked Deliver. Also the
    place POS sales' stock-outs get their low-stock check."""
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
    _low_stock_check(
        [l.item_id for l in sale.lines.all()],
        sale.branch_id,
        ctx["served_by"],
    )


def notify_delivery(delivery_id, event):
    """A delivery moved — EN_ROUTE on rider accept, DELIVERED on
    completion/confirmation, CANCELLED on cancel."""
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
    from .models import TillSession

    session = TillSession.objects.select_related(
        "branch", "closed_by"
    ).get(pk=session_id)
    _send_templates(
        Trigger.REPORT,
        "TILL_CLOSE",
        _till_ctx(session, flow_rows),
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
            "balance KES {balance}. We value your business — "
            "karibu tena!"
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
        "message": (
            "STOCK OUT — {company} {branch}: {items} issued on {date} "
            "at {time}. Reason: {reason}. Recorded by {served_by}. "
            "Stock levels updated in My Accountant."
        ),
    },
    {
        "trigger": Trigger.STOCK,
        "event": "LOW",
        "name": "Low stock alert",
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
        "message": (
            "{company} — {branch} daily report for {date}: collected "
            "KES {collected} (sales KES {sales}); expected in drawer "
            "KES {expected}; counted KES {counted}; variance KES "
            "{variance}. Till closed by {closed_by} at {time}."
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
        "address": "Mombasa Road, Nairobi",
        "rider": "Peter Otieno",
        "eta": "about 25 min",
        "status": "on the way",
        "action": "received into stock",
        "reason": "SUPPLIER DELIVERY",
        "collected": "45,800.00",
        "sales": "44,200.00",
        "expected": "46,300.00",
        "counted": "46,300.00",
        "variance": "0.00",
        "closed_by": "Mary Njeri",
        "served_by": "Mary Njeri",
        "branch": "Main Branch",
        "company": company_name(),
        "date": _fmt_date(timezone.now()),
        "time": _fmt_time(timezone.now()),
    }
    return base
