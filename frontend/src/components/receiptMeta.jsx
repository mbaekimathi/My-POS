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
