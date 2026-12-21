import { PackageOpen, Tags } from "lucide-react";
import {
  AnalyticsShell,
  Empty,
  fmtNum,
  HBar,
  Panel,
  RawTable,
} from "../components/analytics";
import { useAuth } from "../context/AuthContext";

const COLUMNS = [
  {
    key: "item_name",
    label: "Item",
    render: (r) => (
      <span className="font-semibold leading-tight">{r.item_name}</span>
    ),
  },
  {
    key: "sold_qty",
    label: "Qty sold",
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
];

function CategoryVisual({ categories }) {
  if (!categories) return null;
  const max = Math.max(...categories.map((c) => Number(c.amount)), 0);
  return (
    <Panel
      icon={Tags}
      title="Category performance"
      sub="Sales value generated per category"
      tone="from-fuchsia-500 to-purple-600"
    >
      {categories.length === 0 ? (
        <Empty text="No sales in this range." />
      ) : (
        <div className="space-y-3.5 px-5 py-5">
          {categories.map((c) => (
            <HBar
              key={c.category}
              label={`${c.category} · ${fmtNum(c.sold_qty)} sold`}
              value={c.amount}
              max={max}
              tone="from-fuchsia-500 to-purple-500"
            />
          ))}
        </div>
      )}
    </Panel>
  );
}

function CategoryRaw({ categories }) {
  if (!categories) return null;
  const sum = categories.reduce(
    (acc, c) => ({
      sold_qty: acc.sold_qty + Number(c.sold_qty),
      amount: acc.amount + Number(c.amount),
    }),
    { sold_qty: 0, amount: 0 }
  );
  const num = (key) => (r) => (
    <span className={r._key === "total" ? "font-bold" : undefined}>
      {fmtNum(r[key] ?? 0)}
    </span>
  );
  return (
    <Panel
      icon={Tags}
      title="Category performance"
      sub="Sales value generated per category"
      tone="from-fuchsia-500 to-purple-600"
    >
      <RawTable
        empty="No sales in this range."
        columns={[
          {
            key: "category",
            label: "Category",
            render: (r) =>
              r._key === "total" ? (
                <span className="font-bold">Total</span>
              ) : (
                <span className="font-semibold leading-tight">
                  {r.category}
                </span>
              ),
          },
          {
            key: "sold_qty",
            label: "Qty sold",
            right: true,
            className: "text-slate-500 dark:text-slate-400",
            render: num("sold_qty"),
          },
          { key: "amount", label: "Amount", right: true, render: num("amount") },
          {
            key: "share",
            label: "Share",
            right: true,
            render: (r) =>
              `${sum.amount > 0 ? ((Number(r.amount) / sum.amount) * 100).toFixed(1) : "0.0"}%`,
          },
        ]}
        rows={[
          ...categories.map((c) => ({ ...c, _key: c.category })),
          ...(categories.length ? [{ ...sum, _key: "total" }] : []),
        ]}
      />
    </Panel>
  );
}

function ItemsPanel({ items }) {
  if (!items) return null;
  return (
    <Panel
      icon={PackageOpen}
      title="Items sold"
      sub={`${fmtNum(items.all?.length ?? 0)} items`}
      tone="from-violet-500 to-purple-600"
    >
      <RawTable
        empty="No items sold in this range."
        columns={COLUMNS}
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
          : "Every item in the period — all sales, credits and gifts, paid or not."
      }
      tone="from-violet-600 to-purple-600 shadow-violet-600/25"
      visual={(d) => (
        <>
          <CategoryVisual categories={d.items?.by_category} />
          <ItemsPanel items={d.items} />
        </>
      )}
      raw={(d) => (
        <>
          <CategoryRaw categories={d.items?.by_category} />
          <ItemsPanel items={d.items} />
        </>
      )}
    />
  );
}
