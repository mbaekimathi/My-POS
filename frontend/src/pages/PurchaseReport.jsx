import { Banknote, ReceiptText, Share2 } from "lucide-react";
import { Fragment, useState } from "react";
import CodePromptModal from "../components/CodePromptModal";
import { Badge, Button } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { stockBranchToken, withStockBranch } from "../lib/stockBranch";
import PdfReport from "./PdfReport";

const fmtNum = (v) =>
  Number(v).toLocaleString(undefined, { maximumFractionDigits: 6 });

const fmtMoney = (v) =>
  Number(v).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const fmtT = (v) =>
  new Date(v).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
  });

const fmtD = (v) =>
  new Date(v).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
  });

const lineAmount = (m) =>
  m.buying_price == null ? null : Number(m.qty) * Number(m.buying_price);

// Any supplier delivery can be picked for sharing; only unpaid ones can
// be marked paid.
const shareable = (m) => m.supplier != null;
const payable = (m) => m.paid !== true && m.supplier != null;

const COLUMNS = [
  {
    label: "Time",
    tdCls: "whitespace-nowrap tabular-nums text-slate-500 dark:text-slate-400",
    render: (m) => fmtT(m.created_at),
    card: { meta: true },
  },
  {
    label: "Item",
    render: (m) => <span className="font-semibold">{m.item_name}</span>,
    card: { title: true },
  },
  {
    label: "UOM",
    align: "center",
    tdCls: "text-slate-500 dark:text-slate-400",
    render: (m) => m.unit_of_measure,
    card: { order: 1 },
  },
  {
    label: "Qty",
    align: "right",
    tdCls: "tabular-nums",
    render: (m) => fmtNum(m.qty),
    card: { order: 0 },
  },
  {
    label: "Unit price",
    align: "right",
    tdCls: "tabular-nums",
    render: (m) => (m.buying_price == null ? "—" : fmtMoney(m.buying_price)),
    card: { order: 2 },
  },
  {
    label: "Amount",
    align: "right",
    tdCls: "font-semibold tabular-nums",
    render: (m) => {
      const amount = lineAmount(m);
      return amount == null ? "—" : fmtMoney(amount);
    },
    card: { order: 3 },
  },
  {
    label: "Supplier",
    render: (m) =>
      m.supplier_name ? (
        <span>
          {m.supplier_name}
          {m.supplier_contact && (
            <span className="block text-[11px] font-normal text-slate-400 dark:text-slate-500">
              {m.supplier_contact}
            </span>
          )}
        </span>
      ) : (
        "—"
      ),
    card: { span: 2, order: 4 },
  },
  {
    label: "Status",
    align: "center",
    render: (m) =>
      m.paid == null ? (
        "—"
      ) : (
        <Badge tone={m.paid ? "emerald" : "rose"}>
          {m.paid ? "PAID" : "UNPAID"}
        </Badge>
      ),
    card: { badge: true },
  },
  {
    label: "Recorded by",
    tdCls: "text-slate-500 dark:text-slate-400",
    render: (m) => m.created_by_name || "—",
    card: { meta: true },
  },
];

const totals = (rows) => {
  const qty = rows.reduce((s, m) => s + Number(m.qty), 0);
  const amount = rows.reduce((s, m) => s + (lineAmount(m) ?? 0), 0);
  return [
    { content: "GRAND TOTAL", span: 3 },
    { content: fmtNum(qty), span: 1 },
    null,
    { content: fmtMoney(amount), span: 1 },
    { content: "", span: 3 },
  ];
};

