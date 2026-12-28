from rest_framework import generics, status
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView
from rest_framework_simplejwt.tokens import RefreshToken

from .models import User
from .permissions import IsAdminItSupportOrBranchManager, IsAdminOrItSupport
from .serializers import (
    AdminUserUpdateSerializer,
    LoginSerializer,
    MeUpdateSerializer,
    SignupSerializer,
    UserSerializer,
)


def tokens_for(user):
    refresh = RefreshToken.for_user(user)
    return {"refresh": str(refresh), "access": str(refresh.access_token)}


class SignupView(generics.CreateAPIView):
    serializer_class = SignupSerializer
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "signup"

    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        user = serializer.save()
        return Response(
            {
                "detail": "Account created. It is pending approval by an administrator.",
                "user": UserSerializer(user, context={"request": request}).data,
            },
            status=status.HTTP_201_CREATED,
        )


class LoginView(APIView):
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "login"

    def post(self, request):
        serializer = LoginSerializer(data=request.data, context={"request": request})
        serializer.is_valid(raise_exception=True)
        user = serializer.validated_data["user"]
        return Response(
            {
                "tokens": tokens_for(user),
                "user": UserSerializer(user, context={"request": request}).data,
            }
        )


class MeView(generics.RetrieveUpdateAPIView):
    permission_classes = [IsAuthenticated]

    def get_object(self):
        return self.request.user

    def get_serializer_class(self):
        if self.request.method in ("PATCH", "PUT"):
            return MeUpdateSerializer
        return UserSerializer

    def update(self, request, *args, **kwargs):
        # Answer with the full user payload — the client stores it as the
        # session profile (MeUpdateSerializer alone would omit it).
        partial = kwargs.pop("partial", False)
        instance = self.get_object()
        serializer = self.get_serializer(
            instance, data=request.data, partial=partial
        )
        serializer.is_valid(raise_exception=True)
        serializer.save()
        return Response(
            UserSerializer(instance, context={"request": request}).data
        )


class AdminUserListView(generics.ListAPIView):
    serializer_class = UserSerializer
    permission_classes = [IsAdminItSupportOrBranchManager]

    def get_queryset(self):
        # is_active=False rows are payslip-only employees registered via
        # payroll — they have no account access and are managed there.
        qs = User.objects.filter(is_active=True).prefetch_related(
            "branches"
        ).order_by("-date_joined")
        user = self.request.user
        if (
            user.role == "BRANCH_MANAGER"
            and not user.is_staff
            and not user.is_superuser
        ):
            # Branch managers only see employees in their own branches.
            qs = qs.filter(branches__in=user.branches.all()).distinct()
        status_param = self.request.query_params.get("status")
        status_param = self.request.query_params.get("status")
        role_param = self.request.query_params.get("role")
        if status_param:
            qs = qs.filter(status=status_param.upper())
        if role_param:
            qs = qs.filter(role=role_param.upper())
        return qs


class AdminUserDetailView(generics.RetrieveUpdateAPIView):
    queryset = User.objects.prefetch_related("branches")
    permission_classes = [IsAdminOrItSupport]

    def get_serializer_class(self):
        if self.request.method in ("PATCH", "PUT"):
            return AdminUserUpdateSerializer
        return UserSerializer
