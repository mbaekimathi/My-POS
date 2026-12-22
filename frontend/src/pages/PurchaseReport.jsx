import { ReceiptText } from "lucide-react";
import { Badge } from "../components/ui";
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

const lineAmount = (m) =>
  m.buying_price == null ? null : Number(m.qty) * Number(m.buying_price);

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
    render: (m) => m.supplier_name || "—",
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

export default function PurchaseReport() {
  return (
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
      groupSummary={(rows) => {
        const amount = rows.reduce(
          (s, m) => s + (lineAmount(m) ?? 0),
          0
        );
        return `Total ${fmtMoney(amount)}`;
      }}
      emptyLabel="No purchases recorded yet."
    />
  );
}
