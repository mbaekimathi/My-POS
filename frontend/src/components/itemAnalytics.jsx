import { useState } from "react";
import {
  CalendarDays,
  ChevronDown,
  ChevronUp,
  PackageOpen,
  Tags,
} from "lucide-react";
import {
  Empty,
  fmtNum,
  HBar,
  Panel,
  RawTable,
} from "./analytics";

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

// Items (and combinations) behind one category row — `items.all`
// carries plain items, `items.combos` the combination sales (combo
// money stays on the combination line, so both are needed to cover
// the category total).
function categoryRows(items, category) {
  const norm = (c) => c || "Uncategorized";
  const plain = (items?.all ?? []).filter(
    (r) => norm(r.category) === category
  );
  const combos = (items?.combos ?? [])
    .filter((r) => norm(r.category) === category)
    .map((r) => ({ ...r, _combo: true }));
  return [...plain, ...combos].sort(
    (a, b) => Number(b.amount) - Number(a.amount)
  );
}

function ComboChip() {
  return (
    <span className="ml-1.5 rounded bg-fuchsia-100 px-1 py-px align-middle text-[9px] font-bold uppercase tracking-wide text-fuchsia-600 dark:bg-fuchsia-500/15 dark:text-fuchsia-300">
      combo
    </span>
  );
}

function ItemName({ r }) {
  return (
    <>
      <span className="font-medium text-slate-600 dark:text-slate-300">
        {r.item_name}
      </span>
      {r._combo && <ComboChip />}
      {r.components?.length > 0 && (
        <span className="block text-[10px] font-normal text-slate-400">
          {r.components.map((c) => `${c.name} ×${c.portions}`).join(", ")}
        </span>
      )}
    </>
  );
}

