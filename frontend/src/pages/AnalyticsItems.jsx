import { PackageOpen, Table2 } from "lucide-react";
import {
  AnalyticsShell,
  Empty,
  fmtNum,
  HBar,
  Panel,
  RawTable,
} from "../components/analytics";
import { useAuth } from "../context/AuthContext";

function TopItemsTable({ rows }) {
  return (
    <RawTable
      empty="No items sold in this range."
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
                {r.category ?? "Uncategorized"} · {r.unit_of_measure} ·{" "}
                {r.receipts} receipts
              </p>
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

function ItemsVisual({ items }) {
  const maxCategory = Math.max(
    ...(items?.by_category ?? []).map((c) => Number(c.amount)),
    0
  );
  if (!items) return null;
  return (
    <>
      <div className="grid gap-4 lg:grid-cols-2">
        {[
          { title: "Top items by revenue", rows: items.top_amount },
          { title: "Top items by quantity", rows: items.top_qty },
        ].map((t) => (
          <Panel
            key={t.title}
            icon={PackageOpen}
            title={t.title}
            sub="Sales & credit receipts"
            tone="from-indigo-600 to-violet-600"
          >
            <TopItemsTable rows={t.rows} />
          </Panel>
        ))}
      </div>

      <Panel
        icon={PackageOpen}
        title="Sales by category"
        sub="Value sold per item category"
        tone="from-violet-500 to-purple-600"
      >
        {items.by_category.length === 0 ? (
          <Empty text="No items sold in this range." />
        ) : (
          <div className="space-y-3.5 px-5 py-5">
            {items.by_category.map((c) => (
              <HBar
                key={c.category}
                label={`${c.category} · ${fmtNum(c.sold_qty)} units`}
                value={c.amount}
                max={maxCategory}
                tone="from-violet-500 to-purple-500"
              />
            ))}
          </div>
        )}
      </Panel>
    </>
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
    <>
      <div className="grid gap-4 lg:grid-cols-2">
        {[
          { title: "Top items by revenue", rows: items.top_amount },
          { title: "Top items by quantity", rows: items.top_qty },
        ].map((t) => (
          <Panel
            key={t.title}
            icon={Table2}
            title={t.title}
            sub="Sales & credit receipts"
            tone="from-indigo-600 to-violet-600"
          >
            <RawTable
              empty="No items sold in this range."
              minWidth="34rem"
              columns={ITEM_RAW_COLUMNS}
              rows={t.rows.map((r) => ({ ...r, _key: r.item }))}
            />
          </Panel>
        ))}
      </div>

      <Panel
        icon={Table2}
        title="Sales by category"
        sub="Value sold per item category"
        tone="from-violet-500 to-purple-600"
      >
        <RawTable
          empty="No items sold in this range."
          columns={[
            { key: "category", label: "Category" },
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
          ]}
          rows={items.by_category.map((c) => ({ ...c, _key: c.category }))}
        />
      </Panel>
    </>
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
          : "Top-selling items and category performance."
      }
      tone="from-violet-600 to-purple-600 shadow-violet-600/25"
      visual={(d) => <ItemsVisual items={d.items} />}
      raw={(d) => <ItemsRaw items={d.items} />}
    />
  );
}
