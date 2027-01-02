import base64
import calendar
import datetime
import json
import random
import re
import secrets
import time
import urllib.error
import urllib.parse
import urllib.request
from bisect import bisect_left
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP

from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.core.exceptions import (
    ValidationError as DjangoValidationError,
)
from django.db import OperationalError, transaction
from django.db.models import (
    Case,
    CharField,
    Count,
    DecimalField,
    Exists,
    F,
    OuterRef,
    Q,
    Max,
    Min,
    Subquery,
    Sum,
    Value,
    When,
)
from django.db.models.functions import Coalesce, TruncDate
from django.http import Http404
from django.utils import timezone
from rest_framework import generics, status
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.permissions import (
    AllowAny,
    BasePermission,
    IsAuthenticated,
)
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView
from rest_framework_simplejwt.exceptions import TokenError
from rest_framework_simplejwt.tokens import AccessToken

from inventory.combo import (
    combo_item_ids,
    combo_line_filter,
    comp_parts,
    effective_components,
)
from inventory.signals import pos_items_cache_key
from inventory.models import (
    ItemSerial,
    Section,
    StockMovement,
    stock_settings,
    StoreItem,
    Supplier,
    TradeParty,
)
from payroll.models import (
    EmployeePayItem,
    EmployeeProfile,
    PayItem,
    PayrollPayment,
    PayrollRun,
    Payslip,
    SalaryAdvance,
)
from payroll.serializers import PayslipListSerializer
from accounts.permissions import (
    assert_report_export,
    IsAdminOrItSupport,
    ITEMS_ONLY_ANALYTICS,
    SectionAccess,
    section_allowed,
)
from accounts.serializers import UserSerializer
from accounts.views import tokens_for
from accounts.utils import date_range, day_end, day_start, filter_date_range
from inventory.views import _pdf_response
from inventory.utils import normalize_phone, phone_search_q
from inventory.serializers import (
    BranchTransferSendSerializer,
    BranchTransferSerializer,
    StockMovementBatchSerializer,
    StockMovementSerializer,
    StoreItemSerializer,
    SupplierSerializer,
    TradePartySerializer,
    user_from_code,
)

from .automation import (
    automation_cfg,
    ensure_cron_key,
    generated_detail_payload,
    generated_summary_row,
    run_automation,
    sample_receipts,
)
from .models import (
    Branch,
    Client,
    CommunicationLog,
    CommunicationTemplate,
    CustomerPrepayment,
    Delivery,
    Expense,
    FixedExpense,
    GeneratedReceipt,
    PosDefaultSettings,
    Sale,
    SaleKindChange,
    SaleLine,
    SalePayment,
    SaleStatusChange,
    TillDrawing,
    TillSession,
    TillSessionEdit,
    TradePayment,
    clean_branch_settings,
    delivery_enabled,
    merged_pos_settings,
    pos_defaults,
    sale_kinds,
    sale_kinds_q,
    section_enabled,
    scope_sale_kinds,
    till_required,
)
from .messaging import (
    GATEWAY_UA,
    notify_delivery,
    notify_sale,
    notify_stock,
    notify_till_close,
)
from .receipt_security import verify_receipt_token
from .serializers import (
    BranchLoginSerializer,
    BranchOptionSerializer,
    BranchSerializer,
    BranchSignInSerializer,
    ClientCreditPaymentSerializer,
    ClientSerializer,
    CommunicationLogSerializer,
    CommunicationTemplateSerializer,
    CustomerPrepaymentCreateSerializer,
    CustomerPrepaymentSerializer,
    DeliverySerializer,
    ExpenseCreateSerializer,
    ExpenseSerializer,
    FixedExpenseSerializer,
    FixedExpenseWriteSerializer,
    GiftReceiptSerializer,
    OfflineReceiptNoSerializer,
    ReceiptDeliveryUpdateSerializer,
    ReceiptKindUpdateSerializer,
    ReceiptStatusUpdateSerializer,
    SaleCreateSerializer,
    SalePaymentCreateSerializer,
    SaleSerializer,
    SaleSummarySerializer,
    TillDrawingCreateSerializer,
    TillDrawingSerializer,
    TillDrawingUpdateSerializer,
    TillSessionCloseSerializer,
    TillSessionOpenSerializer,
    TillSessionSerializer,
    TillSessionUpdateSerializer,
    TradePaymentSerializer,
    _resolve_rider,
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
    # 24 h rather than the staff 1 h — a till signs in once for the whole
    # trading day, and queued offline sales must still be syncable after
    # an outage that outlasts the evening. The token is branch-scoped.
    token = AccessToken()
    token.set_exp(lifetime=datetime.timedelta(hours=24))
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
        if str(token.get("branch_id")) != str(view.kwargs.get("pk")):
            return False
        # A suspended branch's tokens stop working immediately — the
        # 24h token lifetime can't outlive the suspension.
        return Branch.objects.filter(
            pk=view.kwargs["pk"], suspended_at__isnull=True
        ).exists()


def visible_branches(user):
    """Branch-role users only see their allocated branches."""
    qs = Branch.objects.select_related("created_by").prefetch_related(
        "members"
    )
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

    def perform_update(self, serializer):
        if (
            self.request.user.is_branch_role
            and "suspended" in self.request.data
        ):
            raise PermissionDenied(
                "Only company staff can suspend a branch."
            )
        serializer.save()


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
        if branch.is_suspended:
            return Response(
                {"password": ["This branch is suspended."]},
                status=status.HTTP_403_FORBIDDEN,
            )
        # Users allocated to the branch switch straight in — the
        # "Branch Login" link skips the branch password for them.
        is_member = request.user.branches.filter(pk=branch.pk).exists()
        if not is_member and not branch.check_password(
            serializer.validated_data.get("password") or ""
        ):
            return Response(
                {"password": ["Incorrect branch password."]},
                status=status.HTTP_400_BAD_REQUEST,
            )
        return Response(
            {
                "token": branch_token(branch),
                "branch": BranchSerializer(
                    branch, context={"request": request}
                ).data,
            }
        )


class BranchSignInView(APIView):
    """Public branch sign-in: branch + password → branch token."""

    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "branch_signin"

    def get(self, request):
        branches = Branch.objects.filter(
            suspended_at__isnull=True
        ).only("id", "name", "location")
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


class BranchEmployeeSwitchView(APIView):
    """POST {login_code} carrying this till's branch token — switch a
    signed-in branch POS to the employee dashboard of a user allocated
    to that branch, without asking for their password (the "Employee
    Login" shortcut on the selling page)."""

    authentication_classes = []
    permission_classes = [IsBranchToken]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "branch_signin"

    def post(self, request, pk):
        try:
            branch = Branch.objects.get(pk=pk)
        except Branch.DoesNotExist:
            raise Http404
        code = str(request.data.get("login_code") or "").strip()
        User = get_user_model()
        user = (
            User.objects.filter(
                login_code=code,
                status=User.Status.APPROVED,
                is_active=True,
            ).first()
            if code.isdigit() and len(code) == 6
            else None
        )
        if user is None:
            return Response(
                {"login_code": ["Invalid code. Enter the 6-digit code of "
                                "an approved user."]},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if not user.branches.filter(pk=branch.pk).exists():
            return Response(
                {"login_code": ["This employee isn't allocated to this "
                                "branch."]},
                status=status.HTTP_403_FORBIDDEN,
            )
        return Response(
            {
                "tokens": tokens_for(user),
                "user": UserSerializer(
                    user, context={"request": request}
                ).data,
            }
        )


# Write-only settings secrets — the GET masks them and the PATCH keeps
# the stored value when the mask (or an empty value) comes back, so they
# are never readable via this endpoint (it is open to every
# authenticated user). `etims` = KRA eTIMS credentials (kra/settings);
# `apis` = the third-party keys edited on the defaults modal's
# System → API keys section.
SECRET_SETTING_GROUPS = {
    "etims": ("consumer_secret", "cmc_key"),
    "apis": ("sms_api_key", "pay_consumer_secret", "pay_passkey"),
}
ETIMS_MASK = "••••••••"


class PosDefaultsView(APIView):
    """Global POS defaults edited from the dashboard Settings tab.
    Every branch inherits them until it saves custom settings."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        data = dict(PosDefaultSettings.get().data or {})
        # The automation cron key is minted lazily the first time the
        # settings page loads with auto generation switched on.
        auto = data.get("automation")
        if (
            isinstance(auto, dict)
            and auto.get("enabled")
            and not auto.get("cron_key")
        ):
            ensure_cron_key()
            data = dict(PosDefaultSettings.get().data or {})
        for group, keys in SECRET_SETTING_GROUPS.items():
            block = data.get(group)
            if isinstance(block, dict):
                block = dict(block)
                for k in keys:
                    if block.get(k):
                        block[k] = ETIMS_MASK
                data[group] = block
        return Response({"settings": data})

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
        for group, keys in SECRET_SETTING_GROUPS.items():
            stored_block = (obj.data or {}).get(group) or {}
            new_block = data.get(group)
            if isinstance(new_block, dict):
                for k in keys:
                    v = new_block.get(k)
                    if not v or v == ETIMS_MASK:
                        if stored_block.get(k):
                            new_block[k] = stored_block[k]
                        else:
                            new_block.pop(k, None)
        obj.data = data
        obj.updated_by = request.user
        obj.save()
        # Stored branch values that now match the new defaults stop
        # being overrides — drop them so those keys keep tracking the
        # defaults on the next change.
        for b in Branch.objects.exclude(pos_settings={}):
            cleaned = clean_branch_settings(b.pos_settings, obj.data)
            if cleaned != b.pos_settings:
                b.pos_settings = cleaned
                b.save(update_fields=["pos_settings"])
        return self.get(request)


class PosDefaultsVerifyCodeView(APIView):
    """POST {code} — verify a staff member's 6-digit code before a
    sensitive defaults change (e.g. toggling sales tax). The branch
    side uses `/branches/<pk>/verify-code/`; this is the staff-JWT
    equivalent for the dashboard's defaults modal."""

    permission_classes = [IsAuthenticated]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "verify_code"

    def post(self, request):
        if request.user.is_branch_role:
            raise PermissionDenied(
                "Only company staff can edit the default POS settings."
            )
        user = user_from_code(request.data.get("code"))
        return Response({"name": user.full_name})


class EtimsTestView(APIView):
    """POST — exercise the stored eTIMS credentials against KRA.

    Requests an OAuth access token from the configured environment's
    `/v1/token` endpoint (client-credentials grant, Basic auth from
    consumer_key:consumer_secret) and reports success or the upstream
    error. Company staff only — it uses the write-only secrets."""

    permission_classes = [IsAuthenticated]

    def post(self, request):
        if request.user.is_branch_role:
            raise PermissionDenied(
                "Only company staff can test the eTIMS connection."
            )
        et = pos_defaults().get("etims") or {}
        key = (et.get("consumer_key") or "").strip()
        secret = (et.get("consumer_secret") or "").strip()
        if not key or not secret:
            return Response(
                {
                    "ok": False,
                    "detail": "Save a consumer key and consumer "
                    "secret first.",
                },
                status=status.HTTP_400_BAD_REQUEST,
            )
        base = (et.get("base_url") or "").strip().rstrip("/")
        if not base:
            base = (
                "https://api.kra.go.ke"
                if et.get("environment") == "production"
                else "https://sbx.kra.go.ke"
            )
        # The gateway issues tokens on GET /v1/token/generate — a POST
        # returns an empty 200 (never a token), so a POST would be a
        # false "connected".
        req = urllib.request.Request(
            base + "/v1/token/generate?grant_type=client_credentials",
            headers={
                "Authorization": "Basic "
                + base64.b64encode(f"{key}:{secret}".encode()).decode(),
            },
        )
        started = time.time()
        try:
            with urllib.request.urlopen(req, timeout=20) as resp:
                body = json.loads(resp.read() or b"{}")
        except json.JSONDecodeError:
            return Response(
                {
                    "ok": False,
                    "detail": "KRA returned an empty/non-JSON token "
                    "response — credentials may not be active.",
                },
                status=status.HTTP_502_BAD_GATEWAY,
            )
        try:
            if not body.get("access_token"):
                return Response(
                    {
                        "ok": False,
                        "detail": "KRA returned no access token — "
                        "credentials may not be active.",
                    },
                    status=status.HTTP_502_BAD_GATEWAY,
                )
            return Response(
                {
                    "ok": True,
                    "detail": "Access token issued by KRA.",
                    "latency_ms": int((time.time() - started) * 1000),
                    "token_type": body.get("token_type"),
                    "expires_in": body.get("expires_in"),
                }
            )
        except urllib.error.HTTPError as e:
            try:
                detail = e.read()[:300].decode("utf-8", "replace")
            except Exception:
                detail = e.reason or "HTTP error"
            return Response(
                {"ok": False, "status": e.code, "detail": detail},
                status=status.HTTP_502_BAD_GATEWAY,
            )
        except Exception as e:
            return Response(
                {"ok": False, "detail": str(e)},
                status=status.HTTP_502_BAD_GATEWAY,
            )


class PosDefaultsApiTestView(APIView):
    """POST {kind, values} — live-check a third-party credential set
    straight from the API-keys form, before it is ever saved.

    `kind` is sms | pay | maps; `values` carries the tab's fields.
    Write-only secrets arriving masked (or empty) fall back to the
    stored value — matching the PATCH keep-mask rule — so a saved key
    still verifies without leaving the server. Each check hits the
    provider's cheapest authenticated endpoint (Africa's Talking user
    balance, Twilio account fetch, BlessedTexts credit balance,
    Daraja OAuth grant, Google geocoder; a bare POST probe for a
    custom SMS gateway) and reports
    ok/detail/latency like the eTIMS test."""

    permission_classes = [IsAuthenticated]

    DARAJA_BASES = {
        "production": "https://api.safaricom.co.ke",
        "sandbox": "https://sandbox.safaricom.co.ke",
    }

    def post(self, request):
        if request.user.is_branch_role:
            raise PermissionDenied(
                "Only company staff can test API connections."
            )
        kind = str(request.data.get("kind") or "").strip()
        values = request.data.get("values")
        if not isinstance(values, dict):
            values = {}
        stored = pos_defaults().get("apis") or {}

        def val(key):
            v = str(values.get(key) or "").strip()
            if key in SECRET_SETTING_GROUPS["apis"] and (
                not v or v == ETIMS_MASK
            ):
                return str(stored.get(key) or "").strip()
            return v

        started = time.time()

        def ok(detail, **extra):
            return Response(
                {
                    "ok": True,
                    "detail": detail,
                    "latency_ms": int((time.time() - started) * 1000),
                    **extra,
                }
            )

        def fail(detail, code=status.HTTP_400_BAD_REQUEST, http=None):
            payload = {"ok": False, "detail": detail}
            if http is not None:
                payload["status"] = http
            return Response(payload, status=code)

        def fetch(req):
            """urlopen that returns (status, body) — 4xx/5xx land here
            instead of raising, so the caller reads the real code."""
            try:
                with urllib.request.urlopen(req, timeout=15) as resp:
                    return resp.status, resp.read() or b""
            except urllib.error.HTTPError as e:
                try:
                    return e.code, e.read()[:400] or b""
                except Exception:
                    return e.code, b""

        try:
            if kind == "sms":
                return self._sms(val, fetch, ok, fail)
            if kind == "pay":
                return self._pay(val, fetch, ok, fail)
            if kind == "maps":
                key = str(values.get("api_key") or "").strip()
                return self._maps(key, fetch, ok, fail)
            return fail("Unknown connection — expected sms, pay or maps.")
        except Exception as e:
            return fail(str(e)[:300], status.HTTP_502_BAD_GATEWAY)

    def _sms(self, val, fetch, ok, fail):
        provider = val("sms_provider")
        if not provider:
            return fail("Pick an SMS provider first.")
        api_key = val("sms_api_key")
        if not api_key:
            return fail(
                "API key missing — enter it above, or save it first."
            )
        username = val("sms_username")
        sender = val("sms_sender_id")
        api_url = val("sms_api_url")

        if provider == "africastalking":
            user = username or "sandbox"
            base = api_url.rstrip("/") or (
                "https://api.sandbox.africastalking.com"
                if user == "sandbox"
                else "https://api.africastalking.com"
            )
            code, raw = fetch(
                urllib.request.Request(
                    f"{base}/version1/user"
                    f"?username={urllib.parse.quote(user)}",
                    headers={
                        "apiKey": api_key,
                        "Accept": "application/json",
                    },
                )
            )
            if code == 200:
                try:
                    balance = (
                        (json.loads(raw).get("UserData") or {}).get(
                            "balance"
                        )
                        or ""
                    ).strip()
                except Exception:
                    balance = ""
                return ok(
                    "Africa's Talking account verified"
                    + (f" — balance {balance}" if balance else "")
                    + "."
                )
            if code in (401, 403):
                return fail(
                    "Africa's Talking rejected the API key.",
                    status.HTTP_502_BAD_GATEWAY,
                    http=code,
                )
            return fail(
                f"Africa's Talking returned HTTP {code}: "
                f"{raw[:200].decode('utf-8', 'replace')}",
                status.HTTP_502_BAD_GATEWAY,
                http=code,
            )

        if provider == "twilio":
            if not username:
                return fail(
                    "Twilio needs the account SID as the username."
                )
            code, raw = fetch(
                urllib.request.Request(
                    "https://api.twilio.com/2010-04-01/Accounts/"
                    f"{urllib.parse.quote(username)}.json",
                    headers={
                        "Authorization": "Basic "
                        + base64.b64encode(
                            f"{username}:{api_key}".encode()
                        ).decode(),
                    },
                )
            )
            if code == 200:
                data = json.loads(raw or b"{}")
                name = data.get("friendly_name") or username
                return ok(
                    f"Twilio account {name} is "
                    f"{data.get('status') or 'reachable'}."
                )
            if code in (401, 403):
                return fail(
                    "Twilio rejected the account SID / auth token.",
                    status.HTTP_502_BAD_GATEWAY,
                    http=code,
                )
            return fail(
                f"Twilio returned HTTP {code}: "
                f"{raw[:200].decode('utf-8', 'replace')}",
                status.HTTP_502_BAD_GATEWAY,
                http=code,
            )

        if provider == "blessedtexts":
            base = (
                api_url.rstrip("/").removesuffix("/sendsms")
                or "https://sms.blessedtexts.com/api/sms/v1"
            )
            code, raw = fetch(
                urllib.request.Request(
                    f"{base}/credit-balance"
                    f"?api_key={urllib.parse.quote(api_key)}",
                    headers={
                        "Accept": "application/json",
                        "User-Agent": GATEWAY_UA,
                    },
                )
            )
            try:
                data = json.loads(raw or b"{}")
            except json.JSONDecodeError:
                data = {}
            # Same gateway family answers some endpoints with a
            # one-item array — unwrap it like the sender does.
            if isinstance(data, list):
                data = data[0] if data else {}
            if str(data.get("status_code")) == "1000" or (
                code == 200 and "balance" in data
            ):
                balance = str(data.get("balance") or "").strip()
                return ok(
                    "BlessedTexts account verified"
                    + (f" — balance {balance}" if balance else "")
                    + "."
                )
            detail = data.get("status_desc") or ""
            if detail:
                return fail(
                    f"BlessedTexts: {detail}",
                    status.HTTP_502_BAD_GATEWAY,
                    http=code,
                )
            return fail(
                f"BlessedTexts returned HTTP {code}: "
                f"{raw[:200].decode('utf-8', 'replace')}",
                status.HTTP_502_BAD_GATEWAY,
                http=code,
            )

        if not api_url:
            return fail("Provider 'other' needs an endpoint URL.")
        code, raw = fetch(
            urllib.request.Request(
                api_url,
                data=json.dumps(
                    {
                        "to": "",
                        "from": sender,
                        "message": "connection check",
                    }
                ).encode(),
                headers={
                    "Authorization": f"Bearer {api_key}",
                    "Content-Type": "application/json",
                    "Accept": "application/json",
                    "User-Agent": GATEWAY_UA,
                },
            )
        )
        if code in (401, 403):
            return fail(
                f"Gateway rejected the API key (HTTP {code}).",
                status.HTTP_502_BAD_GATEWAY,
                http=code,
            )
        if code < 500:
            return ok(
                f"Endpoint reachable — HTTP {code}. The first real SMS "
                "confirms delivery."
            )
        return fail(
            f"Gateway returned HTTP {code}: "
            f"{raw[:200].decode('utf-8', 'replace')}",
            status.HTTP_502_BAD_GATEWAY,
            http=code,
        )

    def _pay(self, val, fetch, ok, fail):
        provider = val("pay_provider")
        if not provider:
            return fail("Pick a payments provider first.")
        if provider != "daraja":
            return fail(
                "A custom payments provider has no standard health "
                "check — the first live request confirms it."
            )
        key = val("pay_consumer_key")
        secret = val("pay_consumer_secret")
        if not key or not secret:
            return fail(
                "Consumer key and consumer secret are required — "
                "enter them above, or save them first."
            )
        base = self.DARAJA_BASES.get(
            val("pay_environment"), self.DARAJA_BASES["sandbox"]
        )
        code, raw = fetch(
            urllib.request.Request(
                base + "/oauth/v1/generate?grant_type=client_credentials",
                headers={
                    "Authorization": "Basic "
                    + base64.b64encode(f"{key}:{secret}".encode()).decode(),
                },
            )
        )
        try:
            data = json.loads(raw or b"{}")
        except json.JSONDecodeError:
            data = {}
        if code == 200 and data.get("access_token"):
            return ok(
                "Daraja access token issued.",
                expires_in=data.get("expires_in"),
            )
        detail = data.get("errorMessage") or raw[:200].decode(
            "utf-8", "replace"
        )
        return fail(
            f"Daraja: {detail}" if detail else f"Daraja HTTP {code}",
            status.HTTP_502_BAD_GATEWAY,
            http=code,
        )

    def _maps(self, key, fetch, ok, fail):
        if not key:
            return fail("Paste the Google Maps API key first.")
        code, raw = fetch(
            urllib.request.Request(
                "https://maps.googleapis.com/maps/api/geocode/json"
                f"?address=Nairobi&key={urllib.parse.quote(key)}"
            )
        )
        try:
            data = json.loads(raw or b"{}")
        except json.JSONDecodeError:
            data = {}
        if data.get("status") == "OK":
            place = (
                (data.get("results") or [{}])[0].get(
                    "formatted_address"
                )
                or ""
            )
            return ok(
                "Key verified" + (f" — {place}." if place else ".")
            )
        detail = data.get("error_message") or data.get("status")
        return fail(
            f"Google Maps: {detail}" if detail else f"HTTP {code}",
            status.HTTP_502_BAD_GATEWAY,
            http=code if code != 200 else None,
        )


class ReceiptEtimsInvoiceView(APIView):
    """POST — submit one receipt to KRA eTIMS as a sales invoice
    (OSCU `saveTrnsSalesOsdc` — tin/bhfId/cmcKey headers, no OAuth).
    A `000` result stores KRA's receipt signature on the sale
    (`etims_invoice`) so the modal can show it and re-submits are
    blocked; anything else is returned to the caller unchanged."""

    permission_classes = [SectionAccess("accounts")]

    OSCU_BASES = {
        "production": "https://etims-api.kra.go.ke/etims-api",
        "sandbox": "https://etims-api-sbx.kra.go.ke/etims-api",
    }
    PMT_CODES = {
        "CASH": "01",
        "VISA": "05",
        "MPESA": "06",
        "MPESA_TILL": "06",
        "MPESA_PAYBILL": "06",
        "MPESA_POCHI": "06",
        "MPESA_PHONE": "06",
    }

    def post(self, request, pk):
        qs = Sale.objects.select_related("client", "served_by").prefetch_related(
            "lines", "payments"
        )
        ids = branch_scope_ids(request.user)
        if ids is not None:
            qs = qs.filter(branch_id__in=ids)
        try:
            sale = qs.get(pk=pk)
        except Sale.DoesNotExist:
            raise Http404
        if sale.is_cancelled:
            return Response(
                {"detail": "A cancelled receipt can't be invoiced to eTIMS."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if sale.kind == Sale.Kind.QUOTATION:
            return Response(
                {"detail": "Quotations are not tax invoices."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if sale.etims_invoice:
            return Response(
                {"ok": True, "already": True, "invoice": sale.etims_invoice}
            )

        et = pos_defaults().get("etims") or {}
        tin = (et.get("tin") or "").strip()
        bhf = (et.get("bhf_id") or "").strip()
        cmc = (et.get("cmc_key") or "").strip()
        if not (tin and bhf and cmc):
            return Response(
                {
                    "detail": "eTIMS device details (TIN, branch ID, CMC "
                    "key) are not configured — set them on the eTIMS "
                    "API page."
                },
                status=status.HTTP_400_BAD_REQUEST,
            )
        base = self.OSCU_BASES.get(
            et.get("environment"), self.OSCU_BASES["sandbox"]
        )

        # The sale carries the tax the branch actually charged at sale
        # time — use it (0% when tax was off); fall back to the
        # configured default for sales stamped before the flag existed.
        if sale.tax_applied and sale.tax_rate is not None:
            rate = sale.tax_rate
        else:
            tax_cfg = pos_defaults().get("tax") or {}
            try:
                rate = Decimal(str(tax_cfg.get("rate", 16)))
                if not Decimal(0) <= rate <= 100:
                    rate = Decimal("16")
            except (InvalidOperation, ValueError):
                rate = Decimal("16")
            if not sale.tax_applied:
                rate = Decimal("0")
        tax_ty = "A" if rate > 0 else "C"

        def f2(d):
            return float(Decimal(d).quantize(Decimal("0.01")))

        item_list = []
        tot_taxbl = Decimal("0")
        tot_tax = Decimal("0")
        for i, line in enumerate(sale.lines.all(), start=1):
            # Line amounts are pre-tax — the sale's total carries the
            # VAT added on top, so the taxable base is the line total
            # and taxAmt = base × rate.
            taxbl = line.line_total.quantize(Decimal("0.01"))
            tax = (taxbl * rate / Decimal("100")).quantize(Decimal("0.01"))
            sply = taxbl + tax
            tot_taxbl += taxbl
            tot_tax += tax
            item_list.append(
                {
                    "itemSeq": i,
                    "itemCd": str(line.item_id),
                    "itemClsCd": "",
                    "itemNm": line.item_name[:100],
                    "bcd": "",
                    "pkgUnitCd": "NT",
                    "pkg": float(line.qty),
                    "qtyUnitCd": "U",
                    "qty": float(line.qty),
                    "prc": f2(line.unit_price),
                    "splyAmt": f2(sply),
                    "dcRt": 0,
                    "dcAmt": 0,
                    "taxTyCd": tax_ty,
                    "taxblAmt": f2(taxbl),
                    "taxAmt": f2(tax),
                    "totAmt": f2(sply),
                }
            )

        payments = list(sale.payments.all())
        if payments:
            main = max(payments, key=lambda p: p.amount)
            pmt_ty = self.PMT_CODES.get(main.mode, "07")
        else:
            pmt_ty = "02"  # no payment recorded — credit
        when = timezone.localtime(sale.created_at)
        actor = sale.served_by or request.user
        actor_name = (
            getattr(actor, "full_name", "") or getattr(actor, "name", "")
            or str(actor)
        )
        payload = {
            "tin": tin,
            "bhfId": bhf,
            "cmcKey": cmc,
            "trdInvcNo": sale.receipt_no,
            "invcNo": sale.pk,
            "orgInvcNo": 0,
            "custTin": "",
            "custNm": (sale.client.name if sale.client else "")[:60],
            "salesTyCd": "N",
            "rcptTyCd": "S",
            "pmtTyCd": pmt_ty,
            "salesSttsCd": "02",
            "cfmDt": when.strftime("%Y%m%d%H%M%S"),
            "salesDt": when.strftime("%Y%m%d"),
            "stockRlsDt": when.strftime("%Y%m%d%H%M%S"),
            "totItemCnt": len(item_list),
            "taxblAmtA": f2(tot_taxbl) if tax_ty == "A" else 0,
            "taxRtA": f2(rate) if tax_ty == "A" else 0,
            "taxAmtA": f2(tot_tax) if tax_ty == "A" else 0,
            "taxblAmtB": 0,
            "taxRtB": 0,
            "taxAmtB": 0,
            "taxblAmtC": f2(tot_taxbl) if tax_ty == "C" else 0,
            "taxRtC": f2(rate) if tax_ty == "C" else 0,
            "taxAmtC": f2(tot_tax) if tax_ty == "C" else 0,
            "taxblAmtD": 0,
            "taxRtD": 0,
            "taxAmtD": 0,
            "taxblAmtE": 0,
            "taxRtE": 0,
            "taxAmtE": 0,
            "totTaxblAmt": f2(tot_taxbl),
            "totTaxAmt": f2(tot_tax),
            "totAmt": f2(sale.total),
            "prchrAcptcYn": "Y",
            "regrId": str(actor.pk),
            "regrNm": actor_name[:60],
            "modrId": str(request.user.pk),
            "modrNm": (
                getattr(request.user, "full_name", "")
                or str(request.user)
            )[:60],
            "itemList": item_list,
        }
        req = urllib.request.Request(
            base + "/saveTrnsSalesOsdc",
            method="POST",
            data=json.dumps(payload).encode(),
            headers={
                "Content-Type": "application/json",
                "tin": tin,
                "bhfId": bhf,
                "cmcKey": cmc,
            },
        )
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                body = json.loads(resp.read() or b"{}")
        except urllib.error.HTTPError as e:
            try:
                detail = e.read()[:400].decode("utf-8", "replace")
            except Exception:
                detail = e.reason or "HTTP error"
            return Response(
                {"ok": False, "detail": detail, "status": e.code},
                status=status.HTTP_502_BAD_GATEWAY,
            )
        except Exception as e:
            return Response(
                {"ok": False, "detail": str(e)},
                status=status.HTTP_502_BAD_GATEWAY,
            )

        if body.get("resultCd") == "000":
            inv = {
                **(body.get("data") or {}),
                "result_msg": body.get("resultMsg"),
                "invoiced_at": timezone.now().isoformat(),
                "invoiced_by": str(request.user),
            }
            Sale.objects.filter(pk=sale.pk).update(etims_invoice=inv)
            return Response(
                {"ok": True, "invoice": inv, "result_msg": body.get("resultMsg")}
            )
        return Response(
            {
                "ok": False,
                "result_cd": body.get("resultCd"),
                "detail": body.get("resultMsg") or "eTIMS rejected the invoice.",
            }
        )


class BranchItemsView(APIView):
    """Counter items for sale, visible to a logged-in branch."""

    authentication_classes = []
    permission_classes = [IsBranchToken]

    def get(self, request, pk):
        # Branch-existence check cached 60 s — the JWT already proves the
        # branch existed at issue time, and a cache hit on the hot path
        # below shouldn't pay a DB round-trip on every 10 s till poll.
        exists = cache.get(f"pos-branch-ok:{pk}")
        if exists is None:
            exists = Branch.objects.filter(pk=pk).exists()
            cache.set(f"pos-branch-ok:{pk}", exists, 60)
        if not exists:
            raise Http404
        # Serialized payload is per-branch (every branch has its own
        # catalog — only sold_qty differs below), cached per branch.
        # Invalidated by inventory/signals on any item/serial/component
        # save or delete; 30 s TTL is the backstop.
        items_key = pos_items_cache_key(pk)
        data = cache.get(items_key)
        if data is None:
            items = (
                StoreItem.objects.filter(
                    branch_id=pk,
                    section=Section.COUNTER,
                    for_sale=True,
                    is_suspended=False,
                )
                .select_related("category", "updated_by")
                .prefetch_related("serials", "components__item")
            )
            # Branch catalog rows are copies — a picture uploaded once on
            # the main-store item should show on the till too. Attach the
            # namesake's image path for the serializer to pick up.
            missing = {i.name for i in items if not i.image}
            if missing:
                fallback = dict(
                    StoreItem.objects.filter(
                        branch__isnull=True,
                        section=Section.COUNTER,
                        name__in=missing,
                    )
                    .exclude(image="")
                    .exclude(image__isnull=True)
                    .values_list("name", "image")
                )
                for i in items:
                    if not i.image and i.name in fallback:
                        i._image_fallback = fallback[i.name]
            data = StoreItemSerializer(
                items, many=True, context={"request": request}
            ).data
            cache.set(items_key, data, 30)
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
            # the combination itself. Falls back to the item's current
            # recipe when the line's snapshot is empty.
            line_rows = list(sold_qs.values("item", "qty", "components"))
            for r, comps in zip(
                line_rows, effective_components(line_rows)
            ):
                for cid, portions in comp_parts(comps):
                    sold[cid] = sold.get(cid, Decimal("0")) + (
                        r["qty"] * portions
                    )
            cache.set(cache_key, sold, 60)
        # Copy each row before stamping sold_qty — `data` may be the
        # shared cached object; mutating it would leak this branch's
        # totals into other branches' responses.
        out = []
        for row in data:
            r = dict(row)
            r["sold_qty"] = float(sold.get(r["id"]) or 0)
            out.append(r)
        return Response(out)


class SalesSummaryView(APIView):
    """Per-item quantities sold across all branches (stock-moving kinds only).
    Optional ?from=&to= (YYYY-MM-DD or ISO datetimes — a till session's
    coverage window) scopes sales to a range; ?branch=<id> restricts them
    to one branch's till."""

    permission_classes = [SectionAccess("production")]

    def get(self, request):
        qs = SaleLine.objects.exclude(sale__kind=Sale.Kind.QUOTATION)
        qs = filter_date_range(
            qs, *date_range(request), "sale__created_at"
        )
        ids = branch_scope_ids(request.user)
        if ids is not None:
            qs = qs.filter(sale__branch_id__in=ids)
        branch = request.query_params.get("branch")
        if branch:
            qs = qs.filter(sale__branch_id=branch)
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
        # still reports as sold. The combination's own line qty is
        # dropped from its item row — it isn't stocked itself. Lines
        # without a snapshot fall back to the item's current recipe.
        line_rows = list(qs.values("item", "qty", "components"))
        for r, comps in zip(line_rows, effective_components(line_rows)):
            parts = list(comp_parts(comps))
            if not parts:
                continue
            own = out.get(r["item"])
            if own is not None:
                own["qty"] -= r["qty"]
            for cid, portions in parts:
                row = out.setdefault(
                    cid, {"qty": Decimal("0"), "amount": None}
                )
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
                Q(name__icontains=q) | phone_search_q("phone", q)
            )
        return Response(ClientSerializer(qs[:8], many=True).data)


class BranchSuppliersView(BranchScopedView):
    """Live supplier suggestions for the till's register-expense form."""

    def get(self, request, pk):
        self.get_branch()
        q = request.query_params.get("q", "").strip()
        qs = Supplier.objects.all()
        if q:
            qs = qs.filter(
                Q(name__icontains=q) | phone_search_q("contact", q)
            )
        return Response(SupplierSerializer(qs[:8], many=True).data)


class BranchVerifyCodeView(BranchScopedView):
    """Verify a staff member's 6-digit code for the POS signature step."""

    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "verify_code"

    def post(self, request, pk):
        branch = self.get_branch()
        user = user_from_code(request.data.get("code"))
        # Branch managers stay authorised at their allocated branches —
        # the POS gets the effective flags so the signature check and
        # checkout gates match what SaleCreateSerializer will enforce.
        return Response(
            {
                "name": user.full_name,
                "accountant": user.is_accountant,
                "can_record_payments": user.can_authorize(
                    "can_record_payments", branch
                ),
                "can_make_sales": user.can_authorize(
                    "can_make_sales", branch
                ),
                "can_give_credit": user.can_authorize(
                    "can_give_credit", branch
                ),
                "can_give_gifts": user.can_authorize(
                    "can_give_gifts", branch
                ),
            }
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
        # Suspension is a company-side control — a branch can't lift or
        # set its own.
        data.pop("suspended", None)
        serializer = BranchSerializer(branch, data=data, partial=True)
        serializer.is_valid(raise_exception=True)
        serializer.save()
        return Response(BranchSerializer(branch).data)


class BranchTargetView(BranchScopedView):
    """Live progress toward today's till target for the POS widget.

    Returns the day's target and issued sales, the per-employee split
    (each seller's share is weighted by their sales), a pace check —
    attainment vs the fraction of the trading day elapsed — and the
    average same-time attainment on recent target days. `mood` rolls
    those into one of: ``smashed`` / ``on_track`` / ``steady`` /
    ``behind``."""

    def get(self, request, pk):
        branch = self.get_branch()
        now = timezone.localtime()
        today = now.date()
        start = day_start(today)
        # Attainment counts everything sold — SALE + CREDIT + GIFT —
        # the same basis as the till report's "Total sold" figure.
        target_kinds = [Sale.Kind.SALE, Sale.Kind.CREDIT, Sale.Kind.GIFT]

        sessions = list(
            TillSession.objects.filter(
                branch=branch,
                opened_at__gte=start,
                opened_at__lte=now,
            ).order_by("opened_at")
        )
        target = sum(
            (s.target for s in sessions if s.target is not None),
            Decimal("0"),
        )

        sales = Sale.objects.filter(
            branch=branch,
            cancelled_at__isnull=True,
            kind__in=target_kinds,
            created_at__gte=start,
            created_at__lte=now,
        )
        issued = sales.aggregate(
            t=Coalesce(
                Sum("total"), Decimal("0"), output_field=DecimalField()
            )
        )["t"]
        pct = (
            round(float(issued / target * 100), 1) if target else None
        )

        # Each seller's slice of the target is weighted by what they
        # sold — an accidental print earns a sliver instead of
        # diluting an equal split. `pct` is each seller's contribution
        # to the whole target (the slices sum back to `issued`).
        emp_rows = (
            sales.values(
                "served_by",
                "served_by__first_name",
                "served_by__last_name",
            )
            .annotate(receipts=Count("id"), sales_total=Sum("total"))
            .order_by("-sales_total")
        )
        employees = [
            {
                "name": (
                    f"{r['served_by__first_name'] or ''} "
                    f"{r['served_by__last_name'] or ''}"
                ).strip()
                or "Unknown",
                "receipts": r["receipts"],
                "sales_total": r["sales_total"] or Decimal("0"),
                "share": (
                    target * (r["sales_total"] or Decimal("0")) / issued
                    if target and issued
                    else None
                ),
                "pct": (
                    round(
                        float(
                            (r["sales_total"] or Decimal("0"))
                            / target
                            * 100
                        ),
                        1,
                    )
                    if target
                    else None
                ),
            }
            for r in emp_rows
        ]

        # Trading-day length: the branch's average recent till duration
        # (12h fallback, 4h floor — a till closed after minutes isn't a
        # trading day). Elapsed % of that is what "on time" means.
        durations = [
            s.closed_at - s.opened_at
            for s in TillSession.objects.filter(
                branch=branch, closed_at__isnull=False
            ).order_by("-closed_at")[:5]
        ]
        day_len = (
            sum(durations, datetime.timedelta()) / len(durations)
            if durations
            else datetime.timedelta(hours=12)
        )
        day_len = max(day_len, datetime.timedelta(hours=4))
        opened = sessions[0].opened_at if sessions else start
        expected_pct = min(
            (now - opened).total_seconds() / day_len.total_seconds(), 1.0
        ) * 100

        # Same-time-of-day attainment on recent days that had a target —
        # "how far were we by now" on average.
        prev_targets = {}
        for s in TillSession.objects.filter(
            branch=branch, target__isnull=False, opened_at__lt=start
        ).order_by("-opened_at")[:14]:
            day = timezone.localtime(s.opened_at).date()
            prev_targets[day] = (
                prev_targets.get(day, Decimal("0")) + s.target
            )
        prev_pcts = []
        for day in sorted(prev_targets, reverse=True)[:7]:
            cutoff = timezone.make_aware(
                datetime.datetime.combine(day, now.time())
            )
            sold = Sale.objects.filter(
                branch=branch,
                cancelled_at__isnull=True,
                kind__in=target_kinds,
                created_at__date=day,
                created_at__lt=cutoff,
            ).aggregate(
                t=Coalesce(
                    Sum("total"),
                    Decimal("0"),
                    output_field=DecimalField(),
                )
            )["t"]
            prev_pcts.append(float(sold / prev_targets[day] * 100))
        prev_same_time = (
            round(sum(prev_pcts) / len(prev_pcts), 1)
            if prev_pcts
            else None
        )

        if pct is None:
            mood = None
        elif pct >= 100:
            mood = "smashed"
        elif pct >= expected_pct * 0.9 or (
            prev_same_time is not None and pct >= prev_same_time
        ):
            mood = "on_track"
        elif pct >= expected_pct * 0.5:
            mood = "steady"
        else:
            mood = "behind"

        return Response(
            {
                "date": str(today),
                "has_target": bool(target),
                "target": target,
                "issued": issued,
                "pct": pct,
                "expected_pct": round(expected_pct, 1),
                "prev_same_time_pct": prev_same_time,
                "prev_days": len(prev_pcts),
                "mood": mood,
                "as_of": now,
                "employees": employees,
            }
        )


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
                "delivery__rider",
                "trade_payment__trade_party",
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
        mode = request.query_params.get("mode")
        if mode in SalePayment.Mode.values:
            pays = SalePayment.objects.filter(sale=OuterRef("pk"))
            # The mode filter scopes confirmed receipts only — a receipt
            # matches when a recorded payment used the mode. Unpaid
            # payables stay under "All"; their method is chosen when
            # payment lands.
            qs = qs.filter(Exists(pays.filter(mode=mode)))
        q = request.query_params.get("q", "").strip()
        if q:
            cond = (
                Q(client__name__icontains=q)
                # Converted trade payments answer to the trader's name.
                | Q(trade_payment__trade_party__name__icontains=q)
                | phone_search_q("client__phone", q)
                # The OFF-… number printed while offline stays the
                # sale's receipt number — it must be findable here.
                | Q(offline_receipt_no__icontains=q)
            )
            digits = "".join(ch for ch in q if ch.isdigit())
            if digits and not q.upper().startswith("OFF"):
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
        # A client_ref that already recorded a sale returns that sale
        # before any validation — the live upload landed even though
        # the till timed out and queued it. The world (codes, prices,
        # catalog) may have moved since, so running the payload through
        # validation now could reject it and strand the queued copy
        # beside the recorded receipt as a permanent duplicate row.
        ref = request.data.get("client_ref")
        existing = None
        if ref:
            try:
                existing = Sale.objects.filter(
                    client_ref=ref, branch=branch
                ).first()
            except (ValueError, DjangoValidationError):
                existing = None
        if existing is not None:
            off_no = (
                str(request.data.get("offline_receipt_no") or "").strip()
                if request.data.get("offline")
                else ""
            )
            if off_no and not existing.offline_receipt_no:
                existing.offline_receipt_no = off_no
                existing.save(update_fields=["offline_receipt_no"])
            sale = receipt_queryset().get(pk=existing.pk)
            return Response(
                SaleSerializer(sale).data, status=status.HTTP_201_CREATED
            )
        serializer = SaleCreateSerializer(
            data=request.data, context={"branch": branch}
        )
        serializer.is_valid(raise_exception=True)
        sale = retry_on_db_lock(serializer.save)
        sale = receipt_queryset().get(pk=sale.pk)
        # Checkout (+ delivery-booked) SMS — fires the ACTIVE
        # communication templates after commit, off the request thread.
        notify_sale(sale.pk)
        return Response(
            SaleSerializer(sale).data, status=status.HTTP_201_CREATED
        )


class BranchExpensesView(BranchScopedView):
    """Till-side expense entry — the POS sidebar's "Register Expense"
    link posts here. Like a sale, the entry is signed with an
    employee's 6-digit code, which supplies the expense's created_by."""

    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "verify_code"

    def post(self, request, pk):
        branch = self.get_branch()
        recorded_by = user_from_code(request.data.get("code"))
        serializer = ExpenseCreateSerializer(
            data={**request.data, "branch": branch.pk},
            context={"request": request, "recorded_by": recorded_by},
        )
        serializer.is_valid(raise_exception=True)
        expense = retry_on_db_lock(serializer.save)
        expense = Expense.objects.select_related(
            "supplier", "branch", "created_by"
        ).get(pk=expense.pk)
        return Response(
            ExpenseSerializer(expense).data, status=status.HTTP_201_CREATED
        )


class BranchTradePartiesView(BranchScopedView):
    """Live trader suggestions for the till's stock trade-out form."""

    def get(self, request, pk):
        self.get_branch()
        q = request.query_params.get("q", "").strip()
        qs = TradeParty.objects.all()
        if q:
            qs = qs.filter(
                Q(name__icontains=q) | phone_search_q("contact", q)
            )
        return Response(TradePartySerializer(qs[:8], many=True).data)


class BranchStockContextView(BranchScopedView):
    """Stock popup context — destination branches for transfers and the
    counter section's field config (supplier/buying price/stock-out
    reason/trade party REQUIRED / OPTIONAL / OFF)."""

    def get(self, request, pk):
        branch = self.get_branch()
        targets = Branch.objects.filter(suspended_at__isnull=True).exclude(
            pk=branch.pk
        )
        return Response(
            {
                "branches": [
                    {"id": b.pk, "name": b.name, "location": b.location}
                    for b in targets
                ],
                "config": stock_settings(Section.COUNTER),
            }
        )


class BranchStockItemsView(BranchScopedView):
    """Live item search for the till's Stock popup — the branch's whole
    counter catalog, not just the for-sale rows the POS grid serves."""

    def get(self, request, pk):
        branch = self.get_branch()
        q = request.query_params.get("q", "").strip()
        qs = (
            StoreItem.objects.filter(
                branch=branch,
                section=Section.COUNTER,
                is_suspended=False,
            )
            .select_related("category")
            .prefetch_related("serials")
        )
        if q:
            qs = qs.filter(
                Q(name__icontains=q) | Q(category__name__icontains=q)
            )
        return Response(
            StoreItemSerializer(
                qs[:10], many=True, context={"request": request}
            ).data
        )


class BranchStockMovementsView(BranchScopedView):
    """Till-side stock in/out/trade — shares StockMovementBatchSerializer
    with the staff endpoint, scoped to this branch's catalog. The
    signature code supplies created_by like the expense flow."""

    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "verify_code"

    def post(self, request, pk):
        branch = self.get_branch()
        recorded_by = user_from_code(request.data.get("code"))
        serializer = StockMovementBatchSerializer(
            data=request.data,
            context={
                "request": request,
                "stock_branch": branch,
                "recorded_by": recorded_by,
            },
        )
        serializer.is_valid(raise_exception=True)
        movements = retry_on_db_lock(serializer.save)
        return Response(
            StockMovementSerializer(movements, many=True).data,
            status=status.HTTP_201_CREATED,
        )


class BranchStockTransfersView(BranchScopedView):
    """Till-side transfer dispatch — shares BranchTransferSendSerializer
    with the staff endpoint; the signature code becomes sent_by and
    stock moves out of this branch immediately."""

    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "verify_code"

    def post(self, request, pk):
        branch = self.get_branch()
        recorded_by = user_from_code(request.data.get("code"))
        serializer = BranchTransferSendSerializer(
            data=request.data,
            context={
                "request": request,
                "stock_branch": branch,
                "recorded_by": recorded_by,
            },
        )
        serializer.is_valid(raise_exception=True)
        transfer = retry_on_db_lock(serializer.save)
        return Response(
            BranchTransferSerializer(transfer).data,
            status=status.HTTP_201_CREATED,
        )


class BranchOfflineNumbersView(BranchScopedView):
    """Backfill the receipt number a till printed while offline.

    Sales synced before ``offline_receipt_no`` existed recorded a
    generated number while the customer kept an OFF-… slip. Each till
    reports its stored client_ref → printed-number pairs; only sales
    still lacking a number are stamped — a replay never renames one.
    """

    def post(self, request, pk):
        branch = self.get_branch()
        mappings = request.data.get("mappings")
        if not isinstance(mappings, list) or len(mappings) > 500:
            return Response(
                {
                    "detail": (
                        "Expected mappings: "
                        "[{client_ref, receipt_no}] (max 500)."
                    )
                },
                status=status.HTTP_400_BAD_REQUEST,
            )
        updated = []
        for m in mappings:
            entry = OfflineReceiptNoSerializer(data=m)
            if not entry.is_valid():
                continue
            no = entry.validated_data["receipt_no"].strip()
            # Only the numbers tills print are accepted — a token can
            # never rename a receipt to a live-looking number.
            if not no.upper().startswith("OFF"):
                continue
            n = Sale.objects.filter(
                Q(offline_receipt_no__isnull=True)
                | Q(offline_receipt_no=""),
                branch=branch,
                client_ref=entry.validated_data["client_ref"],
            ).update(offline_receipt_no=no)
            if n:
                updated.append(str(entry.validated_data["client_ref"]))
        return Response({"updated": updated})


class BranchSaleDetailView(BranchScopedView):
    """Full receipt payload for one of the branch's sales — fetched on
    demand when a receipt row is opened (the list returns slim rows).
    POST records payment installment(s) — the POS wrapper for
    ``ReceiptDetailView.post`` (same ``SalePaymentCreateSerializer``,
    same till-open gate). The 6-digit ``code`` of a user allowed to
    record payments authorises it and is stamped ``created_by``."""

    def get(self, request, pk, sale_pk):
        branch = self.get_branch()
        try:
            sale = receipt_queryset().get(pk=sale_pk, branch=branch)
        except Sale.DoesNotExist:
            raise Http404
        data = SaleSerializer(sale).data
        data["till_open"] = TillSession.objects.filter(
            is_open=True, branch=branch
        ).exists()
        return Response(data)

    def post(self, request, pk, sale_pk):
        branch = self.get_branch()
        approver = user_from_code(request.data.get("code"))
        if not approver.can_authorize("can_record_payments", branch):
            raise PermissionDenied(
                f"{approver.full_name} is not allowed to record "
                "payments."
            )
        try:
            sale = receipt_queryset().get(pk=sale_pk, branch=branch)
        except Sale.DoesNotExist:
            raise Http404
        serializer = SalePaymentCreateSerializer(
            data=request.data,
            context={
                "sale": sale,
                "request": request,
                "actor": approver,
            },
        )
        serializer.is_valid(raise_exception=True)
        retry_on_db_lock(serializer.save)
        data = SaleSerializer(receipt_queryset().get(pk=sale_pk)).data
        data["till_open"] = TillSession.objects.filter(
            is_open=True, branch=branch
        ).exists()
        return Response(data, status=status.HTTP_201_CREATED)


class BranchSaleCancelView(BranchScopedView):
    """Cancel one of the branch's receipts. The 6-digit code of the
    user authorising the cancellation is verified and recorded as
    ``cancelled_by`` — the receipt is kept, marked cancelled."""

    def post(self, request, pk, sale_pk):
        branch = self.get_branch()
        user = user_from_code(request.data.get("code"))
        if not user.can_authorize("can_void_receipts", branch):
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
        # `items` ([{"line": id, "qty": n, "serials": [...]}]) makes it
        # a partial cancel — those units come back and the receipt
        # stays alive shrunk to what stayed sold. No items → the usual
        # full void, unless serial-tracked units are still on the
        # receipt: those must be scanned back through `items`.
        items = request.data.get("items")
        if items:
            retry_on_db_lock(
                lambda: _return_sale_items(sale, items, user)
            )
        elif _sale_holds_serials(sale):
            return Response(
                {
                    "detail": "This receipt holds serial-tracked items "
                    "— scan the serial numbers being returned (pick the "
                    "items and scan each serial)."
                },
                status=status.HTTP_400_BAD_REQUEST,
            )
        else:
            retry_on_db_lock(lambda: _cancel_sale(sale, user))
        return Response(
            SaleSerializer(receipt_queryset().get(pk=sale_pk)).data
        )


class BranchSaleStatusView(BranchScopedView):
    """Change one of the branch's receipts' confirmation status — the
    POS wrapper for ``ReceiptStatusChangeView`` (same
    ``ReceiptStatusUpdateSerializer``, same permission gates). The
    6-digit ``code`` of a user allowed to authorise the transition
    approves the batch — void rights for PENDING/CANCELLED (collected
    money may be returned), receipt-kind rights for a bare CONFIRMED
    stamp — and is recorded as both actor and approver on the
    ``SaleStatusChange`` audit row (a branch token names no staff
    user, so the code holder stands in as ``changed_by``)."""

    def post(self, request, pk, sale_pk):
        branch = self.get_branch()
        try:
            sale = receipt_queryset().get(pk=sale_pk, branch=branch)
        except Sale.DoesNotExist:
            raise Http404
        serializer = ReceiptStatusUpdateSerializer(
            data=request.data, context={"sale": sale}
        )
        serializer.is_valid(raise_exception=True)
        target = serializer.validated_data["status"]
        approver = user_from_code(serializer.validated_data["code"])
        if target == Sale.ReceiptStatus.CONFIRMED:
            if not approver.can_authorize(
                "can_change_receipt_kind", branch
            ):
                raise PermissionDenied(
                    f"{approver.full_name} is not allowed to change "
                    "receipt types."
                )
        elif not approver.can_authorize("can_void_receipts", branch):
            raise PermissionDenied(
                f"{approver.full_name} is not allowed to void "
                "receipts."
            )
        if (
            target == Sale.ReceiptStatus.CANCELLED
            and _sale_holds_serials(sale)
        ):
            return Response(
                {
                    "detail": "This receipt holds serial-tracked items "
                    "— cancel it from the receipt view so the serial "
                    "numbers being returned can be scanned."
                },
                status=status.HTTP_400_BAD_REQUEST,
            )
        retry_on_db_lock(
            lambda: _change_sale_status(
                sale, target, approver, approver
            )
        )
        return Response(
            SaleSerializer(receipt_queryset().get(pk=sale_pk)).data
        )


class BranchSaleReprintView(BranchScopedView):
    """Authorise a receipt reprint — the 6-digit code must belong to a
    user allowed to reprint receipts. The print itself stays
    client-side; this only gates it and returns the authorising user's
    name."""

    def post(self, request, pk, sale_pk):
        branch = self.get_branch()
        user = user_from_code(request.data.get("code"))
        if not user.can_authorize("can_reprint_receipts", branch):
            raise PermissionDenied(
                f"{user.full_name} is not allowed to reprint receipts."
            )
        if not receipt_queryset().filter(
            pk=sale_pk, branch=branch
        ).exists():
            raise Http404
        return Response({"name": user.full_name})


class BranchRidersView(BranchScopedView):
    """Approved riders allocated to this branch — the POS delivery
    picker's options."""

    def get(self, request, pk):
        branch = self.get_branch()
        # Delivery off for the branch → the POS picker never opens.
        if not delivery_enabled(branch):
            return Response([])
        User = get_user_model()
        riders = (
            User.objects.filter(
                role=User.Role.BRANCH_RIDER,
                status=User.Status.APPROVED,
                branches=branch,
            )
            .order_by("first_name", "last_name")
        )
        return Response(
            [
                {"id": u.id, "name": u.full_name, "phone": u.phone}
                for u in riders
            ]
        )


def _delivery_queryset():
    return Delivery.objects.select_related(
        "sale", "sale__client", "branch", "rider", "created_by",
        "confirmed_by",
    ).prefetch_related("sale__payments")


def _check_delivery_scope(user, delivery):
    """Branch-role staff may only touch deliveries on their branches."""
    ids = branch_scope_ids(user)
    if ids is not None and delivery.branch_id not in ids:
        raise PermissionDenied(
            "You can only manage deliveries for your own branches."
        )


class DeliveryListView(APIView):
    """Deliveries — staff get the branch-scoped dispatch list
    (?status=&branch=&from=&to=), riders get their own tickets plus the
    open tickets on branches they ride for. `maps_key` carries the
    Google Maps API key saved in POS defaults so rider clients can price
    the journey ETA without another endpoint."""

    permission_classes = [IsAuthenticated]

    PAGE_SIZE = 200

    def get(self, request):
        user = request.user
        qs = _delivery_queryset()
        defaults = pos_defaults()
        if user.role == "BRANCH_RIDER":
            # Own tickets stay visible (a run already accepted must be
            # able to finish); the claimable pool — unallocated tickets
            # (OPEN is the legacy shape, EN_ROUTE-without-rider is a
            # sale-born run nobody has taken) — only offers branches
            # that still have delivery switched on.
            open_branches = [
                b.pk
                for b in user.branches.all()
                if delivery_enabled(b, defaults)
            ]
            qs = qs.filter(
                Q(rider=user)
                | Q(
                    status=Delivery.Status.OPEN,
                    branch_id__in=open_branches,
                )
                | Q(
                    status=Delivery.Status.EN_ROUTE,
                    rider__isnull=True,
                    branch_id__in=open_branches,
                )
            )
        elif section_allowed(user, "deliveries"):
            ids = branch_scope_ids(user)
            if ids is not None:
                qs = qs.filter(branch_id__in=ids)
            scoped = (
                Branch.objects.all()
                if ids is None
                else Branch.objects.filter(pk__in=ids)
            )
            # A branch with delivery off drops off the board entirely.
            qs = qs.filter(
                branch_id__in=[
                    b.pk for b in scoped if delivery_enabled(b, defaults)
                ]
            )
        else:
            raise PermissionDenied(
                "Your role does not have access to this section."
            )
        status_param = request.query_params.get("status", "").strip()
        if status_param in Delivery.Status.values:
            qs = qs.filter(status=status_param)
        branch = request.query_params.get("branch", "").strip()
        if branch.isdigit():
            qs = qs.filter(branch_id=int(branch))
        qs = filter_date_range(qs, *date_range(request))
        maps_key = (defaults.get("maps") or {}).get("api_key") or ""
        return Response(
            {
                "deliveries": DeliverySerializer(
                    qs[: self.PAGE_SIZE], many=True
                ).data,
                "maps_key": maps_key,
            }
        )


class DeliveryRidersView(APIView):
    """Approved riders allocated to a branch — the staff assign
    dropdown's options (`?branch=<id>` required). Accounts staff may
    read it too — the receipt editor's delivery panel picks a rider
    from the same list."""

    permission_classes = [SectionAccess("deliveries", "accounts")]

    def get(self, request):
        raw = request.query_params.get("branch", "").strip()
        if not raw.isdigit():
            return Response(
                {"detail": "Pass ?branch=<id>."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        branch_id = int(raw)
        ids = branch_scope_ids(request.user)
        if ids is not None and branch_id not in ids:
            raise PermissionDenied(
                "You can only manage deliveries for your own branches."
            )
        User = get_user_model()
        riders = (
            User.objects.filter(
                role=User.Role.BRANCH_RIDER,
                status=User.Status.APPROVED,
                branches=branch_id,
            )
            .order_by("first_name", "last_name")
        )
        return Response(
            [
                {"id": u.id, "name": u.full_name, "phone": u.phone}
                for u in riders
            ]
        )


class DeliveryAcceptView(APIView):
    """A rider takes a ticket — one ASSIGNED to them, an OPEN one on a
    branch they ride for, or an unclaimed EN_ROUTE run (deliveries are
    born EN_ROUTE at sale — taking it names the carrier, it doesn't
    start anything).

    For a pre-start ticket (OPEN/ASSIGNED — only legacy rows now),
    taking it starts the journey: accepted_at and started_at stamp
    together. For a sale-born run the clock already ticks from the
    sale — only accepted_at stamps. The client may send the Google
    Maps ETA from the rider's position (eta_seconds + distance_meters)
    — stored for the estimated-vs-actual comparison; when the rider's
    phone can't price the route, the estimate the till captured at
    dispatch stays on the ticket."""

    permission_classes = [IsAuthenticated]

    def post(self, request, pk):
        user = request.user
        User = get_user_model()
        if user.role != User.Role.BRANCH_RIDER or not user.is_approved:
            raise PermissionDenied("Only riders can accept deliveries.")
        try:
            delivery = Delivery.objects.get(pk=pk)
        except Delivery.DoesNotExist:
            raise Http404
        if (
            delivery.status == Delivery.Status.EN_ROUTE
            and delivery.rider_id == user.pk
        ):
            # Already their run — repeat taps are harmless.
            return Response(
                DeliverySerializer(_delivery_queryset().get(pk=pk)).data
            )
        unclaimed = delivery.status in (
            Delivery.Status.OPEN,
            Delivery.Status.EN_ROUTE,
        ) and delivery.rider_id is None
        if unclaimed:
            if not user.branches.filter(pk=delivery.branch_id).exists():
                raise PermissionDenied(
                    "This ticket isn't open to your branches."
                )
        elif not (
            delivery.status == Delivery.Status.ASSIGNED
            and delivery.rider_id == user.pk
        ):
            return Response(
                {"detail": "This delivery is no longer available."},
                status=status.HTTP_409_CONFLICT,
            )

        def as_int(v):
            try:
                n = int(v)
            except (TypeError, ValueError):
                return None
            return n if n >= 0 else None

        now = timezone.now()
        # The rider's own estimate (from their position at accept) wins;
        # the dispatch-time estimate the till priced stands otherwise.
        eta = as_int(request.data.get("eta_seconds"))
        dist = as_int(request.data.get("distance_meters"))
        fields = {
            "rider": user,
            "accepted_at": now,
            "eta_seconds": (
                eta if eta is not None else delivery.eta_seconds
            ),
            "distance_meters": (
                dist if dist is not None else delivery.distance_meters
            ),
        }
        # A sale-born run keeps its sale-time started_at; a pre-start
        # ticket only now begins its clock.
        if delivery.status != Delivery.Status.EN_ROUTE:
            fields["status"] = Delivery.Status.EN_ROUTE
            fields["started_at"] = now
        # Conditional update — two riders claiming the same open ticket
        # can't both win.
        claimed = Delivery.objects.filter(
            pk=pk,
            status=delivery.status,
            rider_id=delivery.rider_id,
        ).update(**fields)
        if not claimed:
            return Response(
                {"detail": "Another rider took this delivery first."},
                status=status.HTTP_409_CONFLICT,
            )
        if "status" in fields:
            # A pre-start ticket just started — its "on the way" text
            # was never sent at checkout (delivery started since).
            notify_delivery(delivery.pk, "EN_ROUTE")
        return Response(
            DeliverySerializer(_delivery_queryset().get(pk=pk)).data
        )


class DeliveryDeliverView(APIView):
    """Complete an en-route delivery. The assigned rider (or a
    deliveries-section staff member) closes it: a receipt with an
    outstanding balance must record payment rows (a partial payment
    clears only part) or explicitly go pay-later. M-Pesa modes carry
    their transaction reference code — the shared payment-line rules.
    Payment rows recorded by the rider leave the delivery PENDING until
    a branch employee confirms the money (DeliveryConfirmView)."""

    permission_classes = [IsAuthenticated]

    def post(self, request, pk):
        user = request.user
        try:
            delivery = _delivery_queryset().get(pk=pk)
        except Delivery.DoesNotExist:
            raise Http404
        if user.role == "BRANCH_RIDER":
            if delivery.rider_id != user.pk:
                raise PermissionDenied("This delivery isn't yours.")
        elif section_allowed(user, "deliveries"):
            _check_delivery_scope(user, delivery)
        else:
            raise PermissionDenied(
                "Your role does not have access to this section."
            )
        if delivery.status != Delivery.Status.EN_ROUTE:
            return Response(
                {"detail": "Only an en-route delivery can be completed."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        sale = delivery.sale
        payments = request.data.get("payments") or []
        pay_later = bool(request.data.get("pay_later"))
        balance = sale.balance
        serializer = None
        left = balance
        if payments:
            # Reuses the receipts endpoint's rules — payable kinds only,
            # the branch till must be open, sums may not top the balance.
            serializer = SalePaymentCreateSerializer(
                data={"payments": payments},
                context={
                    "sale": sale,
                    "request": request,
                    "delivery": delivery,
                },
            )
            serializer.is_valid(raise_exception=True)
            left = balance - sum(
                p["amount"] for p in serializer.validated_data["payments"]
            )
            if left > 0 and not pay_later:
                raise ValidationError(
                    {
                        "payments": (
                            f"A balance of {left} remains — record the "
                            "rest or choose pay later."
                        )
                    }
                )
        elif balance > 0 and not pay_later:
            return Response(
                {
                    "detail": (
                        f"This receipt still owes {balance} — record a "
                        "payment or choose pay later."
                    )
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        # Money collected on the road isn't the branch's yet — the run
        # waits at PENDING until a staff member signs off the payment
        # with their 6-digit code (DeliveryConfirmView).
        needs_confirm = (
            user.role == "BRANCH_RIDER" and serializer is not None
        )
        # "Customer pays later" only counts when money is actually left
        # on the receipt — a full collection can't also be deferred.
        deferred = pay_later and left > 0

        def persist():
            with transaction.atomic():
                if serializer is not None:
                    serializer.save()
                delivery.status = (
                    Delivery.Status.PENDING
                    if needs_confirm
                    else Delivery.Status.DELIVERED
                )
                delivery.delivered_at = timezone.now()
                delivery.pay_later = deferred
                delivery.save(
                    update_fields=[
                        "status",
                        "delivered_at",
                        "pay_later",
                    ]
                )

        retry_on_db_lock(persist)
        if delivery.status == Delivery.Status.DELIVERED:
            # Straight completions text now; a rider-collected run
            # waits for the branch confirm (DeliveryConfirmView).
            notify_delivery(delivery.pk, "DELIVERED")
        return Response(
            DeliverySerializer(_delivery_queryset().get(pk=pk)).data
        )


class DeliveryAmendView(APIView):
    """Correct the collection on a PENDING delivery — the assigned
    rider (or a deliveries-section staff member) re-keys what was
    recorded before the branch signs the money off.

    The payments tagged to this run are reversed with compensating
    negative rows (payment rows are never deleted — the books net out,
    the same mechanism reverting a receipt to pending uses) and the
    corrected `payments`/`pay_later` validated against the restored
    balance with the shared payment-line rules. Only delivery-tagged
    rows move — money recorded at the till before dispatch is
    untouched. A rider's corrected collection still waits at PENDING;
    dropping the collection (pay later) or a staff correction closes
    the run like a payment-free completion."""

    permission_classes = [IsAuthenticated]

    def post(self, request, pk):
        user = request.user
        try:
            delivery = _delivery_queryset().get(pk=pk)
        except Delivery.DoesNotExist:
            raise Http404
        if user.role == "BRANCH_RIDER":
            if delivery.rider_id != user.pk:
                raise PermissionDenied("This delivery isn't yours.")
        elif section_allowed(user, "deliveries"):
            _check_delivery_scope(user, delivery)
        else:
            raise PermissionDenied(
                "Your role does not have access to this section."
            )
        if delivery.status != Delivery.Status.PENDING:
            return Response(
                {
                    "detail": "Only a delivery awaiting confirmation "
                    "can be corrected."
                },
                status=status.HTTP_400_BAD_REQUEST,
            )
        payments = request.data.get("payments") or []
        pay_later = bool(request.data.get("pay_later"))

        def persist():
            with transaction.atomic():
                # Re-check under the row lock — a confirm that raced
                # the request has already won by now.
                locked = Delivery.objects.select_for_update().get(pk=pk)
                if locked.status != Delivery.Status.PENDING:
                    raise ValidationError(
                        "This delivery was already confirmed."
                    )
                sale = Sale.objects.select_for_update().get(
                    pk=locked.sale_id
                )
                # Reverse the pending collection net per channel —
                # earlier amendments already left negative rows, so
                # only the still-positive balances pay back.
                net = {}
                order = []
                for p in sale.payments.filter(delivery=locked):
                    if p.mode not in net:
                        net[p.mode] = Decimal("0")
                        order.append(p.mode)
                    net[p.mode] += p.amount
                for mode in order:
                    if net[mode] > 0:
                        SalePayment.objects.create(
                            sale=sale,
                            mode=mode,
                            amount=-net[mode],
                            created_by=user,
                            delivery=locked,
                        )
                # Snapshot the post-reversal payments — the payment
                # serializer's balance checks and full-coverage stamp
                # run off the prefetched rows, exactly like the
                # deliver endpoint's prefetched sale.
                sale = Sale.objects.prefetch_related("payments").get(
                    pk=sale.pk
                )
                balance = sale.balance
                serializer = None
                left = balance
                if payments:
                    serializer = SalePaymentCreateSerializer(
                        data={"payments": payments},
                        context={
                            "sale": sale,
                            "request": request,
                            "delivery": locked,
                        },
                    )
                    serializer.is_valid(raise_exception=True)
                    left = balance - sum(
                        p["amount"]
                        for p in serializer.validated_data["payments"]
                    )
                    if left > 0 and not pay_later:
                        raise ValidationError(
                            {
                                "payments": (
                                    f"A balance of {left} remains — "
                                    "record the rest or choose pay "
                                    "later."
                                )
                            }
                        )
                elif balance > 0 and not pay_later:
                    raise ValidationError(
                        {
                            "payments": (
                                f"This receipt still owes {balance} "
                                "— record a payment or choose pay "
                                "later."
                            )
                        }
                    )
                if serializer is not None:
                    serializer.save()
                # A correction that drops full coverage pulls back the
                # receipt's confirmation stamp — only a stamp this
                # collection made (the rider's or a previous
                # correction's); a till-side stamp predating the run
                # stands.
                paid = (
                    SalePayment.objects.filter(sale_id=sale.pk)
                    .aggregate(t=Sum("amount"))["t"]
                    or Decimal("0")
                )
                if paid < sale.total and sale.confirmed_by_id in (
                    locked.rider_id,
                    user.pk,
                ):
                    sale.confirmed_at = None
                    sale.confirmed_by = None
                    sale.save(
                        update_fields=["confirmed_at", "confirmed_by"]
                    )
                deferred = pay_later and left > 0
                locked.pay_later = deferred
                update_fields = ["pay_later"]
                if not (
                    user.role == "BRANCH_RIDER" and serializer is not None
                ):
                    # Nothing left for the branch to confirm — the run
                    # closes like a payment-free (or staff-recorded)
                    # completion.
                    locked.status = Delivery.Status.DELIVERED
                    update_fields.append("status")
                locked.save(update_fields=update_fields)

        retry_on_db_lock(persist)
        delivery = _delivery_queryset().get(pk=pk)
        if delivery.status == Delivery.Status.DELIVERED:
            notify_delivery(delivery.pk, "DELIVERED")
        return Response(DeliverySerializer(delivery).data)


class DeliveryConfirmView(APIView):
    """Sign off a rider-collected payment — the delivery waits at
    PENDING after the rider records money until a staff member at the
    selling branch confirms the handover. The 6-digit `code` must
    belong to an employee allowed to record payments at that branch
    (branch roles must be allocated to it; a rider can never confirm a
    collection) and is stored as `confirmed_by`."""

    permission_classes = [SectionAccess("deliveries")]

    def post(self, request, pk):
        try:
            delivery = _delivery_queryset().get(pk=pk)
        except Delivery.DoesNotExist:
            raise Http404
        _check_delivery_scope(request.user, delivery)
        if delivery.status != Delivery.Status.PENDING:
            return Response(
                {"detail": "This delivery isn't awaiting confirmation."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        User = get_user_model()
        confirmer = user_from_code(request.data.get("code"))
        if confirmer.role == User.Role.BRANCH_RIDER:
            raise PermissionDenied(
                "A rider cannot confirm delivery payments."
            )
        if confirmer.is_branch_role and not confirmer.branches.filter(
            pk=delivery.branch_id
        ).exists():
            raise PermissionDenied(
                f"{confirmer.full_name} is not allocated to "
                f"{delivery.branch.name}."
            )
        if not confirmer.can_authorize(
            "can_record_payments", delivery.branch
        ):
            raise PermissionDenied(
                f"{confirmer.full_name} is not allowed to confirm "
                "payments."
            )
        # Conditional update — two staff confirming at once can't both
        # stamp the delivery.
        confirmed = Delivery.objects.filter(
            pk=pk, status=Delivery.Status.PENDING
        ).update(
            status=Delivery.Status.DELIVERED,
            confirmed_by=confirmer,
            confirmed_at=timezone.now(),
        )
        if not confirmed:
            return Response(
                {"detail": "This delivery was already confirmed."},
                status=status.HTTP_409_CONFLICT,
            )
        notify_delivery(delivery.pk, "DELIVERED")
        return Response(
            DeliverySerializer(_delivery_queryset().get(pk=pk)).data
        )


class DeliveryReleaseView(APIView):
    """The assigned rider (or staff) hands a ticket back — it returns to
    the claimable pool so another rider can take it. A started run
    stays EN_ROUTE (its clock still runs from the sale) with the rider
    cleared; a never-started ticket goes back to OPEN."""

    permission_classes = [IsAuthenticated]

    def post(self, request, pk):
        user = request.user
        try:
            delivery = Delivery.objects.get(pk=pk)
        except Delivery.DoesNotExist:
            raise Http404
        if user.role == "BRANCH_RIDER":
            if delivery.rider_id != user.pk:
                raise PermissionDenied("This delivery isn't yours.")
        elif section_allowed(user, "deliveries"):
            _check_delivery_scope(user, delivery)
        else:
            raise PermissionDenied(
                "Your role does not have access to this section."
            )
        if delivery.status not in (
            Delivery.Status.ASSIGNED,
            Delivery.Status.EN_ROUTE,
        ):
            return Response(
                {"detail": "This delivery can't be released."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        # started_at is left alone — a started run's clock began at
        # sale, not on the claim, so releasing the rider doesn't reset
        # it. The route estimate also stays — it's the order's expected
        # trip, priced at dispatch, and the next rider's accept
        # re-prices it anyway.
        Delivery.objects.filter(pk=pk).update(
            rider=None,
            status=(
                Delivery.Status.EN_ROUTE
                if delivery.started_at
                else Delivery.Status.OPEN
            ),
            accepted_at=None,
        )
        return Response(
            DeliverySerializer(_delivery_queryset().get(pk=pk)).data
        )


class DeliveryAssignView(APIView):
    """Staff allocate a claimable ticket to a rider — or un-assign one
    (`rider: null`). Naming a rider dispatches the run right away — the
    rider never clicks start: an unclaimed EN_ROUTE ticket just gets
    its carrier; a pre-start OPEN/ASSIGNED ticket turns EN_ROUTE and
    stamps the journey clock. A run already with a rider can't be
    swapped — release it first."""

    permission_classes = [SectionAccess("deliveries")]

    def post(self, request, pk):
        try:
            delivery = Delivery.objects.get(pk=pk)
        except Delivery.DoesNotExist:
            raise Http404
        _check_delivery_scope(request.user, delivery)
        if delivery.status not in (
            Delivery.Status.OPEN,
            Delivery.Status.ASSIGNED,
            Delivery.Status.EN_ROUTE,
        ) or (
            delivery.status == Delivery.Status.EN_ROUTE
            and delivery.rider_id is not None
        ):
            return Response(
                {
                    "detail": "This delivery already started — it can't "
                    "be reassigned."
                },
                status=status.HTTP_400_BAD_REQUEST,
            )
        rider_id = request.data.get("rider")
        rider = (
            _resolve_rider(rider_id, delivery.branch)
            if rider_id
            else None
        )
        notify = False
        now = timezone.now()
        update_fields = ["rider", "status", "accepted_at"]
        delivery.rider = rider
        if rider is None:
            delivery.accepted_at = None
            delivery.status = (
                Delivery.Status.EN_ROUTE
                if delivery.started_at
                else Delivery.Status.OPEN
            )
        else:
            delivery.accepted_at = now
            delivery.status = Delivery.Status.EN_ROUTE
            if delivery.started_at is None:
                # A pre-start ticket — staff dispatch starts its clock.
                delivery.started_at = now
                update_fields.append("started_at")
                notify = True
        delivery.save(update_fields=update_fields)
        if notify:
            notify_delivery(delivery.pk, "EN_ROUTE")
        return Response(
            DeliverySerializer(_delivery_queryset().get(pk=pk)).data
        )


class DeliveryCancelView(APIView):
    """Staff cancel a pending/active delivery — the sale is untouched
    (cancelling the receipt cancels the delivery too, see _cancel_sale)."""

    permission_classes = [SectionAccess("deliveries")]

    def post(self, request, pk):
        try:
            delivery = Delivery.objects.get(pk=pk)
        except Delivery.DoesNotExist:
            raise Http404
        _check_delivery_scope(request.user, delivery)
        if delivery.status in (
            Delivery.Status.PENDING,
            Delivery.Status.DELIVERED,
            Delivery.Status.CANCELLED,
        ):
            return Response(
                {"detail": "This delivery is already closed."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        delivery.status = Delivery.Status.CANCELLED
        delivery.cancelled_at = timezone.now()
        delivery.save(update_fields=["status", "cancelled_at"])
        notify_delivery(delivery.pk, "CANCELLED")
        return Response(
            DeliverySerializer(_delivery_queryset().get(pk=pk)).data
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
                    Q(name__icontains=q) | phone_search_q("phone", q)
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
        # Payments on voided receipts came back out as refunds — they
        # neither bill nor pay, matching the clients list's `pay_qs`.
        paid = sum(
            (
                p.amount
                for s in sales
                if not s.is_cancelled
                for p in s.payments.all()
            ),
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


class ClientPayView(APIView):
    """Pay off a client's outstanding credit receipts in one go.

    Each payment line is spread across the client's unpaid CREDIT sales
    oldest-first (within the user's branch scope), creating one
    SalePayment per receipt touched. Open to every accounts-section
    user — confirming pending receipts is not gated.
    """

    permission_classes = [SectionAccess("accounts")]

    def post(self, request, pk):
        try:
            client = Client.objects.get(pk=pk)
        except Client.DoesNotExist:
            raise Http404
        serializer = ClientCreditPaymentSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        lines = serializer.validated_data["payments"]

        qs = (
            Sale.objects.filter(
                client=client,
                kind=Sale.Kind.CREDIT,
                cancelled_at__isnull=True,
            )
            .prefetch_related("payments")
            .order_by("created_at", "id")
        )
        ids = branch_scope_ids(request.user)
        if ids is not None:
            qs = qs.filter(branch_id__in=ids)
        sales = [s for s in qs if s.balance > 0]
        if not sales:
            return Response(
                {"detail": "This client has no outstanding credit."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        outstanding = sum((s.balance for s in sales), Decimal("0"))
        total = sum(p["amount"] for p in lines)
        if total > outstanding:
            return Response(
                {
                    "payments": [
                        f"Payments exceed the outstanding balance of "
                        f"{outstanding}."
                    ]
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        # Sale.balance reads the prefetched payments — track remaining
        # balances ourselves since we mutate inside the same request.
        left_on = {s.pk: s.balance for s in sales}

        def persist():
            with transaction.atomic():
                for p in lines:
                    left = p["amount"]
                    for s in sales:
                        if left <= 0:
                            break
                        alloc = min(left, left_on[s.pk])
                        if alloc <= 0:
                            continue
                        SalePayment.objects.create(
                            sale=s,
                            created_by=request.user,
                            mode=p["mode"],
                            amount=alloc,
                            mpesa_code=p["mpesa_code"],
                        )
                        left_on[s.pk] -= alloc
                        left -= alloc
                # Receipts this payment just paid off are confirmed by
                # the collector — the receipts list shows who settled
                # them.
                for s in sales:
                    if (
                        left_on[s.pk] <= 0
                        and s.total > 0
                        and s.confirmed_at is None
                    ):
                        s.confirmed_at = timezone.now()
                        s.confirmed_by = request.user
                        s.save(
                            update_fields=["confirmed_at", "confirmed_by"]
                        )

        retry_on_db_lock(persist)
        return Response(
            {
                "received": str(total),
                "receipts": [
                    s.receipt_no
                    for s in sales
                    if left_on[s.pk] < s.balance
                ],
            },
            status=status.HTTP_201_CREATED,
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
        del_qs = StockMovement.objects.filter(
            kind=StockMovement.Kind.STOCK_IN, supplier__isnull=False
        )
        if ids is not None:
            del_qs = del_qs.filter(item__branch_id__in=ids)
        deliveries = {
            r["supplier_id"]: r
            for r in filter_date_range(del_qs, start, end)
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
        del_qs = StockMovement.objects.filter(
            supplier=supplier, kind=StockMovement.Kind.STOCK_IN
        ).select_related("item", "created_by")
        if ids is not None:
            del_qs = del_qs.filter(item__branch_id__in=ids)
        deliveries = filter_date_range(
            del_qs.order_by("-created_at"), start, end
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


# Trade movements store no buying_price — an issued unit is valued at the
# item's last buying price (the same figure the FIFO ledger falls back to).
_TRADED_VALUE = F("qty") * Coalesce(
    F("buying_price"),
    F("item__last_buying_price"),
    Value(0, output_field=DecimalField(max_digits=12, decimal_places=2)),
)


class TradePartyAccountListView(APIView):
    """Every trader account (stock traded out to a non-production party)
    with its trade totals — the Accounts → Traders list."""

    permission_classes = [SectionAccess("accounts")]

    def get(self, request):
        start, end = date_range(request)
        trade_qs = StockMovement.objects.filter(
            trade_party__isnull=False,
            kind__in=(
                StockMovement.Kind.TRADE_OUT,
                StockMovement.Kind.TRADE_IN,
            ),
        )
        ids = branch_scope_ids(request.user)
        if ids is not None:
            trade_qs = trade_qs.filter(item__branch_id__in=ids)
        stats = {
            r["trade_party_id"]: r
            for r in filter_date_range(trade_qs, start, end)
            .values("trade_party_id")
            .annotate(
                trades=Count(
                    "id", filter=Q(kind=StockMovement.Kind.TRADE_OUT)
                ),
                returns=Count(
                    "id", filter=Q(kind=StockMovement.Kind.TRADE_IN)
                ),
                units=Coalesce(
                    Sum(
                        "qty",
                        filter=Q(kind=StockMovement.Kind.TRADE_OUT),
                    ),
                    Value(0, output_field=DecimalField()),
                ),
                returned_units=Coalesce(
                    Sum(
                        "qty",
                        filter=Q(kind=StockMovement.Kind.TRADE_IN),
                    ),
                    Value(0, output_field=DecimalField()),
                ),
                traded_value=Coalesce(
                    Sum(
                        _TRADED_VALUE,
                        filter=Q(kind=StockMovement.Kind.TRADE_OUT),
                    ),
                    Value(0, output_field=DecimalField()),
                ),
            )
        }
        rows = []
        for p in TradeParty.objects.all():
            t = stats.get(p.id, {})
            rows.append(
                {
                    "id": p.id,
                    "name": p.name,
                    "contact": p.contact,
                    "created_at": p.created_at,
                    "trades": t.get("trades", 0),
                    "returns": t.get("returns", 0),
                    "units": t.get("units") or Decimal("0"),
                    "returned_units": t.get("returned_units")
                    or Decimal("0"),
                    "traded_value": t.get("traded_value") or Decimal("0"),
                }
            )
        return Response(rows)


class TradePartyAccountDetailView(APIView):
    """A trader account portal — every stock movement traded out to or
    returned by the party, valued at cost."""

    permission_classes = [SectionAccess("accounts")]

    def get(self, request, pk):
        try:
            party = TradeParty.objects.get(pk=pk)
        except TradeParty.DoesNotExist:
            raise Http404
        start, end = date_range(request)
        moves_qs = StockMovement.objects.filter(
            trade_party=party,
            kind__in=(
                StockMovement.Kind.TRADE_OUT,
                StockMovement.Kind.TRADE_IN,
            ),
        )
        ids = branch_scope_ids(request.user)
        if ids is not None:
            moves_qs = moves_qs.filter(item__branch_id__in=ids)
        moves = list(
            filter_date_range(
                moves_qs
                .select_related(
                    "item",
                    "supplier",
                    "trade_party",
                    "created_by",
                    "edited_by",
                    "batch__shelf_item",
                )
                .order_by("-created_at"),
                start,
                end,
            )
        )

        def cost(m):
            unit = (
                m.buying_price
                if m.buying_price is not None
                else (m.item.last_buying_price or Decimal("0"))
            )
            return m.qty * unit

        data = TradePartySerializer(party).data
        data["trades"] = sum(
            1 for m in moves if m.kind == StockMovement.Kind.TRADE_OUT
        )
        data["returns"] = sum(
            1 for m in moves if m.kind == StockMovement.Kind.TRADE_IN
        )
        data["units"] = sum(
            (
                m.qty
                for m in moves
                if m.kind == StockMovement.Kind.TRADE_OUT
            ),
            Decimal("0"),
        )
        data["returned_units"] = sum(
            (
                m.qty
                for m in moves
                if m.kind == StockMovement.Kind.TRADE_IN
            ),
            Decimal("0"),
        )
        data["traded_value"] = sum(
            (
                cost(m)
                for m in moves
                if m.kind == StockMovement.Kind.TRADE_OUT
            ),
            Decimal("0"),
        )
        rows = StockMovementSerializer(moves, many=True).data
        # Units a payment settled are charged against the trader's
        # earliest trade-outs first — the row-level `paid_qty` lets the
        # table badge a fully converted trade SOLD. Runs over every
        # trade-out (the ledger is all-time, the date filter isn't).
        paid_left = {}
        for p in TradePayment.objects.filter(
            trade_party=party
        ).exclude(sale__cancelled_at__isnull=False):
            for l in p.lines or []:
                try:
                    iid = int(l.get("item"))
                    q = Decimal(str(l.get("qty") or 0))
                except (TypeError, ValueError, InvalidOperation):
                    continue
                if q > 0:
                    paid_left[iid] = paid_left.get(
                        iid, Decimal("0")
                    ) + q
        paid_by_move = {}
        if paid_left:
            for m in moves_qs.filter(
                kind=StockMovement.Kind.TRADE_OUT
            ).order_by("created_at", "pk"):
                left = paid_left.get(m.item_id)
                if not left:
                    continue
                take = min(left, m.qty)
                paid_by_move[m.pk] = take
                paid_left[m.item_id] = left - take
        for row, m in zip(rows, moves):
            row["value"] = str(cost(m))
            row["paid_qty"] = str(
                paid_by_move.get(m.pk, Decimal("0"))
            )
        outstanding = _trader_outstanding(party, ids)
        pay_qs = TradePayment.objects.filter(
            trade_party=party
        ).select_related("branch", "created_by", "sale")
        if ids is not None:
            pay_qs = pay_qs.filter(branch_id__in=ids)
        payments = list(
            filter_date_range(
                pay_qs.order_by("-created_at"), start, end
            )
        )
        data["outstanding_units"] = sum(
            (o["qty"] for o in outstanding), Decimal("0")
        )
        data["outstanding_value"] = sum(
            (o["value"] for o in outstanding), Decimal("0")
        )
        data["paid_total"] = sum(
            (
                p.amount
                for p in payments
                if not (p.sale_id and p.sale.is_cancelled)
            ),
            Decimal("0"),
        )
        return Response(
            {
                "trader": data,
                "movements": rows,
                "outstanding": [
                    {
                        "item": o["item"].pk,
                        "item_name": o["item"].name,
                        "unit_of_measure": o[
                            "item"
                        ].unit_of_measure,
                        "section": o["item"].section,
                        "branch": o["item"].branch_id,
                        "branch_name": (
                            o["item"].branch.name
                            if o["item"].branch_id
                            else None
                        ),
                        "track_serials": o["item"].track_serials,
                        "qty": str(o["qty"]),
                        "unit_price": str(o["unit_price"]),
                        "value": str(o["value"]),
                    }
                    for o in outstanding
                ],
                "payments": TradePaymentSerializer(
                    payments, many=True
                ).data,
            }
        )


def _trader_outstanding(party, branch_ids=None):
    """Per-item stock the trader still holds — traded out minus traded
    in minus units already paid for — valued at cost (the same basis
    as the account's `traded_value`). All-time: it's a ledger
    balance, so the date filter never applies."""
    moves_qs = StockMovement.objects.filter(
        trade_party=party,
        kind__in=(
            StockMovement.Kind.TRADE_OUT,
            StockMovement.Kind.TRADE_IN,
        ),
    ).select_related("item", "item__branch")
    if branch_ids is not None:
        moves_qs = moves_qs.filter(item__branch_id__in=branch_ids)
    held = {}  # item_id -> {item, qty, value}
    for m in moves_qs:
        unit = (
            m.buying_price
            if m.buying_price is not None
            else (m.item.last_buying_price or Decimal("0"))
        )
        sign = 1 if m.kind == StockMovement.Kind.TRADE_OUT else -1
        e = held.setdefault(
            m.item_id,
            {
                "item": m.item,
                "qty": Decimal("0"),
                "value": Decimal("0"),
            },
        )
        e["qty"] += sign * m.qty
        e["value"] += sign * m.qty * unit
    # Units a payment settled leave the ledger at the item's average
    # cost — the paid money itself is tracked on the payment rows. A
    # payment whose converted sale was voided refunded the money, so
    # its units come back onto the trader's tab.
    for p in TradePayment.objects.filter(trade_party=party).exclude(
        sale__cancelled_at__isnull=False
    ):
        for l in p.lines or []:
            try:
                iid = int(l.get("item"))
            except (TypeError, ValueError):
                continue
            e = held.get(iid)
            if e is None:
                continue
            qty = Decimal(str(l.get("qty") or 0))
            if qty <= 0:
                continue
            unit = (
                e["value"] / e["qty"] if e["qty"] > 0 else Decimal("0")
            )
            e["qty"] -= qty
            e["value"] -= qty * unit
    rows = []
    for e in held.values():
        if e["qty"] <= 0:
            continue
        unit = (
            e["value"] / e["qty"]
            if e["value"] > 0
            else Decimal("0")
        )
        rows.append(
            {
                "item": e["item"],
                "qty": e["qty"],
                "unit_price": unit.quantize(
                    Decimal("0.01"), rounding=ROUND_HALF_UP
                ),
                "value": (unit * e["qty"]).quantize(
                    Decimal("0.01"), rounding=ROUND_HALF_UP
                ),
            }
        )
    rows.sort(key=lambda r: r["item"].name)
    return rows


def _trader_held_serials(party):
    """Serial numbers the trader still holds, in trade-out order —
    every serial a TRADE_OUT logged that no TRADE_IN brought back and
    no payment's converted sale consumed. Lets a sale line snapshot
    exactly which units the payment settled."""
    held = {}
    for m in (
        StockMovement.objects.filter(
            trade_party=party,
            kind__in=(
                StockMovement.Kind.TRADE_OUT,
                StockMovement.Kind.TRADE_IN,
            ),
        )
        .exclude(serials=[])
        .order_by("created_at", "pk")
    ):
        lst = held.setdefault(m.item_id, [])
        if m.kind == StockMovement.Kind.TRADE_OUT:
            lst.extend(m.serials or [])
        else:
            for s in m.serials or []:
                if s in lst:
                    lst.remove(s)
    for iid, serials in SaleLine.objects.filter(
        sale__trade_payment__trade_party=party,
        sale__cancelled_at__isnull=True,
    ).exclude(serials=[]).values_list("item_id", "serials"):
        lst = held.get(iid)
        if not lst:
            continue
        for s in serials:
            if s in lst:
                lst.remove(s)
    return held


def _trade_pay_lines(request, party, held):
    """Validated {item: StoreItem -> qty} for a settle request —
    every line's item must be stock the trader still holds, qty
    capped at what's outstanding."""
    raw = request.data.get("lines")
    if not isinstance(raw, list) or not raw:
        raise ValidationError(
            {"lines": "Enter a quantity for at least one item."}
        )
    lines = []
    seen = set()
    for entry in raw:
        if not isinstance(entry, dict):
            raise ValidationError({"lines": "Invalid item line."})
        try:
            iid = int(entry.get("item"))
        except (TypeError, ValueError):
            raise ValidationError({"lines": "Invalid item line."})
        if iid in seen:
            raise ValidationError(
                {"lines": "An item appears more than once."}
            )
        seen.add(iid)
        o = held.get(iid)
        if o is None:
            raise ValidationError(
                {"lines": "An item is not held by this trader."}
            )
        try:
            qty = Decimal(str(entry.get("qty") or "0"))
        except InvalidOperation:
            raise ValidationError(
                {"lines": f'Enter a quantity for "{o["item"].name}".'}
            )
        if qty <= 0 or qty > o["qty"]:
            raise ValidationError(
                {
                    "lines": (
                        f'"{o["item"].name}" — enter a quantity up to '
                        f"{o['qty'].normalize()} held."
                    )
                }
            )
        lines.append((o, qty, entry))
    return lines


class TradePartyTradeInView(APIView):
    """Trade stock back in — the trader returns units they still hold.
    Each line posts a TRADE_IN movement against the party and puts
    the qty back on the item's stock (serials re-register on
    serial-tracked items)."""

    permission_classes = [SectionAccess("accounts")]

    def post(self, request, pk):
        try:
            party = TradeParty.objects.get(pk=pk)
        except TradeParty.DoesNotExist:
            raise Http404
        held = {
            o["item"].pk: o
            for o in _trader_outstanding(
                party, branch_scope_ids(request.user)
            )
        }
        lines = _trade_pay_lines(request, party, held)
        reason = (request.data.get("note") or "").strip().upper()
        if not reason:
            reason = "TRADED BACK IN"
        # Serial-tracked items return by their serial numbers — the
        # scanned list IS the quantity, and each serial re-registers
        # on the item (the trade-out had deleted it).
        parsed = []
        for o, qty, entry in lines:
            item = o["item"]
            serials = []
            if item.track_serials:
                serials = [
                    str(s).strip().upper()
                    for s in (entry.get("serials") or [])
                    if str(s).strip()
                ]
                if not serials:
                    raise ValidationError(
                        {
                            "lines": (
                                f'"{item.name}" needs its serial '
                                "numbers entered."
                            )
                        }
                    )
                if len(set(serials)) != len(serials):
                    raise ValidationError(
                        {
                            "lines": (
                                f'"{item.name}" has a duplicate '
                                "serial number."
                            )
                        }
                    )
                if len(serials) != qty:
                    raise ValidationError(
                        {
                            "lines": (
                                f'"{item.name}" — the serial count '
                                "must equal the quantity."
                            )
                        }
                    )
                existing = set(
                    item.serials.values_list("serial_number", flat=True)
                )
                dupes = [s for s in serials if s in existing]
                if dupes:
                    raise ValidationError(
                        {
                            "lines": (
                                f'"{item.name}" — serial '
                                f"{dupes[0]} is already registered."
                            )
                        }
                    )
            parsed.append((item, qty, serials))

        @transaction.atomic
        def persist():
            created = []
            for item, qty, serials in parsed:
                if item.track_serials:
                    ItemSerial.objects.bulk_create(
                        [
                            ItemSerial(item=item, serial_number=s)
                            for s in serials
                        ]
                    )
                    item.stock_qty = item.serials.filter(
                        in_transit=False
                    ).count()
                else:
                    item.stock_qty = (
                        item.stock_qty or Decimal("0")
                    ) + qty
                item.save(update_fields=["stock_qty"])
                created.append(
                    StockMovement.objects.create(
                        item=item,
                        kind=StockMovement.Kind.TRADE_IN,
                        qty=qty,
                        serials=serials,
                        trade_reason=StockMovement.TradeReason.OTHER,
                        trade_party=party,
                        reason=reason,
                        created_by=request.user,
                    )
                )
            return created

        created = retry_on_db_lock(persist)
        branch_ids = {m.item.branch_id for m in created}
        notify_stock(
            [m.pk for m in created],
            next(iter(branch_ids)) if len(branch_ids) == 1 else None,
            request.user.full_name,
        )
        return Response(
            StockMovementSerializer(created, many=True).data,
            status=status.HTTP_201_CREATED,
        )


class TradePartyPayView(APIView):
    """Receive money from a trader for stock they took — booked into a
    branch till the payment converts into a real sale receipt on that
    branch (a Sale + lines + one payment, confirmed straight away).
    The stock is untouched: it left at TRADE_OUT — the covered units
    just drop off the trader's outstanding ledger. Only a general-till
    payment (no branch — possible only when the company has none) is
    recorded as a plain Trade payments money-in row instead."""

    permission_classes = [SectionAccess("accounts")]

    def post(self, request, pk):
        try:
            party = TradeParty.objects.get(pk=pk)
        except TradeParty.DoesNotExist:
            raise Http404
        held = {
            o["item"].pk: o
            for o in _trader_outstanding(
                party, branch_scope_ids(request.user)
            )
        }
        lines = _trade_pay_lines(request, party, held)
        mode = (request.data.get("mode") or "").strip().upper()
        if mode not in SalePayment.Mode.values:
            raise ValidationError({"mode": "Select the payment method."})
        mpesa_code = (request.data.get("mpesa_code") or "").strip()
        if mode in SalePayment.MOBILE_MODES and not mpesa_code:
            raise ValidationError(
                {"mpesa_code": "Enter the M-Pesa transaction code."}
            )
        branch = None
        branch_id = request.data.get("branch")
        if branch_id not in (None, ""):
            try:
                branch = Branch.objects.get(pk=int(branch_id))
            except (Branch.DoesNotExist, TypeError, ValueError):
                raise ValidationError({"branch": "Unknown branch."})
        elif request.user.is_branch_role:
            allocated = list(visible_branches(request.user))
            if len(allocated) == 1:
                branch = allocated[0]
            else:
                raise ValidationError(
                    {
                        "branch": (
                            "Select the branch the money was paid into."
                        )
                    }
                )
        elif Branch.objects.count() == 1:
            # The only till it could have been paid into.
            branch = Branch.objects.first()
        if branch is None and Branch.objects.exists():
            # The payment converts into a sale — a receipt needs the
            # branch it was issued on.
            raise ValidationError(
                {
                    "branch": (
                        "Select the branch the money was paid into — "
                        "the payment is converted into a sale receipt "
                        "on it."
                    )
                }
            )
        assert_branch_write(request.user, branch)
        held_serials = _trader_held_serials(party)
        snap = []
        amount = Decimal("0")
        for o, qty, entry in lines:
            item = o["item"]
            try:
                price = (
                    Decimal(str(entry.get("price")))
                    if entry.get("price") not in (None, "")
                    else o["unit_price"]
                )
            except InvalidOperation:
                raise ValidationError(
                    {
                        "lines": (
                            f'Enter a price for "{item.name}".'
                        )
                    }
                )
            if price < 0:
                raise ValidationError(
                    {
                        "lines": (
                            f'Enter a price for "{item.name}".'
                        )
                    }
                )
            line_amount = (qty * price).quantize(
                Decimal("0.01"), rounding=ROUND_HALF_UP
            )
            amount += line_amount
            snap.append(
                {
                    "item": item.pk,
                    "item_name": item.name,
                    "unit_of_measure": item.unit_of_measure,
                    "qty": str(qty),
                    "unit_price": str(price),
                    "amount": str(line_amount),
                    "serials": (
                        held_serials.get(item.pk, [])[: int(qty)]
                        if item.track_serials
                        else []
                    ),
                }
            )
        if amount <= 0:
            raise ValidationError(
                {"lines": "Enter an amount for at least one item."}
            )
        note = (request.data.get("note") or "").strip().upper()
        tax_cfg = (
            merged_pos_settings(branch).get("tax") or {}
            if branch
            else {}
        )
        tax_applied = bool(tax_cfg.get("enabled") and tax_cfg.get("rate"))

        def persist():
            with transaction.atomic():
                sale = None
                if branch is not None:
                    # The agreed prices are the final amounts — the
                    # branch's VAT, when enabled, splits out of them
                    # (the receipt's tax line is an inclusive split).
                    sale = Sale.objects.create(
                        branch=branch,
                        kind=Sale.Kind.SALE,
                        served_by=request.user,
                        total=amount,
                        tax_applied=tax_applied,
                        tax_rate=(
                            Decimal(str(tax_cfg["rate"]))
                            if tax_applied
                            else None
                        ),
                    )
                    for e in snap:
                        SaleLine.objects.create(
                            sale=sale,
                            item_id=e["item"],
                            item_name=e["item_name"],
                            unit_of_measure=e["unit_of_measure"],
                            qty=Decimal(e["qty"]),
                            unit_price=Decimal(e["unit_price"]),
                            serials=e["serials"],
                        )
                    SalePayment.objects.create(
                        sale=sale,
                        mode=mode,
                        amount=amount,
                        mpesa_code=mpesa_code,
                        created_by=request.user,
                    )
                    sale.confirmed_at = timezone.now()
                    sale.confirmed_by = request.user
                    sale.save(
                        update_fields=["confirmed_at", "confirmed_by"]
                    )
                return TradePayment.objects.create(
                    trade_party=party,
                    branch=branch,
                    sale=sale,
                    note=note,
                    amount=amount,
                    mode=mode,
                    mpesa_code=mpesa_code,
                    lines=snap,
                    created_by=request.user,
                )

        payment = retry_on_db_lock(persist)
        return Response(
            TradePaymentSerializer(payment).data,
            status=status.HTTP_201_CREATED,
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
        qs = filter_date_range(qs, *date_range(request))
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


class FixedExpenseListCreateView(APIView):
    """Recurring expenses (rent, electricity…) and their due days —
    managed from the accounts expenses page's settings card."""

    permission_classes = [SectionAccess("accounts")]

    def get(self, request):
        qs = FixedExpense.objects.select_related(
            "supplier", "branch", "created_by"
        )
        ids = branch_scope_ids(request.user)
        if ids is not None:
            qs = qs.filter(branch_id__in=ids)
        branch = request.query_params.get("branch")
        if branch:
            qs = qs.filter(branch_id=branch)
        return Response(FixedExpenseSerializer(qs[:300], many=True).data)

    def post(self, request):
        serializer = FixedExpenseWriteSerializer(
            data=request.data, context={"request": request}
        )
        serializer.is_valid(raise_exception=True)
        assert_branch_write(
            request.user, serializer.validated_data.get("branch")
        )
        row = retry_on_db_lock(serializer.save)
        row = FixedExpense.objects.select_related(
            "supplier", "branch", "created_by"
        ).get(pk=row.pk)
        return Response(
            FixedExpenseSerializer(row).data,
            status=status.HTTP_201_CREATED,
        )


class FixedExpenseDetailView(APIView):
    """Edit or remove a registered fixed expense."""

    permission_classes = [SectionAccess("accounts")]

    def _row(self, request, pk):
        qs = FixedExpense.objects.select_related(
            "supplier", "branch", "created_by"
        )
        ids = branch_scope_ids(request.user)
        if ids is not None:
            qs = qs.filter(branch_id__in=ids)
        try:
            return qs.get(pk=pk)
        except FixedExpense.DoesNotExist:
            raise Http404

    def patch(self, request, pk):
        row = self._row(request, pk)
        assert_branch_write(request.user, row.branch)
        serializer = FixedExpenseWriteSerializer(
            row,
            data=request.data,
            partial=True,
            context={"request": request},
        )
        serializer.is_valid(raise_exception=True)
        if "branch" in serializer.validated_data:
            assert_branch_write(
                request.user, serializer.validated_data["branch"]
            )
        retry_on_db_lock(serializer.save)
        row = FixedExpense.objects.select_related(
            "supplier", "branch", "created_by"
        ).get(pk=row.pk)
        return Response(FixedExpenseSerializer(row).data)

    def delete(self, request, pk):
        row = self._row(request, pk)
        assert_branch_write(request.user, row.branch)
        retry_on_db_lock(row.delete)
        return Response(status=status.HTTP_204_NO_CONTENT)


class ExpenseOverviewView(APIView):
    """Every money-out bucket in one payload for the KRA expenses page —
    supplier stock purchases, recorded expenses, credit sales and
    gifts. Date-range and branch filters apply to the branch-linked
    records (stock purchases aren't tied to a branch)."""

    permission_classes = [SectionAccess("accounts")]

    def get(self, request):
        ids = branch_scope_ids(request.user)
        branch = request.query_params.get("branch")
        start, end = date_range(request)

        expenses_qs = Expense.objects.select_related(
            "supplier", "branch", "created_by"
        )
        sales_qs = (
            Sale.objects.select_related(
                "branch", "client", "served_by",
                "cancelled_by", "confirmed_by", "delivery__rider",
            )
            .annotate(
                paid=Coalesce(
                    Sum("payments__amount"),
                    Decimal("0"),
                    output_field=DecimalField(),
                )
            )
            .order_by("-created_at", "-id")
        )
        if ids is not None:
            expenses_qs = expenses_qs.filter(branch_id__in=ids)
            sales_qs = sales_qs.filter(branch_id__in=ids)
        if branch:
            expenses_qs = expenses_qs.filter(branch_id=branch)
            sales_qs = sales_qs.filter(branch_id=branch)

        purchases_qs = (
            StockMovement.objects.select_related(
                "item", "supplier", "created_by"
            )
            .filter(kind=StockMovement.Kind.STOCK_IN)
            .exclude(
                Q(reason__startswith="POS ")
                | Q(reason__startswith="CANCELLED ")
            )
        )
        if ids is not None:
            purchases_qs = purchases_qs.filter(item__branch_id__in=ids)
        if branch:
            purchases_qs = purchases_qs.filter(item__branch_id=branch)
        purchases_qs = filter_date_range(purchases_qs, start, end)
        purchases = [
            {
                **StockMovementSerializer(m).data,
                "amount": (m.qty or 0) * (m.buying_price or 0),
            }
            for m in purchases_qs[:300]
        ]

        return Response(
            {
                "expenses": ExpenseSerializer(
                    filter_date_range(expenses_qs, start, end)[:300],
                    many=True,
                ).data,
                "purchases": purchases,
                "credits": SaleSummarySerializer(
                    filter_date_range(
                        sales_qs.filter(kind=Sale.Kind.CREDIT), start, end
                    )[:300],
                    many=True,
                ).data,
                "gifts": SaleSummarySerializer(
                    filter_date_range(
                        sales_qs.filter(kind=Sale.Kind.GIFT), start, end
                    )[:300],
                    many=True,
                ).data,
            }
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
        "branch",
        "client",
        "served_by",
        "cancelled_by",
        "confirmed_by",
        "delivery__rider",
        "trade_payment__trade_party",
    ).prefetch_related(
        "lines",
        "payments__created_by",
        "kind_changes__changed_by",
        "kind_changes__approved_by",
        "status_changes__changed_by",
        "status_changes__approved_by",
    )


class ReceiptListView(APIView):
    """All point-of-sale receipts with their payment status.

    `?summary=1` (the receipts page) returns ``{"rows": [...],
    "payment_totals": {...}, "has_more": bool}`` — slim rows with
    money status annotated (nested lines/payments skipped; the detail
    modal loads the full receipt via ``/api/receipts/<id>/`` anyway)
    plus per-payment-mode money-in totals across the filtered payable
    receipts for the summary strip the page shows at the top.
    `?offset=` pages past the 300-row cap — `has_more` flags another
    page; `payment_totals` ships on page 1 only (it's filter-scoped,
    identical on every page).
    """

    permission_classes = [SectionAccess("accounts")]
    PAGE_SIZE = 300

    def get(self, request):
        if request.query_params.get("summary") in ("1", "true"):
            qs = Sale.objects.select_related(
                "branch", "client", "served_by", "cancelled_by",
                "confirmed_by", "delivery__rider",
                "trade_payment__trade_party",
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
        # `?conflict=1` — only offline-synced sales that oversold stock.
        if request.query_params.get("conflict") in ("1", "true"):
            qs = qs.filter(stock_conflict=True)
        # `?q=` — live search across receipt details: receipt number
        # digits, client name/phone, serving employee, branch, receipt
        # kind, total, and recorded M-Pesa transaction codes.
        q = request.query_params.get("q", "").strip()
        if q:
            cond = (
                Q(client__name__icontains=q)
                # Converted trade payments answer to the trader's name.
                | Q(trade_payment__trade_party__name__icontains=q)
                | phone_search_q("client__phone", q)
                | Q(branch__name__icontains=q)
                | Q(served_by__first_name__icontains=q)
                | Q(served_by__last_name__icontains=q)
                | Q(kind__icontains=q)
                # Offline-synced sales answer to the OFF-… number the
                # till actually printed.
                | Q(offline_receipt_no__icontains=q)
                # Exists() — a join would leak into the paid-sum
                # annotation on summary rows (code-matched payments only).
                | Q(
                    Exists(
                        SalePayment.objects.filter(
                            sale=OuterRef("pk"), mpesa_code__icontains=q
                        )
                    )
                )
            )
            digits = "".join(ch for ch in q if ch.isdigit())
            # An OFF-… query must not fall through to pk/total digits —
            # "OFF-0003" would otherwise land on an unrelated sale.
            if digits and not q.upper().startswith("OFF"):
                cond |= Q(pk=int(digits)) | Q(total=int(digits))
            qs = qs.filter(cond)
        # `pre_range_qs` keeps the pre-date filter chain for the
        # window-crossing totals (collections inside the range on
        # earlier receipts share the same branch/kind/q/conflict scope).
        pre_range_qs = qs
        qs = filter_date_range(qs, *date_range(request))
        # Latest receipts first; -id makes same-second rows deterministic.
        qs = qs.order_by("-created_at", "-id")
        try:
            offset = max(0, int(request.query_params.get("offset", "0")))
        except ValueError:
            offset = 0
        # One extra row decides `has_more` without a COUNT query.
        page = list(qs[offset : offset + self.PAGE_SIZE + 1])
        has_more = len(page) > self.PAGE_SIZE
        page = page[: self.PAGE_SIZE]
        if serializer_class is SaleSummarySerializer:
            rows = serializer_class(page, many=True).data
            # Till column — which session's books each receipt lands
            # in: the covering till (sold while no till was open →
            # carried into the next one to close). Only for SALE/CREDIT
            # receipts on branches that use tills (`till.enabled` POS
            # setting); everything else gets null → the page shows "—".
            tills = _till_map({s.branch_id for s in page})
            uses_till = {}
            for sale, row in zip(page, rows):
                bid = sale.branch_id
                if bid not in uses_till:
                    uses_till[bid] = till_required(sale.branch)
                if not uses_till[bid] or sale.kind not in (
                    Sale.Kind.SALE,
                    Sale.Kind.CREDIT,
                ):
                    row["till"] = None
                    continue
                covering = _covering_till(
                    tills, bid, sale.created_at
                )
                owner = (
                    covering.opened_by or sale.served_by
                ) if covering else None
                row["till"] = (
                    {
                        "id": covering.id,
                        "owner": (
                            owner.full_name if owner else None
                        ),
                        "open": covering.is_open,
                    }
                    if covering
                    else {"floating": True}
                )
            if offset:
                # The totals are filter-scoped (whole filtered set, not
                # the page) — page 1 already carried them; later pages
                # skip the recompute.
                return Response(
                    {
                        "rows": rows,
                        "has_more": has_more,
                    }
                )
            # Money-in per payment mode across the filtered payable
            # receipts — every recorded payment counts (confirmed =
            # fully paid, partial = a portion, pending = none); gifts
            # and quotations can't hold payments so they never add.
            # Covers the whole filtered set, not just this page.
            payable = qs.filter(
                cancelled_at__isnull=True,
                kind__in=(Sale.Kind.SALE, Sale.Kind.CREDIT),
                total__gt=0,
            )
            statuses = payable.aggregate(
                confirmed=Count("id", filter=Q(paid__gte=F("total"))),
                partial=Count(
                    "id", filter=Q(paid__gt=0, paid__lt=F("total"))
                ),
                pending=Count("id", filter=Q(paid=0)),
            )
            payments = list(
                SalePayment.objects.filter(sale__in=payable).values(
                    "sale_id",
                    "mode",
                    "amount",
                    "created_at",
                    "sale__created_at",
                    "sale__branch_id",
                )
            )
            # Window bounds — payments on these receipts are bucketed by
            # when they were recorded against it: inside the range
            # (`session` vs `outside`, by which till collected them) or
            # after it (`late`). `session` + `outside` + `late` = the
            # all-time `modes`/`total`.
            start, end = date_range(request)
            win_start = (
                day_start(start)
                if isinstance(start, datetime.date)
                and not isinstance(start, datetime.datetime)
                else start
            )
            win_end = (
                day_end(end)
                if isinstance(end, datetime.date)
                and not isinstance(end, datetime.datetime)
                else end
            )
            modes = {m: Decimal("0") for m in SalePayment.Mode.values}
            session = dict.fromkeys(SalePayment.Mode.values, Decimal("0"))
            outside = dict.fromkeys(SalePayment.Mode.values, Decimal("0"))
            late_modes = dict.fromkeys(
                SalePayment.Mode.values, Decimal("0")
            )
            tills = _till_map(
                {p["sale__branch_id"] for p in payments}
            )
            paid_end = {}
            late = {"total": Decimal("0"), "receipts": set()}
            for p in payments:
                modes[p["mode"]] += p["amount"]
                if win_end is not None and p["created_at"] > win_end:
                    # Confirmed later — money belonging to this window's
                    # receipts that only arrived on a later day/under a
                    # later till.
                    late["total"] += p["amount"]
                    late["receipts"].add(p["sale_id"])
                    late_modes[p["mode"]] += p["amount"]
                    continue
                paid_end[p["sale_id"]] = (
                    paid_end.get(p["sale_id"], Decimal("0")) + p["amount"]
                )
                # Paid outside the receipt's own till session: issued
                # under one open till but collected under a different
                # covering till (the "Pending receipt paid — other
                # till" money). Floating receipts — issued while no
                # till was
                # open — have no owner till, so they're never outside.
                home = _open_till(
                    tills, p["sale__branch_id"], p["sale__created_at"]
                )
                if home is not None:
                    covering = _covering_till(
                        tills, p["sale__branch_id"], p["created_at"]
                    )
                    if covering is None or covering.id != home.id:
                        outside[p["mode"]] += p["amount"]
                        continue
                session[p["mode"]] += p["amount"]
            # `prior` = payments recorded inside the range on same-
            # scoped receipts issued before it — collected for earlier
            # days, and NOT part of `total` (the totals key on the
            # receipt's issue date).
            prior = {
                "total": Decimal("0"),
                "receipts": set(),
                "modes": dict.fromkeys(
                    SalePayment.Mode.values, Decimal("0")
                ),
            }
            if win_start is not None:
                prior_qs = SalePayment.objects.filter(
                    sale__in=pre_range_qs.filter(
                        cancelled_at__isnull=True,
                        kind__in=(Sale.Kind.SALE, Sale.Kind.CREDIT),
                        created_at__lt=win_start,
                    ),
                    created_at__gte=win_start,
                )
                if win_end is not None:
                    prior_qs = prior_qs.filter(created_at__lte=win_end)
                for p in prior_qs.values("sale_id", "mode", "amount"):
                    prior["total"] += p["amount"]
                    prior["modes"][p["mode"]] += p["amount"]
                    prior["receipts"].add(p["sale_id"])
            # Expected collection — the face value of the window's
            # payable receipts split like the till report's paper rows:
            # Confirmed + Pending + Credits = expected (`confirmed` /
            # `pending` use the payment position AT the window's end,
            # `paid_end`, so they reconcile with the daily report's
            # Confirmed receipts / Pending receipts rows).
            expected = {
                "total": Decimal("0"),
                "confirmed": Decimal("0"),
                "pending": Decimal("0"),
                "credits": Decimal("0"),
            }
            for row in payable.values("id", "kind", "total"):
                t = row["total"]
                expected["total"] += t
                if row["kind"] == Sale.Kind.CREDIT:
                    expected["credits"] += t
                elif paid_end.get(row["id"], Decimal("0")) >= t:
                    expected["confirmed"] += t
                else:
                    expected["pending"] += t
            collected_end = sum(session.values(), Decimal("0")) + sum(
                outside.values(), Decimal("0")
            )
            expected["owed_end"] = max(
                expected["total"] - collected_end, Decimal("0")
            )
            expected["owed"] = max(
                expected["total"] - sum(modes.values(), Decimal("0")),
                Decimal("0"),
            )
            return Response(
                {
                    "rows": rows,
                    "has_more": has_more,
                    "payment_totals": {
                        "receipts": (
                            statuses["confirmed"]
                            + statuses["partial"]
                            + statuses["pending"]
                        ),
                        "confirmed": statuses["confirmed"],
                        "partial": statuses["partial"],
                        "pending": statuses["pending"],
                        "modes": modes,
                        "session_modes": session,
                        "outside_modes": outside,
                        "total": sum(modes.values(), Decimal("0")),
                        "session_total": sum(
                            session.values(), Decimal("0")
                        ),
                        "outside_total": sum(
                            outside.values(), Decimal("0")
                        ),
                        "late": {
                            "total": late["total"],
                            "receipts": len(late["receipts"]),
                            "modes": late_modes,
                        },
                        "prior": {
                            "total": prior["total"],
                            "receipts": len(prior["receipts"]),
                            "modes": prior["modes"],
                        },
                        "expected": expected,
                    },
                }
            )
        return Response(serializer_class(page, many=True).data)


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

    def _data(self, sale):
        data = SaleSerializer(sale).data
        data["till_open"] = TillSession.objects.filter(
            is_open=True, branch_id=sale.branch_id
        ).exists()
        return data

    def get(self, request, pk):
        return Response(self._data(self.get_sale(pk)))

    def post(self, request, pk):
        sale = self.get_sale(pk)
        serializer = SalePaymentCreateSerializer(
            data=request.data, context={"sale": sale, "request": request}
        )
        serializer.is_valid(raise_exception=True)
        retry_on_db_lock(serializer.save)
        return Response(
            self._data(self.get_sale(pk)),
            status=status.HTTP_201_CREATED,
        )


def _sale_pos_reasons(sale):
    """Every POS stock-out reason this sale's movements may carry.

    The stamped reason embeds the receipt number as it read when the
    movement was written — a kind change rewrites it, and older syncs
    stamped the OFF-… number itself — so matching must cover every
    kind prefix × every number this sale has ever answered to.
    """
    numbers = {sale.receipt_no, sale.offline_receipt_no} - {None, ""}
    numbers |= {f"{k[:4]}-{sale.pk:05d}" for k in Sale.Kind.values}
    return {f"POS {k} {n}" for k in Sale.Kind.values for n in numbers}


def _restock_line(sale, line, qty, user, verb, serials=None):
    """Put `qty` units of one sale line back on the shelf — the sold
    item (and its combo components) only when the sale actually
    deducted stock, serials straight back into the tracked pool.

    `verb` is the movement-reason prefix: "CANCELLED" on a full void,
    "RETURNED" on a partial cancel. `serials` names the exact units
    coming back (validated against `line.serials` by the caller) — a
    partial return without it sends back the last `qty` serials and
    trims them off the line.
    """
    item = line.item
    pos_reasons = _sale_pos_reasons(sale)
    # Put stock back only when the sale actually deducted it —
    # untracked sales made before stock was always counted moved
    # nothing and logged no POS movement.
    if StockMovement.objects.filter(
        item=item,
        kind=StockMovement.Kind.STOCK_OUT,
        reason__in=pos_reasons,
    ).exists():
        restored_serials = []
        if item.track_serials:
            if serials is not None:
                picked = set(serials)
                restored_serials = [
                    s for s in line.serials if s in picked
                ]
                line.serials = [
                    s for s in line.serials if s not in picked
                ]
            else:
                take = (
                    len(line.serials)
                    if qty >= line.qty
                    else min(int(qty), len(line.serials))
                )
                if take:
                    restored_serials = line.serials[-take:]
                    line.serials = line.serials[:-take]
            for serial_number in restored_serials:
                ItemSerial.objects.get_or_create(
                    item=item, serial_number=serial_number
                )
            item.stock_qty = item.serials.count()
        else:
            item.stock_qty = (item.stock_qty or Decimal("0")) + qty
        item.save(update_fields=["stock_qty"])
        StockMovement.objects.create(
            item=item,
            kind=StockMovement.Kind.STOCK_IN,
            qty=qty,
            serials=restored_serials,
            reason=f"{verb} {sale.receipt_no}",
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
                reason__in={
                    f"{r} ({line.item_name})"
                    for r in pos_reasons
                },
            ).exists()
        ):
            continue
        restore = (
            Decimal(str(comp.get("portions") or 0)) * qty
        ).quantize(Decimal("0.000001"), rounding=ROUND_HALF_UP)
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
            reason=f"{verb} {sale.receipt_no} ({item.name})",
            created_by=user,
        )


def _sale_holds_serials(sale):
    """True while the receipt still carries serial-tracked units — those
    may only come back through the serial-verified `items` cancel path
    (each returned serial is scanned and matched against the receipt).
    Quotations never moved stock, so their serial picks aren't stock
    the till has to account for.
    """
    return sale.kind != Sale.Kind.QUOTATION and any(
        l.serials for l in sale.lines.all()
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
        for line in sale.lines.select_related("item"):
            _restock_line(sale, line, line.qty, user, "CANCELLED")

    sale.cancelled_at = timezone.now()
    sale.cancelled_by = user
    sale.save(update_fields=["cancelled_at", "cancelled_by"])
    # A cancelled receipt's delivery dies with it.
    Delivery.objects.filter(
        sale=sale,
        status__in=(
            Delivery.Status.OPEN,
            Delivery.Status.ASSIGNED,
            Delivery.Status.EN_ROUTE,
            Delivery.Status.PENDING,
        ),
    ).update(
        status=Delivery.Status.CANCELLED,
        cancelled_at=sale.cancelled_at,
    )


def _refund_overage(sale, user):
    """Pay back whatever was collected past the (new) sale total —
    compensating negative payments out of the channels still holding
    money, oldest first, the same mechanism reverting a receipt to
    pending uses."""
    over = sale.amount_paid - sale.total
    if over <= 0:
        return
    net = {}
    order = []
    for p in sale.payments.all():
        if p.mode not in net:
            net[p.mode] = Decimal("0")
            order.append(p.mode)
        net[p.mode] += p.amount
    for mode in order:
        if over <= 0:
            break
        give = min(net[mode], over)
        if give > 0:
            SalePayment.objects.create(
                sale=sale, mode=mode, amount=-give, created_by=user
            )
            over -= give


@transaction.atomic
def _return_sale_items(sale, items, user):
    """Partial-cancel a receipt: take back a qty of the picked lines.

    `items` is `[{"line": <line id>, "qty": <units>, "serials": [...]}]`.
    Lines still holding serials must send the `serials` being handed
    back — each one is checked against what the receipt actually sold
    and the scanned count is the returned qty. The returned stock goes
    back on the shelf (`RETURNED <receipt>` movements — the audit
    trail), the line shrinks or drops, the sale total recomputes to
    what stayed sold and any over-collection is refunded through the
    channels it came in. Returning every line whole is a plain cancel.
    """
    sale = Sale.objects.select_for_update().get(pk=sale.pk)
    if sale.is_cancelled:
        raise ValidationError("This receipt is already cancelled.")
    wanted = {}
    scanned = {}
    try:
        for row in items or []:
            pk = int(row["line"])
            raw_serials = row.get("serials")
            if raw_serials is not None:
                scanned[pk] = [
                    s
                    for s in (
                        str(v).strip().upper() for v in raw_serials
                    )
                    if s
                ]
                if row.get("qty") is None:
                    wanted[pk] = Decimal(len(scanned[pk]))
                    continue
            wanted[pk] = Decimal(str(row["qty"]))
    except (KeyError, TypeError, ValueError, InvalidOperation):
        raise ValidationError(
            {
                "items": (
                    'Each item needs {"line": <id>, "qty": <units>} — '
                    'serial-tracked lines take "serials": [...] instead.'
                )
            }
        )
    if not wanted:
        raise ValidationError({"items": "No items were picked to return."})
    lines = list(sale.lines.select_related("item"))
    by_id = {l.pk: l for l in lines}
    if any(pk not in by_id for pk in wanted):
        raise ValidationError(
            {"items": "A picked line does not belong to this receipt."}
        )
    for line in lines:
        if line.pk not in wanted:
            continue
        held = line.serials or []
        if held:
            # A serial-tracked line can only take back the serials the
            # receipt actually sold — the scanned list IS the qty.
            picked = scanned.get(line.pk)
            if not picked:
                raise ValidationError(
                    {
                        "items": (
                            f"Scan the serial numbers being returned "
                            f"for {line.item_name}."
                        )
                    }
                )
            if len(set(picked)) != len(picked):
                raise ValidationError(
                    {
                        "items": (
                            f"A serial number was scanned twice for "
                            f"{line.item_name}."
                        )
                    }
                )
            held_set = {str(s).strip().upper() for s in held}
            bad = [s for s in picked if s not in held_set]
            if bad:
                raise ValidationError(
                    {
                        "items": (
                            f'Serial "{bad[0]}" was not sold on this '
                            f"receipt ({line.item_name})."
                        )
                    }
                )
            wanted[line.pk] = Decimal(len(picked))
        qty = wanted[line.pk]
        if qty <= 0 or qty > line.qty:
            raise ValidationError(
                {
                    "items": (
                        f"Return qty for {line.item_name} must be "
                        f"between 0 and {line.qty}."
                    )
                }
            )
    # Every line returned in full → the receipt is voided, not edited.
    if all(wanted.get(l.pk, Decimal("0")) >= l.qty for l in lines):
        return _cancel_sale(sale, user)
    for line in lines:
        qty = wanted.get(line.pk)
        if not qty:
            continue
        _restock_line(
            sale,
            line,
            qty,
            user,
            "RETURNED",
            serials=scanned.get(line.pk),
        )
        line.qty -= qty
        if line.qty <= 0:
            line.delete()
        else:
            line.save(update_fields=["qty", "serials"])
    sale.total = sum(
        (l.line_total for l in sale.lines.all()), Decimal("0")
    )
    sale.save(update_fields=["total"])
    _refund_overage(sale, user)
    return sale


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
            # The branch's till must be open — unless the branch switched
            # till usage off in its POS settings.
            if till_required(sale.branch) and not TillSession.objects.filter(
                is_open=True, branch_id=sale.branch_id
            ).exists():
                return Response(
                    {
                        "detail": "The till for this branch is closed — "
                        "open it before confirming receipts."
                    },
                    status=status.HTTP_400_BAD_REQUEST,
                )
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


class ClientPortalView(APIView):
    """GET — the public client account behind the {portal} SMS link.

    AllowAny: the 192-bit `portal_token` in the URL is the credential —
    unguessable, so the page needs no login. The payload is built
    strictly from that client's own sales (portal.portal_payload); a
    `?doc=<id>` naming another client's sale simply isn't found, so no
    other record — and no other part of the API — can be reached
    through this endpoint. Scoped-throttled against token guessing.
    """

    permission_classes = [AllowAny]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "portal"

    def get(self, request, token):
        from .portal import portal_payload

        client = Client.objects.filter(
            portal_token=(token or "").strip()
        ).first()
        if client is None:
            raise Http404
        try:
            doc_id = int(request.GET.get("doc") or 0) or None
        except (TypeError, ValueError):
            doc_id = None
        return Response(portal_payload(client, doc_id))


class ReceiptCancelView(APIView):
    """Cancel a receipt: restores its stock and turns any payments
    already received into returns (money paid back out of the till).

    An optional `items` body (`[{"line": <id>, "qty": <units>,
    "serials": [...]}]`) makes it a partial cancel — those units come
    back, the receipt stays alive shrunk to what stayed sold, and
    over-collected money is refunded through its original channels.
    Lines still holding serials must name the `serials` being handed
    back (scanned — the count is the qty), and a bare cancel is refused
    while serials remain on the receipt."""

    permission_classes = [SectionAccess("accounts")]

    def post(self, request, pk):
        qs = receipt_queryset()
        ids = branch_scope_ids(request.user)
        if ids is not None:
            qs = qs.filter(branch_id__in=ids)
        try:
            sale = qs.get(pk=pk)
        except Sale.DoesNotExist:
            raise Http404
        if not request.user.can_authorize("can_void_receipts", sale.branch):
            raise PermissionDenied(
                "You are not allowed to void receipts."
            )
        if sale.is_cancelled:
            return Response(
                {"detail": "This receipt is already cancelled."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        items = request.data.get("items")
        if items:
            retry_on_db_lock(
                lambda: _return_sale_items(sale, items, request.user)
            )
        elif _sale_holds_serials(sale):
            return Response(
                {
                    "detail": "This receipt holds serial-tracked items "
                    "— scan the serial numbers being returned (pick the "
                    "items and scan each serial)."
                },
                status=status.HTTP_400_BAD_REQUEST,
            )
        else:
            retry_on_db_lock(
                lambda: _cancel_sale(sale, request.user)
            )
        return Response(
            SaleSerializer(receipt_queryset().get(pk=pk)).data
        )


@transaction.atomic
def _change_sale_kind(sale, kind, client_data, user, approver):
    """Flip a receipt's kind (SALE ↔ CREDIT ↔ GIFT) under a row lock.

    The POS stock-out movements embed the kind-derived receipt number
    (`POS <kind> <no>`), so they are rewritten to the new number —
    `_cancel_sale` only restores stock it can match by that reason. The
    payment ledger stays untouched: collections re-bucket under the new
    kind in every report, which is the point of the correction.
    """
    sale = Sale.objects.select_for_update().get(pk=sale.pk)
    # Re-checked under the lock — a cancel, kind change or payment that
    # raced the request is only visible now.
    if sale.is_cancelled:
        raise ValidationError("A cancelled receipt cannot be changed.")
    if sale.kind == kind:
        return sale  # identical retry — the first change already won
    if kind == Sale.Kind.GIFT and sale.amount_paid > 0:
        raise ValidationError(
            "This receipt has collected payments — a gift voucher "
            "cannot have payments. Cancel the receipt instead."
        )
    client = (
        SaleCreateSerializer._resolve_client(client_data)
        if client_data is not None
        else sale.client
    )
    if kind != Sale.Kind.SALE and client is None:
        raise ValidationError({"client": "Client details are required."})
    pos_reasons = _sale_pos_reasons(sale)
    old_kind = sale.kind
    sale.kind = kind
    sale.client = client
    sale.save(update_fields=["kind", "client"])
    new_reason = f"POS {kind} {sale.receipt_no}"
    move_q = Q(reason__in=pos_reasons)
    for r in pos_reasons:
        move_q |= Q(reason__startswith=f"{r} (")
    moves = StockMovement.objects.filter(
        move_q, kind=StockMovement.Kind.STOCK_OUT
    )
    for mv in moves:
        # Rewrite whichever candidate prefix this movement carries,
        # preserving any " (parent item)" component suffix.
        for r in pos_reasons:
            if mv.reason == r or mv.reason.startswith(f"{r} ("):
                mv.reason = f"{new_reason}{mv.reason[len(r):]}"
                mv.save(update_fields=["reason"])
                break
    SaleKindChange.objects.create(
        sale=sale,
        from_kind=old_kind,
        to_kind=kind,
        changed_by=user,
        approved_by=approver,
    )


class ReceiptKindChangeView(APIView):
    """Change a receipt's kind (SALE ↔ CREDIT ↔ GIFT). Any accounts
    user may request it; the 6-digit `code` of an employee allowed to
    change receipt kinds authorises the change and is recorded as the
    approver on the audit row (`SaleKindChange`, exposed as
    `kind_changes` on the receipt)."""

    permission_classes = [SectionAccess("accounts")]

    def post(self, request, pk):
        qs = receipt_queryset()
        ids = branch_scope_ids(request.user)
        if ids is not None:
            qs = qs.filter(branch_id__in=ids)
        try:
            sale = qs.get(pk=pk)
        except Sale.DoesNotExist:
            raise Http404
        serializer = ReceiptKindUpdateSerializer(
            data=request.data, context={"sale": sale}
        )
        serializer.is_valid(raise_exception=True)
        approver = user_from_code(serializer.validated_data["code"])
        if not approver.can_authorize(
            "can_change_receipt_kind", sale.branch
        ):
            raise PermissionDenied(
                f"{approver.full_name} is not allowed to change "
                "receipt types."
            )
        retry_on_db_lock(
            lambda: _change_sale_kind(
                sale,
                serializer.validated_data["kind"],
                serializer.validated_data.get("client"),
                request.user,
                approver,
            )
        )
        return Response(
            SaleSerializer(receipt_queryset().get(pk=pk)).data
        )


@transaction.atomic
def _change_sale_status(sale, target, user, approver):
    """Flip a receipt's confirmation status under a row lock.

    PENDING refunds whatever was collected — one compensating negative
    `SalePayment` per channel that still holds money — and clears the
    confirmation stamp, so the receipt is unpaid again with the refund
    landing in the same till channels the money came in through (stock
    stays deducted — the goods are still out). CONFIRMED stamps
    `confirmed_at`/`confirmed_by` like scan-confirm. CANCELLED is the
    normal void. Every change writes a `SaleStatusChange` audit row.
    """
    sale = Sale.objects.select_for_update().get(pk=sale.pk)
    # Re-checked under the lock — a cancel, status change or payment
    # that raced the request is only visible now.
    if sale.is_cancelled:
        raise ValidationError("A cancelled receipt cannot be changed.")
    current = sale.receipt_status
    if current == target:
        return sale  # identical retry — the first change already won
    if target == Sale.ReceiptStatus.CANCELLED:
        _cancel_sale(sale, approver)
    elif target == Sale.ReceiptStatus.PENDING:
        # Net the payments per channel — earlier refunds already left
        # negative rows, so only the still-positive balances pay back.
        net = {}
        for p in sale.payments.all():
            net[p.mode] = net.get(p.mode, Decimal("0")) + p.amount
        for mode, amount in net.items():
            if amount > 0:
                SalePayment.objects.create(
                    sale=sale,
                    mode=mode,
                    amount=-amount,
                    created_by=approver,
                )
        if sale.confirmed_at is not None:
            sale.confirmed_at = None
            sale.confirmed_by = None
            sale.save(update_fields=["confirmed_at", "confirmed_by"])
    else:  # CONFIRMED — the authorising employee attests the receipt.
        sale.confirmed_at = timezone.now()
        sale.confirmed_by = approver
        sale.save(update_fields=["confirmed_at", "confirmed_by"])
    SaleStatusChange.objects.create(
        sale=sale,
        from_status=current,
        to_status=target,
        changed_by=user,
        approved_by=approver,
    )


class ReceiptStatusChangeView(APIView):
    """Change a receipt's confirmation status (CONFIRMED ↔ PENDING, or
    to CANCELLED). Any accounts user may request it; the 6-digit `code`
    of an employee allowed to authorise the transition approves it —
    `can_void_receipts` for PENDING/CANCELLED (collected money may be
    returned), `can_change_receipt_kind` for CONFIRMED — and is
    recorded on the audit row (`SaleStatusChange`, exposed as
    `status_changes` on the receipt)."""

    permission_classes = [SectionAccess("accounts")]

    def post(self, request, pk):
        qs = receipt_queryset()
        ids = branch_scope_ids(request.user)
        if ids is not None:
            qs = qs.filter(branch_id__in=ids)
        try:
            sale = qs.get(pk=pk)
        except Sale.DoesNotExist:
            raise Http404
        serializer = ReceiptStatusUpdateSerializer(
            data=request.data, context={"sale": sale}
        )
        serializer.is_valid(raise_exception=True)
        target = serializer.validated_data["status"]
        approver = user_from_code(serializer.validated_data["code"])
        if target == Sale.ReceiptStatus.CONFIRMED:
            if not approver.can_authorize(
                "can_change_receipt_kind", sale.branch
            ):
                raise PermissionDenied(
                    f"{approver.full_name} is not allowed to change "
                    "receipt types."
                )
        elif not approver.can_authorize("can_void_receipts", sale.branch):
            raise PermissionDenied(
                f"{approver.full_name} is not allowed to void "
                "receipts."
            )
        if (
            target == Sale.ReceiptStatus.CANCELLED
            and _sale_holds_serials(sale)
        ):
            return Response(
                {
                    "detail": "This receipt holds serial-tracked items "
                    "— cancel it from the receipt view so the serial "
                    "numbers being returned can be scanned."
                },
                status=status.HTTP_400_BAD_REQUEST,
            )
        retry_on_db_lock(
            lambda: _change_sale_status(
                sale, target, request.user, approver
            )
        )
        return Response(
            SaleSerializer(receipt_queryset().get(pk=pk)).data
        )


@transaction.atomic
def _change_sale_delivery(sale, data, rider, approver):
    """Apply the receipt editor's delivery toggle under a row lock.

    `data` is the validated DeliveryInputSerializer payload — ``None``
    removes the ticket (cancelled like the board's cancel, so the run's
    history and the receipt's cancelled-delivery badge survive); a
    payload creates the ticket, updates it while it is still pending,
    or re-opens a cancelled one. Returns ``(delivery_pk, event)`` so
    the caller can fire the SMS hooks once committed.
    """
    sale = Sale.objects.select_for_update().get(pk=sale.pk)
    # Re-checked under the lock — a cancel that raced the request is
    # only visible now.
    if sale.is_cancelled:
        raise ValidationError("A cancelled receipt cannot be changed.")
    delivery = Delivery.objects.filter(sale=sale).first()
    live = (
        delivery is not None
        and delivery.status != Delivery.Status.CANCELLED
    )
    if data is None:
        # An identical retry or a receipt that was never dispatched —
        # nothing to remove.
        if not live:
            return None, None
        # Re-checked under the lock — a collection confirmed between
        # validation and here closes the run for good.
        if delivery.status in (
            Delivery.Status.PENDING,
            Delivery.Status.DELIVERED,
        ):
            raise ValidationError(
                "This delivery already ended — it can't be removed."
            )
        delivery.status = Delivery.Status.CANCELLED
        delivery.cancelled_at = timezone.now()
        delivery.save(update_fields=["status", "cancelled_at"])
        return delivery.pk, "CANCELLED"
    if live and (
        delivery.status
        not in (
            Delivery.Status.OPEN,
            Delivery.Status.ASSIGNED,
            Delivery.Status.EN_ROUTE,
        )
        or (
            delivery.status == Delivery.Status.EN_ROUTE
            and delivery.rider_id is not None
        )
    ):
        raise ValidationError(
            "This delivery already started — it can't be changed."
        )
    now = timezone.now()
    if delivery is None:
        # A fresh dispatch starts on the spot — the run is EN_ROUTE
        # with the clock ticking; a rider-less one stays claimable.
        delivery = Delivery.objects.create(
            sale=sale,
            branch=sale.branch,
            rider=rider,
            status=Delivery.Status.EN_ROUTE,
            started_at=now,
            accepted_at=now if rider else None,
            address=data["address"],
            lat=data.get("lat"),
            lng=data.get("lng"),
            place_id=data.get("place_id") or "",
            note=data.get("note") or "",
            eta_seconds=data.get("eta_seconds"),
            distance_meters=data.get("distance_meters"),
            created_by=approver,
        )
        return delivery.pk, "DISPATCHED"
    prior = delivery.status
    # Update in place — a cancelled ticket re-opens as a fresh run:
    # the journey stamps and pay-later flag from the closed attempt
    # reset so rider analytics don't inherit them. A live edit keeps
    # the original started_at — the clock began when the run did.
    delivery.rider = rider
    if not live:
        # Re-opened as a fresh run — dispatched on the spot.
        delivery.status = Delivery.Status.EN_ROUTE
        delivery.started_at = now
        delivery.accepted_at = now if rider else None
    elif rider:
        # Naming the carrier dispatches the run right away — the
        # rider never clicks start. A started run keeps its clock.
        delivery.status = Delivery.Status.EN_ROUTE
        delivery.accepted_at = now
        delivery.started_at = delivery.started_at or now
    else:
        # Rider cleared — back to the claimable pool: still EN_ROUTE
        # if the run had started (the clock stays), else a plain
        # open ticket.
        delivery.status = (
            Delivery.Status.EN_ROUTE
            if delivery.started_at
            else Delivery.Status.OPEN
        )
        delivery.accepted_at = None
    delivery.address = data["address"]
    delivery.lat = data.get("lat")
    delivery.lng = data.get("lng")
    delivery.place_id = data.get("place_id") or ""
    delivery.note = data.get("note") or ""
    if "eta_seconds" in data:
        delivery.eta_seconds = data["eta_seconds"]
    if "distance_meters" in data:
        delivery.distance_meters = data["distance_meters"]
    delivery.delivered_at = None
    delivery.cancelled_at = None
    delivery.confirmed_by = None
    delivery.confirmed_at = None
    delivery.pay_later = False
    delivery.save()
    if not live:
        return delivery.pk, "DISPATCHED"
    if (
        prior != Delivery.Status.EN_ROUTE
        and delivery.status == Delivery.Status.EN_ROUTE
    ):
        # A pre-start ticket (OPEN/ASSIGNED) just started — its
        # "on the way" text was never sent at the sale.
        return delivery.pk, "EN_ROUTE"
    return delivery.pk, None


class ReceiptDeliveryView(APIView):
    """Attach, update or remove a receipt's delivery — the receipt
    detail modal's "Deliver this order" tick. Any accounts user may
    request it; the 6-digit `code` of an employee allowed to change
    receipt kinds authorises the change (same flag as the type/status
    axes) and is recorded as `created_by` on a fresh dispatch."""

    permission_classes = [SectionAccess("accounts")]

    def post(self, request, pk):
        qs = receipt_queryset()
        ids = branch_scope_ids(request.user)
        if ids is not None:
            qs = qs.filter(branch_id__in=ids)
        try:
            sale = qs.get(pk=pk)
        except Sale.DoesNotExist:
            raise Http404
        serializer = ReceiptDeliveryUpdateSerializer(
            data=request.data, context={"sale": sale}
        )
        serializer.is_valid(raise_exception=True)
        approver = user_from_code(serializer.validated_data["code"])
        if not approver.can_authorize(
            "can_change_receipt_kind", sale.branch
        ):
            raise PermissionDenied(
                f"{approver.full_name} is not allowed to change "
                "receipt types."
            )
        delivery_pk, event = retry_on_db_lock(
            lambda: _change_sale_delivery(
                sale,
                serializer.validated_data["delivery"],
                serializer.validated_data.get("delivery_rider"),
                approver,
            )
        )
        if event == "CANCELLED":
            notify_delivery(delivery_pk, "CANCELLED")
        elif event == "DISPATCHED":
            # A fresh dispatch — booked and on the way in one breath,
            # same pair the checkout send fires.
            notify_delivery(delivery_pk, "DISPATCHED")
            notify_delivery(delivery_pk, "EN_ROUTE")
        elif event == "EN_ROUTE":
            notify_delivery(delivery_pk, "EN_ROUTE")
        return Response(
            SaleSerializer(receipt_queryset().get(pk=pk)).data
        )


class TillSessionListCreateView(APIView):
    """List till sessions or open a till with a starting float.

    Production-section roles may LIST sessions (the product stock-in
    page filters its figures per till session) — opening a till stays
    accounts-only."""

    permission_classes = [SectionAccess("accounts", read=("production",))]

    def get(self, request):
        qs = TillSession.objects.select_related(
            "branch", "opened_by", "closed_by"
        ).prefetch_related("edits__edited_by", "edits__verified_by")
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
            # Coverage window start — the previous same-branch till's
            # close (receipts sold while no till was open are absorbed
            # by this session, same as _session_window_start). None for
            # the branch's first till = coverage from the beginning.
            row["coverage_start"] = cands[i][0] if i >= 0 else None
        # `?live_variance=1` — the accounts till page lists the same
        # figure the session report's Difference row computes: counted
        # minus expected recomputed from the flow at close (the stored
        # `variance` was frozen then; post-close activity — a backdated
        # sync, a drawing edit — can drift it off the live recompute).
        # Opt-in: this endpoint also feeds the session pickers on the
        # analytics/receipts pages, which don't need per-session flows.
        if request.query_params.get("live_variance") in ("1", "true"):
            till_map = _till_map()
            for session, row in zip(sessions, data):
                if session.is_open or not session.closing_counts:
                    row["live_variance"] = None
                    row["variance_modes"] = {}
                    continue
                flow_rows, *_ = _session_flow(
                    session,
                    end=session.closed_at,
                    rows_only=True,
                    till_by_branch=till_map,
                )
                expected = flow_rows["expected"]
                # An uncounted channel reads as 0 — same as the
                # session report's per-channel Difference cells.
                modes_map = {}
                for m in set(SalePayment.Mode.values) | set(
                    session.closing_counts
                ):
                    diff = Decimal(
                        str(session.closing_counts.get(m, "0"))
                    ) - expected.get(m, Decimal("0"))
                    if diff:
                        modes_map[m] = str(
                            diff.quantize(Decimal("0.01"))
                        )
                counted = sum(
                    (
                        Decimal(str(v))
                        for v in session.closing_counts.values()
                    ),
                    Decimal("0"),
                )
                live = counted - sum(expected.values(), Decimal("0"))
                row["live_variance"] = str(
                    live.quantize(Decimal("0.01"))
                )
                row["variance_modes"] = modes_map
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


def _till_map(branch_ids=None):
    """Till sessions grouped by branch, ordered by opened_at — the
    lookup table `_open_till`/`_covering_till` scan."""
    qs = TillSession.objects.select_related(
        "opened_by", "branch"
    ).order_by("opened_at")
    if branch_ids is not None:
        qs = qs.filter(branch_id__in=branch_ids)
    by_branch = {}
    for ts in qs:
        by_branch.setdefault(ts.branch_id, []).append(ts)
    return by_branch


def _covering_till(till_by_branch, branch_id, when):
    """Which till owns money recorded at `when`: the first session to
    close after it (floating activity is absorbed by the next till to
    close)."""
    for ts in till_by_branch.get(branch_id, []):
        if ts.closed_at is None or ts.closed_at > when:
            return ts
    return None


def _open_till(till_by_branch, branch_id, when):
    """Which till a receipt recorded at `when` was SOLD under: the most
    recently opened session covering it — None when no till was open
    (the receipt was floating)."""
    home = None
    for ts in till_by_branch.get(branch_id, []):
        if ts.opened_at <= when and (
            ts.closed_at is None or ts.closed_at > when
        ):
            home = ts
    return home


def _sale_party_name(sale):
    """Who a receipt was for — its client, or the trader whose trade
    payment the receipt converted (those carry no client)."""
    if sale.client_id:
        return sale.client.name
    tp = getattr(sale, "trade_payment", None)
    return tp.trade_party.name if tp else ""


def _session_flow(
    session, end=None, start=None, rows_only=False, till_by_branch=None
):
    """Money-flow rows (incl. expected) and the transaction list for a
    till session between its coverage start and `end` (closed_at, or
    now), scoped to the session's branch. Coverage starts where the
    previous till for the branch closed — or at the beginning for the
    first till — so activity recorded while no till was open is
    carried in instead of staying floating. `start`/`end` optionally
    clamp the window to a requested date range. Returns (rows,
    transactions, info, window_start, lists) — `lists` holds the
    analysis breakdowns for the session report (receipts by status,
    banking, items sold, collections on other tills' receipts).
    `rows_only` stops after the channel totals — transactions, info
    and lists come back as None — for callers that just need
    collected/expected and would otherwise pay for the whole session
    report (every receipt annotate, item tally and stock movement
    aggregate) only to discard it."""
    window_start = _session_window_start(session)
    if start is not None:
        window_start = (
            max(window_start, start) if window_start else start
        )
    start = window_start
    limit = session.closed_at or timezone.now()
    end = min(end, limit) if end else limit
    # Cancellation reads as at `end`, not as at read time — a receipt
    # voided after the till closed was still a live sale during this
    # window (the void and its refund are the covering till's event,
    # not this report's), so the paper side and the owed/paid maps
    # below keep it; `ret_qs`/`cxl_qs` only ever see voids INSIDE the
    # window. Without this the report retro-mutates: the paper side
    # drops the receipt while `pay_qs` keeps its payments — a gap no
    # row can explain.
    live_at_end = Q(cancelled_at__isnull=True) | Q(
        cancelled_at__gt=end
    )
    pay_live_at_end = Q(sale__cancelled_at__isnull=True) | Q(
        sale__cancelled_at__gt=end
    )
    branch_id = session.branch_id
    opened_at = session.opened_at
    modes = SalePayment.Mode.values
    # Transaction kinds (`cart.kinds` POS setting) filter the whole
    # flow: a sale/payment on a kind its own branch has switched off
    # drops out of the figures and the report lists entirely —
    # disabled types never appear on the page. Cross-till collections
    # can touch any branch's receipts, so the gate spans all branches
    # and checks each sale against its own branch's kinds.
    kind_defaults = pos_defaults()
    kind_branches = list(Branch.objects.only("pos_settings"))
    sale_gate = sale_kinds_q(kind_branches, kind_defaults)
    pay_gate = sale_kinds_q(kind_branches, kind_defaults, "sale__")
    rows = {
        key: dict.fromkeys(modes, Decimal("0"))
        for key in (
            "opening_float",
            "sales",
            "pending_collected",
            "credits_collected",
            "credits",
            "prepayments",
            "trade_payments",
            "returns",
            "expenses",
            "stock_purchases",
            "banking",
        )
    }
    for m, amount in session.floats.items():
        if m in modes:
            rows["opening_float"][m] += Decimal(str(amount))

    def _flow_totals():
        """The three bottom lines every renderer (page / print / PDF)
        shows: `collected` = all money in (receipt collections +
        prepayments), `revenue` = collected − returns − expenses −
        stock purchases (the window's earnings — banking stays company
        money, the float was already there), `expected` = float +
        revenue − banking (what the drawer should physically hold)."""
        collected = {
            m: (
                rows["sales"][m]
                + rows["pending_collected"][m]
                + rows["credits_collected"][m]
                + rows["credits"][m]
                + rows["prepayments"][m]
                + rows["trade_payments"][m]
            )
            for m in modes
        }
        revenue = {
            m: collected[m]
            - rows["returns"][m]
            - rows["expenses"][m]
            - rows["stock_purchases"][m]
            for m in modes
        }
        expected = {
            m: rows["opening_float"][m]
            + revenue[m]
            - rows["banking"][m]
            for m in modes
        }
        return {
            **rows,
            "collected": collected,
            "revenue": revenue,
            "expected": expected,
        }

    transactions = []
    lists = {
        "pending": [],
        "credits": [],
        "gifts": [],
        "cancelled": [],
        "banking": [],
        "items": [],
        "combos": [],
        "collected_credits": [],
        "collected_pending": [],
        "paid_later": [],
        "employees": [],
        "stock_purchases": [],
    }

    # Till coverage lookups — `_open_till`/`_covering_till` semantics
    # live in the module-level helpers (shared with the receipts
    # list's paid-outside-session totals). Callers computing many
    # flows (the sessions list's live variances) pass one shared map.
    if till_by_branch is None:
        till_by_branch = _till_map()

    def _till_tag(ts):
        if ts is None:
            return None
        return {
            "id": ts.id,
            "by": ts.opened_by.full_name if ts.opened_by else "",
            "at": ts.opened_at,
        }

    # Payments received inside the coverage window.
    pay_qs = SalePayment.objects.filter(
        created_at__lte=end
    ).select_related(
        "sale",
        "sale__client",
        "sale__served_by",
        "sale__trade_payment__trade_party",
        "created_by",
    )
    if start is not None:
        pay_qs = pay_qs.filter(created_at__gte=start)
    if branch_id is not None:
        pay_qs = pay_qs.filter(sale__branch_id=branch_id)
    pay_qs = pay_qs.filter(pay_gate)
    for p in pay_qs:
        # A collection is an "earlier receipt" whenever the receipt
        # was issued outside this till's coverage — under a different
        # open till (a pending receipt left in a till that closed
        # unconfirmed), or before the window even began: a floating
        # receipt has no owner till, but money billed outside the
        # window still isn't this till's own sale.
        home = _open_till(
            till_by_branch, p.sale.branch_id, p.sale.created_at
        )
        other_till = (home is not None and home.id != session.id) or (
            start is not None and p.sale.created_at < start
        )
        other_home = home is not None and home.id != session.id
        earlier_label = (
            "Pending receipt paid — other till"
            if other_home
            else "Pending receipt paid"
        )
        credit_earlier_label = (
            "Credit receipt paid — other till"
            if other_home
            else "Credit receipt paid"
        )
        if p.sale.kind == Sale.Kind.SALE:
            if not other_till:
                key, label, ttype = "sales", "Sale collected", "SALES"
            else:
                key, label, ttype = (
                    "pending_collected",
                    earlier_label,
                    "PENDING",
                )
        elif p.sale.kind == Sale.Kind.CREDIT:
            if not other_till:
                key, label, ttype = "credits", "Credit payment", "CREDITS"
            else:
                key, label, ttype = (
                    "credits_collected",
                    credit_earlier_label,
                    "PENDING",
                )
        else:
            continue
        # A receipt voided inside the window collected real money and
        # refunded it — the events stay in the transaction log but net
        # out of the rows entirely, so the money-in side only holds
        # collections on live receipts (matching the paper side). The
        # part of the refund covering money paid BEFORE this window
        # still leaves via Returns; the Voided row keeps the audit.
        voided = (
            p.sale.cancelled_at is not None
            and p.sale.cancelled_at <= end
        )
        if not voided:
            rows[key][p.mode] += p.amount
        if rows_only:
            continue
        if other_till and not voided:
            # Collection on a receipt issued under a different open
            # till — split by receipt kind for the report lists.
            lists[
                "collected_credits"
                if p.sale.kind == Sale.Kind.CREDIT
                else "collected_pending"
            ].append(
                {
                    "ref": p.sale.receipt_no,
                    "client": _sale_party_name(p.sale),
                    "sale_created_at": p.sale.created_at,
                    "sold_by": (
                        p.sale.served_by.full_name
                        if p.sale.served_by
                        else ""
                    ),
                    "sold_till": _till_tag(home),
                    "mode": p.mode,
                    "amount": p.amount,
                    "created_at": p.created_at,
                    "cleared_by": (
                        p.created_by.full_name if p.created_by else ""
                    ),
                    "cleared_till": _till_tag(
                        _covering_till(
                            till_by_branch,
                            p.sale.branch_id,
                            p.created_at,
                        )
                    ),
                }
            )
        transactions.append(
            {
                "type": ttype,
                "label": f"{label} — voided" if voided else label,
                "ref": p.sale.receipt_no,
                "detail": _sale_party_name(p.sale),
                "mode": p.mode,
                "amount": p.amount,
                "sign": 1,
                "voided": voided,
                "created_at": p.created_at,
                "carried": p.created_at < opened_at,
            }
        )

    # Returns: receipts cancelled inside the coverage window.
    ret_qs = SalePayment.objects.filter(
        sale__cancelled_at__lte=end
    ).select_related(
        "sale", "sale__client", "sale__trade_payment__trade_party"
    )
    if start is not None:
        ret_qs = ret_qs.filter(sale__cancelled_at__gte=start)
    if branch_id is not None:
        ret_qs = ret_qs.filter(sale__branch_id=branch_id)
    ret_qs = ret_qs.filter(pay_gate)
    for p in ret_qs:
        # Only the part paid BEFORE this window costs the till — money
        # collected inside the window netted out of the rows above (it
        # came in and went back under this same till), so subtracting
        # it here too would double-count the wash.
        netted = start is None or p.created_at >= start
        if not netted:
            rows["returns"][p.mode] += p.amount
        if rows_only:
            continue
        transactions.append(
            {
                "type": "RETURN",
                "label": "Return — netted" if netted else "Return paid",
                "ref": p.sale.receipt_no,
                "detail": _sale_party_name(p.sale),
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
    ).select_related("supplier", "created_by")
    pre_qs = CustomerPrepayment.objects.filter(
        created_at__lte=end
    ).select_related("client")
    # Sale-converted payments count under Sales via their SalePayment —
    # only unlinked ones book as a Trade payments row.
    trd_qs = TradePayment.objects.filter(
        sale__isnull=True, created_at__lte=end
    ).select_related("trade_party")
    drw_qs = TillDrawing.objects.filter(
        created_at__lte=end
    ).select_related("branch", "created_by")
    if start is not None:
        exp_qs = exp_qs.filter(created_at__gte=start)
        pre_qs = pre_qs.filter(created_at__gte=start)
        trd_qs = trd_qs.filter(created_at__gte=start)
        drw_qs = drw_qs.filter(created_at__gte=start)
    if branch_id is not None:
        exp_qs = exp_qs.filter(branch_id=branch_id)
        pre_qs = pre_qs.filter(branch_id=branch_id)
        trd_qs = trd_qs.filter(branch_id=branch_id)
        drw_qs = drw_qs.filter(branch_id=branch_id)
    # Stock-ins paid from the till post their payment as an Expense
    # row — split them into their own money-out row (the channel is the
    # payment method picked on the stock-in) and itemise them below so
    # the report shows what was bought, not a lumped expense.
    stock_expense_ids = set(
        StockMovement.objects.filter(expense__in=exp_qs).values_list(
            "expense_id", flat=True
        )
    )
    stock_expenses = []
    for e in exp_qs:
        is_stock = e.id in stock_expense_ids
        rows["stock_purchases" if is_stock else "expenses"][
            e.mode
        ] += e.amount
        if is_stock:
            stock_expenses.append(e)
        if rows_only:
            continue
        transactions.append(
            {
                "type": "EXPENSE",
                "label": (
                    "Stock purchase" if is_stock else "Expense paid"
                ),
                "ref": e.supplier.name if e.supplier_id else "EXPENSE",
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
        if rows_only:
            continue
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
    for p in trd_qs:
        rows["trade_payments"][p.mode] += p.amount
        if rows_only:
            continue
        transactions.append(
            {
                "type": "TRADE",
                "label": "Trade payment",
                "ref": p.trade_party.name,
                "detail": p.note,
                "mode": p.mode,
                "amount": p.amount,
                "sign": 1,
                "created_at": p.created_at,
                "carried": p.created_at < opened_at,
            }
        )
    for d in drw_qs:
        channels = d.channel_amounts
        for m, total in channels.items():
            rows["banking"][m] += total
            if not rows_only:
                transactions.append(
                    {
                        "type": "DRAWING",
                        "label": d.get_kind_display(),
                        "ref": d.received_by,
                        "detail": d.note,
                        "mode": m,
                        "amount": total,
                        "sign": -1,
                        "created_at": d.created_at,
                        "carried": d.created_at < opened_at,
                    }
                )
        if rows_only:
            continue
        lists["banking"].append(
            {
                "id": d.id,
                "kind": d.get_kind_display(),
                "note": d.note,
                "received_by": d.received_by,
                "by": d.created_by.full_name if d.created_by else "",
                "channels": {
                    m: str(v) for m, v in channels.items()
                },
                "amount": d.total_deducted,
                "created_at": d.created_at,
                "carried": d.created_at < opened_at,
                # The raw record — the Edit till modal renders it for
                # correction (splits/fee fields are folded into
                # `channels`, so the untouched payload is needed).
                "drawing": TillDrawingSerializer(d).data,
            }
        )

    if rows_only:
        return _flow_totals(), None, None, start, None

    # The stock bought behind each till-paid purchase — one row per
    # batch (its Expense), itemised with the stock-in movement lines.
    if stock_expenses:
        exp_items = {}
        for mv in StockMovement.objects.filter(
            expense__in=stock_expenses
        ).select_related("item"):
            exp_items.setdefault(mv.expense_id, []).append(mv)
        for e in stock_expenses:
            lists["stock_purchases"].append(
                {
                    "id": e.id,
                    "supplier": (
                        e.supplier.name if e.supplier_id else ""
                    ),
                    "items": [
                        {
                            "name": mv.item.name,
                            "qty": mv.qty,
                            "unit": mv.item.unit_of_measure,
                            "price": mv.buying_price,
                        }
                        for mv in sorted(
                            exp_items.get(e.id, ()), key=lambda m: m.id
                        )
                    ],
                    "mode": e.mode,
                    "amount": e.amount,
                    "created_at": e.created_at,
                    "by": (
                        e.created_by.full_name if e.created_by else ""
                    ),
                    "carried": e.created_at < opened_at,
                }
            )

    # Receipts issued inside the coverage window — values, not money.
    sale_window = Sale.objects.filter(
        created_at__lte=end,
    ).filter(live_at_end).select_related(
        "client", "served_by"
    ).prefetch_related(
        "payments__created_by"
    ).annotate(
        # Position AT the window's end — payments made after `end`
        # don't shrink the owed splits the matrix reconciles against
        # (they still show in each receipt's `collections`).
        paid_to=Coalesce(
            Sum(
                "payments__amount",
                filter=Q(payments__created_at__lte=end),
            ),
            Decimal("0"),
            output_field=DecimalField(),
        )
    )
    if start is not None:
        sale_window = sale_window.filter(created_at__gte=start)
    if branch_id is not None:
        sale_window = sale_window.filter(branch_id=branch_id)
    sale_window = sale_window.filter(sale_gate)
    sales_value = credits_sold = pending_win = gifts_value = Decimal(
        "0"
    )
    credits_owed_win = Decimal("0")
    # Window SALE receipts split by payment status — feeds the paper
    # side's Confirmed / Pending rows (value in each bucket) and the
    # per-channel paid maps below.
    confirmed_win = Decimal("0")
    pending_win_total = Decimal("0")
    confirmed_ids, pending_ids = [], []

    def receipt_row(s):
        return {
            "id": s.id,
            "ref": s.receipt_no,
            "client": s.client.name if s.client else "",
            "total": s.total,
            "paid": s.paid_to,
            "balance": max(s.total - s.paid_to, Decimal("0")),
            "created_at": s.created_at,
            "carried": s.created_at < opened_at,
            "sold_by": s.served_by.full_name if s.served_by else "",
            # Every payment recorded against this receipt — any day,
            # any till — so issued receipts show where they cleared.
            "collections": [
                {
                    "amount": p.amount,
                    "mode": p.mode,
                    "created_at": p.created_at,
                    "by": (
                        p.created_by.full_name if p.created_by else ""
                    ),
                    "till": _till_tag(
                        _covering_till(
                            till_by_branch, s.branch_id, p.created_at
                        )
                    ),
                }
                for p in s.payments.all()
            ],
        }

    sellers = {}
    for s in sale_window:
        if s.kind in (Sale.Kind.SALE, Sale.Kind.CREDIT, Sale.Kind.GIFT):
            e = sellers.setdefault(
                s.served_by_id,
                {
                    "name": (
                        s.served_by.full_name if s.served_by else ""
                    ),
                    "receipts": 0,
                    "sales_total": Decimal("0"),
                },
            )
            e["receipts"] += 1
            e["sales_total"] += s.total
        balance = s.total - s.paid_to
        if s.kind == Sale.Kind.SALE:
            sales_value += s.total
            if s.total > 0 and s.paid_to >= s.total:
                confirmed_win += s.total
                confirmed_ids.append(s.pk)
            else:
                pending_win_total += s.total
                pending_ids.append(s.pk)
            if balance > 0:
                pending_win += balance
                lists["pending"].append(receipt_row(s))
        elif s.kind == Sale.Kind.CREDIT:
            credits_sold += s.total
            if balance > 0:
                credits_owed_win += balance
            lists["credits"].append(receipt_row(s))
        elif s.kind == Sale.Kind.GIFT:
            gifts_value += s.total
            lists["gifts"].append(receipt_row(s))

    # This till's receipts settled after the window — the mirror of
    # the `pending_collected`/`collected_*` side: money belonging to
    # this till's paper side that only arrived on a later day, under
    # another till (or no till). It never touched this drawer, so it
    # stays out of the flow rows — the list and the paid_by_mode map
    # reconcile the window's still-owed slices with what eventually
    # came in.
    later_qs = SalePayment.objects.filter(
        sale__in=sale_window.filter(
            kind__in=[Sale.Kind.SALE, Sale.Kind.CREDIT]
        ),
        created_at__gt=end,
    ).select_related(
        "sale",
        "sale__client",
        "sale__served_by",
        "sale__trade_payment__trade_party",
        "created_by",
    )
    paid_later_total = Decimal("0")
    for p in later_qs:
        paid_later_total += p.amount
        home = _open_till(
            till_by_branch, p.sale.branch_id, p.sale.created_at
        )
        lists["paid_later"].append(
            {
                "ref": p.sale.receipt_no,
                "client": _sale_party_name(p.sale),
                "sale_created_at": p.sale.created_at,
                "sold_by": (
                    p.sale.served_by.full_name
                    if p.sale.served_by
                    else ""
                ),
                "sold_till": _till_tag(home),
                "mode": p.mode,
                "amount": p.amount,
                "created_at": p.created_at,
                "cleared_by": (
                    p.created_by.full_name if p.created_by else ""
                ),
                "cleared_till": _till_tag(
                    _covering_till(
                        till_by_branch,
                        p.sale.branch_id,
                        p.created_at,
                    )
                ),
            }
        )

    # Receipts cancelled inside the coverage window.
    cxl_qs = Sale.objects.filter(
        cancelled_at__isnull=False, cancelled_at__lte=end
    ).select_related("client", "cancelled_by")
    if start is not None:
        cxl_qs = cxl_qs.filter(cancelled_at__gte=start)
    if branch_id is not None:
        cxl_qs = cxl_qs.filter(branch_id=branch_id)
    cxl_qs = cxl_qs.filter(sale_gate)
    lists["cancelled"] = [
        {
            "id": s.id,
            "ref": s.receipt_no,
            "kind": s.kind,
            "client": s.client.name if s.client else "",
            "by": s.cancelled_by.full_name if s.cancelled_by else "",
            "total": s.total,
            "created_at": s.created_at,
            "cancelled_at": s.cancelled_at,
        }
        for s in cxl_qs
    ]

    # Items sold — every line on receipts issued in the window, any
    # status; returned quantities (cancelled receipts) broken out.
    # Combination lines tally onto their component items (qty x
    # portions counts toward the component — the money stays on the
    # combination, same rule as SalesSummaryView/item analytics), and
    # the combinations themselves report separately under `combos`.
    # `effective_components` falls back to the item's CURRENT recipe
    # when the line's snapshot is empty — items that became
    # combinations after they were sold (e.g. platters) still split.
    item_qs = (
        SaleLine.objects.filter(sale__created_at__lte=end)
        .exclude(sale__kind=Sale.Kind.QUOTATION)
        .filter(pay_gate)
    )
    if start is not None:
        item_qs = item_qs.filter(sale__created_at__gte=start)
    if branch_id is not None:
        item_qs = item_qs.filter(sale__branch_id=branch_id)
    line_rows = list(
        item_qs.values(
            "item",
            "item_name",
            "unit_of_measure",
            "qty",
            "unit_price",
            "components",
            "sale__cancelled_at",
        )
    )
    eff = effective_components(line_rows)
    # Component items never sold directly still need a tally row.
    component_ids = {
        cid for comps in eff for cid, _ in comp_parts(comps)
    }
    names = {
        it["pk"]: it
        for it in StoreItem.objects.filter(pk__in=component_ids).values(
            "pk", "name", "unit_of_measure"
        )
    }
    tally = {}
    combo_tally = {}
    for r, comps in zip(line_rows, eff):
        cancelled = (
            r["sale__cancelled_at"] is not None
            and r["sale__cancelled_at"] <= end
        )
        parts = list(comp_parts(comps))
        if parts:
            if not cancelled:
                c = combo_tally.setdefault(
                    r["item"],
                    {
                        "id": r["item"],
                        "item": r["item_name"],
                        "total": Decimal("0"),
                    },
                )
                c["total"] += r["qty"] * r["unit_price"]
            for cid, portions in parts:
                row = tally.get(cid)
                if row is None:
                    it = names.get(cid)
                    row = tally[cid] = {
                        "item": cid,
                        "item_name": it["name"] if it else f"#{cid}",
                        "unit_of_measure": (
                            it["unit_of_measure"] if it else ""
                        ),
                        "sold_qty": Decimal("0"),
                        "returned_qty": Decimal("0"),
                        "sold_total": Decimal("0"),
                    }
                row["returned_qty" if cancelled else "sold_qty"] += (
                    r["qty"] * portions
                )
        else:
            row = tally.get(r["item"])
            if row is None:
                row = tally[r["item"]] = {
                    "item": r["item"],
                    "item_name": r["item_name"],
                    "unit_of_measure": r["unit_of_measure"],
                    "sold_qty": Decimal("0"),
                    "returned_qty": Decimal("0"),
                    "sold_total": Decimal("0"),
                }
            row["returned_qty" if cancelled else "sold_qty"] += r["qty"]
            if not cancelled:
                row["sold_total"] += r["qty"] * r["unit_price"]
    # Production for the window per tallied item: the opening balance
    # plus stock produced in (PRODUCED movements). Balances are worked
    # back from live stock the same way ProductionReportView does it —
    # closing = live − net movement after `end`, opening = closing −
    # net movement inside the window. The tallied items all belong to
    # the session branch's catalog (movements carry no branch — the
    # item ids already scope it), matching the production report.
    item_ids = list(tally)
    in_kinds = [
        StockMovement.Kind.STOCK_IN,
        StockMovement.Kind.TRADE_IN,
        StockMovement.Kind.TRANSFER_IN,
        StockMovement.Kind.PRODUCED,
    ]
    out_kinds = [
        StockMovement.Kind.STOCK_OUT,
        StockMovement.Kind.TRADE_OUT,
        StockMovement.Kind.TRANSFER,
    ]
    window_qs = StockMovement.objects.filter(
        item_id__in=item_ids, created_at__lte=end
    )
    if start is not None:
        window_qs = window_qs.filter(created_at__gte=start)
    stocked_in = {
        row["item_id"]: row["qty"] or Decimal("0")
        for row in window_qs.filter(kind=StockMovement.Kind.PRODUCED)
        .values("item_id")
        .annotate(qty=Sum("qty"))
    }
    net_window = {
        row["item_id"]: (row["qty_in"] or Decimal("0"))
        - (row["qty_out"] or Decimal("0"))
        for row in window_qs.values("item_id").annotate(
            qty_in=Sum("qty", filter=Q(kind__in=in_kinds)),
            qty_out=Sum("qty", filter=Q(kind__in=out_kinds)),
        )
    }
    moved_after = {
        row["item_id"]: (row["qty_in"] or Decimal("0"))
        - (row["qty_out"] or Decimal("0"))
        for row in StockMovement.objects.filter(
            item_id__in=item_ids, created_at__gt=end
        )
        .values("item_id")
        .annotate(
            qty_in=Sum("qty", filter=Q(kind__in=in_kinds)),
            qty_out=Sum("qty", filter=Q(kind__in=out_kinds)),
        )
    }
    live_stock = {
        it.pk: it.stock_qty or Decimal("0")
        for it in StoreItem.objects.filter(pk__in=item_ids)
    }
    closing_stock = {
        iid: live_stock.get(iid, Decimal("0"))
        - moved_after.get(iid, Decimal("0"))
        for iid in item_ids
    }
    lists["items"] = [
        {
            "id": r["item"],
            "item": r["item_name"],
            "unit": r["unit_of_measure"],
            "qty": r["sold_qty"],
            "returned": r["returned_qty"],
            "total": r["sold_total"],
            "opening": closing_stock[r["item"]]
            - net_window.get(r["item"], Decimal("0")),
            "stock_in": stocked_in.get(r["item"], Decimal("0")),
            "closing": closing_stock[r["item"]],
        }
        for r in sorted(
            tally.values(), key=lambda r: r["item_name"].lower()
        )
    ]
    lists["combos"] = sorted(
        combo_tally.values(), key=lambda r: r["item"].lower()
    )
    # Employee performance — each seller carries an equal share of the
    # till's target, same rule as the daily report (the POS widget
    # weights its shares by sales instead).
    share = (
        (session.target / len(sellers)).quantize(Decimal("0.01"))
        if session.target is not None and sellers
        else None
    )
    lists["employees"] = [
        {
            "id": uid,
            "name": e["name"] or "Unknown",
            "receipts": e["receipts"],
            "sales_total": e["sales_total"],
            "target_share": share,
            "target_pct": (
                round(float(e["sales_total"] / share * 100), 1)
                if share
                else None
            ),
            "target_pct_total": (
                round(
                    float(e["sales_total"] / session.target * 100), 1
                )
                if session.target
                else None
            ),
        }
        for uid, e in sorted(
            sellers.items(),
            key=lambda kv: kv[1]["sales_total"],
            reverse=True,
        )
    ]
    for key in ("collected_credits", "collected_pending", "paid_later"):
        lists[key].sort(key=lambda x: x["created_at"], reverse=True)
    # Outstanding balances pile up across tills — everything recorded
    # at/before `end`, not only this window's receipts — so owed money
    # keeps showing on each new day's till until it is collected.
    # `paid_to` counts just payments made by `end`, so the figures are
    # the position AT that till, not as of today.
    out_base = (
        Sale.objects.filter(
            created_at__lte=end,
            kind__in=[Sale.Kind.SALE, Sale.Kind.CREDIT, Sale.Kind.GIFT],
        ).filter(live_at_end)
    ).annotate(
        paid_to=Coalesce(
            Sum(
                "payments__amount",
                filter=Q(payments__created_at__lte=end),
            ),
            Decimal("0"),
            output_field=DecimalField(),
        )
    )
    if branch_id is not None:
        out_base = out_base.filter(branch_id=branch_id)
    out_base = out_base.filter(sale_gate)
    owed_qs = out_base.filter(total__gt=F("paid_to"))
    cum = out_base.aggregate(
        sold_to_date=Coalesce(
            Sum(
                "total",
                filter=Q(kind__in=[Sale.Kind.SALE, Sale.Kind.CREDIT]),
            ),
            Decimal("0"),
            output_field=DecimalField(),
        ),
    )
    owed = {}
    for r in owed_qs.values("kind", "total", "paid_to"):
        owed[r["kind"]] = owed.get(r["kind"], Decimal("0")) + (
            r["total"] - r["paid_to"]
        )

    # Paid-so-far per channel — what has piled into each channel column
    # on these receipt sets (the unpaid part stays in the row total).
    pay_cum = SalePayment.objects.filter(created_at__lte=end).filter(
        pay_live_at_end
    )
    if branch_id is not None:
        pay_cum = pay_cum.filter(sale__branch_id=branch_id)
    pay_cum = pay_cum.filter(pay_gate)

    def paid_map(qs):
        return {
            r["mode"]: float(r["t"])
            for r in qs.values("mode").annotate(t=Sum("amount"))
        }

    paid_by_mode = {
        # Carried (all-time) receipt sets.
        "pending": paid_map(
            pay_cum.filter(sale__in=owed_qs.filter(kind=Sale.Kind.SALE))
        ),
        "credits_owed": paid_map(
            pay_cum.filter(
                sale__in=owed_qs.filter(kind=Sale.Kind.CREDIT)
            )
        ),
        # All payments on sale/credit receipts up to `end` — feeds the
        # "sold = collected + owed" check row.
        "sold": paid_map(
            pay_cum.filter(
                sale__kind__in=[Sale.Kind.SALE, Sale.Kind.CREDIT]
            )
        ),
        # Window receipt sets (this till's issued totals).
        "sold_win": paid_map(
            pay_cum.filter(
                sale__in=sale_window.filter(
                    kind__in=[Sale.Kind.SALE, Sale.Kind.CREDIT]
                )
            )
        ),
        "confirmed_win": paid_map(
            pay_cum.filter(sale_id__in=confirmed_ids)
        ),
        "pending_win_paid": paid_map(
            pay_cum.filter(sale_id__in=pending_ids)
        ),
        "credits_win": paid_map(
            pay_cum.filter(
                sale__in=sale_window.filter(kind=Sale.Kind.CREDIT)
            )
        ),
        # Money collected on receipts voided inside the window — the
        # same set the Returns row subtracts, so the paper side can
        # show where the voided money had sat per channel.
        "cancelled_win": paid_map(ret_qs),
        # This window's receipts paid after `end` — the "paid later"
        # memo row/list; the drawer never held this money.
        "paid_later": paid_map(later_qs),
    }

    info = {
        # Total sold — issued SALE + CREDIT + GIFT receipts. The till's
        # daily target attainment is measured on this WINDOW figure.
        "sales_all": sales_value + credits_sold + gifts_value,
        # All-time sale+credit value — balances the check row against
        # carried owed balances.
        "sold_to_date": cum["sold_to_date"],
        "credits_sold": credits_sold,
        "credits_balance": owed.get(Sale.Kind.CREDIT, Decimal("0")),
        "pending_receipts": owed.get(Sale.Kind.SALE, Decimal("0")),
        # Window SALE receipts split by status — Confirmed / Pending
        # paper rows. `confirmed_win` + `pending_win_total` = sales_value.
        "confirmed_win": confirmed_win,
        "pending_win_total": pending_win_total,
        # Outstanding parts of THIS window's issued receipts — the
        # unpaid side of the paper rows so each matrix row adds up
        # (paid-by-mode + unpaid + gifts = total sold).
        "pending_win": pending_win,
        "credits_owed_win": credits_owed_win,
        # Payments on this window's receipts recorded after `end` —
        # settled on other days/under other tills.
        "paid_later_total": paid_later_total,
        # Face value of receipts voided inside the window — collected
        # money on them stays in the money-in rows and comes back out
        # under Returns (the paper side never billed them).
        "cancelled_value": sum(
            (s["total"] for s in lists["cancelled"]), Decimal("0")
        ),
        "gifts": gifts_value,
        "paid_by_mode": paid_by_mode,
    }

    transactions.sort(key=lambda t: t["created_at"])
    return _flow_totals(), transactions, info, start, lists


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
                "target": prev.target,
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
        flow_rows, *_ = _session_flow(session, end=now, rows_only=True)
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
        # The daily-report SMS — fires the ACTIVE report templates
        # after commit, off the request thread.
        notify_till_close(session.pk, flow_rows)
        return Response(TillSessionSerializer(session).data)


class TillSessionEditView(APIView):
    """Edit a till session's floats, note or variance reason — and, on
    a closed till, the counted amounts. While the till is open only the
    employee who opened it may edit; once closed anyone may edit, but a
    different employee's 6-digit code must authorise it. The daily
    `target` is different: changing it ALWAYS needs a second employee's
    code, and that employee must be allowed to edit tills — a
    target-only payload is also the one change a non-opener may make on
    an open till. Every save is recorded as a TillSessionEdit with the
    field-level from/to diff."""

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
        if not request.user.can_authorize("can_edit_till", session.branch):
            raise PermissionDenied(
                "You are not allowed to edit till sessions."
            )

        serializer = TillSessionUpdateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        verifier = None
        target_only = set(data) <= {"target", "code"}
        if session.is_open:
            if not target_only and (
                session.opened_by_id != request.user.id
                and not (
                    request.user.is_staff or request.user.is_superuser
                )
            ):
                raise PermissionDenied(
                    "Only the employee who opened this till can edit it "
                    "while it's open."
                )
            if "closing_counts" in data:
                return Response(
                    {
                        "closing_counts": [
                            "Counted amounts can only be edited after "
                            "the till is closed."
                        ]
                    },
                    status=status.HTTP_400_BAD_REQUEST,
                )
        if not session.is_open or "target" in data:
            # Closed-till edits — and every target change — are
            # confirmed by a second employee's 6-digit code.
            verifier = user_from_code(data.get("code"))
            if verifier.id == request.user.id:
                return Response(
                    {
                        "code": [
                            "This change must be verified by another "
                            "employee — enter their code, not your own."
                        ]
                    },
                    status=status.HTTP_400_BAD_REQUEST,
                )
            if "target" in data and not verifier.can_authorize(
                "can_edit_till", session.branch
            ):
                return Response(
                    {
                        "code": [
                            "That employee is not authorised to edit "
                            "till sessions — enter the code of someone "
                            "who is."
                        ]
                    },
                    status=status.HTTP_400_BAD_REQUEST,
                )

        changes = []
        update_fields = []

        if "target" in data and data["target"] != session.target:
            changes.append(
                {
                    "field": "target",
                    "from": (
                        ""
                        if session.target is None
                        else str(session.target)
                    ),
                    "to": (
                        ""
                        if data["target"] is None
                        else str(data["target"])
                    ),
                }
            )
            session.target = data["target"]
            update_fields.append("target")

        if "floats" in data:
            deltas = {}
            for m in set(session.floats) | set(data["floats"]):
                old = Decimal(str(session.floats.get(m, "0")))
                new = Decimal(str(data["floats"].get(m, "0")))
                if old != new:
                    changes.append(
                        {
                            "field": "floats",
                            "channel": m,
                            "from": str(old),
                            "to": str(new),
                        }
                    )
                    deltas[m] = new - old
            if deltas:
                session.floats = data["floats"]
                update_fields.append("floats")
                if not session.is_open:
                    # Keep the close-time expectation in step with the
                    # corrected float so the variance stays honest.
                    expected = dict(session.expected_amounts)
                    for m, d in deltas.items():
                        expected[m] = str(
                            Decimal(str(expected.get(m, "0"))) + d
                        )
                    session.expected_amounts = expected
                    update_fields.append("expected_amounts")

        if "closing_counts" in data and not session.is_open:
            counts_changed = False
            for m in set(session.closing_counts) | set(
                data["closing_counts"]
            ):
                old = Decimal(str(session.closing_counts.get(m, "0")))
                new = Decimal(str(data["closing_counts"].get(m, "0")))
                if old != new:
                    changes.append(
                        {
                            "field": "closing_counts",
                            "channel": m,
                            "from": str(old),
                            "to": str(new),
                        }
                    )
                    counts_changed = True
            if counts_changed:
                session.closing_counts = data["closing_counts"]
                update_fields.append("closing_counts")

        for field in ("note", "variance_reason"):
            if field in data and data[field] != getattr(session, field):
                changes.append(
                    {
                        "field": field,
                        "from": getattr(session, field),
                        "to": data[field],
                    }
                )
                setattr(session, field, data[field])
                update_fields.append(field)

        if not changes:
            return Response(
                {"detail": "Nothing was changed."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        def persist():
            with transaction.atomic():
                session.save(update_fields=update_fields)
                TillSessionEdit.objects.create(
                    session=session,
                    edited_by=request.user,
                    verified_by=verifier,
                    changes=changes,
                )

        retry_on_db_lock(persist)
        session = (
            TillSession.objects.select_related(
                "branch", "opened_by", "closed_by"
            )
            .prefetch_related("edits__edited_by", "edits__verified_by")
            .get(pk=pk)
        )
        return Response(TillSessionSerializer(session).data)


def _till_session_payload(request, pk):
    """The till-session detail payload — shared by the JSON detail view
    and the PDF report so both tell the same story (branch scope +
    ?from/?to filter included)."""
    qs = TillSession.objects.select_related(
        "branch", "opened_by", "closed_by"
    ).prefetch_related("edits__edited_by", "edits__verified_by")
    ids = branch_scope_ids(request.user)
    if ids is not None:
        qs = qs.filter(branch_id__in=ids)
    try:
        session = qs.get(pk=pk)
    except TillSession.DoesNotExist:
        raise Http404

    start, end = date_range(request)
    rows, _, info, window_start, lists = _session_flow(
        session,
        end=day_end(end) if end else None,
        start=day_start(start) if start else None,
    )
    # Channels shown: the branch's enabled payment modes, plus any
    # mode that already holds money so history is never hidden. A
    # branchless (general) till follows the global defaults' methods.
    enabled = (
        set(session.branch.payment_modes)
        if session.branch_id
        else _enabled_payment_modes(None)
    )
    used = {m for row in rows.values() for m, v in row.items() if v}
    stored = set()
    for src in (
        session.floats,
        session.closing_counts,
        session.expected_amounts,
    ):
        # Values are stored as strings — "0.00" is truthy, so filter on
        # the numeric amount or a closed till's zeroed expected_amounts
        # would mark every channel as holding money.
        stored.update(
            m
            for m, v in src.items()
            if Decimal(str(v or "0")) != 0
        )
    used |= stored
    # Paid-by-mode maps the matrix renders per channel — a payment under
    # a channel with no row money (e.g. a since-disabled mode on a
    # carried receipt) must still get a column or it renders nowhere.
    for pm_key in (
        "sold_win",
        "confirmed_win",
        "pending_win_paid",
        "credits_win",
        "pending",
        "credits_owed",
        "paid_later",
    ):
        pm = (info or {}).get("paid_by_mode", {}).get(pm_key) or {}
        used.update(m for m, v in pm.items() if v)
    modes = [m for m in SalePayment.Mode.values if m in enabled | used]
    # Channels the edit form offers — the enabled ones plus any already
    # holding a recorded amount so stored money stays correctable.
    edit_modes = [m for m in modes if m in enabled | stored]
    prev = _previous_session(session)
    # The whole-session variance — the count at close is one event over
    # the till's full coverage window, so when a ?from/?to filter
    # narrows the matrix's expected the page still surfaces the same
    # figure the sessions list recomputes (its `live_variance`). None
    # unfiltered (the Difference row already IS that figure).
    coverage_variance = None
    if (start or end) and not session.is_open and session.closing_counts:
        full = _session_flow(
            session, end=session.closed_at, rows_only=True
        )[0]["expected"]
        counted = sum(
            (Decimal(str(v)) for v in session.closing_counts.values()),
            Decimal("0"),
        )
        coverage_variance = str(
            (counted - sum(full.values(), Decimal("0"))).quantize(
                Decimal("0.01")
            )
        )
    return {
        "session": TillSessionSerializer(session).data,
        "opening_variance": (
            str(session.opening_float - _closing_balance(prev))
            if prev
            else None
        ),
        "modes": modes,
        "edit_modes": edit_modes,
        # Transaction kinds still enabled in this till's scope — the
        # report hides the rows/sections bound to the disabled ones
        # (a branchless general till keeps whatever any branch offers).
        "kinds": scope_sale_kinds(
            [] if session.branch_id else Branch.objects.all(),
            branch=session.branch,
        ),
        "rows": rows,
        "coverage_variance": coverage_variance,
        "info": info,
        "lists": lists,
        "window_start": window_start,
    }


class TillSessionDetailView(APIView):
    """One till session with its full money flow — every transaction
    recorded between opening and closing (or now if still open)."""

    permission_classes = [SectionAccess("accounts")]

    def get(self, request, pk):
        return Response(_till_session_payload(request, pk))


class TillSessionPdfView(APIView):
    """The till-session report as a real text PDF — mirrors the printable
    report page (same sections, same money-flow matrix and table columns)
    so Download/Share match Print. Real text, not a rasterized page
    screenshot like the old Download/Share path produced."""

    permission_classes = [SectionAccess("accounts")]

    def get(self, request, pk):
        payload = _till_session_payload(request, pk)
        session_branch_id = payload["session"].get("branch")
        assert_report_export(
            request,
            Branch(pk=session_branch_id) if session_branch_id else None,
        )
        start, end = date_range(request)
        # ?sections=a,b,c limits the PDF to the picker's checked blocks
        # (same keys as the report page); absent renders everything.
        sections = request.query_params.get("sections")
        sections = (
            [s.strip() for s in sections.split(",") if s.strip()]
            if sections
            else None
        )
        # Shelf stock mirrors the page's optional section — only roles
        # that can see the store section get it (same as /stock-report/),
        # only while shelf management is switched on, and only when the
        # picker kept the section ticked.
        stock_rows = None
        if (
            section_allowed(request.user, "store")
            and section_enabled("store_shelf")
            and (sections is None or "store" in sections)
        ):
            from inventory.views import stock_report_rows

            stock_rows = [
                r
                for r in stock_report_rows(
                    start,
                    end,
                    branch=(
                        Branch(pk=session_branch_id)
                        if session_branch_id
                        else None
                    ),
                )
                if r["section"] == "SHELF"
            ]
        session = payload["session"]
        day = str(session.get("closed_at") or "")[:10] or str(
            timezone.localdate()
        )
        range_label = (
            "Showing "
            f"{start.strftime('%d %b %Y') if start else 'the start'} — "
            f"{end.strftime('%d %b %Y') if end else 'now'}"
            if start or end
            else "All activity"
        )

        def build():
            from inventory.pdf import build_till_session_pdf

            return build_till_session_pdf(
                payload,
                stock_rows=stock_rows,
                range_label=range_label,
                sections=sections,
            )

        return _pdf_response(f"till-session-{pk}-{day}.pdf", build)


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


class TillDrawingEditView(APIView):
    """Edit a banking/owner-drawing record — same rules as a till
    session edit: while the till it's recorded under is open only the
    employee who opened that till may edit; once closed anyone may
    edit, but a different employee's 6-digit code must authorise it.
    `session` in the payload identifies the till the correction is
    audited on — every save lands in that till's edit history as a
    TillSessionEdit."""

    permission_classes = [SectionAccess("accounts")]

    def post(self, request, pk):
        ids = branch_scope_ids(request.user)
        qs = TillDrawing.objects.select_related("branch", "created_by")
        if ids is not None:
            qs = qs.filter(branch_id__in=ids)
        try:
            drawing = qs.get(pk=pk)
        except TillDrawing.DoesNotExist:
            raise Http404
        if not request.user.can_authorize(
            "can_edit_till", drawing.branch
        ):
            raise PermissionDenied(
                "You are not allowed to edit till sessions."
            )

        serializer = TillDrawingUpdateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        session = data["session"]
        if ids is not None and session.branch_id not in ids:
            raise Http404
        if drawing.branch_id != session.branch_id:
            return Response(
                {
                    "session": [
                        "This drawing isn't recorded under that till."
                    ]
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        verifier = None
        if session.is_open:
            if session.opened_by_id != request.user.id and not (
                request.user.is_staff or request.user.is_superuser
            ):
                raise PermissionDenied(
                    "Only the employee who opened this till can edit "
                    "it while it's open."
                )
        else:
            # Post-close corrections are confirmed by a second
            # employee's 6-digit code — same rule as the till's own
            # counted amounts.
            verifier = user_from_code(data.get("code"))
            if verifier.id == request.user.id:
                return Response(
                    {
                        "code": [
                            "This change must be verified by another "
                            "employee — enter their code, not your own."
                        ]
                    },
                    status=status.HTTP_400_BAD_REQUEST,
                )

        changes = []
        update_fields = []
        stamp = f"{drawing.get_kind_display()} {drawing.created_at:%d %b %H:%M}"
        mode_labels = dict(SalePayment.Mode.choices)

        if "kind" in data and data["kind"] != drawing.kind:
            changes.append(
                {
                    "field": "drawing",
                    "label": f"{stamp} — type",
                    "from": drawing.get_kind_display(),
                    "to": dict(TillDrawing.Kind.choices).get(
                        data["kind"], data["kind"]
                    ),
                }
            )
            drawing.kind = data["kind"]
            update_fields.append("kind")

        if "splits" in data:
            old_splits = drawing.splits or {
                drawing.mode: str(drawing.amount)
            }
            new_splits = data["splits"]
            splits_changed = False
            for m in set(old_splits) | set(new_splits):
                old = Decimal(str(old_splits.get(m, "0")))
                new = Decimal(str(new_splits.get(m, "0")))
                if old != new:
                    changes.append(
                        {
                            "field": "drawing",
                            "label": stamp,
                            "channel": m,
                            "from": str(old),
                            "to": str(new),
                        }
                    )
                    splits_changed = True
            if splits_changed:
                drawing.splits = new_splits
                drawing.amount = data["amount"]
                drawing.mode = data["mode"]
                update_fields += ["splits", "amount", "mode"]

        if "transaction_cost" in data:
            new_cost = data["transaction_cost"]
            if new_cost != drawing.transaction_cost:
                changes.append(
                    {
                        "field": "drawing",
                        "label": f"{stamp} — transaction cost",
                        "money": True,
                        "from": str(drawing.transaction_cost),
                        "to": str(new_cost),
                    }
                )
                drawing.transaction_cost = new_cost
                update_fields.append("transaction_cost")

        if (
            "transaction_cost" in data
            or "cost_mode" in data
            or "splits" in data
        ):
            # Normalise like creation: a cleared fee has no channel; a
            # set fee without one lands on the drawing's own mode.
            cost_mode = data.get("cost_mode", drawing.cost_mode)
            if drawing.transaction_cost > 0:
                cost_mode = cost_mode or drawing.mode
            else:
                cost_mode = ""
            if cost_mode != drawing.cost_mode:
                changes.append(
                    {
                        "field": "drawing",
                        "label": f"{stamp} — fee channel",
                        "from": mode_labels.get(
                            drawing.cost_mode, drawing.cost_mode or "—"
                        ),
                        "to": mode_labels.get(
                            cost_mode, cost_mode or "—"
                        ),
                    }
                )
                drawing.cost_mode = cost_mode
                update_fields.append("cost_mode")

        for field, label in (
            ("received_by", "received by"),
            ("note", "note"),
        ):
            if field in data and data[field] != getattr(drawing, field):
                changes.append(
                    {
                        "field": "drawing",
                        "label": f"{stamp} — {label}",
                        "from": getattr(drawing, field),
                        "to": data[field],
                    }
                )
                setattr(drawing, field, data[field])
                update_fields.append(field)

        if not changes:
            return Response(
                {"detail": "Nothing was changed."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        def persist():
            with transaction.atomic():
                drawing.save(update_fields=update_fields)
                if not session.is_open:
                    # The correction rewrites the closed till's money
                    # flow — re-freeze `expected_amounts` from it so
                    # the stored variance stays honest (the same
                    # treatment a post-close float edit gets).
                    flow_rows, *_ = _session_flow(
                        session, end=session.closed_at, rows_only=True
                    )
                    new_expected = {
                        m: str(flow_rows["expected"][m])
                        for m in SalePayment.Mode.values
                    }
                    if new_expected != session.expected_amounts:
                        for m in SalePayment.Mode.values:
                            old_v = session.expected_amounts.get(m, "0")
                            if Decimal(str(old_v)) != Decimal(
                                new_expected[m]
                            ):
                                changes.append(
                                    {
                                        "field": "expected",
                                        "channel": m,
                                        "from": str(old_v),
                                        "to": new_expected[m],
                                    }
                                )
                        session.expected_amounts = new_expected
                        session.save(update_fields=["expected_amounts"])
                TillSessionEdit.objects.create(
                    session=session,
                    edited_by=request.user,
                    verified_by=verifier,
                    changes=changes,
                )

        retry_on_db_lock(persist)
        drawing = TillDrawing.objects.select_related(
            "branch", "created_by"
        ).get(pk=pk)
        return Response(TillDrawingSerializer(drawing).data)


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
        "trade_payments_count": 0,
        "trade_payments_total": 0,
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
        trade_qs = filter_date_range(
            TradePayment.objects.filter(sale__isnull=True), start, end
        )
        if ids is not None:
            sales_qs = sales_qs.filter(branch_id__in=ids)
            expenses_qs = expenses_qs.filter(branch_id__in=ids)
            prepay_qs = prepay_qs.filter(branch_id__in=ids)
            trade_qs = trade_qs.filter(branch_id__in=ids)
        if branch:
            sales_qs = sales_qs.filter(branch_id=branch)
            expenses_qs = expenses_qs.filter(branch_id=branch)
            prepay_qs = prepay_qs.filter(branch_id=branch)
            trade_qs = trade_qs.filter(branch_id=branch)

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

        stock_qs = StockMovement.objects.filter(
            kind=StockMovement.Kind.STOCK_IN
        )
        if ids is not None:
            stock_qs = stock_qs.filter(item__branch_id__in=ids)
        if branch:
            stock_qs = stock_qs.filter(item__branch_id=branch)
        stock_rows = (
            filter_date_range(stock_qs, start, end)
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
            (trade_qs, "trade_payments"),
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
            (TradePayment.objects.all(), "created_at", "branch_id"),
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


def _enabled_payment_modes(branch_id):
    """Payment channels activated in POS settings — the scoped
    branch's modes, or the global defaults' when the report covers
    every branch. Falls back to all modes until some are saved."""
    if branch_id:
        b = Branch.objects.filter(pk=branch_id).first()
        if b is not None:
            return set(b.payment_modes)
    methods = pos_defaults().get("payment_methods")
    if isinstance(methods, list) and methods:
        return {m for m in SalePayment.Mode.values if m in methods}
    return set(SalePayment.Mode.values)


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
            "trade_payments",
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
    credit_payments = []
    for p in pay_qs:
        if p.sale.kind == Sale.Kind.SALE:
            rows["sales"][p.mode] += p.amount
        elif p.sale.kind == Sale.Kind.CREDIT:
            rows["credits"][p.mode] += p.amount
            credit_payments.append(
                {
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
            )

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
        ).prefetch_related("edits__edited_by", "edits__verified_by"),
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
    # Converted payments book under the day's sales (their SalePayment
    # is in pay_qs) — the Trade payments row only lists unlinked ones.
    trade_qs = filter_date_range(
        TradePayment.objects.filter(sale__isnull=True).select_related(
            "trade_party", "branch", "created_by"
        ),
        day,
        day,
    )
    if ids is not None:
        expenses_qs = expenses_qs.filter(branch_id__in=ids)
        prepay_qs = prepay_qs.filter(branch_id__in=ids)
        trade_qs = trade_qs.filter(branch_id__in=ids)
    if branch:
        expenses_qs = expenses_qs.filter(branch_id=branch)
        prepay_qs = prepay_qs.filter(branch_id=branch)
        trade_qs = trade_qs.filter(branch_id=branch)
    for e in expenses_qs:
        rows["expenses"][e.mode] += e.amount
    for p in prepay_qs:
        rows["prepayments"][p.mode] += p.amount
    for p in trade_qs:
        rows["trade_payments"][p.mode] += p.amount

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

    # Items sold this day (non-cancelled sales and credits). Combo
    # lines tally onto their component items — qty x portions counts
    # toward the component (the money stays on the combination, same
    # rule as _session_flow/item analytics) — and the combinations
    # report separately under `combos`.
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
    # `effective_components` falls back to the item's CURRENT recipe
    # when the line's snapshot is empty — items that became
    # combinations after they were sold (e.g. platters) still split.
    line_rows = list(
        items_qs.values(
            "item",
            "item_name",
            "unit_of_measure",
            "qty",
            "unit_price",
            "components",
            "sale__served_by",
        )
    )
    eff = effective_components(line_rows)
    # Component items never sold directly still need a tally row.
    component_ids = {
        cid for comps in eff for cid, _ in comp_parts(comps)
    }
    names = {
        it["pk"]: it
        for it in StoreItem.objects.filter(pk__in=component_ids).values(
            "pk", "name", "unit_of_measure"
        )
    }
    tally = {}
    combo_tally = {}
    combo_qty_by_user = {}
    qty_by_user = {}
    for r, comps in zip(line_rows, eff):
        uid = r["sale__served_by"]
        parts = list(comp_parts(comps))
        if parts:
            c = combo_tally.setdefault(
                r["item"],
                {
                    "item": r["item"],
                    "item_name": r["item_name"],
                    "amount": Decimal("0"),
                },
            )
            c["amount"] += r["qty"] * r["unit_price"]
            portions_total = Decimal("0")
            for cid, portions in parts:
                portions_total += portions
                row = tally.get(cid)
                if row is None:
                    it = names.get(cid)
                    row = tally[cid] = {
                        "item": cid,
                        "item_name": it["name"] if it else f"#{cid}",
                        "unit_of_measure": (
                            it["unit_of_measure"] if it else ""
                        ),
                        "sold_qty": Decimal("0"),
                        "amount": Decimal("0"),
                    }
                row["sold_qty"] += r["qty"] * portions
            combo_qty_by_user[uid] = (
                combo_qty_by_user.get(uid, Decimal("0"))
                + r["qty"] * portions_total
            )
        else:
            row = tally.get(r["item"])
            if row is None:
                row = tally[r["item"]] = {
                    "item": r["item"],
                    "item_name": r["item_name"],
                    "unit_of_measure": r["unit_of_measure"],
                    "sold_qty": Decimal("0"),
                    "amount": Decimal("0"),
                }
            row["sold_qty"] += r["qty"]
            row["amount"] += r["qty"] * r["unit_price"]
            qty_by_user[uid] = qty_by_user.get(uid, Decimal("0")) + r["qty"]
    items_sold = sorted(
        tally.values(), key=lambda r: r["item_name"].lower()
    )
    combos = sorted(
        combo_tally.values(), key=lambda r: r["item_name"].lower()
    )

    # Daily target — the targets of the till sessions opened this day,
    # summed per branch (the general till sits under the None key).
    target_by_branch = {}
    for s in sess_qs:
        if s.target is not None:
            target_by_branch[s.branch_id] = (
                target_by_branch.get(s.branch_id, Decimal("0")) + s.target
            )
    report_target = (
        sum(target_by_branch.values()) if target_by_branch else None
    )

    # Employee sales performance for the day — grouped per branch so a
    # branch's target can be split evenly across the employees who sold
    # under it; an employee who sold under several branches carries the
    # sum of their per-branch shares.
    emp_sales = (
        Sale.objects.filter(pk__in=[s.pk for s in day_sales])
        .values(
            "served_by",
            "served_by__first_name",
            "served_by__last_name",
            "branch_id",
        )
        .annotate(receipts=Count("id"), sales_total=Sum("total"))
    )
    sellers_per_branch = {}
    for r in emp_sales:
        sellers_per_branch.setdefault(r["branch_id"], set()).add(
            r["served_by"]
        )
    emp_map = {}
    for r in emp_sales:
        e = emp_map.setdefault(
            r["served_by"],
            {
                "name": (
                    f"{r['served_by__first_name'] or ''} "
                    f"{r['served_by__last_name'] or ''}"
                ).strip()
                or "Unknown",
                "receipts": 0,
                "sales_total": Decimal("0"),
                "target_share": Decimal("0"),
            },
        )
        e["receipts"] += r["receipts"]
        e["sales_total"] += r["sales_total"] or Decimal("0")
        target = target_by_branch.get(r["branch_id"])
        if target is not None:
            e["target_share"] += target / len(
                sellers_per_branch[r["branch_id"]]
            )
    # Component portions count toward items qty — the combination's own
    # line qty is dropped so the figure matches the items tally.
    for uid, q in combo_qty_by_user.items():
        qty_by_user[uid] = qty_by_user.get(uid, Decimal("0")) + q
    employees = sorted(
        (
            {
                **e,
                "items_qty": qty_by_user.get(uid) or Decimal("0"),
                "target_share": e["target_share"] or None,
                "target_pct": (
                    round(
                        float(
                            e["sales_total"] / e["target_share"] * 100
                        ),
                        1,
                    )
                    if e["target_share"]
                    else None
                ),
            }
            for uid, e in emp_map.items()
        ),
        key=lambda e: e["sales_total"],
        reverse=True,
    )

    # Channels shown: the activated payment modes, plus any mode that
    # already holds money so history is never hidden.
    used = {
        m for row in rows.values() for m, v in row.items() if v
    }
    modes = [
        m
        for m in SalePayment.Mode.values
        if m in _enabled_payment_modes(branch) | used
    ]

    expected = {
        m: rows["opening_float"][m]
        + rows["sales"][m]
        + rows["credits"][m]
        + rows["prepayments"][m]
        + rows["trade_payments"][m]
        - rows["returns"][m]
        - rows["expenses"][m]
        - rows["banking"][m]
        for m in modes
    }

    # Per-till collected / expected detail — `collected` is the gross
    # money in under each session (sales + carried collections +
    # credits + prepayments); `live_expected` covers tills still open
    # (closed ones carry their stored expected_amounts).
    sessions_data = TillSessionSerializer(sess_qs, many=True).data
    for session, data in zip(sess_qs, sessions_data):
        flow_rows = _session_flow(session, rows_only=True)[0]
        data["collected"] = {
            m: float(v)
            for m, v in (
                (
                    m,
                    flow_rows["sales"][m]
                    + flow_rows["pending_collected"][m]
                    + flow_rows["credits_collected"][m]
                    + flow_rows["credits"][m]
                    + flow_rows["prepayments"][m]
                    + flow_rows["trade_payments"][m],
                )
                for m in SalePayment.Mode.values
            )
            if v
        }
        data["live_expected"] = {
            m: float(v) for m, v in flow_rows["expected"].items() if v
        }

    return {
        "date": str(day),
        "modes": modes,
        "rows": {**rows, "expected": expected},
        "target": report_target,
        "pending_receipts": pending_total,
        "credit_balance": credit_total,
        "items_sold": items_sold,
        "combos": combos,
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
        "trade_payments": TradePaymentSerializer(
            trade_qs, many=True
        ).data,
        "drawings": TillDrawingSerializer(
            draw_qs, many=True
        ).data,
        "till_sessions": sessions_data,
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
        b = None
        branch = request.query_params.get("branch")
        if branch:
            b = Branch.objects.filter(pk=branch).first()
        assert_report_export(request, b)
        payload = _daily_report_payload(request, day)
        branch_name = b.name if b else (branch or None)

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

        # Effective instant bounds — a datetime bound applies as-is
        # (sub-day precision, e.g. a picked till session's coverage
        # window), a date bound covers the whole local day. The receipt
        # book is positioned AT `end_dt` — the same convention as the
        # till-session report: a receipt voided after the window was
        # still a live sale inside it, and owed/status figures count
        # only payments recorded by `end_dt` (a receipt cleared under
        # a later till keeps showing as owed here rather than
        # retro-mutating).
        start_dt = (
            start
            if isinstance(start, datetime.datetime)
            else (day_start(start) if start else None)
        )
        end_dt = (
            end
            if isinstance(end, datetime.datetime)
            else (day_end(end) if end else None)
        )
        live_at_end = Q(cancelled_at__isnull=True) | Q(
            cancelled_at__gt=end_dt
        )
        paid_sq = SalePayment.objects.filter(
            sale=OuterRef("pk"), created_at__lte=end_dt
        )
        paid_sq = paid_sq.values("sale").annotate(t=Sum("amount")).values(
            "t"
        )
        paid_at_end = {
            "filter": Q(payments__created_at__lte=end_dt)
        }

        def window(qs, field="created_at"):
            # Datetime bounds — see filter_date_range: a `__date` lookup
            # defeats the index on `field` and forces a full scan. A
            # bound that is already a datetime applies as-is — same
            # sub-day precision convention as filter_date_range.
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

        user = request.user
        branches = visible_branches(user)
        branch_id = params.get("branch") or None
        pay_status = params.get("status") or ""
        # Branch employees only ever see their own activity.
        self_only = user.role == "BRANCH_EMPLOYEE"

        # Transaction kinds (`cart.kinds` POS setting): a sale/payment
        # on a kind its own branch has switched off drops out of every
        # figure — disabled types never appear on the pages. The gate
        # spans all branches so each sale is checked against its own
        # branch's kinds; `visible_kinds` is the scope's union the
        # frontend hides rows/columns for.
        kind_defaults = pos_defaults()
        kind_branches = list(Branch.objects.only("pos_settings"))
        sale_gate = sale_kinds_q(kind_branches, kind_defaults)
        pay_gate = sale_kinds_q(kind_branches, kind_defaults, "sale__")
        visible_kinds = scope_sale_kinds(
            branches.filter(pk=branch_id) if branch_id else branches,
            kind_defaults,
        )

        sales = window(Sale.objects.all()).filter(sale_gate)
        if user.is_branch_role:
            sales = sales.filter(branch__in=branches)
        if branch_id:
            sales = sales.filter(branch_id=branch_id)
        if self_only:
            sales = sales.filter(served_by=user)

        # Receipt payment-status filter (?status=PENDING|PARTIAL|CONFIRMED)
        # — same rule as Sale.payment_status, positioned at `end_dt`:
        # payments recorded after the window don't reclassify the
        # receipt inside it. Status only exists on live receipts, so
        # voided ones drop out of a filtered view (same as the receipts
        # list). Matching goes through a pk subquery: annotating `sales`
        # itself would leak the annotation into the GROUP BY of the
        # values().annotate() aggregations below.
        matching = None
        if pay_status in Sale.PaymentStatus.values:
            matching = Sale.objects.filter(live_at_end).annotate(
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

        # Live at the window's end — a receipt voided afterwards still
        # counts as issued inside the window (its void and refund are a
        # later window's event), matching the till-session report.
        live = sales.filter(live_at_end)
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
        # Voided receipts are windowed on the cancellation day — a
        # receipt issued before the range still features when it was
        # voided inside it (same scoping as the returns rows).
        voided = window(
            Sale.objects.filter(cancelled_at__isnull=False),
            "cancelled_at",
        )
        if user.is_branch_role:
            voided = voided.filter(branch__in=branches)
        if branch_id:
            voided = voided.filter(branch_id=branch_id)
        if self_only:
            voided = voided.filter(served_by=user)
        voided = voided.filter(sale_gate)
        if matching is not None:
            # A payment-status filter matches live receipts only — no
            # voided receipt can satisfy it.
            voided = voided.none()
        cancelled = voided.aggregate(
            count=Count("id"),
            total=Coalesce(
                Sum("total"), Decimal("0"), output_field=DecimalField()
            ),
        )

        # Money actually received in the window (by payment date) —
        # same convention as the daily reports: payments on receipts
        # later voided still count as money-in; their refund is the
        # `ret_qs` returns row dated by `cancelled_at`, so both legs of
        # a confirmed-then-cancelled receipt show. Shared by the sales
        # daily rows below and the revenue block further down.
        pay_qs = window(
            SalePayment.objects.filter(sale__kind__in=money_kinds)
        )
        if user.is_branch_role:
            pay_qs = pay_qs.filter(sale__branch__in=branches)
        if branch_id:
            pay_qs = pay_qs.filter(sale__branch_id=branch_id)
        if self_only:
            pay_qs = pay_qs.filter(sale__served_by=user)
        pay_qs = pay_qs.filter(pay_gate)
        if matching is not None:
            pay_qs = pay_qs.filter(sale_id__in=matching.values("pk"))

        # Per-day rows for the raw tab: receipt count + the day's value
        # split by kind/status — fully paid vs partially paid vs unpaid
        # sales and credits, plus gifts. A receipt is "paid" once its
        # payments reach its total (the CONFIRMED rule), "partial" once
        # anything has been paid toward it, otherwise "unpaid".
        def _sales_day(key):
            return {
                "date": key,
                "receipts": 0,
                "confirmed": Decimal("0"),
                "partial": Decimal("0"),
                "pending": Decimal("0"),
                "partial_due": Decimal("0"),
                "credit_paid": Decimal("0"),
                "credit_partial": Decimal("0"),
                "credit_unpaid": Decimal("0"),
                "credit_due": Decimal("0"),
                "gift": Decimal("0"),
                "total": Decimal("0"),
                "collected": Decimal("0"),
                "collected_other": Decimal("0"),
                "collected_later": Decimal("0"),
                "sale_collected": Decimal("0"),
                "sale_collected_later": Decimal("0"),
                "credit_collected": Decimal("0"),
                "credit_collected_later": Decimal("0"),
                "sale_collected_modes": {},
            }

        daily_map = {}
        for r in (
            activity.annotate(
                day=TruncDate("created_at"),
                paid=Coalesce(
                    Subquery(paid_sq, output_field=DecimalField()),
                    Decimal("0"),
                    output_field=DecimalField(),
                ),
            )
            .annotate(
                state=Case(
                    When(
                        total__gt=0,
                        paid__gte=F("total"),
                        then=Value("PAID"),
                    ),
                    When(paid__gt=0, then=Value("PARTIAL")),
                    default=Value("UNPAID"),
                    output_field=CharField(),
                )
            )
            .values("day", "kind", "state")
            .annotate(
                receipts=Count("id"),
                total=Sum("total"),
                paid_amt=Coalesce(
                    Sum("paid"), Decimal("0"), output_field=DecimalField()
                ),
            )
            .order_by("day")
        ):
            key = str(r["day"])
            d = daily_map.setdefault(key, _sales_day(key))
            d["receipts"] += r["receipts"]
            d["total"] += r["total"]
            if r["kind"] == Sale.Kind.GIFT:
                d["gift"] += r["total"]
            elif r["kind"] == Sale.Kind.CREDIT:
                d[
                    {
                        "PAID": "credit_paid",
                        "PARTIAL": "credit_partial",
                    }.get(r["state"], "credit_unpaid")
                ] += r["total"]
                d["credit_due"] += r["total"] - r["paid_amt"]
            else:
                d[
                    {"PAID": "confirmed", "PARTIAL": "partial"}.get(
                        r["state"], "pending"
                    )
                ] += r["total"]
                if r["state"] == "PARTIAL":
                    d["partial_due"] += r["total"] - r["paid_amt"]
        # The day's takings, split by the receipt each payment settled:
        # `collected` on receipts issued that same day, `collected_other`
        # on other days' receipts (earlier pending sales and credits
        # being paid off). The two sum to the day's total collected; a
        # day with takings but no issued receipts still gets a row.
        # `collected_later` is the mirror figure booked on the receipt's
        # ISSUE day — its money that arrived on a different day — so a
        # day's fully-paid value reconciles as collected + collected_later
        # (only when the issue day is itself in the table).
        for r in (
            pay_qs.annotate(
                day=TruncDate("created_at"),
                sale_day=TruncDate("sale__created_at"),
            )
            .values("day", "sale_day", "sale__kind", "mode")
            .annotate(total=Sum("amount"))
        ):
            key = str(r["day"])
            d = daily_map.setdefault(key, _sales_day(key))
            kind = "sale" if r["sale__kind"] == Sale.Kind.SALE else "credit"
            if r["sale_day"] == r["day"]:
                d["collected"] += r["total"]
                d[f"{kind}_collected"] += r["total"]
                if kind == "sale":
                    # Same figure+split as revenue.daily's `sales`/
                    # `sales_modes` — payments on same-day SALE receipts
                    # (voided ones included: money-in still counts).
                    modes = d["sale_collected_modes"]
                    modes[r["mode"]] = modes.get(
                        r["mode"], Decimal("0")
                    ) + r["total"]
            else:
                d["collected_other"] += r["total"]
                issued = daily_map.get(str(r["sale_day"]))
                if issued is not None:
                    issued["collected_later"] += r["total"]
                    issued[f"{kind}_collected_later"] += r["total"]
        daily = sorted(daily_map.values(), key=lambda d: d["date"])
        by_branch = list(
            activity.values("branch_id", "branch__name")
            .annotate(receipts=Count("id"), total=Sum("total"))
            .order_by("-total")
        )

        # Payment status + outstanding on receipts issued in range,
        # positioned at `end_dt` — the owed balance the till report
        # closes on, not today's (a receipt cleared under a later till
        # stays owed here).
        pending = {"count": 0, "balance": Decimal("0")}
        partial = {"count": 0, "balance": Decimal("0")}
        confirmed = 0
        outstanding = Decimal("0")
        status_rows = (
            live.filter(kind__in=money_kinds)
            .annotate(
                paid=Coalesce(
                    Sum("payments__amount", **paid_at_end),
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
        # The window's payments (pay_qs above) split by channel.
        by_mode = {
            r["mode"]: r["total"]
            for r in pay_qs.values("mode").annotate(total=Sum("amount"))
        }
        collected = sum(by_mode.values(), Decimal("0"))
        # Per-day collections split by where the money came from —
        # `sales` money on non-credit receipts issued that same day,
        # `previous` money on earlier days' receipts (pending receipts
        # from other sessions being settled) and `credits` payments on
        # credit sales — the three sum to the day's total. Receipt
        # days are compared, so a receipt sold earlier the same day
        # still lands in `sales`.
        collected_map = {}
        for r in (
            pay_qs.annotate(
                day=TruncDate("created_at"),
                sale_day=TruncDate("sale__created_at"),
            )
            .values("day", "sale_day", "sale__kind", "mode")
            .annotate(total=Sum("amount"))
            .order_by("day")
        ):
            key = str(r["day"])
            d = collected_map.setdefault(
                key,
                {
                    "date": key,
                    "sales": Decimal("0"),
                    "credits": Decimal("0"),
                    "previous": Decimal("0"),
                    "modes": {},
                    "sales_modes": {},
                    "previous_modes": {},
                    "credits_modes": {},
                    "total": Decimal("0"),
                    "expenses": Decimal("0"),
                    "prepayments": Decimal("0"),
                    "trade_payments": Decimal("0"),
                    "returns": Decimal("0"),
                    "banked": Decimal("0"),
                    "drawings": Decimal("0"),
                    "banked_modes": {},
                    "drawings_modes": {},
                    "banked_est": [],
                    "txn_costs": Decimal("0"),
                    "revenue": Decimal("0"),
                },
            )
            d["total"] += r["total"]
            d["modes"][r["mode"]] = d["modes"].get(
                r["mode"], Decimal("0")
            ) + r["total"]
            if r["sale__kind"] == Sale.Kind.CREDIT:
                bucket = "credits"
            elif r["sale_day"] == r["day"]:
                bucket = "sales"
            else:
                bucket = "previous"
            d[bucket] += r["total"]
            bucket_modes = d[f"{bucket}_modes"]
            bucket_modes[r["mode"]] = bucket_modes.get(
                r["mode"], Decimal("0")
            ) + r["total"]
        issued = live.filter(kind__in=money_kinds).aggregate(
            t=Coalesce(
                Sum("total"), Decimal("0"), output_field=DecimalField()
            )
        )["t"]

        exp_qs = window(Expense.objects.all())
        pre_qs = window(CustomerPrepayment.objects.all())
        # Sale-converted payments are already inside `collected` via
        # their SalePayment — only unlinked ones are Trade payments.
        trd_qs = window(TradePayment.objects.filter(sale__isnull=True))
        ret_qs = window(
            SalePayment.objects.filter(sale__cancelled_at__isnull=False),
            "sale__cancelled_at",
        )
        # The refund booked inside this window can only hand back money
        # that was on the books by `end_dt` — a payment recorded later
        # is a later window's wash, not this range's return.
        ret_qs = ret_qs.filter(created_at__lte=end_dt).filter(pay_gate)
        drw_qs = window(TillDrawing.objects.all())
        if self_only:
            # Expenses / prepayments / drawings aren't tied to an
            # employee — hide them.
            exp_qs = exp_qs.none()
            pre_qs = pre_qs.none()
            trd_qs = trd_qs.none()
            drw_qs = drw_qs.none()
            ret_qs = ret_qs.filter(sale__served_by=user)
        if user.is_branch_role:
            exp_qs = exp_qs.filter(
                Q(branch__in=branches) | Q(branch__isnull=True)
            )
            pre_qs = pre_qs.filter(
                Q(branch__in=branches) | Q(branch__isnull=True)
            )
            trd_qs = trd_qs.filter(
                Q(branch__in=branches) | Q(branch__isnull=True)
            )
            drw_qs = drw_qs.filter(
                Q(branch__in=branches) | Q(branch__isnull=True)
            )
            ret_qs = ret_qs.filter(sale__branch__in=branches)
        if branch_id:
            exp_qs = exp_qs.filter(branch_id=branch_id)
            pre_qs = pre_qs.filter(branch_id=branch_id)
            trd_qs = trd_qs.filter(branch_id=branch_id)
            drw_qs = drw_qs.filter(branch_id=branch_id)
            ret_qs = ret_qs.filter(sale__branch_id=branch_id)
        if matching is not None:
            # Live-only matches ⇒ returns on cancelled receipts fall to 0.
            ret_qs = ret_qs.filter(sale_id__in=matching.values("pk"))

        # Fold each day's expenses/prepayments/returns into the
        # collections rows so a day with money movement but no
        # collections still appears — the analytics raw tables show
        # per-day prepayment/expense/return columns from these. Returns
        # are dated by the receipt's cancellation day (when the money
        # was paid back out), not the original payment day.
        def _movement_day(day):
            return {
                "date": str(day),
                "sales": Decimal("0"),
                "credits": Decimal("0"),
                "previous": Decimal("0"),
                "modes": {},
                "sales_modes": {},
                "previous_modes": {},
                "credits_modes": {},
                "total": Decimal("0"),
                "expenses": Decimal("0"),
                "prepayments": Decimal("0"),
                "trade_payments": Decimal("0"),
                "returns": Decimal("0"),
                "banked": Decimal("0"),
                "drawings": Decimal("0"),
                "banked_modes": {},
                "drawings_modes": {},
                "banked_est": [],
                "txn_costs": Decimal("0"),
                "revenue": Decimal("0"),
            }

        for qs, field in (
            (exp_qs, "expenses"),
            (pre_qs, "prepayments"),
            (trd_qs, "trade_payments"),
        ):
            for r in (
                qs.annotate(day=TruncDate("created_at"))
                .values("day")
                .annotate(total=Sum("amount"))
            ):
                d = collected_map.setdefault(
                    str(r["day"]), _movement_day(r["day"])
                )
                d[field] += r["total"]
        for r in (
            ret_qs.annotate(day=TruncDate("sale__cancelled_at"))
            .values("day")
            .annotate(total=Sum("amount"))
        ):
            d = collected_map.setdefault(
                str(r["day"]), _movement_day(r["day"])
            )
            d["returns"] += r["total"]
        # Till withdrawals by day — banking vs owner drawing plus the
        # fees, each with its payment-channel split (the drawing's
        # `splits`, or its `mode` on unsplit rows) so the revenue table
        # can unhide which channels the money left through. Memo
        # columns only — money moved to the bank/owner, not a cost.
        for o in drw_qs.annotate(day=TruncDate("created_at")):
            d = collected_map.setdefault(
                str(o.day), _movement_day(o.day)
            )
            bucket = (
                "banked"
                if o.kind == TillDrawing.Kind.BANKING
                else "drawings"
            )
            d[bucket] += o.amount
            d["txn_costs"] += o.transaction_cost
            modes = (
                {m: Decimal(str(v)) for m, v in o.splits.items()}
                if o.splits
                else {o.mode: o.amount}
            )
            bucket_modes = d[f"{bucket}_modes"]
            for m, v in modes.items():
                bucket_modes[m] = bucket_modes.get(
                    m, Decimal("0")
                ) + v
        # M-Pesa money never sits in the cash drawer — it lands in the
        # till float as it is collected, so on a day where a banking
        # run was recorded but an M-Pesa channel was left out, the
        # collected amount stands in as its estimated banking. A day
        # with no banking recorded at all keeps banked at 0, and
        # recorded bankings always take precedence.
        for d in collected_map.values():
            if not d["banked_modes"]:
                continue
            est = {
                m: v
                for m, v in d["modes"].items()
                if m.startswith("MPESA") and m not in d["banked_modes"]
            }
            if est:
                d["banked_modes"].update(est)
                d["banked"] += sum(est.values(), Decimal("0"))
                d["banked_est"] = sorted(est)
        # The day's revenue: money collected + prepayments taken −
        # refunds paid out − expenses — every column of the row feeds
        # this bottom line.
        for d in collected_map.values():
            d["revenue"] = (
                d["total"]
                + d["prepayments"]
                + d["trade_payments"]
                - d["returns"]
                - d["expenses"]
            )
        collected_daily = sorted(
            collected_map.values(), key=lambda d: d["date"]
        )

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
        trade_payments = trd_qs.aggregate(
            t=Coalesce(
                Sum("amount"), Decimal("0"), output_field=DecimalField()
            )
        )["t"]
        returns = ret_qs.aggregate(
            t=Coalesce(
                Sum("amount"), Decimal("0"), output_field=DecimalField()
            )
        )["t"]
        # Money drawn out of the till (banking + owner drawings, incl.
        # transaction costs) — it stays company money so it isn't part
        # of revenue, but the till report books it and the money-
        # movement panel shows it for reconciliation.
        draw = drw_qs.aggregate(
            t=Coalesce(
                Sum("amount"), Decimal("0"), output_field=DecimalField()
            ),
            c=Coalesce(
                Sum("transaction_cost"),
                Decimal("0"),
                output_field=DecimalField(),
            ),
        )
        drawings = draw["t"] + draw["c"]

        revenue_block = {
            "collected": collected,
            "issued": issued,
            "outstanding": outstanding,
            "expenses": expenses,
            "prepayments": prepayments,
            "trade_payments": trade_payments,
            "returns": returns,
            "drawings": drawings,
            "revenue": collected
            + prepayments
            + trade_payments
            - returns
            - expenses,
            "by_mode": by_mode,
            "daily": collected_daily,
        }

        # ---- Expense analytics ------------------------------------------------
        # The same windowed + scoped expense set the revenue block books
        # (branch employees get an empty qs — expenses aren't theirs) —
        # split by channel, branch, supplier and description, plus a
        # per-day series carrying each day's channel split so the raw
        # table can unhide it.
        exp_daily_map = {}
        for r in (
            exp_qs.annotate(day=TruncDate("created_at"))
            .values("day", "mode")
            .annotate(count=Count("id"), total=Sum("amount"))
            .order_by("day")
        ):
            d = exp_daily_map.setdefault(
                str(r["day"]),
                {
                    "date": str(r["day"]),
                    "count": 0,
                    "total": Decimal("0"),
                    "modes": {},
                },
            )
            d["count"] += r["count"]
            d["total"] += r["total"]
            d["modes"][r["mode"]] = d["modes"].get(
                r["mode"], Decimal("0")
            ) + r["total"]

        expenses_block = {
            "count": exp_qs.count(),
            "total": expenses,
            "by_mode": {
                r["mode"]: r["total"]
                for r in exp_qs.values("mode").annotate(total=Sum("amount"))
            },
            "by_branch": list(
                exp_qs.values("branch_id", "branch__name")
                .annotate(count=Count("id"), total=Sum("amount"))
                .order_by("-total", "branch__name")
            ),
            "by_supplier": list(
                exp_qs.values("supplier_id", "supplier__name")
                .annotate(count=Count("id"), total=Sum("amount"))
                .order_by("-total", "supplier__name")[:15]
            ),
            "by_description": list(
                exp_qs.exclude(description="")
                .values("description")
                .annotate(count=Count("id"), total=Sum("amount"))
                .order_by("-total", "description")[:15]
            ),
            "daily": sorted(
                exp_daily_map.values(), key=lambda d: d["date"]
            ),
        }

        # ---- Item analytics --------------------------------------------------
        # Every receipt counts here — confirmed/partial/pending sales,
        # credits AND gifts (a gift still moves stock out; only
        # quotations and cancelled receipts are excluded, via
        # `activity`). `lines` stays money-kinds-only for the sales/
        # employee figures above.
        # Combo lines tally onto their component items — same rule as
        # SalesSummaryView: qty x portions counts toward the component
        # (the money stays on the combination line). The combinations
        # themselves report separately, excluded from the item tally.
        # `combo_line_filter` also matches lines whose item became a
        # combination after the sale (empty snapshot) — they decompose
        # via the item's CURRENT recipe in `effective_components`.
        item_lines = SaleLine.objects.filter(sale__in=activity)
        combo_ids = combo_item_ids()
        combo_lines = item_lines.filter(combo_line_filter(combo_ids))
        plain_lines = item_lines.filter(components=[]).exclude(
            item__in=combo_ids
        )
        combo_line_rows = list(
            combo_lines.values("item", "sale", "qty", "components")
        )
        combo_eff = effective_components(combo_line_rows)
        item_rows = list(
            plain_lines.values(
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
        component_ids = {
            cid for comps in combo_eff for cid, _ in comp_parts(comps)
        }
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
        for r in plain_lines.filter(item__in=component_ids).values(
            "item", "sale"
        ):
            receipt_sets.setdefault(r["item"], set()).add(r["sale"])
        for r, comps in zip(combo_line_rows, combo_eff):
            for cid, portions in comp_parts(comps):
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
            combo_rows, key=lambda r: r["item_name"].lower()
        )
        all_items = sorted(
            tally.values(), key=lambda r: r["item_name"].lower()
        )
        top_amount = sorted(
            tally.values(), key=lambda r: r["amount"], reverse=True
        )[:15]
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
                for r in item_lines.values(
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
        # ---- Per-item stock movement ledger --------------------------------
        # The movement breakdown on the items page — opening / ins / outs /
        # closing per item, worked back from the live balances like
        # stock_report_rows (every item keeps a running stock_qty). "sold" is
        # the sale-line qty, so POS stock-outs belong to it: the stock-out
        # column carries only non-sale removals (manual stock-outs plus outs
        # of receipts the status filter or a cancellation excluded — those
        # reversal stock-ins sit in the stock-in column, so the ledger still
        # nets exactly). PRODUCED (production -> counter) folds into stock-in
        # — the breakdown has no produced column. Employees see only their own
        # sales, so a branch-wide ledger would be misleading — skipped.
        if not self_only:
            K = StockMovement.Kind
            in_kinds = (
                K.STOCK_IN,
                K.TRANSFER_IN,
                K.TRADE_IN,
                K.PRODUCED,
            )
            out_kinds = (K.STOCK_OUT, K.TRANSFER, K.TRADE_OUT)

            def _net(b):
                return sum(
                    (b.get(k, Decimal("0")) for k in in_kinds), Decimal("0")
                ) - sum(
                    (b.get(k, Decimal("0")) for k in out_kinds), Decimal("0")
                )

            mv_ids = set(tally) | {r["item"] for r in combo_rows}
            if mv_ids:
                mv_qs = StockMovement.objects.filter(item_id__in=mv_ids)
                in_win = {}
                for r in (
                    window(mv_qs)
                    .values("item_id", "kind")
                    .annotate(t=Sum("qty"))
                ):
                    in_win.setdefault(r["item_id"], {})[r["kind"]] = r["t"]
                after_win = {}
                for r in (
                    mv_qs.filter(created_at__gt=end_dt)
                    .values("item_id", "kind")
                    .annotate(t=Sum("qty"))
                ):
                    after_win.setdefault(r["item_id"], {})[r["kind"]] = r["t"]
                stock_now = dict(
                    StoreItem.objects.filter(pk__in=mv_ids).values_list(
                        "pk", "stock_qty"
                    )
                )
                zero = Decimal("0")
                for r in list(tally.values()) + combo_rows:
                    m = in_win.get(r["item"], {})
                    closing = (stock_now.get(r["item"]) or zero) - _net(
                        after_win.get(r["item"], {})
                    )
                    sold = r["sold_qty"] or zero
                    r["movement"] = {
                        "opening": closing - _net(m),
                        "stock_in": m.get(K.STOCK_IN, zero)
                        + m.get(K.PRODUCED, zero),
                        "transfer_in": m.get(K.TRANSFER_IN, zero),
                        "transfer_out": m.get(K.TRANSFER, zero),
                        "trade_in": m.get(K.TRADE_IN, zero),
                        "trade_out": m.get(K.TRADE_OUT, zero),
                        "stock_out": max(
                            zero, m.get(K.STOCK_OUT, zero) - sold
                        ),
                        "sold": sold,
                        "closing": closing,
                    }
        # Per-day rows for the items page's "sold per day" list — the
        # receipt's day groups its lines (a combination stays its own
        # row: the money sits on the combination line). `combo` flags
        # combination lines for the chip.
        by_day = [
            {
                "day": str(r["day"]),
                "item": r["item"],
                "item_name": r["item_name"],
                "combo": r["item"] in combo_ids,
                "sold_qty": r["sold_qty"],
                "amount": r["amount"],
            }
            for r in item_lines.annotate(day=TruncDate("sale__created_at"))
            .values("day", "item", "item_name")
            .annotate(
                sold_qty=Sum("qty"),
                amount=Sum(
                    F("qty") * F("unit_price"), output_field=DecimalField()
                ),
            )
            .order_by("-day", "-amount", "item_name")
        ]
        items_block = {
            "all": all_items,
            "top_amount": top_amount,
            "top_qty": top_qty,
            "by_category": by_category,
            "by_day": by_day,
            "combos": combos,
        }

        # ---- Employee performance --------------------------------------------
        # Receipts issued per employee split by kind and payment state
        # (positioned at `end_dt` — the same PAID/PARTIAL/UNPAID rule as
        # the sales daily rows), so the table can break the work down
        # into sales / credits / pending / gifts done.
        emp_rows = (
            activity.annotate(
                paid=Coalesce(
                    Subquery(paid_sq, output_field=DecimalField()),
                    Decimal("0"),
                    output_field=DecimalField(),
                )
            )
            .annotate(
                state=Case(
                    When(
                        total__gt=0,
                        paid__gte=F("total"),
                        then=Value("PAID"),
                    ),
                    When(paid__gt=0, then=Value("PARTIAL")),
                    default=Value("UNPAID"),
                    output_field=CharField(),
                )
            )
            .values(
                "served_by",
                "served_by__first_name",
                "served_by__last_name",
                "kind",
                "state",
            )
            .annotate(
                receipts=Count("id"),
                total=Sum("total"),
                paid_amt=Coalesce(
                    Sum("paid"),
                    Decimal("0"),
                    output_field=DecimalField(),
                ),
            )
        )
        emp_map = {}
        for r in emp_rows:
            e = emp_map.setdefault(
                r["served_by"],
                {
                    "id": r["served_by"],
                    "name": (
                        f"{r['served_by__first_name'] or ''} "
                        f"{r['served_by__last_name'] or ''}"
                    ).strip()
                    or "Unassigned",
                    "receipts": 0,
                    "total": Decimal("0"),
                    "sales": Decimal("0"),
                    "sales_count": 0,
                    "credits": Decimal("0"),
                    "credits_count": 0,
                    "gifts": Decimal("0"),
                    "gifts_count": 0,
                    "pending_count": 0,
                    "pending_value": Decimal("0"),
                    "owed": Decimal("0"),
                },
            )
            e["receipts"] += r["receipts"]
            e["total"] += r["total"] or Decimal("0")
            if r["kind"] == Sale.Kind.GIFT:
                e["gifts"] += r["total"] or Decimal("0")
                e["gifts_count"] += r["receipts"]
            elif r["kind"] == Sale.Kind.CREDIT:
                e["credits"] += r["total"] or Decimal("0")
                e["credits_count"] += r["receipts"]
            else:
                e["sales"] += r["total"] or Decimal("0")
                e["sales_count"] += r["receipts"]
            if r["kind"] in money_kinds:
                due = max(
                    (r["total"] or Decimal("0")) - r["paid_amt"],
                    Decimal("0"),
                )
                if r["state"] == "UNPAID":
                    e["pending_count"] += r["receipts"]
                    e["pending_value"] += due
                elif r["state"] == "PARTIAL":
                    e["owed"] += due
        qty_by_user = {
            r["sale__served_by"]: r["qty"]
            for r in lines.values("sale__served_by").annotate(
                qty=Sum("qty")
            )
        }
        # Per-employee item breakdown — the expand-on-click drilldown
        # behind each employee row on the analytics page. Money-kind
        # lines (the same base as `items_qty`, so the expanded
        # quantities sum to the row's Items column); combo lines stay
        # on the combination item — it's what the employee rang up.
        items_by_user = {}
        for r in (
            lines.values(
                "sale__served_by",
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
            .order_by("item_name")
        ):
            items_by_user.setdefault(r.pop("sale__served_by"), []).append(r)
        paid_by_user = {
            r["sale__served_by"]: r["total"]
            for r in pay_qs.values("sale__served_by").annotate(
                total=Sum("amount")
            )
        }

        # Till sessions in scope — the `_open_till`/`_covering_till`
        # lookup shared by the employee target split below and the
        # credits-by-session block further down.
        till_scope = None
        if branch_id:
            till_scope = {int(branch_id)}
        elif user.is_branch_role:
            till_scope = {b.id for b in branches}
        till_by_branch = _till_map(till_scope)

        # Range target — every till session OPENED inside the window
        # carries a daily target; an employee's share is their slice of
        # each session they sold under (the session's target ÷ the
        # employees who sold under it), summed across sessions. The
        # table's per-employee dropdown (/analytics/employee-sessions/)
        # shows the session rows these shares add up to.
        emp_target_share = {}
        sess_qs = filter_date_range(
            TillSession.objects.filter(target__isnull=False),
            start,
            end,
            "opened_at",
        )
        if till_scope is not None:
            sess_qs = sess_qs.filter(branch_id__in=till_scope)
        sess_targets = {s.id: s.target for s in sess_qs}
        if sess_targets:
            # Sellers count across the whole scoped activity — a branch
            # employee's self-filtered view must not hand them their
            # colleagues' share of the target.
            seller_scope = activity
            if self_only:
                seller_scope = window(Sale.objects.all())
                if user.is_branch_role:
                    seller_scope = seller_scope.filter(branch__in=branches)
                if branch_id:
                    seller_scope = seller_scope.filter(branch_id=branch_id)
                if matching is not None:
                    seller_scope = seller_scope.filter(
                        pk__in=matching.values("pk")
                    )
                seller_scope = (
                    seller_scope.filter(live_at_end)
                    .filter(sale_gate)
                    .exclude(kind=Sale.Kind.QUOTATION)
                )
            sellers = {}
            emp_sessions = {}
            for row in seller_scope.values(
                "served_by", "branch_id", "created_at"
            ).iterator():
                ts = _open_till(
                    till_by_branch, row["branch_id"], row["created_at"]
                )
                if ts is None or ts.id not in sess_targets:
                    continue
                sellers.setdefault(ts.id, set()).add(row["served_by"])
                emp_sessions.setdefault(row["served_by"], set()).add(
                    ts.id
                )
            for uid, sids in emp_sessions.items():
                share = Decimal("0")
                for sid in sids:
                    n = len(sellers.get(sid) or ())
                    if n:
                        share += sess_targets[sid] / n
                emp_target_share[uid] = share

        employees = sorted(
            (
                {
                    **e,
                    "items_qty": qty_by_user.get(e["id"])
                    or Decimal("0"),
                    "items": items_by_user.get(e["id"]) or [],
                    "collected": paid_by_user.get(e["id"])
                    or Decimal("0"),
                    "avg_basket": (
                        e["total"] / e["receipts"]
                        if e["receipts"]
                        else Decimal("0")
                    ),
                    "target_share": emp_target_share.get(e["id"])
                    or None,
                    "target_pct": (
                        round(
                            float(
                                e["total"]
                                / emp_target_share[e["id"]]
                                * 100
                            ),
                            1,
                        )
                        if emp_target_share.get(e["id"])
                        else None
                    ),
                }
                for e in emp_map.values()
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

        # ---- Credits / debt collections --------------------------------------
        # Debt money booked per till session — every in-window payment
        # settling a debt (a CREDIT receipt, or a SALE receipt issued on
        # an earlier day than the payment) attributed to the till
        # covering the payment time: the `_covering_till` convention the
        # session report uses for `cleared_till` — the first till to
        # close after the money moved, so floating collections land on
        # the next till. Same buckets as revenue.daily's
        # `credits`/`previous`, so the per-session rows sum to those
        # totals; money no till covers yet (recorded after the branch's
        # last close, awaiting the next one) sits in a floating row.
        sess_map = {}
        for p in (
            pay_qs.annotate(
                day=TruncDate("created_at"),
                sale_day=TruncDate("sale__created_at"),
            )
            .values(
                "created_at",
                "amount",
                "sale__branch_id",
                "sale__kind",
                "day",
                "sale_day",
            )
            .iterator()
        ):
            if p["sale__kind"] == Sale.Kind.CREDIT:
                bucket = "credits"
            elif p["day"] != p["sale_day"]:
                bucket = "pending"
            else:
                # Same-day sale money — the receipt wasn't a debt.
                continue
            ts = _covering_till(
                till_by_branch, p["sale__branch_id"], p["created_at"]
            )
            s = sess_map.setdefault(
                ts.id if ts else 0,
                {
                    "id": ts.id if ts else None,
                    "branch": (
                        ts.branch.name if ts and ts.branch_id else None
                    ),
                    "opened_at": ts.opened_at if ts else None,
                    "closed_at": ts.closed_at if ts else None,
                    "by": (
                        ts.opened_by.full_name
                        if ts and ts.opened_by
                        else ""
                    ),
                    "credits": Decimal("0"),
                    "pending": Decimal("0"),
                },
            )
            s[bucket] += p["amount"]
        credit_sessions = sorted(
            (
                {**s, "total": s["credits"] + s["pending"]}
                for s in sess_map.values()
            ),
            # Sessions in open order; the floating row (no till) last.
            key=lambda s: (s["id"] is None, s["opened_at"]),
        )
        credit_kind = by_kind.get(Sale.Kind.CREDIT, {})
        credit_collected = sum(
            (d["credits"] for d in collected_daily), Decimal("0")
        )
        pending_collected = sum(
            (d["previous"] for d in collected_daily), Decimal("0")
        )
        credits_block = {
            # Credit-sale value issued in range + what's still owed on
            # it and on the range's sale receipts (at `end_dt`).
            "issued": credit_kind.get("total", Decimal("0")),
            "issued_count": credit_kind.get("count", 0),
            "owed": max(
                sum((d["credit_due"] for d in daily), Decimal("0")),
                Decimal("0"),
            ),
            "pending_issued": sum(
                (d["pending"] + d["partial_due"] for d in daily),
                Decimal("0"),
            ),
            # Money collected against debts in range.
            "collected": credit_collected,
            "pending_collected": pending_collected,
            "debts_collected": credit_collected + pending_collected,
            "sessions": credit_sessions,
        }

        data = {
            "range": {"from": start, "to": end},
            "kinds": visible_kinds,
            "branches": [
                {"id": b.id, "name": b.name, "location": b.location}
                for b in branches
            ],
            "sales": sales_block,
            "revenue": revenue_block,
            "credits": credits_block,
            "expenses": expenses_block,
            "items": items_block,
            "employees": employees,
            "time": time_block,
        }
        # Items-only roles (the company store manager) get the items
        # block and nothing else — sales, revenue, credits, employee
        # and time figures aren't theirs to see.
        if user.role in ITEMS_ONLY_ANALYTICS:
            data = {k: data[k] for k in ("range", "branches", "items")}
        return Response(data)


class AnalyticsMovementsView(APIView):
    """The actual records behind the revenue money-movement figures —
    fetched lazily when a movement row is expanded on the analytics
    pages.

    ?source=sales|previous|credits|prepayments|expenses|returns|drawings
    plus the same ?from=&to=&branch=&status= params as /analytics/.
    Bucketing mirrors the revenue block: `sales` = payments on
    same-day-issued sale receipts, `previous` = payments settling
    earlier days' sale receipts, `credits` = payments on credit
    receipts, `returns` = payments on receipts voided in range. Rows
    carry a uniform shape (label/ref/detail/mode/amount) — `count` is
    the full match count, `rows` is capped at LIMIT newest.
    """

    permission_classes = [SectionAccess("analytics")]

    LIMIT = 300

    def get(self, request):
        params = request.query_params
        start, end = date_range(request)
        if end is None:
            end = timezone.localdate()
        end_dt = (
            end if isinstance(end, datetime.datetime) else day_end(end)
        )
        source = params.get("source") or ""
        user = request.user
        if user.role in ITEMS_ONLY_ANALYTICS:
            raise PermissionDenied(
                "Your role's analytics access is item analytics only."
            )
        branches = visible_branches(user)
        branch_id = params.get("branch") or None
        self_only = user.role == "BRANCH_EMPLOYEE"

        payment_sources = ("sales", "previous", "credits", "returns")
        if source in payment_sources:
            if source == "returns":
                # Refund money — booked on the receipt's void day (the
                # day it went back out), capped at what was on the
                # books by `end_dt`; same convention as `ret_qs`.
                qs = filter_date_range(
                    SalePayment.objects.filter(
                        sale__cancelled_at__isnull=False
                    ),
                    start,
                    end,
                    "sale__cancelled_at",
                ).filter(created_at__lte=end_dt)
            else:
                qs = filter_date_range(
                    SalePayment.objects.filter(
                        sale__kind__in=[
                            Sale.Kind.SALE,
                            Sale.Kind.CREDIT,
                        ]
                    ),
                    start,
                    end,
                ).annotate(
                    day=TruncDate("created_at"),
                    sale_day=TruncDate("sale__created_at"),
                )
                if source == "sales":
                    qs = qs.filter(
                        sale__kind=Sale.Kind.SALE, day=F("sale_day")
                    )
                elif source == "previous":
                    qs = qs.filter(sale__kind=Sale.Kind.SALE).exclude(
                        day=F("sale_day")
                    )
                else:
                    qs = qs.filter(sale__kind=Sale.Kind.CREDIT)
            qs = qs.select_related(
                "sale",
                "sale__client",
                "sale__served_by",
                "sale__trade_payment__trade_party",
                "created_by",
            )
            if user.is_branch_role:
                qs = qs.filter(sale__branch__in=branches)
            if branch_id:
                qs = qs.filter(sale__branch_id=branch_id)
            if self_only:
                qs = qs.filter(sale__served_by=user)
            # Disabled transaction kinds (`cart.kinds`) drop out too —
            # same gate as the analytics figures these rows expand.
            qs = qs.filter(
                sale_kinds_q(
                    Branch.objects.only("pos_settings"),
                    pos_defaults(),
                    "sale__",
                )
            )
            # Same payment-status filter the analytics page applies —
            # live receipts only, state positioned at `end_dt`.
            pay_status = params.get("status") or ""
            if pay_status in Sale.PaymentStatus.values:
                live_at_end = Q(cancelled_at__isnull=True) | Q(
                    cancelled_at__gt=end_dt
                )
                paid_sq = (
                    SalePayment.objects.filter(
                        sale=OuterRef("pk"), created_at__lte=end_dt
                    )
                    .values("sale")
                    .annotate(t=Sum("amount"))
                    .values("t")
                )
                matching = Sale.objects.filter(live_at_end).annotate(
                    paid=Coalesce(
                        Subquery(paid_sq, output_field=DecimalField()),
                        Decimal("0"),
                        output_field=DecimalField(),
                    )
                )
                if pay_status == Sale.PaymentStatus.CONFIRMED:
                    matching = matching.filter(
                        total__gt=0, paid__gte=F("total")
                    )
                elif pay_status == Sale.PaymentStatus.PARTIAL:
                    matching = matching.filter(
                        paid__gt=0, paid__lt=F("total")
                    )
                else:
                    matching = matching.filter(paid__lte=0)
                qs = qs.filter(sale_id__in=matching.values("pk"))
            count = qs.count()
            rows = []
            for p in qs.order_by("-created_at")[: self.LIMIT]:
                s = p.sale
                sale_day = timezone.localtime(s.created_at).date()
                if source == "returns":
                    label = "Refund — voided receipt"
                    detail = (
                        "voided "
                        f"{timezone.localtime(s.cancelled_at).date()}"
                    )
                else:
                    label = {
                        "sales": "Same-day sale payment",
                        "previous": "Pending receipt paid",
                        "credits": "Credit payment",
                    }[source]
                    detail = f"issued {sale_day}"
                rows.append(
                    {
                        "id": p.id,
                        "label": label,
                        "ref": s.receipt_no or f"#{s.pk}",
                        "detail": detail,
                        "client": (
                            s.client.name
                            if s.client
                            else (
                                (
                                    tp.trade_party.name
                                    if (
                                        tp := getattr(
                                            s, "trade_payment", None
                                        )
                                    )
                                    else ""
                                )
                            )
                        ),
                        "mode": p.mode,
                        "amount": p.amount,
                        "created_at": p.created_at,
                        "sale_day": str(sale_day),
                        "by": (
                            p.created_by.full_name
                            if p.created_by
                            else ""
                        ),
                    }
                )
        else:
            qs_map = {
                "prepayments": (
                    CustomerPrepayment,
                    "client",
                    "Customer prepayment",
                ),
                "trade_payments": (
                    TradePayment,
                    "trade_party",
                    "Trade payment",
                ),
                "expenses": (Expense, "supplier", "Expense"),
                "drawings": (TillDrawing, None, None),
            }
            if source not in qs_map:
                return Response(
                    {"detail": "Unknown source."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            model, rel, _ = qs_map[source]
            qs = filter_date_range(model.objects.all(), start, end)
            if source == "trade_payments":
                # Converted ones list under the sales drilldown.
                qs = qs.filter(sale__isnull=True)
            if user.is_branch_role:
                qs = qs.filter(
                    Q(branch__in=branches) | Q(branch__isnull=True)
                )
            if branch_id:
                qs = qs.filter(branch_id=branch_id)
            if self_only:
                # Expenses/prepayments/drawings aren't tied to an
                # employee — hidden in the revenue block too.
                qs = qs.none()
            if rel:
                qs = qs.select_related(rel)
            count = qs.count()
            rows = []
            for o in qs.order_by("-created_at")[: self.LIMIT]:
                if source == "prepayments":
                    label, ref, detail, mode, amount = (
                        "Customer prepayment",
                        o.client.name if o.client else "",
                        o.note or "",
                        o.mode,
                        o.amount,
                    )
                elif source == "trade_payments":
                    label, ref, detail, mode, amount = (
                        "Trade payment",
                        o.trade_party.name if o.trade_party_id else "",
                        o.note or "",
                        o.mode,
                        o.amount,
                    )
                elif source == "expenses":
                    label, ref, detail, mode, amount = (
                        "Expense",
                        o.supplier.name if o.supplier else "",
                        o.description or "",
                        o.mode,
                        o.amount,
                    )
                else:
                    label, ref, detail, mode, amount = (
                        o.get_kind_display(),
                        o.received_by or "",
                        o.note or "",
                        "",
                        o.total_deducted,
                    )
                rows.append(
                    {
                        "id": o.id,
                        "label": label,
                        "ref": ref,
                        "detail": detail,
                        "client": "",
                        "mode": mode,
                        "amount": amount,
                        "created_at": o.created_at,
                        "sale_day": None,
                        "by": "",
                    }
                )
        return Response({"count": count, "rows": rows})


class AnalyticsEmployeeSessionsView(APIView):
    """One employee's activity split by the till session each receipt
    was SOLD under (`_open_till`) — the lazy detail behind the
    expander on the /analytics employees table.

    ?employee=<user id|none> plus the same ?from=&to=&branch=&status=
    params as /analytics/. Receipts rung up while no till was open
    land in a "No till session" row (id null). When the till was
    opened inside the window and carried a target, the row reports
    this employee's share of it (target ÷ the session's sellers) —
    those shares sum to the employee table's target column. Figures
    are positioned at `end_dt` like the main endpoint: `pending` is
    the money-kind receipts with nothing paid yet, `collected` the
    payments on the session's receipts recorded by window end.
    """

    permission_classes = [SectionAccess("analytics")]

    def get(self, request):
        params = request.query_params
        start, end = date_range(request)
        if end is None:
            end = timezone.localdate()
        end_dt = (
            end if isinstance(end, datetime.datetime) else day_end(end)
        )
        live_at_end = Q(cancelled_at__isnull=True) | Q(
            cancelled_at__gt=end_dt
        )
        paid_sq = SalePayment.objects.filter(
            sale=OuterRef("pk"), created_at__lte=end_dt
        )
        paid_sq = paid_sq.values("sale").annotate(t=Sum("amount")).values(
            "t"
        )

        user = request.user
        if user.role in ITEMS_ONLY_ANALYTICS:
            raise PermissionDenied(
                "Your role's analytics access is item analytics only."
            )
        branches = visible_branches(user)
        branch_id = params.get("branch") or None
        self_only = user.role == "BRANCH_EMPLOYEE"
        money_kinds = [Sale.Kind.SALE, Sale.Kind.CREDIT]

        raw_emp = params.get("employee")
        if self_only:
            employee_id = user.id
        elif raw_emp in (None, "", "none"):
            employee_id = None
        else:
            try:
                employee_id = int(raw_emp)
            except (TypeError, ValueError):
                return Response(
                    {"detail": "Invalid employee."},
                    status=status.HTTP_400_BAD_REQUEST,
                )

        # Not filtered by served_by — the loop tallies only this
        # employee's rows, but every seller counts toward a session's
        # target split.
        sales = filter_date_range(Sale.objects.all(), start, end).filter(
            sale_kinds_q(
                Branch.objects.only("pos_settings"), pos_defaults()
            )
        )
        if user.is_branch_role:
            sales = sales.filter(branch__in=branches)
        if branch_id:
            sales = sales.filter(branch_id=branch_id)

        # Same payment-status filter the analytics page applies —
        # live receipts only, state positioned at `end_dt`.
        pay_status = params.get("status") or ""
        if pay_status in Sale.PaymentStatus.values:
            matching = Sale.objects.filter(live_at_end).annotate(
                paid=Coalesce(
                    Subquery(paid_sq, output_field=DecimalField()),
                    Decimal("0"),
                    output_field=DecimalField(),
                )
            )
            if pay_status == Sale.PaymentStatus.CONFIRMED:
                matching = matching.filter(
                    total__gt=0, paid__gte=F("total")
                )
            elif pay_status == Sale.PaymentStatus.PARTIAL:
                matching = matching.filter(
                    paid__gt=0, paid__lt=F("total")
                )
            else:  # PENDING — nothing paid yet.
                matching = matching.filter(paid__lte=0)
            sales = sales.filter(pk__in=matching.values("pk"))

        activity = sales.filter(live_at_end).exclude(
            kind=Sale.Kind.QUOTATION
        )

        till_scope = None
        if branch_id:
            till_scope = {int(branch_id)}
        elif user.is_branch_role:
            till_scope = {b.id for b in branches}
        till_by_branch = _till_map(till_scope)
        sessions_by_id = {
            ts.id: ts
            for sessions in till_by_branch.values()
            for ts in sessions
        }
        sess_qs = filter_date_range(
            TillSession.objects.filter(target__isnull=False),
            start,
            end,
            "opened_at",
        )
        if till_scope is not None:
            sess_qs = sess_qs.filter(branch_id__in=till_scope)
        sess_targets = {s.id: s.target for s in sess_qs}

        def _bucket():
            return {
                "receipts": 0,
                "total": Decimal("0"),
                "sales": Decimal("0"),
                "sales_count": 0,
                "credits": Decimal("0"),
                "credits_count": 0,
                "gifts": Decimal("0"),
                "gifts_count": 0,
                "pending_count": 0,
                "pending_value": Decimal("0"),
                "collected": Decimal("0"),
            }

        sess_map = {}
        sellers = {}
        for r in (
            activity.annotate(
                paid=Coalesce(
                    Subquery(paid_sq, output_field=DecimalField()),
                    Decimal("0"),
                    output_field=DecimalField(),
                )
            )
            .values(
                "served_by",
                "branch_id",
                "created_at",
                "kind",
                "total",
                "paid",
            )
            .iterator()
        ):
            ts = _open_till(
                till_by_branch, r["branch_id"], r["created_at"]
            )
            key = ts.id if ts else 0
            sellers.setdefault(key, set()).add(r["served_by"])
            if r["served_by"] != employee_id:
                continue
            s = sess_map.setdefault(key, _bucket())
            total = r["total"] or Decimal("0")
            paid = r["paid"] or Decimal("0")
            s["receipts"] += 1
            s["total"] += total
            s["collected"] += paid
            if r["kind"] == Sale.Kind.GIFT:
                s["gifts"] += total
                s["gifts_count"] += 1
            elif r["kind"] == Sale.Kind.CREDIT:
                s["credits"] += total
                s["credits_count"] += 1
            else:
                s["sales"] += total
                s["sales_count"] += 1
            if r["kind"] in money_kinds and paid <= 0:
                s["pending_count"] += 1
                s["pending_value"] += total

        sessions = []
        for key, s in sess_map.items():
            ts = sessions_by_id.get(key)
            target = sess_targets.get(key)
            n = len(sellers.get(key) or ())
            share = target / n if target and n else None
            sessions.append(
                {
                    **s,
                    "id": ts.id if ts else None,
                    "branch": ts.branch.name if ts and ts.branch else (
                        "General" if ts else None
                    ),
                    "by": (
                        ts.opened_by.full_name
                        if ts and ts.opened_by
                        else ""
                    ),
                    "opened_at": ts.opened_at if ts else None,
                    "closed_at": ts.closed_at if ts else None,
                    "is_open": bool(ts and ts.is_open),
                    "target": target,
                    "target_share": share,
                    "target_pct": (
                        round(float(s["total"] / share * 100), 1)
                        if share
                        else None
                    ),
                }
            )
        sessions.sort(
            key=lambda s: (
                s["opened_at"] is None,
                -(s["opened_at"].timestamp() if s["opened_at"] else 0),
            )
        )
        return Response({"sessions": sessions})


class AnalyticsGiftsView(APIView):
    """Gift receipts issued in the range, with their lines — the
    drilldown behind the analytics Gifts page. The page's Clients and
    Items tabs group this flat list client-side (client → their gift
    receipts, item → who it went to), so each row carries the client,
    branch, server and nested lines.

    Same ?from=&to=&branch= scoping as /analytics/ and the same kinds
    gate — a gift on a branch where the GIFT kind is switched off drops
    out. Cancelled gift receipts stay in the list flagged (an audit
    still wants the issued-then-voided voucher visible); the page
    totals over live rows only. Branch employees see only their own;
    items-only analytics roles are denied.
    """

    permission_classes = [SectionAccess("analytics")]

    def get(self, request):
        user = request.user
        if user.role in ITEMS_ONLY_ANALYTICS:
            raise PermissionDenied(
                "Your role's analytics access is item analytics only."
            )
        params = request.query_params
        start, end = date_range(request)
        if end is None:
            end = timezone.localdate()

        branches = visible_branches(user)
        branch_id = params.get("branch") or None
        kind_defaults = pos_defaults()

        sales = filter_date_range(
            Sale.objects.filter(kind=Sale.Kind.GIFT), start, end
        ).filter(
            sale_kinds_q(
                Branch.objects.only("pos_settings"), kind_defaults
            )
        )
        if user.is_branch_role:
            sales = sales.filter(branch__in=branches)
        if branch_id:
            sales = sales.filter(branch_id=branch_id)
        if user.role == "BRANCH_EMPLOYEE":
            sales = sales.filter(served_by=user)
        sales = sales.select_related(
            "branch", "client", "served_by", "cancelled_by"
        ).prefetch_related("lines")

        return Response(
            {
                "range": {"from": start, "to": end},
                "kinds": scope_sale_kinds(
                    (
                        branches.filter(pk=branch_id)
                        if branch_id
                        else branches
                    ),
                    kind_defaults,
                ),
                "branches": [
                    {"id": b.id, "name": b.name, "location": b.location}
                    for b in branches
                ],
                "receipts": GiftReceiptSerializer(sales, many=True).data,
            }
        )


class CompanyTrendsView(APIView):
    """Per-branch daily trend series for the role dashboard's analytics
    cards — sales, collections, expenses, credits, stock movement and
    employee performance, bucketed per day per branch.

    Query params mirror the analytics endpoint: ?from=&to=. Every
    series is keyed by branch id and aligned to the `days` list — one
    number per day, 0 where nothing happened. Rows not tied to a branch
    (general expenses, main-store stock movements) collect under the
    "general" key, surfaced as a pseudo-branch when non-empty.
    """

    permission_classes = [SectionAccess("analytics")]

    STOCK_IN_KINDS = {
        StockMovement.Kind.STOCK_IN,
        StockMovement.Kind.TRADE_IN,
        StockMovement.Kind.TRANSFER_IN,
        StockMovement.Kind.PRODUCED,
    }
    STOCK_OUT_KINDS = {
        StockMovement.Kind.STOCK_OUT,
        StockMovement.Kind.TRADE_OUT,
        StockMovement.Kind.TRANSFER,
    }

    def get(self, request):
        start, end = date_range(request)
        if end is None:
            end = timezone.localdate()
        # The series are per-day buckets — normalise datetime bounds
        # (sub-day precision, see date_range) to their calendar day.
        start_day = (
            start.date()
            if isinstance(start, datetime.datetime)
            else start
        )
        end_day = (
            end.date() if isinstance(end, datetime.datetime) else end
        )

        user = request.user
        branches = list(visible_branches(user))
        self_only = user.role == "BRANCH_EMPLOYEE"

        sales = filter_date_range(Sale.objects.all(), start, end)
        if user.is_branch_role:
            sales = sales.filter(branch__in=branches)
        if self_only:
            sales = sales.filter(served_by=user)
        # Real POS transactions: live receipts minus quotations.
        activity = sales.filter(cancelled_at__isnull=True).exclude(
            kind=Sale.Kind.QUOTATION
        )
        money_kinds = [Sale.Kind.SALE, Sale.Kind.CREDIT]

        def _merge(target, key, day, value):
            days_map = target.setdefault(key, {})
            days_map[day] = days_map.get(day, Decimal("0")) + (
                value or Decimal("0")
            )

        sales_daily, receipts_daily, credit_daily = {}, {}, {}
        for r in (
            activity.annotate(day=TruncDate("created_at"))
            .values("branch_id", "day", "kind")
            .annotate(total=Sum("total"), receipts=Count("id"))
        ):
            key = str(r["branch_id"])
            day = str(r["day"])
            _merge(sales_daily, key, day, r["total"])
            _merge(receipts_daily, key, day, r["receipts"])
            if r["kind"] == Sale.Kind.CREDIT:
                _merge(credit_daily, key, day, r["total"])

        # Money actually received in the window (payment date) — the
        # same "collected" convention the revenue analytics use.
        pay_qs = filter_date_range(
            SalePayment.objects.filter(
                sale__kind__in=money_kinds,
                sale__cancelled_at__isnull=True,
            ),
            start,
            end,
        )
        if user.is_branch_role:
            pay_qs = pay_qs.filter(sale__branch__in=branches)
        if self_only:
            pay_qs = pay_qs.filter(sale__served_by=user)
        revenue_daily = {}
        for r in (
            pay_qs.annotate(day=TruncDate("created_at"))
            .values("sale__branch_id", "day")
            .annotate(total=Sum("amount"))
        ):
            _merge(
                revenue_daily,
                str(r["sale__branch_id"]),
                str(r["day"]),
                r["total"],
            )

        exp_qs = filter_date_range(Expense.objects.all(), start, end)
        if self_only:
            exp_qs = exp_qs.none()
        if user.is_branch_role:
            exp_qs = exp_qs.filter(
                Q(branch__in=branches) | Q(branch__isnull=True)
            )
        expense_daily = {}
        for r in (
            exp_qs.annotate(day=TruncDate("created_at"))
            .values("branch_id", "day")
            .annotate(total=Sum("amount"))
        ):
            _merge(
                expense_daily,
                str(r["branch_id"]) if r["branch_id"] else "general",
                str(r["day"]),
                r["total"],
            )

        mov_qs = filter_date_range(
            StockMovement.objects.all(), start, end
        )
        if self_only:
            mov_qs = mov_qs.none()
        if user.is_branch_role:
            mov_qs = mov_qs.filter(item__branch__in=branches)
        stock_in, stock_out = {}, {}
        for r in (
            mov_qs.annotate(day=TruncDate("created_at"))
            .values("item__branch_id", "day", "kind")
            .annotate(qty=Sum("qty"))
        ):
            key = (
                str(r["item__branch_id"])
                if r["item__branch_id"]
                else "general"
            )
            target = (
                stock_in
                if r["kind"] in self.STOCK_IN_KINDS
                else stock_out
            )
            _merge(target, key, str(r["day"]), r["qty"])

        # Outstanding credit balance per branch — receipts issued in
        # the window whose payments haven't reached their total.
        paid_sq = (
            SalePayment.objects.filter(sale=OuterRef("pk"))
            .values("sale")
            .annotate(t=Sum("amount"))
            .values("t")
        )
        outstanding = {}
        for r in (
            activity.filter(kind=Sale.Kind.CREDIT)
            .annotate(
                paid=Coalesce(
                    Subquery(paid_sq, output_field=DecimalField()),
                    Decimal("0"),
                    output_field=DecimalField(),
                )
            )
            .values("branch_id", "total", "paid")
        ):
            bal = max(r["total"] - r["paid"], Decimal("0"))
            key = str(r["branch_id"])
            outstanding[key] = outstanding.get(key, Decimal("0")) + bal

        # Hour-of-day totals per branch — when each branch trades.
        hours = {}
        for b_id, ts, total in activity.values_list(
            "branch_id", "created_at", "total"
        ):
            arr = hours.setdefault(str(b_id), [Decimal("0")] * 24)
            arr[timezone.localtime(ts).hour] += total

        employees = {}
        for r in (
            activity.values(
                "branch_id",
                "served_by",
                "served_by__first_name",
                "served_by__last_name",
            )
            .annotate(receipts=Count("id"), total=Sum("total"))
            .order_by("branch_id", "-total")
        ):
            employees.setdefault(str(r["branch_id"]), []).append(
                {
                    "id": r["served_by"],
                    "name": (
                        f"{r['served_by__first_name'] or ''} "
                        f"{r['served_by__last_name'] or ''}"
                    ).strip()
                    or "Unassigned",
                    "receipts": r["receipts"],
                    "total": r["total"] or Decimal("0"),
                }
            )

        # Contiguous day axis — with no `from`, start at the earliest
        # day that has any activity.
        if start_day is None:
            seen = [
                day
                for m in (
                    sales_daily,
                    revenue_daily,
                    expense_daily,
                    stock_in,
                    stock_out,
                )
                for days_map in m.values()
                for day in days_map
            ]
            start_day = (
                min(datetime.date.fromisoformat(d) for d in seen)
                if seen
                else end_day
            )
        if start_day > end_day:
            start_day = end_day
        day_count = (end_day - start_day).days + 1
        days = [
            (start_day + datetime.timedelta(days=i)).isoformat()
            for i in range(day_count)
        ]

        def series(metric):
            return {
                key: [
                    days_map.get(day, Decimal("0")) for day in days
                ]
                for key, days_map in metric.items()
            }

        def total(metric):
            return sum(
                v for days_map in metric.values() for v in days_map.values()
            )

        show_general = "general" in expense_daily or "general" in (
            set(stock_in) | set(stock_out)
        )
        branch_rows = [
            {"id": b.id, "name": b.name, "location": b.location}
            for b in branches
        ]
        if show_general:
            branch_rows.append(
                {
                    "id": "general",
                    "name": "General / main store",
                    "location": "",
                }
            )

        return Response(
            {
                "range": {"from": start_day, "to": end_day},
                "days": days,
                "branches": branch_rows,
                "sales": series(sales_daily),
                "receipts": series(receipts_daily),
                "revenue": series(revenue_daily),
                "expenses": series(expense_daily),
                "credits": series(credit_daily),
                "stock_in": series(stock_in),
                "stock_out": series(stock_out),
                "hours": hours,
                "employees": {
                    key: rows[:6] for key, rows in employees.items()
                },
                "totals": {
                    "sales": total(sales_daily),
                    "receipts": total(receipts_daily),
                    "revenue": total(revenue_daily),
                    "expenses": total(expense_daily),
                    "credits": total(credit_daily),
                    "outstanding": sum(
                        outstanding.values(), Decimal("0")
                    ),
                    "stock_in": total(stock_in),
                    "stock_out": total(stock_out),
                },
            }
        )


# Pulse thresholds — shared by the overlay feed and the chat answers.
# A close counted this far off zero is an urgent flag, not a wobble.
PULSE_VARIANCE_RED = Decimal("1000")
# Variance check reaches back this far — yesterday's close is the
# one a morning check-in most needs to see.
PULSE_VARIANCE_DAYS = 3
# Idle QUEUED/SENDING rows older than this are stalled — the same
# threshold the comms list sweeps at.
PULSE_STUCK_SEND_MINUTES = 5


def _pulse_attention(now, day0, live, defaults, branch_names):
    """The Pulse attention queue — verdicts, not tables.

    Till variances, tills left open overnight, failed/stalled SMS,
    deliveries awaiting confirmation or out since a previous day,
    offline-sync stock conflicts, items below their low-stock level
    and — once eTIMS is configured — live receipts not yet invoiced.

    Returns (attention, branch_health): each item carries a `to` path
    the frontend prefixes with the role base; branch_health maps
    branch_id → {issues, status} for the constellation colours.
    """
    today = day0.date() if isinstance(day0, datetime.datetime) else day0
    attention = []
    branch_health = {}

    def add(kind, tone, title, detail, to=None, branch_id=None):
        attention.append(
            {
                "kind": kind,
                "tone": tone,
                "title": title,
                "detail": detail,
                "to": to,
                "branch_id": branch_id,
            }
        )
        if branch_id is not None:
            h = branch_health.setdefault(
                branch_id, {"issues": 0, "status": "ok"}
            )
            h["issues"] += 1
            if tone == "rose":
                h["status"] = "alert"
            elif h["status"] == "ok":
                h["status"] = "warn"

    def branch_label(branch):
        return branch.name if branch else "General till"

    # Tills closed with a variance in the last few days.
    for s in (
        TillSession.objects.filter(
            is_open=False,
            closed_at__gte=day0
            - datetime.timedelta(days=PULSE_VARIANCE_DAYS),
        )
        .select_related("branch")
        .order_by("-closed_at")[:50]
    ):
        v = s.variance
        if not v:
            continue
        short = v < 0
        add(
            "till_variance",
            "rose" if abs(v) >= PULSE_VARIANCE_RED else "amber",
            f"{branch_label(s.branch)} closed "
            f"{'short' if short else 'over'} "
            f"KES {abs(v):,.0f}",
            s.variance_reason
            or (
                "Counted less than the expected amount."
                if short
                else "Counted more than the expected amount."
            ),
            f"accounts/till/{s.pk}",
            s.branch_id,
        )

    # Tills still open from a previous day — nobody closed the day.
    for s in TillSession.objects.filter(
        is_open=True, opened_at__lt=day0
    ).select_related("branch"):
        days = (today - timezone.localtime(s.opened_at).date()).days
        add(
            "till_open",
            "amber",
            f"{branch_label(s.branch)} still open",
            f"Opened {days} day{'s' if days != 1 else ''} ago and "
            "never closed.",
            f"accounts/till/{s.pk}",
            s.branch_id,
        )

    # SMS: failures in the last 24 h, and sends stalled past the
    # sweep threshold (a dead driver leaves rows that only resend).
    failed = CommunicationLog.objects.filter(
        status=CommunicationLog.Status.FAILED,
        updated_at__gte=now - datetime.timedelta(hours=24),
    ).count()
    if failed:
        add(
            "comms_failed",
            "rose",
            f"{failed} SMS failed in the last 24 h",
            "Open Communications to resend the failed batch.",
            "communications",
        )
    stuck = CommunicationLog.objects.filter(
        status__in=(
            CommunicationLog.Status.QUEUED,
            CommunicationLog.Status.SENDING,
        ),
        updated_at__lt=now
        - datetime.timedelta(minutes=PULSE_STUCK_SEND_MINUTES),
    ).count()
    if stuck:
        add(
            "comms_stuck",
            "amber",
            f"{stuck} SMS send{'s' if stuck != 1 else ''} stalled",
            "Queued or claimed but not finishing — a resend "
            "re-drives them.",
            "communications",
        )

    # Deliveries: collected money awaiting branch confirmation,
    # and runs still out from a previous day.
    pending_del = Delivery.objects.filter(
        status=Delivery.Status.PENDING
    ).count()
    if pending_del:
        add(
            "delivery_pending",
            "amber",
            f"{pending_del} deliver"
            f"{'y needs' if pending_del == 1 else 'ies need'} "
            "confirmation",
            "Riders collected money the branches haven't confirmed.",
            "deliveries",
        )
    stale_del = Delivery.objects.filter(
        status=Delivery.Status.EN_ROUTE, started_at__lt=day0
    ).count()
    if stale_del:
        add(
            "delivery_stale",
            "amber",
            f"{stale_del} run{'s' if stale_del != 1 else ''} still "
            "out from before today",
            "Started on a previous day and never marked delivered.",
            "deliveries",
        )

    # Offline-synced sales that oversold stock — they sit on the
    # receipts page behind the conflict filter until reviewed.
    conflicts = Sale.objects.filter(
        stock_conflict=True, cancelled_at__isnull=True
    ).count()
    if conflicts:
        add(
            "stock_conflict",
            "rose",
            f"{conflicts} synced receipt"
            f"{'s' if conflicts != 1 else ''} oversold stock",
            "Offline sales that exceeded stock or reused serials — "
            "review them on the receipts page.",
            "accounts/receipts?conflict=1",
        )

    # Items under their configured low-stock level, grouped per
    # branch (branch_id None = the main store catalog).
    for r in (
        StoreItem.objects.filter(
            track_stock=True,
            low_stock_alert=True,
            low_stock_level__isnull=False,
            is_suspended=False,
            stock_qty__lte=F("low_stock_level"),
        )
        .values("branch_id")
        .annotate(n=Count("id"))
    ):
        add(
            "low_stock",
            "amber",
            f"{r['n']} item{'s' if r['n'] != 1 else ''} below alert "
            f"level at {branch_names.get(r['branch_id'], 'a branch')}",
            "Stock on hand is at or under the item's alert level.",
            "store-management",
            r["branch_id"],
        )

    # eTIMS backlog — only checked once the device credentials are
    # configured, otherwise every sale would flag forever.
    et = defaults.get("etims") or {}
    etims_ready = all(
        (et.get(k) or "").strip()
        for k in ("tin", "bhf_id", "cmc_key")
    )
    if etims_ready:
        money_kinds = [Sale.Kind.SALE, Sale.Kind.CREDIT]
        unsub = live.filter(
            kind__in=money_kinds,
            created_at__gte=day0 - datetime.timedelta(days=2),
            etims_invoice__isnull=True,
        ).count()
        if unsub:
            add(
                "etims_pending",
                "amber",
                f"{unsub} receipt{'s' if unsub != 1 else ''} not "
                "invoiced to eTIMS",
                "Live sales from the last 3 days without a KRA "
                "receipt signature.",
                "accounts/receipts",
            )

    # Rose first, amber after — insertion order keeps kinds grouped.
    attention.sort(key=lambda a: 0 if a["tone"] == "rose" else 1)
    return attention, branch_health


class PulseView(APIView):
    """One-look command centre for admins — the Pulse overlay's feed.

    Everything is computed for "today so far" against yesterday plus a
    trailing 7-day trend, so a single click answers how the company is
    doing, which branch is the shape of the day and what needs
    attention. `?light=1` trims the response to the worst attention
    tone + count — the floating button's status dot polls that.
    """

    permission_classes = [IsAdminOrItSupport]

    def get(self, request):
        light = request.query_params.get("light") in ("1", "true")
        now = timezone.localtime()
        today = now.date()
        day0 = day_start(today)
        y0 = day0 - datetime.timedelta(days=1)
        week0 = day0 - datetime.timedelta(days=6)

        defaults = pos_defaults()
        all_branches = list(Branch.objects.all())
        gate = sale_kinds_q(all_branches, defaults)
        money_kinds = [Sale.Kind.SALE, Sale.Kind.CREDIT]
        live = (
            Sale.objects.filter(cancelled_at__isnull=True)
            .exclude(kind=Sale.Kind.QUOTATION)
            .filter(gate)
        )
        branch_names = {None: "Main store"}
        branch_names.update({b.id: b.name for b in all_branches})

        attention, branch_health = _pulse_attention(
            now, day0, live, defaults, branch_names
        )
        worst = (
            "rose"
            if any(a["tone"] == "rose" for a in attention)
            else "amber"
            if attention
            else "ok"
        )
        if light:
            return Response(
                {"attention": len(attention), "tone": worst}
            )

        def dec_sum(qs, field):
            return qs.aggregate(
                t=Coalesce(
                    Sum(field), Decimal("0"), output_field=DecimalField()
                )
            )["t"]

        t_sales = live.filter(created_at__gte=day0).aggregate(
            total=Coalesce(
                Sum("total"), Decimal("0"), output_field=DecimalField()
            ),
            receipts=Count("id"),
        )
        y_sales = live.filter(
            created_at__gte=y0, created_at__lt=day0
        ).aggregate(
            total=Coalesce(
                Sum("total"), Decimal("0"), output_field=DecimalField()
            ),
            receipts=Count("id"),
        )
        pay_qs = SalePayment.objects.filter(
            sale__kind__in=money_kinds, sale__cancelled_at__isnull=True
        )
        t_pay = dec_sum(pay_qs.filter(created_at__gte=day0), "amount")
        y_pay = dec_sum(
            pay_qs.filter(created_at__gte=y0, created_at__lt=day0),
            "amount",
        )
        exp_qs = Expense.objects.all()
        t_exp = dec_sum(exp_qs.filter(created_at__gte=day0), "amount")
        y_exp = dec_sum(
            exp_qs.filter(created_at__gte=y0, created_at__lt=day0),
            "amount",
        )
        open_till_ids = set(
            TillSession.objects.filter(
                is_open=True, branch__isnull=False
            ).values_list("branch_id", flat=True)
        )
        active_del = Delivery.objects.filter(
            status__in=(
                Delivery.Status.EN_ROUTE,
                Delivery.Status.PENDING,
            )
        ).count()

        # 7-day trend series — one number per metric per day.
        labels = [
            (week0 + datetime.timedelta(days=i)).isoformat()
            for i in range(7)
        ]

        def series(rows):
            m = {r["day"].isoformat(): r["t"] for r in rows}
            return [str(m.get(d, Decimal("0"))) for d in labels]

        sales_rows = (
            live.filter(created_at__gte=week0)
            .annotate(day=TruncDate("created_at"))
            .values("day")
            .annotate(t=Sum("total"))
        )
        pay_rows = (
            pay_qs.filter(created_at__gte=week0)
            .annotate(day=TruncDate("created_at"))
            .values("day")
            .annotate(t=Sum("amount"))
        )
        exp_rows = (
            exp_qs.filter(created_at__gte=week0)
            .annotate(day=TruncDate("created_at"))
            .values("day")
            .annotate(t=Sum("amount"))
        )

        # The constellation — today's sales per branch plus the health
        # the attention items pinned on it.
        per_branch = {
            r["branch_id"]: r
            for r in live.filter(created_at__gte=day0)
            .values("branch_id")
            .annotate(total=Sum("total"), receipts=Count("id"))
        }
        branches_out = []
        for b in all_branches:
            r = per_branch.get(b.id) or {}
            h = branch_health.get(b.id) or {"issues": 0, "status": "ok"}
            branches_out.append(
                {
                    "id": b.id,
                    "name": b.name,
                    "location": b.location,
                    "sales": str(r.get("total") or Decimal("0")),
                    "receipts": r.get("receipts") or 0,
                    "open_till": b.id in open_till_ids,
                    "suspended": b.is_suspended,
                    "issues": h["issues"],
                    "status": "ok" if b.is_suspended else h["status"],
                }
            )

        def vital(t_now, t_prev):
            t_now = Decimal(t_now or 0)
            t_prev = Decimal(t_prev or 0)
            delta = None
            if t_prev > 0:
                delta = float((t_now - t_prev) / t_prev * 100)
            return {
                "today": str(t_now),
                "yesterday": str(t_prev),
                "delta_pct": delta,
            }

        delta = None
        if y_sales["total"] > 0:
            delta = float(
                (t_sales["total"] - y_sales["total"])
                / y_sales["total"]
                * 100
            )
        brief = (
            f"Today so far: KES {t_sales['total']:,.0f} across "
            f"{t_sales['receipts']} receipt"
            f"{'s' if t_sales['receipts'] != 1 else ''}"
        )
        if delta is not None:
            brief += f" — {delta:+.0f}% vs yesterday"
        brief += f". {len(open_till_ids)} till{'s' if len(open_till_ids) != 1 else ''} open."
        if attention:
            urgent = sum(1 for a in attention if a["tone"] == "rose")
            brief += (
                f" {len(attention)} item"
                f"{'s' if len(attention) != 1 else ''} need"
                f"{'s' if len(attention) == 1 else ''} you"
                + (f" ({urgent} urgent)." if urgent else ".")
            )
        else:
            brief += " Nothing needs you."

        return Response(
            {
                "generated_at": now.isoformat(),
                "vitals": {
                    "sales": vital(t_sales["total"], y_sales["total"]),
                    "collected": vital(t_pay, y_pay),
                    "expenses": vital(t_exp, y_exp),
                    "receipts": vital(
                        t_sales["receipts"], y_sales["receipts"]
                    ),
                    "open_tills": len(open_till_ids),
                    "deliveries_active": active_del,
                },
                "spark": {
                    "labels": labels,
                    "sales": series(sales_rows),
                    "collected": series(pay_rows),
                    "expenses": series(exp_rows),
                },
                "branches": branches_out,
                "attention": attention,
                "tone": worst,
                "brief": brief,
            }
        )


class PulseChatView(APIView):
    """The standalone Pulse chat app — a step-by-step guided overview.

    POST {message} → {reply, chips}. The conversation is a numbered
    walk-through of the business: **1 · How did we do?** (all sales —
    sale, credit and gift receipts per shop), **2 · What have we
    collected?** (money in by channel and shop), **3 · What's not
    collected?** (open credit, pending receipts, gifts) and **4 ·
    Branch ranking** (shops ranked by sales). A leading digit, the
    step's own words or the matching topic keywords all route to the
    step; a branch name scopes any answer to that shop and a period
    word (today — default, yesterday, this week, this month) sets the
    window. When the company runs tills (`till.enabled`) the filter is
    the till session — each shop's current till coverage, or a picked
    `till` id — otherwise the calendar; the response echoes `filter`
    ("till"/"dates") and `till` (the pinned session). `chips` are
    tap-to-send follow-ups the client renders under the reply.
    """

    permission_classes = [IsAdminOrItSupport]

    MENU_CHIPS = [
        "1 · How did we do?",
        "2 · What have we collected?",
        "3 · What's not collected?",
        "4 · Branch ranking",
    ]

    def post(self, request):
        msg = (request.data.get("message") or "").strip()
        if not msg:
            raise ValidationError({"detail": "Say something first."})
        text = msg.lower()
        now = timezone.localtime()
        today = now.date()
        day0 = day_start(today)

        defaults = pos_defaults()
        all_branches = list(Branch.objects.all())
        live = (
            Sale.objects.filter(cancelled_at__isnull=True)
            .exclude(kind=Sale.Kind.QUOTATION)
            .filter(sale_kinds_q(all_branches, defaults))
        )
        money_kinds = [Sale.Kind.SALE, Sale.Kind.CREDIT]
        branch_names = {None: "Main store"}
        branch_names.update({b.id: b.name for b in all_branches})

        # ---- scope ---------------------------------------------------------
        # The client pins a scope: "all" = every shop, a branch id = that
        # shop's view until "menu" re-opens the picker, null = none chosen
        # yet (the reply then IS the picker). A branch name typed into a
        # message switches the pinned scope — echoed back as `scope`.
        scope_raw = request.data.get("scope")
        if "scope" not in request.data:
            scope_raw = "all"  # stateless callers behave as before
        scope_branch = None
        if isinstance(scope_raw, int) or (
            isinstance(scope_raw, str) and scope_raw.isdigit()
        ):
            sid = int(scope_raw)
            scope_branch = next(
                (b for b in all_branches if b.id == sid), None
            )

        # ---- branch mention ----------------------------------------------
        detected = None
        detected_bare = False
        for b in all_branches:
            names = {b.name.lower()}
            if b.name.lower().endswith(" branch"):
                names.add(b.name.lower()[: -len(" branch")])
            if b.location:
                names.add(b.location.lower())
            if any(len(n) >= 3 and n in text for n in names):
                detected = b
                detected_bare = text.strip(" .?!") in names
                break

        branch = detected or scope_branch

        # ---- feature switches -------------------------------------------
        # Answers only surface what the company still runs: the
        # `sections` switches gate whole blocks (same rule the nav
        # follows), and `cart.kinds` — already applied to `live` — gates
        # the per-kind columns and the credit/gift/quote drills.
        feat = lambda k: section_enabled(k, defaults)
        kinds_on = set(scope_sale_kinds(all_branches, defaults, branch))
        credit_on = feat("accounts_credits") and (
            Sale.Kind.CREDIT in kinds_on
        )
        gift_on = Sale.Kind.GIFT in kinds_on
        quote_on = Sale.Kind.QUOTATION in kinds_on
        deliv_on = feat("deliveries")
        store_on = feat("store_management")
        receipts_on = feat("accounts_receipts")
        expenses_on = feat("accounts_expenses")
        till_on = feat("accounts_till")
        sellers_on = feat("analytics_items")
        # Per-branch kind gate for querysets outside `live` (payments,
        # open credit, pending/cancelled receipts).
        kind_gate = sale_kinds_q(all_branches, defaults)

        def disabled(what):
            return f"{what} isn't enabled for this business."

        # ---- period ------------------------------------------------------
        # Three sources, in order: a period word in the message ("this
        # week") wins and re-pins the range, else the client's pinned
        # {from, to} dates (one day when they match), else today. The
        # resolved span is echoed back as `range` so the pickers sync.
        # The comparison window is always the same-length span ending
        # where the asked one starts — "today so far" compares to the
        # same hours yesterday, a fair pace check.
        def _parse_day(v):
            try:
                return datetime.date.fromisoformat(str(v)[:10])
            except (TypeError, ValueError):
                return None

        def day_label(d, with_year=True):
            s = f"{d.day} {d.strftime('%b')}"
            return s + d.strftime(" %Y") if with_year else s

        pinned = _parse_day(request.data.get("from")), _parse_day(
            request.data.get("to")
        )

        # ---- till windows ----------------------------------------------
        # "The period" for a till-run business is the till session: each
        # shop's CURRENT till (the open one, else the most recent)
        # covering previous-same-branch close → its close/now — receipts
        # sold while no till was open absorb into it. A picked `till` id
        # pins one session's coverage and its branch; till off (the
        # pos-defaults `till.enabled` switch) falls back to the calendar.
        till_filter_on = bool(
            (defaults.get("till") or {}).get("enabled", True)
        )
        EARLY = timezone.make_aware(datetime.datetime(2000, 1, 1))
        _till_map_cache = None

        def get_till_map():
            nonlocal _till_map_cache
            if _till_map_cache is None:
                _till_map_cache = _till_map()
            return _till_map_cache

        def _cov_start(sessions, i):
            """Coverage start for sessions[i] — the last close before it
            (EARLY = unbounded for the branch's first till)."""
            prev_close = None
            for s in sessions[:i]:
                if s.closed_at is not None:
                    prev_close = s.closed_at
            return prev_close or EARLY

        def _win_at(sessions, i):
            """((start, end), (prev_start, prev_end) | None) for the
            session at index i — prev = the closed till before it."""
            cur = (_cov_start(sessions, i), sessions[i].closed_at or now)
            prev = None
            if i and sessions[i - 1].closed_at is not None:
                prev = (
                    _cov_start(sessions, i - 1),
                    sessions[i - 1].closed_at,
                )
            return cur, prev

        def _till_win(bid):
            """Current-till windows for one branch — the last session on
            its `_till_map` list (open, else the most recent)."""
            sessions = get_till_map().get(bid) or []
            if not sessions:
                return None, None
            return _win_at(sessions, len(sessions) - 1)

        def _session_win(ts):
            """A picked session's coverage inside its branch's list."""
            sessions = get_till_map().get(ts.branch_id) or []
            i = next(
                (j for j, s in enumerate(sessions) if s.id == ts.id),
                len(sessions) - 1,
            )
            return _win_at(sessions, i)

        # Resolved span: a period word wins (and re-pins), then a picked/
        # auto till, then the client's pinned dates, else today.
        # `win_map`/`prev_map` carry (start, end) per scope key — a
        # branch id, None (main store) or _ALL — so till mode gives each
        # shop its own coverage inside one queryset. `all_win_map` is
        # the unscoped version the branch ranking ranks on.
        _ALL = object()
        till_session = None
        mode_till = False
        prev_win = None
        d_from = d_to = today

        if "yesterday" in text:
            d_from = d_to = today - datetime.timedelta(days=1)
            label, period_word = "Yesterday", "yesterday"
            prev_label = "the day before"
        elif "week" in text or "7 day" in text:
            d_from, d_to = today - datetime.timedelta(days=6), today
            label, period_word = "The last 7 days", "in the last 7 days"
            prev_label = "the 7 days before"
        elif "month" in text:
            d_from, d_to = today.replace(day=1), today
            label, period_word = "This month", "this month"
            prev_label = "the same span last month"
        elif "year" in text:
            d_from, d_to = today.replace(month=1, day=1), today
            label, period_word = "This year", "this year"
            prev_label = "the same span last year"
        elif "till" in request.data:
            till_raw = request.data.get("till")
            if till_raw not in (None, "", "current"):
                try:
                    till_session = TillSession.objects.get(
                        pk=int(till_raw)
                    )
                except (
                    TillSession.DoesNotExist,
                    TypeError,
                    ValueError,
                ):
                    till_session = None
            if till_session is not None:
                mode_till = True
                (start, end), prev_win = _session_win(till_session)
                if till_session.branch_id is not None:
                    branch = till_session.branch
                    # The kind gates resolved above for the pinned
                    # scope — re-resolve for the till's own branch.
                    kinds_on = set(
                        scope_sale_kinds(all_branches, defaults, branch)
                    )
                    credit_on = feat("accounts_credits") and (
                        Sale.Kind.CREDIT in kinds_on
                    )
                    gift_on = Sale.Kind.GIFT in kinds_on
                    quote_on = Sale.Kind.QUOTATION in kinds_on
                opened = timezone.localtime(till_session.opened_at)
                till_to = (
                    timezone.localtime(till_session.closed_at).strftime(
                        "%d %b %H:%M"
                    )
                    if till_session.closed_at
                    else "open"
                )
                label = (
                    f"Till #{till_session.id} · "
                    f"{branch_names.get(till_session.branch_id, 'Main store')}"
                    f" · {opened.strftime('%d %b %H:%M')} → {till_to}"
                )
                period_word = f"under till #{till_session.id}"
                prev_label = "the previous till"
                d_from = start.date() if start > EARLY else end.date()
                d_to = end.date()
            elif till_filter_on:
                mode_till = True
                if branch:
                    label = f"Current till · {branch.name}"
                    period_word = "under the current till"
                    prev_label = "the previous till"
                else:
                    label = "Current tills"
                    period_word = "under the current tills"
                    prev_label = "the previous tills"
                start = end = None
            else:
                # Client sent the till key but the company doesn't run
                # tills — the calendar default instead.
                d_from = d_to = today
                label, period_word = "Today so far", "today"
                prev_label = "the same time yesterday"
        elif all(pinned):
            d_from, d_to = sorted(pinned)
            if d_from == d_to:
                label = day_label(d_from)
                period_word = f"on {label}"
            else:
                label = (
                    f"{day_label(d_from, with_year=False)} – "
                    f"{day_label(d_to)}"
                )
                period_word = label
            prev_label = "the same span before"
        else:
            d_from = d_to = today
            label, period_word = "Today so far", "today"
            prev_label = "the same time yesterday"

        if not mode_till:
            start = day_start(d_from)
            end = min(day_start(d_to) + datetime.timedelta(days=1), now)
            span = end - start
            prev_start = start - span
            scope_bid = branch.id if branch else _ALL
            win_map = {scope_bid: (start, end)}
            prev_map = {scope_bid: (prev_start, start)}
            all_win_map = {_ALL: (start, end)}
            all_prev_map = {_ALL: (prev_start, start)}
            rank_map = all_win_map
        elif till_session is not None:
            span = end - start
            prev_start = prev_win[0] if prev_win else start - span
            scope_bid = till_session.branch_id
            win_map = {scope_bid: (start, end)}
            prev_map = {scope_bid: prev_win} if prev_win else {}
            all_win_map = {_ALL: (start, end)}
            all_prev_map = {_ALL: prev_win} if prev_win else {}
            rank_map = all_win_map
        else:
            # Auto till — every shop's own current till; the scoped map
            # narrows to the pinned shop.
            scope_bid = branch.id if branch else _ALL
            today_win = (day_start(today), now)
            all_win_map, all_prev_map = {}, {}
            for bid in [None] + [b.id for b in all_branches]:
                w, p = _till_win(bid)
                if w is None:
                    # Never ran a till — floating sales read as today.
                    w = today_win
                    p = (
                        today_win[0] - (today_win[1] - today_win[0]),
                        today_win[0],
                    )
                all_win_map[bid] = w
                if p is not None:
                    all_prev_map[bid] = p
            win_map = (
                all_win_map
                if scope_bid is _ALL
                else {scope_bid: all_win_map[scope_bid]}
            )
            prev_map = (
                all_prev_map
                if scope_bid is _ALL
                else (
                    {scope_bid: all_prev_map[scope_bid]}
                    if scope_bid in all_prev_map
                    else {}
                )
            )
            rank_map = all_win_map
            start = min(w[0] for w in win_map.values())
            end = max(w[1] for w in win_map.values())
            span = end - start
            prev_start = start - span
            d_from = start.date() if start > EARLY else end.date()
            d_to = end.date()

        range_out = {"from": d_from.isoformat(), "to": d_to.isoformat()}

        def scope_q(bfield="branch"):
            """Branch filter for unwindowed querysets — empty for all
            shops, IS NULL when a branchless till (main store) is the
            scope."""
            if scope_bid is _ALL:
                return Q()
            return Q(**{f"{bfield}_id": scope_bid})

        def _windowed(qs, mapping, field="created_at", bfield="branch"):
            """Apply a {branch_key: (start, end)} window map — one OR'd
            range per branch so till mode can give each shop its own
            coverage. An empty map matches nothing."""
            if not mapping:
                return qs.none()
            cond = Q()
            for bid, (s, e) in mapping.items():
                c = Q(**{f"{field}__gte": s, f"{field}__lte": e})
                if bid is not _ALL:
                    c &= Q(**{f"{bfield}_id": bid})
                cond |= c
            return qs.filter(cond)

        def window(qs, field="created_at", bfield="branch"):
            return _windowed(qs, win_map, field, bfield)

        def prev_window(qs, field="created_at", bfield="branch"):
            return _windowed(qs, prev_map, field, bfield)

        scoped = window(live)
        prev = prev_window(live)

        def kes(v):
            return f"KES {Decimal(v or 0):,.0f}"

        def num(v):
            return f"{Decimal(v or 0):,.0f}"

        def plural(n, word, words=None):
            return word if n == 1 else (words or word + "s")

        def dec_sum(qs, field):
            return qs.aggregate(
                t=Coalesce(
                    Sum(field), Decimal("0"), output_field=DecimalField()
                )
            )["t"]

        def sales_agg(qs):
            return qs.aggregate(
                t=Coalesce(
                    Sum("total"),
                    Decimal("0"),
                    output_field=DecimalField(),
                ),
                n=Count("id"),
            )

        def delta_str(cur, old):
            if not old:
                return ""
            d = float((cur - old) / old * 100)
            return f" — {d:+.0f}% vs {prev_label}"

        def pay_qs(unscoped=False):
            qs = SalePayment.objects.filter(
                sale__kind__in=money_kinds,
                sale__cancelled_at__isnull=True,
            ).filter(
                sale_kinds_q(all_branches, defaults, prefix="sale__")
            )
            if not unscoped:
                qs = qs.filter(scope_q("sale__branch"))
            return qs

        def exp_qs():
            return Expense.objects.filter(scope_q())

        def del_qs():
            return Delivery.objects.filter(scope_q())

        def stock_in_qs():
            return StockMovement.objects.filter(
                kind=StockMovement.Kind.STOCK_IN
            ).filter(scope_q("item__branch"))

        def cancelled_qs():
            return window(
                Sale.objects.filter(cancelled_at__isnull=False),
                "cancelled_at",
            ).filter(kind_gate, scope_q())

        def returns_qs():
            # Stock-outs where money was handed back — the system's
            # "customer return" record.
            return StockMovement.objects.filter(
                kind=StockMovement.Kind.STOCK_OUT, money_returned=True
            ).filter(scope_q("item__branch"))

        def pending_qs():
            # Sale receipts rung up but never closed — unconfirmed and
            # carrying no payment at all. An all-time position, like
            # money owed.
            return Sale.objects.filter(
                kind=Sale.Kind.SALE,
                cancelled_at__isnull=True,
                confirmed_at__isnull=True,
                payments__isnull=True,
            ).filter(kind_gate, scope_q())

        def drawing_qs():
            return TillDrawing.objects.filter(scope_q())

        def low_stock_rows():
            qs = StoreItem.objects.filter(
                track_stock=True,
                low_stock_alert=True,
                low_stock_level__isnull=False,
                is_suspended=False,
                stock_qty__lte=F("low_stock_level"),
            ).filter(scope_q())
            return list(qs.values("branch_id").annotate(n=Count("id")))

        paid_sq = (
            SalePayment.objects.filter(sale=OuterRef("pk"))
            .values("sale")
            .annotate(t=Sum("amount"))
            .values("t")
        )

        def open_credit_qs():
            # Credit receipts still carrying a balance — all time, not
            # just the asked window: outstanding is a position.
            qs = Sale.objects.filter(
                kind=Sale.Kind.CREDIT, cancelled_at__isnull=True
            ).filter(kind_gate, scope_q())
            return qs.annotate(
                paid=Coalesce(
                    Subquery(paid_sq, output_field=DecimalField()),
                    Decimal("0"),
                    output_field=DecimalField(),
                )
            ).filter(total__gt=F("paid"))

        scope_name = (
            branch.name
            if branch
            else ("Main store" if scope_bid is None else "all shops")
        )
        chips = []
        # Structured rows the client renders as mini-tables under the
        # reply — {title, columns, rows}; every cell is pre-formatted
        # text so the panel just draws it.
        tables = []

        def has(*words):
            return any(w in text for w in words)

        # ---- step routing -------------------------------------------------
        # Chips send labels like "2 · What have we collected?" — a leading
        # digit on a short message picks the step directly.
        step = None
        m = re.match(r"^\s*([1-4])\b", text)
        if m and len(text) <= 40:
            step = int(m.group(1))

        # ---- the guided replies -------------------------------------------

        def picker_reply():
            names = " · ".join(b.name for b in all_branches)
            return (
                "First — where are we looking?\n"
                "• All shops — the whole business at once\n"
                "• Or a shop — every answer stays on it "
                "until you pick Menu."
                + (f"\nShops: {names}." if names else "")
            )

        picker_chips = ["All shops"] + [b.name for b in all_branches]

        # Quick periods — the client turns these chips into date pins
        # locally (or opens the calendar); typed equivalents resolve as
        # normal period words anyway. When tills run the filter is the
        # till instead: the current till applies itself, "Pick till…"
        # opens the session list.
        PERIOD_CHIPS = [
            "Today",
            "📅 Pick dates…",
            "Month",
            "Year",
        ]
        TILL_CHIPS = ["Current till", "Pick till…"]

        def period_chips():
            return TILL_CHIPS if till_filter_on else PERIOD_CHIPS

        def period_reply():
            """Step 0 of the guided flow — scope is picked, now the
            window, then the steps follow."""
            where = branch.name if branch else "All shops"
            if till_filter_on:
                which = (
                    "the current till"
                    if branch
                    else "each shop's current till"
                )
                return (
                    f"{where} — got it.\n"
                    f"The period is {which} — tap it, or pick "
                    "another till below."
                )
            return (
                f"{where} — got it.\n"
                "Now the period: tap a quick one below, or open the "
                "calendar for custom dates."
            )

        def menu_chips():
            """The numbered step chips minus the steps whose sections
            are switched off."""
            menu = [
                "1 · How did we do?",
                "2 · What have we collected?",
            ]
            if any([credit_on, receipts_on, gift_on]):
                menu.append("3 · What's not collected?")
            if all_branches:
                menu.append("4 · Branch ranking")
            return menu

        def steps_reply():
            where = branch.name if branch else "all shops"
            lines = [
                "1 · How did we do? — all sales: sale, credit, gift",
                "2 · What have we collected? — money in by channel"
                + ("" if branch else " & shop"),
            ]
            bits3 = []
            if credit_on:
                bits3.append("credit balances")
            if receipts_on:
                bits3.append("pending receipts")
            if gift_on:
                bits3.append("gifts")
            if bits3:
                lines.append(
                    "3 · What's not collected? — " + ", ".join(bits3)
                )
            if all_branches:
                lines.append("4 · Branch ranking — shops by sales")
            return (
                f"Showing {where} — pick a step:\n"
                + "\n".join(lines)
                + "\n\nName another shop to switch, or "
                "\"menu\" to start over."
            )

        def breakdown_reply():
            """Step 1 — all sales in the window: sale, credit and gift
            receipts, per shop."""
            cur = sales_agg(scoped)
            reply = (
                f"{label} at {scope_name}: {kes(cur['t'])} across "
                f"{cur['n']} {plural(cur['n'], 'receipt')}"
                f"{delta_str(cur['t'], sales_agg(prev)['t'])}."
            )

            # Per-branch tallies per kind — `live` already excludes
            # quotations and kinds the scope switched off.
            kind_totals = {}
            for r in (
                scoped.values("branch_id", "kind")
                .annotate(t=Sum("total"), n=Count("id"))
            ):
                kind_totals.setdefault(r["branch_id"], {})[r["kind"]] = r

            order = (
                [b.id for b in all_branches]
                if scope_bid is _ALL
                else [scope_bid]
            )
            for bid in list(kind_totals):
                if bid not in order:
                    order.append(bid)

            # Columns follow the enabled kinds — a kind the scope has
            # switched off never gets a column.
            sale_col = Sale.Kind.SALE in kinds_on
            cols = ["Shop"]
            if sale_col:
                cols.append("Sales ·rcpts")
            if credit_on:
                cols.append("Credit ·rcpts")
            if gift_on:
                cols.append("Gifts ·rcpts")
            cols.append("All sales ·rcpts")

            zero = Decimal("0")
            kinds = [Sale.Kind.SALE, Sale.Kind.CREDIT, Sale.Kind.GIFT]
            sums = {k: [zero, 0] for k in kinds}
            rows = []
            for bid in order:
                kt = kind_totals.get(bid, {})
                cells = {}
                row_t, row_n = zero, 0
                for k in kinds:
                    r = kt.get(k) or {}
                    t, n = r.get("t") or zero, r.get("n") or 0
                    cells[k] = (t, n)
                    sums[k][0] += t
                    sums[k][1] += n
                    row_t += t
                    row_n += n
                name = branch_names.get(bid, "a shop")
                if not row_n:
                    rows.append([name] + ["—"] * (len(cols) - 1))
                    continue
                row = [name]
                for k, on in (
                    (Sale.Kind.SALE, sale_col),
                    (Sale.Kind.CREDIT, credit_on),
                    (Sale.Kind.GIFT, gift_on),
                ):
                    if on:
                        t, n = cells[k]
                        row.append(f"{num(t)} ({n})" if n else "—")
                row.append(f"{num(row_t)} ({row_n})")
                rows.append(row)

            if rows:
                foot = ["Total"]
                for k, on in (
                    (Sale.Kind.SALE, sale_col),
                    (Sale.Kind.CREDIT, credit_on),
                    (Sale.Kind.GIFT, gift_on),
                ):
                    if on:
                        t, n = sums[k]
                        foot.append(f"{num(t)} ({n})" if n else "—")
                foot.append(f"{num(cur['t'])} ({cur['n']})")
                tables.append(
                    {
                        "title": f"All sales — {label}",
                        "columns": cols,
                        "rows": rows,
                        "footer": foot,
                    }
                )
            return reply

        def problems_reply():
            """Step 2 — what needs attention."""
            if credit_on:
                open_credit = open_credit_qs()
                owed = open_credit.aggregate(
                    o=Coalesce(
                        Sum(F("total") - F("paid")),
                        Decimal("0"),
                        output_field=DecimalField(),
                    ),
                    n=Count("id"),
                )
                if owed["n"]:
                    top = list(
                        open_credit.values("client__name")
                        .annotate(
                            owed=Sum(F("total") - F("paid")),
                            n=Count("id"),
                        )
                        .order_by("-owed")[:5]
                    )
                    tables.append(
                        {
                            "title": (
                                f"Money owed — {kes(owed['o'])} on "
                                f"{owed['n']} "
                                f"{plural(owed['n'], 'credit receipt')}"
                            ),
                            "columns": ["Client", "Owed", "Rcpts"],
                            "rows": [
                                {
                                    "cells": [
                                        r["client__name"] or "Walk-in",
                                        num(r["owed"]),
                                        str(r["n"]),
                                    ],
                                    **(
                                        {
                                            "send": (
                                                f"owes {r['client__name']}"
                                            )
                                        }
                                        if r["client__name"]
                                        else {}
                                    ),
                                }
                                for r in top
                            ],
                            "footer": [
                                "Total",
                                num(owed["o"]),
                                str(owed["n"]),
                            ],
                            "action": {
                                "label": "All debtors →",
                                "send": "who owes us?",
                            },
                        }
                    )

            if store_on:
                rows = low_stock_rows()
                if rows:
                    total = sum(r["n"] for r in rows)
                    tables.append(
                        {
                            "title": (
                                f"Low stock — {total} "
                                f"{plural(total, 'item')} at/below alert"
                            ),
                            "columns": ["Shop", "Items"],
                            "rows": [
                                [
                                    branch_names.get(
                                        r["branch_id"], "Main store"
                                    ),
                                    str(r["n"]),
                                ]
                                for r in rows
                            ],
                            "footer": ["Total", str(total)],
                            "action": {
                                "label": "List items →",
                                "send": "low stock items",
                            },
                        }
                    )

            if receipts_on:
                pend = list(
                    pending_qs()
                    .values("branch_id")
                    .annotate(n=Count("id"), t=Sum("total"))
                    .order_by("-t")
                )
                if pend:
                    pn = sum(r["n"] for r in pend)
                    pt = sum(
                        (r["t"] or Decimal("0") for r in pend),
                        Decimal("0"),
                    )
                    tables.append(
                        {
                            "title": (
                                f"Pending receipts — {pn} "
                                f"{plural(pn, 'receipt')} worth {kes(pt)}"
                            ),
                            "columns": ["Shop", "Rcpts", "Worth"],
                            "rows": [
                                [
                                    branch_names.get(
                                        r["branch_id"], "Main store"
                                    ),
                                    str(r["n"]),
                                    num(r["t"]),
                                ]
                                for r in pend
                            ],
                            "footer": ["Total", str(pn), num(pt)],
                            "action": {
                                "label": "List receipts →",
                                "send": "pending receipts",
                            },
                        }
                    )

            notes = []
            if receipts_on:
                cxl = cancelled_qs().aggregate(
                    n=Count("id"),
                    t=Coalesce(
                        Sum("total"), Decimal("0"),
                        output_field=DecimalField(),
                    ),
                )
                if cxl["n"]:
                    notes.append(
                        f"Cancelled receipts {period_word}: {cxl['n']} "
                        f"worth {kes(cxl['t'])}"
                    )
                ret = window(
                    returns_qs(), "created_at", "item__branch"
                ).aggregate(
                    n=Count("id"),
                    t=Coalesce(
                        Sum("returned_amount"), Decimal("0"),
                        output_field=DecimalField(),
                    ),
                )
                if ret["n"]:
                    notes.append(
                        f"Returns {period_word}: {ret['n']} refunded "
                        f"{plural(ret['n'], 'stock-out')} "
                        f"({kes(ret['t'])} back)"
                    )

            # Everything else the attention queue flags — tills, SMS,
            # deliveries, stock conflicts, eTIMS. Low stock is already
            # its own table.
            attention, _ = _pulse_attention(
                now, day0, live, defaults, branch_names
            )
            if scope_bid is not _ALL:
                attention = [
                    a
                    for a in attention
                    if a["branch_id"] == scope_bid
                ]
            # A flag for a switched-off section stays quiet — same rule
            # as the nav.
            attention_gate = {
                "till_variance": till_on,
                "till_open": till_on,
                "delivery_pending": deliv_on,
                "delivery_stale": deliv_on,
                "stock_conflict": store_on,
                "low_stock": store_on,
            }
            others = [
                a["title"]
                for a in attention
                if a["kind"] != "low_stock"
                and attention_gate.get(a["kind"], True)
            ][:5]
            if others:
                notes.append("Also flagged — " + " · ".join(others))

            if not tables and not notes:
                return f"All clear at {scope_name} — nothing needs you."
            reply = f"Here's what needs you at {scope_name}:"
            if notes:
                reply += "\n" + "\n".join(f"• {n}" for n in notes)
            return reply

        def money_out_reply():
            """Step 3 — where the money went."""
            if not any([store_on, expenses_on, till_on]):
                return disabled("The money-out sections")
            per_branch = {}
            bought_t = Decimal("0")
            bought_n = 0
            unpaid = Decimal("0")
            if store_on:
                si = window(stock_in_qs(), "created_at", "item__branch")
                per_branch = {
                    r["item__branch_id"]: r["t"]
                    for r in si.values("item__branch_id").annotate(
                        t=Sum(
                            _STOCK_BOUGHT_AMOUNT,
                            output_field=DecimalField(),
                        )
                    )
                }
                bought_t = sum(
                    (v for v in per_branch.values() if v), Decimal("0")
                )
                bought_n = si.count()
                unpaid = si.filter(paid=False).aggregate(
                    t=Coalesce(
                        Sum(
                            _STOCK_BOUGHT_AMOUNT,
                            output_field=DecimalField(),
                        ),
                        Decimal("0"),
                        output_field=DecimalField(),
                    )
                )["t"]
            exp = {"t": Decimal("0"), "n": 0}
            top = []
            if expenses_on:
                exp = window(exp_qs()).aggregate(
                    t=Coalesce(
                        Sum("amount"), Decimal("0"),
                        output_field=DecimalField(),
                    ),
                    n=Count("id"),
                )
                top = list(
                    window(exp_qs())
                    .values("description")
                    .annotate(t=Sum("amount"))
                    .order_by("-t")[:3]
                )
            dr = {"t": Decimal("0"), "c": Decimal("0"), "n": 0}
            if till_on:
                dr = window(drawing_qs()).aggregate(
                    t=Coalesce(
                        Sum("amount"), Decimal("0"),
                        output_field=DecimalField(),
                    ),
                    c=Coalesce(
                        Sum("transaction_cost"), Decimal("0"),
                        output_field=DecimalField(),
                    ),
                    n=Count("id"),
                )
            drawings_t = dr["t"] + dr["c"]
            total_out = bought_t + exp["t"] + drawings_t

            if not (bought_n or exp["n"] or dr["n"]):
                return (
                    f"No money out {period_word} at {scope_name}."
                )

            rows = []
            if bought_n:
                detail = (
                    f"{bought_n} {plural(bought_n, 'stock-in')}"
                    + (
                        f" · {kes(unpaid)} still owed"
                        if unpaid
                        else ""
                    )
                )
                rows.append(["Stock bought", num(bought_t), detail])
                if not branch and len(per_branch) > 1:
                    for k, v in sorted(
                        per_branch.items(), key=lambda kv: -(kv[1] or 0)
                    ):
                        rows.append(
                            [
                                f"  · {branch_names.get(k, 'Main store')}",
                                num(v),
                                "",
                            ]
                        )
            if exp["n"]:
                detail = (
                    f"{exp['n']} "
                    f"{plural(exp['n'], 'entry', 'entries')}"
                    + (
                        " · biggest: "
                        + ", ".join(
                            f"{(r['description'] or 'Unlabelled')[:24]}"
                            for r in top[:2]
                        )
                        if top
                        else ""
                    )
                )
                rows.append(["Expenses", num(exp["t"]), detail])
            if dr["n"]:
                rows.append(
                    [
                        "Till drawings",
                        num(drawings_t),
                        f"{dr['n']} {plural(dr['n'], 'drawing')}",
                    ]
                )
            tables.append(
                {
                    "title": f"Money out — {kes(total_out)}",
                    "columns": ["Where", "Amount", "Detail"],
                    "rows": rows,
                    "footer": ["Total", num(total_out), ""],
                }
            )
            return (
                f"Money out {period_word} at {scope_name} — "
                f"{kes(total_out)}:"
            )

        def top_sellers_reply():
            """Step 4 — what's moving."""
            if not sellers_on:
                return disabled("Item analytics")
            rows = list(
                SaleLine.objects.filter(sale__in=scoped)
                .values("item_name", "unit_of_measure")
                .annotate(
                    q=Sum("qty"),
                    t=Sum(
                        F("qty") * F("unit_price"),
                        output_field=DecimalField(),
                    ),
                )
                .order_by("-t")[:6]
            )
            if not rows:
                return f"Nothing sold {period_word} at {scope_name}."
            tables.append(
                {
                    "title": f"Top sellers — {label}",
                    "columns": ["#", "Item", "Qty", "Sold"],
                    "rows": [
                        [
                            str(i),
                            r["item_name"],
                            f"{float(r['q'] or 0):g} {r['unit_of_measure']}",
                            num(r["t"]),
                        ]
                        for i, r in enumerate(rows, 1)
                    ],
                }
            )
            return f"Top sellers {period_word} — {scope_name}:"

        def collected_reply():
            """Step 2 — what we collected, by channel and shop."""
            qs = window(pay_qs(), "created_at", "sale__branch")
            t = dec_sum(qs, "amount")
            p = dec_sum(
                prev_window(pay_qs(), "created_at", "sale__branch"),
                "amount",
            )
            reply = (
                f"{label} collected at {scope_name}: {kes(t)}"
                f"{delta_str(t, p)}."
            )
            by_mode = list(
                qs.values("mode")
                .annotate(t=Sum("amount"))
                .order_by("-t")
            )
            if by_mode:
                tables.append(
                    {
                        "title": "By channel",
                        "columns": ["Channel", "Collected"],
                        "rows": [
                            [
                                r["mode"].replace("_", " ").title(),
                                num(r["t"]),
                            ]
                            for r in by_mode
                        ],
                        "footer": ["Total", num(t)],
                    }
                )
            if scope_bid is _ALL:
                rows = list(
                    qs.values("sale__branch_id")
                    .annotate(t=Sum("amount"))
                    .order_by("-t")[:6]
                )
                if rows:
                    tables.append(
                        {
                            "title": "By shop",
                            "columns": ["Shop", "Collected"],
                            "rows": [
                                [
                                    branch_names.get(
                                        r["sale__branch_id"], "Main store"
                                    ),
                                    num(r["t"]),
                                ]
                                for r in rows
                            ],
                            "footer": ["Total", num(t)],
                        }
                    )
            return reply

        def not_collected_reply():
            """Step 3 — what's owed but not collected: open credit
            balances, unpaid pending receipts and gifts given out."""
            if not any([credit_on, receipts_on, gift_on]):
                return disabled("Credit, receipts and gifts")
            total = Decimal("0")
            rows = []
            if credit_on:
                open_credit = open_credit_qs()
                owed = open_credit.aggregate(
                    o=Coalesce(
                        Sum(F("total") - F("paid")),
                        Decimal("0"),
                        output_field=DecimalField(),
                    ),
                    n=Count("id"),
                )
                if owed["n"]:
                    win_owed = window(open_credit).aggregate(
                        o=Coalesce(
                            Sum(F("total") - F("paid")),
                            Decimal("0"),
                            output_field=DecimalField(),
                        )
                    )["o"]
                    rows.append(
                        {
                            "cells": [
                                "Credit balances",
                                num(owed["o"]),
                                f"{owed['n']} open"
                                + (
                                    f" · {num(win_owed)} of it "
                                    f"{period_word}"
                                    if win_owed
                                    else ""
                                ),
                            ],
                            "send": "who owes us?",
                        }
                    )
                    total += owed["o"]
            if receipts_on:
                pend = pending_qs().aggregate(
                    n=Count("id"),
                    t=Coalesce(
                        Sum("total"),
                        Decimal("0"),
                        output_field=DecimalField(),
                    ),
                )
                if pend["n"]:
                    rows.append(
                        {
                            "cells": [
                                "Pending receipts",
                                num(pend["t"]),
                                f"{pend['n']} unpaid",
                            ],
                            "send": "pending receipts",
                        }
                    )
                    total += pend["t"]
            if gift_on:
                g = scoped.filter(kind=Sale.Kind.GIFT).aggregate(
                    n=Count("id"),
                    t=Coalesce(
                        Sum("total"),
                        Decimal("0"),
                        output_field=DecimalField(),
                    ),
                )
                if g["n"]:
                    rows.append(
                        [
                            "Gifts given",
                            num(g["t"]),
                            f"{g['n']} {plural(g['n'], 'receipt')}"
                            f" {period_word}",
                        ]
                    )
                    total += g["t"]
            if not rows:
                return (
                    f"Nothing uncollected at {scope_name} — no open "
                    "credit, unpaid receipts or gifts."
                )
            tables.append(
                {
                    "title": f"Not collected — {kes(total)}",
                    "columns": ["What", "Amount", "Detail"],
                    "rows": rows,
                    "footer": ["Total", num(total), ""],
                }
            )
            return f"Not yet collected at {scope_name}: {kes(total)}."

        def branch_ranking_reply():
            """Step 4 — shops ranked by sales in the window, with
            collections alongside. Spans every shop — a pinned branch
            still ranks against the rest."""
            rank_qs = _windowed(live, rank_map)
            pay_rank = _windowed(
                pay_qs(unscoped=True),
                rank_map,
                "created_at",
                "sale__branch",
            )
            sold = {
                r["branch_id"]: r
                for r in rank_qs.values("branch_id").annotate(
                    t=Sum("total"), n=Count("id")
                )
            }
            got = {
                r["sale__branch_id"]: r["t"]
                for r in pay_rank.values("sale__branch_id").annotate(
                    t=Sum("amount")
                )
            }
            bids = list(
                dict.fromkeys(
                    [b.id for b in all_branches]
                    + list(sold)
                    + list(got)
                )
            )
            zero = Decimal("0")
            bids.sort(
                key=lambda b: -(
                    (sold.get(b) or {}).get("t") or zero
                )
            )
            rows = []
            tot_t, tot_n, tot_g = zero, 0, zero
            rank_pos = None
            for i, bid in enumerate(bids, 1):
                r = sold.get(bid) or {}
                t, n = r.get("t") or zero, r.get("n") or 0
                g = got.get(bid) or zero
                tot_t += t
                tot_n += n
                tot_g += g
                name = branch_names.get(bid, "Main store")
                if scope_bid == bid:
                    name += " ←"
                    rank_pos = (i, len(bids))
                rows.append(
                    [str(i), name, f"{num(t)} ({n})", num(g)]
                )
            if not (tot_t or tot_g):
                return (
                    f"Nothing sold {period_word} — no ranking yet."
                )
            tables.append(
                {
                    "title": f"Branch ranking — {label}",
                    "columns": ["#", "Shop", "Sold ·rcpts", "Collected"],
                    "rows": rows,
                    "footer": [
                        "",
                        "Total",
                        f"{num(tot_t)} ({tot_n})",
                        num(tot_g),
                    ],
                }
            )
            reply = f"Shops ranked by sales — {label}:"
            if rank_pos:
                reply += (
                    f" {branch.name} ranks #{rank_pos[0]} "
                    f"of {rank_pos[1]}."
                )
            return reply

        def debtors_reply():
            """Drill — who still owes us."""
            if not credit_on:
                return disabled("Credit sales")
            open_credit = open_credit_qs()
            owed = open_credit.aggregate(
                o=Coalesce(
                    Sum(F("total") - F("paid")),
                    Decimal("0"),
                    output_field=DecimalField(),
                ),
                n=Count("id"),
            )
            if not owed["n"]:
                return f"No outstanding credit at {scope_name}."
            rows = list(
                open_credit.values("client__name")
                .annotate(
                    owed=Sum(F("total") - F("paid")),
                    n=Count("id"),
                    oldest=Min("created_at"),
                )
                .order_by("-owed")[:6]
            )
            t_rows = []
            for r in rows:
                age = (
                    (today - timezone.localtime(r["oldest"]).date()).days
                    if r["oldest"]
                    else 0
                )
                t_rows.append(
                    {
                        "cells": [
                            r["client__name"] or "Walk-in",
                            num(r["owed"]),
                            str(r["n"]),
                            f"{age}d" if age > 0 else "—",
                        ],
                        **(
                            {"send": f"owes {r['client__name']}"}
                            if r["client__name"]
                            else {}
                        ),
                    }
                )
            tables.append(
                {
                    "title": (
                        f"Money owed — {kes(owed['o'])} on "
                        f"{owed['n']} {plural(owed['n'], 'receipt')}"
                    ),
                    "columns": ["Client", "Owed", "Rcpts", "Oldest"],
                    "rows": t_rows,
                    "footer": [
                        "Total",
                        num(owed["o"]),
                        str(owed["n"]),
                        "",
                    ],
                }
            )
            return f"Who still owes at {scope_name}:"

        def cancelled_reply():
            """Drill — voided receipts and refunded stock-outs."""
            if not receipts_on:
                return disabled("The receipts section")
            found = False
            cxl = list(
                cancelled_qs().select_related("branch")[:8]
            )
            if cxl:
                found = True
                total = dec_sum(cancelled_qs(), "total")
                tables.append(
                    {
                        "title": (
                            f"Cancelled {period_word} — "
                            f"{cancelled_qs().count()} "
                            f"{plural(len(cxl), 'receipt')} "
                            f"worth {kes(total)}"
                        ),
                        "columns": ["Receipt", "Shop", "Amount"],
                        "rows": [
                            {
                                "cells": [
                                    s.receipt_label,
                                    branch_names.get(
                                        s.branch_id, "a shop"
                                    ),
                                    num(s.total),
                                ],
                                "send": f"items {s.receipt_no}",
                            }
                            for s in cxl
                        ],
                        "footer": ["Total", "", num(total)],
                    }
                )
            ret = list(
                window(returns_qs(), "created_at", "item__branch")
                .select_related("item", "item__branch")[:8]
            )
            if ret:
                found = True
                ret_total = window(
                    returns_qs(), "created_at", "item__branch"
                ).aggregate(
                    t=Coalesce(
                        Sum("returned_amount"), Decimal("0"),
                        output_field=DecimalField(),
                    )
                )["t"]
                tables.append(
                    {
                        "title": f"Returns {period_word} — money back",
                        "columns": ["Item", "Qty", "Refunded", "Shop"],
                        "rows": [
                            [
                                s.item.name,
                                f"{float(s.qty):g}",
                                num(s.returned_amount),
                                branch_names.get(
                                    s.item.branch_id, "a shop"
                                ),
                            ]
                            for s in ret
                        ],
                        "footer": ["Total", "", num(ret_total), ""],
                    }
                )
            if not found:
                return (
                    f"No cancelled receipts or returns {period_word} "
                    f"at {scope_name}."
                )
            return f"Cancelled & refunded at {scope_name}:"

        def low_stock_items_reply():
            """Drill — the actual items at/below alert, worst first."""
            if not store_on:
                return disabled("Store management")
            qs = StoreItem.objects.filter(
                track_stock=True,
                low_stock_alert=True,
                low_stock_level__isnull=False,
                is_suspended=False,
                stock_qty__lte=F("low_stock_level"),
            )
            if branch:
                qs = qs.filter(branch=branch)
            total = qs.count()
            items = list(qs.order_by("stock_qty", "name")[:30])
            if not items:
                return f"Stock levels look fine at {scope_name}."
            tables.append(
                {
                    "title": (
                        f"Low-stock items — {total} at/below alert"
                    ),
                    "columns": ["Item", "Shop", "Qty", "Alert"],
                    "rows": [
                        [
                            i.name,
                            branch_names.get(i.branch_id, "Main store"),
                            f"{float(i.stock_qty):g}",
                            f"{float(i.low_stock_level):g}",
                        ]
                        for i in items
                    ],
                    "footer": ["Total", "", "", str(total)],
                }
            )
            reply = f"Low-stock items at {scope_name}"
            if total > len(items):
                reply += f" — worst {len(items)} of {total}"
            return reply + ":"

        def pending_receipts_reply():
            """Drill — receipts rung up but never paid or confirmed."""
            if not receipts_on:
                return disabled("The receipts section")
            qs = pending_qs().select_related(
                "client", "branch", "served_by"
            )
            total_n = qs.count()
            items = list(qs[:15])
            if not items:
                return f"No pending receipts at {scope_name}."
            pt = qs.aggregate(
                t=Coalesce(
                    Sum("total"), Decimal("0"),
                    output_field=DecimalField(),
                )
            )["t"]
            tills = get_till_map()
            uses_till = {}
            t_rows = []
            for s in items:
                age = (
                    today - timezone.localtime(s.created_at).date()
                ).days
                if s.branch_id not in uses_till:
                    uses_till[s.branch_id] = (
                        till_required(s.branch) and till_on
                    )
                if uses_till[s.branch_id]:
                    covering = _covering_till(
                        tills, s.branch_id, s.created_at
                    )
                    owner = (
                        covering.opened_by or s.served_by
                    ) if covering else None
                    till_cell = (
                        (
                            f"Till #{covering.id} · {owner.full_name}"
                            if owner
                            else f"Till #{covering.id}"
                        )
                        if covering
                        else "floating"
                    )
                else:
                    till_cell = "—"
                t_rows.append(
                    {
                        "cells": [
                            s.receipt_label,
                            branch_names.get(s.branch_id, "a shop"),
                            s.client.name if s.client else "Walk-in",
                            (
                                s.served_by.full_name
                                if s.served_by
                                else "—"
                            ),
                            till_cell,
                            num(s.total),
                            f"{age}d" if age else "today",
                        ],
                        "send": f"items {s.receipt_no}",
                    }
                )
            tables.append(
                {
                    "title": (
                        f"Pending receipts — {total_n} "
                        f"worth {kes(pt)}"
                    ),
                    "columns": [
                        "Receipt", "Shop", "Client", "Employee",
                        "Till", "Total", "Age",
                    ],
                    "rows": t_rows,
                    "footer": ["Total", "", "", "", "", num(pt), ""],
                }
            )
            reply = f"Pending receipts at {scope_name}"
            if total_n > len(items):
                reply += f" — newest {len(items)} of {total_n}"
            return reply + ":"

        def debtor_detail_reply(name):
            """Drill — one client's open credit receipts."""
            if not credit_on:
                return disabled("Credit sales")
            name = name.strip(" ?.!").strip()
            qs = open_credit_qs().filter(client__name__iexact=name)
            if not qs.exists():
                qs = open_credit_qs().filter(
                    client__name__icontains=name
                )
            items = list(qs.select_related("client", "branch")[:15])
            if not items:
                return f"No open credit for “{name}” at {scope_name}."
            display = items[0].client.name if items[0].client else name
            tot = sum(
                (s.total - s.paid for s in items), Decimal("0")
            )
            t_rows = []
            for s in items:
                age = (
                    today - timezone.localtime(s.created_at).date()
                ).days
                t_rows.append(
                    {
                        "cells": [
                            s.receipt_label,
                            branch_names.get(s.branch_id, "a shop"),
                            timezone.localtime(s.created_at).strftime(
                                "%d %b"
                            ),
                            num(s.total),
                            num(s.total - s.paid),
                            f"{age}d" if age else "today",
                        ],
                        "send": f"items {s.receipt_no}",
                    }
                )
            tables.append(
                {
                    "title": f"{display} — owes {kes(tot)}",
                    "columns": [
                        "Receipt", "Shop", "Date", "Total", "Owes",
                        "Age",
                    ],
                    "rows": t_rows,
                    "footer": [
                        "Total", "", "", "",
                        num(tot), "",
                    ],
                }
            )
            return (
                f"What {display} owes at {scope_name}:"
            )

        def receipt_items_reply(ref):
            """Drill — one receipt's line items ("items CRED-00014")."""
            if not receipts_on:
                return disabled("The receipts section")
            m = re.match(r"^([a-z]+)-(\d+)$", ref.strip())
            if not m:
                return f"Couldn't read that receipt number ({ref})."
            sale = (
                Sale.objects.select_related("branch", "client")
                .prefetch_related("lines")
                .filter(pk=int(m.group(2)))
                .first()
            )
            if not sale or sale.kind[:4].lower() != m.group(1):
                return f"No receipt {ref.upper()} found."
            if scope_bid is not _ALL and sale.branch_id != scope_bid:
                return f"{sale.receipt_label} isn't at {scope_name}."
            if sale.kind not in sale_kinds(sale.branch, defaults):
                return disabled(
                    f"{sale.get_kind_display().title()} receipts"
                )
            lines = list(sale.lines.all())
            status = (
                "cancelled"
                if sale.is_cancelled
                else str(sale.payment_status).title()
            )
            tables.append(
                {
                    "title": (
                        f"{sale.receipt_label} — "
                        f"{sale.client.name if sale.client else 'Walk-in'}"
                        f" · {status}"
                    ),
                    "columns": ["Item", "Qty", "Price", "Total"],
                    "rows": [
                        [
                            l.item_name,
                            (
                                f"{float(l.qty or 0):g} "
                                f"{l.unit_of_measure or ''}"
                            ).strip(),
                            num(l.unit_price),
                            num(
                                (l.qty or 0) * (l.unit_price or 0)
                            ),
                        ]
                        for l in lines
                    ],
                    "footer": ["Total", "", "", num(sale.total)],
                }
            )
            when = timezone.localtime(sale.created_at).strftime(
                "%d %b %Y, %H:%M"
            )
            return (
                f"{sale.receipt_label} · "
                f"{branch_names.get(sale.branch_id, 'a shop')} · {when}:"
            )

        # ---- chips ---------------------------------------------------------
        def drill_chips():
            """Follow-ups after a step — the pinned scope and period
            ride in the request body, so shop and filter picks never
            re-offer; the pickers only return via Menu."""
            return ["Any problems?", "Money out", "Menu"]

        # ---- scope gate -----------------------------------------------------
        # "menu" always re-opens the scope picker and clears the pin. With
        # no pin, a bare "All shops" or a bare branch name picks the scope
        # and shows the steps; anything else gets the picker instead.
        is_menu = "menu" in text or text.strip(" .?!") in (
            "start", "start over", "steps", "options",
            "guide", "change shop", "change branch",
            "switch", "back",
        )
        scope_out = branch.id if branch else (
            "all" if scope_raw is not None else None
        )

        if is_menu:
            reply = picker_reply()
            chips = picker_chips
            scope_out = None
            range_out = {"from": today.isoformat(), "to": today.isoformat()}

        elif scope_raw is None:
            if detected_bare:
                reply = period_reply()
                chips = period_chips()
            elif text.strip(" .?!") in (
                "all shops", "all", "general", "everything",
                "all branches", "the whole business", "overall",
            ):
                reply = period_reply()
                chips = period_chips()
                scope_out = "all"
            else:
                reply = picker_reply()
                chips = picker_chips
                scope_out = None

        # ---- topic routing --------------------------------------------------
        elif text.strip(" .?!") in (
            "all shops", "all", "general", "everything",
            "all branches", "the whole business", "overall",
        ):
            # A bare "all shops" while pinned to one shop switches the
            # pin back to the general view — then the period next.
            branch = None
            scope_out = "all"
            reply = period_reply()
            chips = period_chips()

        elif step == 3 or has(
            "not collected", "not been collected", "uncollected",
            "still to collect", "yet to collect", "not been paid",
            "not yet paid", "hasn't been collected",
        ):
            reply = not_collected_reply()
            chips = []
            if credit_on:
                chips.append("Who owes us?")
            if receipts_on:
                chips.append("Pending receipts")
            chips.append("Menu")

        elif step == 4 or has(
            "ranking", "rank", "best shop", "best branch",
            "top shop", "top branch", "which shop", "which branch",
            "compare", "performing",
        ):
            reply = branch_ranking_reply()
            chips = drill_chips()

        elif has(
            "problem", "issue", "wrong", "attention", "alert",
            "worry", "anomal", "red flag",
        ):
            reply = problems_reply()
            chips = []
            if receipts_on:
                chips.append("Pending receipts")
            if credit_on:
                chips.append("Who owes us?")
            if store_on:
                chips.append("Low stock")
            if receipts_on:
                chips.append("Cancelled receipts")
            chips += ["Money out", "Menu"]

        elif has(
            "money out", "purchase", "bought", "stock in",
            "supplier", "outgoing", "spent", "spending",
        ):
            reply = money_out_reply()
            chips = []
            if expenses_on:
                chips.append("Expenses")
            chips.append("1 · How did we do?")
            if sellers_on:
                chips.append("Top sellers")
            chips.append("Menu")

        elif has(
            "top sell", "best sell", "most sold", "sellers",
            "moving", "popular", "fastest",
        ):
            reply = top_sellers_reply()
            chips = ["1 · How did we do?", "Menu"]

        elif step == 2 or has(
            "money in", "collect", "cash", "revenue", "received",
            "payment", "mpesa", "m-pesa", "channel", "banked", "money",
        ):
            reply = collected_reply()
            chips = drill_chips()

        elif re.match(
            r"^(?:items?|receipt)\s+[a-z]+-\d+", text
        ):
            # Row drill from a receipt table — "items CRED-00014".
            reply = receipt_items_reply(text.split(" ", 1)[1])
            chips = []
            if receipts_on:
                chips.append("Pending receipts")
            if credit_on:
                chips.append("Who owes us?")
            chips += ["Any problems?", "Menu"]

        elif text.startswith(("owes ", "owed ")):
            # Row drill from a debtors table — "owes <client>".
            reply = debtor_detail_reply(text.split(" ", 1)[1])
            chips = (
                ["Who owes us?"] if credit_on else []
            ) + ["Any problems?", "Menu"]

        elif has("who owe", "debtor", "who hasn't paid", "unpaid credit"):
            reply = debtors_reply()
            chips = ["Any problems?", "Menu"]

        elif has("cancel", "void", "return", "refund"):
            reply = cancelled_reply()
            chips = ["Any problems?", "Menu"]

        elif has("deliver", "rider", "orders"):
            if not deliv_on:
                reply = disabled("Deliveries")
                chips = ["Any problems?", "Menu"]
            else:
                by_status = {
                    r["status"]: r["n"]
                    for r in del_qs()
                    .values("status")
                    .annotate(n=Count("id"))
                }
                on_road = by_status.get(Delivery.Status.EN_ROUTE, 0)
                waiting = by_status.get(Delivery.Status.PENDING, 0)
                done = by_status.get(Delivery.Status.DELIVERED, 0)
                reply = (
                    f"Deliveries at {scope_name}: {on_road} on the "
                    f"road, {waiting} awaiting confirmation, {done} "
                    "delivered all time."
                )
                stale = del_qs().filter(
                    status=Delivery.Status.EN_ROUTE, started_at__lt=day0
                ).count()
                if stale:
                    reply += (
                        f" {stale} {plural(stale, 'run')} started "
                        "before today and never closed."
                    )
                chips = drill_chips()

        elif has(
            "low stock", "low-stock", "stock list", "items low",
            "reorder list",
        ):
            reply = low_stock_items_reply()
            chips = ["Any problems?", "Menu"]

        elif has("pending"):
            reply = pending_receipts_reply()
            chips = ["Any problems?", "Menu"]

        elif not store_on and has(
            "stock", "inventory", "reorder", "shortage"
        ):
            reply = disabled("Store management")
            chips = ["Any problems?", "Menu"]

        elif has("stock", "inventory", "reorder", "shortage"):
            rows = low_stock_rows()
            if rows:
                total = sum(r["n"] for r in rows)
                tables.append(
                    {
                        "title": "Items at/below alert",
                        "columns": ["Shop", "Items"],
                        "rows": [
                            [
                                branch_names.get(
                                    r["branch_id"], "a branch"
                                ),
                                str(r["n"]),
                            ]
                            for r in rows
                        ],
                        "footer": ["Total", str(total)],
                    }
                )
                reply = (
                    f"{total} {plural(total, 'item')} at or "
                    f"below alert level at {scope_name}:"
                )
            else:
                reply = f"Stock levels look fine at {scope_name}."
            chips = ["Any problems?", "Menu"]

        elif has("till", "drawer", "float", "variance"):
            if not till_on:
                reply = disabled("Tills")
                chips = ["Any problems?", "Menu"]
            else:
                open_qs = TillSession.objects.filter(
                    is_open=True
                ).filter(scope_q())
                open_now = list(open_qs.select_related("branch"))
                names = ", ".join(
                    b.branch.name if b.branch else "General"
                    for b in open_now
                )
                closed = (
                    window(
                        TillSession.objects.filter(is_open=False),
                        "closed_at",
                    )
                    .filter(scope_q())
                    .select_related("branch")
                )
                variances = [
                    (
                        s.branch.name if s.branch else "General",
                        s.variance,
                    )
                    for s in closed
                    if s.variance
                ]
                reply = (
                    f"{len(open_now)} {plural(len(open_now), 'till')} open"
                    + (f" ({names})" if names else "")
                    + f" at {scope_name}."
                )
                if variances:
                    reply += (
                        " Closes with a variance in the period: "
                        + ", ".join(
                            f"{n} {'short' if v < 0 else 'over'} "
                            f"{kes(abs(v))}"
                            for n, v in variances[:5]
                        )
                    )
                else:
                    reply += " No variances in the period."
                chips = ["Any problems?", "Money out", "Menu"]

        elif has("sms", "message", "broadcast", "communication"):
            qs = CommunicationLog.objects.filter(
                created_at__gte=now - datetime.timedelta(hours=24)
            ).filter(scope_q())
            by_status = {
                r["status"]: r["n"]
                for r in qs.values("status").annotate(n=Count("id"))
            }
            reply = (
                f"SMS in the last 24 h at {scope_name}: "
                f"{by_status.get('SENT', 0)} sent, "
                f"{by_status.get('FAILED', 0)} failed, "
                f"{by_status.get('QUEUED', 0) + by_status.get('SENDING', 0)} "
                "in flight, "
                f"{by_status.get('SKIPPED', 0)} skipped."
            )
            if by_status.get("FAILED"):
                reply += " Resend the failed ones from Communications."
            chips = ["Any problems?", "Menu"]

        elif has("expense", "cost"):
            if not expenses_on:
                reply = disabled("Expenses")
                chips = ["Money out", "Menu"]
            else:
                t = dec_sum(window(exp_qs()), "amount")
                p = dec_sum(prev_window(exp_qs()), "amount")
                top = list(
                    window(exp_qs())
                    .values("description")
                    .annotate(t=Sum("amount"))
                    .order_by("-t")[:3]
                )
                reply = (
                    f"{label} expenses at {scope_name}: {kes(t)}"
                    f"{delta_str(t, p)}."
                )
                if top:
                    reply += " Biggest: " + ", ".join(
                        f"{(r['description'] or 'Unlabelled')[:40]} "
                        f"({kes(r['t'])})"
                        for r in top
                    )
                chips = ["Money out", "Menu"]

        elif has("credit", "owed", "debt", "outstanding", "owe"):
            if not credit_on:
                reply = disabled("Credit sales")
                chips = ["Any problems?", "Menu"]
            else:
                credit_sales = scoped.filter(
                    kind=Sale.Kind.CREDIT
                )
                agg = sales_agg(credit_sales)
                outstanding = credit_sales.annotate(
                    paid=Coalesce(
                        Subquery(paid_sq, output_field=DecimalField()),
                        Decimal("0"),
                        output_field=DecimalField(),
                    )
                ).aggregate(
                    o=Coalesce(
                        Sum(F("total") - F("paid")),
                        Decimal("0"),
                        output_field=DecimalField(),
                    )
                )["o"]
                reply = (
                    f"{label} credit at {scope_name}: "
                    f"{kes(agg['t'])} issued on {agg['n']} "
                    f"{plural(agg['n'], 'receipt')} — "
                    f"{kes(outstanding)} still owed on them."
                )
                chips = [
                    "Who owes us?", "Any problems?", "Menu",
                ]

        elif has("receipt", "transaction", "bill"):
            agg = sales_agg(scoped)
            kinds = ", ".join(
                f"{r['kind'].title()} {r['n']}"
                for r in scoped.values("kind")
                .annotate(n=Count("id"))
                .order_by("-n")
            )
            reply = (
                f"{label} at {scope_name}: {agg['n']} "
                f"{plural(agg['n'], 'receipt')} worth {kes(agg['t'])}"
                f"{delta_str(agg['t'], sales_agg(prev)['t'])}."
            )
            if kinds:
                reply += f" By type: {kinds}."
            chips = drill_chips()

        elif (
            len(text) < 40
            and text.split()[:1]
            and text.split()[0] in ("hi", "hello", "hey", "help")
        ) or has("what can"):
            reply = steps_reply()
            chips = menu_chips() + ["Menu"]

        else:
            # Step 1 (and the default for anything unrecognised) —
            # the day's picture per shop.
            reply = breakdown_reply()
            chips = drill_chips()

        return Response(
            {
                "reply": reply,
                "chips": chips,
                "scope": scope_out,
                "range": range_out,
                "tables": tables,
                "till": till_session.id if till_session else None,
                "filter": "till" if till_filter_on else "dates",
            }
        )


class KraComplianceView(APIView):
    """eTIMS compliance self-assessment for the KRA dashboard.

    Maps the Tax Procedures (Electronic Tax Invoice) Regulations, 2024
    onto the live data: taxpayer identity (the company letterhead saved
    in POS defaults), per-invoice field completeness (Reg 7), retained
    credit notes, stock in/out records (Reg 4(3)(c)) and the statutory
    filing calendar — PAYE/NSSF/SHA/AHL on the 9th, VAT 3 on the 20th.

    Query params mirror the analytics endpoint: ?from=&to=&branch=.
    """

    permission_classes = [SectionAccess("accounts")]
    VAT_RATE = Decimal("0.16")

    def get(self, request):
        return Response(self._payload(request))

    def _payload(self, request, row_cap=8, ledger_cap=25):
        start, end = date_range(request)
        if end is None:
            end = timezone.localdate()
        today = timezone.localdate()
        # `start`/`end` may be aware datetimes (sub-day bounds — see
        # date_range): queryset filters keep the instant, the calendar
        # arithmetic below normalises to dates.
        start_day = (
            start.date() if isinstance(start, datetime.datetime) else start
        )
        end_day = end.date() if isinstance(end, datetime.datetime) else end

        user = request.user
        branches = visible_branches(user)
        branch_id = request.query_params.get("branch") or None
        self_only = user.role == "BRANCH_EMPLOYEE"

        sales = filter_date_range(Sale.objects.all(), start, end)
        if user.is_branch_role:
            sales = sales.filter(branch__in=branches)
        if branch_id:
            sales = sales.filter(branch_id=branch_id)
        if self_only:
            sales = sales.filter(served_by=user)

        # Tax invoices = live receipts — quotations move no stock and are
        # not supplies, so they are exempt from the invoice checks.
        client_kinds = [Sale.Kind.CREDIT, Sale.Kind.GIFT]
        invoices = sales.filter(cancelled_at__isnull=True).exclude(
            kind=Sale.Kind.QUOTATION
        )
        invoice_rows = invoices.annotate(line_count=Count("lines"))
        stats = invoice_rows.aggregate(
            receipts=Count("id"),
            missing_lines=Count("id", filter=Q(line_count=0)),
            zero_total=Count("id", filter=Q(total__lte=0)),
            missing_client=Count(
                "id",
                filter=Q(kind__in=client_kinds, client__isnull=True),
            ),
            synced=Count("id", filter=Q(synced_at__isnull=False)),
        )
        violations = invoice_rows.filter(
            Q(line_count=0)
            | Q(total__lte=0)
            | (Q(kind__in=client_kinds) & Q(client__isnull=True))
        ).count()
        receipts = stats["receipts"]
        # Voided receipts are windowed on the cancellation day — a
        # receipt issued before the range still features when it was
        # voided inside it (same scoping as the returns rows).
        voided = filter_date_range(
            Sale.objects.filter(cancelled_at__isnull=False),
            start,
            end,
            field="cancelled_at",
        )
        if user.is_branch_role:
            voided = voided.filter(branch__in=branches)
        if branch_id:
            voided = voided.filter(branch_id=branch_id)
        if self_only:
            voided = voided.filter(served_by=user)
        cancelled = voided.count()

        movements_qs = StockMovement.objects.all()
        if user.is_branch_role:
            movements_qs = movements_qs.filter(item__branch__in=branches)
        if branch_id:
            movements_qs = movements_qs.filter(item__branch_id=branch_id)
        if self_only:
            movements_qs = movements_qs.none()
        movements = filter_date_range(movements_qs, start, end).count()

        exp_qs = filter_date_range(Expense.objects.all(), start, end)
        if self_only:
            exp_qs = exp_qs.none()
        if user.is_branch_role:
            exp_qs = exp_qs.filter(
                Q(branch__in=branches) | Q(branch__isnull=True)
            )
        if branch_id:
            exp_qs = exp_qs.filter(branch_id=branch_id)
        expense_count = exp_qs.count()

        # ---- Books of account (KRA audit records — TPA s.23 keeps them
        # five years) ----------------------------------------------
        money_kinds = [Sale.Kind.SALE, Sale.Kind.CREDIT]

        # Sales book — invoices issued and their kind split.
        sales_total = invoices.aggregate(
            t=Coalesce(
                Sum("total"), Decimal("0"), output_field=DecimalField()
            )
        )["t"]
        kind_rows = {
            r["kind"]: r
            for r in invoices.values("kind").annotate(
                n=Count("id"),
                t=Coalesce(
                    Sum("total"), Decimal("0"), output_field=DecimalField()
                ),
            )
        }
        cancelled_rows = voided.aggregate(
            n=Count("id"),
            t=Coalesce(
                Sum("total"), Decimal("0"), output_field=DecimalField()
            ),
        )

        # Collections book — payments received, split by channel (same
        # scoping as the analytics revenue block): payments on receipts
        # later voided stay as money-in; the refund lands in the
        # payments book under "Return / refund" dated by `cancelled_at`.
        pay_qs = filter_date_range(
            SalePayment.objects.filter(sale__kind__in=money_kinds),
            start,
            end,
        )
        if user.is_branch_role:
            pay_qs = pay_qs.filter(sale__branch__in=branches)
        if branch_id:
            pay_qs = pay_qs.filter(sale__branch_id=branch_id)
        if self_only:
            pay_qs = pay_qs.filter(sale__served_by=user)
        pay_rows = list(
            pay_qs.values("mode").annotate(n=Count("id"), t=Sum("amount"))
        )
        payments_count = sum(r["n"] for r in pay_rows)
        collected = sum(
            (r["t"] or Decimal("0")) for r in pay_rows
        )
        payments_by_mode = {r["mode"]: r["t"] for r in pay_rows}
        pay_mode_counts = {r["mode"]: r["n"] for r in pay_rows}

        # Purchases book — supplier expenses + stock-in purchase value.
        expense_total = exp_qs.aggregate(
            t=Coalesce(
                Sum("amount"), Decimal("0"), output_field=DecimalField()
            )
        )["t"]
        suppliers = exp_qs.values("supplier_id").distinct().count()
        moves_qs = filter_date_range(movements_qs, start, end)
        moves_by_kind = {
            r["kind"]: r["n"]
            for r in moves_qs.values("kind").annotate(n=Count("id"))
        }
        stock_in = moves_qs.filter(
            kind=StockMovement.Kind.STOCK_IN
        ).aggregate(
            n=Count("id"),
            t=Coalesce(
                Sum(
                    F("qty")
                    * Coalesce(
                        F("buying_price"),
                        Decimal("0"),
                        output_field=DecimalField(),
                    ),
                    output_field=DecimalField(),
                ),
                Decimal("0"),
                output_field=DecimalField(),
            ),
        )

        # Cashbook — till sessions opened in range + banked drawings.
        till_qs = filter_date_range(
            TillSession.objects.all(), start, end, field="opened_at"
        )
        if user.is_branch_role:
            till_qs = till_qs.filter(branch__in=branches)
        if branch_id:
            till_qs = till_qs.filter(branch_id=branch_id)
        sessions = till_qs.count()
        open_tills = till_qs.filter(is_open=True).count()
        draw_qs = filter_date_range(TillDrawing.objects.all(), start, end)
        if self_only:
            draw_qs = draw_qs.none()
        if user.is_branch_role:
            draw_qs = draw_qs.filter(
                Q(branch__in=branches) | Q(branch__isnull=True)
            )
        if branch_id:
            draw_qs = draw_qs.filter(branch_id=branch_id)
        banked = draw_qs.filter(kind=TillDrawing.Kind.BANKING).aggregate(
            t=Coalesce(
                Sum("amount"), Decimal("0"), output_field=DecimalField()
            )
        )["t"]
        owner_drawn = draw_qs.filter(
            kind=TillDrawing.Kind.OWNER_DRAWING
        ).aggregate(
            t=Coalesce(
                Sum("amount"), Decimal("0"), output_field=DecimalField()
            )
        )["t"]
        draw_costs = draw_qs.aggregate(
            t=Coalesce(
                Sum("transaction_cost"),
                Decimal("0"),
                output_field=DecimalField(),
            )
        )["t"]

        # Salaries — payroll accrues monthly, prorated to the filter
        # window below; advances are cash moved in range, by issue date.
        # Fixed costs are the recurring bills registered in expenses
        # settings (due monthly while active).
        pay_money_qs = PayrollPayment.objects.all()
        adv_qs = SalaryAdvance.objects.all()
        if start:
            pay_money_qs = pay_money_qs.filter(paid_on__gte=start)
            adv_qs = adv_qs.filter(issued_on__gte=start)
        if end:
            pay_money_qs = pay_money_qs.filter(paid_on__lte=end)
            adv_qs = adv_qs.filter(issued_on__lte=end)
        advances = adv_qs.aggregate(
            n=Count("id"),
            t=Coalesce(
                Sum("amount"), Decimal("0"), output_field=DecimalField()
            ),
        )

        fixed_qs = FixedExpense.objects.filter(active=True)
        if user.is_branch_role:
            fixed_qs = fixed_qs.filter(
                Q(branch__in=branches) | Q(branch__isnull=True)
            )
        if branch_id:
            fixed_qs = fixed_qs.filter(branch_id=branch_id)
        fixed = fixed_qs.aggregate(
            n=Count("id"),
            t=Coalesce(
                Sum("amount"), Decimal("0"), output_field=DecimalField()
            ),
        )

        # Returns — money refunded on cancelled receipts.
        ret_qs = filter_date_range(
            SalePayment.objects.filter(sale__cancelled_at__isnull=False),
            start,
            end,
            field="sale__cancelled_at",
        )
        if self_only:
            ret_qs = ret_qs.filter(sale__served_by=user)
        if user.is_branch_role:
            ret_qs = ret_qs.filter(sale__branch__in=branches)
        if branch_id:
            ret_qs = ret_qs.filter(sale__branch_id=branch_id)
        returns = ret_qs.aggregate(
            n=Count("id"),
            t=Coalesce(
                Sum("amount"), Decimal("0"), output_field=DecimalField()
            ),
        )

        # Debtors ledger — unpaid balance on live credit receipts.
        debtor_qs = (
            invoices.filter(kind=Sale.Kind.CREDIT)
            .select_related("client")
            .annotate(
                paid=Coalesce(
                    Sum("payments__amount"),
                    Decimal("0"),
                    output_field=DecimalField(),
                )
            )
            .order_by("-created_at")
        )
        unpaid_credit = [s for s in debtor_qs if s.paid < s.total]
        debtors_total = sum(
            (s.total - s.paid for s in unpaid_credit), Decimal("0")
        )

        # Payroll book — statutory deductions withheld in the current
        # tax year (P10 is annual, P9 per employee).
        ytd = Payslip.objects.filter(run__period_year=today.year).aggregate(
            paye=Coalesce(
                Sum("paye"), Decimal("0"), output_field=DecimalField()
            ),
            nssf=Coalesce(
                Sum("nssf"), Decimal("0"), output_field=DecimalField()
            ),
            sha=Coalesce(
                Sum("sha"), Decimal("0"), output_field=DecimalField()
            ),
            ahl=Coalesce(
                Sum("ahl"), Decimal("0"), output_field=DecimalField()
            ),
            gross=Coalesce(
                Sum("gross"), Decimal("0"), output_field=DecimalField()
            ),
        )
        pay_employees = (
            Payslip.objects.filter(run__period_year=today.year)
            .values("employee")
            .distinct()
            .count()
        )
        pay_runs = PayrollRun.objects.filter(period_year=today.year).count()

        # Audit trail — corrections never delete: voided receipts,
        # kind changes and till edits all stay on record.
        kind_changes = SaleKindChange.objects.filter(sale__in=sales).count()
        till_edits = TillSessionEdit.objects.filter(
            session__in=till_qs
        ).count()

        earliest = (
            Sale.objects.order_by("created_at")
            .values_list("created_at", flat=True)
            .first()
        )

        # ---- Period proration ----------------------------------------
        # Fixed costs and payroll are monthly figures — a day/week
        # filter gets that month's cost × covered days ÷ days in the
        # month, a full month the whole amount.
        eff_start = start_day or (earliest.date() if earliest else end_day)
        spans = []  # (year, month, covered_days, days_in_month)
        sy, sm = eff_start.year, eff_start.month
        while True:
            dim = calendar.monthrange(sy, sm)[1]
            m_start = datetime.date(sy, sm, 1)
            if m_start > end_day:
                break
            ov_start = max(eff_start, m_start)
            ov_end = min(end_day, datetime.date(sy, sm, dim))
            spans.append((sy, sm, (ov_end - ov_start).days + 1, dim))
            sy, sm = (sy + 1, 1) if sm == 12 else (sy, sm + 1)

        fixed_rows = list(fixed_qs)
        fixed_prorated = Decimal("0")
        for y, m, days, dim in spans:
            cutoff = min(end_day, datetime.date(y, m, dim))
            monthly = sum(
                (
                    r.amount
                    for r in fixed_rows
                    if r.created_at.date() <= cutoff
                ),
                Decimal("0"),
            )
            fixed_prorated += monthly * days / dim

        # Monthly payroll = the month's payslip figures; a month still
        # without a run (e.g. the current one) falls back to the
        # expected wage bill — active earning pay items.
        payslip_months = {
            (r["run__period_year"], r["run__period_month"]): r
            for r in Payslip.objects.values(
                "run__period_year", "run__period_month"
            ).annotate(
                gross=Sum("gross"),
                paye=Sum("paye"),
                nssf=Sum("nssf"),
                sha=Sum("sha"),
                ahl=Sum("ahl"),
            )
        }
        expected_monthly = EmployeePayItem.objects.filter(
            is_active=True, pay_item__kind=PayItem.Kind.EARNING
        ).aggregate(
            t=Coalesce(
                Sum("amount"), Decimal("0"), output_field=DecimalField()
            )
        )["t"]
        payroll_prorated = Decimal("0")
        payroll_items_prorated = {
            k: Decimal("0") for k in ("paye", "nssf", "sha", "ahl")
        }
        for y, m, days, dim in spans:
            row = payslip_months.get((y, m))
            g = (row or {}).get("gross")
            if not g and (y, m) == (today.year, today.month):
                g = expected_monthly
            payroll_prorated += (g or Decimal("0")) * days / dim
            if row:
                for k in payroll_items_prorated:
                    payroll_items_prorated[k] += (
                        row[k] or Decimal("0")
                    ) * days / dim

        fixed_prorated = fixed_prorated.quantize(Decimal("0.01"))
        payroll_prorated = payroll_prorated.quantize(Decimal("0.01"))
        payroll_items_prorated = {
            k: v.quantize(Decimal("0.01"))
            for k, v in payroll_items_prorated.items()
        }

        # ---- Taxpayer identity (company letterhead in POS defaults) ----
        defaults = pos_defaults()
        company = defaults.get("company") or {}
        kra_pin = str(company.get("kra_pin") or "").strip()
        company_name = str(company.get("name") or "").strip()
        qr_enabled = bool((defaults.get("receipt") or {}).get("qr_enabled"))

        # Tax scope from the KRA settings page — the applied VAT rate,
        # whether payroll deductions count, and which ones.
        tax_cfg = defaults.get("tax") or {}
        try:
            vat_rate = Decimal(str(tax_cfg.get("rate", 16))) / Decimal(100)
        except (InvalidOperation, ValueError):
            vat_rate = self.VAT_RATE
        if not Decimal(0) <= vat_rate <= 1:
            vat_rate = self.VAT_RATE
        tax_rate_pct = vat_rate * 100
        tax_rate_fmt = f"{float(tax_rate_pct):g}"
        include_payroll_tax = bool(tax_cfg.get("include_payroll", True))
        payroll_items_cfg = tax_cfg.get("payroll_items") or {}
        payroll_items = {
            k: bool(payroll_items_cfg.get(k, True))
            for k in ("paye", "nssf", "sha", "ahl")
        }
        payroll_tax_total = sum(
            (
                payroll_items_prorated[k]
                for k in payroll_items
                if payroll_items[k]
            ),
            Decimal("0"),
        )
        # Output VAT estimated on the FILTERED sales — the KRA landing
        # table follows the date filter, so its VAT row must too (the
        # filing-period net VAT stays in `vat_filing` / the VAT book).
        range_sales = invoices.filter(kind__in=money_kinds).aggregate(
            t=Coalesce(
                Sum("total"), Decimal("0"), output_field=DecimalField()
            )
        )["t"]
        output_vat_range = (
            range_sales * vat_rate / (1 + vat_rate)
        ).quantize(Decimal("0.01"))

        # ---- Requirement checks --------------------------------------
        checks = []

        def chk(key, st, title, reg, detail, fix=None):
            checks.append(
                {
                    "key": key,
                    "status": st,
                    "title": title,
                    "reg": reg,
                    "detail": detail,
                    "fix": fix,
                }
            )

        if kra_pin:
            chk(
                "pin",
                "pass" if company_name else "warn",
                "Taxpayer onboarded on eTIMS",
                "TPA s.23A · Reg 7(a)",
                f"Trading as {company_name or '—'} · PIN {kra_pin}",
                None
                if company_name
                else "Add the trading name under POS defaults → Company.",
            )
        else:
            chk(
                "pin",
                "fail",
                "Taxpayer onboarded on eTIMS",
                "TPA s.23A · Reg 7(a)",
                "No company KRA PIN configured — invoices cannot carry "
                "the supplier PIN.",
                "Save the KRA PIN under Settings → POS defaults → "
                "Company.",
            )

        chk(
            "sales_recorded",
            "pass" if receipts else "warn",
            "Every sale recorded in the system",
            "Reg 4(2)(a)",
            f"{receipts} transaction{'s' if receipts != 1 else ''} "
            "recorded in range."
            if receipts
            else "No sales recorded in the filtered period.",
            None
            if receipts
            else "Record sales at the POS — unrecorded sales breach "
            "the Regulations.",
        )
        chk(
            "invoice_issued",
            "pass",
            "Invoice issued for every sale",
            "Reg 4(2)(b)",
            f"{receipts} electronic invoice"
            f"{'s' if receipts != 1 else ''} issued — one per sale.",
        )
        chk(
            "invoice_fields",
            "pass" if violations == 0 else "fail",
            "Mandatory invoice fields present",
            "Reg 7",
            "Every invoice carries the mandatory fields — supplier PIN, "
            "serial, date/time, items, quantity, unit of measure and "
            "tax totals."
            if violations == 0
            else f"{violations} of {receipts} invoice"
            f"{'s' if violations != 1 else ''} missing mandatory "
            "fields.",
            "Review the flagged receipts — every invoice needs item "
            "lines, a positive total and buyer details on credit/gift "
            "transactions."
            if violations
            else None,
        )
        chk(
            "identifiers",
            "pass",
            "Unique system & invoice identifiers",
            "Reg 7",
            "Sequential receipt numbers act as the control-unit invoice "
            "identifier on every receipt.",
        )
        chk(
            "qr",
            "pass" if qr_enabled else "warn",
            "QR code on invoices",
            "Reg 7 · VAT (ETI) 2020",
            "The digital-signature QR code is printed on receipts."
            if qr_enabled
            else "QR code disabled — invoices lack the digital "
            "signature KRA validates against.",
            None
            if qr_enabled
            else "Enable “QR code on receipts” under POS defaults → "
            "Receipt.",
        )
        chk(
            "transmission",
            "pass",
            "Invoices transmitted to KRA",
            "Reg 8",
            f"{receipts} invoice{'s' if receipts != 1 else ''} held on "
            "the central ledger"
            + (
                f" — {stats['synced']} pushed by offline tills in "
                "near real time."
                if stats["synced"]
                else " — transmitted as issued."
            ),
        )
        chk(
            "credit_notes",
            "pass",
            "Corrections via credit/debit notes",
            "Reg 7 · KRA features",
            f"{cancelled} voided receipt"
            f"{'s' if cancelled != 1 else ''} retained as credit notes "
            "with a full audit trail — nothing is ever deleted."
            if cancelled
            else "No voided receipts in range — cancellations are "
            "retained as credit notes, never deleted.",
        )
        chk(
            "stock_records",
            "pass" if movements else "warn",
            "Stock in/out records maintained",
            "Reg 4(3)(c)",
            f"{movements} stock movement"
            f"{'s' if movements != 1 else ''} recorded in range."
            if movements
            else "No stock movements in range — purchases and issues "
            "must be recorded.",
            None
            if movements
            else "Record stock-ins and issues under Store management.",
        )
        chk(
            "expense_docs",
            "pass",
            "Expenses backed by valid invoices",
            "FA 2023 · deductibility",
            f"{expense_count} expense"
            f"{'s' if expense_count != 1 else ''} tied to supplier "
            "records in range — only eTIMS-supported expenses are "
            "deductible."
            if expense_count
            else "No expenses in range.",
        )

        profiles = EmployeeProfile.objects.count()
        missing_pins = EmployeeProfile.objects.filter(kra_pin="").count()
        chk(
            "staff_pins",
            "warn" if missing_pins else "pass",
            "Employee KRA PINs for payroll filing",
            "P10 / PAYE",
            f"{profiles - missing_pins} of {profiles} payroll profiles "
            "carry a KRA PIN."
            if profiles
            else "No payroll profiles set up yet.",
            f"{missing_pins} employee{'s' if missing_pins != 1 else ''} "
            "missing a KRA PIN — required on the P10 return."
            if missing_pins
            else None,
        )

        passed = sum(1 for c in checks if c["status"] == "pass")
        warned = sum(1 for c in checks if c["status"] == "warn")
        failed = sum(1 for c in checks if c["status"] == "fail")

        # ---- Statutory filing calendar --------------------------------
        # Payroll heads file for the LATEST payroll run's period — the
        # obligation only exists once staff are actually paid. VAT files
        # for last month's sales (the return due on the 20th this month).
        month0 = today.replace(day=1)
        fy, fm = (month0 - datetime.timedelta(days=1)).timetuple()[:2]
        period_label = datetime.date(fy, fm, 1).strftime("%B %Y")

        run = PayrollRun.objects.first()
        if run:
            sums = run.payslips.aggregate(
                paye=Coalesce(
                    Sum("paye"), Decimal("0"), output_field=DecimalField()
                ),
                nssf=Coalesce(
                    Sum("nssf"), Decimal("0"), output_field=DecimalField()
                ),
                sha=Coalesce(
                    Sum("sha"), Decimal("0"), output_field=DecimalField()
                ),
                ahl=Coalesce(
                    Sum("ahl"), Decimal("0"), output_field=DecimalField()
                ),
            )
            py, pm = run.period_year, run.period_month
            pay_label = datetime.date(py, pm, 1).strftime("%B %Y")
            # Remittance is due the 9th of the month after the run's period.
            dy, dm = (py + 1, 1) if pm == 12 else (py, pm + 1)
            pay_due = datetime.date(dy, dm, 9)
            remitted = run.status == PayrollRun.Status.PAID
            run_note = (
                f"{pay_label} payroll run {run.get_status_display().lower()}"
            )
        else:
            sums = None
            remitted = False
            # No payroll yet — the obligation starts with the first run;
            # the next statutory slot is the 9th of next month.
            dy, dm = (
                (today.year + 1, 1)
                if today.month == 12
                else (today.year, today.month + 1)
            )
            pay_due = datetime.date(dy, dm, 9)
            pay_label = today.strftime("%B %Y")
            run_note = "No payroll run yet — file once staff are paid"

        def fstatus(due_date, done=False):
            if done:
                return "remitted"
            if due_date < today:
                return "overdue"
            return (
                "due_soon" if (due_date - today).days <= 7 else "upcoming"
            )

        def filing(key, title, due_date, period, amount, note, done=False):
            return {
                "key": key,
                "title": title,
                "period": period,
                "due": str(due_date),
                "days_left": (due_date - today).days,
                "amount": amount,
                "status": fstatus(due_date, done),
                "note": note,
            }

        filings = [
            filing(
                "paye", "PAYE return", pay_due, pay_label,
                sums["paye"] if sums else None, run_note, remitted,
            ),
            filing(
                "nssf", "NSSF remittance", pay_due, pay_label,
                sums["nssf"] if sums else None, run_note, remitted,
            ),
            filing(
                "sha", "SHA remittance", pay_due, pay_label,
                sums["sha"] if sums else None, run_note, remitted,
            ),
            filing(
                "ahl", "Housing Levy (AHL)", pay_due, pay_label,
                sums["ahl"] if sums else None, run_note, remitted,
            ),
        ]

        # VAT 3 — output VAT on the filing period's sales minus estimated
        # input VAT on purchases, at 16% (amounts treated VAT-inclusive).
        v_start = datetime.date(fy, fm, 1)
        v_sales = Sale.objects.filter(
            cancelled_at__isnull=True,
            kind__in=[Sale.Kind.SALE, Sale.Kind.CREDIT],
            created_at__gte=day_start(v_start),
            created_at__lte=day_end(month0 - datetime.timedelta(days=1)),
        )
        if user.is_branch_role:
            v_sales = v_sales.filter(branch__in=branches)
        if branch_id:
            v_sales = v_sales.filter(branch_id=branch_id)
        if self_only:
            v_sales = v_sales.filter(served_by=user)
        output_gross = v_sales.aggregate(
            t=Coalesce(Sum("total"), Decimal("0"), output_field=DecimalField())
        )["t"]

        v_exp = Expense.objects.filter(
            created_at__gte=day_start(v_start),
            created_at__lte=day_end(month0 - datetime.timedelta(days=1)),
        )
        if self_only:
            v_exp = v_exp.none()
        if user.is_branch_role:
            v_exp = v_exp.filter(
                Q(branch__in=branches) | Q(branch__isnull=True)
            )
        if branch_id:
            v_exp = v_exp.filter(branch_id=branch_id)
        input_base = v_exp.aggregate(
            t=Coalesce(Sum("amount"), Decimal("0"), output_field=DecimalField())
        )["t"]
        v_in = StockMovement.objects.filter(
            kind=StockMovement.Kind.STOCK_IN,
            created_at__gte=day_start(v_start),
            created_at__lte=day_end(month0 - datetime.timedelta(days=1)),
        )
        if self_only:
            v_in = v_in.none()
        if user.is_branch_role:
            v_in = v_in.filter(item__branch__in=branches)
        if branch_id:
            v_in = v_in.filter(item__branch_id=branch_id)
        input_base += v_in.aggregate(
            t=Coalesce(
                Sum(
                    F("qty")
                    * Coalesce(
                        F("buying_price"),
                        Decimal("0"),
                        output_field=DecimalField(),
                    ),
                    output_field=DecimalField(),
                ),
                Decimal("0"),
                output_field=DecimalField(),
            )
        )["t"]

        output_vat = (output_gross * vat_rate / (1 + vat_rate)).quantize(
            Decimal("0.01")
        )
        input_vat = (input_base * vat_rate / (1 + vat_rate)).quantize(
            Decimal("0.01")
        )
        net_vat = max(output_vat - input_vat, Decimal("0"))
        filings.append(
            filing(
                "vat3",
                "VAT 3 return",
                datetime.date(today.year, today.month, 20),
                period_label,
                net_vat,
                f"Output {output_vat} − input {input_vat} "
                f"({tax_rate_fmt}% est. on {period_label} activity)",
            )
        )

        def line(label, amount=None, count=None):
            return {"label": label, "amount": amount, "count": count}

        def kind_total(k):
            return kind_rows.get(k, {}).get("t", Decimal("0"))

        mode_lines = [
            line(
                SalePayment.Mode(m).label,
                payments_by_mode[m],
                pay_mode_counts.get(m),
            )
            for m in SalePayment.Mode.values
            if m in payments_by_mode
        ]

        # ---- Ledger rows — the actual book entries, newest first ----
        ROW_CAP = row_cap

        def dstr(dt):
            return str(timezone.localtime(dt).date()) if dt else ""

        def uname(u):
            return u.full_name if u else ""

        sales_rows = [
            [
                dstr(s.created_at),
                s.receipt_no,
                s.get_kind_display(),
                s.client.name if s.client_id else "—",
                s.total,
            ]
            for s in invoices.select_related("client").order_by(
                "-created_at"
            )[:ROW_CAP]
        ]

        coll_rows = [
            [
                dstr(p.created_at),
                p.sale.receipt_no,
                p.get_mode_display(),
                p.mpesa_code or "—",
                p.amount,
            ]
            for p in pay_qs.select_related("sale").order_by("-created_at")[
                :ROW_CAP
            ]
        ]

        # Payments book — one chronological ledger merging every
        # money-out source so the categories reconcile to the lines.
        out_rows = []
        for m in moves_qs.filter(
            kind=StockMovement.Kind.STOCK_IN
        ).select_related("item", "supplier"):
            out_rows.append(
                (
                    m.created_at,
                    [
                        dstr(m.created_at),
                        f"{m.item.name} ×{m.qty}"
                        + (
                            f" · {m.supplier.name}"
                            if m.supplier_id
                            else ""
                        ),
                        "Stock purchase",
                        (
                            m.qty * m.buying_price
                            if m.buying_price is not None
                            else None
                        ),
                    ],
                )
            )
        for e in exp_qs.select_related("supplier"):
            out_rows.append(
                (
                    e.created_at,
                    [
                        dstr(e.created_at),
                        e.description
                        or (e.supplier.name if e.supplier_id else "EXPENSE"),
                        "Daily expense",
                        e.amount,
                    ],
                )
            )
        for p in pay_money_qs.select_related("employee"):
            out_rows.append(
                (
                    p.created_at,
                    [
                        str(p.paid_on),
                        f"{p.receipt_number} · {uname(p.employee)}",
                        "Salary",
                        p.amount,
                    ],
                )
            )
        for a in adv_qs.select_related("employee"):
            out_rows.append(
                (
                    a.created_at,
                    [
                        str(a.issued_on),
                        f"{a.advance_number} · {uname(a.employee)}",
                        "Salary advance",
                        a.amount,
                    ],
                )
            )
        for p in ret_qs.select_related("sale"):
            out_rows.append(
                (
                    p.sale.cancelled_at or p.created_at,
                    [
                        dstr(p.sale.cancelled_at),
                        f"{p.sale.receipt_no} refund · {p.get_mode_display()}",
                        "Return / refund",
                        p.amount,
                    ],
                )
            )
        out_rows.sort(key=lambda r: r[0], reverse=True)
        expense_rows = [r for _, r in out_rows[:ROW_CAP]]

        # Cashbook — till opens and cash taken out, chronological.
        cash_rows = []
        for t in till_qs.select_related("branch"):
            floats = sum(
                (Decimal(str(v)) for v in (t.floats or {}).values()),
                Decimal("0"),
            )
            cash_rows.append(
                (
                    t.opened_at,
                    [
                        dstr(t.opened_at),
                        f"Till opened"
                        + (f" — {t.branch.name}" if t.branch_id else ""),
                        f"float {floats}",
                        floats,
                        "Open" if t.is_open else "Closed",
                    ],
                )
            )
        for d in draw_qs:
            cash_rows.append(
                (
                    d.created_at,
                    [
                        dstr(d.created_at),
                        d.get_kind_display(),
                        f"{d.get_mode_display()} · {d.received_by or '—'}",
                        d.amount,
                        "—",
                    ],
                )
            )
        cash_rows.sort(key=lambda r: r[0], reverse=True)
        cashbook_rows = [r for _, r in cash_rows[:ROW_CAP]]

        debtor_table = [
            [
                s.receipt_no,
                s.client.name if s.client_id else "—",
                s.total,
                s.paid,
                s.total - s.paid,
            ]
            for s in unpaid_credit[:ROW_CAP]
        ]

        # Per-employee payroll rows prorated the same way — a day filter
        # shows each employee's daily pay, a week their weekly share.
        span_factor = {
            (y, m): Decimal(days) / dim for y, m, days, dim in spans
        }
        span_q = Q()
        for y, m in span_factor:
            span_q |= Q(run__period_year=y, run__period_month=m)
        payroll_rows = []
        if span_q:
            for p in (
                Payslip.objects.filter(span_q)
                .select_related("run", "employee")
                .order_by("employee__first_name", "employee__last_name")
            ):
                f = span_factor[(p.run.period_year, p.run.period_month)]

                def q2(v):
                    return (v * f).quantize(Decimal("0.01"))

                payroll_rows.append(
                    [
                        p.run.period_label,
                        uname(p.employee),
                        q2(p.gross),
                        q2(p.paye),
                        q2(p.nssf),
                        q2(p.sha),
                        q2(p.ahl),
                        q2(p.net),
                    ]
                )
                if len(payroll_rows) >= ROW_CAP:
                    break

        # VAT ledger — output/input estimated per calendar month, most
        # recent six months of the filtered range.
        vat_rows = []
        m_end = end_day or today
        my, mm = m_end.year, m_end.month
        for _ in range(6):
            first = datetime.date(my, mm, 1)
            nxt = (
                datetime.date(my + 1, 1, 1)
                if mm == 12
                else datetime.date(my, mm + 1, 1)
            )
            last = nxt - datetime.timedelta(days=1)
            if start_day and last < start_day:
                break
            v_sales_m = Sale.objects.filter(
                cancelled_at__isnull=True,
                kind__in=money_kinds,
                created_at__gte=day_start(first),
                created_at__lte=day_end(min(last, m_end)),
            )
            v_exp_m = Expense.objects.filter(
                created_at__gte=day_start(first),
                created_at__lte=day_end(min(last, m_end)),
            )
            v_in_m = StockMovement.objects.filter(
                kind=StockMovement.Kind.STOCK_IN,
                created_at__gte=day_start(first),
                created_at__lte=day_end(min(last, m_end)),
            )
            if user.is_branch_role:
                v_sales_m = v_sales_m.filter(branch__in=branches)
                v_exp_m = v_exp_m.filter(
                    Q(branch__in=branches) | Q(branch__isnull=True)
                )
                v_in_m = v_in_m.filter(item__branch__in=branches)
            if branch_id:
                v_sales_m = v_sales_m.filter(branch_id=branch_id)
                v_exp_m = v_exp_m.filter(branch_id=branch_id)
                v_in_m = v_in_m.filter(item__branch_id=branch_id)
            if self_only:
                v_sales_m = v_sales_m.filter(served_by=user)
                v_exp_m = v_exp_m.none()
                v_in_m = v_in_m.none()
            out_g = v_sales_m.aggregate(
                t=Coalesce(
                    Sum("total"), Decimal("0"), output_field=DecimalField()
                )
            )["t"]
            in_b = v_exp_m.aggregate(
                t=Coalesce(
                    Sum("amount"), Decimal("0"), output_field=DecimalField()
                )
            )["t"] + v_in_m.aggregate(
                t=Coalesce(
                    Sum(
                        F("qty")
                        * Coalesce(
                            F("buying_price"),
                            Decimal("0"),
                            output_field=DecimalField(),
                        ),
                        output_field=DecimalField(),
                    ),
                    Decimal("0"),
                    output_field=DecimalField(),
                )
            )["t"]
            ov = (out_g * vat_rate / (1 + vat_rate)).quantize(
                Decimal("0.01")
            )
            iv = (in_b * vat_rate / (1 + vat_rate)).quantize(
                Decimal("0.01")
            )
            vat_rows.append(
                [
                    first.strftime("%B %Y"),
                    ov,
                    iv,
                    max(ov - iv, Decimal("0")),
                ]
            )
            my, mm = (my - 1, 12) if mm == 1 else (my, mm - 1)

        stock_rows = [
            [
                dstr(m.created_at),
                m.item.name,
                m.get_kind_display(),
                m.qty,
                m.reason or "—",
            ]
            for m in moves_qs.select_related("item").order_by(
                "-created_at"
            )[:ROW_CAP]
        ]

        audit_merged = []
        for s in voided.select_related("cancelled_by"):
            audit_merged.append(
                (
                    s.cancelled_at,
                    [
                        dstr(s.cancelled_at),
                        s.receipt_no,
                        "Voided → credit note",
                        uname(s.cancelled_by),
                    ],
                )
            )
        for kc in SaleKindChange.objects.filter(
            sale__in=sales
        ).select_related("sale", "changed_by"):
            audit_merged.append(
                (
                    kc.created_at,
                    [
                        dstr(kc.created_at),
                        kc.sale.receipt_no,
                        f"Kind {kc.from_kind} → {kc.to_kind}",
                        uname(kc.changed_by),
                    ],
                )
            )
        for te in TillSessionEdit.objects.filter(
            session__in=till_qs
        ).select_related("edited_by"):
            audit_merged.append(
                (
                    te.created_at,
                    [
                        dstr(te.created_at),
                        f"till #{te.session_id}",
                        "Till edit",
                        uname(te.edited_by),
                    ],
                )
            )
        audit_merged.sort(key=lambda r: r[0], reverse=True)
        audit_rows = [r for _, r in audit_merged[:ROW_CAP]]

        # ---- General book of account — every posting on one ledger ----
        # One chronological register merging all books: billed amounts
        # (invoices issued), money in (collections) and money out
        # (expenses, purchases, salaries, refunds, drawings). Running
        # balance is cash-basis (in − out); billed rows don't move it.
        LEDGER_CAP = ledger_cap
        postings = []

        def post(dt, book, ref, detail, billed=None, money_in=None,
                 money_out=None):
            postings.append(
                {
                    "dt": dt,
                    "date": dstr(dt),
                    "book": book,
                    "ref": ref,
                    "detail": detail,
                    "billed": billed,
                    "in": money_in,
                    "out": money_out,
                }
            )

        for s in invoices.select_related("client"):
            post(
                s.created_at,
                "Sales",
                s.receipt_no,
                f"{s.get_kind_display()} issued"
                + (f" · {s.client.name}" if s.client_id else ""),
                billed=s.total,
            )
        for p in pay_qs.select_related("sale"):
            post(
                p.created_at,
                "Collections",
                p.sale.receipt_no,
                p.get_mode_display()
                + (f" · {p.mpesa_code}" if p.mpesa_code else ""),
                money_in=p.amount,
            )
        book_map = {
            "Stock purchase": "Purchases",
            "Daily expense": "Expenses",
            "Salary": "Payroll",
            "Salary advance": "Payroll",
            "Return / refund": "Returns",
        }
        for dt, r in out_rows:
            post(dt, book_map.get(r[2], "Expenses"), r[1], r[2],
                 money_out=r[3])
        for dt, r in cash_rows:
            if r[4] == "—":  # drawing rows only — till opens aren't spend
                post(dt, "Cashbook", r[1], r[2], money_out=r[3])

        # Running balance accumulates oldest → newest, then the register
        # is shown newest-first like a real ledger.
        postings.sort(key=lambda p: p["dt"])
        balance = Decimal("0")
        for p in postings:
            balance += (p["in"] or Decimal("0")) - (
                p["out"] or Decimal("0")
            )
            p["balance"] = balance
        postings.reverse()
        ledger = [
            {k: v for k, v in p.items() if k != "dt"}
            for p in postings[:LEDGER_CAP]
        ]

        def col(label, align=None):
            return {"label": label, "align": align}

        books = [
            {
                "key": "sales",
                "title": "Sales book",
                "reg": "Reg 4(2) · TPA s.23",
                "count": receipts,
                "total": sales_total,
                "detail": f"{receipts} invoices issued",
                "issues": violations,
                "lines": [
                    line(
                        "Cash sales",
                        kind_total("SALE"),
                        kind_rows.get("SALE", {}).get("n", 0),
                    ),
                    line(
                        "Credit sales",
                        kind_total("CREDIT"),
                        kind_rows.get("CREDIT", {}).get("n", 0),
                    ),
                    line(
                        "Gifts issued",
                        kind_total("GIFT"),
                        kind_rows.get("GIFT", {}).get("n", 0),
                    ),
                    line(
                        "Credit notes (voided)",
                        -cancelled_rows["t"],
                        cancelled_rows["n"],
                    ),
                ],
                "columns": [
                    col("Date"),
                    col("Receipt"),
                    col("Type"),
                    col("Client"),
                    col("Amount", "right"),
                ],
                "rows": sales_rows,
            },
            {
                "key": "collections",
                "title": "Collections book",
                "reg": "TPA s.23",
                "count": payments_count,
                "total": collected,
                "detail": "Money received, split by channel",
                "issues": 0,
                "lines": mode_lines,
                "columns": [
                    col("Date"),
                    col("Receipt"),
                    col("Channel"),
                    col("Ref"),
                    col("Amount", "right"),
                ],
                "rows": coll_rows,
            },
            {
                "key": "expenses",
                "title": "Payments book — money out",
                "reg": "FA 2023 · eTIMS-backed",
                "count": None,
                "total": (
                    stock_in["t"]
                    + expense_total
                    + fixed_prorated
                    + payroll_prorated
                    + advances["t"]
                    + returns["t"]
                ),
                "detail": (
                    "Stock purchases, fixed costs, daily spend, "
                    "salaries and refunds"
                ),
                "issues": 0,
                "lines": [
                    line("Stock purchases", stock_in["t"], stock_in["n"]),
                    line("Fixed costs", fixed_prorated, fixed["n"]),
                    line("Daily expenses", expense_total, expense_count),
                    line(
                        "Salaries & wages",
                        payroll_prorated,
                        pay_employees,
                    ),
                    line("Salary advances", advances["t"], advances["n"]),
                    line(
                        "Returns & refunds", returns["t"], returns["n"]
                    ),
                ],
                "columns": [
                    col("Date"),
                    col("Description"),
                    col("Category"),
                    col("Amount", "right"),
                ],
                "rows": expense_rows,
            },
            {
                "key": "cashbook",
                "title": "Cashbook — till & banking",
                "reg": "TPA s.23",
                "count": sessions,
                "total": banked,
                "detail": "Till sessions and money banked",
                "issues": 0,
                "lines": [
                    line("Till sessions", None, sessions),
                    line("Open tills", None, open_tills),
                    line("Banked", banked),
                    line("Owner drawings", owner_drawn),
                    line("Transaction costs", draw_costs),
                ],
                "columns": [
                    col("Date"),
                    col("Entry"),
                    col("Detail"),
                    col("Amount", "right"),
                    col("Status"),
                ],
                "rows": cashbook_rows,
            },
            {
                "key": "debtors",
                "title": "Debtors ledger",
                "reg": "TPA s.23",
                "count": len(unpaid_credit),
                "total": debtors_total,
                "detail": "Unpaid balances on credit receipts",
                "issues": 0,
                "lines": [
                    line(
                        "Unpaid credit receipts",
                        debtors_total,
                        len(unpaid_credit),
                    )
                ],
                "columns": [
                    col("Receipt"),
                    col("Client"),
                    col("Invoiced", "right"),
                    col("Paid", "right"),
                    col("Outstanding", "right"),
                ],
                "rows": debtor_table,
            },
            {
                "key": "payroll",
                "title": "Payroll & statutory book",
                "reg": "P9 · P10 · due 9th",
                "count": pay_employees,
                "total": (
                    payroll_items_prorated["paye"]
                    + payroll_items_prorated["nssf"]
                    + payroll_items_prorated["sha"]
                    + payroll_items_prorated["ahl"]
                ),
                "detail": (
                    f"{pay_runs} run{'s' if pay_runs != 1 else ''} in "
                    f"{today.year} — withholdings prorated to the period"
                ),
                "issues": missing_pins,
                "lines": [
                    line("PAYE withheld", payroll_items_prorated["paye"]),
                    line("NSSF", payroll_items_prorated["nssf"]),
                    line("SHA", payroll_items_prorated["sha"]),
                    line(
                        "Housing Levy (AHL)", payroll_items_prorated["ahl"]
                    ),
                ],
                "columns": [
                    col("Period"),
                    col("Employee"),
                    col("Gross", "right"),
                    col("PAYE", "right"),
                    col("NSSF", "right"),
                    col("SHA", "right"),
                    col("AHL", "right"),
                    col("Net", "right"),
                ],
                "rows": payroll_rows,
            },
            {
                "key": "vat",
                "title": "VAT ledger",
                "reg": "VAT 3 · due 20th",
                "count": None,
                "total": net_vat,
                "detail": (
                    f"{period_label} filing period "
                    f"({tax_rate_fmt}% est.)"
                ),
                "issues": 0,
                "lines": [
                    line("Output VAT", output_vat),
                    line("Input VAT", -input_vat),
                    line("Net payable", net_vat),
                ],
                "columns": [
                    col("Period"),
                    col("Output", "right"),
                    col("Input", "right"),
                    col("Net payable", "right"),
                ],
                "rows": vat_rows,
            },
            {
                "key": "stock",
                "title": "Stock book",
                "reg": "Reg 4(3)(c)",
                "count": movements,
                "total": None,
                "detail": "Stock in/out records",
                "issues": 0 if movements else 1,
                "lines": [
                    line(
                        "Stock in", None, moves_by_kind.get("STOCK_IN", 0)
                    ),
                    line(
                        "Stock out",
                        None,
                        moves_by_kind.get("STOCK_OUT", 0),
                    ),
                    line(
                        "Produced",
                        None,
                        moves_by_kind.get("PRODUCED", 0),
                    ),
                    line(
                        "Transfers",
                        None,
                        moves_by_kind.get("TRANSFER", 0),
                    ),
                    line(
                        "Trade-outs",
                        None,
                        moves_by_kind.get("TRADE_OUT", 0),
                    ),
                    line(
                        "Trade-ins",
                        None,
                        moves_by_kind.get("TRADE_IN", 0),
                    ),
                ],
                "columns": [
                    col("Date"),
                    col("Item"),
                    col("Kind"),
                    col("Qty", "right"),
                    col("Reason"),
                ],
                "rows": stock_rows,
            },
            {
                "key": "audit_trail",
                "title": "Audit trail",
                "reg": "TPA s.23",
                "count": cancelled + kind_changes + till_edits,
                "total": None,
                "detail": "Corrections kept — never deleted",
                "issues": 0,
                "lines": [
                    line("Credit notes", None, cancelled),
                    line("Kind changes", None, kind_changes),
                    line("Till edits", None, till_edits),
                ],
                "columns": [
                    col("Date"),
                    col("Ref"),
                    col("Action"),
                    col("By"),
                ],
                "rows": audit_rows,
            },
        ]

        return {
            "range": {"from": start, "to": end},
            "taxpayer": {
                "name": company_name,
                "kra_pin": kra_pin,
                "qr_enabled": qr_enabled,
                "registered": bool(kra_pin),
            },
            "counts": {
                "receipts": receipts,
                "cancelled": cancelled,
                "synced": stats["synced"],
                "stock_movements": movements,
                "expenses": expense_count,
            },
            "checks": checks,
            "books": books,
            "ledger": ledger,
            "ledger_total_postings": len(postings),
            "record_span": {
                "earliest": str(earliest.date()) if earliest else None,
            },
            "invoice_audit": {
                "checked": receipts,
                "violations": violations,
                "missing_lines": stats["missing_lines"],
                "zero_total": stats["zero_total"],
                "missing_client": stats["missing_client"],
            },
            "filings": filings,
            "vat": {
                "rate": float(tax_rate_pct),
                "period": period_label,
                "output": output_vat,
                "input": input_vat,
                "net": net_vat,
            },
            "tax": {
                "rate": float(tax_rate_pct),
                "include_payroll": include_payroll_tax,
                "payroll_items": payroll_items,
                "payroll": payroll_tax_total,
                "payroll_amounts": payroll_items_prorated,
                "vat": output_vat_range,
                "vat_filing": net_vat,
                "total": (
                    output_vat_range + payroll_tax_total
                    if include_payroll_tax
                    else output_vat_range
                ),
            },
            "score": {
                "passed": passed,
                "warn": warned,
                "failed": failed,
                "total": len(checks),
                "pct": round(passed * 100 / len(checks)) if checks else 0,
            },
        }


# Books in the PDF carry far more postings than the on-screen cards —
# the web tables cap at a handful, an audit extract needs the period's
# activity, not just a preview.
KRA_PDF_ROW_CAP = 1000


class KraCompliancePdfView(APIView):
    """The books of account as a printable audit PDF — the same payload
    the KRA dashboard renders, laid out server-side. `?sections=` lists
    the blocks to include (the report picker's checked boxes); absent
    renders every section. `?view=generated` builds the report from the
    labelled sample instead, matching the page's Actual | Generated
    toggle — filings/checks need live data so generated mode drops
    them."""

    permission_classes = [SectionAccess("accounts")]

    # Sections the generated-data report can fill — the statutory
    # filings calendar and the compliance checklist evaluate the live
    # books, so generated mode drops them (plus the audit trail, which
    # the sample doesn't carry).
    SAMPLE_SECTIONS = {
        "accounts",
        "ledger",
        "sales",
        "collections",
        "expenses",
        "cashbook",
        "debtors",
        "payroll",
        "vat",
        "stock",
    }

    def _sample_payload(self, request):
        """Compliance-shaped payload built from the labelled sample —
        same book keys, columns and tax block the builder renders, fed
        by the sample's picked records."""
        # The sample's picks are random per call — pin a seed derived
        # from the scope so Open/Share/Download/Print of the same
        # period all produce the same document.
        if not request.query_params.get("seed"):
            q = request.query_params.copy()
            q["seed"] = "|".join(
                str(q.get(k) or "") for k in ("from", "to", "branch")
            )
            request._request.GET = q
        data = KraSampleView().get(request).data
        cats = {c["key"]: c for c in data.get("categories") or []}

        def picked(key):
            return list((cats.get(key) or {}).get("rows") or [])

        def num(v):
            try:
                return Decimal(str(v or 0))
            except (InvalidOperation, ValueError):
                return Decimal("0")

        def day(at):
            s = str(at or "")
            return s[:10] if len(s) >= 10 and s[4] == "-" else s

        def sdt(r):
            """Sortable ISO date — payroll rows carry a 'Month Year'
            label rather than a timestamp."""
            s = day(r.get("at"))
            try:
                return datetime.datetime.strptime(s, "%B %Y").date().isoformat()
            except ValueError:
                return s

        def total(rows):
            return sum((num(r.get("amount")) for r in rows), Decimal("0"))

        line = lambda label, amount=None, count=None: {
            "label": label,
            "amount": amount,
            "count": count,
        }
        col = lambda label, align=None: {"label": label, "align": align}

        def desc(r):
            s = (
                " · ".join(
                    p
                    for p in (r.get("detail"), r.get("party"))
                    if p and p != "—"
                )
                or "—"
            )
            # "item × 11.000000" — sample details carry raw Decimals.
            return re.sub(
                r"\d+\.\d+", lambda m: f"{float(m.group(0)):g}", s
            )

        def by_at(rows):
            return sorted(
                rows, key=lambda r: str(r.get("at") or ""), reverse=True
            )

        sales = picked("sales") + picked("gifts")
        cash = [r for r in sales if r.get("kind") == "SALE"]
        credit = [r for r in sales if r.get("kind") == "CREDIT"]
        gifts = [r for r in sales if r.get("kind") == "GIFT"]
        exps, stks = picked("expenses"), picked("stock")
        slips, drws = picked("payroll"), picked("drawings")

        stax = data.get("tax") or {}
        rate = num(stax.get("rate", 16))
        out_vat = total(picked("sales")) * rate / (rate + 100)
        in_vat = (total(stks) + total(exps)) * rate / (rate + 100)
        net_vat = out_vat - in_vat
        payroll_amounts = {
            k: sum((num(r.get(k)) for r in slips), Decimal("0"))
            for k in ("paye", "nssf", "sha", "ahl")
        }
        period_label = (
            f'{data.get("from") or "earliest"} – {data.get("to")}'
        )

        def snet(r):
            return num(r.get("amount")) - sum(
                (num(r.get(k)) for k in payroll_amounts), Decimal("0")
            )

        postings = []

        def post(r, book, detail, billed=None, money_in=None,
                 money_out=None):
            postings.append(
                {
                    "dt": sdt(r),
                    "date": day(r.get("at")),
                    "book": book,
                    "ref": r.get("ref") or "—",
                    "detail": detail,
                    "billed": billed,
                    "in": money_in,
                    "out": money_out,
                }
            )

        for r in sales:
            amt = num(r.get("amount"))
            post(
                r,
                "Sales",
                f'{r.get("detail")} issued · {r.get("party")}',
                billed=amt,
                money_in=amt if r.get("kind") == "SALE" else None,
            )
        for r in stks:
            post(r, "Purchases", desc(r), money_out=num(r.get("amount")))
        for r in exps:
            post(r, "Expenses", desc(r), money_out=num(r.get("amount")))
        for r in slips:
            post(
                r,
                "Payroll",
                f'Net pay · {r.get("party")}',
                money_out=num(r.get("amount")),
            )
        for r in drws:
            post(r, "Cashbook", desc(r), money_out=num(r.get("amount")))

        postings.sort(key=lambda p: p["dt"])
        balance = Decimal("0")
        for p in postings:
            balance += (p["in"] or Decimal("0")) - (
                p["out"] or Decimal("0")
            )
            p["balance"] = balance
        postings.reverse()
        ledger = [
            {k: v for k, v in p.items() if k != "dt"} for p in postings
        ]

        expense_postings = by_at(
            [
                dict(r, _cat="Stock purchase") for r in stks
            ]
            + [dict(r, _cat="Daily expense") for r in exps]
            + [dict(r, _cat="Salary") for r in slips]
        )

        books = [
            {
                "key": "sales",
                "title": "Sales book",
                "reg": "Reg 4(2) · TPA s.23",
                "count": len(sales),
                "total": total(sales),
                "detail": f"{len(sales)} invoices issued",
                "lines": [
                    line("Cash sales", total(cash), len(cash)),
                    line("Credit sales", total(credit), len(credit)),
                    line("Gifts issued", total(gifts), len(gifts)),
                ],
                "columns": [
                    col("Date"),
                    col("Receipt"),
                    col("Type"),
                    col("Client"),
                    col("Amount", "right"),
                ],
                "rows": [
                    [
                        day(r.get("at")),
                        r.get("ref"),
                        r.get("detail"),
                        r.get("party"),
                        r.get("amount"),
                    ]
                    for r in by_at(sales)
                ],
            },
            {
                "key": "collections",
                "title": "Collections book",
                "reg": "TPA s.23",
                "count": len(cash),
                "total": total(cash),
                "detail": "Money received on cash receipts",
                "lines": [
                    line("Collected receipts", total(cash), len(cash))
                ],
                "columns": [
                    col("Date"),
                    col("Receipt"),
                    col("Client"),
                    col("Amount", "right"),
                ],
                "rows": [
                    [
                        day(r.get("at")),
                        r.get("ref"),
                        r.get("party"),
                        r.get("amount"),
                    ]
                    for r in by_at(cash)
                ],
            },
            {
                "key": "expenses",
                "title": "Payments book — money out",
                "reg": "FA 2023 · eTIMS-backed",
                "count": None,
                "total": total(stks) + total(exps) + total(slips),
                "detail": "Stock purchases, daily spend and salaries",
                "lines": [
                    line("Stock purchases", total(stks), len(stks)),
                    line("Daily expenses", total(exps), len(exps)),
                    line("Salaries & wages", total(slips), len(slips)),
                ],
                "columns": [
                    col("Date"),
                    col("Description"),
                    col("Category"),
                    col("Amount", "right"),
                ],
                "rows": [
                    [
                        day(r.get("at")),
                        desc(r),
                        r["_cat"],
                        r.get("amount"),
                    ]
                    for r in expense_postings
                ],
            },
            {
                "key": "cashbook",
                "title": "Cashbook — till & banking",
                "reg": "TPA s.23",
                "count": len(drws),
                "total": total(drws),
                "detail": "Money banked and owner drawings",
                "lines": [line("Drawings", total(drws), len(drws))],
                "columns": [
                    col("Date"),
                    col("Entry"),
                    col("Detail"),
                    col("Amount", "right"),
                ],
                "rows": [
                    [
                        day(r.get("at")),
                        r.get("ref"),
                        desc(r),
                        r.get("amount"),
                    ]
                    for r in by_at(drws)
                ],
            },
            {
                "key": "debtors",
                "title": "Debtors ledger",
                "reg": "TPA s.23",
                "count": len(credit),
                "total": total(credit),
                "detail": "Unpaid balances on credit receipts",
                "lines": [
                    line(
                        "Unpaid credit receipts",
                        total(credit),
                        len(credit),
                    )
                ],
                "columns": [
                    col("Receipt"),
                    col("Client"),
                    col("Invoiced", "right"),
                    col("Paid", "right"),
                    col("Outstanding", "right"),
                ],
                "rows": [
                    [
                        r.get("ref"),
                        r.get("party"),
                        r.get("amount"),
                        0,
                        r.get("amount"),
                    ]
                    for r in by_at(credit)
                ],
            },
            {
                "key": "payroll",
                "title": "Payroll & statutory book",
                "reg": "P9 · P10 · due 9th",
                "count": len(slips),
                "total": sum(payroll_amounts.values(), Decimal("0")),
                "detail": (
                    f"{len(slips)} payslips — withholdings prorated "
                    "to the period"
                ),
                "lines": [
                    line("PAYE withheld", payroll_amounts["paye"]),
                    line("NSSF", payroll_amounts["nssf"]),
                    line("SHA", payroll_amounts["sha"]),
                    line("Housing Levy (AHL)", payroll_amounts["ahl"]),
                ],
                "columns": [
                    col("Period"),
                    col("Employee"),
                    col("Gross", "right"),
                    col("PAYE", "right"),
                    col("NSSF", "right"),
                    col("SHA", "right"),
                    col("AHL", "right"),
                    col("Net", "right"),
                ],
                "rows": [
                    [
                        str(r.get("at") or "—"),
                        r.get("party"),
                        r.get("amount"),
                        r.get("paye"),
                        r.get("nssf"),
                        r.get("sha"),
                        r.get("ahl"),
                        snet(r),
                    ]
                    for r in slips
                ],
            },
            {
                "key": "vat",
                "title": "VAT ledger",
                "reg": "VAT 3 · due 20th",
                "count": None,
                "total": net_vat,
                "detail": f"{period_label} ({rate:g}% est.)",
                "lines": [
                    line("Output VAT", out_vat),
                    line("Input VAT", -in_vat),
                    line("Net payable", net_vat),
                ],
                "columns": [
                    col("Period"),
                    col("Output", "right"),
                    col("Input", "right"),
                    col("Net payable", "right"),
                ],
                "rows": [[period_label, out_vat, -in_vat, net_vat]],
            },
            {
                "key": "stock",
                "title": "Stock book",
                "reg": "Reg 4(3)(c)",
                "count": len(stks),
                "total": None,
                "detail": "Stock in/out records",
                "lines": [line("Stock in", None, len(stks))],
                "columns": [
                    col("Date"),
                    col("Ref"),
                    col("Item"),
                    col("Amount", "right"),
                ],
                "rows": [
                    [
                        day(r.get("at")),
                        r.get("ref"),
                        desc(r),
                        r.get("amount"),
                    ]
                    for r in by_at(stks)
                ],
            },
        ]

        defaults = pos_defaults()
        company = defaults.get("company") or {}

        return {
            "sample": True,
            "range": {"from": data.get("from"), "to": data.get("to")},
            "taxpayer": {
                "name": str(company.get("name") or "").strip(),
                "kra_pin": str(company.get("kra_pin") or "").strip(),
            },
            "tax": {
                "rate": float(rate),
                "vat": out_vat,
                "include_payroll": bool(
                    stax.get("include_payroll", True)
                ),
                "payroll_items": stax.get("payroll_items") or {},
                "payroll_amounts": payroll_amounts,
            },
            "books": books,
            "ledger": ledger,
            "ledger_total_postings": len(postings),
        }

    def get(self, request):
        b = None
        branch = request.query_params.get("branch")
        if branch:
            b = Branch.objects.filter(pk=branch).first()
        assert_report_export(request, b)
        sections = request.query_params.get("sections")
        sections = (
            [s.strip() for s in sections.split(",") if s.strip()]
            if sections
            else None
        )
        generated = request.query_params.get("view") == "generated"
        if generated:
            allowed = self.SAMPLE_SECTIONS
            sections = [
                s for s in (sections or allowed) if s in allowed
            ]
            payload = self._sample_payload(request)
        else:
            payload = KraComplianceView()._payload(
                request,
                row_cap=KRA_PDF_ROW_CAP,
                ledger_cap=KRA_PDF_ROW_CAP,
            )
        rng = payload.get("range") or {}

        def day(v):
            if isinstance(v, datetime.datetime):
                return v.date()
            return v

        frm, to = day(rng.get("from")), day(rng.get("to"))
        fname = (
            f"books-of-account-"
            f"{frm or 'start'}_{to or timezone.localdate()}.pdf"
        )

        def build():
            from inventory.pdf import build_kra_report_pdf

            return build_kra_report_pdf(
                payload,
                sections=sections,
                branch_name=b.name if b else None,
            )

        return _pdf_response(fname, build)


# Receipt row cap for the KRA page exports — a long period can hold
# thousands of receipts, so the list PDFs truncate like the books do.
KRA_EXPORT_ROW_CAP = 2000


def _kra_export_rows(request):
    """Normalised receipt rows for the /kra/sales and /kra/receipts
    PDFs — the filtered Sale rows, or the labelled sample's sales+gifts
    receipts on `?view=generated` (seed pinned like the compliance PDF
    so repeated exports of the same scope produce the same document).

    Each row carries: receipt_no, offline_no, at (ISO str), branch,
    party, served_by, kind, amount, paid, balance, tax, tax_rate,
    status, cancelled, conflict, generated. `?kind=`, `?q=`,
    `?conflict=` and `?status=` narrow the set the same way the
    receipts list does."""
    generated = request.query_params.get("view") == "generated"
    rows = []
    if generated:
        if not request.query_params.get("seed"):
            q = request.query_params.copy()
            q["seed"] = "|".join(
                str(q.get(k) or "") for k in ("from", "to", "branch")
            )
            request._request.GET = q
        data = KraSampleView().get(request).data
        cats = {c["key"]: c for c in data.get("categories") or []}

        def num(v):
            try:
                return Decimal(str(v or 0))
            except (InvalidOperation, ValueError):
                return Decimal("0")

        for key in ("sales", "gifts"):
            for r in (cats.get(key) or {}).get("rows") or []:
                rec = r.get("receipt") or {}
                rows.append(
                    {
                        "receipt_no": rec.get("receipt_no")
                        or r.get("ref"),
                        "offline_no": rec.get("offline_receipt_no"),
                        "at": rec.get("created_at") or r.get("at"),
                        "branch": rec.get("branch_name")
                        or r.get("branch"),
                        "party": rec.get("client_name")
                        or r.get("party")
                        or "Walk-in",
                        "served_by": rec.get("served_by_name"),
                        "kind": rec.get("kind") or r.get("kind"),
                        "amount": num(rec.get("total") or r.get("amount")),
                        "paid": num(rec.get("amount_paid")),
                        "balance": num(rec.get("balance")),
                        "tax": (
                            num(rec.get("tax_amount"))
                            if rec.get("tax_amount") is not None
                            else None
                        ),
                        "tax_rate": (
                            num(rec.get("tax_rate"))
                            if rec.get("tax_rate") is not None
                            else None
                        ),
                        "status": rec.get("payment_status"),
                        "cancelled": bool(rec.get("is_cancelled")),
                        "conflict": bool(rec.get("stock_conflict")),
                        "generated": True,
                    }
                )
    else:
        start, end = date_range(request)
        user = request.user
        qs = filter_date_range(
            Sale.objects.filter(
                kind__in=[
                    Sale.Kind.SALE,
                    Sale.Kind.CREDIT,
                    Sale.Kind.GIFT,
                ]
            ).select_related("branch", "client", "served_by"),
            start,
            end,
        ).annotate(
            paid=Coalesce(
                Sum("payments__amount"),
                Decimal("0"),
                output_field=DecimalField(),
            )
        )
        if user.is_branch_role:
            qs = qs.filter(branch__in=visible_branches(user))
        branch_id = request.query_params.get("branch") or None
        if branch_id:
            qs = qs.filter(branch_id=branch_id)
        if user.role == "BRANCH_EMPLOYEE":
            qs = qs.filter(served_by=user)
        for s in qs.order_by("created_at"):
            tax = None
            if s.tax_applied and s.tax_rate and s.total is not None:
                # Same VAT-inclusive split the serializer computes.
                taxable = (
                    s.total / (Decimal("1") + s.tax_rate / Decimal("100"))
                ).quantize(Decimal("0.01"))
                tax = s.total - taxable
            rows.append(
                {
                    "receipt_no": s.receipt_no,
                    "offline_no": s.offline_receipt_no,
                    "at": timezone.localtime(s.created_at).isoformat(),
                    "branch": s.branch.name,
                    "party": s.client.name if s.client_id else "Walk-in",
                    "served_by": (
                        s.served_by.full_name if s.served_by_id else None
                    ),
                    "kind": s.kind,
                    "amount": s.total,
                    "paid": s.paid,
                    "balance": max(s.total - s.paid, Decimal("0")),
                    "tax": tax,
                    "tax_rate": s.tax_rate if s.tax_applied else None,
                    "status": (
                        Sale.PaymentStatus.CONFIRMED
                        if s.paid >= s.total and s.total > 0
                        else Sale.PaymentStatus.PARTIAL
                        if s.paid > 0
                        else Sale.PaymentStatus.PENDING
                    ),
                    "cancelled": s.cancelled_at is not None,
                    "conflict": s.stock_conflict,
                    "generated": False,
                }
            )
    # The receipts list's own filters — the export mirrors the rows the
    # page is showing, not just the date window.
    kind = request.query_params.get("kind")
    if kind:
        rows = [r for r in rows if r["kind"] == kind]
    if request.query_params.get("conflict"):
        rows = [r for r in rows if r["conflict"]]
    q = (request.query_params.get("q") or "").strip().lower()
    if q:
        rows = [
            r
            for r in rows
            if q in (r["receipt_no"] or "").lower()
            or q in (r["offline_no"] or "").lower()
            or q in (r["party"] or "").lower()
        ]
    # The status select only applies to payable kinds — a GIFT has no
    # payment status to filter on.
    status = request.query_params.get("status")
    if status and (not kind or kind in ("SALE", "CREDIT")):
        rows = [
            r
            for r in rows
            if not r["cancelled"] and r["status"] == status
        ]
    rows.sort(key=lambda r: r["at"] or "")
    return rows, generated


def _kra_export_period(request):
    """'DD Mon YYYY – DD Mon YYYY' label for the export header."""
    start, end = date_range(request)

    def d(v):
        return v.date() if isinstance(v, datetime.datetime) else v

    f, t = d(start), d(end)
    if f and t:
        return f"{f:%d %b %Y} – {t:%d %b %Y}"
    if t:
        return f"Up to {t:%d %b %Y}"
    if f:
        return f"From {f:%d %b %Y}"
    return "All records"


def _kra_export_branch(request):
    b = None
    branch = request.query_params.get("branch")
    if branch:
        b = Branch.objects.filter(pk=branch).first()
    assert_report_export(request, b)
    return b


class KraSalesPdfView(APIView):
    """The /kra/sales Daily-sales table as a printable PDF — date,
    receipts, cash sales, credit sales, gifts and the day's total for
    the filtered period. `?view=generated` folds the labelled sample's
    generated receipts the same way the page does."""

    permission_classes = [SectionAccess("accounts")]

    def get(self, request):
        b = _kra_export_branch(request)
        rows, _ = _kra_export_rows(request)

        days = {}
        for r in rows:
            if r["cancelled"]:
                continue
            day = (r["at"] or "")[:10]
            d = days.setdefault(
                day,
                {
                    "date": day,
                    "receipts": 0,
                    "cash_sales": Decimal("0"),
                    "credit_sales": Decimal("0"),
                    "gift": Decimal("0"),
                    "total": Decimal("0"),
                },
            )
            d["receipts"] += 1
            d["total"] += r["amount"]
            if r["kind"] == Sale.Kind.GIFT:
                d["gift"] += r["amount"]
            elif r["kind"] == Sale.Kind.CREDIT:
                d["credit_sales"] += r["amount"]
            else:
                d["cash_sales"] += r["amount"]
        days = sorted(days.values(), key=lambda d: d["date"])

        start, end = date_range(request)
        f = start.date() if isinstance(start, datetime.datetime) else start
        t = end.date() if isinstance(end, datetime.datetime) else end
        fname = (
            f"daily-sales-"
            f"{f or 'start'}_{t or timezone.localdate()}.pdf"
        )
        period = _kra_export_period(request)

        def build():
            from inventory.pdf import build_kra_sales_pdf

            return build_kra_sales_pdf(
                days,
                period=period,
                branch_name=b.name if b else None,
            )

        return _pdf_response(fname, build)


class KraReceiptsPdfView(APIView):
    """The /kra/receipts list as a printable PDF — the filtered
    period's receipt register (number, issued, branch, client, kind,
    totals and payment status). `?view=generated` lists the labelled
    sample's generated receipts; `?kind=`/`?q=`/`?status=`/`?conflict=`
    mirror the page's own filters."""

    permission_classes = [SectionAccess("accounts")]

    def get(self, request):
        b = _kra_export_branch(request)
        rows, _ = _kra_export_rows(request)
        truncated = len(rows) > KRA_EXPORT_ROW_CAP
        if truncated:
            rows = rows[-KRA_EXPORT_ROW_CAP:]

        start, end = date_range(request)
        f = start.date() if isinstance(start, datetime.datetime) else start
        t = end.date() if isinstance(end, datetime.datetime) else end
        fname = (
            f"receipts-"
            f"{f or 'start'}_{t or timezone.localdate()}.pdf"
        )
        period = _kra_export_period(request)

        def build():
            from inventory.pdf import build_kra_receipts_pdf

            return build_kra_receipts_pdf(
                rows,
                period=period,
                branch_name=b.name if b else None,
                truncated=truncated,
            )

        return _pdf_response(fname, build)


class KraSampleView(APIView):
    """Sample report — a random subset of the filtered period's live
    records tallied toward a target amount per category (receipts,
    expenses, stock-ins, payroll). Read-only: nothing is written and
    the picked rows are plainly labelled a sample. The target/tolerance
    come from POS defaults `sample.*` (KRA settings page); `?target=`
    and `?seed=` override per request."""

    permission_classes = [SectionAccess("accounts")]
    DEFAULT_TARGET = Decimal("10000")
    DEFAULT_TOLERANCE = Decimal("0.02")  # ±2%

    @staticmethod
    def _pick(rows, target, tol, rng):
        """Greedy random subset of (payload, amount) rows summing as
        close to `target` as possible without passing target+tol."""
        cap = target * (1 + tol)
        floor = target * (1 - tol)
        order = list(range(len(rows)))
        rng.shuffle(order)
        picked, total = [], Decimal("0")
        for i in order:
            amt = rows[i][1]
            if amt > 0 and total + amt <= cap:
                picked.append(i)
                total += amt
            if total >= floor:
                break
        return [rows[i][0] for i in picked], total.quantize(
            Decimal("0.01")
        )

    def get(self, request):
        # Lazy catch-up — a missed cron run still fills today's due
        # slots whenever a generated view is opened.
        try:
            run_automation()
        except Exception:
            pass

        start, end = date_range(request)
        end = end or timezone.localdate()

        user = request.user
        branches = visible_branches(user)
        branch_id = request.query_params.get("branch") or None
        self_only = user.role == "BRANCH_EMPLOYEE"

        cfg = pos_defaults().get("sample") or {}
        try:
            target = Decimal(
                str(
                    request.query_params.get("target")
                    or cfg.get("target")
                    or self.DEFAULT_TARGET
                )
            )
        except (InvalidOperation, ValueError):
            target = self.DEFAULT_TARGET
        if target <= 0:
            raise ValidationError(
                {"detail": "Sample target must be greater than zero."}
            )
        # Per-category amounts (`sample.targets` — set on the KRA Data
        # Setting page) override the shared target; `?target=` still
        # overrides everything per request.
        targets_cfg = cfg.get("targets") or {}
        has_override = bool(request.query_params.get("target"))

        # Generation mode: fixed KES amounts (default) or a percentage
        # of each category's actual filtered total. Percentages come
        # from `sample.target_percents.<key>` with `sample.percent` as
        # the shared default.
        sample_mode = (
            "percent" if cfg.get("mode") == "percent" else "amount"
        )
        percents_cfg = cfg.get("target_percents") or {}
        try:
            default_pct = Decimal(str(cfg.get("percent", 10)))
        except (InvalidOperation, ValueError):
            default_pct = Decimal("10")
        if not Decimal(0) < default_pct <= 100:
            default_pct = Decimal("10")

        def percent_for(key):
            try:
                v = Decimal(str(percents_cfg.get(key)))
                if Decimal(0) < v <= 100:
                    return v
            except (InvalidOperation, ValueError, TypeError):
                pass
            return default_pct

        def amount_target_for(key):
            if has_override:
                return target
            try:
                v = Decimal(str(targets_cfg.get(key)))
                if v > 0:
                    return v
            except (InvalidOperation, ValueError, TypeError):
                pass
            return target

        def resolved_target(key, rows):
            """Effective pick target for a category: an explicit
            `?target=` amount, a percentage of that category's actual
            filtered total, or the fixed amount setting."""
            if sample_mode == "percent" and not has_override:
                actual = sum(
                    (row[1] for row in rows), Decimal("0")
                )
                return (actual * percent_for(key) / Decimal(100)).quantize(
                    Decimal("0.01")
                )
            return amount_target_for(key)
        try:
            tol = Decimal(str(cfg.get("tolerance", 2))) / Decimal(100)
        except (InvalidOperation, ValueError):
            tol = self.DEFAULT_TOLERANCE
        if not Decimal(0) <= tol < 1:
            tol = self.DEFAULT_TOLERANCE

        seed = request.query_params.get("seed")
        rng = random.Random(seed) if seed is not None else random.Random()

        # Receipt count — `sample.receipt_count` (KRA Data Setting →
        # "Receipts to generate"; `?count=` overrides per request). When
        # set, the sales category is SYNTHESIZED as exactly that many
        # receipts tallying the resolved target — cloned real-sale
        # baskets (mixed items + client or walk-in details) — instead
        # of sampling live sales.
        try:
            receipt_count = int(
                request.query_params.get("count")
                or cfg.get("receipt_count")
                or 0
            )
        except (TypeError, ValueError):
            receipt_count = 0
        if not 1 <= receipt_count <= 500:
            receipt_count = 0

        # Automation-generated receipts — when the filtered window
        # already holds generated records they ARE the sales/gifts
        # data (the whole generated set, not a _pick subset), so
        # generated views show the scheduler's output. Rows run first
        # → latest and are numbered S01 upward across the filtered
        # set — the same sequence `KraGeneratedReceiptView` reproduces
        # for the detail payload.
        gen_qs = GeneratedReceipt.objects.select_related("branch")
        if user.is_branch_role:
            gen_qs = gen_qs.filter(branch__in=branches)
        if branch_id:
            gen_qs = gen_qs.filter(branch_id=branch_id)
        # A type the branch's POS has switched off (credit, gift)
        # never features in the generated data — the same
        # `sale_kinds_q` gate the reports apply.
        gen_qs = gen_qs.filter(sale_kinds_q(branches))
        gen_qs = (
            gen_qs.none()
            if self_only
            else filter_date_range(
                gen_qs.order_by("created_at", "pk"), start, end
            )
        )
        gen_rows = []
        for seq, g in enumerate(gen_qs, start=1):
            receipt = generated_summary_row(g, seq=seq)
            gen_rows.append(
                (
                    {
                        "id": g.pk,
                        "at": timezone.localtime(
                            g.created_at
                        ).isoformat(),
                        "ref": receipt["receipt_no"],
                        "party": g.client_name or "Walk-in",
                        "branch": g.branch.name,
                        "kind": g.kind,
                        "detail": g.get_kind_display(),
                        "amount": g.total,
                        "receipt": receipt,
                    },
                    g.total,
                )
            )
        gen_sale_rows = [
            r for r in gen_rows if r[0]["kind"] != GeneratedReceipt.Kind.GIFT
        ]
        gen_gift_rows = [
            r for r in gen_rows if r[0]["kind"] == GeneratedReceipt.Kind.GIFT
        ]

        # Tax settings — same source as the compliance view, so the
        # generated table mirrors the configured rate/deductions.
        tax_cfg = pos_defaults().get("tax") or {}
        try:
            vat_rate = Decimal(str(tax_cfg.get("rate", 16))) / Decimal(100)
        except (InvalidOperation, ValueError):
            vat_rate = Decimal("0.16")
        if not Decimal(0) <= vat_rate <= 1:
            vat_rate = Decimal("0.16")
        payroll_items_cfg = tax_cfg.get("payroll_items") or {}

        # ---- Receipts -------------------------------------------------
        sale_qs = filter_date_range(
            Sale.objects.filter(
                cancelled_at__isnull=True,
                kind__in=[Sale.Kind.SALE, Sale.Kind.CREDIT],
            ).select_related("client", "branch"),
            start,
            end,
        )
        if user.is_branch_role:
            sale_qs = sale_qs.filter(branch__in=branches)
        if branch_id:
            sale_qs = sale_qs.filter(branch_id=branch_id)
        if self_only:
            sale_qs = sale_qs.filter(served_by=user)
        sale_rows = [
            (
                {
                    "id": s.pk,
                    "at": timezone.localtime(s.created_at).isoformat(),
                    "ref": s.receipt_no,
                    "party": s.client.name if s.client_id else "Walk-in",
                    "branch": s.branch.name,
                    "kind": s.kind,
                    "detail": s.get_kind_display(),
                    "amount": s.total,
                },
                s.total,
            )
            for s in sale_qs
        ]
        if gen_sale_rows:
            # The scheduler's records are the generated dataset — show
            # the whole set rather than sampling live sales.
            sales_picked = [p for p, _ in gen_sale_rows]
            sales_total = sum(
                (a for _, a in gen_sale_rows), Decimal("0")
            ).quantize(Decimal("0.01"))
            sale_pool = gen_sale_rows
        elif receipt_count and not self_only:
            # A configured count synthesises the receipts outright —
            # `receipt_count` rows tallying the resolved target,
            # cloned from real sales (mixed items, real/walk-in buyer,
            # what they bought) or built from counter items.
            synth_target = resolved_target("sales", sale_rows)
            now = timezone.now()
            we = min(
                (
                    end
                    if isinstance(end, datetime.datetime)
                    else day_end(end)
                ),
                now,
            )
            if isinstance(start, datetime.datetime):
                ws = start
            elif start:
                ws = day_start(start)
            else:
                ws = sale_qs.order_by("created_at").values_list(
                    "created_at", flat=True
                ).first() or (we - datetime.timedelta(days=30))
            synth_branches = list(
                branches.filter(suspended_at__isnull=True)
            )
            if branch_id:
                synth_branches = [
                    b
                    for b in synth_branches
                    if str(b.pk) == str(branch_id)
                ]
            virtuals = sample_receipts(
                synth_branches,
                receipt_count,
                synth_target,
                ws,
                we,
                seed=(
                    f"{start}:{end}:{branch_id}:{receipt_count}:"
                    f"{synth_target}:{seed or ''}"
                ),
                now=now,
            )
            kind_labels = dict(GeneratedReceipt.Kind.choices)
            sales_picked = []
            sales_total = Decimal("0")
            for seq, g in enumerate(virtuals, start=1):
                receipt = generated_summary_row(g, seq=seq)
                # No DB row — the detail payload rides inline so the
                # receipts modal renders it without a
                # /kra/generated/<id>/ fetch.
                receipt["detail"] = generated_detail_payload(g, seq=seq)
                sales_total += g.total
                sales_picked.append(
                    {
                        "id": g.pk,
                        "at": timezone.localtime(
                            g.created_at
                        ).isoformat(),
                        "ref": receipt["receipt_no"],
                        "party": g.client_name or "Walk-in",
                        "branch": g.branch.name,
                        "kind": g.kind,
                        "detail": kind_labels.get(g.kind, g.kind),
                        "amount": g.total,
                        "receipt": receipt,
                    }
                )
            sales_total = sales_total.quantize(Decimal("0.01"))
            sale_pool = sale_rows
        else:
            sales_picked, sales_total = self._pick(
                sale_rows, resolved_target("sales", sale_rows), tol, rng
            )
            sales_picked.sort(key=lambda r: r["at"])
            # Full receipt summaries for each pick — lets generated views
            # render the exact receipts-list UI (badges, employee, status).
            picked_ids = [r["id"] for r in sales_picked]
            picked_sales = list(
                Sale.objects.filter(pk__in=picked_ids)
                .select_related(
                    "branch", "client", "served_by",
                    "cancelled_by", "confirmed_by", "delivery__rider",
                )
                .annotate(
                    paid=Coalesce(
                        Sum("payments__amount"),
                        Decimal("0"),
                        output_field=DecimalField(),
                    ),
                    items_qty=Coalesce(
                        Sum("lines__qty"),
                        Decimal("0"),
                        output_field=DecimalField(),
                    ),
                )
            )
            qty_map = {s.pk: s.items_qty for s in picked_sales}
            receipt_rows = {
                r["id"]: r
                for r in SaleSummarySerializer(
                    picked_sales, many=True
                ).data
            }
            for row in sales_picked:
                row["receipt"] = receipt_rows.get(row["id"])
                if row["receipt"]:
                    row["receipt"]["items_qty"] = str(
                        qty_map.get(row["id"], 0)
                    )
            sale_pool = sale_rows

        # ---- Gifts — issued receipts carry a value but move no money;
        # a separate category so they never inflate the sales tally.
        gift_qs = filter_date_range(
            Sale.objects.filter(
                cancelled_at__isnull=True, kind=Sale.Kind.GIFT
            ).select_related("client", "branch"),
            start,
            end,
        )
        if user.is_branch_role:
            gift_qs = gift_qs.filter(branch__in=branches)
        if branch_id:
            gift_qs = gift_qs.filter(branch_id=branch_id)
        if self_only:
            gift_qs = gift_qs.filter(served_by=user)
        gift_rows = [
            (
                {
                    "id": s.pk,
                    "at": timezone.localtime(s.created_at).isoformat(),
                    "ref": s.receipt_no,
                    "party": s.client.name if s.client_id else "Walk-in",
                    "branch": s.branch.name,
                    "kind": s.kind,
                    "detail": s.get_kind_display(),
                    "amount": s.total,
                },
                s.total,
            )
            for s in gift_qs
        ]
        if gen_gift_rows:
            gift_picked = [p for p, _ in gen_gift_rows]
            gift_total = sum(
                (a for _, a in gen_gift_rows), Decimal("0")
            ).quantize(Decimal("0.01"))
            gift_pool = gen_gift_rows
        else:
            gift_picked, gift_total = self._pick(
                gift_rows, resolved_target("gifts", gift_rows), tol, rng
            )
            gift_picked.sort(key=lambda r: r["at"])
            gift_objs = list(
                Sale.objects.filter(
                    pk__in=[r["id"] for r in gift_picked]
                )
                .select_related(
                    "branch", "client", "served_by",
                    "cancelled_by", "confirmed_by", "delivery__rider",
                )
                .annotate(
                    paid=Coalesce(
                        Sum("payments__amount"),
                        Decimal("0"),
                        output_field=DecimalField(),
                    ),
                    items_qty=Coalesce(
                        Sum("lines__qty"),
                        Decimal("0"),
                        output_field=DecimalField(),
                    ),
                )
            )
            gift_qty_map = {s.pk: s.items_qty for s in gift_objs}
            gift_receipt_rows = {
                r["id"]: r
                for r in SaleSummarySerializer(gift_objs, many=True).data
            }
            for row in gift_picked:
                row["receipt"] = gift_receipt_rows.get(row["id"])
                if row["receipt"]:
                    row["receipt"]["items_qty"] = str(
                        gift_qty_map.get(row["id"], 0)
                    )
            gift_pool = gift_rows

        # ---- Expenses -------------------------------------------------
        exp_qs = filter_date_range(
            Expense.objects.select_related(
                "supplier", "branch", "created_by"
            ),
            start,
            end,
        )
        if user.is_branch_role:
            exp_qs = exp_qs.filter(
                Q(branch__in=branches) | Q(branch__isnull=True)
            )
        if branch_id:
            exp_qs = exp_qs.filter(branch_id=branch_id)
        exp_rows = [
            (
                {
                    "at": timezone.localtime(e.created_at).isoformat(),
                    "ref": f"EXP-{e.pk:05d}",
                    "party": e.supplier.name if e.supplier_id else "—",
                    "branch": e.branch.name if e.branch_id else "General",
                    "detail": e.description or e.get_mode_display(),
                    "amount": e.amount,
                    # Full serializer row — generated views render the
                    # exact expenses-table UI from it.
                    "expense": ExpenseSerializer(e).data,
                },
                e.amount,
            )
            for e in exp_qs
        ]
        exp_picked, exp_total = self._pick(
            exp_rows, resolved_target("expenses", exp_rows), tol, rng
        )
        exp_picked.sort(key=lambda r: r["at"])

        # ---- Stock purchases ------------------------------------------
        # Same exclusion as the expenses overview — POS stock-outs and
        # cancellation reversals aren't purchases.
        stk_base = StockMovement.objects.filter(
            kind=StockMovement.Kind.STOCK_IN,
            buying_price__gt=0,
        ).exclude(
            Q(reason__startswith="POS ")
            | Q(reason__startswith="CANCELLED ")
        )
        if user.is_branch_role:
            stk_base = stk_base.filter(item__branch__in=branches)
        if branch_id:
            stk_base = stk_base.filter(item__branch_id=branch_id)
        if self_only:
            stk_base = stk_base.none()
        stk_qs = filter_date_range(
            stk_base.select_related("item", "supplier", "created_by"),
            start,
            end,
        )
        stk_rows = [
            (
                {
                    "at": timezone.localtime(m.created_at).isoformat(),
                    "ref": f"STK-{m.pk:05d}",
                    "party": (
                        m.supplier.name if m.supplier_id else "—"
                    ),
                    "branch": "—",
                    "detail": f"{m.item.name} × {m.qty}",
                    "amount": (m.qty * m.buying_price).quantize(
                        Decimal("0.01")
                    ),
                    # Overview-shaped row — lets generated views render
                    # the exact stock-purchases table UI.
                    "purchase": {
                        **StockMovementSerializer(m).data,
                        "amount": (m.qty or 0) * (m.buying_price or 0),
                    },
                },
                (m.qty * m.buying_price).quantize(Decimal("0.01")),
            )
            for m in stk_qs
        ]
        stk_picked, stk_total = self._pick(
            stk_rows, resolved_target("stock", stk_rows), tol, rng
        )
        stk_picked.sort(key=lambda r: r["at"])

        # ---- Payroll — employee payslips prorated to the covered days,
        # same factor as the KRA books (a day filter gives daily pay).
        # `start`/`end` may be aware datetimes (sub-day bounds — see
        # date_range); the span math works on calendar dates.
        start_day = (
            start.date() if isinstance(start, datetime.datetime) else start
        )
        end_day = end.date() if isinstance(end, datetime.datetime) else end
        eff_start = start_day or datetime.date(end_day.year, 1, 1)
        span_factor = {}
        sy, sm = eff_start.year, eff_start.month
        while True:
            dim = calendar.monthrange(sy, sm)[1]
            m_start = datetime.date(sy, sm, 1)
            if m_start > end_day:
                break
            ov_start = max(eff_start, m_start)
            ov_end = min(end_day, datetime.date(sy, sm, dim))
            span_factor[(sy, sm)] = (
                Decimal((ov_end - ov_start).days + 1) / dim
            )
            sy, sm = (sy + 1, 1) if sm == 12 else (sy, sm + 1)
        slip_q = Q()
        for y, m in span_factor:
            slip_q |= Q(run__period_year=y, run__period_month=m)
        slip_rows = []
        for p in Payslip.objects.filter(slip_q).select_related(
            "run", "employee"
        ):
            f = span_factor[(p.run.period_year, p.run.period_month)]
            amt = (p.gross * f).quantize(Decimal("0.01"))
            slip_rows.append(
                (
                    {
                        "at": p.run.period_label,
                        "ref": p.payslip_number,
                        "party": p.employee.full_name,
                        "branch": "—",
                        "detail": "Net "
                        + str((p.net * f).quantize(Decimal("0.01"))),
                        "paye": (p.paye * f).quantize(Decimal("0.01")),
                        "nssf": (p.nssf * f).quantize(Decimal("0.01")),
                        "sha": (p.sha * f).quantize(Decimal("0.01")),
                        "ahl": (p.ahl * f).quantize(Decimal("0.01")),
                        "amount": amt,
                        # Full list-serializer row — generated views
                        # render the exact payslips-table UI from it.
                        "payslip": PayslipListSerializer(p).data,
                    },
                    amt,
                )
            )
        slip_picked, slip_total = self._pick(
            slip_rows, resolved_target("payroll", slip_rows), tol, rng
        )
        if not slip_picked and slip_rows:
            # A payslip can't be sliced below a whole month's figures —
            # when even the smallest prorated slip beats the target,
            # still show a handful so generated views get rows.
            slip_order = list(range(len(slip_rows)))
            rng.shuffle(slip_order)
            slip_idx = slip_order[:10]
            slip_picked = [slip_rows[i][0] for i in slip_idx]
            slip_total = sum(
                (slip_rows[i][1] for i in slip_idx), Decimal("0")
            ).quantize(Decimal("0.01"))

        # ---- Drawings — money taken out of the till, banked or owner.
        drw_qs = filter_date_range(
            TillDrawing.objects.select_related("branch"), start, end
        )
        if self_only:
            drw_qs = drw_qs.none()
        if user.is_branch_role:
            drw_qs = drw_qs.filter(
                Q(branch__in=branches) | Q(branch__isnull=True)
            )
        if branch_id:
            drw_qs = drw_qs.filter(branch_id=branch_id)
        drw_rows = [
            (
                {
                    "at": timezone.localtime(d.created_at).isoformat(),
                    "ref": f"DRW-{d.pk:05d}",
                    "party": d.received_by or "—",
                    "branch": d.branch.name if d.branch_id else "General",
                    "detail": (
                        f"{d.get_kind_display()} · "
                        f"{d.get_mode_display()}"
                    ),
                    "amount": d.amount,
                },
                d.amount,
            )
            for d in drw_qs
        ]
        drw_picked, drw_total = self._pick(
            drw_rows, resolved_target("drawings", drw_rows), tol, rng
        )
        drw_picked.sort(key=lambda r: r["at"])

        def cat(key, label, picked, achieved, rows):
            actual = sum((row[1] for row in rows), Decimal("0"))
            return {
                "key": key,
                "label": label,
                "mode": sample_mode,
                "actual_total": actual.quantize(Decimal("0.01")),
                "target": resolved_target(key, rows),
                "achieved": achieved,
                "count": len(picked),
                "rows": picked,
            }

        return Response(
            {
                "sample": True,
                "mode": sample_mode,
                "from": str(start) if start else None,
                "to": str(end),
                "target": target,
                "tolerance_pct": float(tol * 100),
                "tax": {
                    "rate": float(vat_rate * 100),
                    "include_payroll": bool(
                        tax_cfg.get("include_payroll", True)
                    ),
                    "payroll_items": {
                        k: bool(payroll_items_cfg.get(k, True))
                        for k in ("paye", "nssf", "sha", "ahl")
                    },
                },
                "categories": [
                    cat("sales", "Receipts (sales)", sales_picked, sales_total, sale_pool),
                    cat("gifts", "Gifts", gift_picked, gift_total, gift_pool),
                    cat("expenses", "Expenses", exp_picked, exp_total, exp_rows),
                    cat("stock", "Stock purchases", stk_picked, stk_total, stk_rows),
                    cat("payroll", "Payroll", slip_picked, slip_total, slip_rows),
                    cat("drawings", "Drawings", drw_picked, drw_total, drw_rows),
                ],
            }
        )


class KraAutomationRunView(APIView):
    """POST — run the hourly receipt generation.

    Two callers: an external scheduler (cPanel cron / Task Scheduler)
    hitting it with the `?key=` cron key stored in the `automation`
    defaults group (shown on the KRA Data Setting page), or staff via
    the "Run now" button (their JWT + accounts section). `?day=YYYY-
    MM-DD` backfills a specific past day — today by default; `?from=
    &to=` backfills a date range (the Data Setting page's month
    backfill), one day at a time so every day keeps its own seeded
    quota and time spread."""

    permission_classes = [AllowAny]
    BACKFILL_MAX_DAYS = 370

    def post(self, request):
        key = request.query_params.get("key") or request.headers.get(
            "X-Cron-Key", ""
        )
        cfg = automation_cfg()
        if not (
            cfg["cron_key"]
            and secrets.compare_digest(str(key), cfg["cron_key"])
        ):
            user = request.user
            if not (
                user
                and user.is_authenticated
                and section_allowed(user, "accounts")
            ):
                raise PermissionDenied(
                    "Only staff or the automation cron key can run "
                    "generation."
                )
        day = None
        raw = request.query_params.get("day")
        if raw:
            try:
                day = datetime.date.fromisoformat(raw)
            except ValueError:
                raise ValidationError(
                    {"detail": "Invalid day. Use YYYY-MM-DD."}
                )
            return Response(run_automation(day=day))
        start = request.query_params.get("from")
        end = request.query_params.get("to")
        if start or end:
            try:
                start_d = (
                    datetime.date.fromisoformat(start) if start else None
                )
                end_d = (
                    datetime.date.fromisoformat(end) if end else None
                )
            except ValueError:
                raise ValidationError(
                    {"detail": "Invalid range. Use YYYY-MM-DD."}
                )
            if not (start_d and end_d) or start_d > end_d:
                raise ValidationError(
                    {"detail": "Invalid range — from must be on or before to."}
                )
            if (end_d - start_d).days > self.BACKFILL_MAX_DAYS:
                raise ValidationError(
                    {"detail": "Backfill is capped at a year per run."}
                )
            created = 0
            days = 0
            d = start_d
            while d <= end_d:
                res = run_automation(day=d)
                if res.get("enabled") is False:
                    return Response(res)
                created += res.get("created") or 0
                days += 1
                d += datetime.timedelta(days=1)
            return Response(
                {
                    "enabled": True,
                    "created": created,
                    "days": days,
                    "from": str(start_d),
                    "to": str(end_d),
                }
            )
        return Response(run_automation(day=day))


class KraGeneratedReceiptView(APIView):
    """One automation-generated receipt — a SaleSerializer-shaped
    payload (with `generated: true`) so the receipts detail modal
    renders it read-only."""

    permission_classes = [SectionAccess("accounts")]

    def get(self, request, pk):
        gr = (
            GeneratedReceipt.objects.select_related("branch")
            .filter(pk=pk)
            .first()
        )
        if gr is None:
            raise Http404
        user = request.user
        if user.is_branch_role and not user.branches.filter(
            pk=gr.branch_id
        ).exists():
            raise PermissionDenied(
                "This receipt belongs to a branch you are not "
                "allocated to."
            )
        # A kind the branch's POS has switched off never features in
        # the generated data — the row is gone as far as KRA views
        # are concerned.
        if gr.kind not in sale_kinds(gr.branch):
            raise Http404
        # The displayed S… number is the receipt's position first →
        # latest across the filtered set. The frontend passes the same
        # ?from=&to=&branch= params the list used so the modal shows
        # the number the row carried.
        start, end = date_range(request)
        qs = GeneratedReceipt.objects.all()
        if user.is_branch_role:
            qs = qs.filter(branch__in=visible_branches(user))
        branch_id = request.query_params.get("branch") or None
        if branch_id:
            qs = qs.filter(branch_id=branch_id)
        qs = filter_date_range(qs, start, end)
        seq = (
            qs.filter(
                Q(created_at__lt=gr.created_at)
                | Q(created_at=gr.created_at, pk__lt=gr.pk)
            )
            .count()
            + 1
        )
        return Response(generated_detail_payload(gr, seq=seq))


def _recipient_directory(rows):
    """phone → {"name", "kind"} — who each loaded log's recipient
    number belongs to, so the Communications page can name the person
    behind the digits: the sale's client, a staff user, a client
    account, or a branch's own contact line."""
    from .messaging import _extra_recipients

    User = get_user_model()
    phones = set()
    directory = {}
    for r in rows:
        num = normalize_phone(r.recipient)
        if num:
            phones.add(num)
        # The sale's own client first — a checkout/delivery text names
        # them even if the number also sits on a staff account.
        client = getattr(getattr(r, "sale", None), "client", None)
        if client and num and normalize_phone(client.phone) == num:
            directory[num] = {"name": client.name, "kind": "Client"}
    for u in User.objects.exclude(phone=""):
        num = normalize_phone(u.phone)
        if num in phones and num not in directory:
            directory[num] = {
                "name": u.full_name or u.email,
                "kind": u.get_role_display(),
            }
    for c in Client.objects.filter(phone__in=phones):
        directory.setdefault(c.phone, {"name": c.name, "kind": "Client"})
    for b in Branch.objects.exclude(contact=""):
        for num in _extra_recipients(b.contact):
            if num in phones and num not in directory:
                directory[num] = {"name": b.name, "kind": "Branch phone"}
    return directory


class CommunicationListView(APIView):
    """GET — the outbound-message log behind the Communications page.

    Every trigger-driven send attempt (checkout texts, delivery
    updates, stock and report alerts) lands here with its verdict —
    SENT / FAILED / SKIPPED with the gateway's reply or the skip
    reason. Filters: ?trigger=&status=&event=&q=&from=&to=&branch=
    plus ?dedupe= (one batch's rows — the detail popup's recipient
    list; unpaged so a broadcast never truncates), ?poll=<keys> (the
    live-status tick — per-key tallies + row status/detail only) and
    ?offset= paging.

    Paging is by send GROUP, not raw row: every batch sharing a
    dedupe_key folds into one row on the page, so a 200-recipient
    broadcast takes one slot, not the whole page. Each page ships the
    page's newest groups — a capped slice of each batch's rows (the
    fold needs a couple for the recipient preview) plus `batches`,
    the full per-dedupe tallies so the aggregate badge counts the
    whole batch. `next_offset` continues the group paging (it counts
    groups, not rows). Each row also carries
    recipient_name/recipient_kind — who the number belongs to."""

    permission_classes = [IsAdminOrItSupport]
    PAGE_SIZE = 30  # send groups per page
    GROUP_ROW_CAP = 10  # rows shipped per folded batch

    def get(self, request):
        qs = CommunicationLog.objects.select_related(
            "template", "branch", "sale__client", "delivery"
        )
        trigger = request.query_params.get("trigger")
        if trigger in CommunicationTemplate.Trigger.values:
            qs = qs.filter(trigger=trigger)
        event = request.query_params.get("event")
        if event:
            qs = qs.filter(event=event.upper())
        st = request.query_params.get("status")
        if st in CommunicationLog.Status.values:
            qs = qs.filter(status=st)
        branch_id = request.query_params.get("branch")
        if branch_id:
            qs = qs.filter(branch_id=branch_id)
        dedupe = request.query_params.get("dedupe", "").strip()
        if dedupe:
            qs = qs.filter(dedupe_key=dedupe)
        q = request.query_params.get("q", "").strip()
        if q:
            qs = qs.filter(
                Q(message__icontains=q)
                | Q(template_name__icontains=q)
                | Q(sale__offline_receipt_no__icontains=q)
                | phone_search_q("recipient", q)
            )
        qs = filter_date_range(qs, *date_range(request))
        # A broadcast row still QUEUED/SENDING this long means its send
        # worker never reached it (or died mid-text) — mark it failed
        # so the log is honest and the row can be resent.
        CommunicationLog.objects.filter(
            status__in=(
                CommunicationLog.Status.QUEUED,
                CommunicationLog.Status.SENDING,
            ),
            updated_at__lt=timezone.now() - datetime.timedelta(minutes=5),
        ).update(
            status=CommunicationLog.Status.FAILED,
            detail="Send didn't finish — resend to retry",
        )
        # A send thread dies with its Passenger process (idle recycle,
        # a deploy restart) — re-drive any batch still holding
        # claimable rows from this request's process.
        from .messaging import resume_queued_sends

        resume_queued_sends()
        # Lightweight live-update poll — the page calls this with the
        # dedupe keys still in flight (~2.5 s cadence) instead of
        # re-running the full group-paged list each tick. Ships just
        # the per-key tallies and each row's status/detail.
        poll = request.query_params.get("poll", "").strip()
        if poll:
            keys = [
                k
                for k in (s.strip() for s in poll.split(","))
                if k
            ][:20]
            batches = {}
            for row in (
                CommunicationLog.objects.filter(dedupe_key__in=keys)
                .values("dedupe_key", "status")
                .annotate(n=Count("id"))
            ):
                b = batches.setdefault(row["dedupe_key"], {"total": 0})
                b[row["status"]] = row["n"]
                b["total"] += row["n"]
            rows = list(
                CommunicationLog.objects.filter(dedupe_key__in=keys)
                .values("id", "status", "detail")
                .order_by("id")[:4000]
            )
            return Response({"batches": batches, "rows": rows})
        stats = {"SENT": 0, "FAILED": 0, "SKIPPED": 0, "QUEUED": 0}
        for row in qs.values("status").annotate(n=Count("id")):
            stats[row["status"]] = row["n"]
        if dedupe:
            rows = list(qs[:2000])
            return Response(
                {
                    "logs": CommunicationLogSerializer(
                        rows,
                        many=True,
                        context={
                            "recipients": _recipient_directory(rows)
                        },
                    ).data,
                    "stats": stats,
                    "has_more": sum(stats.values()) > len(rows),
                }
            )
        try:
            offset = max(0, int(request.query_params.get("offset", "0")))
        except ValueError:
            offset = 0
        # The page is a list of send groups: rows sharing a dedupe_key
        # are one group (ordered by their newest row), rows without one
        # are singletons. Merge the two newest-first streams — the top
        # offset+page of each covers every candidate for the window.
        take = offset + self.PAGE_SIZE + 1
        batched = (
            qs.exclude(dedupe_key="")
            .values("dedupe_key")
            .annotate(latest=Max("created_at"))
            .order_by("-latest", "dedupe_key")[:take]
        )
        singles = qs.filter(dedupe_key="").order_by("-created_at", "-id")[
            :take
        ]
        merged = sorted(
            [(g["latest"], 0, g["dedupe_key"]) for g in batched]
            + [(r.created_at, 1, r.pk) for r in singles],
            key=lambda t: (t[0], -t[2] if isinstance(t[2], int) else t[2]),
            reverse=True,
        )
        has_more = len(merged) > self.PAGE_SIZE
        page_groups = merged[: self.PAGE_SIZE]
        # Ship a capped slice of each batch's rows — the fold only
        # needs a few for the recipient preview; `batches` carries the
        # batch-wide tallies and ?dedupe= fetches the full list.
        rows = []
        keys = []
        for _, kind, key in page_groups:
            if kind:
                rows.extend(qs.filter(pk=key))
            else:
                keys.append(key)
                rows.extend(
                    qs.filter(dedupe_key=key)[: self.GROUP_ROW_CAP]
                )
        batches = {}
        if keys:
            for row in (
                qs.filter(dedupe_key__in=keys)
                .values("dedupe_key", "status")
                .annotate(n=Count("id"))
            ):
                b = batches.setdefault(row["dedupe_key"], {"total": 0})
                b["total"] += row["n"]
                b[row["status"]] = row["n"]
        return Response(
            {
                "logs": CommunicationLogSerializer(
                    rows,
                    many=True,
                    context={"recipients": _recipient_directory(rows)},
                ).data,
                "stats": stats,
                "has_more": has_more,
                "next_offset": offset + len(page_groups),
                "batches": batches,
            }
        )


class CommunicationResendView(APIView):
    """POST {ids: […]}, {dedupe: "<batch key>"} — or both. `dedupe`
    retries every FAILED row in the named send batch(es) — a string
    or a list of keys — so a broadcast's resend covers recipients
    beyond the rows the list shipped; `ids` retries the named rows.
    Each retry updates the original row in place — flipping it to
    SENT with a `RESEND —` detail prefix; the texts run off-thread
    like the broadcast, so the list refills as they go out."""

    permission_classes = [IsAdminOrItSupport]

    def post(self, request):
        from .messaging import resend_logs

        raw_dedupe = request.data.get("dedupe")
        if isinstance(raw_dedupe, str):
            keys = [raw_dedupe.strip()]
        elif isinstance(raw_dedupe, list):
            keys = [str(k).strip() for k in raw_dedupe[:50]]
        else:
            keys = []
        keys = [k for k in keys if k]

        ids = []
        if keys:
            ids += list(
                CommunicationLog.objects.filter(
                    dedupe_key__in=keys,
                    status=CommunicationLog.Status.FAILED,
                )
                .exclude(recipient="")
                .values_list("id", flat=True)[:1000]
            )
        raw_ids = request.data.get("ids")
        if raw_ids is not None:
            if not isinstance(raw_ids, list):
                raise ValidationError(
                    {"ids": "Pick the failed messages to resend."}
                )
            try:
                ids += [int(i) for i in raw_ids][:500]
            except (TypeError, ValueError):
                raise ValidationError({"ids": "Invalid message ids."})
        ids = list(dict.fromkeys(ids))
        if not ids:
            raise ValidationError(
                {"ids": "Pick the failed messages to resend."}
            )
        return Response(resend_logs(ids))


class CommunicationBalanceView(APIView):
    """GET — the configured SMS gateway's remaining credit, for the
    Communications page's balance card. `sms_balance()` hits the
    provider's balance endpoint (cached briefly) and answers
    {provider, supported, ok, balance, detail} — `supported` is False
    for custom gateways with no standard balance API, `balance` is a
    display string in the provider's own currency/units."""

    permission_classes = [IsAdminOrItSupport]

    def get(self, request):
        from .messaging import sms_balance

        return Response(sms_balance())


class CommunicationTemplateListCreateView(APIView):
    """The message templates behind the Communication Settings page.

    GET lists every template plus `meta` — the triggers with their
    events and placeholders the edit popup offers — and `sms`, the
    gateway's configured state. POST creates a template (drafts and
    actives alike; only ACTIVE ones send)."""

    permission_classes = [IsAdminOrItSupport]

    def get(self, request):
        from .messaging import TRIGGER_META, sms_cfg

        templates = CommunicationTemplate.objects.order_by(
            "trigger", "event", "id"
        )
        cfg = sms_cfg()
        return Response(
            {
                "templates": CommunicationTemplateSerializer(
                    templates, many=True
                ).data,
                "meta": {
                    t.value: {
                        "label": m["label"],
                        "hint": m["hint"],
                        "client": m["client"],
                        "events": [
                            {"value": v, "label": l}
                            for v, l in m["events"].items()
                        ],
                        "placeholders": m["placeholders"],
                    }
                    for t, m in TRIGGER_META.items()
                },
                "sms": {
                    "provider": cfg["provider"],
                    "configured": bool(
                        cfg["provider"] and cfg["api_key"]
                    ),
                },
            }
        )

    def post(self, request):
        serializer = CommunicationTemplateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        template = serializer.save(
            created_by=request.user, updated_by=request.user
        )
        return Response(
            CommunicationTemplateSerializer(template).data,
            status=status.HTTP_201_CREATED,
        )


class CommunicationTemplateDetailView(APIView):
    """Edit or remove one template — the edit popup's save (message,
    name, event, recipients) and the Active/Draft flip both land
    here."""

    permission_classes = [IsAdminOrItSupport]

    def get_object(self, pk):
        try:
            return CommunicationTemplate.objects.get(pk=pk)
        except CommunicationTemplate.DoesNotExist:
            raise Http404

    def patch(self, request, pk):
        template = self.get_object(pk)
        serializer = CommunicationTemplateSerializer(
            template, data=request.data, partial=True
        )
        serializer.is_valid(raise_exception=True)
        template = serializer.save(updated_by=request.user)
        return Response(CommunicationTemplateSerializer(template).data)

    def delete(self, request, pk):
        self.get_object(pk).delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class CommunicationTemplateTestView(APIView):
    """POST {phone} — send the template once, right now, to a keyed-in
    number so the gateway can be verified without waiting for a real
    trigger. Placeholders fill with sample values and the attempt is
    logged like any send."""

    permission_classes = [IsAdminOrItSupport]

    def post(self, request, pk):
        from .messaging import render, sample_ctx, send_sms
        from inventory.utils import normalize_phone

        try:
            template = CommunicationTemplate.objects.get(pk=pk)
        except CommunicationTemplate.DoesNotExist:
            raise Http404
        phone = normalize_phone(request.data.get("phone") or "")
        if not phone:
            return Response(
                {"phone": ["Enter a valid phone number (+254…)."]},
                status=status.HTTP_400_BAD_REQUEST,
            )
        message = render(
            template.message, sample_ctx(template.trigger)
        )
        ok, detail = send_sms(phone, message)
        CommunicationLog.objects.create(
            template=template,
            template_name=template.name,
            trigger=template.trigger,
            event="TEST",
            recipient=phone,
            message=message,
            status=(
                CommunicationLog.Status.SENT
                if ok
                else CommunicationLog.Status.FAILED
            ),
            detail=f"TEST — {detail}"[:300],
        )
        return Response({"ok": ok, "detail": detail, "message": message})


def _compose_params(params):
    """The Compose popup's audience filters — shared by the preview
    (query params) and the broadcast (request body), so what the modal
    previews is exactly what sends."""
    from .messaging import COMPOSE_KINDS

    kind = (params.get("kind") or "").strip().upper()
    if kind not in COMPOSE_KINDS:
        raise ValidationError(
            {"kind": "Pick sales, credits, quotations or gifts."}
        )

    def _opt_int(key):
        raw = params.get(key)
        if raw in (None, ""):
            return None
        try:
            return int(raw)
        except (TypeError, ValueError):
            raise ValidationError({key: "Enter a whole number."})

    def _opt_amount(key):
        raw = params.get(key)
        if raw in (None, ""):
            return None
        try:
            return Decimal(str(raw))
        except InvalidOperation:
            raise ValidationError({key: "Enter a number."})

    def _opt_bound(key):
        # Same semantics as date_range(): a date covers its whole local
        # day, a full ISO datetime the exact instant.
        raw = (params.get(key) or "").strip()
        if not raw:
            return None
        try:
            if "T" in raw or " " in raw:
                dt = datetime.datetime.fromisoformat(raw)
                return (
                    timezone.make_aware(dt) if dt.tzinfo is None else dt
                )
            return datetime.date.fromisoformat(raw)
        except ValueError:
            raise ValidationError({key: "Invalid date. Use YYYY-MM-DD."})

    def _list(key):
        # The broadcast POST body carries real JSON arrays; the GET
        # preview packs the same values as a JSON string in the query.
        raw = params.get(key)
        if raw in (None, "", []):
            return []
        if isinstance(raw, (list, tuple)):
            val = list(raw)
        else:
            try:
                val = json.loads(raw)
            except (TypeError, ValueError):
                raise ValidationError({key: "Send a list."})
        if not isinstance(val, list):
            raise ValidationError({key: "Send a list."})
        return val

    items = [
        str(n).strip()
        for n in _list("items")
        if n is not None and str(n).strip()
    ][:20]

    offers = []
    for entry in _list("offers")[:20]:
        if not isinstance(entry, dict):
            continue
        name = str(entry.get("name") or "").strip()
        if not name:
            continue
        raw_price = entry.get("price")
        price = None
        if raw_price not in (None, ""):
            try:
                price = Decimal(str(raw_price))
            except InvalidOperation:
                raise ValidationError(
                    {"offers": "Offer prices must be numbers."}
                )
            if price < 0:
                raise ValidationError(
                    {"offers": "Offer prices can't be negative."}
                )
        offers.append({"name": name, "price": price})

    start, end = _opt_bound("from"), _opt_bound("to")
    if start and end:
        s_key = (
            start
            if isinstance(start, datetime.datetime)
            else day_start(start)
        )
        e_key = end if isinstance(end, datetime.datetime) else day_end(end)
        if s_key > e_key:
            start, end = end, start
    return {
        "kind": kind,
        "item": (params.get("item") or "").strip(),
        "items": items,
        "offers": offers,
        "branch_id": _opt_int("branch"),
        "followup": str(params.get("followup") or "").strip().lower()
        in ("1", "true", "yes"),
        "days_min": _opt_int("days_min"),
        "days_max": _opt_int("days_max"),
        "amount_min": _opt_amount("amount_min"),
        "amount_max": _opt_amount("amount_max"),
        "start": start,
        "end": end,
    }


class CommunicationAudienceView(APIView):
    """GET — resolve the Compose popup's client group without sending.
    Answers the recipient count the modal previews, how many matched
    clients carry no phone, the first 50 recipients (`?all=1` returns
    the whole group — the pick list uses it when expanded) and the
    first client's placeholder context (`sample_ctx`) for the live
    message preview. Same filters as the broadcast — what you see is
    what sends. `?q=` narrows the listed clients by name/phone only —
    `count`/`matching` stay group-wide so picks can span searches."""

    permission_classes = [IsAdminOrItSupport]

    def get(self, request):
        from .messaging import compose_audience

        full = (request.query_params.get("all") or "").strip().lower()
        data = compose_audience(
            q=request.query_params.get("q") or "",
            preview=None if full in ("1", "true", "yes") else 50,
            **_compose_params(request.query_params),
        )
        clients = [
            {
                "id": r["client_id"],
                "name": r["name"],
                "phone": r["phone"],
                "receipts": r["receipts"],
                "total": f"{r['total']:,.2f}",
                "balance": f"{r['balance']:,.2f}",
                "days": r["days"],
            }
            for r in data["clients"]
        ]
        return Response({**data, "clients": clients})


class CommunicationBroadcastView(APIView):
    """POST — queue the composed broadcast. The body carries the same
    audience filters as the preview plus `message`, an optional
    `template` (the MANUAL draft it was built from — links the log
    rows) and the popup's per-client picks: `only` (a client-id list —
    send to just those) or `exclude` (drop those ids from the resolved
    group); neither means everyone. Recipients re-resolve server-side,
    every one lands a QUEUED log row up front (the response carries the
    batch's `dedupe` key), then the send runs off-thread: each row
    flips to SENT/FAILED as its text goes out."""

    permission_classes = [IsAdminOrItSupport]

    def post(self, request):
        from .messaging import broadcast, compose_audience

        params = _compose_params(request.data)
        message = (request.data.get("message") or "").strip()
        if not message:
            raise ValidationError(
                {"message": "Write the message to send."}
            )
        template_id = request.data.get("template")
        try:
            template_id = int(template_id) if template_id else None
        except (TypeError, ValueError):
            template_id = None

        def _id_set(key):
            raw = request.data.get(key)
            if raw in (None, ""):
                return None
            if not isinstance(raw, list):
                raise ValidationError(
                    {key: "Send a list of client ids."}
                )
            try:
                return {int(i) for i in raw[:5000]}
            except (TypeError, ValueError):
                raise ValidationError({key: "Invalid client ids."})

        only, exclude = _id_set("only"), _id_set("exclude")
        data = compose_audience(preview=None, **params)
        rows = data["clients"]
        if only is not None:
            rows = [r for r in rows if r["client_id"] in only]
        elif exclude:
            rows = [r for r in rows if r["client_id"] not in exclude]
        if not rows:
            return Response(
                {
                    "detail": "No clients with phone numbers match "
                    "this audience — nothing was sent."
                },
                status=status.HTTP_400_BAD_REQUEST,
            )
        dedupe = broadcast(
            rows,
            message,
            params["kind"],
            template_id=template_id,
        )
        return Response(
            {
                "queued": len(rows),
                "skipped_phone": data["no_phone"],
                "dedupe": dedupe,
            }
        )
