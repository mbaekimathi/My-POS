"""KRA receipt automation — hourly generation for the "Generated data"
views.

Configuration lives in the POS defaults `automation` group (the
Automation card on the KRA Data Setting page):

  enabled            — master switch
  start_time/end_time — "HH:MM" daily window receipts are stamped in
  receipts_per_day   — the day's quota, spread across the window
  receipts_min/max   — optional min–max receipts quota; each day draws
                       a seeded-random count inside it so no two days
                       look alike (overrides receipts_per_day)
  amount_min/max     — optional min–max daily target (whole KES), same
                       per-day draw (overrides the sample target)
  cron_key           — secret letting an external scheduler call
                       /api/kra/automation/run/ without a user JWT
  last_run           — ISO timestamp of the last generation pass

Each run fills the day's *due* slots — quota receipts whose stamped
time has already passed — so receipts accumulate through the day's
hours whether the runner is cron, the "Run now" button, or the lazy
catch-up in `KraSampleView`. Rows land on `GeneratedReceipt` — real
`Sale` rows are never written, so the actual books stay clean. Each
receipt clones a real sale from the branch's history — actual items
the client bought, real prices, client and till staff — so the
generated figures mirror real trading. Receipt numbers are `KR-…`,
numbered first → latest within each day — the counter restarts at 1
every new day, like a till numbering its slips per business day.
"""

import datetime
import random
import secrets
import string
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from types import SimpleNamespace

from django.db import IntegrityError
from django.db.models import Max, Sum
from django.utils import timezone

from accounts.models import User
from accounts.utils import filter_date_range
from inventory.models import Section, StoreItem

from .models import (
    Branch,
    Client,
    GeneratedReceipt,
    PosDefaultSettings,
    Sale,
    SaleLine,
    SalePayment,
    merged_pos_settings,
    pos_defaults,
    sale_kinds,
)

DEFAULTS = {
    "start_time": "08:00",
    "end_time": "18:00",
    "receipts_per_day": 20,
}

DEFAULT_TARGET = Decimal("10000")

# Kind mix — mostly till sales, some credit, the odd gift.
KIND_WEIGHTS = (
    (GeneratedReceipt.Kind.SALE, 78),
    (GeneratedReceipt.Kind.CREDIT, 15),
    (GeneratedReceipt.Kind.GIFT, 7),
)

# Payment-mode mix for paid sales — roughly a Kenyan till's spread.
MODE_WEIGHTS = (
    ("CASH", 52),
    ("MPESA", 26),
    ("MPESA_TILL", 12),
    ("MPESA_PAYBILL", 5),
    ("VISA", 5),
)

# Sample-synthesis kind mix — the "sales" sample category only holds
# paid + credit receipts (gifts are their own category).
SYNTH_KIND_WEIGHTS = (
    (GeneratedReceipt.Kind.SALE, 85),
    (GeneratedReceipt.Kind.CREDIT, 15),
)


def automation_cfg():
    """The `automation` defaults group with the generation fields
    normalised to usable values."""
    cfg = pos_defaults().get("automation") or {}
    out = dict(DEFAULTS)
    for k in DEFAULTS:
        if cfg.get(k) not in (None, ""):
            out[k] = cfg[k]
    out["enabled"] = cfg.get("enabled") is True
    out["frequency"] = cfg.get("frequency")
    out["filings"] = cfg.get("filings") or []
    out["cron_key"] = cfg.get("cron_key") or ""
    out["last_run"] = cfg.get("last_run")
    try:
        out["receipts_per_day"] = max(
            1, min(500, int(out["receipts_per_day"]))
        )
    except (TypeError, ValueError):
        out["receipts_per_day"] = DEFAULTS["receipts_per_day"]
    out["receipts_range"] = _cfg_range(
        cfg, "receipts_min", "receipts_max", 1, 500
    )
    out["amount_range"] = _cfg_range(
        cfg, "amount_min", "amount_max", 1, 100_000_000
    )
    return out


def _cfg_range(cfg, lo_key, hi_key, floor, cap):
    """The configured (min, max) for a per-day random pick, or None.

    A lone bound pairs with itself (a fixed value), reversed bounds
    swap, and out-of-limit values are ignored."""
    def num(key):
        try:
            v = int(cfg.get(key))
        except (TypeError, ValueError):
            return None
        return v if floor <= v <= cap else None

    lo, hi = num(lo_key), num(hi_key)
    if lo is None and hi is None:
        return None
    lo = lo if lo is not None else hi
    hi = hi if hi is not None else lo
    return (min(lo, hi), max(lo, hi))


def ensure_cron_key():
    """The key that lets an external scheduler hit the run endpoint —
    minted once and stored on the `automation` defaults group."""
    obj = PosDefaultSettings.get()
    data = dict(obj.data or {})
    auto = dict(data.get("automation") or {})
    if auto.get("cron_key"):
        return auto["cron_key"]
    key = secrets.token_urlsafe(24)
    auto["cron_key"] = key
    data["automation"] = auto
    obj.data = data
    obj.save(update_fields=["data"])
    return key


