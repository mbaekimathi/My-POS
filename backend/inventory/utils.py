from io import BytesIO

from django.core.files.base import ContentFile
from PIL import Image, ImageOps

MAX_DIMENSION = 800
JPEG_QUALITY = 80


def optimize_item_image(uploaded):
    """Re-encode an uploaded image as a resized progressive JPEG.

    Keeps item images small so pages that list them stay fast.
    """
    uploaded.seek(0)
    img = Image.open(uploaded)
    img = ImageOps.exif_transpose(img)
    if img.mode in ("RGBA", "LA", "P"):
        img = img.convert("RGBA")
        background = Image.new("RGB", img.size, (255, 255, 255))
        background.paste(img, mask=img.getchannel("A"))
        img = background
    elif img.mode != "RGB":
        img = img.convert("RGB")
    img.thumbnail((MAX_DIMENSION, MAX_DIMENSION), Image.LANCZOS)
    buffer = BytesIO()
    img.save(buffer, format="JPEG", quality=JPEG_QUALITY, optimize=True, progressive=True)
    base = uploaded.name.rsplit(".", 1)[0] or "item"
    return ContentFile(buffer.getvalue(), name=f"{base}.jpg")


def stock_scope_branch(user, raw):
    """Resolve a ?branch= (or body `branch`) value into the stock scope.

    Returns a Branch or None — None is the main (company) store. Branch
    roles are confined to their allocated branches (no param → their
    first branch); company roles default to the main store and may pass
    any branch id, or "main"/"" for the company catalog.
    """
    from django.core.exceptions import PermissionDenied
    from rest_framework.exceptions import NotFound

    from branches.models import Branch

    if user.is_branch_role:
        allowed = Branch.objects.filter(members=user)
        if raw in (None, "", "main"):
            branch = allowed.order_by("name").first()
            if branch is None:
                raise PermissionDenied(
                    "No branch is allocated to your account."
                )
            return branch
        branch = allowed.filter(pk=raw).first()
        if branch is None:
            raise PermissionDenied(
                "You can only access stock of your own branches."
            )
        return branch

    if raw in (None, "", "main"):
        return None
    try:
        return Branch.objects.get(pk=raw)
    except (Branch.DoesNotExist, ValueError, TypeError):
        raise NotFound("Branch not found.")


def scope_branch_token(branch):
    """Cache-key fragment for a stock scope — 'main' or 'b<id>'.
    Accepts a Branch, a pk, or None."""
    if branch is None:
        return "main"
    return f"b{getattr(branch, 'pk', branch)}"


def assert_stock_scope(user, branch):
    """Raise PermissionDenied unless `branch` (None = main store) is
    within the user's reach. Company staff pass unconditionally."""
    from django.core.exceptions import PermissionDenied

    from branches.models import Branch

    if not user.is_branch_role:
        return branch
    if branch is None:
        raise PermissionDenied(
            "Only company staff can access the main store."
        )
    if not Branch.objects.filter(pk=branch.pk, members=user).exists():
        raise PermissionDenied(
            "You can only access stock of your own branches."
        )
    return branch


def request_stock_branch(request):
    """The stock scope for a request — ?branch= query param, falling
    back to a `branch` body field on writes."""
    raw = request.query_params.get("branch")
    if raw is None and request.method in ("POST", "PUT", "PATCH", "DELETE"):
        raw = request.data.get("branch")
    return stock_scope_branch(request.user, raw)


def scoped_serializer_context(request):
    """Serializer context carrying the resolved stock scope."""
    return {
        "request": request,
        "stock_branch": request_stock_branch(request),
    }
