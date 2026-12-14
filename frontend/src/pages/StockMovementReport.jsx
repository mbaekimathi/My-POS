import { ArrowLeftRight } from "lucide-react";
import { Badge } from "../components/ui";
import PdfReport from "./PdfReport";

const fmtNum = (v) =>
  Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 });

const fmtDT = (v) =>
  new Date(v).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });

const KIND_META = {
  STOCK_IN: { label: "STOCK IN", tone: "emerald", dir: "in" },
  STOCK_OUT: { label: "STOCK OUT", tone: "rose", dir: "out" },
  TRADE_OUT: { label: "TRADE OUT", tone: "amber", dir: "out" },
  TRANSFER: { label: "TRANSFER", tone: "indigo", dir: "out" },
  PRODUCED: { label: "PRODUCED", tone: "violet", dir: "out" },
};

const TRADE_REASONS = { PRODUCTION: "Production", OTHER: "Other" };

function details(m) {
  if (m.kind === "STOCK_IN") {
    let d = m.supplier_name || "—";
    if (m.paid === false) d += " · UNPAID";
    return d;
  }
  if (m.kind === "STOCK_OUT") {
    let d = m.reason || "—";
    if (m.money_returned && m.returned_amount) {
      d += ` · REFUNDED ${fmtNum(m.returned_amount)}`;
    }
    return d;
  }
  if (m.kind === "TRADE_OUT") {
    let d = TRADE_REASONS[m.trade_reason] ?? m.trade_reason ?? "—";
    if (m.trade_party_name) d += ` · ${m.trade_party_name}`;
    return d;
  }
  return m.reason || "—";
}

const COLUMNS = [
  {
    label: "Date",
    tdCls: "whitespace-nowrap tabular-nums text-slate-500 dark:text-slate-400",
    render: (m) => fmtDT(m.created_at),
  },
  {
    label: "Type",
    render: (m) => {
      const meta = KIND_META[m.kind] ?? { label: m.kind, tone: "slate" };
      return <Badge tone={meta.tone}>{meta.label}</Badge>;
    },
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
    label: "In",
    align: "right",
    tdCls: "tabular-nums text-emerald-600 dark:text-emerald-400",
    render: (m) =>
      KIND_META[m.kind]?.dir === "in" ? fmtNum(m.qty) : "",
  },
  {
    label: "Out",
    align: "right",
    tdCls: "tabular-nums text-rose-600 dark:text-rose-400",
    render: (m) =>
      KIND_META[m.kind]?.dir === "in" ? "" : fmtNum(m.qty),
  },
  {
    label: "Details",
    tdCls: "text-slate-500 dark:text-slate-400",
    render: (m) => details(m),
  },
  {
    label: "By",
    tdCls: "text-slate-500 dark:text-slate-400",
    render: (m) => m.created_by_name || "—",
  },
];

const totals = (rows) => {
  let totalIn = 0;
  let totalOut = 0;
  for (const m of rows) {
    if (KIND_META[m.kind]?.dir === "in") totalIn += Number(m.qty);
    else totalOut += Number(m.qty);
  }
  return [
    { content: "TOTALS", span: 4 },
    { content: fmtNum(totalIn) },
    { content: fmtNum(totalOut) },
    { content: "", span: 2 },
  ];
};

export default function StockMovementReport() {
  return (
    <PdfReport
      title="Stock Movement Report"
      icon={ArrowLeftRight}
      blurb="Every recorded stock movement — stock ins, stock outs, trades and transfers."
      endpoint="/reports/stock-movements/pdf/"
      filename="stock-movement-report.pdf"
      listEndpoint="/stock-movements/"
      columns={COLUMNS}
      totals={totals}
      emptyLabel="No stock movements recorded yet."
    />
  );
}
