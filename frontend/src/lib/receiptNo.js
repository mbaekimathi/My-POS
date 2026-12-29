// Receipt display number. A sale synced from the offline queue keeps
// its generated number (`receipt_no` → "SALE-00123") and carries the
// OFF-… number the till printed on the customer's slip as
// `offline_receipt_no` — displayed in brackets after the real number
// so the slip still resolves to the sale.
export const receiptLabel = (sale) =>
  sale?.offline_receipt_no
    ? `${sale.receipt_no} (${sale.offline_receipt_no})`
    : (sale?.receipt_no ?? "");
