from django.contrib.auth import authenticate
from rest_framework import serializers

from branches.models import Branch

from .models import User


class UserBranchSerializer(serializers.ModelSerializer):
    class Meta:
        model = Branch
        fields = ["id", "name", "location"]


class SignupSerializer(serializers.ModelSerializer):
    password = serializers.CharField(write_only=True, min_length=6, max_length=6)
    confirm_password = serializers.CharField(write_only=True)
    profile_photo = serializers.ImageField(required=False, allow_null=True)

    class Meta:
        model = User
        fields = [
            "first_name", "last_name", "email", "phone",
            "login_code", "password", "confirm_password", "profile_photo",
        ]

    def validate_login_code(self, value):
        if not value.isdigit() or len(value) != 6:
            raise serializers.ValidationError("Login code must be exactly 6 digits.")
        return value

    def validate_password(self, value):
        if not value.isdigit() or len(value) != 6:
            raise serializers.ValidationError("Password must be exactly 6 digits.")
        return value

    def validate(self, attrs):
        if attrs["password"] != attrs.pop("confirm_password"):
            raise serializers.ValidationError({"confirm_password": "Passwords do not match."})
        return attrs

    def create(self, validated_data):
        return User.objects.create_user(**validated_data)


class LoginSerializer(serializers.Serializer):
    login_code = serializers.CharField(max_length=6)
    password = serializers.CharField(max_length=6)

    def validate(self, attrs):
        request = self.context.get("request")
        user = authenticate(
            request,
            login_code=attrs["login_code"],
            password=attrs["password"],
        )
        if user is None:
            raise serializers.ValidationError("Invalid login code or password.")
        if user.status == User.Status.PENDING:
            raise serializers.ValidationError(
                "Your account is pending approval. Please wait for an administrator."
            )
        if user.status == User.Status.REJECTED:
            raise serializers.ValidationError("Your account registration was rejected.")
        if user.status == User.Status.SUSPENDED:
            raise serializers.ValidationError("Your account has been suspended.")
        attrs["user"] = user
        return attrs


class MeUpdateSerializer(serializers.ModelSerializer):
    """Self-service profile edit — personal details, sign-in code, photo
    and password. A password change only goes through with the current
    password; role/status/branches/permissions stay admin-managed."""

    profile_photo = serializers.ImageField(required=False, allow_null=True)
    remove_photo = serializers.BooleanField(
        write_only=True, required=False, default=False
    )
    current_password = serializers.CharField(
        write_only=True, required=False, allow_blank=True
    )
    password = serializers.CharField(
        write_only=True, required=False, allow_blank=True
    )
    confirm_password = serializers.CharField(
        write_only=True, required=False, allow_blank=True
    )

    class Meta:
        model = User
        fields = [
            "first_name", "last_name", "email", "phone", "login_code",
            "profile_photo", "remove_photo",
            "current_password", "password", "confirm_password",
        ]

    def validate_login_code(self, value):
        if not value.isdigit() or len(value) != 6:
            raise serializers.ValidationError("Login code must be exactly 6 digits.")
        return value

    def validate_password(self, value):
        if value and (not value.isdigit() or len(value) != 6):
            raise serializers.ValidationError("Password must be exactly 6 digits.")
        return value

    def validate(self, attrs):
        password = attrs.get("password")
        if password:
            if password != attrs.get("confirm_password"):
                raise serializers.ValidationError(
                    {"confirm_password": "Passwords do not match."}
                )
            if not self.instance.check_password(attrs.get("current_password") or ""):
                raise serializers.ValidationError(
                    {"current_password": "Current password is incorrect."}
                )
        return attrs

    def update(self, instance, validated_data):
        password = validated_data.pop("password", None) or None
        validated_data.pop("confirm_password", None)
        validated_data.pop("current_password", None)
        remove_photo = validated_data.pop("remove_photo", False)
        if remove_photo and "profile_photo" not in validated_data:
            if instance.profile_photo:
                instance.profile_photo.delete(save=False)
            instance.profile_photo = None
        if password:
            instance.set_password(password)
        return super().update(instance, validated_data)


class UserSerializer(serializers.ModelSerializer):
    full_name = serializers.CharField(read_only=True)
    profile_photo = serializers.SerializerMethodField()
    branches = UserBranchSerializer(many=True, read_only=True)

    class Meta:
        model = User
        fields = [
            "id", "login_code", "first_name", "last_name", "full_name",
            "email", "phone", "profile_photo", "status", "role", "branches",
            "can_void_receipts", "can_record_payments", "can_edit_till",
            "can_reprint_receipts", "can_make_sales", "can_give_credit",
            "can_give_gifts", "can_export_reports",
            "can_change_receipt_kind", "date_joined",
        ]

    def get_profile_photo(self, obj):
        if not obj.profile_photo:
            return None
        request = self.context.get("request")
        url = obj.profile_photo.url
        return request.build_absolute_uri(url) if request else url


class AdminUserUpdateSerializer(serializers.ModelSerializer):
    branch_ids = serializers.PrimaryKeyRelatedField(
        many=True,
        queryset=Branch.objects.all(),
        source="branches",
        required=False,
    )
    password = serializers.CharField(
        write_only=True, required=False, allow_blank=True
    )
    confirm_password = serializers.CharField(
        write_only=True, required=False, allow_blank=True
    )

    class Meta:
        model = User
        fields = [
            "first_name", "last_name", "email", "phone", "login_code",
            "status", "role", "branch_ids", "can_void_receipts",
            "can_record_payments", "can_edit_till", "can_reprint_receipts",
            "can_change_receipt_kind", "can_export_reports",
            "can_make_sales", "can_give_credit", "can_give_gifts",
            "password", "confirm_password",
        ]

    def validate_role(self, value):
        if value == User.Role.PENDING:
            raise serializers.ValidationError("Allocate a real role, not PENDING.")
        return value

    def validate_password(self, value):
        if value and (not value.isdigit() or len(value) != 6):
            raise serializers.ValidationError("Password must be exactly 6 digits.")
        return value

    def validate(self, attrs):
        password = attrs.get("password")
        if password and password != attrs.get("confirm_password"):
            raise serializers.ValidationError(
                {"confirm_password": "Passwords do not match."}
            )
        role = attrs.get("role")
        if role and role.startswith("BRANCH_"):
            branches = attrs.get("branches")
            has_branch = (
                self.instance.branches.exists()
                if branches is None
                else len(branches) > 0
            )
            if not has_branch:
                raise serializers.ValidationError(
                    {
                        "branch_ids": (
                            f"{User.Role(role).label} requires at least one "
                            "allocated branch."
                        )
                    }
                )
        return attrs

    def update(self, instance, validated_data):
        password = validated_data.pop("password", None) or None
        validated_data.pop("confirm_password", None)
        if password:
            instance.set_password(password)
        return super().update(instance, validated_data)