def _touch_last_run(now):
    obj = PosDefaultSettings.get()
    data = dict(obj.data or {})
    auto = dict(data.get("automation") or {})
    auto["last_run"] = now.isoformat()
    data["automation"] = auto
    obj.data = data
    obj.save(update_fields=["data"])


def _parse_hhmm(value, fallback):
    try:
        h, m = str(value).split(":")
        return datetime.time(int(h), int(m))
    except (ValueError, TypeError):
        h, m = fallback.split(":")
        return datetime.time(int(h), int(m))


def _weighted(rng, weighted):
    total = sum(w for _, w in weighted)
    roll = rng.random() * total
    acc = 0
    for value, w in weighted:
        acc += w
        if roll <= acc:
            return value
    return weighted[-1][0]


def _gen_kind_weights(branch, table):
    """The weighted kind table narrowed to the kinds the branch's POS
    actually offers — `cart.kinds` in the POS settings. A disabled
    type (credit, gift) never features in generated data; an empty
    result means the branch offers nothing generatable (e.g.
    quotations only) and the slot is skipped."""
    allowed = set(sale_kinds(branch))
    return [(k, w) for k, w in table if k in allowed]


def _daily_target():
    """The amount the day's generated receipts tally to — the sales
    category's generated-data target (`sample.targets.sales`), falling
    back to the shared `sample.target`."""
    cfg = pos_defaults().get("sample") or {}
    for raw in ((cfg.get("targets") or {}).get("sales"), cfg.get("target")):
        try:
            v = Decimal(str(raw))
            if v > 0:
                return v
        except (InvalidOperation, ValueError, TypeError):
            pass
    return DEFAULT_TARGET


def _whole(value):
    """Round to a whole-KES figure — real till data never carries
    cents."""
    return Decimal(str(value)).quantize(
        Decimal("1"), rounding=ROUND_HALF_UP
    )


def _split_amount(target, n, seed):
    """Split `target` across `n` slots with deterministic seeded
    weights, in whole KES — the same day always yields the same
    per-slot amounts."""
    rng = random.Random(seed)
    weights = [Decimal("0.5") + Decimal(str(rng.random())) for _ in range(n)]
    wsum = sum(weights)
    target = _whole(target)
    amounts, acc = [], Decimal("0")
    for i, w in enumerate(weights):
        if i < n - 1:
            amt = _whole(target * w / wsum)
        else:
            amt = target - acc
        if amt <= 0:
            amt = Decimal("1")
        amounts.append(amt)
        acc += amt
    return amounts


def _slot_times(n, window_start, window_end, day):
    """Deterministic stamped time per slot — a random instant inside
    the window, seeded by (day, slot) so repeated runs agree. Sorted
    so slot order matches stamped-time order: a day fills first →
    latest and (gen_date, slot) is already chronological."""
    span = max((window_end - window_start).total_seconds(), 0)
    return sorted(
        window_start
        + datetime.timedelta(
            seconds=random.Random(f"{day}:{i}").random() * span
        )
        for i in range(n)
    )


def _branch_items(branch):
    return list(
        StoreItem.objects.filter(
            branch=branch,
            section=Section.COUNTER,
            for_sale=True,
            is_suspended=False,
            min_selling_price__gt=0,
        ).values_list("name", "unit_of_measure", "min_selling_price")
    )


def _branch_users(branch):
    return [
        (" ".join(part for part in name if part).strip() or "System")
        for name in User.objects.filter(
            status=User.Status.APPROVED, branches=branch
        ).values_list("first_name", "last_name")
    ]


def _client_rows():
    """(id, name, phone) for real clients — buyer details for
    synthesized receipts whose source sale had no client."""
    return list(
        Client.objects.order_by("-id").values_list("id", "name", "phone")[
            :200
        ]
    )


def _sold_items(branch, start, end, limit=40):
    """(name, uom, price, qty-sold) rows — items the branch actually
    sold in the window, ranked by units. Both the clone pick and the
    fallback baskets draw from these so every generated line is an
    item that really moved in the period, not a random shelf pick."""
    qs = SaleLine.objects.filter(
        sale__branch=branch,
        sale__cancelled_at__isnull=True,
        sale__kind__in=[Sale.Kind.SALE, Sale.Kind.CREDIT],
    )
    qs = filter_date_range(qs, start, end, field="sale__created_at")
    return [
        (
            r["item_name"],
            r["unit_of_measure"] or "pc",
            r["price"] or Decimal("10"),
            r["qty"],
        )
        for r in qs.values("item_name", "unit_of_measure")
        .annotate(qty=Sum("qty"), price=Max("unit_price"))
        .order_by("-qty")[:limit]
    ]


