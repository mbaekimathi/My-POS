import { ArrowLeftRight, Lock, Pencil } from "lucide-react";
import { useEffect, useState } from "react";
import MovementEditModal from "../components/MovementEditModal";
import { Badge } from "../components/ui";
import { useStockFeed } from "../context/StockFeedContext";
import { useToast } from "../context/ToastContext";
import {
  featureEnabled,
  useFeatureSections,
} from "../lib/sections";
import PdfReport from "./PdfReport";

const fmtNum = (v) =>
  Number(v).toLocaleString(undefined, { maximumFractionDigits: 6 });

const fmtT = (v) =>
  new Date(v).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
  });

const TYPE_META = {
  STOCK_IN: { label: "STOCK IN", tone: "emerald", dir: "in" },
  STOCK_OUT: { label: "STOCK OUT", tone: "rose", dir: "out" },
  SALE: { label: "SALE", tone: "sky", dir: "out" },
  RETURN: { label: "RETURN", tone: "slate", dir: "in" },
  TRADE_OUT: { label: "TRADE OUT", tone: "amber", dir: "out" },
  TRADE_IN: { label: "TRADE IN", tone: "emerald", dir: "in" },
  TRANSFER: { label: "TRANSFER OUT", tone: "indigo", dir: "out" },
  TRANSFER_IN: { label: "TRANSFER IN", tone: "emerald", dir: "in" },
  PRODUCED: { label: "PRODUCED", tone: "violet", dir: "out" },
};

const movementType = (m) => TYPE_META[m.type ?? m.kind] ?? {
  label: m.type ?? m.kind,
  tone: "slate",
};

const TYPE_OPTIONS = [
  { key: "", label: "All types" },
  { key: "SALE", label: "Sale (POS)" },
  { key: "STOCK_IN", label: "Stock in" },
  { key: "STOCK_OUT", label: "Stock out" },
  { key: "RETURN", label: "Return" },
  { key: "TRADE_OUT", label: "Trade out" },
  { key: "TRADE_IN", label: "Trade in" },
  { key: "TRANSFER", label: "Transfer out" },
  { key: "TRANSFER_IN", label: "Transfer in" },
  { key: "PRODUCED", label: "Produced" },
];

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
    if (m.reason) d += ` · ${m.reason}`;
    return d;
  }
  if (m.kind === "TRADE_IN") {
    let d = TRADE_REASONS[m.trade_reason] ?? m.trade_reason ?? "—";
    if (m.reason) d += ` · ${m.reason}`;
    return d;
  }
  return m.reason || "—";
}

const COLUMNS = [
  {
    label: "Time",
    tdCls: "whitespace-nowrap tabular-nums text-slate-500 dark:text-slate-400",
    render: (m) => fmtT(m.created_at),
    card: { meta: true },
  },
  {
    label: "Type",
    render: (m) => {
      const meta = movementType(m);
      return <Badge tone={meta.tone}>{meta.label}</Badge>;
    },
    card: { badge: true },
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
    label: "In",
    align: "right",
    tdCls: "tabular-nums text-emerald-600 dark:text-emerald-400",
    render: (m) =>
      movementType(m).dir === "in" ? fmtNum(m.qty) : "",
    card: { order: 0 },
  },
  {
    label: "Out",
    align: "right",
    tdCls: "tabular-nums text-rose-600 dark:text-rose-400",
    render: (m) =>
      movementType(m).dir === "in" ? "" : fmtNum(m.qty),
    card: { order: 0 },
  },
  {
    label: "Details",
    tdCls: "text-slate-500 dark:text-slate-400",
    render: (m) => details(m),
    card: { span: 2, order: 2 },
  },
  {
    label: "By",
    tdCls: "text-slate-500 dark:text-slate-400",
    card: { meta: true },
    render: (m) => (
      <div>
        <span>{m.created_by_name || "—"}</span>
        {m.is_edited && (
          <p className="mt-0.5 text-[11px] font-semibold text-indigo-500 dark:text-indigo-400">
            edited by {m.edited_by_name || "—"}
          </p>
        )}
      </div>
    ),
  },
  {
    label: "",
    align: "center",
    render: (m) =>
      m.is_system ? (
        <Lock className="h-3.5 w-3.5 text-slate-200 dark:text-slate-700" />
      ) : (
        <Pencil className="h-3.5 w-3.5 text-slate-300 dark:text-slate-600" />
      ),
  },
];

const totals = (rows) => {
  let totalIn = 0;
  let totalOut = 0;
  for (const m of rows) {
    if (movementType(m).dir === "in") totalIn += Number(m.qty);
    else totalOut += Number(m.qty);
  }
  return [
    { content: "TOTALS", span: 4 },
    { content: fmtNum(totalIn) },
    { content: fmtNum(totalOut) },
    { content: "", span: 3 },
  ];
};

export default function StockMovementReport() {
  const toast = useToast();
  const feed = useStockFeed();
  const feats = useFeatureSections();
  // Production movements vanish from the report while the company has
  // the production section switched off — filter option and rows alike.
  const productionOn = featureEnabled(feats, "production_management");
  const [editing, setEditing] = useState(null);
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    if (feed?.version != null) setRefreshKey((k) => k + 1);
  }, [feed?.version]);

  return (
    <>
      <PdfReport
        title="Stock Movement Report"
        icon={ArrowLeftRight}
        blurb="Every recorded stock movement, categorised by day — stock ins, sales, stock outs, trades and transfers. Click a row to correct it — sale and return rows are locked to their receipt."
        endpoint="/reports/stock-movements/pdf/"
        filename="stock-movement-report.pdf"
        listEndpoint="/stock-movements/"
        columns={COLUMNS}
        totals={totals}
        typeOptions={TYPE_OPTIONS.filter(
          (t) => productionOn || t.key !== "PRODUCED"
        )}
        rowFilter={
          productionOn ? null : (m) => (m.type ?? m.kind) !== "PRODUCED"
        }
        defaultDateMode="day"
        groupByDay
        groupSummary={(rows) => {
          let inQty = 0;
          let outQty = 0;
          for (const m of rows) {
            if (movementType(m).dir === "in") inQty += Number(m.qty);
            else outQty += Number(m.qty);
          }
          return `In ${fmtNum(inQty)} · Out ${fmtNum(outQty)}`;
        }}
        onRowClick={setEditing}
        rowClickable={(m) => !m.is_system}
        refreshKey={refreshKey}
        emptyLabel="No stock movements match these filters."
      />
      <MovementEditModal
        open={editing !== null}
        movement={editing}
        onClose={() => setEditing(null)}
        onSaved={async (saved) => {
          setEditing(null);
          toast.success(`Movement for "${saved.item_name}" updated.`);
          setRefreshKey((k) => k + 1);
          feed?.refresh();
        }}
      />
    </>
  );
}
