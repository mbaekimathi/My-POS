import csv
import io
from decimal import Decimal

from django.db import transaction
from django.db.models import Count, F, Q, Sum, Value
from django.db.models.functions import Coalesce
from django.http import HttpResponse
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import generics, serializers, status
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

from accounts.models import User
from inventory.serializers import user_from_code

from .engine import (
    generate_payslips,
    rates_for,
    resync_advance_recoveries,
)
from .models import (
    AdvanceRecovery,
    DeductionCategory,
    DeductionEntry,
    DeductionKind,
    EmployeePayItem,
    EmployeeProfile,
    PayrollPayment,
    PayrollRun,
    Payslip,
    PayItem,
    SalaryAdvance,
    StatutoryRate,
)
from .permissions import PayrollAccess
from .serializers import (
    DeductionCategorySerializer,
    DeductionEntrySerializer,
    DeductionKindSerializer,
    EmployeePayItemSerializer,
    EmployeeProfileSerializer,
    PayrollEmployeeCreateSerializer,
    PayrollEmployeeSerializer,
    PayrollPaymentSerializer,
    PayrollRunSerializer,
    PayslipListSerializer,
    PayslipSerializer,
    PayslipSummarySerializer,
    PayItemSerializer,
    SalaryAdvanceSerializer,
    TaxConfigSerializer,
)


def _run_queryset():
    return PayrollRun.objects.annotate(
        payslip_count=Count("payslips", distinct=True),
        total_gross=Sum("payslips__gross"),
        total_net=Sum("payslips__net"),
    ).select_related("created_by", "approved_by", "paid_by")


def _run_with_slips(pk):
    return get_object_or_404(
        _run_queryset().prefetch_related("payslips__employee"), pk=pk
    )


def _employee_payload(user):
    profile = getattr(user, "payroll_profile", None)
    return {
        "employee": {
            "id": user.id,
            "full_name": user.full_name,
            "login_code": user.login_code,
            "role": user.role,
            "status": user.status,
        },
        "profile": (
            EmployeeProfileSerializer(profile).data if profile else None
        ),
        "items": EmployeePayItemSerializer(
            user.pay_items.select_related("pay_item"), many=True
        ).data,
        "payslips": PayslipSummarySerializer(
            user.payslips.select_related("run")
            .annotate(
                paid=Coalesce(
                    Sum("payments__amount"), Value(Decimal("0.00"))
                )
            )
            .order_by("-run__period_year", "-run__period_month"),
            many=True,
        ).data,
        "payments": PayrollPaymentSerializer(
            user.payroll_payments.select_related(
                "payslip__run", "paid_by"
            ),
            many=True,
        ).data,
        "advances": SalaryAdvanceSerializer(
            user.salary_advances.select_related("issued_by"), many=True
        ).data,
        "deductions": DeductionEntrySerializer(
            user.deduction_entries.select_related(
                "payslip__run", "applied_by", "recorded_by", "payment"
            ),
            many=True,
        ).data,
    }


class PayrollPortalVerifyCodeView(APIView):
    """POST {code} — unlock the payroll portal. Only codes belonging to
    an approved admin, company accountant or IT support user open it;
    any other approved user's code is rejected."""

    permission_classes = [IsAuthenticated]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "verify_code"
    ALLOWED_ROLES = {"ADMIN", "COMPANY_ACCOUNTANT", "IT_SUPPORT"}

    def post(self, request):
        user = user_from_code(request.data.get("code"))
        if not (
            user.is_staff
            or user.is_superuser
            or user.role in self.ALLOWED_ROLES
        ):
            raise serializers.ValidationError(
                {
                    "code": "That code can't open payroll — enter the "
                    "6-digit code of an admin, company accountant or "
                    "IT support user."
                }
            )
        return Response({"name": user.full_name})


class PayrollEmployeeListCreateView(APIView):
    """The payroll directory. GET lists registered payslip employees —
    users with a payroll profile (?all=1 widens it to every
    payroll-eligible account, for the Employee Setup picker). POST
    registers a payslip-only employee: a login-disabled user record
    (is_active=False — nothing can authenticate as it) plus their
    EmployeeProfile, so they get payslips but no account access."""

    permission_classes = [PayrollAccess]

    def get(self, request):
        if request.query_params.get("all"):
            qs = User.objects.filter(
                Q(is_active=True) | Q(payroll_profile__isnull=False)
            )
        else:
            qs = User.objects.filter(payroll_profile__isnull=False)
        qs = qs.select_related("payroll_profile").order_by(
            "first_name", "last_name"
        )
        return Response(
            PayrollEmployeeSerializer(
                qs, many=True, context={"request": request}
            ).data
        )

    def post(self, request):
        serializer = PayrollEmployeeCreateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        user = serializer.save()
        return Response(
            PayrollEmployeeSerializer(user, context={"request": request}).data,
            status=status.HTTP_201_CREATED,
        )