// Expanded item list under a category — the mini-table variant used
// by the Visual tab (the Raw tab folds items in as table rows).
function CategoryItems({ items, category }) {
  const rows = categoryRows(items, category);
  if (!rows.length)
    return (
      <p className="py-1.5 text-xs text-slate-400">
        No item rows in this range.
      </p>
    );
  return (
    <table className="w-full text-xs">
      <tbody className="divide-y divide-slate-100 dark:divide-white/5">
        {rows.map((r) => (
          <tr key={`${r._combo ? "c" : "i"}-${r.item}`}>
            <td className="py-1.5 pr-3 leading-tight">
              <ItemName r={r} />
            </td>
            <td className="whitespace-nowrap py-1.5 pr-3 text-right text-slate-400 tabular-nums">
              {fmtNum(r.sold_qty)}
            </td>
            <td className="py-1.5 text-right font-semibold tabular-nums">
              {fmtNum(r.amount)}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const toggleSet = (set, key) => {
  const next = new Set(set);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  return next;
};

const CAT_SUB =
  "Sales value generated per category — tap a category for its items";

export function CategoryVisual({ categories, items }) {
  const [open, setOpen] = useState(() => new Set());
  if (!categories) return null;
  const max = Math.max(...categories.map((c) => Number(c.amount)), 0);
  return (
    <Panel
      icon={Tags}
      title="Category performance"
      sub={CAT_SUB}
      tone="from-fuchsia-500 to-purple-600"
    >
      {categories.length === 0 ? (
        <Empty text="No sales in this range." />
      ) : (
        <div className="space-y-3.5 px-5 py-5">
          {categories.map((c) => {
            const isOpen = open.has(c.category);
            return (
              <div key={c.category}>
                <button
                  type="button"
                  onClick={() => setOpen((s) => toggleSet(s, c.category))}
                  aria-expanded={isOpen}
                  className="block w-full text-left"
                >
                  <div className="flex items-start gap-1.5">
                    <span className="mt-px shrink-0">
                      {isOpen ? (
                        <ChevronUp className="h-3.5 w-3.5 text-slate-400" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
                      )}
                    </span>
                    <div className="min-w-0 flex-1">
                      <HBar
                        label={`${c.category} · ${fmtNum(c.sold_qty)} sold`}
                        value={c.amount}
                        max={max}
                        tone="from-fuchsia-500 to-purple-500"
                      />
                    </div>
                  </div>
                </button>
                {isOpen && (
                  <div className="ml-5 mt-1.5 rounded-lg bg-slate-50 px-3 py-2 dark:bg-white/5">
                    <CategoryItems items={items} category={c.category} />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </Panel>
  );
}

export function CategoryRaw({ categories, items }) {
  const [open, setOpen] = useState(() => new Set());
  if (!categories) return null;
  const sum = categories.reduce(
    (acc, c) => ({
      sold_qty: acc.sold_qty + Number(c.sold_qty),
      amount: acc.amount + Number(c.amount),
    }),
    { sold_qty: 0, amount: 0 }
  );
  // Expanded categories fold their item rows in beneath them, keyed
  // "<category>::<item>" so RawTable keys stay unique.
  const rows = [];
  for (const c of categories) {
    rows.push({ ...c, _key: c.category });
    if (open.has(c.category)) {
      const subs = categoryRows(items, c.category);
      if (subs.length === 0) {
        rows.push({ _key: `${c.category}::empty`, _sub: true, _empty: true });
      } else {
        for (const r of subs)
          rows.push({
            ...r,
            _key: `${c.category}::${r._combo ? "c" : "i"}${r.item}`,
            _sub: true,
          });
      }
    }
  }
  if (categories.length) rows.push({ ...sum, _key: "total" });
  const num = (key) => (r) =>
    r._empty ? null : (
      <span
        className={
          r._key === "total"
            ? "font-bold"
            : r._sub
              ? "font-normal"
              : undefined
        }
      >
        {fmtNum(r[key] ?? 0)}
      </span>
    );
  return (
    <Panel
      icon={Tags}
      title="Category performance"
      sub={CAT_SUB}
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
              ) : r._empty ? (
                <span className="block pl-6 text-xs italic text-slate-400">
                  No item rows in this range.
                </span>
              ) : r._sub ? (
                <span className="block pl-6 leading-tight">
                  <ItemName r={r} />
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => setOpen((s) => toggleSet(s, r.category))}
                  aria-expanded={open.has(r.category)}
                  className="flex items-center gap-1.5 font-semibold leading-tight hover:text-fuchsia-600 dark:hover:text-fuchsia-300"
                >
                  {open.has(r.category) ? (
                    <ChevronUp className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                  )}
                  {r.category}
                </button>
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
              r._empty
                ? null
                : `${sum.amount > 0 ? ((Number(r.amount) / sum.amount) * 100).toFixed(1) : "0.0"}%`,
          },
        ]}
        rows={rows}
      />
    </Panel>
  );
}

// The movement ledger columns — colours follow direction/kind: stock in
// emerald (in), transfers sky/blue, trades amber/orange, outs rose/red,
// opening & closing neutral. Ins are signed "+", outs "−"; a zero cell
// renders as a dim dash so the real movement stands out.
const MV_COLORS = {
  opening: "text-slate-400 dark:text-slate-500",
  stock_in: "text-emerald-600 dark:text-emerald-400",
  transfer_in: "text-sky-600 dark:text-sky-400",
  transfer_out: "text-blue-600 dark:text-blue-400",
  trade_in: "text-amber-600 dark:text-amber-400",
  trade_out: "text-orange-600 dark:text-orange-400",
  stock_out: "text-rose-500 dark:text-rose-400",
  sold: "text-red-600 dark:text-red-400",
  closing: "font-bold text-slate-800 dark:text-slate-100",
};

const MOVEMENT = [
  { key: "opening", label: "Opening" },
  { key: "stock_in", label: "Stock In", sign: "+" },
  { key: "transfer_in", label: "Transfer In", sign: "+" },
  { key: "transfer_out", label: "Transfer Out", sign: "−" },
  { key: "trade_in", label: "Trade In", sign: "+" },
  { key: "trade_out", label: "Trade Out", sign: "−" },
  { key: "stock_out", label: "Stock Out", sign: "−" },
  { key: "sold", label: "Sold", sign: "−" },
  { key: "closing", label: "Closing" },
].map((c) => ({
  ...c,
  right: true,
  render: (r) => {
    const v = Number(r.movement?.[c.key] ?? 0);
    if (!v)
      return <span className="text-slate-300 dark:text-slate-600">–</span>;
    return (
      <span className={MV_COLORS[c.key]}>
        {c.sign ?? ""}
        {fmtNum(v)}
      </span>
    );
  },
}));

const MOVEMENT_COLUMNS = [
  COLUMNS[0],
  ...MOVEMENT,
  COLUMNS[2],
];

export function ItemsPanel({ items }) {
  if (!items) return null;
  const rows = (items.all ?? []).map((r) => ({ ...r, _key: r.item }));
  const hasMovement = rows.some((r) => r.movement);
  return (
    <Panel
      icon={PackageOpen}
      title={hasMovement ? "Item movement" : "Items sold"}
      sub={
        hasMovement
          ? `${fmtNum(rows.length)} items · opening → closing — stock in, transfers & trades in, out & sold`
          : `${fmtNum(rows.length)} items`
      }
      tone="from-violet-500 to-purple-600"
    >
      <RawTable
        empty="No items sold in this range."
        minWidth={hasMovement ? "64rem" : "26rem"}
        columns={hasMovement ? MOVEMENT_COLUMNS : COLUMNS}
        rows={rows}
      />
    </Panel>
  );
}

const fmtDayFull = (d) =>
  new Date(`${d}T00:00:00`).toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });

// The items page's list — confirmed-receipt lines tallied per
// (day, item), newest day first (`items.by_day` arrives ordered). A
// bold day header row carries the date, its item count and the day's
// totals, and drills into that day's confirmed receipts when the role
// can open the receipts list; item rows sit indented beneath it and a
// floating Total row closes the table.
export function DailyItems({ items, drill }) {
  if (!items) return null;
  const groups = [];
  for (const r of items.by_day ?? []) {
    let g = groups[groups.length - 1];
    if (!g || g.day !== r.day) {
      g = { day: r.day, n: 0, sold_qty: 0, amount: 0, lines: [] };
      groups.push(g);
    }
    g.lines.push(r);
    g.n += 1;
    g.sold_qty += Number(r.sold_qty);
    g.amount += Number(r.amount);
  }
  const rows = [];
  for (const g of groups) {
    rows.push({ ...g, lines: undefined, _key: `d-${g.day}`, _day: true });
    g.lines.forEach((r, j) =>
      rows.push({ ...r, _combo: r.combo, _key: `d-${g.day}-${j}` })
    );
  }
  if (groups.length)
    rows.push({
      _key: "total",
      sold_qty: groups.reduce((s, g) => s + g.sold_qty, 0),
      amount: groups.reduce((s, g) => s + g.amount, 0),
    });
  const num = (key) => (r) =>
    r._day || r._key === "total" ? (
      <span className="font-bold">{fmtNum(r[key])}</span>
    ) : (
      <span className="text-slate-500 dark:text-slate-400">
        {fmtNum(r[key])}
      </span>
    );
  const dayLink = (r) =>
    r._day && drill ? drill.receipts(r.day, "&status=CONFIRMED") : null;
  return (
    <Panel
      icon={CalendarDays}
      title="Items sold per day"
      sub={`${fmtNum(groups.length)} days · confirmed receipts only`}
      tone="from-violet-500 to-purple-600"
    >
      <RawTable
        empty="No confirmed sales in this range."
        minWidth="26rem"
        columns={[
          {
            key: "item_name",
            label: "Item",
            to: dayLink,
            render: (r) =>
              r._key === "total" ? (
                <span className="font-bold">Total</span>
              ) : r._day ? (
                <span className="font-bold leading-tight">
                  {fmtDayFull(r.day)}
                  <span className="ml-2 text-[11px] font-medium text-slate-400">
                    {fmtNum(r.n)} {r.n === 1 ? "item" : "items"}
                  </span>
                </span>
              ) : (
                <span className="block pl-5 leading-tight">
                  <ItemName r={r} />
                </span>
              ),
          },
          {
            key: "sold_qty",
            label: "Qty sold",
            right: true,
            render: num("sold_qty"),
          },
          {
            key: "amount",
            label: "Amount",
            right: true,
            to: dayLink,
            render: num("amount"),
          },
        ]}
        rows={rows}
      />
    </Panel>
  );
}
