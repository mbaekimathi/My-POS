// Kenyan phone numbers — client and supplier contacts are always
// stored with the +254 country code; the local part is the 9 digits
// that follow it (typing or pasting 07XX / 01XX / 254… forms snaps to
// the +254… form automatically).
export const PHONE_PREFIX = "+254";
export const PHONE_DIGITS = 9;
export const PHONE_PLACEHOLDER = "+254 7XX XXX XXX";

// The local digits of a number — accepts "+254 712 …", "254712…",
// "0712…" or a bare "712…", capped at 9 digits.
export function phoneDigits(value) {
  let d = String(value ?? "")
    .replace(/\D/g, "")
    .replace(/^0+/, "");
  if (d.startsWith("254")) d = d.slice(3).replace(/^0+/, "");
  return d.slice(0, PHONE_DIGITS);
}

// What a phone field holds while typing — always the "+254…" form
// (empty when no local digit has been entered yet).
export function phoneDraft(value) {
  const d = phoneDigits(value);
  return d ? `${PHONE_PREFIX}${d}` : "";
}

// The complete "+254XXXXXXXXX" once all 9 local digits are in, else "".
export function normalizePhone(value) {
  const d = phoneDigits(value);
  return d.length === PHONE_DIGITS ? `${PHONE_PREFIX}${d}` : "";
}
