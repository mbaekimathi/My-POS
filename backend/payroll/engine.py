"""Payroll computation engine.

All rates come from the database (PayeBand / StatutoryRate), versioned by
effective_from — nothing statutory is hardcoded here. compute_employee()
returns a plain dict snapshot that is frozen onto the Payslip row, so a
historical payslip never changes when salaries or rates are edited later.
"""

import calendar
from decimal import Decimal, ROUND_HALF_UP

from django.db.models import F, Q, Sum

from .models import (
    AdvanceRecovery,
    DeductionEntry,
    PayeBand,
    PayrollRun,
    Payslip,
    SalaryAdvance,
    StatutoryRate,
)

CENT = Decimal("0.01")


def _q(value):
    return Decimal(value).quantize(CENT, rounding=ROUND_HALF_UP)


def rates_for(on_date):
    """The PAYE band set and statutory params in force on `on_date` —
    the newest effective_from at or before it for each key."""
    bands = list(
        PayeBand.objects.filter(effective_from__lte=on_date).order_by("lower")
    )
    statutory = {}
    for row in (
        StatutoryRate.objects.filter(effective_from__lte=on_date)
        .order_by("key", "-effective_from")
    ):
        statutory.setdefault(row.key, row.params)
    return {
        "bands": [
            {"lower": b.lower, "upper": b.upper, "rate": b.rate}
            for b in bands
        ],
        "statutory": statutory,
    }


def _paye(taxable_income, bands, personal_relief):
    """Marginal PAYE over the bands, then less monthly personal relief."""
    tax = Decimal("0")
    for band in bands:
        lower = Decimal(band["lower"])
        upper = band["upper"]
        rate = Decimal(band["rate"]) / 100
        if taxable_income <= lower:
            break
        span = taxable_income - lower if upper is None else min(
            taxable_income, Decimal(upper)
        ) - lower
        tax += span * rate
        if upper is not None and taxable_income <= Decimal(upper):
            break
    return max(Decimal("0"), tax - Decimal(personal_relief))


def _nssf(gross, params):
    """Tier I + Tier II NSSF from {rate, lel, uel} params."""
    rate = Decimal(str(params.get("rate", 0))) / 100
    lel = Decimal(str(params.get("lel", 0)))
    uel = Decimal(str(params.get("uel", 0)))
    tier1 = min(gross, lel) * rate
    tier2 = max(Decimal("0"), min(gross, uel) - lel) * rate
    return tier1 + tier2


def _pct(gross, params, rate_key="rate"):
    return gross * Decimal(str(params.get(rate_key, 0))) / 100


def _sha(gross, params):
    amount = _pct(gross, params)
    floor = Decimal(str(params.get("min", 0)))
    return max(amount, floor) if gross > 0 else Decimal("0")


def _proration(profile, period_start, period_end):
    """Fraction of the period the contract covers — prorates fixed pay
    for mid-month hires/exits. Returns (factor, days_paid, days_in_period)."""
    days = (period_end - period_start).days + 1
    start = period_start
    end = period_end
    if profile and profile.contract_start and profile.contract_start > start:
        start = profile.contract_start
    if profile and profile.contract_end and profile.contract_end < end:
        end = profile.contract_end
    if end < start:
        return Decimal("0"), 0, days
    paid = (end - start).days + 1
    return Decimal(paid) / Decimal(days), paid, days


# Pay items in these categories are fixed monthly amounts — they prorate
# for mid-month hires/exits. OVERTIME/LOAN/SACCO/OTHER are already the
# exact amounts owed, so they never prorate.
PRORATED_CATEGORIES = {"BASIC", "ALLOWANCE"}


