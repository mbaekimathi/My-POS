import datetime
import random
import time
from bisect import bisect_left
from decimal import Decimal, InvalidOperation

from django.core.cache import cache
from django.db import OperationalError, transaction
from django.db.models import (
    Count,
    DecimalField,
    F,
    OuterRef,
    Q,
    Subquery,
    Sum,
    Value,
)
from django.db.models.functions import Coalesce, TruncDate
from django.http import Http404
from django.utils import timezone
from rest_framework import generics, status
from rest_framework.exceptions import PermissionDenied
from rest_framework.permissions import BasePermission, IsAuthenticated
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView
from rest_framework_simplejwt.exceptions import TokenError
from rest_framework_simplejwt.tokens import AccessToken

from inventory.models import (
    ItemSerial,
    Section,
    StockMovement,
    StoreItem,
    Supplier,
)
from accounts.permissions import SectionAccess
from accounts.utils import date_range, day_end, day_start, filter_date_range
from inventory.views import _pdf_response
from inventory.serializers import (
    StockMovementSerializer,
    StoreItemSerializer,
    SupplierSerializer,
    user_from_code,
)

from .models import (
    Branch,
    Client,
    CustomerPrepayment,
    Expense,
    PosDefaultSettings,
    Sale,
    SaleLine,
    SalePayment,
    TillDrawing,
    TillSession,
)
from .receipt_security import verify_receipt_token
from .serializers import (
    BranchLoginSerializer,
    BranchOptionSerializer,
    BranchSerializer,
    BranchSignInSerializer,
    ClientSerializer,
    CustomerPrepaymentCreateSerializer,
    CustomerPrepaymentSerializer,
    ExpenseCreateSerializer,
    ExpenseSerializer,
    SaleCreateSerializer,
    SalePaymentCreateSerializer,
    SaleSerializer,
    SaleSummarySerializer,
    TillDrawingCreateSerializer,
    TillDrawingSerializer,
    TillSessionCloseSerializer,
    TillSessionOpenSerializer,
    TillSessionSerializer,
)


def retry_on_db_lock(fn, attempts=6):
    """Run `fn`, retrying sqlite "database is locked" write conflicts.

    SQLite serialises writers and a deferred transaction that upgrades
    mid-way can hit an unresolvable snapshot conflict — the only fix is
    a fresh transaction. MySQL/Postgres never raise this, so on the
    production database this is a pass-through.
    """
    for attempt in range(attempts):
        try:
            return fn()
        except OperationalError as e:
            if "locked" not in str(e).lower() or attempt == attempts - 1:
                raise
            time.sleep(0.03 * (attempt + 1) + random.uniform(0, 0.05))


def branch_token(branch):
    token = AccessToken()
    token["type"] = "branch"
    token["branch_id"] = branch.id
    token["name"] = branch.name
    return str(token)


class IsBranchToken(BasePermission):
    """Allows access only to a valid branch token for the requested branch."""

    def has_permission(self, request, view):
        header = request.headers.get("Authorization", "")
        if not header.startswith("Bearer "):
            return False
        try:
            token = AccessToken(header.split(" ", 1)[1])
        except TokenError:
            return False
        if token.get("type") != "branch":
            return False
        return str(token.get("branch_id")) == str(view.kwargs.get("pk"))


def visible_branches(user):
    """Branch-role users only see their allocated branches."""
    qs = Branch.objects.select_related("created_by")
    if user.is_branch_role:
        qs = qs.filter(members=user)
    return qs


def branch_scope_ids(user):
    """Branch IDs the user may read — None means unrestricted."""
    if not user.is_branch_role:
        return None
    return set(visible_branches(user).values_list("id", flat=True))


def assert_branch_write(user, branch):
    """Branch-role users may only record against their own branches."""
    if not user.is_branch_role:
        return
    if branch is None or not visible_branches(user).filter(
        pk=branch.pk
    ).exists():
        raise PermissionDenied(
            "You can only record transactions against your own branch."
        )


class BranchListCreateView(generics.ListCreateAPIView):
    serializer_class = BranchSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        return visible_branches(self.request.user)

    def perform_create(self, serializer):
        if self.request.user.is_branch_role:
            raise PermissionDenied(
                "Branch employees cannot register new branches."
            )
        serializer.save(created_by=self.request.user)


class BranchDetailView(generics.RetrieveUpdateDestroyAPIView):
    serializer_class = BranchSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        return visible_branches(self.request.user)