def _branch_sales(branch):
    """Recent real, uncancelled sales for the branch — the pool
    generated receipts clone. Each entry carries the actual lines,
    client, till staff, tax stamp and payments of a sale that really
    happened, so generated data reads like the branch's own trading
    history rather than invented figures."""
    out = []
    for s in (
        Sale.objects.filter(
            branch=branch, cancelled_at__isnull=True, total__gt=0
        )
        .exclude(kind=Sale.Kind.QUOTATION)
        .select_related("client", "served_by")
        .prefetch_related("lines", "payments")
        .order_by("-created_at")[:400]
    ):
        lines = [
            {
                "item_name": l.item_name,
                "unit_of_measure": l.unit_of_measure,
                "qty": str(l.qty),
                "unit_price": str(l.unit_price),
                "serials": l.serials or [],
                "line_total": str(
                    (l.qty * l.unit_price).quantize(Decimal("0.01"))
                ),
            }
            for l in s.lines.all()
        ]
        if not lines:
            continue
        out.append(
            {
                "kind": s.kind,
                "total": s.total,
                "client_id": s.client_id,
                "client_name": s.client.name if s.client_id else "",
                "client_phone": (
                    (s.client.phone or "") if s.client_id else ""
                ),
                "served_by": (
                    s.served_by.full_name if s.served_by_id else ""
                ),
                "tax_applied": s.tax_applied,
                "tax_rate": s.tax_rate,
                "lines": lines,
                "payments": [
                    {"mode": p.mode, "amount": str(p.amount)}
                    for p in s.payments.all()
                ],
            }
        )
    return out


def _pick_source(pool, kind, amount, walk_in, rng, used=None, hot=None):
    """Choose the real sale a generated receipt clones.

    Candidates prefer the generated kind, then plain sales, then
    anything in the pool. For a walk-in, a client-less sale is used
    when available; otherwise a real client is picked first and the
    generated receipt reproduces the actual items that client bought.
    The slot's share of the daily target steers the pick toward sales
    whose totals come closest — one of the closest few, so a day's
    receipts don't all clone the same sale, and `used` (a set of
    already-cloned pool entries) pushes variety further. `hot` (the
    window's best sellers — item_name → qty) tips the closest few
    toward baskets containing the items the shop actually moves."""
    if not pool:
        return None
    cands = [c for c in pool if c["kind"] == kind]
    if not cands:
        cands = [c for c in pool if c["kind"] == Sale.Kind.SALE]
    if not cands:
        cands = pool
    if walk_in:
        walk = [c for c in cands if not c["client_id"]]
        if walk:
            cands = walk
    else:
        with_client = [c for c in cands if c["client_id"]]
        if with_client:
            by_client = {}
            for c in with_client:
                by_client.setdefault(c["client_id"], []).append(c)
            # Clients whose baskets can come near the share lead the
            # pick — a big-spender client shouldn't force a KES 60k
            # receipt into a KES 200 slot.
            best = sorted(
                by_client,
                key=lambda cid: min(
                    abs(c["total"] - amount) for c in by_client[cid]
                ),
            )
            cands = by_client[rng.choice(best[: min(5, len(best))])]
    if used is not None:
        fresh = [c for c in cands if id(c) not in used]
        if fresh:
            cands = fresh
    ranked = sorted(cands, key=lambda c: abs(c["total"] - amount))
    top = ranked[: min(5, len(ranked))]
    if hot:
        hot_names = set(hot)
        hit = [
            c
            for c in top
            if {l["item_name"] for l in c["lines"]} & hot_names
        ]
        if hit:
            top = hit
    pick = rng.choice(top)
    if used is not None:
        used.add(id(pick))
    return pick


def _mpesa_code(rng):
    return "Q" + "".join(
        rng.choices(string.ascii_uppercase + string.digits, k=9)
    )


def _gen_lines(items, amount, rng, hot=None):
    """SaleLine-shaped rows at real prices summing near `amount` —
    items the branch actually sold (or counter items when it has no
    sales), whole-KES figures like the real slips. `hot` (item_name →
    qty sold in the window) weights the pick toward the period's best
    sellers."""
    if not items:
        return [
            {
                "item_name": "Sale",
                "unit_of_measure": "pc",
                "qty": "1",
                "unit_price": str(_whole(amount)),
                "serials": [],
                "line_total": str(_whole(amount)),
            }
        ]
    n_picks = min(len(items), rng.randint(1, 3))
    budget = Decimal(str(amount))

    def weight(item):
        # Best sellers still lead, but items that fit what's left of
        # the receipt's share are favoured — a KES 200 slot shouldn't
        # land a KES 13,000 item it can't step down from.
        w = (float(hot.get(item[0]) or 0) + 1) if hot else 1.0
        price = float(item[2] or 0)
        if 0 < price <= float(budget):
            w *= 3
        elif price > 0:
            # Over budget — the cheaper it is, the better the fit.
            w *= max(0.05, float(budget) / price)
        return w

    pool, picks, seen = list(items), [], set()
    for it in rng.choices(pool, weights=[weight(x) for x in pool], k=n_picks * 6):
        if it[0] in seen:
            continue
        seen.add(it[0])
        picks.append(it)
        if len(picks) >= n_picks:
            break
    if not picks:
        picks = [rng.choice(items)]
    # Spend the budget in whole units at the items' real prices —
    # each line takes a fair cut of what's left.
    lines, left = [], budget
    for k, (name, uom, price) in enumerate(picks):
        # The item's own recorded/counter price, verbatim.
        price = Decimal(str(price)) if price else Decimal("10")
        if price <= 0:
            price = Decimal("10")
        part = left / max(1, len(picks) - k)
        qty = min(
            Decimal("10"),
            max(
                Decimal("1"),
                (part / price).to_integral_value(rounding=ROUND_HALF_UP),
            ),
        )
        lines.append(
            {
                "item_name": name,
                "unit_of_measure": uom,
                "qty": str(qty),
                "unit_price": str(price),
                "serials": [],
                "line_total": str(qty * price),
            }
        )
        left -= qty * price
    return lines


