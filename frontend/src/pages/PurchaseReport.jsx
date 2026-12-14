import { ReceiptText } from "lucide-react";
import { Badge } from "../components/ui";
import PdfReport from "./PdfReport";

const fmtNum = (v) =>
  Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 });

const fmtMoney = (v) =>
  Number(v).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const fmtDT = (v) =>
  new Date(v).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });

const lineAmount = (m) =>
  m.buying_price == null ? null : Number(m.qty) * Number(m.buying_price);

const COLUMNS = [
  {
    label: "Date",
    tdCls: "whitespace-nowrap tabular-nums text-slate-500 dark:text-slate-400",
    render: (m) => fmtDT(m.created_at),
  },
  {
    label: "Item",
    render: (m) => <span className="font-semibold">{m.item_name}</span>,
  },
  {
    label: "UOM",
    align: "center",
    tdCls: "text-slate-500 dark:text-slate-400",
    render: (m) => m.unit_of_measure,
  },
  {
    label: "Qty",
    align: "right",
    tdCls: "tabular-nums",
    render: (m) => fmtNum(m.qty),
  },
  {
    label: "Unit price",
    align: "right",
    tdCls: "tabular-nums",
    render: (m) => (m.buying_price == null ? "—" : fmtMoney(m.buying_price)),
  },
  {
    label: "Amount",
    align: "right",
    tdCls: "font-semibold tabular-nums",
    render: (m) => {
      const amount = lineAmount(m);
      return amount == null ? "—" : fmtMoney(amount);
    },
  },
  {
    label: "Supplier",
    render: (m) => m.supplier_name || "—",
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
  },
  {
    label: "Recorded by",
    tdCls: "text-slate-500 dark:text-slate-400",
    render: (m) => m.created_by_name || "—",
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

export default function PurchaseReport() {
  return (
    <PdfReport
      title="Purchase Report"
      icon={ReceiptText}
      blurb="All stock purchased from suppliers — quantities, buying prices and payment status."
      endpoint="/reports/purchases/pdf/"
      filename="purchase-report.pdf"
      listEndpoint="/stock-movements/?kind=STOCK_IN"
      columns={COLUMNS}
      totals={totals}
      emptyLabel="No purchases recorded yet."
    />
  );
}