class EmployeePayrollDetailView(APIView):
    """GET/PATCH one employee's payroll profile + pay items."""

    permission_classes = [PayrollAccess]

    def get(self, request, user_id):
        user = get_object_or_404(
            User.objects.prefetch_related("pay_items__pay_item"),
            pk=user_id,
        )
        return Response(_employee_payload(user))

    def patch(self, request, user_id):
        user = get_object_or_404(User, pk=user_id)
        profile, _ = EmployeeProfile.objects.get_or_create(user=user)
        serializer = EmployeeProfileSerializer(
            profile, data=request.data, partial=True
        )
        serializer.is_valid(raise_exception=True)
        serializer.save()
        return Response(_employee_payload(user))


class EmployeePayItemListCreateView(generics.ListCreateAPIView):
    """List / assign pay items for one employee."""

    serializer_class = EmployeePayItemSerializer
    permission_classes = [PayrollAccess]

    def get_queryset(self):
        return EmployeePayItem.objects.filter(
            user_id=self.kwargs["user_id"]
        ).select_related("pay_item")

    def perform_create(self, serializer):
        user = get_object_or_404(User, pk=self.kwargs["user_id"])
        serializer.save(user=user)


class EmployeePayItemDetailView(generics.RetrieveUpdateDestroyAPIView):
    serializer_class = EmployeePayItemSerializer
    permission_classes = [PayrollAccess]
    queryset = EmployeePayItem.objects.select_related("pay_item")


class PayItemListCreateView(generics.ListCreateAPIView):
    serializer_class = PayItemSerializer
    permission_classes = [PayrollAccess]
    queryset = PayItem.objects.all()


class PayItemDetailView(generics.RetrieveUpdateDestroyAPIView):
    serializer_class = PayItemSerializer
    permission_classes = [PayrollAccess]
    queryset = PayItem.objects.all()


class TaxConfigView(APIView):
    """GET the statutory config in force today; PUT saves a new
    effective_from revision of the whole config."""

    permission_classes = [PayrollAccess]

    def get(self, request):
        return Response(
            {
                "effective_from": str(timezone.localdate()),
                **rates_for(timezone.localdate()),
            }
        )

    def put(self, request):
        serializer = TaxConfigSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        serializer.save()
        return Response(serializer.data)


class PayrollRunListCreateView(generics.ListCreateAPIView):
    serializer_class = PayrollRunSerializer
    permission_classes = [PayrollAccess]

    def get_queryset(self):
        return _run_queryset()

    def perform_create(self, serializer):
        run = serializer.save(created_by=self.request.user)
        generate_payslips(run)


