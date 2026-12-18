import logging
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP

from django.core.cache import cache
from django.core.exceptions import PermissionDenied
from django.db import transaction
from django.db.models import (
    Count,
    DecimalField,
    F,
    Max,
    Q,
    Sum,
    Value,
)
from django.db.models.functions import Coalesce
from django.http import Http404, HttpResponse
from django.utils import timezone
from rest_framework import generics, status
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.permissions import SectionAccess
from .signals import staff_items_cache_key
from accounts.utils import date_range, filter_date_range
from .combo import comp_parts, effective_components
from .models import (
    ItemCategory,
    ItemSerial,
    ProductionBatch,
    ProductionLink,
    Requisition,
    RequisitionLine,
    Section,
    STOCK_FIELD_MODES,
    STOCK_SETTINGS_DEFAULTS,
    StockMovement,
    StockSettings,
    StockTake,
    StoreItem,
    StoreRequest,
    Supplier,
    TradeParty,
    stock_settings,
)
from .serializers import (
    ItemCategorySerializer,
    ProductionBatchSerializer,
    ProductionLinkSerializer,
    RequisitionSerializer,
    StockMovementBatchSerializer,
    StockMovementSerializer,
    StockMovementUpdateSerializer,
    StockTakeCreateSerializer,
    StockTakeSerializer,
    StoreItemSerializer,
    StoreRequestSerializer,
    SupplierSerializer,
    TradePartySerializer,
    user_from_code,
)

logger = logging.getLogger(__name__)


def _pdf_response(filename, build):
    """Run a reportlab builder and return the PDF bytes.

    reportlab is imported lazily inside `build` so a missing/broken install
    — or a bad row — is logged and answered with a regular JSON 500 (which
    still carries CORS headers) instead of an opaque failure. A plain
    HttpResponse is used rather than FileResponse: WSGI servers that
    implement wsgi.file_wrapper via sendfile (LiteSpeed, uwsgi) call
    fileno() on the stream, which BytesIO lacks, and the connection dies
    mid-response — the browser reports it as a network failure."""
    try:
        buf = build()
    except Exception:
        logger.exception("PDF generation failed for %s", filename)
        return Response(
            {"detail": "The report could not be generated."},
            status=status.HTTP_500_INTERNAL_SERVER_ERROR,
        )
    return HttpResponse(
        buf.getvalue(),
        content_type="application/pdf",
        headers={"Content-Disposition": f'inline; filename="{filename}"'},
    )


