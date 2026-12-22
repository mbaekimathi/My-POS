// Quantity formatting — stock quantities support up to 6 decimal
// places. API decimals arrive padded ("10.000000"), so prefilled
// inputs strip trailing zeros: decimals only show when the stored
// value actually has them.

// Stored quantity → string for a number input ("10.000000" → "10",
// "10.500000" → "10.5").
export const qtyInput = (v) => {
  if (v === null || v === undefined || v === "") return "";
  const s = String(v);
  return s.includes(".")
    ? s.replace(/0+$/, "").replace(/\.$/, "")
    : s;
};