// WhatsApp share — the picked deliveries grouped per supplier (name +
// phone up top), each line priced, a per-supplier subtotal and the
// grand total. Paid picks mark their lines and change the wording: an
// all-paid share reads as a paid-purchases statement, not a to-pay list.
const sharePurchases = (rows) => {
  const bySupplier = new Map();
  for (const m of rows) {
    const key = m.supplier ?? "none";
    if (!bySupplier.has(key)) {
      bySupplier.set(key, {
        name: m.supplier_name || "NO SUPPLIER",
        contact: (m.supplier_contact || "").trim(),
        rows: [],
      });
    }
    bySupplier.get(key).rows.push(m);
  }
  const stamp = new Date().toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  const anyUnpaid = rows.some((m) => m.paid !== true);
  const anyPaid = rows.some((m) => m.paid === true);
  const parts = [
    anyUnpaid
      ? anyPaid
        ? "*PURCHASES*"
        : "*PURCHASES TO PAY*"
      : "*PAID PURCHASES*",
    stamp,
    "",
  ];
  let n = 0;
  let grand = 0;
  for (const s of bySupplier.values()) {
    parts.push(`*${s.name}*${s.contact ? ` — ${s.contact}` : ""}`);
    let sub = 0;
    for (const m of s.rows) {
      n += 1;
      const amount = lineAmount(m);
      sub += amount ?? 0;
      let line = `${n}. ${m.item_name} — ${fmtNum(m.qty)} ${
        m.unit_of_measure ?? ""
      }`;
      if (amount != null)
        line += ` @ ${fmtMoney(m.buying_price)} = ${fmtMoney(amount)}`;
      if (m.paid === true && anyUnpaid) line += "  (PAID)";
      line += `  (${fmtD(m.created_at)})`;
      parts.push(line);
    }
    grand += sub;
    parts.push(`Subtotal: ${fmtMoney(sub)}`, "");
  }
  parts.push(
    `*${
      anyUnpaid ? (anyPaid ? "Total" : "Total to pay") : "Total paid"
    }: ${fmtMoney(grand)}*`
  );
  window.open(
    `https://wa.me/?text=${encodeURIComponent(parts.join("\n"))}`,
    "_blank",
    "noopener,noreferrer"
  );
};

export default function PurchaseReport() {
  const { user } = useAuth();
  const toast = useToast();
  const [payIds, setPayIds] = useState(null); // ids being paid via modal
  const [refreshKey, setRefreshKey] = useState(0);

  const onPaid = (updated) => {
    setPayIds(null);
    setRefreshKey((k) => k + 1);
    toast.success(
      `${Array.isArray(updated) ? updated.length : payIds?.length ?? 0} ` +
        "deliveries marked paid."
    );
  };

  return (
    <Fragment>
      <PdfReport
        title="Purchase Report"
        icon={ReceiptText}
        blurb="All stock purchased from suppliers, categorised by day — quantities, buying prices and payment status."
        endpoint="/reports/purchases/pdf/"
        filename="purchase-report.pdf"
        listEndpoint="/stock-movements/?kind=STOCK_IN"
        columns={COLUMNS}
        totals={totals}
        defaultDateMode="day"
        groupByDay
        refreshKey={refreshKey}
        selectable={shareable}
        selectAllLabel="Select all"
        selectionActions={(sel) => {
          const unpaid = sel.filter(payable);
          return (
          <Fragment>
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
              <b className="text-slate-800 dark:text-slate-100">
                {sel.length}
              </b>{" "}
              selected ·{" "}
              {fmtMoney(sel.reduce((s, m) => s + (lineAmount(m) ?? 0), 0))}
            </span>
            <Button
              size="sm"
              disabled={unpaid.length === 0}
              onClick={() => setPayIds(unpaid.map((m) => m.id))}
            >
              <Banknote className="h-3.5 w-3.5" />
              Mark paid
            </Button>
            <button
              type="button"
              disabled={sel.length === 0}
              onClick={() => sharePurchases(sel)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#25d366] px-3 py-1.5 text-xs font-bold text-white shadow-sm transition-colors hover:bg-[#1fb959] disabled:opacity-50"
            >
              <Share2 className="h-3.5 w-3.5" />
              WhatsApp
            </button>
          </Fragment>
          );
        }}
        groupSummary={(rows) => {
          const amount = rows.reduce(
            (s, m) => s + (lineAmount(m) ?? 0),
            0
          );
          return `Total ${fmtMoney(amount)}`;
        }}
        emptyLabel="No purchases recorded yet."
      />
      <CodePromptModal
        open={payIds !== null}
        title={
          payIds && payIds.length > 1
            ? `Pay ${payIds.length} deliveries`
            : "Pay delivery"
        }
        hint="Enter your 6-digit code to record payment to the supplier."
        endpoint={withStockBranch(
          "/stock-movements/pay/",
          stockBranchToken(user)
        )}
        extraBody={{ ids: payIds ?? [] }}
        submitLabel="Mark as paid"
        onClose={() => setPayIds(null)}
        onDone={onPaid}
      />
    </Fragment>
  );
}
