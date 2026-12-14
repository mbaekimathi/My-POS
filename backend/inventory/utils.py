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