class BranchLoginView(APIView):
    """Verify a branch's password and return a branch-scoped access token."""

    permission_classes = [IsAuthenticated]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "branch_signin"

    def post(self, request, pk):
        try:
            branch = Branch.objects.get(pk=pk)
        except Branch.DoesNotExist:
            raise Http404
        serializer = BranchLoginSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        if not branch.check_password(serializer.validated_data["password"]):
            return Response(
                {"password": "Incorrect branch password."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        return Response(
            {
                "token": branch_token(branch),
                "branch": BranchSerializer(branch).data,
            }
        )


class BranchSignInView(APIView):
    """Public branch sign-in: branch + password → branch token."""

    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "branch_signin"

    def get(self, request):
        branches = Branch.objects.only("id", "name", "location")
        return Response(
            BranchOptionSerializer(branches, many=True).data
        )

    def post(self, request):
        serializer = BranchSignInSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        branch = serializer.validated_data["branch"]
        return Response(
            {
                "token": branch_token(branch),
                "branch": BranchSerializer(branch).data,
            }
        )


class PosDefaultsView(APIView):
    """Global POS defaults edited from the dashboard Settings tab.
    Every branch inherits them until it saves custom settings."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        return Response({"settings": PosDefaultSettings.get().data})

    def patch(self, request):
        if request.user.is_branch_role:
            raise PermissionDenied(
                "Only company staff can edit the default POS settings."
            )
        data = request.data.get("settings")
        if not isinstance(data, dict):
            return Response(
                {"settings": ["Settings must be an object."]},
                status=status.HTTP_400_BAD_REQUEST,
            )
        obj = PosDefaultSettings.get()
        obj.data = data
        obj.updated_by = request.user
        obj.save()
        return Response({"settings": obj.data})


class BranchItemsView(APIView):
    """Counter items for sale, visible to a logged-in branch."""

    authentication_classes = []
    permission_classes = [IsBranchToken]

    def get(self, request, pk):
        try:
            Branch.objects.get(pk=pk)
        except Branch.DoesNotExist:
            raise Http404
        items = (
            StoreItem.objects.filter(
                section=Section.COUNTER,
                for_sale=True,
                is_suspended=False,
            )
            .select_related("category")
            .prefetch_related("serials", "components__item")
        )
        cache_key = f"pos-sold:{pk}"
        sold = cache.get(cache_key)
        if sold is None:
            # All-time per-item totals — this GROUP BY scans the whole
            # sale-line history of the branch and every open till polls
            # here every 10 s. sold_qty only orders the POS category
            # sections, so a minute of staleness is fine and cuts the
            # repeated scan ~6x per worker.
            sold_qs = SaleLine.objects.filter(
                sale__branch_id=pk, sale__cancelled_at__isnull=True
            ).exclude(sale__kind=Sale.Kind.QUOTATION)
            sold = {
                r["item"]: r["sold"]
                for r in sold_qs.values("item").annotate(sold=Sum("qty"))
            }
            # Tally combo-component portions onto the component items —
            # a combo sale consumes them even though the line item is
            # the combination itself.
            for r in sold_qs.exclude(components=[]).values(
                "qty", "components"
            ):
                for comp in r["components"] or []:
                    try:
                        cid = int(comp["item"])
                        portions = Decimal(str(comp["portions"]))
                    except (
                        KeyError,
                        TypeError,
                        ValueError,
                        InvalidOperation,
                    ):
                        continue
                    sold[cid] = sold.get(cid, Decimal("0")) + (
                        r["qty"] * portions
                    )
            cache.set(cache_key, sold, 60)
        data = StoreItemSerializer(
            items, many=True, context={"request": request}
        ).data
        for row in data:
            row["sold_qty"] = float(sold.get(row["id"]) or 0)
        return Response(data)


class SalesSummaryView(APIView):
    """Per-item quantities sold across all branches (stock-moving kinds only).
    Optional ?from=&to= (YYYY-MM-DD) scopes sales to a date range."""

    permission_classes = [SectionAccess("production")]

    def get(self, request):
        qs = SaleLine.objects.exclude(sale__kind=Sale.Kind.QUOTATION)
        qs = filter_date_range(
            qs, *date_range(request), "sale__created_at"
        )
        ids = branch_scope_ids(request.user)
        if ids is not None:
            qs = qs.filter(sale__branch_id__in=ids)
        rows = (
            qs.values("item")
            .annotate(
                sold_qty=Sum("qty"),
                amount=Sum(
                    F("qty") * F("unit_price"),
                    output_field=DecimalField(),
                ),
            )
        )
        out = {
            r["item"]: {"qty": r["sold_qty"], "amount": r["amount"]}
            for r in rows
        }
        # Combo sales consume their components — count those portions
        # against the component item's sold qty (no amount: the money
        # sits on the combo line), so combination-driven consumption
        # still reports as sold.
        for r in qs.exclude(components=[]).values("qty", "components"):
            for comp in r["components"] or []:
                try:
                    cid = int(comp["item"])
                    portions = Decimal(str(comp["portions"]))
                except (KeyError, TypeError, ValueError, InvalidOperation):
                    continue
                row = out.setdefault(cid, {"qty": Decimal("0"), "amount": None})
                row["qty"] += r["qty"] * portions
        return Response(
            [
                {"item": item, "qty": r["qty"], "amount": r["amount"]}
                for item, r in out.items()
            ]
        )


class BranchScopedView(APIView):
    authentication_classes = []
    permission_classes = [IsBranchToken]

    def get_branch(self):
        try:
            return Branch.objects.get(pk=self.kwargs["pk"])
        except Branch.DoesNotExist:
            raise Http404


class BranchClientsView(BranchScopedView):
    """Live client suggestions for the point of sale."""

    def get(self, request, pk):
        self.get_branch()
        q = request.query_params.get("q", "").strip()
        qs = Client.objects.all()
        if q:
            qs = qs.filter(
                Q(name__icontains=q) | Q(phone__icontains=q)
            )
        return Response(ClientSerializer(qs[:8], many=True).data)


class BranchVerifyCodeView(BranchScopedView):
    """Verify a staff member's 6-digit code for the POS signature step."""

    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "verify_code"

    def post(self, request, pk):
        self.get_branch()
        user = user_from_code(request.data.get("code"))
        return Response(
            {"name": user.full_name, "accountant": user.is_accountant}
        )


class BranchSettingsView(BranchScopedView):
    """A logged-in branch reads and updates its own details and POS
    settings. Password changes stay on the staff side."""

    def get(self, request, pk):
        return Response(BranchSerializer(self.get_branch()).data)

    def patch(self, request, pk):
        branch = self.get_branch()
        data = request.data.copy()
        data.pop("password", None)
        serializer = BranchSerializer(branch, data=data, partial=True)
        serializer.is_valid(raise_exception=True)
        serializer.save()
        return Response(BranchSerializer(branch).data)


class BranchSalesView(BranchScopedView):
    """List recent sales or complete a point-of-sale transaction.

    The list returns slim ``SaleSummarySerializer`` rows (money status
    annotated, no nested lines/payments/verification code — the full
    serializer is ~10x heavier per row); opening a receipt fetches the
    full payload from ``sales/<id>/``."""

    PAGE_SIZE = 100

    def get(self, request, pk):
        branch = self.get_branch()
        qs = (
            Sale.objects.filter(branch=branch)
            .select_related(
                "branch",
                "client",
                "served_by",
                "cancelled_by",
                "confirmed_by",
            )
            .annotate(
                paid=Coalesce(
                    Sum("payments__amount"),
                    Decimal("0"),
                    output_field=DecimalField(),
                ),
                # Correlated subquery — a Count("lines") join would fan
                # out against payments__amount and inflate `paid`.
                line_count=Subquery(
                    SaleLine.objects.filter(sale=OuterRef("pk"))
                    .values("sale")
                    .annotate(c=Count("pk"))
                    .values("c")
                ),
            )
        )
        kind = request.query_params.get("kind")
        if kind in Sale.Kind.values:
            qs = qs.filter(kind=kind)
        q = request.query_params.get("q", "").strip()
        if q:
            cond = Q(client__name__icontains=q) | Q(
                client__phone__icontains=q
            )
            digits = "".join(ch for ch in q if ch.isdigit())
            if digits:
                cond |= Q(pk=int(digits))
            qs = qs.filter(cond)
        date = request.query_params.get("date", "").strip()
        if date:
            try:
                day = datetime.date.fromisoformat(date)
            except ValueError:
                return Response(
                    {"detail": "Invalid date. Use YYYY-MM-DD."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            qs = filter_date_range(qs, day, day)
        qs = filter_date_range(qs, *date_range(request))
        # Latest receipts first; -id makes same-second rows deterministic.
        qs = qs.order_by("-created_at", "-id")
        try:
            offset = max(0, int(request.query_params.get("offset", "0")))
        except ValueError:
            offset = 0
        sales = qs[offset : offset + self.PAGE_SIZE]
        return Response(SaleSummarySerializer(sales, many=True).data)

    def post(self, request, pk):
        branch = self.get_branch()
        serializer = SaleCreateSerializer(
            data=request.data, context={"branch": branch}
        )
        serializer.is_valid(raise_exception=True)
        sale = retry_on_db_lock(serializer.save)
        sale = receipt_queryset().get(pk=sale.pk)
        return Response(
            SaleSerializer(sale).data, status=status.HTTP_201_CREATED
        )


class BranchSaleDetailView(BranchScopedView):
    """Full receipt payload for one of the branch's sales — fetched on
    demand when a receipt row is opened (the list returns slim rows)."""

    def get(self, request, pk, sale_pk):
        branch = self.get_branch()
        try:
            sale = receipt_queryset().get(pk=sale_pk, branch=branch)
        except Sale.DoesNotExist:
            raise Http404
        return Response(SaleSerializer(sale).data)


class BranchSaleCancelView(BranchScopedView):
    """Cancel one of the branch's receipts. The 6-digit code of the
    user authorising the cancellation is verified and recorded as
    ``cancelled_by`` — the receipt is kept, marked cancelled."""

    def post(self, request, pk, sale_pk):
        branch = self.get_branch()
        user = user_from_code(request.data.get("code"))
        if not user.can_void_receipts:
            raise PermissionDenied(
                f"{user.full_name} is not allowed to void receipts."
            )
        try:
            sale = receipt_queryset().get(pk=sale_pk, branch=branch)
        except Sale.DoesNotExist:
            raise Http404
        if sale.is_cancelled:
            return Response(
                {"detail": "This receipt is already cancelled."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        retry_on_db_lock(lambda: _cancel_sale(sale, user))
        return Response(
            SaleSerializer(receipt_queryset().get(pk=sale_pk)).data
        )


class ClientListView(APIView):
    """Staff-side client suggestions (expenses, prepayments, reports).

    ``?all=1`` returns every client with account totals — used by the
    accounts clients page; otherwise up to 8 suggestions are returned.
    """

    permission_classes = [SectionAccess("accounts")]

    def get(self, request):
        q = request.query_params.get("q", "").strip()
        if request.query_params.get("all") not in ("1", "true"):
            qs = Client.objects.all()
            if q:
                qs = qs.filter(
                    Q(name__icontains=q) | Q(phone__icontains=q)
                )
            return Response(ClientSerializer(qs[:8], many=True).data)

        ids = branch_scope_ids(request.user)
        start, end = date_range(request)
        sales_qs = filter_date_range(
            Sale.objects.filter(
                client__isnull=False, cancelled_at__isnull=True
            ),
            start,
            end,
        )
        pay_qs = filter_date_range(
            SalePayment.objects.filter(
                sale__client__isnull=False,
                sale__cancelled_at__isnull=True,
            ),
            start,
            end,
        )
        prepay_qs = filter_date_range(
            CustomerPrepayment.objects.all(), start, end
        )
        if ids is not None:
            sales_qs = sales_qs.filter(branch_id__in=ids)
            pay_qs = pay_qs.filter(sale__branch_id__in=ids)
            prepay_qs = prepay_qs.filter(branch_id__in=ids)
        billed = {
            r["client_id"]: r
            for r in sales_qs.values("client_id").annotate(
                total=Sum("total"), count=Count("id")
            )
        }
        paid = {
            r["sale__client_id"]: r["total"]
            for r in pay_qs.values("sale__client_id").annotate(
                total=Sum("amount")
            )
        }
        prepaid = {
            r["client_id"]: r["total"]
            for r in prepay_qs.values("client_id").annotate(
                total=Sum("amount")
            )
        }
        rows = []
        for c in Client.objects.all():
            row = ClientSerializer(c).data
            b = billed.get(c.id, {})
            row["receipts"] = b.get("count", 0)
            row["billed"] = b.get("total") or Decimal("0")
            row["paid"] = paid.get(c.id) or Decimal("0")
            row["balance"] = max(row["billed"] - row["paid"], Decimal("0"))
            row["prepaid"] = prepaid.get(c.id) or Decimal("0")
            rows.append(row)
        return Response(rows)


class ClientDetailView(APIView):
    """A client account portal: details plus every receipt and
    prepayment recorded for them."""

    permission_classes = [SectionAccess("accounts")]

    def get(self, request, pk):
        try:
            client = Client.objects.get(pk=pk)
        except Client.DoesNotExist:
            raise Http404
        start, end = date_range(request)
        sales_qs = filter_date_range(
            receipt_queryset().filter(client=client), start, end
        )
        prepay_qs = filter_date_range(
            client.prepayments.select_related("branch", "created_by"),
            start,
            end,
        )
        ids = branch_scope_ids(request.user)
        if ids is not None:
            sales_qs = sales_qs.filter(branch_id__in=ids)
            prepay_qs = prepay_qs.filter(branch_id__in=ids)
        sales = list(sales_qs)
        billed = sum(
            (s.total for s in sales if not s.is_cancelled), Decimal("0")
        )
        paid = sum(
            (p.amount for s in sales for p in s.payments.all()),
            Decimal("0"),
        )
        data = ClientSerializer(client).data
        data["billed"] = billed
        data["paid"] = paid
        data["balance"] = max(billed - paid, Decimal("0"))
        return Response(
            {
                "client": data,
                "sales": SaleSerializer(sales, many=True).data,
                "prepayments": CustomerPrepaymentSerializer(
                    prepay_qs, many=True
                ).data,
            }
        )


class SupplierAccountListView(APIView):
    """Every supplier with account totals (expenses and deliveries)."""

    permission_classes = [SectionAccess("accounts")]

    def get(self, request):
        start, end = date_range(request)
        exp_qs = Expense.objects.all()
        ids = branch_scope_ids(request.user)
        if ids is not None:
            exp_qs = exp_qs.filter(branch_id__in=ids)
        exp_qs = filter_date_range(exp_qs, start, end)
        expenses = {
            r["supplier_id"]: r
            for r in exp_qs.values("supplier_id").annotate(
                total=Sum("amount"), count=Count("id")
            )
        }
        deliveries = {
            r["supplier_id"]: r
            for r in filter_date_range(
                StockMovement.objects.filter(
                    kind=StockMovement.Kind.STOCK_IN, supplier__isnull=False
                ),
                start,
                end,
            )
            .values("supplier_id")
            .annotate(
                count=Count("id"),
                value=Sum(
                    _STOCK_BOUGHT_AMOUNT, output_field=DecimalField()
                ),
                credit=Count("id", filter=Q(paid=False)),
            )
        }
        rows = []
        for s in Supplier.objects.all():
            e = expenses.get(s.id, {})
            d = deliveries.get(s.id, {})
            rows.append(
                {
                    "id": s.id,
                    "name": s.name,
                    "contact": s.contact,
                    "created_at": s.created_at,
                    "expenses_total": e.get("total") or Decimal("0"),
                    "expenses_count": e.get("count", 0),
                    "deliveries": d.get("count", 0),
                    "deliveries_value": d.get("value") or Decimal("0"),
                    "credit_deliveries": d.get("credit", 0),
                }
            )
        return Response(rows)


class SupplierAccountDetailView(APIView):
    """A supplier account portal: expenses paid to them and the stock
    they delivered."""

    permission_classes = [SectionAccess("accounts")]

    def get(self, request, pk):
        try:
            supplier = Supplier.objects.get(pk=pk)
        except Supplier.DoesNotExist:
            raise Http404
        start, end = date_range(request)
        exp_qs = Expense.objects.filter(supplier=supplier).select_related(
            "branch", "created_by"
        )
        ids = branch_scope_ids(request.user)
        if ids is not None:
            exp_qs = exp_qs.filter(branch_id__in=ids)
        expenses = list(filter_date_range(exp_qs, start, end))
        deliveries = filter_date_range(
            StockMovement.objects.filter(
                supplier=supplier, kind=StockMovement.Kind.STOCK_IN
            )
            .select_related("item", "created_by")
            .order_by("-created_at"),
            start,
            end,
        )
        data = SupplierSerializer(supplier).data
        data["expenses_total"] = sum(
            (e.amount for e in expenses), Decimal("0")
        )
        data["deliveries_value"] = sum(
            (d.qty * (d.buying_price or Decimal("0")) for d in deliveries),
            Decimal("0"),
        )
        data["credit_deliveries"] = sum(
            1 for d in deliveries if d.paid is False
        )
        return Response(
            {
                "supplier": data,
                "expenses": ExpenseSerializer(expenses, many=True).data,
                "deliveries": StockMovementSerializer(
                    deliveries, many=True
                ).data,
            }
        )


class ExpenseListCreateView(APIView):
    permission_classes = [SectionAccess("accounts")]

    def get(self, request):
        qs = Expense.objects.select_related(
            "supplier", "branch", "created_by"
        )
        ids = branch_scope_ids(request.user)
        if ids is not None:
            qs = qs.filter(branch_id__in=ids)
        branch = request.query_params.get("branch")
        if branch:
            qs = qs.filter(branch_id=branch)
        return Response(ExpenseSerializer(qs[:200], many=True).data)

    def post(self, request):
        serializer = ExpenseCreateSerializer(
            data=request.data, context={"request": request}
        )
        serializer.is_valid(raise_exception=True)
        assert_branch_write(
            request.user, serializer.validated_data.get("branch")
        )
        expense = retry_on_db_lock(serializer.save)
        expense = Expense.objects.select_related(
            "supplier", "branch", "created_by"
        ).get(pk=expense.pk)
        return Response(
            ExpenseSerializer(expense).data, status=status.HTTP_201_CREATED
        )


class CustomerPrepaymentListCreateView(APIView):
    permission_classes = [SectionAccess("accounts")]

    def get(self, request):
        qs = CustomerPrepayment.objects.select_related(
            "client", "branch", "created_by"
        )
        ids = branch_scope_ids(request.user)
        if ids is not None:
            qs = qs.filter(branch_id__in=ids)
        branch = request.query_params.get("branch")
        if branch:
            qs = qs.filter(branch_id=branch)
        return Response(
            CustomerPrepaymentSerializer(qs[:200], many=True).data
        )

    def post(self, request):
        serializer = CustomerPrepaymentCreateSerializer(
            data=request.data, context={"request": request}
        )
        serializer.is_valid(raise_exception=True)
        assert_branch_write(
            request.user, serializer.validated_data.get("branch")
        )
        prepayment = retry_on_db_lock(serializer.save)
        prepayment = CustomerPrepayment.objects.select_related(
            "client", "branch", "created_by"
        ).get(pk=prepayment.pk)
        return Response(
            CustomerPrepaymentSerializer(prepayment).data,
            status=status.HTTP_201_CREATED,
        )


def receipt_queryset():
    return Sale.objects.select_related(
        "branch", "client", "served_by", "cancelled_by", "confirmed_by"
    ).prefetch_related("lines", "payments__created_by")


class ReceiptListView(APIView):
    """All point-of-sale receipts with their payment status.

    `?summary=1` (the receipts page) returns slim rows — money status is
    annotated and the nested lines/payments are skipped. The detail
    modal loads the full receipt via ``/api/receipts/<id>/`` anyway.
    `?offset=` pages past the 300-row cap.
    """

    permission_classes = [SectionAccess("accounts")]
    PAGE_SIZE = 300

    def get(self, request):
        if request.query_params.get("summary") in ("1", "true"):
            qs = Sale.objects.select_related(
                "branch", "client", "served_by", "cancelled_by",
                "confirmed_by",
            ).annotate(
                paid=Coalesce(
                    Sum("payments__amount"),
                    Decimal("0"),
                    output_field=DecimalField(),
                )
            )
            serializer_class = SaleSummarySerializer
        else:
            qs = receipt_queryset()
            serializer_class = SaleSerializer
        ids = branch_scope_ids(request.user)
        if ids is not None:
            qs = qs.filter(branch_id__in=ids)
        branch = request.query_params.get("branch")
        if branch:
            qs = qs.filter(branch_id=branch)
        kind = request.query_params.get("kind")
        if kind:
            qs = qs.filter(kind=kind)
        qs = filter_date_range(qs, *date_range(request))
        # Latest receipts first; -id makes same-second rows deterministic.
        qs = qs.order_by("-created_at", "-id")
        try:
            offset = max(0, int(request.query_params.get("offset", "0")))
        except ValueError:
            offset = 0
        return Response(
            serializer_class(
                qs[offset : offset + self.PAGE_SIZE], many=True
            ).data
        )


class ReceiptDetailView(APIView):
    """One receipt; POST records payment installment(s) against it."""

    permission_classes = [SectionAccess("accounts")]

    def get_sale(self, pk):
        qs = receipt_queryset()
        ids = branch_scope_ids(self.request.user)
        if ids is not None:
            qs = qs.filter(branch_id__in=ids)
        try:
            return qs.get(pk=pk)
        except Sale.DoesNotExist:
            raise Http404

    def get(self, request, pk):
        return Response(SaleSerializer(self.get_sale(pk)).data)

    def post(self, request, pk):
        sale = self.get_sale(pk)
        serializer = SalePaymentCreateSerializer(
            data=request.data, context={"sale": sale, "request": request}
        )
        serializer.is_valid(raise_exception=True)
        retry_on_db_lock(serializer.save)
        return Response(
            SaleSerializer(self.get_sale(pk)).data,
            status=status.HTTP_201_CREATED,
        )


@transaction.atomic
def _cancel_sale(sale, user):
    """Restore the stock a sale moved and mark it cancelled by `user`.

    Atomic on the function (not the view) so retry_on_db_lock re-runs a
    fresh transaction on sqlite write-lock conflicts.
    """
    # Re-check under a row lock — the view's is_cancelled check races
    # with a concurrent cancel of the same receipt; make it idempotent.
    sale = Sale.objects.select_for_update().get(pk=sale.pk)
    if sale.is_cancelled:
        return sale
    if sale.kind != Sale.Kind.QUOTATION:
        pos_out = f"POS {sale.kind} {sale.receipt_no}"
        for line in sale.lines.select_related("item"):
            item = line.item
            # Put stock back only when the sale actually deducted it —
            # untracked sales made before stock was always counted moved
            # nothing and logged no POS movement.
            if StockMovement.objects.filter(
                item=item,
                kind=StockMovement.Kind.STOCK_OUT,
                reason=pos_out,
            ).exists():
                if item.track_serials:
                    for serial_number in line.serials:
                        ItemSerial.objects.get_or_create(
                            item=item, serial_number=serial_number
                        )
                    item.stock_qty = item.serials.count()
                else:
                    item.stock_qty = (
                        item.stock_qty or Decimal("0")
                    ) + line.qty
                item.save(update_fields=["stock_qty"])
                StockMovement.objects.create(
                    item=item,
                    kind=StockMovement.Kind.STOCK_IN,
                    qty=line.qty,
                    reason=f"CANCELLED {sale.receipt_no}",
                    created_by=user,
                )
            for comp in line.components or []:
                component = StoreItem.objects.filter(
                    pk=comp.get("item")
                ).first()
                if (
                    component is None
                    or component.track_serials
                    or not StockMovement.objects.filter(
                        item=component,
                        kind=StockMovement.Kind.STOCK_OUT,
                        reason=f"{pos_out} ({line.item_name})",
                    ).exists()
                ):
                    continue
                restore = (
                    Decimal(str(comp.get("portions") or 0)) * line.qty
                )
                if restore <= 0:
                    continue
                component.stock_qty = (
                    component.stock_qty or Decimal("0")
                ) + restore
                component.save(update_fields=["stock_qty"])
                StockMovement.objects.create(
                    item=component,
                    kind=StockMovement.Kind.STOCK_IN,
                    qty=restore,
                    reason=(
                        f"CANCELLED {sale.receipt_no} ({item.name})"
                    ),
                    created_by=user,
                )

    sale.cancelled_at = timezone.now()
    sale.cancelled_by = user
    sale.save(update_fields=["cancelled_at", "cancelled_by"])


class ReceiptScanConfirmView(APIView):
    """Confirm a receipt by scanning the verification barcode printed on
    it. The barcode is an encrypted token (receipt number + date/time +
    served-by) that only this system can decrypt — the sale is stamped
    confirmed_by/at."""

    permission_classes = [SectionAccess("accounts")]

    def post(self, request):
        data = verify_receipt_token(request.data.get("code"))
        if data is None:
            return Response(
                {"detail": "Not a valid receipt code."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        qs = receipt_queryset()
        ids = branch_scope_ids(request.user)
        if ids is not None:
            qs = qs.filter(branch_id__in=ids)
        try:
            sale = qs.get(pk=data["sale"])
        except Sale.DoesNotExist:
            raise Http404
        already = sale.is_confirmed
        if not already:
            sale.confirmed_at = timezone.now()
            sale.confirmed_by = request.user
            sale.save(update_fields=["confirmed_at", "confirmed_by"])
        return Response(
            {
                "already_confirmed": already,
                "sale": SaleSerializer(
                    receipt_queryset().get(pk=sale.pk)
                ).data,
            }
        )


class ReceiptLookupView(APIView):
    """Resolve a scanned verification code to its receipt — view-only,
    unlike scan-confirm it stamps nothing. The printed code is
    encrypted so only this system can decode it, and any staff session
    may look a receipt up (branch users stay scoped to their
    branches)."""

    permission_classes = [IsAuthenticated]

    def post(self, request):
        data = verify_receipt_token(request.data.get("code"))
        if data is None:
            return Response(
                {"detail": "Not a valid receipt code."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        qs = receipt_queryset()
        ids = branch_scope_ids(request.user)
        if ids is not None:
            qs = qs.filter(branch_id__in=ids)
        try:
            sale = qs.get(pk=data["sale"])
        except Sale.DoesNotExist:
            raise Http404
        return Response({"sale": SaleSerializer(sale).data})


class ReceiptCancelView(APIView):
    """Cancel a receipt: restores its stock and turns any payments
    already received into returns (money paid back out of the till)."""

    permission_classes = [SectionAccess("accounts")]

    def post(self, request, pk):
        if not request.user.can_void_receipts:
            raise PermissionDenied(
                "You are not allowed to void receipts."
            )
        qs = receipt_queryset()
        ids = branch_scope_ids(request.user)
        if ids is not None:
            qs = qs.filter(branch_id__in=ids)
        try:
            sale = qs.get(pk=pk)
        except Sale.DoesNotExist:
            raise Http404
        if sale.is_cancelled:
            return Response(
                {"detail": "This receipt is already cancelled."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        retry_on_db_lock(lambda: _cancel_sale(sale, request.user))
        return Response(
            SaleSerializer(receipt_queryset().get(pk=pk)).data
        )


class TillSessionListCreateView(APIView):
    """List till sessions or open a till with a starting float."""

    permission_classes = [SectionAccess("accounts")]

    def get(self, request):
        qs = TillSession.objects.select_related(
            "branch", "opened_by", "closed_by"
        )
        ids = branch_scope_ids(request.user)
        if ids is not None:
            qs = qs.filter(branch_id__in=ids)
        branch = request.query_params.get("branch")
        if branch:
            qs = qs.filter(branch_id=branch)
        if request.query_params.get("open") in ("1", "true"):
            qs = qs.filter(is_open=True)
        qs = filter_date_range(qs, *date_range(request), "opened_at")
        sessions = list(qs[:100])
        data = TillSessionSerializer(sessions, many=True).data
        # Opening variance: each session's opening float vs the previous
        # same-branch till's closing balance — pooled so the lookup is
        # one query, not one per row.
        pool = {}
        if sessions:
            q = Q(
                branch_id__in=[
                    i for i in {s.branch_id for s in sessions} if i
                ]
            )
            if any(s.branch_id is None for s in sessions):
                q |= Q(branch__isnull=True)
            for prev in (
                TillSession.objects.filter(closed_at__isnull=False)
                .filter(q)
                .only(
                    "branch_id",
                    "closed_at",
                    "closing_counts",
                    "expected_amounts",
                )
                .order_by("closed_at")
            ):
                pool.setdefault(prev.branch_id, []).append(
                    (prev.closed_at, _closing_balance(prev))
                )
        for session, row in zip(sessions, data):
            cands = pool.get(session.branch_id, [])
            i = (
                bisect_left(cands, session.opened_at, key=lambda c: c[0])
                - 1
            )
            row["opening_variance"] = (
                str(session.opening_float - cands[i][1])
                if i >= 0
                else None
            )
        return Response(data)

    def post(self, request):
        serializer = TillSessionOpenSerializer(
            data=request.data, context={"request": request}
        )
        serializer.is_valid(raise_exception=True)
        assert_branch_write(
            request.user, serializer.validated_data.get("branch")
        )
        session = retry_on_db_lock(serializer.save)
        session = TillSession.objects.select_related(
            "branch", "opened_by", "closed_by"
        ).get(pk=session.pk)
        # Receipts issued while no till was open stay floating — the
        # new till absorbs everything since the previous till closed
        # (or all earlier activity for the first till).
        start = _session_window_start(session)
        floating = Sale.objects.filter(created_at__lt=session.opened_at)
        if start is not None:
            floating = floating.filter(created_at__gte=start)
        if session.branch_id is not None:
            floating = floating.filter(branch_id=session.branch_id)
        data = TillSessionSerializer(session).data
        data["carried_receipts"] = floating.count()
        return Response(data, status=status.HTTP_201_CREATED)


def _previous_session(session):
    """The till for the same branch that closed most recently before
    this one opened — the session an opening variance is measured
    against."""
    qs = TillSession.objects.filter(closed_at__lt=session.opened_at)
    if session.branch_id is None:
        qs = qs.filter(branch__isnull=True)
    else:
        qs = qs.filter(branch_id=session.branch_id)
    return qs.order_by("-closed_at").first()


def _closing_balance(session):
    """Money left in the till at close — the counted amounts when they
    were recorded, else the expected amounts."""
    src = session.closing_counts or session.expected_amounts
    return sum(
        (Decimal(str(v)) for v in src.values()), Decimal("0")
    )


def _session_window_start(session):
    """When this till's coverage begins: the moment the previous till
    for the same branch closed — or None (unbounded) for the very
    first till. Receipts issued while no till is open stay floating
    and are absorbed by the next till that opens."""
    prev = _previous_session(session)
    return prev.closed_at if prev else None


def _session_flow(session, end=None, start=None):
    """Money-flow rows (incl. expected) and the transaction list for a
    till session between its coverage start and `end` (closed_at, or
    now), scoped to the session's branch. Coverage starts where the
    previous till for the branch closed — or at the beginning for the
    first till — so activity recorded while no till was open is
    carried in instead of staying floating. `start`/`end` optionally
    clamp the window to a requested date range. Returns (rows,
    transactions, info, window_start)."""
    window_start = _session_window_start(session)
    if start is not None:
        window_start = (
            max(window_start, start) if window_start else start
        )
    start = window_start
    limit = session.closed_at or timezone.now()
    end = min(end, limit) if end else limit
    branch_id = session.branch_id
    opened_at = session.opened_at
    modes = SalePayment.Mode.values
    rows = {
        key: dict.fromkeys(modes, Decimal("0"))
        for key in (
            "opening_float",
            "sales",
            "pending_collected",
            "credits",
            "prepayments",
            "returns",
            "expenses",
            "banking",
        )
    }
    for m, amount in session.floats.items():
        if m in modes:
            rows["opening_float"][m] += Decimal(str(amount))

    transactions = []

    # Payments received inside the coverage window.
    pay_qs = SalePayment.objects.filter(
        created_at__lte=end
    ).select_related("sale", "sale__client")
    if start is not None:
        pay_qs = pay_qs.filter(created_at__gte=start)
    if branch_id is not None:
        pay_qs = pay_qs.filter(sale__branch_id=branch_id)
    for p in pay_qs:
        earlier = start is not None and p.sale.created_at < start
        if p.sale.kind == Sale.Kind.SALE:
            if not earlier:
                key, label, ttype = "sales", "Sale collected", "SALES"
            else:
                key, label, ttype = (
                    "pending_collected",
                    "Earlier receipt collected",
                    "PENDING",
                )
        elif p.sale.kind == Sale.Kind.CREDIT:
            if not earlier:
                key, label, ttype = "credits", "Credit payment", "CREDITS"
            else:
                key, label, ttype = (
                    "pending_collected",
                    "Earlier receipt collected",
                    "PENDING",
                )
        else:
            continue
        rows[key][p.mode] += p.amount
        transactions.append(
            {
                "type": ttype,
                "label": label,
                "ref": p.sale.receipt_no,
                "detail": (
                    p.sale.client.name if p.sale.client else ""
                ),
                "mode": p.mode,
                "amount": p.amount,
                "sign": 1,
                "created_at": p.created_at,
                "carried": p.created_at < opened_at,
            }
        )

    # Returns: receipts cancelled inside the coverage window.
    ret_qs = SalePayment.objects.filter(
        sale__cancelled_at__lte=end
    ).select_related("sale", "sale__client")
    if start is not None:
        ret_qs = ret_qs.filter(sale__cancelled_at__gte=start)
    if branch_id is not None:
        ret_qs = ret_qs.filter(sale__branch_id=branch_id)
    for p in ret_qs:
        rows["returns"][p.mode] += p.amount
        transactions.append(
            {
                "type": "RETURN",
                "label": "Return paid",
                "ref": p.sale.receipt_no,
                "detail": (
                    p.sale.client.name if p.sale.client else ""
                ),
                "mode": p.mode,
                "amount": p.amount,
                "sign": -1,
                "created_at": p.sale.cancelled_at,
                "carried": p.sale.cancelled_at < opened_at,
            }
        )

    # Expenses, prepayments and drawings in the window.
    exp_qs = Expense.objects.filter(
        created_at__lte=end
    ).select_related("supplier")
    pre_qs = CustomerPrepayment.objects.filter(
        created_at__lte=end
    ).select_related("client")
    drw_qs = TillDrawing.objects.filter(created_at__lte=end)
    if start is not None:
        exp_qs = exp_qs.filter(created_at__gte=start)
        pre_qs = pre_qs.filter(created_at__gte=start)
        drw_qs = drw_qs.filter(created_at__gte=start)
    if branch_id is not None:
        exp_qs = exp_qs.filter(branch_id=branch_id)
        pre_qs = pre_qs.filter(branch_id=branch_id)
        drw_qs = drw_qs.filter(branch_id=branch_id)
    for e in exp_qs:
        rows["expenses"][e.mode] += e.amount
        transactions.append(
            {
                "type": "EXPENSE",
                "label": "Expense paid",
                "ref": e.supplier.name,
                "detail": e.description,
                "mode": e.mode,
                "amount": e.amount,
                "sign": -1,
                "created_at": e.created_at,
                "carried": e.created_at < opened_at,
            }
        )
    for p in pre_qs:
        rows["prepayments"][p.mode] += p.amount
        transactions.append(
            {
                "type": "PREPAYMENT",
                "label": "Customer prepayment",
                "ref": p.client.name,
                "detail": p.note,
                "mode": p.mode,
                "amount": p.amount,
                "sign": 1,
                "created_at": p.created_at,
                "carried": p.created_at < opened_at,
            }
        )
    for d in drw_qs:
        for m, total in d.channel_amounts.items():
            rows["banking"][m] += total
            transactions.append(
                {
                    "type": "DRAWING",
                    "label": d.get_kind_display(),
                    "ref": "",
                    "detail": d.note,
                    "mode": m,
                    "amount": total,
                    "sign": -1,
                    "created_at": d.created_at,
                    "carried": d.created_at < opened_at,
                }
            )

    # Receipts issued inside the coverage window — values, not money.
    sale_window = Sale.objects.filter(
        created_at__lte=end,
        cancelled_at__isnull=True,
    ).annotate(
        paid=Coalesce(
            Sum("payments__amount"),
            Decimal("0"),
            output_field=DecimalField(),
        )
    )
    if start is not None:
        sale_window = sale_window.filter(created_at__gte=start)
    if branch_id is not None:
        sale_window = sale_window.filter(branch_id=branch_id)
    sales_value = credits_sold = pending_receipts = gifts_value = Decimal(
        "0"
    )
    credits_balance = Decimal("0")
    for s in sale_window:
        if s.kind == Sale.Kind.SALE:
            sales_value += s.total
            if s.total - s.paid > 0:
                pending_receipts += s.total - s.paid
        elif s.kind == Sale.Kind.CREDIT:
            credits_sold += s.total
            if s.total - s.paid > 0:
                credits_balance += s.total - s.paid
        elif s.kind == Sale.Kind.GIFT:
            gifts_value += s.total
    info = {
        "sales_all": sales_value + credits_sold + gifts_value,
        "credits_sold": credits_sold,
        "credits_balance": credits_balance,
        "pending_receipts": pending_receipts,
        "gifts": gifts_value,
    }

    transactions.sort(key=lambda t: t["created_at"])
    expected = {
        m: rows["opening_float"][m]
        + rows["sales"][m]
        + rows["pending_collected"][m]
        + rows["credits"][m]
        + rows["prepayments"][m]
        - rows["returns"][m]
        - rows["expenses"][m]
        - rows["banking"][m]
        for m in modes
    }
    return {**rows, "expected": expected}, transactions, info, start


class TillSessionLastView(APIView):
    """The most recently closed till for a branch (`?branch=<id>`,
    omitting it targets the general till) — the open-till modal reads
    this to flag an opening variance before the till is created."""

    permission_classes = [SectionAccess("accounts")]

    def get(self, request):
        qs = TillSession.objects.filter(closed_at__isnull=False)
        branch = request.query_params.get("branch")
        qs = (
            qs.filter(branch_id=branch)
            if branch
            else qs.filter(branch__isnull=True)
        )
        ids = branch_scope_ids(request.user)
        if ids is not None:
            qs = qs.filter(branch_id__in=ids)
        prev = qs.order_by("-closed_at").first()
        if prev is None:
            return Response({"found": False})
        return Response(
            {
                "found": True,
                "closed_at": prev.closed_at,
                "closing_balance": _closing_balance(prev),
                "variance": prev.variance,
            }
        )


class TillSessionCloseView(APIView):
    """Close an open till session, optionally with the counted amounts
    per channel ({counts: {MODE: amount}}) so a variance vs expected is
    recorded."""

    permission_classes = [SectionAccess("accounts")]

    def post(self, request, pk):
        qs = TillSession.objects.select_related(
            "branch", "opened_by", "closed_by"
        )
        ids = branch_scope_ids(request.user)
        if ids is not None:
            qs = qs.filter(branch_id__in=ids)
        try:
            session = qs.get(pk=pk)
        except TillSession.DoesNotExist:
            raise Http404
        if not session.is_open:
            return Response(
                {"detail": "This till is already closed."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        serializer = TillSessionCloseSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        now = timezone.now()
        flow_rows, _, _, _ = _session_flow(session, end=now)
        session.expected_amounts = {
            m: str(flow_rows["expected"][m])
            for m in SalePayment.Mode.values
        }
        session.closing_counts = serializer.validated_data["counts"]
        session.is_open = False
        session.closed_at = now
        session.closed_by = request.user
        session.save(
            update_fields=[
                "expected_amounts",
                "closing_counts",
                "is_open",
                "closed_at",
                "closed_by",
            ]
        )
        return Response(TillSessionSerializer(session).data)


class TillSessionDetailView(APIView):
    """One till session with its full money flow — every transaction
    recorded between opening and closing (or now if still open)."""

    permission_classes = [SectionAccess("accounts")]

    def get(self, request, pk):
        qs = TillSession.objects.select_related(
            "branch", "opened_by", "closed_by"
        )
        ids = branch_scope_ids(request.user)
        if ids is not None:
            qs = qs.filter(branch_id__in=ids)
        try:
            session = qs.get(pk=pk)
        except TillSession.DoesNotExist:
            raise Http404

        start, end = date_range(request)
        rows, transactions, info, window_start = _session_flow(
            session,
            end=day_end(end) if end else None,
            start=day_start(start) if start else None,
        )
        # Channels shown: the branch's enabled payment modes, plus any
        # mode that already holds money so history is never hidden.
        enabled = (
            set(session.branch.payment_modes)
            if session.branch_id
            else set(SalePayment.Mode.values)
        )
        used = {
            m
            for row in rows.values()
            for m, v in row.items()
            if v
        }
        for src in (
            session.floats,
            session.closing_counts,
            session.expected_amounts,
        ):
            used.update(m for m, v in src.items() if v)
        modes = [
            m for m in SalePayment.Mode.values if m in enabled | used
        ]
        prev = _previous_session(session)
        return Response(
            {
                "session": TillSessionSerializer(session).data,
                "opening_variance": (
                    str(
                        session.opening_float - _closing_balance(prev)
                    )
                    if prev
                    else None
                ),
                "modes": modes,
                "rows": rows,
                "info": info,
                "transactions": transactions,
                "window_start": window_start,
            }
        )


class TillDrawingListCreateView(APIView):
    """Money taken out of the till — banking or owner drawing."""

    permission_classes = [SectionAccess("accounts")]

    def get(self, request):
        qs = TillDrawing.objects.select_related("branch", "created_by")
        ids = branch_scope_ids(request.user)
        if ids is not None:
            qs = qs.filter(branch_id__in=ids)
        branch = request.query_params.get("branch")
        if branch:
            qs = qs.filter(branch_id=branch)
        return Response(TillDrawingSerializer(qs[:200], many=True).data)

    def post(self, request):
        serializer = TillDrawingCreateSerializer(
            data=request.data, context={"request": request}
        )
        serializer.is_valid(raise_exception=True)
        assert_branch_write(
            request.user, serializer.validated_data.get("branch")
        )
        drawing = retry_on_db_lock(serializer.save)
        drawing = TillDrawing.objects.select_related(
            "branch", "created_by"
        ).get(pk=drawing.pk)
        return Response(
            TillDrawingSerializer(drawing).data,
            status=status.HTTP_201_CREATED,
        )


_STOCK_BOUGHT_AMOUNT = F("qty") * Coalesce(
    F("buying_price"),
    Value(0, output_field=DecimalField(max_digits=12, decimal_places=2)),
)


def _empty_day():
    return {
        "sales_count": 0,
        "sales_total": 0,
        "credits_count": 0,
        "credits_total": 0,
        "gifts_count": 0,
        "gifts_total": 0,
        "expenses_count": 0,
        "expenses_total": 0,
        "stock_bought_count": 0,
        "stock_bought_total": 0,
        "prepayments_count": 0,
        "prepayments_total": 0,
    }


class DailyReportListView(APIView):
    """Every day that has activity, with per-category totals."""

    permission_classes = [SectionAccess("accounts")]

    def get(self, request):
        branch = request.query_params.get("branch")
        ids = branch_scope_ids(request.user)
        start, end = date_range(request)
        sales_qs = filter_date_range(Sale.objects.all(), start, end)
        expenses_qs = filter_date_range(Expense.objects.all(), start, end)
        prepay_qs = filter_date_range(
            CustomerPrepayment.objects.all(), start, end
        )
        if ids is not None:
            sales_qs = sales_qs.filter(branch_id__in=ids)
            expenses_qs = expenses_qs.filter(branch_id__in=ids)
            prepay_qs = prepay_qs.filter(branch_id__in=ids)
        if branch:
            sales_qs = sales_qs.filter(branch_id=branch)
            expenses_qs = expenses_qs.filter(branch_id=branch)
            prepay_qs = prepay_qs.filter(branch_id=branch)

        days = {}

        kind_keys = {
            Sale.Kind.SALE: "sales",
            Sale.Kind.CREDIT: "credits",
            Sale.Kind.GIFT: "gifts",
        }
        sale_rows = (
            sales_qs.annotate(day=TruncDate("created_at"))
            .values("day", "kind")
            .annotate(count=Count("id"), total=Sum("total"))
        )
        for row in sale_rows:
            key = kind_keys.get(row["kind"])
            if key is None:
                continue
            entry = days.setdefault(row["day"], _empty_day())
            entry[f"{key}_count"] = row["count"]
            entry[f"{key}_total"] = row["total"] or 0

        stock_rows = (
            filter_date_range(
                StockMovement.objects.filter(
                    kind=StockMovement.Kind.STOCK_IN
                ),
                start,
                end,
            )
            .annotate(day=TruncDate("created_at"))
            .values("day")
            .annotate(
                count=Count("id"),
                total=Sum(
                    _STOCK_BOUGHT_AMOUNT, output_field=DecimalField()
                ),
            )
        )
        for row in stock_rows:
            entry = days.setdefault(row["day"], _empty_day())
            entry["stock_bought_count"] = row["count"]
            entry["stock_bought_total"] = row["total"] or 0

        for qs, key in (
            (expenses_qs, "expenses"),
            (prepay_qs, "prepayments"),
        ):
            rows = (
                qs.annotate(day=TruncDate("created_at"))
                .values("day")
                .annotate(count=Count("id"), total=Sum("amount"))
            )
            for row in rows:
                entry = days.setdefault(row["day"], _empty_day())
                entry[f"{key}_count"] = row["count"]
                entry[f"{key}_total"] = row["total"] or 0

        # Days that only have till, payment or cancellation activity
        # should still be listed.
        for qs, field, branch_field in (
            (SalePayment.objects.all(), "created_at", "sale__branch_id"),
            (TillSession.objects.all(), "opened_at", "branch_id"),
            (TillDrawing.objects.all(), "created_at", "branch_id"),
            (
                Sale.objects.filter(cancelled_at__isnull=False),
                "cancelled_at",
                "branch_id",
            ),
        ):
            qs = filter_date_range(qs, start, end, field)
            if ids is not None:
                qs = qs.filter(**{f"{branch_field}__in": ids})
            if branch:
                qs = qs.filter(**{branch_field: branch})
            for d in (
                qs.annotate(day=TruncDate(field))
                .values_list("day", flat=True)
                .distinct()
            ):
                days.setdefault(d, _empty_day())

        return Response(
            [
                {"date": day, **entry}
                for day, entry in sorted(days.items(), reverse=True)
            ]
        )


def _daily_report_payload(request, day):
    branch = request.query_params.get("branch")
    ids = branch_scope_ids(request.user)
    modes = SalePayment.Mode.values
    rows = {
        key: dict.fromkeys(modes, Decimal("0"))
        for key in (
            "opening_float",
            "sales",
            "credits",
            "prepayments",
            "returns",
            "expenses",
            "banking",
        )
    }

    # Payments received this day, split by receipt kind.
    pay_qs = filter_date_range(
        SalePayment.objects.select_related(
            "sale", "sale__client", "created_by"
        ),
        day,
        day,
    )
    if ids is not None:
        pay_qs = pay_qs.filter(sale__branch_id__in=ids)
    if branch:
        pay_qs = pay_qs.filter(sale__branch_id=branch)
    sale_payments, credit_payments = [], []
    for p in pay_qs:
        row = {
            "id": p.id,
            "sale": p.sale_id,
            "receipt_no": p.sale.receipt_no,
            "client_name": (
                p.sale.client.name if p.sale.client else None
            ),
            "mode": p.mode,
            "mpesa_code": p.mpesa_code,
            "amount": p.amount,
            "created_at": p.created_at,
            "receipt_date": p.sale.created_at,
            "sale_cancelled": p.sale.is_cancelled,
        }
        if p.sale.kind == Sale.Kind.SALE:
            rows["sales"][p.mode] += p.amount
            sale_payments.append(row)
        elif p.sale.kind == Sale.Kind.CREDIT:
            rows["credits"][p.mode] += p.amount
            credit_payments.append(row)

    # Returns: payments on receipts cancelled this day.
    ret_qs = filter_date_range(
        SalePayment.objects.select_related("sale"),
        day,
        day,
        "sale__cancelled_at",
    )
    if ids is not None:
        ret_qs = ret_qs.filter(sale__branch_id__in=ids)
    if branch:
        ret_qs = ret_qs.filter(sale__branch_id=branch)
    for p in ret_qs:
        rows["returns"][p.mode] += p.amount

    cancelled_qs = filter_date_range(
        Sale.objects.select_related(
            "branch", "client", "served_by", "cancelled_by"
        ).prefetch_related("lines", "payments"),
        day,
        day,
        "cancelled_at",
    )
    if ids is not None:
        cancelled_qs = cancelled_qs.filter(branch_id__in=ids)
    if branch:
        cancelled_qs = cancelled_qs.filter(branch_id=branch)

    # Till sessions opened this day.
    sess_qs = filter_date_range(
        TillSession.objects.select_related(
            "branch", "opened_by", "closed_by"
        ),
        day,
        day,
        "opened_at",
    )
    if ids is not None:
        sess_qs = sess_qs.filter(branch_id__in=ids)
    if branch:
        sess_qs = sess_qs.filter(branch_id=branch)
    for s in sess_qs:
        for m, amount in s.floats.items():
            if m in modes:
                rows["opening_float"][m] += Decimal(str(amount))

    # Banking / owner drawings this day (amount + transaction cost).
    draw_qs = filter_date_range(
        TillDrawing.objects.select_related("branch", "created_by"),
        day,
        day,
    )
    if ids is not None:
        draw_qs = draw_qs.filter(branch_id__in=ids)
    if branch:
        draw_qs = draw_qs.filter(branch_id=branch)
    for d in draw_qs:
        for m, total in d.channel_amounts.items():
            rows["banking"][m] += total

    # Expenses and prepayments paid this day.
    expenses_qs = filter_date_range(
        Expense.objects.select_related("supplier", "branch", "created_by"),
        day,
        day,
    )
    prepay_qs = filter_date_range(
        CustomerPrepayment.objects.select_related(
            "client", "branch", "created_by"
        ),
        day,
        day,
    )
    if ids is not None:
        expenses_qs = expenses_qs.filter(branch_id__in=ids)
        prepay_qs = prepay_qs.filter(branch_id__in=ids)
    if branch:
        expenses_qs = expenses_qs.filter(branch_id=branch)
        prepay_qs = prepay_qs.filter(branch_id=branch)
    for e in expenses_qs:
        rows["expenses"][e.mode] += e.amount
    for p in prepay_qs:
        rows["prepayments"][p.mode] += p.amount

    # Receipts issued this day that are not cancelled.
    day_sales = filter_date_range(
        Sale.objects.filter(cancelled_at__isnull=True)
        .select_related("branch", "client", "served_by")
        .prefetch_related("lines", "payments"),
        day,
        day,
    )
    if ids is not None:
        day_sales = day_sales.filter(branch_id__in=ids)
    if branch:
        day_sales = day_sales.filter(branch_id=branch)
    day_sales = list(day_sales)

    pending_receipts = [
        s
        for s in day_sales
        if s.kind == Sale.Kind.SALE and s.balance > 0
    ]
    credit_receipts = [
        s for s in day_sales if s.kind == Sale.Kind.CREDIT
    ]
    pending_total = sum(s.balance for s in pending_receipts)
    credit_total = sum(s.balance for s in credit_receipts)

    # Items sold this day (non-cancelled sales and credits).
    items_qs = filter_date_range(
        SaleLine.objects.filter(
            sale__cancelled_at__isnull=True,
            sale__kind__in=[Sale.Kind.SALE, Sale.Kind.CREDIT],
        ),
        day,
        day,
        "sale__created_at",
    )
    if ids is not None:
        items_qs = items_qs.filter(sale__branch_id__in=ids)
    if branch:
        items_qs = items_qs.filter(sale__branch_id=branch)
    items_sold = list(
        items_qs.values("item", "item_name", "unit_of_measure")
        .annotate(
            sold_qty=Sum("qty"),
            amount=Sum(
                F("qty") * F("unit_price"),
                output_field=DecimalField(),
            ),
        )
        .order_by("item_name")
    )

    # Employee sales performance for the day.
    emp_sales = (
        Sale.objects.filter(pk__in=[s.pk for s in day_sales])
        .values(
            "served_by",
            "served_by__first_name",
            "served_by__last_name",
        )
        .annotate(receipts=Count("id"), sales_total=Sum("total"))
    )
    qty_by_user = {
        r["sale__served_by"]: r["qty"]
        for r in items_qs.values("sale__served_by").annotate(
            qty=Sum("qty")
        )
    }
    employees = sorted(
        (
            {
                "name": (
                    f"{r['served_by__first_name'] or ''} "
                    f"{r['served_by__last_name'] or ''}"
                ).strip()
                or "Unknown",
                "receipts": r["receipts"],
                "items_qty": qty_by_user.get(r["served_by"])
                or Decimal("0"),
                "sales_total": r["sales_total"] or Decimal("0"),
            }
            for r in emp_sales
        ),
        key=lambda e: e["sales_total"],
        reverse=True,
    )

    expected = {
        m: rows["opening_float"][m]
        + rows["sales"][m]
        + rows["credits"][m]
        + rows["prepayments"][m]
        - rows["returns"][m]
        - rows["expenses"][m]
        - rows["banking"][m]
        for m in modes
    }

    return {
        "date": str(day),
        "modes": modes,
        "rows": {**rows, "expected": expected},
        "pending_receipts": pending_total,
        "credit_balance": credit_total,
        "items_sold": items_sold,
        "sale_payments": sale_payments,
        "pending_sale_receipts": SaleSerializer(
            pending_receipts, many=True
        ).data,
        "credit_payments": credit_payments,
        "credit_receipts": SaleSerializer(
            credit_receipts, many=True
        ).data,
        "returns": SaleSerializer(cancelled_qs, many=True).data,
        "expenses": ExpenseSerializer(
            expenses_qs, many=True
        ).data,
        "prepayments": CustomerPrepaymentSerializer(
            prepay_qs, many=True
        ).data,
        "drawings": TillDrawingSerializer(
            draw_qs, many=True
        ).data,
        "till_sessions": TillSessionSerializer(
            sess_qs, many=True
        ).data,
        "employees": employees,
    }


class DailyReportDetailView(APIView):
    """Money flow for one day, split by payment channel, plus the
    itemized receipts and activity behind each figure."""

    permission_classes = [SectionAccess("accounts")]

    def get(self, request, date):
        try:
            day = datetime.date.fromisoformat(date)
        except ValueError:
            return Response(
                {"detail": "Invalid date. Use YYYY-MM-DD."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        return Response(_daily_report_payload(request, day))


class DailyReportPdfView(APIView):
    """Same daily report rendered as a downloadable/printable PDF."""

    permission_classes = [SectionAccess("accounts")]

    def get(self, request, date):
        try:
            day = datetime.date.fromisoformat(date)
        except ValueError:
            return Response(
                {"detail": "Invalid date. Use YYYY-MM-DD."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        payload = _daily_report_payload(request, day)
        branch_name = None
        branch = request.query_params.get("branch")
        if branch:
            b = Branch.objects.filter(pk=branch).first()
            branch_name = b.name if b else branch

        def build():
            from inventory.pdf import build_daily_report_pdf

            return build_daily_report_pdf(payload, branch_name=branch_name)

        return _pdf_response(f"daily-report-{day}.pdf", build)


class AnalyticsView(APIView):
    """Aggregated analytics for the Analytics dashboard page.

    Query params: ?from=YYYY-MM-DD&to=YYYY-MM-DD&branch=<id> — the range
    applies to activity dates; `to` defaults to today, omitting `from`
    means all time. Branch-role users are scoped to their allocated
    branches; branch employees only see their own activity.
    """

    permission_classes = [SectionAccess("analytics")]

    def get(self, request):
        params = request.query_params
        start, end = date_range(request)
        if end is None:
            end = timezone.localdate()

        def window(qs, field="created_at"):
            # Datetime bounds — see filter_date_range: a `__date` lookup
            # defeats the index on `field` and forces a full scan.
            if start:
                qs = qs.filter(**{f"{field}__gte": day_start(start)})
            if end:
                qs = qs.filter(**{f"{field}__lte": day_end(end)})
            return qs

        user = request.user
        branches = visible_branches(user)
        branch_id = params.get("branch") or None
        pay_status = params.get("status") or ""
        # Branch employees only ever see their own activity.
        self_only = user.role == "BRANCH_EMPLOYEE"

        sales = window(Sale.objects.all())
        if user.is_branch_role:
            sales = sales.filter(branch__in=branches)
        if branch_id:
            sales = sales.filter(branch_id=branch_id)
        if self_only:
            sales = sales.filter(served_by=user)

        # Receipt payment-status filter (?status=PENDING|PARTIAL|CONFIRMED)
        # — same rule as Sale.payment_status. Status only exists on live
        # receipts, so cancelled ones drop out of a filtered view (same
        # as the receipts list). Matching goes through a pk subquery:
        # annotating `sales` itself would leak the annotation into the
        # GROUP BY of the values().annotate() aggregations below.
        matching = None
        if pay_status in Sale.PaymentStatus.values:
            paid_sq = (
                SalePayment.objects.filter(sale=OuterRef("pk"))
                .values("sale")
                .annotate(t=Sum("amount"))
                .values("t")
            )
            matching = Sale.objects.filter(
                cancelled_at__isnull=True
            ).annotate(
                paid=Coalesce(
                    Subquery(paid_sq, output_field=DecimalField()),
                    Decimal("0"),
                    output_field=DecimalField(),
                )
            )
            if pay_status == Sale.PaymentStatus.CONFIRMED:
                matching = matching.filter(total__gt=0, paid__gte=F("total"))
            elif pay_status == Sale.PaymentStatus.PARTIAL:
                matching = matching.filter(paid__gt=0, paid__lt=F("total"))
            else:  # PENDING — nothing paid yet.
                matching = matching.filter(paid__lte=0)
            sales = sales.filter(pk__in=matching.values("pk"))

        live = sales.filter(cancelled_at__isnull=True)
        # Real POS transactions: everything except quotations.
        activity = live.exclude(kind=Sale.Kind.QUOTATION)
        money_kinds = [Sale.Kind.SALE, Sale.Kind.CREDIT]

        # ---- Sales analytics -------------------------------------------------
        totals = activity.aggregate(
            receipts=Count("id"),
            total=Coalesce(
                Sum("total"), Decimal("0"), output_field=DecimalField()
            ),
        )
        lines = SaleLine.objects.filter(
            sale__in=activity.filter(kind__in=money_kinds)
        )
        items_qty = lines.aggregate(
            q=Coalesce(
                Sum("qty"), Decimal("0"), output_field=DecimalField()
            )
        )["q"]
        by_kind = {
            r["kind"]: r
            for r in live.values("kind").annotate(
                count=Count("id"),
                total=Coalesce(
                    Sum("total"), Decimal("0"), output_field=DecimalField()
                ),
            )
        }
        cancelled = sales.filter(cancelled_at__isnull=False).aggregate(
            count=Count("id"),
            total=Coalesce(
                Sum("total"), Decimal("0"), output_field=DecimalField()
            ),
        )
        daily = [
            {"date": str(r["day"]), "receipts": r["receipts"],
             "total": r["total"]}
            for r in activity.annotate(day=TruncDate("created_at"))
            .values("day")
            .annotate(receipts=Count("id"), total=Sum("total"))
            .order_by("day")
        ]
        by_branch = list(
            activity.values("branch_id", "branch__name")
            .annotate(receipts=Count("id"), total=Sum("total"))
            .order_by("-total")
        )

        # Payment status + outstanding on receipts issued in range.
        pending = {"count": 0, "balance": Decimal("0")}
        partial = {"count": 0, "balance": Decimal("0")}
        confirmed = 0
        outstanding = Decimal("0")
        status_rows = (
            live.filter(kind__in=money_kinds)
            .annotate(
                paid=Coalesce(
                    Sum("payments__amount"),
                    Decimal("0"),
                    output_field=DecimalField(),
                )
            )
            .values("total", "paid")
        )
        for s in status_rows:
            bal = max(s["total"] - s["paid"], Decimal("0"))
            outstanding += bal
            if s["paid"] <= 0:
                pending["count"] += 1
                pending["balance"] += bal
            elif s["paid"] < s["total"]:
                partial["count"] += 1
                partial["balance"] += bal
            else:
                confirmed += 1

        sales_block = {
            "receipts": totals["receipts"],
            "total": totals["total"],
            "avg_basket": (
                totals["total"] / totals["receipts"]
                if totals["receipts"]
                else Decimal("0")
            ),
            "items_qty": items_qty,
            "by_kind": [
                {
                    "kind": k,
                    "count": by_kind.get(k, {}).get("count", 0),
                    "total": by_kind.get(k, {}).get("total", Decimal("0")),
                }
                for k in Sale.Kind.values
            ],
            "cancelled": cancelled,
            "status": {
                "pending": pending,
                "partial": partial,
                "confirmed": confirmed,
            },
            "daily": daily,
            "by_branch": by_branch,
        }

        # ---- Revenue analytics ----------------------------------------------
        # Money actually received in the window (by payment date), split
        # by channel — same convention as the daily reports.
        pay_qs = window(
            SalePayment.objects.filter(
                sale__kind__in=money_kinds,
                sale__cancelled_at__isnull=True,
            )
        )
        if user.is_branch_role:
            pay_qs = pay_qs.filter(sale__branch__in=branches)
        if branch_id:
            pay_qs = pay_qs.filter(sale__branch_id=branch_id)
        if self_only:
            pay_qs = pay_qs.filter(sale__served_by=user)
        if matching is not None:
            pay_qs = pay_qs.filter(sale_id__in=matching.values("pk"))

        by_mode = {
            r["mode"]: r["total"]
            for r in pay_qs.values("mode").annotate(total=Sum("amount"))
        }
        collected = sum(by_mode.values(), Decimal("0"))
        collected_daily = [
            {"date": str(r["day"]), "total": r["total"]}
            for r in pay_qs.annotate(day=TruncDate("created_at"))
            .values("day")
            .annotate(total=Sum("amount"))
            .order_by("day")
        ]
        issued = live.filter(kind__in=money_kinds).aggregate(
            t=Coalesce(
                Sum("total"), Decimal("0"), output_field=DecimalField()
            )
        )["t"]

        exp_qs = window(Expense.objects.all())
        pre_qs = window(CustomerPrepayment.objects.all())
        ret_qs = window(
            SalePayment.objects.filter(sale__cancelled_at__isnull=False),
            "sale__cancelled_at",
        )
        if self_only:
            # Expenses / prepayments aren't tied to an employee — hide them.
            exp_qs = exp_qs.none()
            pre_qs = pre_qs.none()
            ret_qs = ret_qs.filter(sale__served_by=user)
        if user.is_branch_role:
            exp_qs = exp_qs.filter(
                Q(branch__in=branches) | Q(branch__isnull=True)
            )
            pre_qs = pre_qs.filter(
                Q(branch__in=branches) | Q(branch__isnull=True)
            )
            ret_qs = ret_qs.filter(sale__branch__in=branches)
        if branch_id:
            exp_qs = exp_qs.filter(branch_id=branch_id)
            pre_qs = pre_qs.filter(branch_id=branch_id)
            ret_qs = ret_qs.filter(sale__branch_id=branch_id)
        if matching is not None:
            # Live-only matches ⇒ returns on cancelled receipts fall to 0.
            ret_qs = ret_qs.filter(sale_id__in=matching.values("pk"))

        expenses = exp_qs.aggregate(
            t=Coalesce(
                Sum("amount"), Decimal("0"), output_field=DecimalField()
            )
        )["t"]
        prepayments = pre_qs.aggregate(
            t=Coalesce(
                Sum("amount"), Decimal("0"), output_field=DecimalField()
            )
        )["t"]
        returns = ret_qs.aggregate(
            t=Coalesce(
                Sum("amount"), Decimal("0"), output_field=DecimalField()
            )
        )["t"]

        revenue_block = {
            "collected": collected,
            "issued": issued,
            "outstanding": outstanding,
            "expenses": expenses,
            "prepayments": prepayments,
            "returns": returns,
            "net": collected - returns - expenses,
            "by_mode": by_mode,
            "daily": collected_daily,
        }

        # ---- Item analytics --------------------------------------------------
        # Combo lines tally onto their component items — same rule as
        # SalesSummaryView: qty x portions counts toward the component
        # (the money stays on the combination line). The combinations
        # themselves report separately, excluded from the item tally.
        combo_lines = lines.exclude(components=[])
        combo_line_rows = list(
            combo_lines.values("sale", "qty", "components")
        )
        item_rows = list(
            lines.filter(components=[])
            .values(
                "item",
                "item_name",
                "unit_of_measure",
                category=F("item__category__name"),
            )
            .annotate(
                sold_qty=Sum("qty"),
                amount=Sum(
                    F("qty") * F("unit_price"),
                    output_field=DecimalField(),
                ),
                receipts=Count("sale", distinct=True),
            )
        )
        tally = {r["item"]: r for r in item_rows}
        # Component items never sold directly still need a tally row.
        component_ids = set()
        for r in combo_line_rows:
            for comp in r["components"] or []:
                try:
                    component_ids.add(int(comp["item"]))
                except (KeyError, TypeError, ValueError):
                    continue
        for it in StoreItem.objects.filter(
            pk__in=component_ids - tally.keys()
        ).values("pk", "name", "unit_of_measure", "category__name"):
            tally[it["pk"]] = {
                "item": it["pk"],
                "item_name": it["name"],
                "unit_of_measure": it["unit_of_measure"],
                "category": it["category__name"],
                "sold_qty": Decimal("0"),
                "amount": Decimal("0"),
                "receipts": 0,
            }
        # Combo receipts count toward the component's receipt total too,
        # so union them with the direct-line receipts.
        receipt_sets = {}
        for r in lines.filter(
            components=[], item__in=component_ids
        ).values("item", "sale"):
            receipt_sets.setdefault(r["item"], set()).add(r["sale"])
        for r in combo_line_rows:
            for comp in r["components"] or []:
                try:
                    cid = int(comp["item"])
                    portions = Decimal(str(comp["portions"]))
                except (
                    KeyError,
                    TypeError,
                    ValueError,
                    InvalidOperation,
                ):
                    continue
                row = tally.get(cid)
                if row is None:
                    continue
                row["sold_qty"] += r["qty"] * portions
                receipt_sets.setdefault(cid, set()).add(r["sale"])
        for cid, sales in receipt_sets.items():
            if cid in tally:
                tally[cid]["receipts"] = len(sales)
        combo_rows = list(
            combo_lines.values(
                "item",
                "item_name",
                "unit_of_measure",
                category=F("item__category__name"),
            ).annotate(
                sold_qty=Sum("qty"),
                amount=Sum(
                    F("qty") * F("unit_price"),
                    output_field=DecimalField(),
                ),
                receipts=Count("sale", distinct=True),
            )
        )
        # Attach each combination's current recipe for display.
        recipes = {
            it.pk: it
            for it in StoreItem.objects.filter(
                pk__in=[r["item"] for r in combo_rows]
            ).prefetch_related("components__item")
        }
        for r in combo_rows:
            it = recipes.get(r["item"])
            r["components"] = [
                {"name": c.item.name, "portions": c.portions}
                for c in (it.components.all() if it else [])
            ]
        combos = sorted(
            combo_rows, key=lambda r: r["amount"], reverse=True
        )
        all_items = sorted(
            tally.values(), key=lambda r: r["amount"], reverse=True
        )
        top_amount = all_items[:15]
        top_qty = sorted(
            tally.values(), key=lambda r: r["sold_qty"], reverse=True
        )[:15]
        by_category = sorted(
            (
                {
                    "category": r["category"] or "Uncategorized",
                    "sold_qty": r["sold_qty"],
                    "amount": r["amount"],
                }
                for r in lines.values(
                    category=F("item__category__name")
                ).annotate(
                    sold_qty=Sum("qty"),
                    amount=Sum(
                        F("qty") * F("unit_price"),
                        output_field=DecimalField(),
                    ),
                )
            ),
            key=lambda r: r["amount"],
            reverse=True,
        )
        items_block = {
            "all": all_items,
            "top_amount": top_amount,
            "top_qty": top_qty,
            "by_category": by_category,
            "combos": combos,
        }

        # ---- Employee performance --------------------------------------------
        emp_rows = activity.values(
            "served_by",
            "served_by__first_name",
            "served_by__last_name",
        ).annotate(receipts=Count("id"), total=Sum("total"))
        qty_by_user = {
            r["sale__served_by"]: r["qty"]
            for r in lines.values("sale__served_by").annotate(
                qty=Sum("qty")
            )
        }
        paid_by_user = {
            r["sale__served_by"]: r["total"]
            for r in pay_qs.values("sale__served_by").annotate(
                total=Sum("amount")
            )
        }
        employees = sorted(
            (
                {
                    "id": r["served_by"],
                    "name": (
                        f"{r['served_by__first_name'] or ''} "
                        f"{r['served_by__last_name'] or ''}"
                    ).strip()
                    or "Unassigned",
                    "receipts": r["receipts"],
                    "items_qty": qty_by_user.get(r["served_by"])
                    or Decimal("0"),
                    "total": r["total"] or Decimal("0"),
                    "collected": paid_by_user.get(r["served_by"])
                    or Decimal("0"),
                    "avg_basket": (
                        (r["total"] or Decimal("0")) / r["receipts"]
                        if r["receipts"]
                        else Decimal("0")
                    ),
                }
                for r in emp_rows
            ),
            key=lambda e: e["total"],
            reverse=True,
        )

        # ---- Day & time performance ------------------------------------------
        weekdays = [
            {"weekday": i, "receipts": 0, "total": Decimal("0")}
            for i in range(7)
        ]
        hours = [
            {"hour": i, "receipts": 0, "total": Decimal("0")}
            for i in range(24)
        ]
        matrix = [[Decimal("0") for _ in range(24)] for _ in range(7)]
        for ts, total in activity.values_list("created_at", "total"):
            lt = timezone.localtime(ts)
            w, h = lt.weekday(), lt.hour
            weekdays[w]["receipts"] += 1
            weekdays[w]["total"] += total
            hours[h]["receipts"] += 1
            hours[h]["total"] += total
            matrix[w][h] += total
        time_block = {
            "weekdays": weekdays,
            "hours": hours,
            "matrix": matrix,
        }

        return Response(
            {
                "range": {"from": start, "to": end},
                "branches": [
                    {"id": b.id, "name": b.name, "location": b.location}
                    for b in branches
                ],
                "sales": sales_block,
                "revenue": revenue_block,
                "items": items_block,
                "employees": employees,
                "time": time_block,
            }
        )
