from django.test import TestCase

from inventory.serializers import PartyInputSerializer, SupplierSerializer
from inventory.utils import (
    looks_like_phone,
    normalize_phone,
    phone_digits,
    phone_search_q,
)

from .models import Client
from .serializers import ClientInputSerializer, SaleCreateSerializer


class PhoneHelpersTest(TestCase):
    def test_local_digits_accept_every_common_form(self):
        for raw in (
            "0712345678",
            "+254712345678",
            "254712345678",
            "+254 712 345 678",
            "0712 345 678",
            "712345678",
        ):
            self.assertEqual(phone_digits(raw), "712345678", raw)

    def test_normalize_phone(self):
        self.assertEqual(
            normalize_phone("0712 345 678"), "+254712345678"
        )
        self.assertEqual(
            normalize_phone("+254712345678"), "+254712345678"
        )
        self.assertEqual(normalize_phone("712345678"), "+254712345678")

    def test_normalize_phone_rejects_wrong_digit_count(self):
        for raw in ("071234567", "07123456789", "1234", "", "ABC"):
            self.assertEqual(normalize_phone(raw), "", raw)

    def test_looks_like_phone(self):
        self.assertTrue(looks_like_phone("0712 345 678"))
        self.assertTrue(looks_like_phone("+254712345678"))
        self.assertFalse(looks_like_phone("SUPPLY@GMAIL.COM"))
        self.assertFalse(looks_like_phone("PO BOX 40, NAIROBI"))
        self.assertFalse(looks_like_phone(""))

    def test_search_matches_the_local_digits(self):
        Client.objects.create(name="A", phone="+254712345678")
        for raw in ("0712", "712", "+254 712", "254712"):
            self.assertTrue(
                Client.objects.filter(
                    phone_search_q("phone", raw)
                ).exists(),
                raw,
            )
        self.assertFalse(
            Client.objects.filter(phone_search_q("phone", "7999")).exists()
        )
        # Legacy rows stored without the country code still match.
        Client.objects.create(name="B", phone="0733444555")
        self.assertTrue(
            Client.objects.filter(
                phone_search_q("phone", "+254733")
            ).exists()
        )


class ClientInputPhoneTest(TestCase):
    def test_local_number_is_normalized(self):
        s = ClientInputSerializer(
            data={"name": "Jane", "phone": "0712345678"}
        )
        self.assertTrue(s.is_valid(), s.errors)
        self.assertEqual(s.validated_data["phone"], "+254712345678")

    def test_wrong_digit_count_is_rejected(self):
        s = ClientInputSerializer(
            data={"name": "Jane", "phone": "07123"}
        )
        self.assertFalse(s.is_valid())
        self.assertIn("phone", s.errors)

    def test_resolve_client_dedupes_any_form(self):
        client = Client.objects.create(
            name="JANE", phone="+254712345678"
        )
        resolved = SaleCreateSerializer._resolve_client(
            {"name": "JANE", "phone": "0712345678"}
        )
        self.assertEqual(resolved.pk, client.pk)
        self.assertEqual(Client.objects.count(), 1)

    def test_either_client_field_alone_is_valid(self):
        self.assertTrue(
            ClientInputSerializer(data={"name": "JANE"}).is_valid()
        )
        self.assertTrue(
            ClientInputSerializer(
                data={"phone": "0712345678"}
            ).is_valid()
        )
        self.assertFalse(ClientInputSerializer(data={}).is_valid())

    def test_resolve_client_phone_only_names_it_after_the_number(self):
        resolved = SaleCreateSerializer._resolve_client(
            {"phone": "0712345678"}
        )
        self.assertEqual(resolved.name, "+254712345678")
        self.assertEqual(resolved.phone, "+254712345678")

    def test_resolve_client_phone_only_keeps_an_existing_name(self):
        client = Client.objects.create(
            name="JANE", phone="+254712345678"
        )
        resolved = SaleCreateSerializer._resolve_client(
            {"phone": "0712345678"}
        )
        self.assertEqual(resolved.pk, client.pk)
        self.assertEqual(resolved.name, "JANE")

    def test_resolve_client_name_only_creates_a_numberless_account(self):
        resolved = SaleCreateSerializer._resolve_client(
            {"name": "WALK-IN JANE"}
        )
        self.assertIsNone(resolved.phone)
        # The same name reuses the account rather than duplicating it.
        again = SaleCreateSerializer._resolve_client(
            {"name": "walk-in jane"}
        )
        self.assertEqual(again.pk, resolved.pk)
        self.assertEqual(Client.objects.count(), 1)


class PartyContactTest(TestCase):
    def test_party_input_normalizes_contact(self):
        s = PartyInputSerializer(
            data={"name": "Acme", "contact": "0712345678"}
        )
        self.assertTrue(s.is_valid(), s.errors)
        self.assertEqual(
            s.validated_data["contact"], "+254712345678"
        )

    def test_party_input_rejects_a_short_number(self):
        s = PartyInputSerializer(
            data={"name": "Acme", "contact": "07123"}
        )
        self.assertFalse(s.is_valid())
        self.assertIn("contact", s.errors)

    def test_non_phone_contacts_pass_through(self):
        s = PartyInputSerializer(
            data={"name": "Acme", "contact": "SUPPLY@GMAIL.COM"}
        )
        self.assertTrue(s.is_valid(), s.errors)
        self.assertEqual(
            s.validated_data["contact"], "SUPPLY@GMAIL.COM"
        )

    def test_supplier_serializer_normalizes_contact(self):
        s = SupplierSerializer(
            data={"name": "Acme", "contact": "+254 712 345 678"}
        )
        self.assertTrue(s.is_valid(), s.errors)
        supplier = s.save()
        self.assertEqual(supplier.contact, "+254712345678")
