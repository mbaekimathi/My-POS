import { Badge } from "./ui";

export const KIND_TONES = {
  SALE: "indigo",
  CREDIT: "amber",
  QUOTATION: "slate",
  GIFT: "violet",
};

export const STATUS_TONES = {
  PENDING: "amber",
  PARTIAL: "violet",
  CONFIRMED: "emerald",
};

export const STATUS_LABELS = {
  PENDING: "Pending",
  PARTIAL: "Partial",
  CONFIRMED: "Confirmed",
};

export const PAYABLE_KINDS = new Set(["SALE", "CREDIT"]);

export const KIND_TITLES = {
  SALE: "SALES RECEIPT",
  CREDIT: "CREDIT SALE",
  QUOTATION: "QUOTATION",
  GIFT: "GIFT VOUCHER",
};

// The paper's title band: a payable receipt still carrying a balance
// isn't a receipt yet, it's a bill — it reads "INVOICE TO PAY" until
// payment is confirmed, then the kind title takes over.
export function receiptTitle(sale) {
  if (
    !PAYABLE_KINDS.has(sale?.kind) ||
    sale?.is_cancelled ||
    sale?.payment_status === "CONFIRMED"
  ) {
    return KIND_TITLES[sale?.kind] ?? "RECEIPT";
  }
  return "INVOICE TO PAY";
}

export function PaymentStatusBadge({ kind, status, cancelled }) {
  if (cancelled) {
    return <Badge tone="rose">Cancelled</Badge>;
  }
  if (!PAYABLE_KINDS.has(kind)) {
    return <span className="text-slate-300 dark:text-slate-600">—</span>;
  }
  return (
    <Badge tone={STATUS_TONES[status] ?? "slate"}>
      {STATUS_LABELS[status] ?? status}
    </Badge>
  );
}
