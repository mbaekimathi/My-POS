"""The public client portal — the account page a client opens from the
{portal} link dropped into checkout/delivery/manual SMS templates.

Access is a capability URL: `Client.portal_token` is a 192-bit random
secret minted lazily by `portal_token_for`, so the link is
unguessable, needs no login and never touches the staff API — the view
serves only `portal_payload`, which is built strictly from
`client.sales` (a `?doc=<id>` that isn't the client's own sale simply
isn't found). Tokens rotate by re-minting the field; old links die.
"""

import secrets
from decimal import Decimal

from django.conf import settings

from .models import Client, Sale, pos_defaults

RECENT_LIMIT = 40
GIFT_LIMIT = 60


def portal_token_for(client):
    """The client's portal secret — minted on first use.

    Lazy so existing clients and name-only walk-ins only ever get a
    token once a link actually needs it. The conditional update keeps
    two racing sends from minting different tokens."""
    if client.portal_token:
        return client.portal_token
    for _ in range(3):
        token = secrets.token_urlsafe(24)
        claimed = Client.objects.filter(
            pk=client.pk, portal_token__isnull=True
        ).update(portal_token=token)
        if claimed:
            client.portal_token = token
            return token
        client.refresh_from_db(fields=["portal_token"])
        if client.portal_token:
            return client.portal_token
    return client.portal_token


def portal_base_url():
    """The public web origin links are built on — the POS defaults
    `company.website` first (edited under Settings → defaults), then
    the PORTAL_BASE_URL env, then the Vite dev server under DEBUG."""
    base = (
        (pos_defaults().get("company") or {}).get("website") or ""
    ).strip()
    if not base:
        base = getattr(settings, "PORTAL_BASE_URL", "") or ""
    if not base and settings.DEBUG:
        base = "http://127.0.0.1:5173"
    if base and "://" not in base:
        base = "https://" + base
    return base.rstrip("/")


def portal_url(client, sale=None):
    """The link `{portal}` renders to — /portal/<token>/doc/<sale> so
    the portal opens on the sale's own view (receipt, credit statement,
    gifts or quotation); the bare account page when sale is None.
    Empty string while no public base URL is configured."""
    if client is None:
        return ""
    base = portal_base_url()
    if not base:
        return ""
    url = f"{base}/portal/{portal_token_for(client)}"
    if sale is not None:
        url += f"/doc/{sale.pk}"
    return url


def _money(value):
    return str(Decimal(str(value or 0)).quantize(Decimal("0.01")))


def _tax_amount(sale):
    """VAT inside the (VAT-inclusive) total — mirrors
    SaleSerializer.get_tax_amount."""
    if not sale.tax_applied or not sale.tax_rate or sale.total is None:
        return None
    rate = sale.tax_rate / Decimal("100")
    taxable = (sale.total / (Decimal("1") + rate)).quantize(
        Decimal("0.01")
    )
    return _money(sale.total - taxable)


def _doc(sale, *, detail):
    """One sale as the portal shows it. `detail` adds the line items +
    payment instalments; the lists stay receipt-level (no lines) so a
    link reveals the document it names and the rest stays a statement.
    """
    paid = sale.amount_paid
    row = {
        "id": sale.pk,
        "receipt_no": sale.receipt_no,
        "offline_receipt_no": sale.offline_receipt_no,
        "kind": sale.kind,
        "created_at": sale.created_at.isoformat(),
        "branch": sale.branch.name if sale.branch_id else "",
        "total": _money(sale.total),
        "paid": _money(paid),
        "balance": _money(max(sale.total - paid, Decimal("0"))),
        "payment_status": sale.payment_status,
        "cancelled": sale.is_cancelled,
    }
    if not detail:
        return row
    row.update(
        {
            "served_by": (
                sale.served_by.full_name if sale.served_by_id else ""
            ),
            "tax_applied": sale.tax_applied,
            "tax_rate": (
                str(sale.tax_rate) if sale.tax_rate is not None else None
            ),
            "tax_amount": _tax_amount(sale),
            "lines": [
                {
                    "item_name": l.item_name,
                    "unit_of_measure": l.unit_of_measure,
                    "qty": str(l.qty.normalize()),
                    "unit_price": _money(l.unit_price),
                    "line_total": _money(l.line_total),
                    "serials": l.serials or [],
                }
                for l in sale.lines.all()
            ],
            "payments": [
                {
                    "mode": p.get_mode_display(),
                    "amount": _money(p.amount),
                    "mpesa_code": p.mpesa_code or "",
                    "created_at": p.created_at.isoformat(),
                }
                for p in sale.payments.all()
            ],
            "delivery": (
                {
                    "status": sale.delivery.get_status_display(),
                    "address": sale.delivery.address,
                }
                if getattr(sale, "delivery", None)
                else None
            ),
        }
    )
    return row


def portal_payload(client, doc_id=None):
    """Everything the portal renders for one client — and nothing else.

    `summary` holds the headline figures; `focus` is the full document
    a ?doc= link names (its lines + instalments); `credits` is the
    running credit statement (balances, not itemised); `gifts` carries
    every gift's breakdown; `recent` is the latest activity across all
    kinds at receipt level.
    """
    base_qs = (
        Sale.objects.filter(client=client)
        .select_related("branch", "served_by")
        .prefetch_related("lines", "payments", "delivery")
    )

    focus = (
        base_qs.filter(pk=doc_id).first()
        if doc_id
        else None
    )

    credits = [
        _doc(s, detail=False)
        for s in base_qs.filter(
            kind=Sale.Kind.CREDIT
        ).order_by("created_at", "id")
    ]
    gifts = [
        _doc(s, detail=True)
        for s in base_qs.filter(
            kind=Sale.Kind.GIFT, cancelled_at__isnull=True
        ).order_by("-created_at")[:GIFT_LIMIT]
    ]
    recent = [
        _doc(s, detail=False)
        for s in base_qs.order_by("-created_at")[:RECENT_LIMIT]
    ]

    credit_balance = sum(
        (Decimal(r["balance"]) for r in credits if not r["cancelled"]),
        Decimal("0"),
    )
    live = [r for r in recent if not r["cancelled"]]
    unpaid_sales = sum(
        (Decimal(r["balance"]) for r in live if r["kind"] == "SALE"),
        Decimal("0"),
    )
    purchases = sum(
        (
            Decimal(r["total"])
            for r in live
            if r["kind"] in (Sale.Kind.SALE, Sale.Kind.CREDIT)
        ),
        Decimal("0"),
    )
    counts = base_qs.filter(cancelled_at__isnull=True)
    by_kind = {k: 0 for k in Sale.Kind.values}
    for row in counts.values_list("kind", flat=True):
        by_kind[row] = by_kind.get(row, 0) + 1

    company = dict(pos_defaults().get("company") or {})
    company.pop("kra_pin", None)  # internal — never leave the staff API

    return {
        "client": {
            "name": client.name,
            "since": client.created_at.date().isoformat(),
        },
        "company": {
            k: str(v) for k, v in company.items() if v
        },
        "summary": {
            "credit_balance": _money(credit_balance),
            "unpaid_sales": _money(unpaid_sales),
            "purchases": _money(purchases),
            "receipts": by_kind.get(Sale.Kind.SALE, 0),
            "credits": by_kind.get(Sale.Kind.CREDIT, 0),
            "gifts": by_kind.get(Sale.Kind.GIFT, 0),
            "quotations": by_kind.get(Sale.Kind.QUOTATION, 0),
        },
        "focus": _doc(focus, detail=True) if focus else None,
        "credits": credits,
        "gifts": gifts,
        "recent": recent,
    }
