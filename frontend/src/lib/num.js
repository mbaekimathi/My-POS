// Quantity formatting — stock quantities support up to 6 decimal
// places. API decimals arrive padded ("10.000000"), so prefilled
// inputs strip trailing zeros: decimals only show when the stored
// value actually has them.

// Live input while typing → cleaned string. Keeps the longest
// numeric prefix — digits and a single "." — so a decimal can only
// appear when the user presses the fullstop key. Blocks exponent
// notation ("1e-6"), signs, extra dots and pasted junk that
// type="number" inputs would otherwise accept.
export const cleanQty = (v) => {
  const m = String(v ?? "").match(/^\d*\.?\d*/);
  const s = m ? m[0] : "";
  return s.startsWith(".") ? `0${s}` : s;
};

// Stored quantity → string for a number input ("10.000000" → "10",
// "10.500000" → "10.5").
export const qtyInput = (v) => {
  if (v === null || v === undefined || v === "") return "";
  const s = String(v);
  return s.includes(".")
    ? s.replace(/0+$/, "").replace(/\.$/, "")
    : s;
};