def _scale_lines(lines, amount):
    """Retune a cloned sale's basket toward `amount` — every line
    keeps its real counter price; only the quantities move (whole
    units), so the slip reads exactly like a real one. Returns lines
    summing near `amount`: the caller uses their actual sum as the
    receipt's total."""
    src_total = sum(
        (Decimal(str(l["line_total"])) for l in lines), Decimal("0")
    )
    if src_total <= 0:
        return list(lines)
    factor = Decimal(str(amount)) / src_total
    out, acc = [], Decimal("0")
    for l in lines:
        qty = Decimal(str(l.get("qty") or 1)) or Decimal("1")
        if qty == qty.to_integral_value():
            # Bulk buys happen, but a till slip rarely reads "×40".
            qty = min(
                Decimal("10"),
                max(
                    Decimal("1"),
                    (qty * factor).to_integral_value(
                        rounding=ROUND_HALF_UP
                    ),
                ),
            )
        else:
            # Weighed/bulk lines keep their decimal qty.
            qty = qty * factor
            qty = (
                qty.normalize()
                if qty != qty.to_integral_value()
                else qty.to_integral_value()
            )
        price = Decimal(str(l["unit_price"])) or Decimal("1")
        lt = qty * price
        out.append({**l, "qty": str(qty), "line_total": str(lt)})
        acc += lt
    # Still far over the share? Drop whole lines — a partial basket
    # is still a real sale — until what's left is within reach.
    amount = Decimal(str(amount))
    while acc > amount * Decimal("1.5") and len(out) > 1:
        j = min(
            range(len(out)),
            key=lambda j: abs(acc - Decimal(out[j]["line_total"]) - amount),
        )
        acc -= Decimal(out.pop(j)["line_total"])
    # Close what the qty snap left: add/remove whole units where a
    # line's price divides the drift, then round the tail's qty to the
    # nearest unit — the prices never budge.
    drift = Decimal(str(amount)) - acc
    for l in reversed(out):
        if not drift:
            break
        price = Decimal(l["unit_price"]) or Decimal("1")
        extra = drift / price
        if extra == extra.to_integral_value():
            qty = Decimal(l["qty"]) + extra
            if 1 <= qty <= 10:
                l["qty"] = str(qty)
                l["line_total"] = str(qty * price)
                drift = Decimal("0")
    if drift:
        l = out[-1]
        price = Decimal(l["unit_price"]) or Decimal("1")
        qty = min(
            Decimal("10"),
            max(
                Decimal("1"),
                (
                    (Decimal(l["line_total"]) + drift) / price
                ).to_integral_value(rounding=ROUND_HALF_UP),
            ),
        )
        l["qty"] = str(qty)
        l["line_total"] = str(qty * price)
    return out


def _scale_payments(payments, total, rng):
    """A cloned sale's payment rows scaled to `total`, with fresh
    M-Pesa codes — actual transaction refs are never reused."""
    src = sum(
        (Decimal(str(p["amount"])) for p in payments), Decimal("0")
    )
    if src <= 0:
        return []
    factor = total / src
    out, acc = [], Decimal("0")
    last = len(payments) - 1
    for i, p in enumerate(payments):
        amt = (
            _whole(total) - acc
            if i == last
            else _whole(Decimal(str(p["amount"])) * factor)
        )
        if amt <= 0:
            amt = Decimal("1")
        acc += amt
        out.append(
            {
                "mode": p["mode"],
                "amount": str(amt),
                "mpesa_code": (
                    _mpesa_code(rng)
                    if p["mode"] in SalePayment.MOBILE_MODES
                    else ""
                ),
            }
        )
    return out


