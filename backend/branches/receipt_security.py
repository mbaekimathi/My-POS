"""Encrypted verification codes printed on receipts as barcodes.

The barcode carries the receipt's number, date/time and who served it —
packed into a compact binary payload (12 bytes), encrypted with a key
derived from SECRET_KEY, and base32-encoded (~39 chars — short enough
to fit a Code 128 barcode on 80 mm paper). Only this system can decrypt
it; ReceiptScanConfirmView turns a scanned code back into a confirmed
receipt.

Construction: a SHA-256 counter keystream XOR (equivalent to CTR-mode
encryption) plus an HMAC-SHA-256 tag — authenticate-then-decrypt, so
forged codes are rejected before anything is trusted.
"""

import base64
import hashlib
import hmac
import secrets
import struct

from django.conf import settings

_NONCE_LEN = 6
_TAG_LEN = 6
_PAYLOAD_LEN = 12  # u32 sale id | u32 created epoch | u32 served_by id
_RAW_LEN = _NONCE_LEN + _PAYLOAD_LEN + _TAG_LEN  # 24 bytes -> 39 chars
_PREFIX = b"rcpt"

_KEY = None


def _key():
    global _KEY
    if _KEY is None:
        _KEY = hashlib.sha256(
            f"{settings.SECRET_KEY}|receipt-verify".encode()
        ).digest()
    return _KEY


def _stream(key, nonce, length):
    out = b""
    counter = 0
    while len(out) < length:
        out += hashlib.sha256(
            key + nonce + bytes([counter])
        ).digest()
        counter += 1
    return out[:length]


def receipt_token(sale) -> str:
    """Base32 verification code for a sale — safe for CODE 128 B."""
    payload = struct.pack(
        ">III",
        sale.pk,
        int(sale.created_at.timestamp()),
        sale.served_by_id or 0,
    )
    key = _key()
    nonce = secrets.token_bytes(_NONCE_LEN)
    ct = bytes(
        a ^ b for a, b in zip(payload, _stream(key, nonce, _PAYLOAD_LEN))
    )
    tag = hmac.new(key, _PREFIX + nonce + ct, hashlib.sha256).digest()[
        :_TAG_LEN
    ]
    return base64.b32encode(nonce + ct + tag).decode("ascii").rstrip("=")


def verify_receipt_token(token):
    """Decrypt a scanned code -> {"sale", "created", "served_by"} or None."""
    token = (token or "").strip()
    # A scanner may send the printed verify URL rather than the bare
    # code — take the last path segment before validating.
    token = (
        token.split("?")[0].split("#")[0].rstrip("/").rsplit("/", 1)[-1]
    )
    token = token.strip().upper()
    if not token:
        return None
    try:
        raw = base64.b32decode(token + "=" * (-len(token) % 8))
    except Exception:
        return None
    if len(raw) != _RAW_LEN:
        return None
    nonce, ct, tag = (
        raw[:_NONCE_LEN],
        raw[_NONCE_LEN:-_TAG_LEN],
        raw[-_TAG_LEN:],
    )
    key = _key()
    expected = hmac.new(
        key, _PREFIX + nonce + ct, hashlib.sha256
    ).digest()[:_TAG_LEN]
    if not hmac.compare_digest(tag, expected):
        return None
    sale_id, created, served_by = struct.unpack(
        ">III",
        bytes(
            a ^ b
            for a, b in zip(ct, _stream(key, nonce, _PAYLOAD_LEN))
        ),
    )
    return {
        "sale": sale_id,
        "created": created,
        "served_by": served_by or None,
    }