class PayrollRunDetailView(generics.RetrieveDestroyAPIView):
    serializer_class = PayrollRunSerializer
    permission_classes = [PayrollAccess]

    def get_object(self):
        return _run_with_slips(self.kwargs["pk"])

    def retrieve(self, request, *args, **kwargs):
        run = self.get_object()
        data = PayrollRunSerializer(run).data
        data["payslips"] = PayslipSerializer(
            run.payslips.all(), many=True
        ).data
        return Response(data)

    def destroy(self, request, *args, **kwargs):
        run = self.get_object()
        if run.status != PayrollRun.Status.DRAFT:
            return Response(
                {"detail": "Only draft payroll runs can be deleted."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        response = super().destroy(request, *args, **kwargs)
        # The run's payslips and their advance-recovery rows cascaded —
        # roll each advance's recovered total back.
        resync_advance_recoveries()
        return response


class PayrollRunTransitionView(APIView):
    """POST the workflow step: recalculate (draft), approve, pay."""

    permission_classes = [PayrollAccess]
    STEPS = {"approve", "pay", "recalculate"}

    @transaction.atomic
    def post(self, request, pk, action):
        if action not in self.STEPS:
            return Response(status=status.HTTP_404_NOT_FOUND)
        run = _run_with_slips(pk)

        if action == "recalculate":
            if run.status != PayrollRun.Status.DRAFT:
                return Response(
                    {"detail": "Only a draft run can be recalculated."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            generate_payslips(run)
            return self._detail(run)

        if action == "approve":
            if run.status != PayrollRun.Status.DRAFT:
                return Response(
                    {"detail": "Only a draft run can be approved."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            if not run.payslips.exists():
                return Response(
                    {"detail": "The run has no payslips to approve."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            run.status = PayrollRun.Status.APPROVED
            run.approved_by = request.user
            run.approved_at = timezone.now()
            run.save(update_fields=["status", "approved_by", "approved_at"])
            return self._detail(run)

        # pay
        if run.status != PayrollRun.Status.APPROVED:
            return Response(
                {"detail": "Only an approved run can be marked paid."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        run.status = PayrollRun.Status.PAID
        run.paid_by = request.user
        run.paid_at = timezone.now()
        run.save(update_fields=["status", "paid_by", "paid_at"])
        return self._detail(run)

    def _detail(self, run):
        # Re-fetch — recalculate may have added payslips after `run` was
        # prefetched, so its cached .payslips is stale.
        fresh = _run_with_slips(run.pk)
        data = PayrollRunSerializer(fresh).data
        data["payslips"] = PayslipSerializer(
            fresh.payslips.all(), many=True
        ).data
        return Response(data)


class PayslipPdfView(APIView):
    """The employee may always fetch their own payslip; anyone else needs
    HR-section payroll access."""

    permission_classes = [IsAuthenticated]

    def get(self, request, pk):
        from .pdf import build_payslip_pdf

        slip = get_object_or_404(
            Payslip.objects.select_related("run", "employee"), pk=pk
        )
        if slip.employee_id != request.user.id:
            if not PayrollAccess().has_permission(request, self):
                return Response(status=status.HTTP_403_FORBIDDEN)
        buf = build_payslip_pdf(slip)
        res = HttpResponse(buf.getvalue(), content_type="application/pdf")
        res["Content-Disposition"] = (
            f'inline; filename="{slip.payslip_number}.pdf"'
        )
        return res


class _EmployeeMoneyView:
    """Shared access rule for payment receipts / advance vouchers —
    the employee may fetch their own; others need payroll access."""

    permission_classes = [IsAuthenticated]

    def _allowed(self, request, employee_id):
        return employee_id == request.user.id or PayrollAccess().has_permission(
            request, self
        )


class EmployeeAdvanceListCreateView(generics.ListCreateAPIView):
    """List / issue salary advances for one employee."""

    serializer_class = SalaryAdvanceSerializer
    permission_classes = [PayrollAccess]

    def get_queryset(self):
        return SalaryAdvance.objects.filter(
            employee_id=self.kwargs["user_id"]
        ).select_related("issued_by")

    def perform_create(self, serializer):
        user = get_object_or_404(User, pk=self.kwargs["user_id"])
        adv = serializer.save(employee=user, issued_by=self.request.user)
        adv.advance_number = f"ADV-{adv.pk:05d}"
        adv.save(update_fields=["advance_number"])


class EmployeePaymentListCreateView(generics.ListCreateAPIView):
    """List / record salary payments for one employee. A payment against
    a payslip can't push its paid total above the slip's net pay."""

    serializer_class = PayrollPaymentSerializer
    permission_classes = [PayrollAccess]

    def get_queryset(self):
        return PayrollPayment.objects.filter(
            employee_id=self.kwargs["user_id"]
        ).select_related("payslip__run", "paid_by")

    def perform_create(self, serializer):
        user = get_object_or_404(User, pk=self.kwargs["user_id"])
        slip = serializer.validated_data.get("payslip")
        if slip is not None:
            if slip.employee_id != user.id:
                raise serializers.ValidationError(
                    {"payslip": "That payslip belongs to another employee."}
                )
            already = slip.payments.aggregate(s=Sum("amount"))["s"] or 0
            manual = (
                slip.advance_recoveries.filter(
                    payment__isnull=False
                ).aggregate(s=Sum("amount"))["s"]
                or 0
            )
            manual += (
                DeductionEntry.objects.filter(
                    payment__payslip=slip
                ).aggregate(s=Sum("amount"))["s"]
                or 0
            )
            balance = slip.net - already - manual
            if serializer.validated_data["amount"] > balance:
                raise serializers.ValidationError(
                    {"amount": f"Exceeds the outstanding balance ({balance})."}
                )
        payment = serializer.save(employee=user, paid_by=self.request.user)
        payment.receipt_number = f"PAY-{payment.pk:05d}"
        payment.save(update_fields=["receipt_number"])

        # Pay-time advance recovery — claw back the oldest outstanding
        # advance's installment against this payment.
        if self.request.data.get("recover_advance"):
            taken = (
                slip.advance_recoveries.values_list("advance_id", flat=True)
                if slip is not None
                else []
            )
            adv = (
                user.salary_advances.filter(recovered__lt=F("amount"))
                .exclude(pk__in=taken)
                .order_by("issued_on", "id")
                .first()
            )
            if adv is not None:
                outstanding = adv.amount - adv.recovered
                take = (
                    outstanding
                    if adv.monthly_recovery <= 0
                    else min(outstanding, adv.monthly_recovery)
                )
                AdvanceRecovery.objects.create(
                    advance=adv,
                    payslip=slip,
                    payment=payment,
                    amount=take,
                )
                resync_advance_recoveries()

        # Pay-time deduction recovery — ticked log entries are clawed
        # back inside this payment and stamped to the payslip (when one
        # was paid); the payment link keeps a draft-run recalculate from
        # ever deducting them a second time.
        ids = self.request.data.get("recover_deductions") or []
        if isinstance(ids, list) and ids:
            now = timezone.now()
            for entry in user.deduction_entries.filter(
                pk__in=ids, payslip__isnull=True, payment__isnull=True
            ):
                entry.payslip = slip
                entry.payment = payment
                if entry.applied_at is None:
                    entry.applied_at = now
                    entry.applied_by = self.request.user
                entry.save(
                    update_fields=[
                        "payslip", "payment", "applied_at", "applied_by",
                    ]
                )


class DeductionCategoryListCreateView(generics.ListCreateAPIView):
    """The selectable deduction categories — seeded defaults plus any
    managers add from the log form."""

    serializer_class = DeductionCategorySerializer
    permission_classes = [PayrollAccess]
    queryset = DeductionCategory.objects.all()


class DeductionKindListCreateView(generics.ListCreateAPIView):
    """The selectable deduction types (breakage, loss, deficit, …)."""

    serializer_class = DeductionKindSerializer
    permission_classes = [PayrollAccess]
    queryset = DeductionKind.objects.all()


class EmployeeDeductionListCreateView(generics.ListCreateAPIView):
    """The deduction log for one employee — one-off breakages, losses and
    deficits with the incident's date, value and the amount to recover."""

    serializer_class = DeductionEntrySerializer
    permission_classes = [PayrollAccess]

    def get_queryset(self):
        return DeductionEntry.objects.filter(
            employee_id=self.kwargs["user_id"]
        ).select_related(
            "payslip__run", "applied_by", "recorded_by", "payment"
        )

    def perform_create(self, serializer):
        user = get_object_or_404(User, pk=self.kwargs["user_id"])
        serializer.save(employee=user, recorded_by=self.request.user)


class EmployeeDeductionApplyView(APIView):
    """POST {ids:[...]} — mark pending log entries applied. Applied
    entries are deducted on the employee's next payslip."""

    permission_classes = [PayrollAccess]

    def post(self, request, user_id):
        ids = request.data.get("ids") or []
        updated = DeductionEntry.objects.filter(
            employee_id=user_id, pk__in=ids, applied_at__isnull=True
        ).update(applied_at=timezone.now(), applied_by=request.user)
        return Response({"applied": updated})


class EmployeeDeductionDetailView(generics.RetrieveUpdateDestroyAPIView):
    """Edit/delete a pending log entry; unapply an applied one while it
    hasn't landed on a payslip yet."""

    serializer_class = DeductionEntrySerializer
    permission_classes = [PayrollAccess]
    queryset = DeductionEntry.objects.select_related(
        "payslip__run", "applied_by", "recorded_by", "payment"
    )

    def update(self, request, *args, **kwargs):
        entry = self.get_object()
        if entry.applied_at is None:
            return super().update(request, *args, **kwargs)
        if (
            request.data.get("applied") is False
            and entry.payslip_id is None
            and entry.payment_id is None
        ):
            entry.applied_at = None
            entry.applied_by = None
            entry.save(update_fields=["applied_at", "applied_by"])
            return Response(self.get_serializer(entry).data)
        return Response(
            {"detail": "Applied deductions are locked."},
            status=status.HTTP_400_BAD_REQUEST,
        )

    def destroy(self, request, *args, **kwargs):
        entry = self.get_object()
        if entry.applied_at is not None:
            return Response(
                {"detail": "Unapply the deduction before deleting it."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        return super().destroy(request, *args, **kwargs)


class PayslipListView(generics.ListAPIView):
    """All payslips — defaults to slips on PAID runs; ?status= widens it
    (ALL | DRAFT | APPROVED | PAID)."""

    serializer_class = PayslipListSerializer
    permission_classes = [PayrollAccess]

    def get_queryset(self):
        qs = Payslip.objects.select_related("employee", "run").order_by(
            "-run__period_year", "-run__period_month", "payslip_number"
        )
        wanted = self.request.query_params.get("status", "PAID").upper()
        if wanted != "ALL":
            qs = qs.filter(run__status=wanted)
        return qs


class PaymentListView(generics.ListAPIView):
    """Every salary payment, newest first — the payslip report folds
    the ad-hoc ones (no payslip) into its per-employee totals."""

    serializer_class = PayrollPaymentSerializer
    permission_classes = [PayrollAccess]

    def get_queryset(self):
        return PayrollPayment.objects.select_related(
            "employee", "payslip__run", "paid_by"
        ).prefetch_related(
            "advance_recoveries__advance", "deduction_recoveries"
        )


class PaymentReceiptPdfView(_EmployeeMoneyView, APIView):
    def get(self, request, pk):
        from .pdf import build_payment_receipt_pdf

        payment = get_object_or_404(
            PayrollPayment.objects.select_related(
                "employee", "payslip__run", "paid_by"
            ),
            pk=pk,
        )
        if not self._allowed(request, payment.employee_id):
            return Response(status=status.HTTP_403_FORBIDDEN)
        buf = build_payment_receipt_pdf(payment)
        res = HttpResponse(buf.getvalue(), content_type="application/pdf")
        res["Content-Disposition"] = (
            f'inline; filename="{payment.receipt_number}.pdf"'
        )
        return res


class AdvanceVoucherPdfView(_EmployeeMoneyView, APIView):
    def get(self, request, pk):
        from .pdf import build_advance_voucher_pdf

        advance = get_object_or_404(
            SalaryAdvance.objects.select_related("employee", "issued_by"),
            pk=pk,
        )
        if not self._allowed(request, advance.employee_id):
            return Response(status=status.HTTP_403_FORBIDDEN)
        buf = build_advance_voucher_pdf(advance)
        res = HttpResponse(buf.getvalue(), content_type="application/pdf")
        res["Content-Disposition"] = (
            f'inline; filename="{advance.advance_number}.pdf"'
        )
        return res


# ---------------------------------------------------------------------------
# Payment & compliance exports (CSV — opens directly in Excel)
# ---------------------------------------------------------------------------

def _csv_response(filename, headers, rows):
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(headers)
    writer.writerows(rows)
    res = HttpResponse(buf.getvalue(), content_type="text/csv")
    res["Content-Disposition"] = f'attachment; filename="{filename}"'
    return res


def _slip_emp(slip):
    return (slip.breakdown or {}).get("employee", {})


def _earning_by_category(slip, category):
    return sum(
        Decimal(e.get("amount", "0"))
        for e in (slip.breakdown or {}).get("earnings", [])
        if e.get("category") == category
    )


class PayrollRunExportView(APIView):
    """GET the run as an EFT bulk file, M-Pesa B2C file, or KRA
    P10 / P9 return rows."""

    permission_classes = [PayrollAccess]

    def get(self, request, pk, kind):
        run = _run_with_slips(pk)
        slips = list(run.payslips.all())
        label = run.period_label
        if kind == "eft":
            return self._eft(run, slips, label)
        if kind == "mpesa":
            return self._mpesa(run, slips, label)
        if kind == "p10":
            return self._p10(run, slips, label)
        if kind == "p9":
            return self._p9(run, slips, label)
        return Response(status=status.HTTP_404_NOT_FOUND)

    def _eft(self, run, slips, label):
        rows = [
            [
                emp.get("account_name") or slip.employee.full_name,
                emp.get("bank_name", ""),
                emp.get("bank_branch", ""),
                emp.get("bank_code", ""),
                emp.get("bank_account", ""),
                f"{slip.net:.2f}",
                slip.payslip_number,
                f"Salary {label}",
            ]
            for slip in slips
            for emp in [_slip_emp(slip)]
            if emp.get("bank_account")
            and emp.get("payment_method", "") in ("", "BANK")
        ]
        return _csv_response(
            f"payroll-{label}-eft.csv",
            [
                "Account Name", "Bank", "Branch", "Bank Code",
                "Account Number", "Amount", "Reference", "Narration",
            ],
            rows,
        )

    def _mpesa(self, run, slips, label):
        rows = [
            [
                emp.get("mpesa_phone") or slip.employee.phone,
                slip.employee.full_name,
                f"{slip.net:.2f}",
                f"Salary {label}",
            ]
            for slip in slips
            for emp in [_slip_emp(slip)]
            if (emp.get("mpesa_phone") or slip.employee.phone)
            and (
                emp.get("payment_method") == "MPESA"
                or (
                    not emp.get("payment_method")
                    and not emp.get("bank_account")
                )
            )
        ]
        return _csv_response(
            f"payroll-{label}-mpesa.csv",
            ["Phone Number", "Recipient", "Amount", "Remarks"],
            rows,
        )

    def _p10(self, run, slips, label):
        rows = []
        for slip in slips:
            emp = _slip_emp(slip)
            relief = Decimal(
                (slip.breakdown or {}).get("personal_relief", "0")
            )
            basic = _earning_by_category(slip, "BASIC")
            overtime = _earning_by_category(slip, "OVERTIME")
            other_allow = _earning_by_category(slip, "ALLOWANCE") + (
                _earning_by_category(slip, "OTHER")
            )
            rows.append(
                [
                    emp.get("kra_pin", ""),
                    slip.employee.full_name,
                    "Resident",
                    "Primary Employee",
                    f"{basic:.2f}",
                    "0",
                    "0",
                    "0",
                    f"{overtime:.2f}",
                    "0",
                    "0",
                    f"{other_allow:.2f}",
                    f"{slip.gross:.2f}",
                    "0",
                    "0",
                    "0",
                    "0",
                    "Benefit not given",
                    "0",
                    "0",
                    "0",
                    "0",
                    f"{slip.gross:.2f}",
                    f"{slip.taxable:.2f}",
                    f"{slip.paye + relief:.2f}",
                    f"{relief:.2f}",
                    "0",
                    "0",
                    f"{slip.nssf:.2f}",
                    "0",
                    "0",
                    f"{slip.paye:.2f}",
                ]
            )
        return _csv_response(
            f"payroll-{label}-p10.csv",
            [
                "PIN of Employee", "Name of Employee", "Residential Status",
                "Type of Employee", "Basic Salary", "Housing Allowance",
                "Transport Allowance", "Leave Pay", "Overtime",
                "Directors Fee", "Lump Sum Payment", "Other Allowance",
                "Total Cash Pay", "Value of Car Benefit",
                "Other Non Cash Benefits", "Total Non Cash Pay",
                "Global Income", "Type of Housing",
                "Rent of House/Market Value", "Computed Rent of House",
                "Rent Recovered from Employee", "Net Value of Housing",
                "Total Gross Pay", "Taxable Pay",
                "Tax Payable on Taxable Pay", "Monthly Personal Relief",
                "Amount of Benefit", "Insurance Relief",
                "Defined Contribution Pension Scheme",
                "Owner Occupied Interest", "Deposit in Home Ownership",
                "PAYE Tax Payable",
            ],
            rows,
        )

    def _p9(self, run, slips, label):
        rows = [
            [
                emp.get("kra_pin", ""),
                slip.employee.full_name,
                label,
                f"{_earning_by_category(slip, 'BASIC'):.2f}",
                f"{slip.gross - _earning_by_category(slip, 'BASIC'):.2f}",
                f"{slip.gross:.2f}",
                f"{slip.nssf:.2f}",
                f"{slip.taxable:.2f}",
                f"{slip.paye + Decimal((slip.breakdown or {}).get('personal_relief', '0')):.2f}",
                f"{(slip.breakdown or {}).get('personal_relief', '0')}",
                f"{slip.paye:.2f}",
            ]
            for slip in slips
            for emp in [_slip_emp(slip)]
        ]
        return _csv_response(
            f"payroll-{label}-p9.csv",
            [
                "Employee's PIN", "Name of Employee", "Month",
                "Basic Salary", "Benefits Non-Cash", "Total Gross Pay",
                "Defined Contribution Retirement Scheme",
                "Chargeable Pay", "Tax Charged", "Personal Relief",
                "PAYE Tax",
            ],
            rows,
        )
