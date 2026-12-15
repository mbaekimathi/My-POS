import datetime

from rest_framework.exceptions import ValidationError


def date_range(request):
    """Parse ?from=YYYY-MM-DD&to=YYYY-MM-DD into (start, end) dates.

    Either bound may be None (open-ended); when both are given and
    reversed they are swapped. Raises a 400 on malformed input.
    """
    params = request.query_params
    try:
        start = (
            datetime.date.fromisoformat(params["from"])
            if params.get("from")
            else None
        )
        end = (
            datetime.date.fromisoformat(params["to"])
            if params.get("to")
            else None
        )
    except ValueError:
        raise ValidationError({"detail": "Invalid date. Use YYYY-MM-DD."})
    if start and end and start > end:
        start, end = end, start
    return start, end


def filter_date_range(qs, start, end, field="created_at"):
    """Restrict a queryset to rows whose `field` date is in [start, end].

    Bounds are applied as datetimes (`day_start`/`day_end`) rather than
    `field__date` lookups — a `__date` filter wraps the column in a
    DATE() cast so the database can never use an index on `field`,
    forcing a full scan on every date-ranged report and list. Datetime
    bounds keep the same local-day semantics while staying
    index-friendly.
    """
    if start:
        qs = qs.filter(**{f"{field}__gte": day_start(start)})
    if end:
        qs = qs.filter(**{f"{field}__lte": day_end(end)})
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
