import { Layers, List, PackageOpen, Table2 } from "lucide-react";
import { useState } from "react";
import {
  AnalyticsShell,
  Empty,
  fmtNum,
  Panel,
  RawTable,
} from "../components/analytics";
import { useAuth } from "../context/AuthContext";

function ItemTable({
  rows,
  empty = "No items sold in this range.",
  showCategory = true,
}) {
  return (
    <RawTable
      empty={empty}
      columns={[
        {
          key: "rank",
          label: "#",
          render: (r, i) => (
            <span className="text-slate-400 tabular-nums">{i + 1}</span>
          ),
        },
        {
          key: "item_name",
          label: "Item",
          render: (r) => (
            <>
              <p className="font-semibold leading-tight">{r.item_name}</p>
              <p className="text-[11px] text-slate-400">
                {showCategory ? `${r.category ?? "Uncategorized"} · ` : ""}
                {r.unit_of_measure} · {r.receipts} receipts
              </p>
              {r.components?.length > 0 && (
                <p className="text-[11px] text-slate-400">
                  {r.components
                    .map((c) => `${c.name} × ${fmtNum(c.portions)}`)
                    .join(" · ")}
                </p>
              )}
            </>
          ),
        },
        {
          key: "sold_qty",
          label: "Qty",
          right: true,
          render: (r) => (
            <span className="text-slate-500 dark:text-slate-400">
              {fmtNum(r.sold_qty)}
            </span>
          ),
        },
        {
          key: "amount",
          label: "Amount",
          right: true,
          render: (r) => fmtNum(r.amount),
        },
      ]}
      rows={rows.map((r) => ({ ...r, _key: r.item }))}
    />
  );
}

function groupByCategory(rows) {
  const map = new Map();
  for (const r of rows) {
    const key = r.category ?? "Uncategorized";
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(r);
  }
  return [...map.entries()]
    .map(([category, items]) => ({
      category,
      items: [...items].sort((a, b) => a.item_name.localeCompare(b.item_name)),
      sold_qty: items.reduce((s, r) => s + Number(r.sold_qty), 0),
      amount: items.reduce((s, r) => s + Number(r.amount), 0),
    }))
    .sort((a, b) => a.category.localeCompare(b.category));
}

function CategoryView({ rows }) {
  const groups = groupByCategory(rows);
  if (!groups.length) return <Empty text="No items sold in this range." />;
  return (
    <div className="divide-y divide-slate-100 dark:divide-white/5">
      {groups.map((g) => (
        <div key={g.category}>
          <div className="flex items-baseline justify-between gap-3 bg-slate-50/60 px-5 py-3 dark:bg-white/[0.03]">
            <p className="font-display text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              {g.category}
            </p>
            <p className="text-xs font-semibold tabular-nums text-slate-500 dark:text-slate-400">
              {fmtNum(g.sold_qty)} units · {fmtNum(g.amount)}
            </p>
          </div>
          <ItemTable rows={g.items} showCategory={false} />
        </div>
      ))}
    </div>
  );
}

const VIEWS = [
  { key: "category", label: "By category", icon: Layers },
  { key: "az", label: "Items A–Z", icon: List },
];

function ItemsVisual({ items }) {
  const [view, setView] = useState("category");
  if (!items) return null;
  const all = items.all ?? [];
  return (
    <Panel
      icon={PackageOpen}
      title="All items sold"
      sub={`${fmtNum(all.length)} items · combo components tallied`}
      tone="from-violet-500 to-purple-600"
      right={
        <div className="flex rounded-xl bg-slate-100 p-1 dark:bg-white/5">
          {VIEWS.map((v) => (
            <button
              key={v.key}
              onClick={() => setView(v.key)}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition-all ${
                view === v.key
                  ? "bg-white text-indigo-600 shadow-sm dark:bg-white/10 dark:text-indigo-300"
                  : "text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200"
              }`}
            >
              <v.icon className="h-3.5 w-3.5" />
              {v.label}
            </button>
          ))}
        </div>
      }
    >
      {view === "category" ? (
        <CategoryView rows={all} />
      ) : all.length ? (
        <ItemTable rows={all} />
      ) : (
        <Empty text="No items sold in this range." />
      )}
    </Panel>
  );
}

const ITEM_RAW_COLUMNS = [
  { key: "rank", label: "#", render: (r, i) => i + 1 },
  { key: "item_name", label: "Item" },
  {
    key: "category",
    label: "Category",
    render: (r) => r.category ?? "Uncategorized",
  },
  { key: "unit_of_measure", label: "UoM" },
  {
    key: "receipts",
    label: "Receipts",
    right: true,
    render: (r) => fmtNum(r.receipts),
  },
  {
    key: "sold_qty",
    label: "Qty",
    right: true,
    render: (r) => fmtNum(r.sold_qty),
  },
  {
    key: "amount",
    label: "Amount",
    right: true,
    render: (r) => fmtNum(r.amount),
  },
];

function ItemsRaw({ items }) {
  if (!items) return null;
  return (
    <Panel
      icon={Table2}
      title="All items sold"
      sub={`${fmtNum(items.all?.length ?? 0)} items · A–Z · combo components tallied`}
      tone="from-indigo-600 to-violet-600"
    >
      <RawTable
        empty="No items sold in this range."
        minWidth="34rem"
        columns={ITEM_RAW_COLUMNS}
        rows={(items.all ?? []).map((r) => ({ ...r, _key: r.item }))}
      />
    </Panel>
  );
}

export default function AnalyticsItems() {
  const { user } = useAuth();
  const selfOnly = user?.role === "BRANCH_EMPLOYEE";
  return (
    <AnalyticsShell
      icon={PackageOpen}
      title="Item Analytics"
      blurb={
        selfOnly
          ? "Items sold on receipts you've served."
          : "Every item sold in the period — by category or listed A–Z."
      }
      tone="from-violet-600 to-purple-600 shadow-violet-600/25"
      visual={(d) => <ItemsVisual items={d.items} />}
      raw={(d) => <ItemsRaw items={d.items} />}
    />
  );
}