def compute_employee(
    user, period_start, period_end, exclude_advance_ids=(), payslip=None
):
    """Full payslip computation for one employee over the period.
    `payslip` is the slip being recomputed on a draft recalculate —
    deduction entries already stamped to it are kept in the computation
    alongside freshly applied ones."""
    profile = getattr(user, "payroll_profile", None)
    factor, days_paid, days_in_period = _proration(
        profile, period_start, period_end
    )

    # Salary advances outstanding this period — recovered below, and
    # also the gate for "after advances" deductions, which hold until
    # every advance is cleared then resume automatically.
    advances_open = user.salary_advances.filter(
        issued_on__lte=period_end, recovered__lt=F("amount")
    ).exists()

    earnings = []
    deductions = []

    # Basic salary from the profile — a taxable BASIC earning, so it
    # prorates for mid-month hires/exits like assigned BASIC items.
    basic = Decimal(getattr(profile, "basic_salary", 0) or 0)
    if basic > 0:
        prorated = factor < 1
        earnings.append(
            {
                "name": "Basic salary",
                "category": "BASIC",
                "amount": str(_q(basic * factor)) if prorated else str(_q(basic)),
                "base_amount": str(basic) if prorated else None,
                "taxable": True,
            }
        )

    for line in (
        user.pay_items.filter(is_active=True, pay_item__is_active=True)
        .select_related("pay_item")
    ):
        item = line.pay_item
        if (
            item.kind == "DEDUCTION"
            and line.after_advances
            and advances_open
        ):
            continue
        amount = Decimal(line.amount)
        prorated = (
            item.category in PRORATED_CATEGORIES and factor < 1
        )
        applied = _q(amount * factor) if prorated else _q(amount)
        entry = {
            "name": item.name,
            "category": item.category,
            "amount": str(applied),
            "base_amount": str(amount) if prorated else None,
        }
        if item.kind == "EARNING":
            entry["taxable"] = item.taxable
            earnings.append(entry)
        else:
            deductions.append(entry)

    # Applied deduction-log entries — one-off breakages/losses/deficits
    # ticked for this month's pay. Entries already stamped to the slip
    # being recomputed stay; still-unstamped applied ones join now.
    log_entries = list(
        user.deduction_entries.filter(
            Q(applied_at__isnull=False)
            & Q(payment__isnull=True)
            & (Q(payslip__isnull=True) | Q(payslip=payslip))
        ).order_by("incident_on", "id")
    )
    for entry in log_entries:
        name = entry.kind
        if entry.description:
            name = f"{name} · {entry.description}"
        deductions.append(
            {
                "name": name,
                "category": entry.category,
                "amount": str(_q(entry.amount)),
                "base_amount": None,
            }
        )

    gross = sum(Decimal(e["amount"]) for e in earnings)
    taxable_earnings = sum(
        Decimal(e["amount"]) for e in earnings if e["taxable"]
    )

    rates = rates_for(period_end)
    stat = rates["statutory"]
    nssf = _q(_nssf(gross, stat.get("NSSF", {})))
    # NSSF is an allowable deduction — it comes off pay before PAYE.
    taxable_income = max(Decimal("0"), taxable_earnings - nssf)
    relief = str(stat.get("PERSONAL_RELIEF", {}).get("amount", 0))
    paye = _q(_paye(taxable_income, rates["bands"], relief))
    sha = _q(_sha(gross, stat.get("SHA", {})))
    ahl = _q(_pct(gross, stat.get("AHL", {}), "employee_rate"))

    other_deductions = sum(Decimal(d["amount"]) for d in deductions)

    # Salary-advance recovery — deduct each outstanding advance's
    # installment (or full balance when monthly_recovery is 0), oldest
    # first, capped so net pay never drops below zero.
    advance_recoveries = []
    headroom = gross - paye - nssf - sha - ahl - other_deductions
    for adv in (
        user.salary_advances.filter(
            issued_on__lte=period_end, recovered__lt=F("amount")
        )
        .exclude(pk__in=exclude_advance_ids)
        .order_by("issued_on", "id")
    ):
        outstanding = adv.amount - adv.recovered
        due = (
            outstanding
            if adv.monthly_recovery <= 0
            else min(outstanding, adv.monthly_recovery)
        )
        take = _q(min(due, max(headroom, Decimal("0"))))
        if take <= 0:
            break
        headroom -= take
        deductions.append(
            {
                "name": f"Advance recovery · {adv.advance_number}",
                "category": "ADVANCE",
                "amount": str(take),
                "base_amount": None,
            }
        )
        advance_recoveries.append(
            {"advance_id": adv.id, "amount": str(take)}
        )
    other_deductions += sum(
        Decimal(r["amount"]) for r in advance_recoveries
    )

    statutory = [
        {"name": "PAYE", "amount": str(paye)},
        {"name": "NSSF", "amount": str(nssf)},
        {"name": "SHA", "amount": str(sha)},
        {"name": "Affordable Housing Levy", "amount": str(ahl)},
    ]
    total_deductions = paye + nssf + sha + ahl + other_deductions

    return {
        "gross": _q(gross),
        "taxable": _q(taxable_income),
        "paye": paye,
        "nssf": nssf,
        "sha": sha,
        "ahl": ahl,
        "other_deductions": _q(other_deductions),
        "net": _q(gross - total_deductions),
        "breakdown": {
            "employee": {
                "name": user.full_name,
                "login_code": user.login_code,
                "role": user.get_role_display(),
                "id_number": profile.id_number if profile else "",
                "kra_pin": profile.kra_pin if profile else "",
                "nssf_number": profile.nssf_number if profile else "",
                "sha_number": profile.sha_number if profile else "",
                "contract_status": (
                    profile.get_contract_status_display() if profile else ""
                ),
                "bank_name": profile.bank_name if profile else "",
                "bank_branch": profile.bank_branch if profile else "",
                "bank_code": profile.bank_code if profile else "",
                "bank_account": profile.bank_account if profile else "",
                "account_name": (
                    profile.effective_account_name if profile else user.full_name
                ),
                "mpesa_phone": (
                    profile.effective_mpesa_phone if profile else user.phone
                ),
                "payment_method": (
                    profile.payment_method if profile else ""
                ),
            },
            "proration": {
                "days_paid": days_paid,
                "days_in_period": days_in_period,
                "factor": str(_q(factor)),
                "applied": factor < 1,
            },
            "earnings": earnings,
            "deductions": deductions,
            "statutory": statutory,
            "advance_recoveries": advance_recoveries,
            "deduction_entry_ids": [e.id for e in log_entries],
            "taxable_earnings": str(_q(taxable_earnings)),
            "taxable_income": str(_q(taxable_income)),
            "personal_relief": relief,
            "rates": {
                "bands": [
                    {
                        "lower": str(b["lower"]),
                        "upper": str(b["upper"]) if b["upper"] else None,
                        "rate": str(b["rate"]),
                    }
                    for b in rates["bands"]
                ],
                "statutory": stat,
            },
        },
    }


