import datetime
import logging
from collections import deque
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP

from django.core.cache import cache
from django.core.exceptions import PermissionDenied
from django.core.files.storage import default_storage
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
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import generics, status
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

from accounts.permissions import (
    assert_report_export,
    export_allowed,
    issue_export_grant,
    SectionAccess,
)
from .signals import (
    catalog_version,
    drop_item_caches,
    staff_items_cache_key,
)
from .utils import (
    assert_stock_scope,
    optimize_item_image,
    phone_search_q,
    request_stock_branch,
    scope_branch_token,
)
from accounts.utils import (
    date_range,
    day_end,
    day_start,
    filter_date_range,
)
from .combo import comp_parts, effective_components
from .models import (
    BranchTransfer,
    BranchTransferLine,
    ItemCategory,
    ItemSerial,
    ProductionBatch,
    ProductionLink,
    Requisition,
    RequisitionLine,
    Section,
    SerialEvent,
    STOCK_FIELD_MODES,
    STOCK_SETTINGS_DEFAULTS,
    StockMovement,
    StockSettings,
    StockTake,
    StoreItem,
    StoreRequest,
    StoreReturn,
    Supplier,
    TradeParty,
    stock_settings,
)
from .serializers import (
    BranchTransferSendSerializer,
    BranchTransferSerializer,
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
    StoreReturnSerializer,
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
        assert_stock_scope(request.user, req.branch)
        if req.status != self.required_status:
            return Response(
                {"detail": f"Cannot {self.action}: status is {req.status}."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if self.action == "approve" and not req.lines.exists():
            return Response(
                {"detail": "Cannot approve a requisition with no item lines."},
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


class RequisitionPdfView(APIView):
    permission_classes = [SectionAccess("store", read=("production",))]

    def get(self, request, pk):
        try:
            req = (
                Requisition.objects.select_related(
                    "requested_by", "approved_by"
                )
                .prefetch_related("lines__item")
                .get(pk=pk)
            )
        except Requisition.DoesNotExist:
            raise Http404
        assert_stock_scope(request.user, req.branch)
        assert_report_export(request, req.branch)

        production_view = request.GET.get("production") in (
            "1",
            "true",
            "yes",
        )

        def build():
            from .pdf import build_requisition_pdf

            return build_requisition_pdf(req, production=production_view)

        return _pdf_response(f"REQ-{req.pk:04d}.pdf", build)


class ReportExportAuthorizeView(APIView):
    """POST {code, branch?} — authorise a report export for the
    requester. Returns a short-lived signed grant the client attaches
    as ?export_grant= on the PDF call; the code must belong to a user
    allowed to export reports (a branch manager counts at allocated
    branches even with the toggle off)."""

    permission_classes = [IsAuthenticated]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "verify_code"

    def post(self, request):
        from branches.models import Branch

        approver = user_from_code(request.data.get("code"))
        raw = request.data.get("branch")
        branch = (
            Branch.objects.filter(pk=raw).first()
            if raw not in (None, "", "main")
            else None
        )
        if not export_allowed(approver, branch):
            raise PermissionDenied(
                f"{approver.full_name} is not allowed to authorise "
                "report exports."
            )
        return Response(
            {
                "name": approver.full_name,
                "grant": issue_export_grant(request.user),
            }
        )


class RequisitionsReportPdfView(APIView):
    permission_classes = [SectionAccess("store")]

    def get(self, request):
        branch = request_stock_branch(request)
        assert_report_export(request, branch)
        from branches.models import section_enabled

        reqs = (
            Requisition.objects.select_related("requested_by")
            .prefetch_related("lines")
            .exclude(status=Requisition.Status.DRAFT)
            .filter(branch=branch)
        )
        if not section_enabled("production_management"):
            reqs = reqs.exclude(is_production=True)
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
        branch = request_stock_branch(request)
        assert_report_export(request, branch)
        qs = StockMovement.objects.filter(
            kind=StockMovement.Kind.STOCK_IN,
            item__branch=branch,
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
        from branches.models import section_enabled

        branch = request_stock_branch(request)
        assert_report_export(request, branch)
        qs = StockMovement.objects.select_related(
            "item", "supplier", "trade_party", "created_by"
        ).filter(item__branch=branch)
        if not section_enabled("production_management"):
            qs = qs.exclude(kind=StockMovement.Kind.PRODUCED)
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
        branch = request_stock_branch(request)
        assert_report_export(request, branch)
        qs = StockMovement.objects.filter(
            kind=StockMovement.Kind.STOCK_IN,
            supplier__isnull=False,
            item__branch=branch,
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
        branch = request_stock_branch(request)
        assert_report_export(request, branch)
        qs = StoreItem.objects.select_related(
            "category", "updated_by"
        ).prefetch_related(
            "components__item"
        ).filter(branch=branch)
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
        scope = request_stock_branch(request)
        assert_report_export(request, scope)
        items = list(
            StoreItem.objects.filter(
                is_suspended=False, branch=scope
            ).select_related("category")
        )
        links = list(
            ProductionLink.objects.select_related(
                "shelf_item", "counter_item"
            ).filter(
                shelf_item__branch=scope,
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

    def get_serializer_context(self):
        ctx = super().get_serializer_context()
        ctx["stock_branch"] = request_stock_branch(self.request)
        return ctx

    def get_queryset(self):
        qs = ItemCategory.objects.filter(
            branch=request_stock_branch(self.request)
        )
        section = self.request.query_params.get("section")
        if section:
            qs = qs.filter(section=section.upper())
        return qs

    def perform_create(self, serializer):
        serializer.save(branch=request_stock_branch(self.request))


class StoreItemListCreateView(generics.ListCreateAPIView):
    serializer_class = StoreItemSerializer
    permission_classes = [SectionAccess("store", read=("production",))]

    def get_serializer_context(self):
        ctx = super().get_serializer_context()
        ctx["stock_branch"] = request_stock_branch(self.request)
        return ctx

    def _scope(self):
        return request_stock_branch(self.request)

    def _include_suspended(self):
        # Suspended items only appear on the item-management pages,
        # which pass ?include_suspended=1 — every other consumer of
        # /items/ (stock/production/requisition pickers, the store
        # overview, stock take) gets active items only.
        return str(
            self.request.query_params.get("include_suspended") or ""
        ).strip().lower() in ("1", "true")

    def list(self, request, *args, **kwargs):
        # Serializing ~200 items costs ~0.4 s of pure Python — cache per
        # branch + section (same invalidation as the POS items cache: any
        # item/serial/component save drops it; 30 s TTL backstop).
        section = (request.query_params.get("section") or "").upper()
        key = staff_items_cache_key(
            self._scope(), section, self._include_suspended()
        )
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
        ).filter(branch=self._scope())
        if not self._include_suspended():
            qs = qs.filter(is_suspended=False)
        section = self.request.query_params.get("section")
        if section:
            qs = qs.filter(section=section.upper())
        return qs

    def perform_create(self, serializer):
        serializer.save(
            created_by=self.request.user, branch=self._scope()
        )


class StoreItemDetailView(generics.RetrieveUpdateDestroyAPIView):
    serializer_class = StoreItemSerializer
    permission_classes = [SectionAccess("store")]

    def get_serializer_context(self):
        ctx = super().get_serializer_context()
        ctx["stock_branch"] = request_stock_branch(self.request)
        return ctx

    def get_queryset(self):
        qs = StoreItem.objects.select_related(
            "category", "updated_by"
        ).prefetch_related(
            "serials", "components__item"
        )
        # Branch roles may only touch items in their allocated branches.
        if self.request.user.is_branch_role:
            qs = qs.filter(branch__members=self.request.user)
        return qs


class ItemSerialHistoryView(APIView):
    """One serial number's full journey for a serial-tracked item.

    The timeline is reconstructed from the documents that already name
    serials — registrations (ItemSerial rows), sales / credits / gifts
    (SaleLine.serials), branch transfers (serials_sent /
    serials_received, plus cancelled consignments coming back) and
    receipt cancellations restoring the unit — plus the SerialEvent
    rows that log manual removals. History follows the serial number
    across every scope the item family lives in (items matched by
    name+section, the same key transfers use), so a unit sent to
    another branch keeps one continuous story.
    """

    permission_classes = [SectionAccess("store")]

    def get(self, request, pk):
        from branches.models import SaleLine

        qs = StoreItem.objects.select_related("branch", "category")
        if request.user.is_branch_role:
            qs = qs.filter(branch__members=request.user)
        item = get_object_or_404(qs, pk=pk)
        serial = (
            request.query_params.get("serial") or ""
        ).strip().upper()
        if not serial:
            return Response(
                {"serial": "Enter a serial number."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        scope_name = item.branch.name if item.branch else "Main store"
        # Same catalog row in every scope — the serial's transfer moves
        # keep it inside this family.
        family_ids = list(
            StoreItem.objects.filter(
                name__iexact=item.name, section=item.section
            ).values_list("id", flat=True)
        )

        def scope_label(branch):
            return branch.name if branch else "Main store"

        events = []

        # Registrations — the serial row landing in a scope's stock.
        serial_rows = list(
            ItemSerial.objects.filter(
                item_id__in=family_ids, serial_number=serial
            ).select_related("item__branch")
        )
        for row in serial_rows:
            events.append(
                {
                    "kind": "STOCK_IN",
                    "at": row.created_at,
                    "ref": "",
                    "branch": scope_label(row.item.branch),
                    "detail": "Serial registered",
                    "by": "",
                }
            )

        # Sales / credits / gifts — SaleLine.serials names each unit;
        # a cancelled receipt puts the unit back.
        sale_lines = (
            SaleLine.objects.filter(item_id__in=family_ids)
            .exclude(serials=[])
            .select_related(
                "sale",
                "sale__branch",
                "sale__client",
                "sale__served_by",
                "sale__cancelled_by",
            )
        )
        for line in sale_lines:
            if serial not in (line.serials or []):
                continue
            sale = line.sale
            client = sale.client.name if sale.client else ""
            events.append(
                {
                    "kind": sale.kind,
                    "at": sale.created_at,
                    "ref": sale.receipt_no,
                    "branch": sale.branch.name,
                    "detail": client,
                    "by": (
                        sale.served_by.full_name
                        if sale.served_by
                        else ""
                    ),
                }
            )
            if sale.is_cancelled:
                events.append(
                    {
                        "kind": "RETURN",
                        "at": sale.cancelled_at,
                        "ref": sale.receipt_no,
                        "branch": sale.branch.name,
                        "detail": "Receipt cancelled — back in stock",
                        "by": (
                            sale.cancelled_by.full_name
                            if sale.cancelled_by
                            else ""
                        ),
                    }
                )

        # Branch transfers — the serial moves source → target. A
        # cancelled consignment sends un-received units back.
        transfer_lines = (
            BranchTransferLine.objects.filter(item_id__in=family_ids)
            .exclude(serials_sent=[])
            .select_related(
                "transfer",
                "transfer__source_branch",
                "transfer__target_branch",
                "transfer__sent_by",
                "transfer__received_by",
            )
        )
        for line in transfer_lines:
            sent = serial in (line.serials_sent or [])
            received = serial in (line.serials_received or [])
            if not (sent or received):
                continue
            t = line.transfer
            source = scope_label(t.source_branch)
            if sent:
                events.append(
                    {
                        "kind": "TRANSFER_OUT",
                        "at": t.created_at,
                        "ref": t.reference,
                        "branch": source,
                        "detail": f"Sent to {t.target_branch.name}",
                        "by": (
                            t.sent_by.full_name if t.sent_by else ""
                        ),
                    }
                )
            if received:
                events.append(
                    {
                        "kind": "TRANSFER_IN",
                        "at": t.closed_at or t.created_at,
                        "ref": t.reference,
                        "branch": t.target_branch.name,
                        "detail": f"Received from {source}",
                        "by": (
                            t.received_by.full_name
                            if t.received_by
                            else ""
                        ),
                    }
                )
            elif sent and t.status == BranchTransfer.Status.CANCELLED:
                events.append(
                    {
                        "kind": "RETURN",
                        "at": t.closed_at or t.created_at,
                        "ref": t.reference,
                        "branch": source,
                        "detail": (
                            "Consignment cancelled — back in stock"
                        ),
                        "by": (
                            t.received_by.full_name
                            if t.received_by
                            else ""
                        ),
                    }
                )

        # Manual removals — logged on SerialEvent (the only move no
        # other document records).
        for ev in (
            SerialEvent.objects.filter(
                item_id__in=family_ids, serial_number=serial
            )
            .select_related("item__branch", "created_by")
        ):
            events.append(
                {
                    "kind": ev.kind,
                    "at": ev.created_at,
                    "ref": "",
                    "branch": scope_label(ev.item.branch),
                    "detail": ev.note,
                    "by": (
                        ev.created_by.full_name
                        if ev.created_by
                        else ""
                    ),
                }
            )

        events.sort(key=lambda e: (e["at"] or timezone.now()))

        current = serial_rows[0] if serial_rows else None
        serial_status = (
            "IN_TRANSIT"
            if any(r.in_transit for r in serial_rows)
            else ("IN_STOCK" if serial_rows else "GONE")
        )
        return Response(
            {
                "item": {
                    "id": item.id,
                    "name": item.name,
                    "unit_of_measure": item.unit_of_measure,
                    "section": item.section,
                    "category": item.category.name
                    if item.category
                    else "",
                    "branch": scope_name,
                },
                "serial": {
                    "number": serial,
                    "status": serial_status,
                    "branch": (
                        scope_label(current.item.branch)
                        if current
                        else ""
                    ),
                },
                "events": [
                    {
                        **e,
                        "at": e["at"].isoformat() if e["at"] else None,
                    }
                    for e in events
                ],
            }
        )


class StoreItemBranchSettingsView(APIView):
    """Per-branch values for a main-store item — feeds the item form's
    branch price / low-stock grid. The counterpart in each branch is
    matched by name+section, the same key `find_or_create_counterpart`
    uses for transfers."""

    permission_classes = [SectionAccess("store")]

    def get(self, request, pk):
        from branches.models import Branch

        try:
            item = StoreItem.objects.get(pk=pk)
        except StoreItem.DoesNotExist:
            raise Http404
        if item.branch_id is not None or request.user.is_branch_role:
            return Response(
                {
                    "detail": (
                        "Only main-store items carry per-branch settings."
                    )
                },
                status=status.HTTP_400_BAD_REQUEST,
            )
        branches = list(Branch.objects.order_by("name"))
        copies = {
            copy.branch_id: copy
            for copy in StoreItem.objects.filter(
                branch__in=branches,
                section=item.section,
                name__iexact=item.name,
            )
        }
        rows = []
        for branch in branches:
            copy = copies.get(branch.pk)
            rows.append(
                {
                    "branch": branch.pk,
                    "name": branch.name,
                    "has_item": copy is not None,
                    "price": (
                        str(copy.min_selling_price)
                        if copy and copy.min_selling_price is not None
                        else None
                    ),
                    "low_stock_alert": bool(copy and copy.low_stock_alert),
                    "low_stock_level": (
                        str(copy.low_stock_level)
                        if copy and copy.low_stock_level is not None
                        else None
                    ),
                }
            )
        return Response({"branches": rows})


class StoreItemBranchOverviewView(APIView):
    """Cross-branch item overview for the store-management page: the
    scoped catalog's items plus their counterparts in every branch the
    user may see, matched by name+section (the same key
    `find_or_create_counterpart` uses for transfers). Branch-allocated
    users only ever get their allocated branches in `branches`; others
    get all of them."""

    permission_classes = [SectionAccess("store", read=("production",))]

    def get(self, request):
        from branches.models import Branch

        scope = request_stock_branch(request)
        branches = Branch.objects.filter(members=request.user)
        if not request.user.is_branch_role and not branches.exists():
            branches = Branch.objects.all()
        branches = list(branches.order_by("name"))

        key = (
            f"staff-items-branch-overview:v{catalog_version()}"
            f":{scope_branch_token(scope)}"
            f":{','.join(str(b.pk) for b in branches)}"
        )
        data = cache.get(key)
        if data is None:
            data = self._payload(scope, branches)
            cache.set(key, data, 30)
        return Response(data)

    @staticmethod
    def _cell(item):
        if item is None:
            return None
        return {
            "id": item.pk,
            "for_sale": item.for_sale,
            "min_selling_price": (
                str(item.min_selling_price)
                if item.min_selling_price is not None
                else None
            ),
            "track_stock": item.track_stock,
            "stock_qty": (
                str(item.stock_qty)
                if item.stock_qty is not None
                else None
            ),
            "is_suspended": item.is_suspended,
        }

    def _payload(self, scope, branches):
        scope_id = scope.pk if scope else None
        items = StoreItem.objects.filter(
            Q(branch_id=scope_id) | Q(branch__in=branches)
        ).select_related("category")

        groups = {}
        for it in items:
            g = groups.setdefault(
                (it.section, it.name.lower()), {"scope": None, "branches": {}}
            )
            if it.branch_id == scope_id:
                g["scope"] = it
            else:
                g["branches"].setdefault(it.branch_id, it)

        rows = []
        for g in groups.values():
            scoped = g["scope"]
            branch_map = g["branches"]
            active = [
                it
                for it in [scoped, *branch_map.values()]
                if it is not None and not it.is_suspended
            ]
            if not active:
                continue
            rep = scoped if scoped and not scoped.is_suspended else active[0]
            rows.append(
                {
                    "id": rep.pk,
                    "name": rep.name,
                    "section": rep.section,
                    "category": {
                        "id": rep.category_id,
                        "name": rep.category.name,
                    },
                    "description": rep.description,
                    "image": rep.image.url if rep.image else None,
                    "unit_of_measure": rep.unit_of_measure,
                    "is_suspended": rep.is_suspended,
                    "base": self._cell(scoped),
                    "branches": {
                        str(b.pk): self._cell(branch_map.get(b.pk))
                        for b in branches
                    },
                }
            )
        rows.sort(
            key=lambda r: (r["category"]["name"].lower(), r["name"].lower())
        )
        return {
            "scope": scope_id if scope_id is not None else "main",
            "scope_name": scope.name if scope else "Main store",
            "branches": [{"id": b.pk, "name": b.name} for b in branches],
            "items": rows,
        }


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
            StoreItem.objects.filter(
                section=section, branch=request_stock_branch(request)
            ).values_list("id", flat=True)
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
        # Bulk .update() fires no save signals — drop the item-list
        # caches explicitly so the next /items/ fetch isn't stale.
        drop_item_caches()
        return Response(
            {
                "updated": updated,
                "track_stock": track_stock,
                "by": actor.full_name,
            }
        )


class ItemCategoryImageView(APIView):
    """Apply one image to every item in a category — the "set image for
    all" action on the item pages' category headers. Multipart: an
    `image` file applies it to all of the category's items (suspended
    included); an empty `image` value clears it. Requires the 6-digit
    code of an approved user — recorded on each item's `updated_by`.
    Per-item fixes then happen through the normal item edit."""

    permission_classes = [SectionAccess("store")]

    def post(self, request, pk):
        branch = request_stock_branch(request)
        category = get_object_or_404(ItemCategory, pk=pk, branch=branch)
        actor = user_from_code(request.data.get("code"))
        items = StoreItem.objects.filter(category=category)
        if not items.exists():
            return Response(
                {"detail": "This category has no items."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        raw = request.data.get("image")
        if raw == "":
            # Empty multipart field — clear the image on every item.
            updated = items.update(image=None, updated_by=actor)
            drop_item_caches()
            return Response({"updated": updated, "image": None})
        if raw is None or not hasattr(raw, "read"):
            return Response(
                {"image": "Choose an image file."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        try:
            optimized = optimize_item_image(raw)
        except Exception:
            return Response(
                {"image": "Could not process this image file."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        # Store the file once — every item's field points at the same
        # path (later per-item edits replace the pointer, not the file).
        path = default_storage.save(f"items/{optimized.name}", optimized)
        updated = items.update(image=path, updated_by=actor)
        # Bulk .update() fires no save signals — drop the item-list
        # caches explicitly (same as ItemTrackStockView).
        drop_item_caches()
        return Response(
            {
                "updated": updated,
                "image": request.build_absolute_uri(
                    default_storage.url(path)
                ),
            }
        )


class ProductionLinkListCreateView(generics.ListCreateAPIView):
    serializer_class = ProductionLinkSerializer
    permission_classes = [SectionAccess("production")]

    def get_serializer_context(self):
        ctx = super().get_serializer_context()
        ctx["stock_branch"] = request_stock_branch(self.request)
        return ctx

    def get_queryset(self):
        # Links touching a suspended item are hidden everywhere —
        # same rule as the requirements worksheet PDF.
        qs = ProductionLink.objects.select_related(
            "shelf_item", "counter_item"
        ).filter(
            shelf_item__branch=request_stock_branch(self.request),
            shelf_item__is_suspended=False,
            counter_item__is_suspended=False,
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
        qs = ProductionLink.objects.select_related(
            "shelf_item", "counter_item"
        )
        if self.request.user.is_branch_role:
            qs = qs.filter(shelf_item__branch__members=self.request.user)
        return qs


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
        scope = request_stock_branch(request)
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
                qty = Decimal(str(entry.get("qty"))).quantize(
                    Decimal("0.000001"), rounding=ROUND_HALF_UP
                )
            except (TypeError, ValueError, InvalidOperation):
                errors.append("Each line needs a shelf item and a quantity.")
                continue
            if qty <= 0:
                continue
            item = StoreItem.objects.filter(
                pk=item_id, branch=scope
            ).first()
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
                    else Decimal(str(entry.get("deduct"))).quantize(
                        Decimal("0.000001"), rounding=ROUND_HALF_UP
                    )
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
                # Links to suspended counter items are hidden app-wide —
                # a run ignores them rather than blocking on an item the
                # user can no longer see.
                links = [
                    l
                    for l in item.production_links.select_related(
                        "counter_item"
                    )
                    if not l.counter_item.is_suspended
                ]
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

        q6 = Decimal("0.000001")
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
            ).quantize(q6, rounding=ROUND_HALF_UP)
            batch = ProductionBatch.objects.create(
                shelf_item=item,
                branch=scope,
                qty_used=qty,
                accounted_qty=accounted,
                waste_qty=(qty - accounted).quantize(
                    q6, rounding=ROUND_HALF_UP
                ),
                deducted_qty=deduct.quantize(
                    q6, rounding=ROUND_HALF_UP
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
        q6 = Decimal("0.000001")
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
                            q6, rounding=ROUND_HALF_UP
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
                    pqty.quantize(q6, rounding=ROUND_HALF_UP),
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
                pk=int(request.query_params.get("shelf_item") or 0),
                branch=request_stock_branch(request),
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
        # Store returns put issued stock back — they shrink the pool of
        # trades production still has to account for.
        returned = (
            filter_date_range(
                StockMovement.objects.filter(
                    item=item,
                    kind=StockMovement.Kind.TRADE_IN,
                    trade_reason=StockMovement.TradeReason.PRODUCTION,
                ),
                start,
                end,
            ).aggregate(t=Coalesce(Sum("qty"), Value(Decimal("0"))))["t"]
        )
        suggested = max(Decimal("0"), traded - covered - returned)
        return Response(
            {
                "shelf_item": item.pk,
                "unit": item.unit_of_measure,
                "in_stock": item.stock_qty,
                "traded_out": traded,
                "returned": returned,
                "covered": covered,
                "suggested": suggested,
            }
        )


class ProductionBatchListView(APIView):
    """Batches in the window, newest first, each with its PRODUCED lines —
    feeds the per-shelf-item production drill-down on the report page."""

    permission_classes = [SectionAccess("production")]

    def get(self, request):
        scope = request_stock_branch(request)
        start, end = date_range(request)
        batches = filter_date_range(
            ProductionBatch.objects.select_related(
                "shelf_item", "created_by"
            ).prefetch_related("movements__item").filter(
                # Batches written before the per-branch catalogs carried
                # no branch — fall back to their shelf item's scope.
                Q(branch=scope)
                | Q(branch__isnull=True, shelf_item__branch=scope)
            ),
            start,
            end,
        )
        data = []
        for b in batches:
            produced = [
                {
                    "item": m.item_id,
                    "item_name": m.item.name,
                    "unit_of_measure": m.item.unit_of_measure,
                    "qty": m.qty,
                }
                for m in b.movements.all()
                if m.kind == StockMovement.Kind.PRODUCED
            ]
            data.append(
                {
                    **ProductionBatchSerializer(b).data,
                    "produced": produced,
                }
            )
        return Response(data)


class ProductionStockInView(APIView):
    """Stock produced portions straight into counter items — the manual
    counterpart of a production run (no shelf items are consumed).
    Requires the 6-digit code of an approved user, recorded as
    `created_by` on each PRODUCED movement."""

    permission_classes = [SectionAccess("production")]

    @transaction.atomic
    def post(self, request):
        scope = request_stock_branch(request)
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
                qty = Decimal(str(entry.get("qty"))).quantize(
                    Decimal("0.000001"), rounding=ROUND_HALF_UP
                )
            except (TypeError, ValueError, InvalidOperation):
                errors.append("Each line needs an item and a quantity.")
                continue
            if qty <= 0:
                continue
            item = StoreItem.objects.filter(
                pk=item_id, branch=scope
            ).first()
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
        batch = ProductionBatch.objects.create(
            note=note, created_by=actor, branch=scope
        )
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

        scope = request_stock_branch(request)
        start, end = date_range(request)

        # Per-item movement totals. POS sales also log STOCK_OUT movements
        # (reason "POS ..."), so those are excluded from "usage" to avoid
        # double-counting against the Sales column.
        pos = Q(reason__startswith="POS ")
        totals = {
            row["item_id"]: row
            for row in (
                filter_date_range(
                    StockMovement.objects.filter(item__branch=scope),
                    start,
                    end,
                ).values("item_id")
                .annotate(
                    traded_in=Sum(
                        "qty",
                        filter=Q(
                            kind__in=[
                                StockMovement.Kind.STOCK_IN,
                                StockMovement.Kind.TRADE_IN,
                            ]
                        ),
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
                    prod_out=Sum(
                        "qty",
                        filter=Q(
                            kind=StockMovement.Kind.TRADE_OUT,
                            trade_reason=StockMovement.TradeReason.PRODUCTION,
                        ),
                    ),
                    prod_in=Sum(
                        "qty",
                        filter=Q(
                            kind=StockMovement.Kind.TRADE_IN,
                            trade_reason=StockMovement.TradeReason.PRODUCTION,
                        ),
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
                StockMovement.objects.filter(
                    created_at__date__gt=end, item__branch=scope
                )
                .values("item_id")
                .annotate(
                    qty_in=Sum(
                        "qty",
                        filter=Q(
                            kind__in=[
                                StockMovement.Kind.STOCK_IN,
                                StockMovement.Kind.TRADE_IN,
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

        # Sold quantities per item — POS sales only exist for branch
        # catalogs (the main store has no till).
        sold_qs = SaleLine.objects.exclude(sale__kind=Sale.Kind.QUOTATION)
        sold_qs = filter_date_range(sold_qs, start, end, "sale__created_at")
        if scope is None:
            sold_qs = sold_qs.none()
        else:
            sold_qs = sold_qs.filter(sale__branch=scope)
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
        for link in ProductionLink.objects.filter(
            shelf_item__branch=scope,
            shelf_item__is_suspended=False,
            counter_item__is_suspended=False,
        ).values("shelf_item", "counter_item", "yield_qty"):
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
        for row in ProductionLink.objects.filter(
            shelf_item__branch=scope,
            shelf_item__is_suspended=False,
            counter_item__is_suspended=False,
        ).values("shelf_item", "counter_item"):
            linked[row["shelf_item"]] = linked.get(row["shelf_item"], 0) + 1
            linked[row["counter_item"]] = (
                linked.get(row["counter_item"], 0) + 1
            )

        items = (
            StoreItem.objects.filter(is_suspended=False, branch=scope)
            .select_related("category")
            .order_by("section", "category__name", "name")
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
                    "issued": t.get("prod_out") or zero,
                    "returned": t.get("prod_in") or zero,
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
            Q(name__icontains=q) | phone_search_q("contact", q)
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
        if (
            request.user.is_branch_role
            and request.user.role != "BRANCH_MANAGER"
        ):
            raise PermissionDenied(
                "Only company staff and branch managers can edit the "
                "stock settings."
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
        from branches.models import section_enabled

        qs = StockMovement.objects.select_related(
            "item", "supplier", "trade_party", "created_by"
        ).filter(item__branch=request_stock_branch(request))
        # Production runs vanish while the production section is off.
        if not section_enabled("production_management"):
            qs = qs.exclude(kind=StockMovement.Kind.PRODUCED)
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
            data=request.data,
            context={
                "request": request,
                "stock_branch": request_stock_branch(request),
            },
        )
        serializer.is_valid(raise_exception=True)
        movements = serializer.save()
        return Response(
            StockMovementSerializer(movements, many=True).data,
            status=status.HTTP_201_CREATED,
        )


class StockVersionView(APIView):
    """Lightweight change marker polled by the frontend. Every stock
    change leaves a StockMovement (sale stock-outs, stock-ins/outs,
    trades, production runs, receipt-cancellation reversals) and edits
    update edited_at — so latest id + count + max(edited_at) bumps on
    any stock submission, from any device, without a heavy refetch."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        agg = StockMovement.objects.filter(
            item__branch=request_stock_branch(request)
        ).aggregate(
            latest=Max("id"),
            total=Count("id"),
            edited=Max("edited_at"),
        )
        return Response(
            {
                "version": "{}-{}-{}".format(
                    agg["latest"] or 0,
                    agg["total"],
                    agg["edited"].isoformat() if agg["edited"] else "0",
                )
            }
        )


class StockMovementDetailView(APIView):
    """Retrieve or edit a single movement. Edits require the 6-digit
    code of an approved user (see StockMovementUpdateSerializer)."""

    permission_classes = [SectionAccess("store")]

    def get_object(self, pk):
        qs = StockMovement.objects.select_related(
            "item", "supplier", "trade_party", "created_by", "edited_by"
        )
        # Branch roles may only touch movements in their allocated
        # branches' catalogs.
        if self.request.user.is_branch_role:
            qs = qs.filter(item__branch__members=self.request.user)
        try:
            return qs.get(pk=pk)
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
        moves_qs = StockMovement.objects.select_related(
            "item", "supplier", "trade_party", "created_by", "edited_by"
        ).filter(pk__in=ids)
        if request.user.is_branch_role:
            moves_qs = moves_qs.filter(
                item__branch__members=request.user
            )
        moves = list(moves_qs)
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


# Movement kinds that add stock (push a FIFO cost layer) and that remove
# it (drain the oldest layers first).
_FIFO_IN_KINDS = frozenset(
    {
        StockMovement.Kind.STOCK_IN,
        StockMovement.Kind.TRADE_IN,
        StockMovement.Kind.TRANSFER_IN,
        StockMovement.Kind.PRODUCED,
    }
)
_FIFO_OUT_KINDS = frozenset(
    {
        StockMovement.Kind.STOCK_OUT,
        StockMovement.Kind.TRADE_OUT,
        StockMovement.Kind.TRANSFER,
    }
)


def fifo_issued_costs(start, end, branch=None, per_day=False):
    """Replay every item's movement ledger, pricing outflows FIFO.

    ``branch`` is the stock scope — a Branch, or None for the main
    store (whose items are never POS-sold, so the sale-drain stream is
    empty there). With ``per_day=True`` the result nests one level
    deeper — ``{day: {item_id: rec}}`` — crediting each event to the
    local day it happened (the stock report's day-categorised mode).

    Inflow movements stack cost layers — each layer keeps the delivery's
    buying price (unpriced rows fall back to the item's last buying
    price), supplier and paid flag — and outflows drain the oldest
    layers first. PRODUCTION trade-outs move their drained layers into
    a per-item "production pool": a sale of a linked counter item
    (portions ÷ yield, combos decomposed like the production report)
    drains that pool, so the payable production generates is priced on
    what it actually SOLD, not what it was issued. A PRODUCTION
    trade-in returns the units — and their cost layers — to the shelf
    stack. Returns ``{item_id: {"value", "payable", "suppliers",
    "allocations", "prod_value", "prod_payable", "prod_qty"}}`` where
    ``value`` is the FIFO cost of units issued inside the window, while
    ``payable`` and ``suppliers`` keep only the share drawn from
    supplier deliveries on credit (``paid`` false) — the money still
    owed for stock already issued. ``allocations`` breaks that payable
    down per delivery: ``{movement_id: [qty, cost]}``. ``prod_qty`` is
    the estimated shelf units sold through production in the window
    (the report's "Sold ≈"), ``prod_value`` its FIFO cost — the
    Production Payable — and ``prod_payable`` the part of it still owed
    to unpaid supplier deliveries.
    """
    zero = Decimal("0")
    lower = day_start(start) if start else None
    upper = day_end(end) if end else None
    last_price = dict(
        StoreItem.objects.filter(branch=branch).values_list(
            "id", "last_buying_price"
        )
    )

    def in_window(ts):
        return (lower is None or ts >= lower) and (
            upper is None or ts <= upper
        )

    def drain(stack, qty):
        """Pull ``qty`` units off the front of ``stack`` FIFO. Returns
        ``(taken, remaining, value, payable, by_supplier,
        by_movement)`` — ``taken`` keeps the drained layer slices so a
        pool can carry them elsewhere."""
        taken = []
        remaining = qty
        value = zero
        payable = zero
        by_supplier = {}
        by_movement = {}
        while remaining > 0 and stack:
            layer = stack[0]
            take = min(remaining, layer[0])
            cost = take * layer[1]
            value += cost
            if layer[2] is not None and layer[3]:
                payable += cost
                by_supplier[layer[2]] = (
                    by_supplier.get(layer[2], zero) + cost
                )
                alloc = by_movement.get(layer[4])
                if alloc is None:
                    by_movement[layer[4]] = [take, cost]
                else:
                    alloc[0] += take
                    alloc[1] += cost
            taken.append([take, layer[1], layer[2], layer[3], layer[4]])
            layer[0] -= take
            remaining -= take
            if layer[0] <= 0:
                stack.popleft()
        return taken, remaining, value, payable, by_supplier, by_movement

    # Counter-item sales consume shelf stock through the production
    # links — each portion sold drains qty ÷ yield shelf units from the
    # shelf item's production pool. Same decomposition as
    # ProductionReportView (combo lines hand their qty to their
    # components). Sales are per-branch — the main store has no till.
    from branches.models import Sale, SaleLine

    links = {}
    for row in ProductionLink.objects.filter(
        shelf_item__branch=branch,
        shelf_item__is_suspended=False,
        counter_item__is_suspended=False,
    ).values("shelf_item", "counter_item", "yield_qty"):
        if row["yield_qty"]:
            links.setdefault(row["counter_item"], []).append(
                (row["shelf_item"], row["yield_qty"])
            )

    sale_qs = SaleLine.objects.exclude(sale__kind=Sale.Kind.QUOTATION)
    if branch is None:
        sale_qs = sale_qs.none()
    else:
        sale_qs = sale_qs.filter(sale__branch=branch)
    sale_rows = list(
        sale_qs.values("id", "item", "qty", "components", "sale__created_at")
        .order_by("sale__created_at", "id")
    )
    sale_events = []
    for r, comps in zip(sale_rows, effective_components(sale_rows)):
        ts = r["sale__created_at"]
        parts = list(comp_parts(comps))
        if parts:
            for cid, portions in parts:
                for sid, y in links.get(cid, ()):
                    sale_events.append((ts, sid, r["qty"] * portions / y))
        else:
            for sid, y in links.get(r["item"], ()):
                sale_events.append((ts, sid, r["qty"] / y))
    sale_events.sort(key=lambda e: e[0])

    layers = {}
    prod_pools = {}
    out = {}
    si = 0

    def record_for(item_id, ts):
        if per_day:
            day = timezone.localtime(ts).date()
            return out.setdefault(day, {}).setdefault(
                item_id, _fifo_record(zero)
            )
        return out.setdefault(item_id, _fifo_record(zero))
    moves = iter(
        StockMovement.objects.filter(item__branch=branch)
        .order_by("created_at", "id")
        .values(
            "id",
            "item_id",
            "kind",
            "qty",
            "buying_price",
            "supplier_id",
            "paid",
            "trade_reason",
            "created_at",
        )
        .iterator()
    )
    mv = next(moves, None)
    while mv is not None or si < len(sale_events):
        if mv is None or (
            si < len(sale_events)
            and sale_events[si][0] < mv["created_at"]
        ):
            ts, sid, qty = sale_events[si]
            si += 1
            pool = prod_pools.get(sid)
            _, remaining, value, payable, _, _ = (
                drain(pool, qty) if pool else ([], qty, zero, zero, {}, {})
            )
            # Units sold beyond what the pool can price (sold before
            # issue, or pre-tracking counter stock) estimate at the
            # item's last buying price — they still count as sold.
            if remaining > 0:
                value += remaining * (last_price.get(sid) or zero)
            if in_window(ts):
                rec = record_for(sid, ts)
                rec["prod_qty"] += qty
                rec["prod_value"] += value
                rec["prod_payable"] += payable
            continue

        iid = mv["item_id"]
        if mv["kind"] in _FIFO_IN_KINDS:
            if (
                mv["kind"] == StockMovement.Kind.TRADE_IN
                and mv["trade_reason"]
                == StockMovement.TradeReason.PRODUCTION
            ):
                # Production return — pull the units back out of the
                # production pool; they rejoin shelf stock carrying
                # their original cost layers.
                pool = prod_pools.setdefault(iid, deque())
                taken, remaining, _, _, _, _ = drain(pool, mv["qty"])
                stack = layers.setdefault(iid, deque())
                stack.extend(taken)
                if remaining > 0:
                    price = mv["buying_price"]
                    if price is None:
                        price = last_price.get(iid) or zero
                    stack.append(
                        [
                            remaining,
                            price,
                            mv["supplier_id"],
                            mv["paid"] is False,
                            mv["id"],
                        ]
                    )
            else:
                price = mv["buying_price"]
                if price is None:
                    price = last_price.get(iid) or zero
                layers.setdefault(iid, deque()).append(
                    [
                        mv["qty"],
                        price,
                        mv["supplier_id"],
                        mv["paid"] is False,
                        mv["id"],
                    ]
                )
        elif mv["kind"] in _FIFO_OUT_KINDS:
            is_prod = (
                mv["kind"] == StockMovement.Kind.TRADE_OUT
                and mv["trade_reason"]
                == StockMovement.TradeReason.PRODUCTION
            )
            taken, remaining, value, payable, by_supplier, by_movement = (
                drain(layers.get(iid) or deque(), mv["qty"])
            )
            if is_prod and taken:
                prod_pools.setdefault(iid, deque()).extend(taken)
            # Units issued beyond what the ledger can price (untracked /
            # negative stock) have no supplier to owe — they add nothing.
            ts = mv["created_at"]
            if in_window(ts):
                rec = record_for(iid, ts)
                rec["value"] += value
                rec["payable"] += payable
                for sid, amount in by_supplier.items():
                    rec["suppliers"][sid] = (
                        rec["suppliers"].get(sid, zero) + amount
                    )
                for mid, alloc in by_movement.items():
                    prev = rec["allocations"].get(mid)
                    if prev is None:
                        rec["allocations"][mid] = alloc
                    else:
                        prev[0] += alloc[0]
                        prev[1] += alloc[1]
        mv = next(moves, None)
    return out


def _fifo_record(zero):
    return {
        "value": zero,
        "payable": zero,
        "prod_value": zero,
        "prod_payable": zero,
        "prod_qty": zero,
        "suppliers": {},
        "allocations": {},
    }


def _stock_row(item, m, returned_qty, req_qty, net_after, issued, zero):
    """One stock-report row — `m` is the item's kind→qty bucket for the
    window, `net_after` the net units moved after it (so
    closing = live stock_qty - net_after)."""
    traded_in = returned_qty + m.get(StockMovement.Kind.TRADE_IN, zero)
    stocked_in = m.get(StockMovement.Kind.STOCK_IN, zero) - returned_qty
    stocked_out = m.get(StockMovement.Kind.STOCK_OUT, zero)
    traded_out = m.get(StockMovement.Kind.TRADE_OUT, zero)
    transferred_in = m.get(StockMovement.Kind.TRANSFER_IN, zero)
    transferred_out = m.get(StockMovement.Kind.TRANSFER, zero)
    produced_in = m.get(StockMovement.Kind.PRODUCED, zero)
    closing = (item.stock_qty or zero) - net_after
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
    return {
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
        "requested": req_qty,
        "stocked_in": stocked_in,
        "transferred_in": transferred_in,
        "traded_in": traded_in,
        "traded_out": traded_out,
        "transferred_out": transferred_out,
        "produced_in": produced_in,
        "stocked_out": stocked_out,
        "closing": closing,
        # Estimated shelf units sold through production (the
        # report's "Sold ≈") — their FIFO cost is the
        # production_cost / production_payable below.
        "production_qty": issued["prod_qty"] if issued else zero,
        "issued_value": issued["value"] if issued else zero,
        # The payable for the stock the store put out — the FIFO
        # cost of the qty traded out / issued out in the window.
        "supplier_payable": issued["value"] if issued else zero,
        "production_cost": (
            issued["prod_value"] if issued else zero
        ),
        "production_payable": (
            issued["prod_payable"] if issued else zero
        ),
    }


def stock_report_rows(start, end, branch=None):
    """Per-item stock ledger for a window — the StockReportView payload,
    also reused by the till-session PDF's shelf section. `branch` is the
    stock scope (None = main store)."""

    def grouped(qs):
        totals = {}
        for row in qs.values("item_id", "kind").annotate(
            total=Sum("qty")
        ):
            totals.setdefault(row["item_id"], {})[row["kind"]] = row[
                "total"
            ]
        return totals

    movements = StockMovement.objects.filter(item__branch=branch)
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
            RequisitionLine.objects.filter(
                item__isnull=False, requisition__branch=branch
            ).exclude(
                requisition__status=Requisition.Status.DRAFT
            ),
            start,
            end,
            "requisition__created_at",
        )
        .values("item_id")
        .annotate(total=Sum("qty"))
    }

    # Returns to stock are STOCK_IN rows stamped "CANCELLED <receipt>" by
    # the receipt-cancellation reversal (the "RETURN" movement type) —
    # every other stock-in counts as a purchase. TRADE_IN rows (store
    # returns received from production) add to the traded-in bucket.
    returned = {
        row["item_id"]: row["total"]
        for row in filter_date_range(
            movements.filter(
                kind=StockMovement.Kind.STOCK_IN,
                reason__startswith="CANCELLED ",
            ),
            start,
            end,
        )
        .values("item_id")
        .annotate(total=Sum("qty"))
    }

    issued_costs = fifo_issued_costs(start, end, branch)

    items = (
        StoreItem.objects.filter(is_suspended=False, branch=branch)
        .select_related("category")
        .order_by("section", "category__name", "name")
    )
    zero = Decimal("0")
    data = []
    for item in items:
        m = totals.get(item.id, {})
        a = after.get(item.id, {})
        net_after = (
            a.get(StockMovement.Kind.STOCK_IN, zero)
            + a.get(StockMovement.Kind.TRADE_IN, zero)
            + a.get(StockMovement.Kind.TRANSFER_IN, zero)
            + a.get(StockMovement.Kind.PRODUCED, zero)
            - a.get(StockMovement.Kind.STOCK_OUT, zero)
            - a.get(StockMovement.Kind.TRADE_OUT, zero)
            - a.get(StockMovement.Kind.TRANSFER, zero)
        )
        issued = issued_costs.get(item.id)
        data.append(
            _stock_row(
                item,
                m,
                returned.get(item.id, zero),
                requested.get(item.id, zero),
                net_after,
                issued,
                zero,
            )
        )
    return data


def stock_report_days(start, end, branch=None):
    """Day-categorised variant of `stock_report_rows` — one ledger block
    per day the window had any movement/requisition/production-sale
    activity, newest day first (same row shape). A single-day window
    always returns its day even when nothing moved, so the balance
    table still renders."""
    zero = Decimal("0")
    items = list(
        StoreItem.objects.filter(is_suspended=False, branch=branch)
        .select_related("category")
        .order_by("section", "category__name", "name")
    )

    moves = StockMovement.objects.filter(item__branch=branch)
    if start:
        # Movements before the window can't affect any in-range day's
        # closing, so skip them; with no start the earliest movement
        # defines the first day anyway.
        moves = moves.filter(
            created_at__gte=(
                start
                if isinstance(start, datetime.datetime)
                else day_start(start)
            )
        )
    buckets = {}   # day -> item -> kind -> qty
    returned = {}  # day -> item -> qty (receipt-cancellation reversals)
    nets = {}      # item -> day -> net stock delta (ins - outs)
    earliest = None
    for m in moves.values(
        "item_id", "kind", "qty", "reason", "created_at"
    ).iterator():
        day = timezone.localtime(m["created_at"]).date()
        ib = buckets.setdefault(day, {}).setdefault(m["item_id"], {})
        ib[m["kind"]] = ib.get(m["kind"], zero) + m["qty"]
        if m["kind"] == StockMovement.Kind.STOCK_IN and (
            m["reason"] or ""
        ).startswith("CANCELLED "):
            rd = returned.setdefault(day, {})
            rd[m["item_id"]] = rd.get(m["item_id"], zero) + m["qty"]
        if m["kind"] in _FIFO_IN_KINDS:
            delta = m["qty"]
        elif m["kind"] in _FIFO_OUT_KINDS:
            delta = -m["qty"]
        else:
            delta = zero
        n = nets.setdefault(m["item_id"], {})
        n[day] = n.get(day, zero) + delta
        if earliest is None or day < earliest:
            earliest = day

    req_qs = RequisitionLine.objects.filter(
        item__isnull=False, requisition__branch=branch
    ).exclude(requisition__status=Requisition.Status.DRAFT)
    req_qs = filter_date_range(
        req_qs, start, end, "requisition__created_at"
    )
    requested = {}  # day -> item -> qty
    for row in req_qs.values(
        "item_id", "qty", "requisition__created_at"
    ).iterator():
        day = timezone.localtime(row["requisition__created_at"]).date()
        rd = requested.setdefault(day, {})
        rd[row["item_id"]] = rd.get(row["item_id"], zero) + row["qty"]

    issued = fifo_issued_costs(start, end, branch, per_day=True)

    def _as_day(v):
        if v is None:
            return None
        return (
            timezone.localtime(v).date()
            if isinstance(v, datetime.datetime)
            else v
        )

    today = timezone.localdate()
    lo = _as_day(start) or earliest or _as_day(end) or today
    hi = _as_day(end) or today
    days = []
    d = hi
    while d >= lo:
        days.append(d)
        d -= datetime.timedelta(days=1)

    # Per-item running total of stock moved AFTER each day — walking the
    # days newest→oldest, each item's movement-days above `d` accumulate
    # into net_after; closing(d) = live stock_qty - net_after(d).
    item_days = {iid: sorted(dm, reverse=True) for iid, dm in nets.items()}
    ptr = dict.fromkeys(item_days, 0)
    net_after = dict.fromkeys(item_days, zero)
    single = len(days) == 1
    out = []
    for d in days:
        for iid, dl in item_days.items():
            p = ptr[iid]
            while p < len(dl) and dl[p] > d:
                net_after[iid] += nets[iid][dl[p]]
                p += 1
            ptr[iid] = p
        day_buckets = buckets.get(d) or {}
        day_req = requested.get(d) or {}
        day_issued = issued.get(d) or {}
        if not single and not (day_buckets or day_req or day_issued):
            continue
        day_returned = returned.get(d) or {}
        rows = [
            _stock_row(
                item,
                day_buckets.get(item.id, {}),
                day_returned.get(item.id, zero),
                day_req.get(item.id, zero),
                net_after.get(item.id, zero),
                day_issued.get(item.id),
                zero,
            )
            for item in items
        ]
        out.append({"date": d.isoformat(), "rows": rows})
    return out


class StockReportView(APIView):
    permission_classes = [SectionAccess("store")]

    def get(self, request):
        start, end = date_range(request)
        branch = request_stock_branch(request)
        if request.query_params.get("per_day"):
            return Response(stock_report_days(start, end, branch=branch))
        return Response(stock_report_rows(start, end, branch=branch))


class SupplierPayablesView(APIView):
    """What each supplier is still owed: `balance` is the value of their
    deliveries on credit (paid false — the same convention as the
    suppliers report PDF), `payable` is the FIFO cost of already-issued
    stock drawn from those unpaid deliveries. `items` breaks the
    payable down per item for the item-account view, and `allocations`
    per delivery — `{movement_id: {qty, cost}}`, the issued units each
    unpaid delivery contributed and what the supplier should be paid
    for them. Optional `?from=`/`?to=`/`?section=` filters."""

    permission_classes = [SectionAccess("store", "accounts")]

    def get(self, request):
        scope = request_stock_branch(request)
        start, end = date_range(request)
        section = (request.query_params.get("section") or "").upper()
        zero = Decimal("0")

        amount = F("qty") * Coalesce(
            F("buying_price"),
            Value(
                0,
                output_field=DecimalField(max_digits=12, decimal_places=2),
            ),
        )
        qs = StockMovement.objects.filter(
            kind=StockMovement.Kind.STOCK_IN,
            supplier__isnull=False,
            item__branch=scope,
        )
        if section:
            qs = qs.filter(item__section=section)
        qs = filter_date_range(qs, start, end)

        suppliers = {}
        for row in qs.values("supplier_id").annotate(
            balance=Sum(
                amount, filter=Q(paid=False), output_field=DecimalField()
            ),
            unpaid=Count("id", filter=Q(paid=False)),
        ):
            suppliers[str(row["supplier_id"])] = {
                "payable": zero,
                "balance": row["balance"] or zero,
                "unpaid": row["unpaid"],
            }
        items = {}
        for row in qs.values("item_id").annotate(
            balance=Sum(
                amount, filter=Q(paid=False), output_field=DecimalField()
            )
        ):
            items[str(row["item_id"])] = {
                "balance": row["balance"] or zero,
                "suppliers": {},
            }

        item_sections = dict(
            StoreItem.objects.filter(branch=scope).values_list(
                "id", "section"
            )
        )
        allocations = {}
        for iid, rec in fifo_issued_costs(start, end, scope).items():
            if section and item_sections.get(iid) != section:
                continue
            if not rec["suppliers"]:
                continue
            ikey = str(iid)
            entry = items.setdefault(
                ikey, {"balance": zero, "suppliers": {}}
            )
            for sid, val in rec["suppliers"].items():
                skey = str(sid)
                sup = suppliers.setdefault(
                    skey, {"payable": zero, "balance": zero, "unpaid": 0}
                )
                sup["payable"] += val
                entry["suppliers"][skey] = (
                    entry["suppliers"].get(skey, zero) + val
                )
            for mid, (qty, cost) in rec["allocations"].items():
                alloc = allocations.get(str(mid))
                if alloc is None:
                    allocations[str(mid)] = {"qty": qty, "cost": cost}
                else:
                    alloc["qty"] += qty
                    alloc["cost"] += cost
        return Response(
            {
                "suppliers": suppliers,
                "items": items,
                "allocations": allocations,
            }
        )


class RequisitionListCreateView(generics.ListCreateAPIView):
    serializer_class = RequisitionSerializer
    permission_classes = [SectionAccess("store", "production")]

    def get_serializer_context(self):
        ctx = super().get_serializer_context()
        ctx["stock_branch"] = request_stock_branch(self.request)
        return ctx

    def get_queryset(self):
        from branches.models import section_enabled

        qs = Requisition.objects.prefetch_related("lines__item").filter(
            branch=request_stock_branch(self.request)
        )
        # With the production section switched off, production
        # requisitions vanish from lists instead of showing up dead.
        if not section_enabled("production_management"):
            qs = qs.exclude(is_production=True)
        return filter_date_range(qs, *date_range(self.request))

    def perform_create(self, serializer):
        serializer.save(branch=request_stock_branch(self.request))


class RequisitionDetailView(generics.RetrieveUpdateAPIView):
    serializer_class = RequisitionSerializer
    permission_classes = [SectionAccess("store", "production")]

    def get_serializer_context(self):
        ctx = super().get_serializer_context()
        ctx["stock_branch"] = request_stock_branch(self.request)
        return ctx

    def get_queryset(self):
        qs = Requisition.objects.prefetch_related("lines__item")
        if self.request.user.is_branch_role:
            qs = qs.filter(branch__members=self.request.user)
        return qs

    def update(self, request, *args, **kwargs):
        req = self.get_object()
        if req.status not in (
            Requisition.Status.DRAFT,
            Requisition.Status.PENDING,
        ):
            return Response(
                {"detail": "Only draft or pending requisitions can be edited."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        return super().update(request, *args, **kwargs)


class StoreRequestListCreateView(generics.ListCreateAPIView):
    serializer_class = StoreRequestSerializer
    permission_classes = [SectionAccess("store", "production")]

    def get_serializer_context(self):
        ctx = super().get_serializer_context()
        ctx["stock_branch"] = request_stock_branch(self.request)
        return ctx

    def get_queryset(self):
        qs = (
            StoreRequest.objects.select_related("requested_by", "decided_by")
            .prefetch_related("lines__item")
            .filter(branch=request_stock_branch(self.request))
        )
        req_status = self.request.query_params.get("status")
        if req_status:
            qs = qs.filter(status=req_status.upper())
        return filter_date_range(qs, *date_range(self.request))

    def perform_create(self, serializer):
        serializer.save(branch=request_stock_branch(self.request))


class _StoreRequestActionView(APIView):
    permission_classes = [SectionAccess("store")]
    target_status = None

    def get_request(self, pk):
        try:
            req = (
                StoreRequest.objects.prefetch_related("lines__item")
                .get(pk=pk)
            )
        except StoreRequest.DoesNotExist:
            raise Http404
        assert_stock_scope(self.request.user, req.branch)
        return req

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


class StoreReturnListCreateView(generics.ListCreateAPIView):
    serializer_class = StoreReturnSerializer
    permission_classes = [SectionAccess("store", "production")]

    def get_serializer_context(self):
        ctx = super().get_serializer_context()
        ctx["stock_branch"] = request_stock_branch(self.request)
        return ctx

    def get_queryset(self):
        qs = (
            StoreReturn.objects.select_related("returned_by", "decided_by")
            .prefetch_related("lines__item")
            .filter(branch=request_stock_branch(self.request))
        )
        ret_status = self.request.query_params.get("status")
        if ret_status:
            qs = qs.filter(status=ret_status.upper())
        return filter_date_range(qs, *date_range(self.request))

    def perform_create(self, serializer):
        serializer.save(branch=request_stock_branch(self.request))


class _StoreReturnActionView(APIView):
    permission_classes = [SectionAccess("store")]
    target_status = None

    def get_return(self, pk):
        try:
            ret = (
                StoreReturn.objects.prefetch_related("lines__item")
                .get(pk=pk)
            )
        except StoreReturn.DoesNotExist:
            raise Http404
        assert_stock_scope(self.request.user, ret.branch)
        return ret

    def post(self, request, pk):
        ret = self.get_return(pk)
        if ret.status != StoreReturn.Status.PENDING:
            return Response(
                {"detail": f"Return is already {ret.status.lower()}."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        return self.decide(request, ret)

    def finish(self, request, ret):
        ret.decided_by = request.user
        ret.decided_at = timezone.now()
        ret.status = self.target_status
        ret.save(update_fields=["decided_by", "decided_at", "status"])
        return Response(StoreReturnSerializer(ret).data)


class StoreReturnReceiveView(_StoreReturnActionView):
    target_status = StoreReturn.Status.RECEIVED

    @transaction.atomic
    def decide(self, request, ret):
        # Receiving always succeeds — the items physically came back, so
        # stock_qty just goes up (no availability check like issuing).
        for line in ret.lines.all():
            item = line.item
            item.stock_qty = (item.stock_qty or Decimal("0")) + line.qty
            item.save(update_fields=["stock_qty"])
            StockMovement.objects.create(
                item=item,
                kind=StockMovement.Kind.TRADE_IN,
                qty=line.qty,
                trade_reason=StockMovement.TradeReason.PRODUCTION,
                reason=f"STORE RETURN {ret}",
                created_by=request.user,
            )
        return self.finish(request, ret)


class StoreReturnRejectView(_StoreReturnActionView):
    target_status = StoreReturn.Status.REJECTED

    def decide(self, request, ret):
        return self.finish(request, ret)


class StockTakeListCreateView(APIView):
    permission_classes = [SectionAccess("store")]

    def get(self, request):
        qs = StockTake.objects.select_related(
            "item", "counted_by"
        ).filter(item__branch=request_stock_branch(request))
        section = request.query_params.get("section")
        if section:
            qs = qs.filter(item__section=section.upper())
        return Response(
            StockTakeSerializer(qs[:500], many=True).data
        )

    def post(self, request):
        serializer = StockTakeCreateSerializer(
            data=request.data,
            context={
                "request": request,
                "stock_branch": request_stock_branch(request),
            },
        )
        serializer.is_valid(raise_exception=True)
        take = serializer.save()
        return Response(
            StockTakeSerializer(take).data,
            status=status.HTTP_201_CREATED,
        )


def _transfer_scope_guard(request, transfer):
    """Branch roles may only touch transfers where one side is their
    own branch. Returns nothing; raises PermissionDenied otherwise."""
    if not request.user.is_branch_role:
        return
    from branches.models import Branch

    allowed = set(
        Branch.objects.filter(members=request.user).values_list(
            "id", flat=True
        )
    )
    if (
        transfer.source_branch_id not in allowed
        and transfer.target_branch_id not in allowed
    ):
        raise PermissionDenied(
            "You can only access transfers of your own branches."
        )


def _get_transfer(pk):
    try:
        return (
            BranchTransfer.objects.select_related(
                "source_branch", "target_branch", "sent_by", "received_by"
            )
            .prefetch_related(
                "lines__item__category", "lines__item__serials"
            )
            .get(pk=pk)
        )
    except BranchTransfer.DoesNotExist:
        raise Http404


class BranchTransferListCreateView(APIView):
    permission_classes = [SectionAccess("store", read=("production",))]

    def get(self, request):
        scope = request_stock_branch(request)
        direction = (
            request.query_params.get("direction") or "in"
        ).lower()
        qs = BranchTransfer.objects.select_related(
            "source_branch", "target_branch", "sent_by", "received_by"
        ).prefetch_related("lines__item__category")
        if direction == "out":
            qs = qs.filter(source_branch=scope)
        else:
            qs = qs.filter(target_branch=scope)
        tstatus = request.query_params.get("status")
        if tstatus:
            qs = qs.filter(status=tstatus.upper())
        return Response(
            BranchTransferSerializer(qs[:200], many=True).data
        )

    def post(self, request):
        serializer = BranchTransferSendSerializer(
            data=request.data,
            context={
                "request": request,
                "stock_branch": request_stock_branch(request),
            },
        )
        serializer.is_valid(raise_exception=True)
        transfer = serializer.save()
        return Response(
            BranchTransferSerializer(transfer).data,
            status=status.HTTP_201_CREATED,
        )


class BranchTransferDetailView(APIView):
    permission_classes = [SectionAccess("store", read=("production",))]

    def get(self, request, pk):
        transfer = _get_transfer(pk)
        _transfer_scope_guard(request, transfer)
        return Response(BranchTransferSerializer(transfer).data)


class BranchTransferReceiveView(APIView):
    """Confirm an incoming transfer. Lines can be received one at a
    time or all at once — each submitted line must match the dispatch
    exactly (received qty equals qty sent, received serials equal the
    dispatched set) or nothing lands. A line is pending while its
    ``qty_received`` is NULL; the transfer closes once every line is
    received, otherwise the receiver cancels the consignment with a
    note instead."""

    permission_classes = [SectionAccess("store")]

    @transaction.atomic
    def post(self, request, pk):
        from .services import find_or_create_counterpart

        transfer = _get_transfer(pk)
        _transfer_scope_guard(request, transfer)
        if transfer.status != BranchTransfer.Status.IN_TRANSIT:
            return Response(
                {"detail": f"Transfer is already {transfer.status.lower()}."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        scope = request_stock_branch(request)
        if transfer.target_branch_id != getattr(scope, "pk", None):
            raise PermissionDenied(
                "Only the receiving branch can confirm this transfer."
            )

        raw = request.data.get("lines")
        if not isinstance(raw, list):
            return Response(
                {"lines": "Enter the received quantity for every item."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        received = {}
        for entry in raw:
            try:
                received[int(entry.get("line"))] = entry
            except (AttributeError, TypeError, ValueError):
                continue

        errors = []
        mismatches = []
        parsed = []
        pending = [
            line
            for line in transfer.lines.all()
            if line.qty_received is None
        ]
        for line in pending:
            entry = received.get(line.pk)
            if entry is None:
                continue
            serials_received = [
                str(s).strip().upper()
                for s in (entry.get("serials_received") or [])
                if str(s).strip()
            ]
            if line.item.track_serials:
                qty_received = Decimal(len(serials_received))
                sent = set(line.serials_sent)
                extra = [s for s in serials_received if s not in sent]
                if extra:
                    errors.append(
                        f'"{line.item.name}": serial(s) not dispatched: '
                        + ", ".join(extra)
                    )
                    continue
                if len(set(serials_received)) != len(serials_received):
                    errors.append(
                        f'"{line.item.name}" has a duplicate serial number.'
                    )
                    continue
                if set(serials_received) != sent:
                    mismatches.append(line.pk)
            else:
                try:
                    qty_received = Decimal(
                        str(entry.get("qty_received"))
                    ).quantize(
                        Decimal("0.000001"), rounding=ROUND_HALF_UP
                    )
                except (TypeError, ValueError, InvalidOperation):
                    errors.append(
                        f'Enter the received quantity for '
                        f'"{line.item.name}".'
                    )
                    continue
                if qty_received < 0:
                    errors.append(
                        f'"{line.item.name}": quantity cannot be negative.'
                    )
                    continue
                if qty_received != line.qty_sent:
                    mismatches.append(line.pk)
            parsed.append((line, qty_received, serials_received))
        if not parsed and not errors:
            errors.append(
                "Enter the received quantity for at least one item."
            )
        if errors:
            return Response(
                {"lines": errors}, status=status.HTTP_400_BAD_REQUEST
            )
        if mismatches:
            return Response(
                {
                    "mismatch": True,
                    "lines": mismatches,
                    "detail": (
                        "The counts don't match what was dispatched. "
                        "Correct them, or cancel the transfer with a note."
                    ),
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        for line, qty_received, serials_received in parsed:
            target_item = find_or_create_counterpart(
                line.item, transfer.target_branch, request.user
            )
            if line.item.track_serials:
                for number in serials_received:
                    src = ItemSerial.objects.filter(
                        item=line.item,
                        serial_number=number,
                        in_transit=True,
                    ).first()
                    if src is None:
                        continue
                    existing = ItemSerial.objects.filter(
                        item=target_item, serial_number=number
                    ).first()
                    if existing is not None:
                        # Same serial already lives on the target item —
                        # reactivate it and retire the source row.
                        existing.in_transit = False
                        existing.save(update_fields=["in_transit"])
                        src.delete()
                    else:
                        src.item = target_item
                        src.in_transit = False
                        src.save(update_fields=["item", "in_transit"])
                target_item.stock_qty = target_item.serials.filter(
                    in_transit=False
                ).count()
            else:
                target_item.stock_qty = (
                    target_item.stock_qty or Decimal("0")
                ) + qty_received
            target_item.save(update_fields=["stock_qty"])
            line.qty_received = qty_received
            line.serials_received = serials_received
            line.save(update_fields=["qty_received", "serials_received"])
            StockMovement.objects.create(
                item=target_item,
                kind=StockMovement.Kind.TRANSFER_IN,
                qty=qty_received,
                serials=serials_received,
                reason=f"TRANSFER IN {transfer.reference}",
                transfer=transfer,
                created_by=request.user,
            )

        # The consignment only closes once every line has landed —
        # partial receives leave it IN_TRANSIT for the rest.
        if not transfer.lines.filter(qty_received__isnull=True).exists():
            transfer.status = BranchTransfer.Status.RECEIVED
            transfer.received_by = request.user
            transfer.closed_at = timezone.now()
            transfer.save(
                update_fields=["status", "received_by", "closed_at"]
            )
        drop_item_caches()
        return Response(BranchTransferSerializer(transfer).data)


class BranchTransferCancelView(APIView):
    """Cancel an in-transit transfer — stock and serials for lines not
    yet received move back onto the source catalog (lines already
    counted in stay on the target's books). Either side may cancel; a
    note is required."""

    permission_classes = [SectionAccess("store")]

    @transaction.atomic
    def post(self, request, pk):
        transfer = _get_transfer(pk)
        _transfer_scope_guard(request, transfer)
        if transfer.status != BranchTransfer.Status.IN_TRANSIT:
            return Response(
                {"detail": f"Transfer is already {transfer.status.lower()}."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        note = (request.data.get("note") or "").strip().upper()
        if not note:
            return Response(
                {"note": "Explain why this transfer is being cancelled."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        for line in transfer.lines.filter(qty_received__isnull=True):
            item = line.item
            if item.track_serials:
                item.serials.filter(
                    serial_number__in=line.serials_sent
                ).update(in_transit=False)
                item.stock_qty = item.serials.filter(
                    in_transit=False
                ).count()
            else:
                item.stock_qty = (
                    item.stock_qty or Decimal("0")
                ) + line.qty_sent
            item.save(update_fields=["stock_qty"])
            StockMovement.objects.create(
                item=item,
                kind=StockMovement.Kind.TRADE_IN,
                qty=line.qty_sent,
                serials=list(line.serials_sent),
                trade_reason=StockMovement.TradeReason.OTHER,
                reason=f"TRANSFER OUT {transfer.reference} CANCELLED",
                transfer=transfer,
                created_by=request.user,
            )
        transfer.status = BranchTransfer.Status.CANCELLED
        transfer.return_note = note
        transfer.closed_at = timezone.now()
        transfer.save(
            update_fields=["status", "return_note", "closed_at"]
        )
        drop_item_caches()
        return Response(BranchTransferSerializer(transfer).data)


class BranchTransferAckView(APIView):
    """The sender acknowledges a closed transfer's outcome — clears the
    outcome notification on the source side."""

    permission_classes = [SectionAccess("store")]

    def post(self, request, pk):
        transfer = _get_transfer(pk)
        _transfer_scope_guard(request, transfer)
        if transfer.status == BranchTransfer.Status.IN_TRANSIT:
            return Response(
                {"detail": "The transfer is still in transit."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        # Only the sending side acknowledges its own outcomes.
        assert_stock_scope(request.user, transfer.source_branch)
        transfer.source_acknowledged = True
        transfer.save(update_fields=["source_acknowledged"])
        return Response(BranchTransferSerializer(transfer).data)


class BranchTransferSummaryView(APIView):
    """Lightweight badge counts for the store nav — pending incoming
    transfers plus closed-but-unacknowledged outgoing ones."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        scope = request_stock_branch(request)
        incoming = BranchTransfer.objects.filter(
            target_branch=scope,
            status=BranchTransfer.Status.IN_TRANSIT,
        ).count()
        outcomes = BranchTransfer.objects.filter(
            source_branch=scope,
            status__in=(
                BranchTransfer.Status.RECEIVED,
                BranchTransfer.Status.CANCELLED,
            ),
            source_acknowledged=False,
        ).count()
        return Response({"incoming": incoming, "outcomes": outcomes})