def _spread_times(n, window_start, window_end, seed, now):
    """`n` sorted instants strided across the window's days, stamped
    inside business hours — receipts at 3am look wrong, and anything
    past `now` is pulled back to it."""
    days = []
    day = window_start.date()
    last_day = window_end.date()
    while day <= last_day:
        days.append(day)
        day += datetime.timedelta(days=1)
    if not days:
        days = [last_day]
    tz = window_end.tzinfo or timezone.get_current_timezone()
    out = []
    for i in range(n):
        d = days[(i * len(days)) // n]
        secs = random.Random(f"{seed}:t{i}").randint(7 * 3600, 21 * 3600)
        stamp = datetime.datetime.combine(
            d, datetime.time.min, tzinfo=tz
        ) + datetime.timedelta(seconds=secs)
        out.append(min(stamp, now))
    return sorted(out)


def receipt_day(gr):
    """The business day a generated receipt's number belongs to —
    `gen_date` for scheduler rows, the stamped day for synthesized
    ones. The `KR-` 4-digit counter restarts at 1 on each new day."""
    return getattr(gr, "gen_date", None) or timezone.localdate(
        gr.created_at
    )


def sample_receipts(
    branches, count, target, window_start, window_end, seed, now=None
):
    """Synthesise `count` receipts tallying `target` for the sample
    report — the generated views' receipt set when a receipt count is
    configured on the KRA Data Setting page (`sample.receipt_count`).

    Each receipt clones a real sale from the branch's recent history —
    the actual items the buyer bought at their real prices, with
    quantities retuned toward the receipt's share of the target —
    real client or walk-in details, till staff and the sale's tax
    stamp — falling back to items the branch actually sold when the
    branch has no sales history. Receipts land near their shares and
    the leftover rolls forward, so the set tallies the target within
    the prices' granularity. Returns GeneratedReceipt-shaped
    SimpleNamespaces; nothing is persisted.
    """
    now = now or timezone.now()
    branches = list(branches)
    if not branches or count < 1 or target <= 0:
        return []
    totals = _split_amount(target, count, f"{seed}:amt")
    times = _spread_times(count, window_start, window_end, seed, now)
    item_cache, user_cache, sale_cache, used_cache = {}, {}, {}, {}
    sold_cache = {}

    def sold_for(b):
        # Items the branch actually sold in the window — the clone
        # pick prefers their sales and fallback baskets draw only
        # from them, so generated lines mirror real trading.
        if b.pk not in sold_cache:
            sold_cache[b.pk] = _sold_items(b, window_start, window_end)
        return sold_cache[b.pk]

    def hot_for(b):
        return {name: qty for name, _, _, qty in sold_for(b)[:15]}

    clients = _client_rows()
    receipts = []
    remaining = Decimal(str(target))
    kind_cache = {}
    for i in range(count):
        rng = random.Random(f"{seed}:{i}")
        branch = branches[i % len(branches)]
        weights = kind_cache.setdefault(
            branch.pk, _gen_kind_weights(branch, SYNTH_KIND_WEIGHTS)
        )
        if not weights:
            # The branch offers nothing generatable (e.g. quotations
            # only) — a disabled type never features in the data.
            continue
        kind = _weighted(rng, weights)
        # Aim each receipt at its weighted share of what's still
        # unallocated — lines keep real prices so a receipt lands near
        # (not exactly on) its share, and the drift rolls into the
        # remaining receipts instead of faking prices to close it.
        weights_left = sum(totals[i:])
        share = (
            remaining * totals[i] / weights_left
            if weights_left > 0
            else remaining
        )
        if share <= 0:
            share = Decimal("1")
        walk_in = (
            kind == GeneratedReceipt.Kind.SALE and rng.random() < 0.5
        )
        src = _pick_source(
            sale_cache.setdefault(branch.pk, _branch_sales(branch)),
            kind,
            share,
            walk_in,
            rng,
            used_cache.setdefault(branch.pk, set()),
            hot=hot_for(branch),
        )
        if src is not None:
            # Even at qty 1 each the basket dwarfs its share — build
            # a small real-price basket instead of cloning a whale.
            min_total = sum(
                (Decimal(str(l["unit_price"])) for l in src["lines"]),
                Decimal("0"),
            )
            if min_total > max(share * 3, share + 2000):
                src = None
        if src is not None:
            lines = _scale_lines(src["lines"], share)
            total = sum(
                (Decimal(l["line_total"]) for l in lines), Decimal("0")
            )
            served_by = src["served_by"]
            tax_applied = src["tax_applied"]
            tax_rate = src["tax_rate"]
            if kind == GeneratedReceipt.Kind.SALE and src["payments"]:
                payments = _scale_payments(src["payments"], total, rng)
            elif kind == GeneratedReceipt.Kind.CREDIT:
                # A credit cloned from a real credit keeps its
                # (scaled) collections; from a paid sale it starts
                # unpaid.
                payments = (
                    _scale_payments(src["payments"], total, rng)
                    if src["kind"] == kind
                    else []
                )
            else:
                payments = []
        else:
            # No sale to clone — build the basket from items the
            # branch actually sold in the window (counter items only
            # when nothing sold there at all).
            sold = sold_for(branch)
            items = [(n, u, p) for n, u, p, _ in sold] or (
                item_cache.setdefault(branch.pk, _branch_items(branch))
            )
            lines = _gen_lines(items, share, rng, hot=hot_for(branch))
            total = sum(
                (Decimal(l["line_total"]) for l in lines), Decimal("0")
            )
            served_by = ""
            tax_cfg = merged_pos_settings(branch).get("tax") or {}
            tax_applied = bool(tax_cfg.get("enabled"))
            try:
                tax_rate = Decimal(str(tax_cfg.get("rate", 16)))
            except (InvalidOperation, ValueError, TypeError):
                tax_rate = Decimal("16")
            payments = []
        if kind == GeneratedReceipt.Kind.SALE and not payments:
            mode = _weighted(rng, MODE_WEIGHTS)
            payments = [
                {
                    "mode": mode,
                    "amount": str(total),
                    "mpesa_code": (
                        _mpesa_code(rng)
                        if mode in SalePayment.MOBILE_MODES
                        else ""
                    ),
                }
            ]
        # Buyer details — credits always name a buyer; sales keep the
        # cloned client or go walk-in about half the time. A source
        # sale without a client (or no sales history) borrows a real
        # client's id/name/phone so the buyer details are complete.
        client_id, client_name, client_phone = None, "", ""
        if kind != GeneratedReceipt.Kind.SALE or not walk_in:
            if src is not None:
                client_id = src["client_id"]
                client_name = src["client_name"]
                client_phone = src["client_phone"]
            if not client_name and clients:
                client_id, client_name, client_phone = rng.choice(clients)
                client_name = client_name or ""
                client_phone = client_phone or ""
        if not served_by:
            users = user_cache.setdefault(
                branch.pk, _branch_users(branch)
            )
            served_by = rng.choice(users) if users else "System"
        paid = sum(
            (Decimal(str(p["amount"])) for p in payments), Decimal("0")
        )
        remaining -= total
        receipts.append(
            SimpleNamespace(
                pk=-(i + 1),
                branch=SimpleNamespace(pk=branch.pk, name=branch.name),
                branch_id=branch.pk,
                kind=kind,
                client_id=client_id,
                client_name=client_name,
                client_phone=client_phone,
                served_by_name=served_by,
                total=total,
                lines=lines,
                payments=payments,
                tax_applied=tax_applied,
                tax_rate=tax_rate if tax_applied else None,
                created_at=times[i],
                amount_paid=paid,
                balance=max(total - paid, Decimal("0")),
                receipt_no="",
            )
        )
    return receipts


def run_automation(now=None, day=None):
    """Fill the day's due receipt slots — the hourly runner.

    `now`/`day` are injectable for tests and manual backfills
    (`?day=`); by default the run covers today up to the current time.
    Idempotent via the (gen_date, slot) unique constraint, so cron
    overlaps, "Run now" clicks and the lazy catch-up can never
    double-book a slot.
    """
    cfg = automation_cfg()
    if not cfg["enabled"]:
        return {
            "enabled": False,
            "created": 0,
            "detail": "Auto generation is off.",
        }

    now = now or timezone.now()
    today = timezone.localdate(now)
    day = day or today

    tz = timezone.get_current_timezone()
    start_t = _parse_hhmm(cfg["start_time"], DEFAULTS["start_time"])
    end_t = _parse_hhmm(cfg["end_time"], DEFAULTS["end_time"])
    window_start = datetime.datetime.combine(day, start_t, tzinfo=tz)
    window_end = datetime.datetime.combine(day, end_t, tzinfo=tz)
    if window_end <= window_start:
        # Overnight window (e.g. 18:00 → 02:00) rolls into the next day.
        window_end += datetime.timedelta(days=1)

    # A slot is due once its stamped time has passed: a past-day run
    # fills the whole window, a future day fills nothing yet.
    if day < today:
        horizon = window_end
    elif day > today:
        horizon = window_start
    else:
        horizon = min(now, window_end)

    branches = list(
        Branch.objects.filter(suspended_at__isnull=True).order_by("pk")
    )
    if not branches:
        return {
            "enabled": True,
            "created": 0,
            "detail": "No active branches to generate under.",
        }

    # The day's quota and target — a seeded-random draw inside the
    # configured min–max ranges when they're set (seeded on the date,
    # so a re-run of the same day agrees while consecutive days vary —
    # no visible sequence), else the fixed fallbacks.
    n = cfg["receipts_per_day"]
    receipts_range = cfg.get("receipts_range")
    if receipts_range:
        n = random.Random(f"{day}:quota").randint(*receipts_range)
    times = _slot_times(n, window_start, window_end, day)
    due = [i for i in range(n) if times[i] <= horizon]
    if due:
        existing = set(
            GeneratedReceipt.objects.filter(gen_date=day).values_list(
                "slot", flat=True
            )
        )
        due = [i for i in due if i not in existing]
    if not due:
        _touch_last_run(now)
        return {"enabled": True, "created": 0, "day": str(day), "due": 0}

    daily = _daily_target()
    amount_range = cfg.get("amount_range")
    if amount_range:
        daily = Decimal(
            random.Random(f"{day}:target").randint(*amount_range)
        )
    totals = _split_amount(daily, n, f"{day}:amt")
    # Lines keep real counter prices, so a receipt lands near — not
    # exactly on — its share. The leftover rolls forward: each slot
    # aims at its weighted cut of what's still unallocated (minus
    # whatever earlier slots already generated).
    spent = GeneratedReceipt.objects.filter(gen_date=day).aggregate(
        s=Sum("total")
    )["s"] or Decimal("0")
    remaining = Decimal(str(daily)) - Decimal(str(spent))
    item_cache, user_cache, sale_cache, used_cache = {}, {}, {}, {}
    sold_cache = {}

    def sold_for(b):
        # Items the branch recently sold steer the clone pick and are
        # all the fallback baskets draw from — a 90-day lookback
        # stands in for "that period".
        if b.pk not in sold_cache:
            sold_cache[b.pk] = _sold_items(
                b, day - datetime.timedelta(days=90), window_end
            )
        return sold_cache[b.pk]

    def hot_for(b):
        return {name: qty for name, _, _, qty in sold_for(b)[:15]}

    clients = _client_rows()
    created = 0
    kind_cache = {}
    for pos, i in enumerate(due):
        rng = random.Random(f"{day}:{i}")
        branch = branches[i % len(branches)]
        weights = kind_cache.setdefault(
            branch.pk, _gen_kind_weights(branch, KIND_WEIGHTS)
        )
        if not weights:
            # The branch offers nothing generatable (e.g. quotations
            # only) — a disabled type never features in the data.
            continue
        kind = _weighted(rng, weights)
        weights_left = sum(totals[j] for j in due[pos:])
        target = (
            remaining * totals[i] / weights_left
            if weights_left > 0
            else remaining
        )
        if target <= 0:
            target = Decimal("1")
        walk_in = (
            kind == GeneratedReceipt.Kind.SALE and rng.random() < 0.55
        )
        src = _pick_source(
            sale_cache.setdefault(branch.pk, _branch_sales(branch)),
            kind,
            target,
            walk_in,
            rng,
            used_cache.setdefault(branch.pk, set()),
            hot=hot_for(branch),
        )
        if src is not None:
            # Even at qty 1 each the basket dwarfs its share — build
            # a small real-price basket instead of cloning a whale.
            min_total = sum(
                (Decimal(str(l["unit_price"])) for l in src["lines"]),
                Decimal("0"),
            )
            if min_total > max(target * 3, target + 2000):
                src = None
        if src is not None:
            # Clone a sale that really happened — actual items, client,
            # till staff and tax stamp — quantities retuned toward the
            # slot's share; the receipt's total is the lines' honest
            # sum at real prices.
            lines = _scale_lines(src["lines"], target)
            total = sum(
                (Decimal(l["line_total"]) for l in lines), Decimal("0")
            )
            client_id = src["client_id"]
            client_name = src["client_name"]
            client_phone = src["client_phone"]
            served_by = src["served_by"]
            tax_applied = src["tax_applied"]
            tax_rate = src["tax_rate"]
            if kind == GeneratedReceipt.Kind.SALE and src["payments"]:
                payments = _scale_payments(src["payments"], total, rng)
            elif kind == GeneratedReceipt.Kind.CREDIT:
                # Only a real credit sale carries collections — a
                # credit cloned from a paid sale starts unpaid.
                payments = (
                    _scale_payments(src["payments"], total, rng)
                    if src["kind"] == kind
                    else []
                )
            else:
                payments = []
            if kind == GeneratedReceipt.Kind.SALE and not payments:
                mode = _weighted(rng, MODE_WEIGHTS)
                payments = [
                    {
                        "mode": mode,
                        "amount": str(total),
                        "mpesa_code": (
                            _mpesa_code(rng)
                            if mode in SalePayment.MOBILE_MODES
                            else ""
                        ),
                    }
                ]
        else:
            # No sales history to clone — synthesise from items the
            # branch actually sold (counter items only when it has
            # none), quantities retuned toward the slot's share.
            sold = sold_for(branch)
            items = [(n, u, p) for n, u, p, _ in sold] or (
                item_cache.setdefault(branch.pk, _branch_items(branch))
            )
            lines = _gen_lines(items, target, rng, hot=hot_for(branch))
            total = sum(
                (Decimal(l["line_total"]) for l in lines), Decimal("0")
            )
            client_id = None
            client_name = ""
            client_phone = ""
            if not walk_in and clients:
                client_id, client_name, client_phone = rng.choice(clients)
                client_name = client_name or ""
                client_phone = client_phone or ""
            served_by = ""
            tax_cfg = merged_pos_settings(branch).get("tax") or {}
            tax_applied = bool(tax_cfg.get("enabled"))
            try:
                tax_rate = Decimal(str(tax_cfg.get("rate", 16)))
            except (InvalidOperation, ValueError, TypeError):
                tax_rate = Decimal("16")
            if kind == GeneratedReceipt.Kind.SALE:
                mode = _weighted(rng, MODE_WEIGHTS)
                payments = [
                    {
                        "mode": mode,
                        "amount": str(total),
                        "mpesa_code": (
                            _mpesa_code(rng)
                            if mode in SalePayment.MOBILE_MODES
                            else ""
                        ),
                    }
                ]
            else:
                payments = []
        if not served_by:
            users = user_cache.setdefault(
                branch.pk, _branch_users(branch)
            )
            served_by = rng.choice(users) if users else "System"
        try:
            GeneratedReceipt.objects.create(
                branch=branch,
                gen_date=day,
                slot=i,
                kind=kind,
                client_id=client_id,
                client_name=client_name,
                client_phone=client_phone,
                served_by_name=served_by,
                total=total,
                lines=lines,
                payments=payments,
                tax_applied=tax_applied,
                tax_rate=tax_rate if tax_applied else None,
                created_at=times[i],
            )
            created += 1
            remaining -= total
        except IntegrityError:
            # A concurrent run already filled the slot — idempotent.
            pass
    _touch_last_run(now)
    return {
        "enabled": True,
        "created": created,
        "day": str(day),
        "due": len(due),
        "window": [
            window_start.isoformat(),
            window_end.isoformat(),
        ],
        "receipts_per_day": n,
    }


def _payment_status(gr):
    paid = gr.amount_paid
    if paid >= gr.total and gr.total > 0:
        return "CONFIRMED"
    return "PARTIAL" if paid > 0 else "PENDING"


def generated_summary_row(gr, seq=None):
    """A SaleSummarySerializer-shaped row — the generated views render
    the exact receipts-list UI from it. `generated: true` flags it so
    the frontend opens the read-only generated detail. `seq` is the
    receipt's position first → latest inside its day — the displayed
    `KR-` 4-digit number, so the count restarts at 1 every new day."""
    pay_status = _payment_status(gr)
    confirmed = pay_status == "CONFIRMED" or gr.kind == (
        GeneratedReceipt.Kind.GIFT
    )
    at = timezone.localtime(gr.created_at).isoformat()
    # Units moved + the collected channel split — the generated sales
    # analytics fold these into the same day-table the real view shows.
    items_qty = sum(
        (Decimal(str(l.get("qty", 0))) for l in gr.lines or []),
        Decimal("0"),
    )
    paid_modes = {}
    for p in gr.payments or []:
        mode = p.get("mode") or "CASH"
        paid_modes[mode] = paid_modes.get(mode, Decimal("0")) + Decimal(
            str(p.get("amount", 0))
        )
    return {
        "id": gr.pk,
        "generated": True,
        "receipt_no": (
            f"KR-{seq:04d}" if seq is not None else gr.receipt_no
        ),
        "branch": gr.branch_id,
        "branch_name": gr.branch.name,
        "kind": gr.kind,
        "client": gr.client_id,
        "client_name": gr.client_name or None,
        "client_phone": gr.client_phone or None,
        "served_by": None,
        "served_by_name": gr.served_by_name or None,
        "total": str(gr.total),
        "amount_paid": str(gr.amount_paid),
        "balance": str(gr.balance),
        "payment_status": pay_status,
        "is_cancelled": False,
        "cancelled_at": None,
        "cancelled_by_name": None,
        "is_confirmed": confirmed,
        "confirmed_at": at if confirmed else None,
        "confirmed_by_name": (gr.served_by_name or None) if confirmed else None,
        "line_count": len(gr.lines or []),
        "items_qty": str(items_qty),
        "paid_modes": {m: str(a) for m, a in paid_modes.items()},
        "client_ref": None,
        "stock_conflict": False,
        "etims_rcpt_sign": None,
        "tax_applied": gr.tax_applied,
        "tax_rate": str(gr.tax_rate) if gr.tax_rate is not None else None,
        "created_at": at,
    }


def generated_detail_payload(gr, seq=None):
    """A SaleSerializer-shaped payload — the receipts detail modal
    renders it unchanged; `generated: true` switches it read-only."""
    summary = generated_summary_row(gr, seq=seq)
    at = summary["created_at"]
    tax_amount = None
    if gr.tax_applied and gr.tax_rate:
        rate = gr.tax_rate / Decimal("100")
        taxable = (gr.total / (Decimal("1") + rate)).quantize(
            Decimal("0.01")
        )
        tax_amount = str(gr.total - taxable)
    return {
        **summary,
        "verification_code": None,
        "kind_changes": [],
        "status_changes": [],
        "lines": [
            {
                "id": i + 1,
                "item": None,
                "item_name": l.get("item_name"),
                "unit_of_measure": l.get("unit_of_measure") or "",
                "qty": l.get("qty"),
                "unit_price": l.get("unit_price"),
                "serials": l.get("serials") or [],
                "line_total": l.get("line_total"),
            }
            for i, l in enumerate(gr.lines or [])
        ],
        "payments": [
            {
                "id": i + 1,
                "mode": p.get("mode"),
                "amount": p.get("amount"),
                "mpesa_code": p.get("mpesa_code") or "",
                "created_by_name": gr.served_by_name or None,
                "created_at": at,
            }
            for i, p in enumerate(gr.payments or [])
        ],
        "synced_at": None,
        "etims_invoice": None,
        "tax_amount": tax_amount,
        "delivery": None,
    }