def _period_bounds(year, month):
    last = calendar.monthrange(year, month)[1]
    import datetime

    return (
        datetime.date(year, month, 1),
        datetime.date(year, month, last),
    )


def generate_payslips(run):
    """(Re)compute every payslip in a DRAFT run. Employees already on the
    run keep their payslip number; new employees continue the sequence —
    numbers never get reused inside a run."""
    from accounts.models import User

    period_start, period_end = _period_bounds(
        run.period_year, run.period_month
    )
    employees = (
        User.objects.filter(payroll_profile__isnull=False)
        .select_related("payroll_profile")
        .prefetch_related("pay_items__pay_item")
        .order_by("first_name", "last_name")
    )
    existing = {p.employee_id: p for p in run.payslips.all()}
    seq = run.payslips.count()
    created = []
    for user in employees:
        slip = existing.get(user.id)
        # Manual pay-time recoveries on this slip stay — exclude those
        # advances so a recalculate doesn't deduct the same installment
        # twice.
        manual_ids = (
            set(
                slip.advance_recoveries.filter(
                    payment__isnull=False
                ).values_list("advance_id", flat=True)
            )
            if slip is not None
            else ()
        )
        result = compute_employee(
            user,
            period_start,
            period_end,
            exclude_advance_ids=manual_ids,
            payslip=slip,
        )
        if slip is None:
            seq += 1
            slip = Payslip(
                run=run,
                employee=user,
                payslip_number=(
                    f"PS-{run.period_year}{run.period_month:02d}-{seq:04d}"
                ),
            )
            created.append(slip)
        for key in (
            "gross", "taxable", "paye", "nssf", "sha", "ahl",
            "other_deductions", "net", "breakdown",
        ):
            setattr(slip, key, result[key])
        slip.save()
        # Stamp the deduction-log entries this slip deducted, and release
        # any it no longer covers (unapplied since the last recalculate).
        entry_ids = result["breakdown"]["deduction_entry_ids"]
        DeductionEntry.objects.filter(pk__in=entry_ids).update(
            payslip=slip
        )
        DeductionEntry.objects.filter(payslip=slip).exclude(
            pk__in=entry_ids
        ).update(payslip=None)
        # Rebuild the engine's advance-recovery rows to match the fresh
        # snapshot; manual pay-time rows are left untouched.
        slip.advance_recoveries.filter(payment__isnull=True).delete()
        AdvanceRecovery.objects.bulk_create(
            AdvanceRecovery(
                advance_id=r["advance_id"],
                payslip=slip,
                amount=Decimal(r["amount"]),
            )
            for r in result["breakdown"]["advance_recoveries"]
        )
        # remove() after .all() snapshot — employees who lost their
        # profile keep the last computed slip until the run is rebuilt.
    resync_advance_recoveries()
    return run.payslips.count()


def resync_advance_recoveries():
    """Refresh `SalaryAdvance.recovered` from the recovery rows that
    actually exist — called after a draft recalculates and after a draft
    run is deleted (its payslips and recoveries cascade away)."""
    for row in (
        SalaryAdvance.objects.annotate(rec=Sum("recoveries__amount"))
    ):
        recovered = row.rec or Decimal("0")
        if row.recovered != recovered:
            SalaryAdvance.objects.filter(pk=row.pk).update(
                recovered=recovered
            )
