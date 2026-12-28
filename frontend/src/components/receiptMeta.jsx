import { Truck } from "lucide-react";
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

// Shared list order on the receipts pages: unpaid/partial first,
// cancelled next, confirmed last. Callers keep their own secondary
// order inside each group (newest first).
export const receiptStatusGroup = (r) =>
  r.is_cancelled
    ? 1
    : r.is_confirmed || r.payment_status === "CONFIRMED"
      ? 2
      : 0;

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

// Delivery chip next to a receipt's payment status — same tones as the
// Deliveries board; the tooltip carries the drop-off + rider.
export const DELIVERY_META = {
  OPEN: { label: "Open ticket", tone: "amber" },
  ASSIGNED: { label: "Assigned", tone: "indigo" },
  EN_ROUTE: { label: "En route", tone: "sky" },
  PENDING: { label: "Pending confirmation", tone: "violet" },
  DELIVERED: { label: "Delivered", tone: "emerald" },
  CANCELLED: { label: "Cancelled", tone: "rose" },
};

export function DeliveryBadge({ delivery }) {
  if (!delivery) return null;
  const meta = DELIVERY_META[delivery.status] ?? {
    label: delivery.status,
    tone: "slate",
  };
  const title = [
    delivery.address,
    delivery.rider_name ? `Rider: ${delivery.rider_name}` : null,
    delivery.note || null,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <Badge tone={meta.tone} title={title || undefined}>
      <Truck className="h-3 w-3" />
      {meta.label}
    </Badge>
  );
}