class RequisitionActionView(APIView):
    permission_classes = [SectionAccess("store")]
    action = None
    required_status = None
    target_status = None
    actor_field = None
    time_field = None

    def post(self, request, pk):
        try:
            req = Requisition.objects.prefetch_related("lines__item").get(pk=pk)
        except Requisition.DoesNotExist:
            raise Http404
        if req.status != self.required_status:
            return Response(
                {"detail": f"Cannot {self.action}: status is {req.status}."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        user = user_from_code(request.data.get("code"))
        if (
            self.action == "approve"
            and req.requested_by_id
            and user.id == req.requested_by_id
        ):
            return Response(
                {"code": "The approver must be a different user than the requester."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        setattr(req, self.actor_field, user)
        setattr(req, self.time_field, timezone.now())
        req.status = self.target_status
        req.save(
            update_fields=[self.actor_field, self.time_field, "status"]
        )
        return Response(RequisitionSerializer(req).data)


class RequisitionApproveView(RequisitionActionView):
    action = "approve"
    required_status = Requisition.Status.PENDING
    target_status = Requisition.Status.APPROVED
    actor_field = "approved_by"
    time_field = "approved_at"


class RequisitionIssueView(RequisitionActionView):
    action = "issue"
    required_status = Requisition.Status.APPROVED
    target_status = Requisition.Status.ISSUED
    actor_field = "issued_by"
    time_field = "issued_at"


class RequisitionPdfView(APIView):
    permission_classes = [SectionAccess("store")]

    def get(self, request, pk):
        try:
            req = (
                Requisition.objects.select_related(
                    "requested_by", "approved_by", "issued_by"
                )
                .prefetch_related("lines__item")
                .get(pk=pk)
            )
        except Requisition.DoesNotExist:
            raise Http404

        def build():
            from .pdf import build_requisition_pdf

            return build_requisition_pdf(req)

        return _pdf_response(f"REQ-{req.pk:04d}.pdf", build)


class RequisitionsReportPdfView(APIView):
    permission_classes = [SectionAccess("store")]

    def get(self, request):
        reqs = Requisition.objects.select_related(
            "requested_by"
        ).prefetch_related("lines")
        start, end = date_range(request)
        reqs = filter_date_range(reqs, start, end)

        def build():
            from .pdf import build_requisitions_report_pdf

            return build_requisitions_report_pdf(
                list(reqs), start=start, end=end
            )

        return _pdf_response("requisitions-report.pdf", build)


class PurchaseReportPdfView(APIView):
    permission_classes = [SectionAccess("store")]

    def get(self, request):
        qs = StockMovement.objects.filter(
            kind=StockMovement.Kind.STOCK_IN
        ).select_related("item", "supplier", "created_by")
        section = request.query_params.get("section")
        if section:
            qs = qs.filter(item__section=section.upper())
        start, end = date_range(request)
        qs = filter_date_range(qs, start, end)

        def build():
            from .pdf import build_purchase_report_pdf

            return build_purchase_report_pdf(list(qs), start=start, end=end)

        return _pdf_response("purchase-report.pdf", build)


def filter_movement_type(qs, request):
    """Apply the report's `?type=` filter: SALE covers every POS-generated
    row (reason "POS …"), RETURN covers receipt-cancellation reversals
    ("CANCELLED …"); a plain kind keeps only manually recorded rows."""
    t = (request.query_params.get("type") or "").upper()
    if t == "SALE":
        return qs.filter(reason__startswith="POS ")
    if t == "RETURN":
        return qs.filter(reason__startswith="CANCELLED ")
    if t in StockMovement.Kind.values:
        return qs.filter(kind=t).exclude(
            Q(reason__startswith="POS ") | Q(reason__startswith="CANCELLED ")
        )
    return qs


class StockMovementReportPdfView(APIView):
    permission_classes = [SectionAccess("store")]

    def get(self, request):
        qs = StockMovement.objects.select_related(
            "item", "supplier", "trade_party", "created_by"
        )
        qs = filter_movement_type(qs, request)
        section = request.query_params.get("section")
        if section:
            qs = qs.filter(item__section=section.upper())
        start, end = date_range(request)
        qs = filter_date_range(qs, start, end)

        def build():
            from .pdf import build_movement_report_pdf

            return build_movement_report_pdf(
                list(qs),
                mv_type=request.query_params.get("type"),
                start=start,
                end=end,
            )

        return _pdf_response("stock-movement-report.pdf", build)


class SuppliersReportPdfView(APIView):
    """Supplier accounts summary: deliveries, value, paid share and the
    outstanding balance per supplier."""

    permission_classes = [SectionAccess("store")]

    def get(self, request):
        qs = StockMovement.objects.filter(
            kind=StockMovement.Kind.STOCK_IN, supplier__isnull=False
        )
        section = request.query_params.get("section")
        if section:
            qs = qs.filter(item__section=section.upper())
        start, end = date_range(request)
        qs = filter_date_range(qs, start, end)
        amount = F("qty") * Coalesce(
            F("buying_price"),
            Value(
                0,
                output_field=DecimalField(max_digits=12, decimal_places=2),
            ),
        )
        rows = (
            qs.values("supplier_id", "supplier__name", "supplier__contact")
            .annotate(
                deliveries=Count("id"),
                items=Count("item", distinct=True),
                value=Sum(amount, output_field=DecimalField()),
                paid_count=Count("id", filter=Q(paid=True)),
                credit=Count("id", filter=Q(paid=False)),
                balance=Sum(
                    amount,
                    filter=Q(paid=False),
                    output_field=DecimalField(),
                ),
                last=Max("created_at"),
            )
            .order_by("supplier__name")
        )

        def build():
            from .pdf import build_suppliers_report_pdf

            return build_suppliers_report_pdf(
                list(rows), section=section, start=start, end=end
            )

        return _pdf_response("suppliers-report.pdf", build)


class ItemsReportPdfView(APIView):
    """Printable catalogue of the registered items — grouped by category
    like the item management pages. `?section=` scopes it, `?q=` mirrors
    the page's search box."""

    permission_classes = [SectionAccess("store", read=("production",))]

    def get(self, request):
        qs = StoreItem.objects.select_related(
            "category", "updated_by"
        ).prefetch_related(
            "components__item"
        )
        section = (request.query_params.get("section") or "").upper()
        if section:
            if section not in Section.values:
                return Response(
                    {"section": "Unknown section."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            qs = qs.filter(section=section)
        q = (request.query_params.get("q") or "").strip()
        if q:
            qs = qs.filter(
                Q(name__icontains=q)
                | Q(description__icontains=q)
                | Q(category__name__icontains=q)
            )

        def build():
            from .pdf import build_items_report_pdf

            return build_items_report_pdf(
                list(qs), section=section or None, query=q or None
            )

        filename = (
            f"{section.lower()}-items-report.pdf"
            if section
            else "items-report.pdf"
        )
        return _pdf_response(filename, build)


class ProductionRequirementsPdfView(APIView):
    """Fill-in worksheet of the shelf → counter production links. Part A
    lists each counter item with the shelf items it is produced from;
    part B each shelf item with the counter items it feeds. Links on
    record are pre-printed — blank rows collect the rest by hand."""

    permission_classes = [SectionAccess("production", read=("store",))]

    def get(self, request):
        items = list(
            StoreItem.objects.filter(is_suspended=False).select_related(
                "category"
            )
        )
        links = list(
            ProductionLink.objects.select_related(
                "shelf_item", "counter_item"
            ).filter(
                shelf_item__is_suspended=False,
                counter_item__is_suspended=False,
            )
        )
        counter_items = [i for i in items if i.section == Section.COUNTER]
        shelf_items = [i for i in items if i.section == Section.SHELF]

        def build():
            from .pdf import build_production_requirements_pdf

            return build_production_requirements_pdf(
                counter_items, shelf_items, links
            )

        return _pdf_response("production-requirements-worksheet.pdf", build)


class ItemCategoryListCreateView(generics.ListCreateAPIView):
    serializer_class = ItemCategorySerializer
    permission_classes = [SectionAccess("store")]

    def get_queryset(self):
        qs = ItemCategory.objects.all()
        section = self.request.query_params.get("section")
        if section:
            qs = qs.filter(section=section.upper())
        return qs


class StoreItemListCreateView(generics.ListCreateAPIView):
    serializer_class = StoreItemSerializer
    permission_classes = [SectionAccess("store", read=("production",))]

    def list(self, request, *args, **kwargs):
        # Serializing ~200 items costs ~0.4 s of pure Python — cache per
        # section (same invalidation as the POS items cache: any
        # item/serial/component save drops it; 30 s TTL backstop).
        section = (request.query_params.get("section") or "").upper()
        key = staff_items_cache_key(section)
        data = cache.get(key)
        if data is None:
            data = self.get_serializer(
                self.get_queryset(), many=True
            ).data
            cache.set(key, data, 30)
        return Response(data)

    def get_queryset(self):
        qs = StoreItem.objects.select_related(
            "category", "updated_by"
        ).prefetch_related(
            "serials", "components__item"
        )
        section = self.request.query_params.get("section")
        if section:
            qs = qs.filter(section=section.upper())
        return qs

    def perform_create(self, serializer):
        serializer.save(created_by=self.request.user)


class StoreItemDetailView(generics.RetrieveUpdateDestroyAPIView):
    serializer_class = StoreItemSerializer
    permission_classes = [SectionAccess("store")]

    def get_queryset(self):
        return StoreItem.objects.select_related(
            "category", "updated_by"
        ).prefetch_related(
            "serials", "components__item"
        )


class ItemTrackStockView(APIView):
    """Bulk-enable/disable stock tracking for every item in a section —
    combinations included. Requires the 6-digit code of an approved user —
    recorded on each item's `updated_by`."""

    permission_classes = [SectionAccess("store")]

    def post(self, request):
        section = str(request.data.get("section") or "").upper()
        if section not in Section.values:
            return Response(
                {"section": "Unknown section."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        actor = user_from_code(request.data.get("code"))
        track_stock = str(request.data.get("track_stock")).lower() in (
            "true",
            "1",
        )
        item_ids = list(
            StoreItem.objects.filter(section=section).values_list(
                "id", flat=True
            )
        )
        with transaction.atomic():
            if track_stock:
                StoreItem.objects.filter(
                    id__in=item_ids, stock_qty__isnull=True
                ).update(stock_qty=0)
                updated = StoreItem.objects.filter(id__in=item_ids).update(
                    track_stock=True, updated_by=actor
                )
            else:
                updated = StoreItem.objects.filter(id__in=item_ids).update(
                    track_stock=False,
                    track_serials=False,
                    low_stock_alert=False,
                    low_stock_level=None,
                    updated_by=actor,
                )
                ItemSerial.objects.filter(item_id__in=item_ids).delete()
        return Response(
            {
                "updated": updated,
                "track_stock": track_stock,
                "by": actor.full_name,
            }
        )


class ProductionLinkListCreateView(generics.ListCreateAPIView):
    serializer_class = ProductionLinkSerializer
    permission_classes = [SectionAccess("production")]

    def get_queryset(self):
        qs = ProductionLink.objects.select_related(
            "shelf_item", "counter_item"
        )
        shelf_item = self.request.query_params.get("shelf_item")
        if shelf_item:
            qs = qs.filter(shelf_item_id=shelf_item)
        counter_item = self.request.query_params.get("counter_item")
        if counter_item:
            qs = qs.filter(counter_item_id=counter_item)
        return qs


class ProductionLinkDetailView(generics.RetrieveUpdateDestroyAPIView):
    serializer_class = ProductionLinkSerializer
    permission_classes = [SectionAccess("production")]

    def get_queryset(self):
        return ProductionLink.objects.select_related(
            "shelf_item", "counter_item"
        )


class ProductionRunView(APIView):
    """Deducts shelf stock and credits produced portions to counter items.

    Each line is `{shelf_item, qty, deduct?, produces?, waste_reason?}`.
    `produces` is an optional explicit allocation — `[{item, qty}]`
    naming linked counter items and the portions this batch became.
    Without it the run keeps the legacy behaviour of producing
    `qty × yield_qty` into EVERY linked counter item. `deduct` is how
    much of `qty` to take from shelf stock NOW (0…qty, default `qty`) —
    when earlier trades (e.g. an approved store request) already issued
    the stock, the covered part isn't deducted again. Every line is
    recorded as a `ProductionBatch` holding the utilisation maths:
    `accounted_qty` (shelf-unit equivalent of the declared output,
    Σ produced ÷ yield) and `waste_qty` (`qty − accounted_qty`;
    negative = over-yield, allowed). An optional `code` (6-digit)
    records the run under that user instead of the session user."""

    permission_classes = [SectionAccess("production")]

    @transaction.atomic
    def post(self, request):
        raw = request.data.get("lines")
        if not isinstance(raw, list) or not raw:
            return Response(
                {"lines": "Enter a quantity for at least one shelf item."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        code = str(request.data.get("code") or "").strip()
        actor = user_from_code(code) if code else request.user
        note = str(request.data.get("note") or "").strip().upper()[:200]

        lines = []
        seen = set()
        errors = []
        for entry in raw:
            try:
                item_id = int(entry.get("shelf_item"))
                qty = Decimal(str(entry.get("qty")))
            except (TypeError, ValueError, InvalidOperation):
                errors.append("Each line needs a shelf item and a quantity.")
                continue
            if qty <= 0:
                continue
            item = StoreItem.objects.filter(pk=item_id).first()
            if item is None:
                errors.append("A selected shelf item no longer exists.")
                continue
            if item.pk in seen:
                errors.append(f'"{item.name}" appears more than once.')
                continue
            seen.add(item.pk)
            # deduct = shelf units to take from stock now (default all of
            # qty); the rest is assumed already issued by earlier trades.
            try:
                deduct = (
                    qty
                    if entry.get("deduct") is None
                    else Decimal(str(entry.get("deduct")))
                )
            except (TypeError, ValueError, InvalidOperation):
                errors.append(
                    f'"{item.name}": deduct must be a quantity.'
                )
                continue
            if deduct < 0 or deduct > qty:
                errors.append(
                    f'"{item.name}": deduct must be between 0 and {qty}.'
                )
                continue
            # produced = [(counter_item, qty)] resolved for this line.
            produced = None
            if item.section != Section.SHELF:
                errors.append(f'"{item.name}" is not a shelf item.')
            elif item.track_serials:
                errors.append(f'"{item.name}" cannot be used in production.')
            elif item.is_suspended:
                errors.append(f'"{item.name}" is suspended.')
            elif item.track_stock and deduct > (
                item.stock_qty or Decimal("0")
            ):
                errors.append(
                    f'Not enough stock for "{item.name}" '
                    f"(available {item.stock_qty or 0})."
                )
            else:
                links = list(
                    item.production_links.select_related("counter_item")
                )
                if not links:
                    errors.append(
                        f'"{item.name}" has no linked counter items. '
                        "Set them up in Production Settings."
                    )
                else:
                    produced = self._resolve_produces(
                        item, qty, links, entry.get("produces"), errors
                    )
            waste_reason = str(
                entry.get("waste_reason") or ""
            ).strip().upper()[:255]
            lines.append((item, qty, deduct, produced, waste_reason))
        if errors:
            return Response(
                {"lines": errors}, status=status.HTTP_400_BAD_REQUEST
            )

        cent = Decimal("0.01")
        movements = []
        batches = []
        for item, qty, deduct, produced, waste_reason in lines:
            # track_stock only gates the not-enough-stock check above —
            # every item keeps a running balance, even into the negative.
            # Only `deduct` is taken from shelf stock; the rest of `qty`
            # was already issued by earlier unaccounted trades.
            if deduct > 0:
                item.stock_qty = (item.stock_qty or Decimal("0")) - deduct
                item.save(update_fields=["stock_qty"])
            accounted = sum(
                (pqty / y for _, pqty, y in produced if y),
                Decimal("0"),
            ).quantize(cent, rounding=ROUND_HALF_UP)
            batch = ProductionBatch.objects.create(
                shelf_item=item,
                qty_used=qty,
                accounted_qty=accounted,
                waste_qty=(qty - accounted).quantize(
                    cent, rounding=ROUND_HALF_UP
                ),
                deducted_qty=deduct.quantize(
                    cent, rounding=ROUND_HALF_UP
                ),
                waste_reason=waste_reason,
                note=note,
                created_by=actor,
            )
            batches.append(batch)
            if deduct > 0:
                movements.append(
                    StockMovement.objects.create(
                        item=item,
                        kind=StockMovement.Kind.TRADE_OUT,
                        qty=deduct,
                        trade_reason=StockMovement.TradeReason.PRODUCTION,
                        batch=batch,
                        created_by=actor,
                    )
                )
            for ci, pqty, _yield in produced:
                ci.stock_qty = (ci.stock_qty or Decimal("0")) + pqty
                ci.save(update_fields=["stock_qty"])
                movements.append(
                    StockMovement.objects.create(
                        item=ci,
                        kind=StockMovement.Kind.PRODUCED,
                        qty=pqty,
                        reason=f"PRODUCED FROM {item.name}",
                        batch=batch,
                        created_by=actor,
                    )
                )
        return Response(
            {
                "movements": StockMovementSerializer(
                    movements, many=True
                ).data,
                "batches": ProductionBatchSerializer(batches, many=True).data,
            },
            status=status.HTTP_201_CREATED,
        )

    @staticmethod
    def _resolve_produces(item, qty, links, raw, errors):
        """Resolve a line's produced output to [(counter_item, qty, yield)].

        `raw` absent → legacy behaviour: qty × yield into every link.
        `raw` a list → explicit per-link allocation; each entry must name
        a counter item linked to this shelf item. Returns [] when the
        caller explicitly allocates nothing (all-waste batch)."""
        cent = Decimal("0.01")
        if raw is None:
            produced = []
            for link in links:
                ci = link.counter_item
                if ci.track_serials or ci.is_suspended:
                    errors.append(
                        f'Linked counter item "{ci.name}" cannot '
                        "receive produced stock."
                    )
                    continue
                produced.append(
                    (
                        ci,
                        (qty * link.yield_qty).quantize(
                            cent, rounding=ROUND_HALF_UP
                        ),
                        link.yield_qty,
                    )
                )
            return produced
        if not isinstance(raw, list):
            errors.append('"produces" must be a list of {item, qty}.')
            return []
        by_counter = {link.counter_item_id: link for link in links}
        produced = []
        seen = set()
        for p in raw:
            try:
                cid = int(p.get("item") or p.get("counter_item"))
                pqty = Decimal(str(p.get("qty")))
            except AttributeError:
                errors.append(
                    "Each produced line needs an item and a quantity."
                )
                continue
            except (TypeError, ValueError, InvalidOperation):
                errors.append(
                    "Each produced line needs an item and a quantity."
                )
                continue
            if pqty <= 0:
                continue
            link = by_counter.get(cid)
            if link is None:
                other = StoreItem.objects.filter(pk=cid).first()
                errors.append(
                    f'"{other.name if other else cid}" is not linked to '
                    f'"{item.name}". Set it up in Production Settings.'
                )
                continue
            if cid in seen:
                errors.append(
                    f'"{link.counter_item.name}" appears more than once.'
                )
                continue
            seen.add(cid)
            ci = link.counter_item
            if ci.track_serials or ci.is_suspended:
                errors.append(
                    f'Linked counter item "{ci.name}" cannot receive '
                    "produced stock."
                )
                continue
            produced.append(
                (
                    ci,
                    pqty.quantize(cent, rounding=ROUND_HALF_UP),
                    link.yield_qty,
                )
            )
        return produced


class ProductionUsageView(APIView):
    """Unaccounted shelf trades for a shelf item — how much was issued to
    production but not yet accounted for in a batch. Trades are
    TRADE_OUT(PRODUCTION) movements not tied to a batch (store-request
    issues, pre-batch runs); consumption is the part of each batch's
    `qty_used` it did NOT deduct itself (`qty_used − deducted_qty`).
    `suggested` = max(0, traded − consumed) — the amount the product
    stock-in "units used" input should prefill with."""

    permission_classes = [SectionAccess("production")]

    def get(self, request):
        try:
            item = StoreItem.objects.get(
                pk=int(request.query_params.get("shelf_item") or 0)
            )
        except (StoreItem.DoesNotExist, TypeError, ValueError):
            return Response(
                {"shelf_item": "Select a shelf item."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if item.section != Section.SHELF:
            return Response(
                {"shelf_item": f'"{item.name}" is not a shelf item.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        start, end = date_range(request)
        traded = (
            filter_date_range(
                StockMovement.objects.filter(
                    item=item,
                    kind=StockMovement.Kind.TRADE_OUT,
                    trade_reason=StockMovement.TradeReason.PRODUCTION,
                    batch__isnull=True,
                ),
                start,
                end,
            ).aggregate(t=Coalesce(Sum("qty"), Value(Decimal("0"))))["t"]
        )
        covered = Decimal("0")
        for b in filter_date_range(
            ProductionBatch.objects.filter(shelf_item=item),
            start,
            end,
        ).values("qty_used", "deducted_qty"):
            covered += (b["qty_used"] or Decimal("0")) - (
                b["deducted_qty"] or Decimal("0")
            )
        suggested = max(Decimal("0"), traded - covered)
        return Response(
            {
                "shelf_item": item.pk,
                "unit": item.unit_of_measure,
                "in_stock": item.stock_qty,
                "traded_out": traded,
                "covered": covered,
                "suggested": suggested,
            }
        )


class ProductionStockInView(APIView):
    """Stock produced portions straight into counter items — the manual
    counterpart of a production run (no shelf items are consumed).
    Requires the 6-digit code of an approved user, recorded as
    `created_by` on each PRODUCED movement."""

    permission_classes = [SectionAccess("production")]

    @transaction.atomic
    def post(self, request):
        actor = user_from_code(request.data.get("code"))
        note = str(request.data.get("note") or "").strip().upper()[:200]
        raw = request.data.get("lines")
        if not isinstance(raw, list) or not raw:
            return Response(
                {"lines": "Enter a quantity for at least one item."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        lines = []
        seen = set()
        errors = []
        for entry in raw:
            try:
                item_id = int(entry.get("item"))
                qty = Decimal(str(entry.get("qty")))
            except (TypeError, ValueError, InvalidOperation):
                errors.append("Each line needs an item and a quantity.")
                continue
            if qty <= 0:
                continue
            item = StoreItem.objects.filter(pk=item_id).first()
            if item is None:
                errors.append("A selected counter item no longer exists.")
                continue
            if item.pk in seen:
                errors.append(f'"{item.name}" appears more than once.')
                continue
            seen.add(item.pk)
            if item.section != Section.COUNTER:
                errors.append(f'"{item.name}" is not a counter item.')
            elif item.track_serials:
                errors.append(
                    f'"{item.name}" is tracked by serial numbers.'
                )
            elif item.is_suspended:
                errors.append(f'"{item.name}" is suspended.')
            lines.append((item, qty))
        if errors:
            return Response(
                {"lines": errors}, status=status.HTTP_400_BAD_REQUEST
            )

        reason = "PRODUCTION STOCK IN" + (f" — {note}" if note else "")
        # One batch per submission — no shelf source, so only the note and
        # the grouped movements are recorded.
        batch = ProductionBatch.objects.create(note=note, created_by=actor)
        movements = []
        for item, qty in lines:
            item.stock_qty = (item.stock_qty or Decimal("0")) + qty
            item.save(update_fields=["stock_qty"])
            movements.append(
                StockMovement.objects.create(
                    item=item,
                    kind=StockMovement.Kind.PRODUCED,
                    qty=qty,
                    reason=reason,
                    batch=batch,
                    created_by=actor,
                )
            )
        return Response(
            {
                "movements": StockMovementSerializer(
                    movements, many=True
                ).data,
                "batches": [ProductionBatchSerializer(batch).data],
            },
            status=status.HTTP_201_CREATED,
        )


class ProductionReportView(APIView):
    """Per-item production report: shelf usage, counter production and sold
    quantities for every item in both sections."""

    permission_classes = [SectionAccess("production")]

    def get(self, request):
        from branches.models import Sale, SaleLine
        from branches.views import branch_scope_ids

        start, end = date_range(request)

        # Per-item movement totals. POS sales also log STOCK_OUT movements
        # (reason "POS ..."), so those are excluded from "usage" to avoid
        # double-counting against the Sales column.
        pos = Q(reason__startswith="POS ")
        totals = {
            row["item_id"]: row
            for row in (
                filter_date_range(
                    StockMovement.objects.all(), start, end
                ).values("item_id")
                .annotate(
                    traded_in=Sum(
                        "qty", filter=Q(kind=StockMovement.Kind.STOCK_IN)
                    ),
                    produced=Sum(
                        "qty", filter=Q(kind=StockMovement.Kind.PRODUCED)
                    ),
                    usage_out=Sum(
                        "qty",
                        filter=Q(kind=StockMovement.Kind.STOCK_OUT) & ~pos,
                    ),
                    pos_out=Sum(
                        "qty",
                        filter=Q(kind=StockMovement.Kind.STOCK_OUT) & pos,
                    ),
                    traded_out=Sum(
                        "qty", filter=Q(kind=StockMovement.Kind.TRADE_OUT)
                    ),
                    transferred=Sum(
                        "qty", filter=Q(kind=StockMovement.Kind.TRANSFER)
                    ),
                    prod_events=Count(
                        "id", filter=Q(kind=StockMovement.Kind.PRODUCED)
                    ),
                    used_events=Count(
                        "id",
                        filter=Q(
                            kind=StockMovement.Kind.TRADE_OUT,
                            trade_reason=StockMovement.TradeReason.PRODUCTION,
                        ),
                    ),
                    last=Max("created_at"),
                )
            )
        }

        # Net stock movement after the window's end — closing balances in
        # a filtered window are worked back from the live stock figures.
        after = {}
        if end:
            for row in (
                StockMovement.objects.filter(created_at__date__gt=end)
                .values("item_id")
                .annotate(
                    qty_in=Sum(
                        "qty",
                        filter=Q(
                            kind__in=[
                                StockMovement.Kind.STOCK_IN,
                                StockMovement.Kind.PRODUCED,
                            ]
                        ),
                    ),
                    qty_out=Sum(
                        "qty",
                        filter=Q(
                            kind__in=[
                                StockMovement.Kind.STOCK_OUT,
                                StockMovement.Kind.TRADE_OUT,
                                StockMovement.Kind.TRANSFER,
                            ]
                        ),
                    ),
                )
            ):
                after[row["item_id"]] = (row["qty_in"] or Decimal("0")) - (
                    row["qty_out"] or Decimal("0")
                )

        # Sold quantities per item — same scoping as SalesSummaryView.
        sold_qs = SaleLine.objects.exclude(sale__kind=Sale.Kind.QUOTATION)
        sold_qs = filter_date_range(sold_qs, start, end, "sale__created_at")
        ids = branch_scope_ids(request.user)
        if ids is not None:
            sold_qs = sold_qs.filter(sale__branch_id__in=ids)
        sold = {
            r["item"]: r["qty"]
            for r in sold_qs.values("item").annotate(qty=Sum("qty"))
        }
        # Combo sales also consume their components — each line snapshots
        # them (`components: [{item, portions}]`, falling back to the
        # item's CURRENT recipe when the snapshot is empty) and logs a
        # POS stock-out on the component item. Count those portions as
        # sold too — otherwise a component (typically untracked, allowed
        # to go negative) shows zero sales and its stock-out reads as
        # unexplained variation. The combination's own line qty drops
        # off its item row for the same reason.
        line_rows = list(sold_qs.values("item", "qty", "components"))
        for r, comps in zip(line_rows, effective_components(line_rows)):
            parts = list(comp_parts(comps))
            if not parts:
                continue
            sold[r["item"]] = sold.get(r["item"], Decimal("0")) - r["qty"]
            for cid, portions in parts:
                sold[cid] = sold.get(cid, Decimal("0")) + (
                    r["qty"] * portions
                )

        # Portion sales per shelf item — linked counter-item sales summed
        # per shelf item, both as raw portions and converted back to shelf
        # units (1 shelf unit -> yield_qty portions). Portion sales don't
        # move shelf stock directly (production runs do), so they stay out
        # of the usage/variation maths.
        portions = {}
        sold_equiv = {}
        for link in ProductionLink.objects.values(
            "shelf_item", "counter_item", "yield_qty"
        ):
            qty_sold = sold.get(link["counter_item"])
            if not qty_sold:
                continue
            sid = link["shelf_item"]
            portions[sid] = portions.get(sid, Decimal("0")) + qty_sold
            if link["yield_qty"]:
                sold_equiv[sid] = (
                    sold_equiv.get(sid, Decimal("0"))
                    + qty_sold / link["yield_qty"]
                )

        # Production-link counts per item (either side of the link).
        linked = {}
        for row in ProductionLink.objects.values(
            "shelf_item", "counter_item"
        ):
            linked[row["shelf_item"]] = linked.get(row["shelf_item"], 0) + 1
            linked[row["counter_item"]] = (
                linked.get(row["counter_item"], 0) + 1
            )

        items = StoreItem.objects.select_related("category").order_by(
            "section", "category__name", "name"
        )
        zero = Decimal("0")
        data = []
        for item in items:
            t = totals.get(item.id, {})
            traded_in = t.get("traded_in") or zero
            produced = t.get("produced") or zero
            pos_out = t.get("pos_out") or zero
            usage = (
                (t.get("usage_out") or zero)
                + (t.get("traded_out") or zero)
                + (t.get("transferred") or zero)
            )
            sold_qty = sold.get(item.id, zero)
            closing = (item.stock_qty or zero) - after.get(item.id, zero)
            # Implied stock on hand before any recorded movement —
            # worked back from the live balance, as in StockReportView.
            # Every item keeps a running balance (untracked ones may go
            # negative), so these are always computable.
            opening = closing - traded_in - produced + usage + pos_out
            total = opening + traded_in + produced
            data.append(
                {
                    "id": item.id,
                    "name": item.name,
                    "section": item.section,
                    "category": item.category.name,
                    "unit_of_measure": item.unit_of_measure,
                    "is_suspended": item.is_suspended,
                    "track_stock": item.track_stock,
                    "linked": linked.get(item.id, 0),
                    "opening": opening,
                    "traded_in": traded_in,
                    "produced": produced,
                    "total": total,
                    "usage": usage,
                    "sold": sold_qty,
                    "portions": portions.get(item.id, zero),
                    "sold_equiv": sold_equiv.get(item.id, zero),
                    "variation": total - usage - sold_qty - closing,
                    "closing": closing,
                    "produced_events": t.get("prod_events") or 0,
                    "used_events": t.get("used_events") or 0,
                    "last_activity": t.get("last"),
                }
            )
        return Response(data)


class _PartyListCreateView(generics.ListCreateAPIView):
    permission_classes = [SectionAccess("store")]

    def get_queryset(self):
        qs = self.model.objects.all()
        q = self.request.query_params.get("q", "").strip()
        if not q:
            return qs
        return qs.filter(
            Q(name__icontains=q) | Q(contact__icontains=q)
        )[:10]


class SupplierListCreateView(_PartyListCreateView):
    # Expense recording also resolves supplier accounts.
    permission_classes = [SectionAccess("store", "accounts")]
    model = Supplier
    serializer_class = SupplierSerializer


class TradePartyListCreateView(_PartyListCreateView):
    model = TradeParty
    serializer_class = TradePartySerializer


class StockSettingsView(APIView):
    """Global per-section stock-form settings, edited from the
    counter/shelf item management pages. PATCH merges only the
    sections sent."""

    permission_classes = [SectionAccess("store")]

    def get(self, request):
        return Response({"settings": stock_settings()})

    def patch(self, request):
        if request.user.is_branch_role:
            raise PermissionDenied(
                "Only company staff can edit the stock settings."
            )
        data = request.data.get("settings")
        if not isinstance(data, dict):
            return Response(
                {"settings": ["Settings must be an object."]},
                status=status.HTTP_400_BAD_REQUEST,
            )
        obj = StockSettings.get()
        stored = obj.data if isinstance(obj.data, dict) else {}
        for sec in Section.values:
            saved = data.get(sec)
            if not isinstance(saved, dict):
                continue
            cleaned = {
                k: v
                for k, v in saved.items()
                if k in STOCK_SETTINGS_DEFAULTS and v in STOCK_FIELD_MODES
            }
            if cleaned:
                existing = stored.get(sec)
                stored[sec] = {
                    **(existing if isinstance(existing, dict) else {}),
                    **cleaned,
                }
        obj.data = stored
        obj.updated_by = request.user
        obj.save()
        return Response({"settings": stock_settings()})


class StockMovementListCreateView(APIView):
    permission_classes = [SectionAccess("store", read=("production",))]

    def get(self, request):
        qs = StockMovement.objects.select_related(
            "item", "supplier", "trade_party", "created_by"
        )
        kind = request.query_params.get("kind")
        if kind:
            qs = qs.filter(kind=kind.upper())
        qs = filter_movement_type(qs, request)
        trade_reason = request.query_params.get("trade_reason")
        if trade_reason:
            qs = qs.filter(trade_reason=trade_reason.upper())
        item = request.query_params.get("item")
        if item:
            qs = qs.filter(item_id=item)
        supplier = request.query_params.get("supplier")
        if supplier:
            qs = qs.filter(supplier_id=supplier)
        section = request.query_params.get("section")
        if section:
            qs = qs.filter(item__section=section.upper())
        qs = filter_date_range(qs, *date_range(request))
        try:
            limit = int(request.query_params.get("limit") or 200)
        except (TypeError, ValueError):
            limit = 200
        limit = max(1, min(limit, 5000))
        return Response(
            StockMovementSerializer(qs[:limit], many=True).data
        )

    def post(self, request):
        serializer = StockMovementBatchSerializer(
            data=request.data, context={"request": request}
        )
        serializer.is_valid(raise_exception=True)
        movements = serializer.save()
        return Response(
            StockMovementSerializer(movements, many=True).data,
            status=status.HTTP_201_CREATED,
        )


class StockMovementDetailView(APIView):
    """Retrieve or edit a single movement. Edits require the 6-digit
    code of an approved user (see StockMovementUpdateSerializer)."""

    permission_classes = [SectionAccess("store")]

    def get_object(self, pk):
        try:
            return StockMovement.objects.select_related(
                "item", "supplier", "trade_party", "created_by", "edited_by"
            ).get(pk=pk)
        except StockMovement.DoesNotExist:
            raise Http404

    def get(self, request, pk):
        return Response(StockMovementSerializer(self.get_object(pk)).data)

    def patch(self, request, pk):
        mv = self.get_object(pk)
        serializer = StockMovementUpdateSerializer(
            mv,
            data=request.data,
            partial=True,
            context={"request": request},
        )
        serializer.is_valid(raise_exception=True)
        serializer.save()
        return Response(StockMovementSerializer(mv).data)


class StockMovementPayView(APIView):
    """Mark one or more supplier deliveries (STOCK_IN movements) as
    paid. Requires the 6-digit code of an approved user — recorded on
    each movement's `edited_by`/`edited_at`."""

    permission_classes = [SectionAccess("store", "accounts")]

    def post(self, request):
        actor = user_from_code(request.data.get("code"))
        ids = request.data.get("ids")
        if not isinstance(ids, list) or not ids:
            return Response(
                {"ids": "Select at least one delivery to pay."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        try:
            ids = list(dict.fromkeys(int(i) for i in ids))
        except (TypeError, ValueError):
            return Response(
                {"ids": "Invalid delivery selection."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        moves = list(
            StockMovement.objects.select_related(
                "item", "supplier", "trade_party", "created_by", "edited_by"
            ).filter(pk__in=ids)
        )
        if len(moves) != len(ids):
            return Response(
                {"detail": "Some deliveries no longer exist — refresh."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if any(
            m.kind != StockMovement.Kind.STOCK_IN or m.supplier_id is None
            for m in moves
        ):
            return Response(
                {"detail": "Only supplier deliveries can be marked paid."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        unpaid = [m for m in moves if m.paid is not True]
        with transaction.atomic():
            for m in unpaid:
                m.paid = True
                m.edited_by = actor
                m.edited_at = timezone.now()
                m.save(update_fields=["paid", "edited_by", "edited_at"])
        return Response(StockMovementSerializer(moves, many=True).data)


def stock_report_rows(start, end):
    """Per-item stock ledger for a window — the StockReportView payload,
    also reused by the till-session PDF's shelf section."""

    def grouped(qs):
        totals = {}
        for row in qs.values("item_id", "kind").annotate(
            total=Sum("qty")
        ):
            totals.setdefault(row["item_id"], {})[row["kind"]] = row[
                "total"
            ]
        return totals

    movements = StockMovement.objects.all()
    totals = grouped(filter_date_range(movements, start, end))
    # Movements after the window — the live stock balance is "now", so
    # the window's closing balance is worked back from it.
    after = (
        grouped(movements.filter(created_at__date__gt=end))
        if end
        else {}
    )

    requested = {
        row["item_id"]: row["total"]
        for row in filter_date_range(
            RequisitionLine.objects.filter(item__isnull=False),
            start,
            end,
            "requisition__created_at",
        )
        .values("item_id")
        .annotate(total=Sum("qty"))
    }

    items = StoreItem.objects.select_related("category").order_by(
        "section", "category__name", "name"
    )
    zero = Decimal("0")
    data = []
    for item in items:
        m = totals.get(item.id, {})
        a = after.get(item.id, {})
        stocked_in = m.get(StockMovement.Kind.STOCK_IN, zero)
        stocked_out = m.get(StockMovement.Kind.STOCK_OUT, zero)
        traded_in = zero
        traded_out = m.get(StockMovement.Kind.TRADE_OUT, zero)
        transferred_in = zero
        transferred_out = m.get(StockMovement.Kind.TRANSFER, zero)
        produced_in = m.get(StockMovement.Kind.PRODUCED, zero)
        closing = (item.stock_qty or zero) - (
            a.get(StockMovement.Kind.STOCK_IN, zero)
            + a.get(StockMovement.Kind.PRODUCED, zero)
            - a.get(StockMovement.Kind.STOCK_OUT, zero)
            - a.get(StockMovement.Kind.TRADE_OUT, zero)
            - a.get(StockMovement.Kind.TRANSFER, zero)
        )
        opening = (
            closing
            - stocked_in
            - transferred_in
            - traded_in
            - produced_in
            + stocked_out
            + transferred_out
            + traded_out
        )
        data.append(
            {
                "id": item.id,
                "name": item.name,
                "section": item.section,
                "category": item.category.name,
                "unit_of_measure": item.unit_of_measure,
                "is_suspended": item.is_suspended,
                "track_stock": item.track_stock,
                "track_serials": item.track_serials,
                "low_stock_alert": item.low_stock_alert,
                "low_stock_level": item.low_stock_level,
                "for_sale": item.for_sale,
                "min_selling_price": item.min_selling_price,
                "opening": opening,
                "requested": requested.get(item.id, zero),
                "stocked_in": stocked_in,
                "transferred_in": transferred_in,
                "traded_in": traded_in,
                "traded_out": traded_out,
                "transferred_out": transferred_out,
                "produced_in": produced_in,
                "stocked_out": stocked_out,
                "closing": closing,
            }
        )
    return data


class StockReportView(APIView):
    permission_classes = [SectionAccess("store")]

    def get(self, request):
        start, end = date_range(request)
        return Response(stock_report_rows(start, end))


class RequisitionListCreateView(generics.ListCreateAPIView):
    serializer_class = RequisitionSerializer
    permission_classes = [SectionAccess("store")]

    def get_queryset(self):
        return filter_date_range(
            Requisition.objects.prefetch_related("lines__item"),
            *date_range(self.request),
        )


class RequisitionDetailView(generics.RetrieveUpdateAPIView):
    serializer_class = RequisitionSerializer
    permission_classes = [SectionAccess("store")]

    def get_queryset(self):
        return Requisition.objects.prefetch_related("lines__item")

    def update(self, request, *args, **kwargs):
        req = self.get_object()
        if req.status != Requisition.Status.PENDING:
            return Response(
                {"detail": "Only pending requisitions can be edited."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        return super().update(request, *args, **kwargs)


class StoreRequestListCreateView(generics.ListCreateAPIView):
    serializer_class = StoreRequestSerializer
    permission_classes = [SectionAccess("store", "production")]

    def get_queryset(self):
        qs = (
            StoreRequest.objects.select_related("requested_by", "decided_by")
            .prefetch_related("lines__item")
        )
        req_status = self.request.query_params.get("status")
        if req_status:
            qs = qs.filter(status=req_status.upper())
        return filter_date_range(qs, *date_range(self.request))


class _StoreRequestActionView(APIView):
    permission_classes = [SectionAccess("store")]
    target_status = None

    def get_request(self, pk):
        try:
            return (
                StoreRequest.objects.prefetch_related("lines__item")
                .get(pk=pk)
            )
        except StoreRequest.DoesNotExist:
            raise Http404

    def post(self, request, pk):
        req = self.get_request(pk)
        if req.status != StoreRequest.Status.PENDING:
            return Response(
                {"detail": f"Request is already {req.status.lower()}."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        return self.decide(request, req)

    def finish(self, request, req):
        req.decided_by = request.user
        req.decided_at = timezone.now()
        req.status = self.target_status
        req.save(update_fields=["decided_by", "decided_at", "status"])
        return Response(StoreRequestSerializer(req).data)


class StoreRequestApproveView(_StoreRequestActionView):
    target_status = StoreRequest.Status.APPROVED

    @transaction.atomic
    def decide(self, request, req):
        errors = []
        for line in req.lines.all():
            item = line.item
            if item.track_serials:
                errors.append(f'"{item.name}" cannot be issued from the store.')
            elif item.is_suspended:
                errors.append(f'"{item.name}" is suspended.')
            elif item.track_stock and line.qty > (
                item.stock_qty or Decimal("0")
            ):
                errors.append(
                    f'Not enough stock for "{item.name}" '
                    f"(available {item.stock_qty or 0})."
                )
        if errors:
            return Response(
                {"lines": errors}, status=status.HTTP_400_BAD_REQUEST
            )

        for line in req.lines.all():
            item = line.item
            item.stock_qty = (item.stock_qty or Decimal("0")) - line.qty
            item.save(update_fields=["stock_qty"])
            StockMovement.objects.create(
                item=item,
                kind=StockMovement.Kind.TRADE_OUT,
                qty=line.qty,
                trade_reason=StockMovement.TradeReason.PRODUCTION,
                reason=f"STORE REQUEST {req}",
                created_by=request.user,
            )
        return self.finish(request, req)


class StoreRequestRejectView(_StoreRequestActionView):
    target_status = StoreRequest.Status.REJECTED

    def decide(self, request, req):
        return self.finish(request, req)


class StockTakeListCreateView(APIView):
    permission_classes = [SectionAccess("store")]

    def get(self, request):
        qs = StockTake.objects.select_related("item", "counted_by")
        section = request.query_params.get("section")
        if section:
            qs = qs.filter(item__section=section.upper())
        return Response(
            StockTakeSerializer(qs[:500], many=True).data
        )

    def post(self, request):
        serializer = StockTakeCreateSerializer(
            data=request.data, context={"request": request}
        )
        serializer.is_valid(raise_exception=True)
        take = serializer.save()
        return Response(
            StockTakeSerializer(take).data,
            status=status.HTTP_201_CREATED,
        )
