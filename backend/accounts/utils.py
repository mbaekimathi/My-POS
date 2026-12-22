import datetime

from django.utils import timezone
from rest_framework.exceptions import ValidationError


def date_range(request):
    """Parse ?from=&to= into (start, end) bounds.

    Each bound is a YYYY-MM-DD date or a full ISO datetime — a datetime
    filters to the exact instant (e.g. a till session's open→close
    window), a date keeps whole-day semantics. Either bound may be None
    (open-ended); when both are given and reversed they are swapped.
    Raises a 400 on malformed input.
    """
    params = request.query_params

    def parse(raw):
        if not raw:
            return None
        try:
            if "T" in raw or " " in raw:
                dt = datetime.datetime.fromisoformat(raw)
                return timezone.make_aware(dt) if dt.tzinfo is None else dt
            return datetime.date.fromisoformat(raw)
        except ValueError:
            raise ValidationError(
                {"detail": "Invalid date. Use YYYY-MM-DD."}
            )

    start = parse(params.get("from"))
    end = parse(params.get("to"))
    if start and end:
        # A mixed date/datetime pair can't compare directly — order on
        # the effective instants (a date means its whole local day)
        # while the originals keep their semantics downstream.
        s_key = (
            start
            if isinstance(start, datetime.datetime)
            else day_start(start)
        )
        e_key = (
            end if isinstance(end, datetime.datetime) else day_end(end)
        )
        if s_key > e_key:
            start, end = end, start
    return start, end


def filter_date_range(qs, start, end, field="created_at"):
    """Restrict a queryset to rows whose `field` date is in [start, end].

    Bounds are applied as datetimes (`day_start`/`day_end`) rather than
    `field__date` lookups — a `__date` filter wraps the column in a
    DATE() cast so the database can never use an index on `field`,
    forcing a full scan on every date-ranged report and list. Datetime
    bounds keep the same local-day semantics while staying
    index-friendly; a bound that is already a datetime (see
    `date_range`) is applied as-is, for sub-day precision.
    """
    if start:
        qs = qs.filter(
            **{
                f"{field}__gte": (
                    start
                    if isinstance(start, datetime.datetime)
                    else day_start(start)
                )
            }
        )
    if end:
        qs = qs.filter(
            **{
                f"{field}__lte": (
                    end
                    if isinstance(end, datetime.datetime)
                    else day_end(end)
                )
            }
        )
    return qs


def day_start(day):
    """Aware datetime at the start of `day` (local time)."""
    from django.utils import timezone

    return timezone.make_aware(
        datetime.datetime.combine(day, datetime.time.min)
    )


def day_end(day):
    """Aware datetime at the end of `day` (local time)."""
    from django.utils import timezone

    return timezone.make_aware(
        datetime.datetime.combine(day, datetime.time.max)
    )
