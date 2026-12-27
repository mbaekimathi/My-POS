from io import BytesIO

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase
from django.test.client import BOUNDARY, encode_multipart
from PIL import Image
from rest_framework_simplejwt.tokens import RefreshToken

from accounts.models import User
from .models import ItemCategory, Section, StoreItem


def png_bytes():
    buf = BytesIO()
    Image.new("RGB", (8, 8), (200, 30, 30)).save(buf, "PNG")
    return buf.getvalue()


class CategoryImageTest(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(
            login_code="123456",
            password="x",
            role="ADMIN",
            status="APPROVED",
            first_name="T",
            last_name="U",
            email="t@x.com",
        )
        self.cat = ItemCategory.objects.create(section=Section.COUNTER, name="C")
        self.i1 = StoreItem.objects.create(
            name="A", section=Section.COUNTER, category=self.cat,
            unit_of_measure="PCS",
        )
        self.i2 = StoreItem.objects.create(
            name="B", section=Section.COUNTER, category=self.cat,
            unit_of_measure="PCS",
        )

    def _auth(self):
        return "Bearer " + str(RefreshToken.for_user(self.user).access_token)

    def _url(self):
        return f"/api/item-categories/{self.cat.pk}/image/"

    def test_apply_then_clear(self):
        img = SimpleUploadedFile("pic.png", png_bytes(), content_type="image/png")
        r = self.client.post(
            self._url(), {"image": img, "code": "123456"},
            HTTP_AUTHORIZATION=self._auth(),
        )
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(r.json()["updated"], 2)
        self.i1.refresh_from_db()
        self.i2.refresh_from_db()
        self.assertTrue(self.i1.image)
        self.assertTrue(self.i2.image)
        self.assertEqual(self.i1.image.name, self.i2.image.name)

        r = self.client.post(
            self._url(), {"image": "", "code": "123456"},
            HTTP_AUTHORIZATION=self._auth(),
        )
        self.assertEqual(r.status_code, 200, r.content)
        self.i1.refresh_from_db()
        self.i2.refresh_from_db()
        self.assertFalse(self.i1.image)
        self.assertFalse(self.i2.image)

    def test_requires_valid_code(self):
        img = SimpleUploadedFile("pic.png", png_bytes(), content_type="image/png")
        r = self.client.post(
            self._url(), {"image": img, "code": "000000"},
            HTTP_AUTHORIZATION=self._auth(),
        )
        self.assertEqual(r.status_code, 400)
        self.i1.refresh_from_db()
        self.assertFalse(self.i1.image)

    def test_per_item_override_after_bulk(self):
        img = SimpleUploadedFile("pic.png", png_bytes(), content_type="image/png")
        self.client.post(
            self._url(), {"image": img, "code": "123456"},
            HTTP_AUTHORIZATION=self._auth(),
        )
        other = SimpleUploadedFile("other.png", png_bytes(), content_type="image/png")
        body = encode_multipart(BOUNDARY, {"image": other, "code": "123456"})
        r = self.client.patch(
            f"/api/items/{self.i2.pk}/",
            body,
            content_type=f"multipart/form-data; boundary={BOUNDARY}",
            HTTP_AUTHORIZATION=self._auth(),
        )
        self.assertEqual(r.status_code, 200, r.content)
        self.i1.refresh_from_db()
        self.i2.refresh_from_db()
        self.assertNotEqual(self.i1.image.name, self.i2.image.name)
