import {
  Boxes,
  ChevronDown,
  ChevronUp,
  Factory,
  Search,
  ShoppingBasket,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import DashboardLayout from "../components/DashboardLayout";
import DateFilter from "../components/DateFilter";
import { iso, useDateRange, withRange } from "../lib/dateRange";
import PageHero from "../components/PageHero";
import { Badge, Card, ErrorState, Spinner } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useStockFeed } from "../context/StockFeedContext";
import { useToast } from "../context/ToastContext";
import StockBranchPicker from "../components/StockBranchPicker";
import { api, roleBase } from "../lib/api";
import {
  featureEnabled,
  preferredStoreSection,
  useFeatureSections,
} from "../lib/sections";
import { useStockBranch, withStockBranch } from "../lib/stockBranch";
import { productionNav } from "../lib/storeNav";

const fmtNum = (v) =>
  Number(v).toLocaleString(undefined, { maximumFractionDigits: 6 });

const TABS = [
  { key: "COUNTER", label: "Counter Items", icon: ShoppingBasket },
  { key: "SHELF", label: "Shelf Items", icon: Boxes },
];

const MOVE_META = {
  PRODUCED: { label: "PRODUCED", tone: "emerald" },
  TRADE_IN: { label: "RETURNED", tone: "sky" },
  TRADE_OUT: { label: "USED", tone: "amber" },
};

const moveMeta = (m) => MOVE_META[m.kind] ?? MOVE_META.TRADE_OUT;

const fieldCls =
  "w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 shadow-sm transition-all placeholder:text-slate-400 hover:border-slate-300 focus:outline-none focus:ring-4 focus:border-amber-500 focus:ring-amber-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:placeholder:text-slate-500 dark:hover:border-white/20 dark:focus:border-amber-400";

export default function ProductionManagement() {
  const { user } = useAuth();
  const toast = useToast();
  const base = roleBase(user);
  const [stockBranch, setStockBranch] = useStockBranch(user);
  const nav = useMemo(() => productionNav(base), [base]);

  const [items, setItems] = useState([]);
  const [links, setLinks] = useState([]);
  const [moves, setMoves] = useState([]);
  const [moveSums, setMoveSums] = useState({ used: {}, produced: {} });
  const [soldMap, setSoldMap] = useState({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);

  const [tab, setTab] = useState("COUNTER");
  const feats = useFeatureSections();
  // A switched-off store half can't be a matrix side — its tab hides
  // and the pick falls back to the enabled section.
  const effTab = preferredStoreSection(feats, tab);
  const [search, setSearch] = useState("");
  const [expanded, setExpanded] = useState({});
  const today = iso(new Date());
  const { range, onRange } = useDateRange({ from: today, to: today });

  const load = useCallback(
    async ({ silent = false } = {}) => {
      if (!silent) setLoading(true);
      try {
        const qs = withRange(range).toString();
        const [itemData, linkData, traded, returned, produced, sales] =
          await Promise.all([
            api(withStockBranch("/items/", stockBranch)),
            api(withStockBranch("/production-links/", stockBranch)),
            api(
              withStockBranch(
                `/stock-movements/?kind=TRADE_OUT&trade_reason=PRODUCTION${
                  qs ? `&${qs}` : ""
                }`,
                stockBranch
              )
            ),
            api(
              withStockBranch(
                `/stock-movements/?kind=TRADE_IN&trade_reason=PRODUCTION${
                  qs ? `&${qs}` : ""
                }`,
                stockBranch
              )
            ),
            api(
              withStockBranch(
                `/stock-movements/?kind=PRODUCED${qs ? `&${qs}` : ""}`,
                stockBranch
              )
            ),
            api(`/branches/sales-summary/${qs ? `?${qs}` : ""}`),
          ]);
        setItems(itemData);
        setLinks(linkData);
        setMoves(
          [...traded, ...returned, ...produced]
            .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
            .slice(0, 100)
        );
        const sumByItem = (list) => {
          const m = {};
          for (const mv of list) {
            m[mv.item] = (m[mv.item] ?? 0) + Number(mv.qty);
          }
          return m;
        };
        // "Used" is the stock production still holds — returns shrink it.
        const used = sumByItem(traded);
        for (const [k, v] of Object.entries(sumByItem(returned))) {
          used[k] = (used[k] ?? 0) - v;
        }
        setMoveSums({ used, produced: sumByItem(produced) });
        setSoldMap(
          Object.fromEntries(sales.map((r) => [r.item, Number(r.qty)]))
        );
        setLoadError(null);
      } catch (err) {
        setLoadError(err.message);
        if (!silent) toast.error(err.message);
      } finally {
        setLoading(false);
      }
    },
    [range, toast, stockBranch]
  );

  useEffect(() => {
    load();
  }, [load]);

  const feed = useStockFeed();
  useEffect(() => {
    if (feed?.version != null) load({ silent: true });
  }, [feed?.version, load]);

  // Per shelf item: shelf units implied by sold portions of linked counter
  // items (each sold portion consumed 1/yield shelf units).
  const shelfUsage = useMemo(() => {
    const usage = {};
    for (const l of links) {
      const sold = soldMap[l.counter_item] ?? 0;
      if (sold > 0) {
        usage[l.shelf_item] =
          (usage[l.shelf_item] ?? 0) + sold / Number(l.yield_qty);
      }
    }
    return usage;
  }, [links, soldMap]);

  const linkCounts = useMemo(() => {
    const key = effTab === "SHELF" ? "shelf_item" : "counter_item";
    const counts = {};
    for (const l of links) {
      counts[l[key]] = (counts[l[key]] ?? 0) + 1;
    }
    return counts;
  }, [links, effTab]);

  const query = search.trim().toUpperCase();
  const visible = items
    .filter((i) => i.section === effTab && (linkCounts[i.id] ?? 0) > 0)
    .filter(
      (i) =>
        !query ||
        i.name.includes(query) ||
        (i.category?.name ?? "").includes(query)
    );

  const isShelf = effTab === "SHELF";

  // Report rows: per-item stock, movement and sales figures for the period.
  const rows = visible.map((item) => {
    const sold = soldMap[item.id] ?? 0;
    const stock = Number(item.stock_qty);
    return {
      item,
      stock,
      sold,
      produced: moveSums.produced[item.id] ?? 0,
      used: moveSums.used[item.id] ?? 0,
      implied: shelfUsage[item.id] ?? 0,
      toProduce: Math.max(0, sold - stock),
      linked: linkCounts[item.id] ?? 0,
    };
  });

  // Highest-transacting items first — sold for counter, used for shelf.
  rows.sort(
    (a, b) =>
      (isShelf ? b.used - a.used : b.sold - a.sold) ||
      a.item.name.localeCompare(b.item.name)
  );

  const totals = rows.reduce(
    (t, r) => ({
      stock: t.stock + r.stock,
      sold: t.sold + r.sold,
      produced: t.produced + r.produced,
      used: t.used + r.used,
      implied: t.implied + r.implied,
      toProduce: t.toProduce + r.toProduce,
      linked: t.linked + r.linked,
    }),
    {
      stock: 0,
      sold: 0,
      produced: 0,
      used: 0,
      implied: 0,
      toProduce: 0,
      linked: 0,
    }
  );

  const linkMap = useMemo(() => {
    const m = new Map();
    for (const l of links) m.set(`${l.shelf_item}:${l.counter_item}`, l);
    return m;
  }, [links]);

  // Matrix columns: every opposite-section item linked to a visible row.
  const rowKey = isShelf ? "shelf_item" : "counter_item";
  const colKey = isShelf ? "counter_item" : "shelf_item";
  const rowIds = new Set(visible.map((i) => i.id));
  const colIds = new Set();
  for (const l of links) {
    if (rowIds.has(l[rowKey])) colIds.add(l[colKey]);
  }
  const colItems = items
    .filter((i) => colIds.has(i.id))
    .sort((a, b) => a.name.localeCompare(b.name));

  return (
    <DashboardLayout nav={nav} title="Production Management">
      <div className="mx-auto max-w-5xl">
        <PageHero
          icon={Factory}
          tone="amber"
          title="Production Management"
          sub="Counter-item sales drive shelf usage — open an item for its full production breakdown."
        />

        <div className="mb-5 flex flex-wrap items-center gap-3">
          <div className="inline-flex gap-1 rounded-xl border border-slate-200 p-1 dark:border-white/10">
            {TABS.filter((t) =>
              featureEnabled(
                feats,
                t.key === "SHELF" ? "store_shelf" : "store_counter"
              )
            ).map((t) => (
              <button
                key={t.key}
                onClick={() => {
                  setTab(t.key);
                  setSearch("");
                }}
                className={`flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition-colors ${
                  effTab === t.key
                    ? "bg-gradient-to-r from-amber-500 to-orange-600 text-white shadow-md shadow-amber-600/30"
                    : "text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-white/10"
                }`}
              >
                <t.icon className="h-4 w-4" />
                {t.label}
              </button>
            ))}
          </div>
          <div className="relative min-w-44 flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value.toUpperCase())}
              placeholder={
                effTab === "SHELF"
                  ? "SEARCH SHELF ITEMS"
                  : "SEARCH COUNTER ITEMS"
              }
              autoComplete="off"
              className={`${fieldCls} py-2 pl-9 uppercase`}
            />
          </div>
          <DateFilter
            onChange={onRange}
            defaultMode="day"
            className="w-full"
          />
          <StockBranchPicker
            branch={stockBranch}
            onChange={setStockBranch}
          />
        </div>

        <Card className="overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 px-4 py-4 sm:px-5 dark:border-white/5">
            <div>
              <h3 className="font-display font-semibold">
                {isShelf
                  ? "Shelf × counter matrix"
                  : "Counter × shelf matrix"}
              </h3>
              <p className="mt-0.5 text-xs text-slate-400">
                Each cell is the portions of the counter item produced from 1
                unit of the shelf source. Live stock refreshes automatically.
              </p>
              <p className="mt-1 text-[11px] font-medium text-slate-400 sm:hidden">
                Tap the arrow for the linked-item breakdown
              </p>
            </div>
            <Badge tone="amber">{visible.length}</Badge>
          </div>
          {loading ? (
            <div className="flex justify-center py-16">
              <Spinner />
            </div>
          ) : loadError && visible.length === 0 ? (
            <ErrorState message={loadError} onRetry={load} />
          ) : visible.length === 0 ? (
            <p className="px-6 py-16 text-center text-sm text-slate-400">
              No linked {isShelf ? "shelf" : "counter"} items. Set up links in
              Production Settings.
            </p>
          ) : (
            <>
            {/* Mobile: expandable list — fits the screen */}
            <ul className="divide-y divide-slate-100 sm:hidden dark:divide-white/5">
              {rows.map((r) => {
                const open = !!expanded[r.item.id];
                const stat = isShelf ? r.implied : r.sold;
                return (
                  <li
                    key={r.item.id}
                    className={`px-4 py-3 ${
                      r.item.is_suspended ? "opacity-50" : ""
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <Link
                        to={`${base}/production-management/${
                          isShelf ? "shelf" : "counter"
                        }/${r.item.id}`}
                        className="min-w-0 flex-1"
                      >
                        <p className="truncate text-sm font-semibold">
                          {r.item.name}
                        </p>
                        <p className="truncate text-xs text-slate-400">
                          {r.item.category?.name ?? "UNCATEGORIZED"} ·{" "}
                          {`${fmtNum(r.stock)} ${r.item.unit_of_measure} in stock`}
                        </p>
                      </Link>
                      <div className="shrink-0 text-right">
                        <p
                          className={`font-display text-sm font-bold tabular-nums ${
                            isShelf
                              ? "text-amber-600 dark:text-amber-400"
                              : "text-emerald-600 dark:text-emerald-400"
                          }`}
                        >
                          {fmtNum(stat)}
                        </p>
                        <p className="text-[9px] font-bold uppercase tracking-wider text-slate-400">
                          {isShelf ? "Used" : "Sold"}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setExpanded((prev) => ({
                            ...prev,
                            [r.item.id]: !prev[r.item.id],
                          }))
                        }
                        aria-label={`Toggle links for ${r.item.name}`}
                        aria-expanded={open}
                        className="shrink-0 rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 dark:hover:bg-white/10"
                      >
                        {open ? (
                          <ChevronUp className="h-4 w-4" />
                        ) : (
                          <ChevronDown className="h-4 w-4" />
                        )}
                      </button>
                    </div>
                    <p className="mt-1 text-[11px] text-slate-400">
                      {r.linked} linked {isShelf ? "counter" : "shelf"} item
                      {r.linked === 1 ? "" : "s"}
                    </p>
                    {open && (
                      <ul className="mt-2 space-y-1 rounded-xl bg-slate-50 p-2.5 dark:bg-white/[0.04]">
                        {colItems.map((c) => {
                          const l = linkMap.get(
                            isShelf
                              ? `${r.item.id}:${c.id}`
                              : `${c.id}:${r.item.id}`
                          );
                          if (!l) return null;
                          return (
                            <li
                              key={c.id}
                              className="flex items-center justify-between gap-2 text-xs"
                            >
                              <Link
                                to={`${base}/production-management/${
                                  isShelf ? "counter" : "shelf"
                                }/${c.id}`}
                                className="min-w-0 truncate font-semibold text-slate-600 transition-colors hover:text-amber-600 dark:text-slate-300 dark:hover:text-amber-400"
                              >
                                {c.name}
                              </Link>
                              <span className="shrink-0 font-display font-bold tabular-nums text-amber-600 dark:text-amber-400">
                                {fmtNum(l.yield_qty)} {l.counter_unit}
                              </span>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ul>

            {/* Tablet / desktop: sticky-column matrix */}
            <div className="scroll-slim hidden max-h-[calc(100dvh-7rem)] overflow-auto sm:block">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200/80 bg-slate-50/60 text-xs uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                    <th className="sticky left-0 top-0 z-30 min-w-40 border-b border-slate-200/80 bg-slate-50 px-3 py-3 font-semibold sm:min-w-52 sm:px-5 dark:border-white/5 dark:bg-[#0a0f1e]">
                      {isShelf ? "Shelf item" : "Counter item"}
                    </th>
                    <th className="sticky top-0 z-20 min-w-20 border-b border-slate-200/80 bg-slate-50 px-3 py-3 text-right font-semibold dark:border-white/5 dark:bg-[#0a0f1e]">
                      Live stock
                    </th>
                    <th className="sticky top-0 z-20 min-w-16 border-b border-slate-200/80 bg-slate-50 px-3 py-3 text-right font-semibold dark:border-white/5 dark:bg-[#0a0f1e]">
                      {isShelf ? "Used" : "Sold"}
                    </th>
                    {colItems.map((c) => (
                      <th
                        key={c.id}
                        className="sticky top-0 z-20 w-10 min-w-10 border-b border-slate-200/80 bg-slate-50 px-1 py-3 text-center align-bottom font-semibold dark:border-white/5 dark:bg-[#0a0f1e]"
                      >
                        <Link
                          to={`${base}/production-management/${
                            isShelf ? "counter" : "shelf"
                          }/${c.id}`}
                          title={`${c.name} (${c.unit_of_measure})`}
                          className="inline-block max-h-28 overflow-hidden whitespace-nowrap align-bottom transition-colors [writing-mode:vertical-rl] rotate-180 hover:text-amber-600 sm:max-h-36 dark:hover:text-amber-400"
                        >
                          {c.name}
                        </Link>
                      </th>
                    ))}
                    <th className="sticky top-0 z-20 min-w-16 border-b border-slate-200/80 bg-slate-50 px-3 py-3 text-right font-semibold sm:px-5 dark:border-white/5 dark:bg-[#0a0f1e]">
                      {isShelf ? "Items" : "Sources"}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                  {rows.map((r) => {
                    const stat = isShelf ? r.implied : r.sold;
                    return (
                      <tr
                        key={r.item.id}
                        className={`transition-colors hover:bg-slate-50/70 dark:hover:bg-white/[0.03] ${
                          r.item.is_suspended ? "opacity-50" : ""
                        }`}
                      >
                        <td className="sticky left-0 z-10 min-w-40 bg-white px-3 py-3 sm:min-w-52 sm:px-5 dark:bg-[#0a0f1e]">
                          <Link
                            to={`${base}/production-management/${
                              isShelf ? "shelf" : "counter"
                            }/${r.item.id}`}
                            className="group block"
                          >
                            <p className="truncate text-sm font-semibold transition-colors group-hover:text-amber-600 dark:group-hover:text-amber-400">
                              {r.item.name}
                            </p>
                            <p className="truncate text-xs font-normal normal-case tracking-normal text-slate-400">
                              {r.item.category?.name ?? "UNCATEGORIZED"}
                            </p>
                          </Link>
                        </td>
                        <td className="px-3 py-3 text-right">
                          <span
                            className={`font-display font-bold tabular-nums ${
                              r.stock <= 0
                                ? "text-rose-600 dark:text-rose-400"
                                : "text-sky-600 dark:text-sky-400"
                            }`}
                          >
                            {fmtNum(r.stock)}
                          </span>
                          <span className="ml-1 text-[10px] font-semibold uppercase text-slate-400">
                            {r.item.unit_of_measure}
                          </span>
                        </td>
                        <td
                          className={`px-3 py-3 text-right font-display font-bold tabular-nums ${
                            isShelf
                              ? "text-amber-600 dark:text-amber-400"
                              : "text-emerald-600 dark:text-emerald-400"
                          }`}
                        >
                          {fmtNum(stat)}
                        </td>
                        {colItems.map((c) => {
                          const l = linkMap.get(
                            isShelf
                              ? `${r.item.id}:${c.id}`
                              : `${c.id}:${r.item.id}`
                          );
                          return (
                            <td
                              key={c.id}
                              className="px-1 py-3 text-center tabular-nums"
                            >
                              {l ? (
                                <span
                                  title={`1 ${l.shelf_unit} ${l.shelf_item_name} → ${fmtNum(l.yield_qty)} ${l.counter_unit} ${l.counter_item_name}`}
                                  className="font-display text-xs font-bold text-amber-600 dark:text-amber-400"
                                >
                                  {fmtNum(l.yield_qty)}
                                </span>
                              ) : (
                                <span className="text-slate-200 dark:text-slate-700">
                                  ·
                                </span>
                              )}
                            </td>
                          );
                        })}
                        <td className="px-3 py-3 text-right font-display font-bold tabular-nums sm:px-5">
                          {r.linked}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-slate-200 bg-slate-100/70 dark:border-white/10 dark:bg-white/[0.05]">
                    <td className="sticky left-0 z-10 bg-slate-100 px-3 py-3 sm:px-5 dark:bg-[#0a0f1e]">
                      <p className="font-display text-sm font-bold">
                        TOTALS
                      </p>
                      <p className="text-xs font-normal text-slate-400">
                        {rows.length} item{rows.length === 1 ? "" : "s"}
                      </p>
                    </td>
                    <td className="px-3 py-3 text-right font-display font-bold tabular-nums text-sky-600 dark:text-sky-400">
                      {fmtNum(totals.stock)}
                    </td>
                    <td
                      className={`px-3 py-3 text-right font-display font-bold tabular-nums ${
                        isShelf
                          ? "text-amber-600 dark:text-amber-400"
                          : "text-emerald-600 dark:text-emerald-400"
                      }`}
                    >
                      {fmtNum(isShelf ? totals.implied : totals.sold)}
                    </td>
                    {colItems.map((c) => {
                      const colTotal = rows.reduce((acc, r) => {
                        const l = linkMap.get(
                          isShelf
                            ? `${r.item.id}:${c.id}`
                            : `${c.id}:${r.item.id}`
                        );
                        return acc + (l ? Number(l.yield_qty) : 0);
                      }, 0);
                      return (
                        <td
                          key={c.id}
                          className="px-1 py-3 text-center font-display text-xs font-bold tabular-nums text-amber-600 dark:text-amber-400"
                        >
                          {colTotal ? (
                            fmtNum(colTotal)
                          ) : (
                            <span className="text-slate-200 dark:text-slate-700">
                              ·
                            </span>
                          )}
                        </td>
                      );
                    })}
                    <td className="px-3 py-3 text-right font-display font-bold tabular-nums sm:px-5">
                      {totals.linked}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
            </>
          )}
        </Card>

        {!loading && rows.length > 0 && (
        <Card className="mt-6 overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 px-4 py-4 sm:px-5 dark:border-white/5">
            <div>
              <h3 className="font-display font-semibold">
                {isShelf
                  ? "Shelf items — usage report"
                  : "Counter items — production report"}
              </h3>
              <p className="mt-0.5 text-xs text-slate-400">
                {isShelf
                  ? "Used = shelf units traded out to production in the period · Implied = usage the linked counter-item sales imply (sold ÷ yield)."
                  : "Sold = portions sold in the period · Produced = portions stocked in from production · To Produce = max(0, sold − stock)."}
              </p>
              <p className="mt-1 text-[11px] font-medium text-slate-400 sm:hidden">
                Tap an item for its full breakdown
              </p>
            </div>
            <Badge tone="amber">{visible.length}</Badge>
          </div>
          <>
            {/* Mobile: stacked report cards — fits the screen */}
            <ul className="divide-y divide-slate-100 sm:hidden dark:divide-white/5">
              {rows.map((r) => (
                <li
                  key={r.item.id}
                  className={r.item.is_suspended ? "opacity-50" : ""}
                >
                  <Link
                    to={`${base}/production-management/${
                      isShelf ? "shelf" : "counter"
                    }/${r.item.id}`}
                    className="block px-4 py-3"
                  >
                    <div className="flex items-center gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <p className="truncate text-sm font-semibold">
                            {r.item.name}
                          </p>
                          {r.item.is_suspended && (
                            <Badge tone="rose">SUSPENDED</Badge>
                          )}
                          {!r.item.track_stock && (
                            <Badge tone="slate">TRACKING OFF</Badge>
                          )}
                        </div>
                        <p className="truncate text-xs text-slate-400">
                          {r.item.category?.name ?? "UNCATEGORIZED"} ·{" "}
                          {r.item.unit_of_measure}
                        </p>
                      </div>
                      <div className="shrink-0 text-right">
                        <p
                          className={`font-display text-sm font-bold tabular-nums ${
                            isShelf
                              ? "text-amber-600 dark:text-amber-400"
                              : "text-emerald-600 dark:text-emerald-400"
                          }`}
                        >
                          {fmtNum(isShelf ? r.used : r.sold)}
                        </p>
                        <p className="text-[9px] font-bold uppercase tracking-wider text-slate-400">
                          {isShelf ? "Used" : "Sold"}
                        </p>
                      </div>
                    </div>
                    <div className="mt-2.5 grid grid-cols-3 gap-1.5">
                      {(isShelf
                        ? [
                            ["Live stock", r.stock],
                            [
                              "Used",
                              r.used,
                              "text-amber-600 dark:text-amber-400",
                            ],
                            [
                              "Implied",
                              r.implied,
                              "text-indigo-600 dark:text-indigo-400",
                            ],
                            ["Linked", r.linked, "font-semibold"],
                          ]
                        : [
                            ["Live stock", r.stock],
                            [
                              "Sold",
                              r.sold,
                              "text-emerald-600 dark:text-emerald-400",
                            ],
                            [
                              "Produced",
                              r.produced,
                              "text-indigo-600 dark:text-indigo-400",
                            ],
                            [
                              "To produce",
                              r.toProduce,
                              r.toProduce > 0
                                ? "font-semibold text-amber-600 dark:text-amber-400"
                                : "text-slate-500 dark:text-slate-400",
                            ],
                            ["Sources", r.linked, "font-semibold"],
                          ]
                      ).map(([label, v, cls]) => (
                        <div
                          key={label}
                          className="rounded-lg bg-slate-50 px-2 py-1.5 dark:bg-white/[0.04]"
                        >
                          <p className="text-[9px] font-bold uppercase tracking-wider text-slate-400">
                            {label}
                          </p>
                          <p
                            className={`mt-0.5 text-xs tabular-nums ${cls ?? ""}`}
                          >
                            {fmtNum(v)}
                          </p>
                        </div>
                      ))}
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
            <div className="border-t border-slate-200/80 bg-slate-50/40 px-4 py-4 sm:hidden dark:border-white/5 dark:bg-white/[0.02]">
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Totals · {rows.length} item{rows.length === 1 ? "" : "s"}
              </p>
              <div className="mt-2 grid grid-cols-3 gap-1.5">
                {(isShelf
                  ? [
                      ["Live stock", totals.stock],
                      [
                        "Used",
                        totals.used,
                        "text-amber-600 dark:text-amber-400",
                      ],
                      [
                        "Implied",
                        totals.implied,
                        "text-indigo-600 dark:text-indigo-400",
                      ],
                      ["Linked", totals.linked, "font-semibold"],
                    ]
                  : [
                      ["Live stock", totals.stock],
                      [
                        "Sold",
                        totals.sold,
                        "text-emerald-600 dark:text-emerald-400",
                      ],
                      [
                        "Produced",
                        totals.produced,
                        "text-indigo-600 dark:text-indigo-400",
                      ],
                      [
                        "To produce",
                        totals.toProduce,
                        "font-semibold text-amber-600 dark:text-amber-400",
                      ],
                      ["Sources", totals.linked, "font-semibold"],
                    ]
                ).map(([label, v, cls]) => (
                  <div
                    key={label}
                    className="rounded-lg bg-white px-2 py-1.5 dark:bg-white/[0.06]"
                  >
                    <p className="text-[9px] font-bold uppercase tracking-wider text-slate-400">
                      {label}
                    </p>
                    <p
                      className={`mt-0.5 text-xs font-semibold tabular-nums ${cls ?? ""}`}
                    >
                      {fmtNum(v)}
                    </p>
                  </div>
                ))}
              </div>
            </div>

            {/* Tablet / desktop: report table with totals */}
            <div className="scroll-slim hidden max-h-[calc(100dvh-7rem)] overflow-auto sm:block">
              <table className="w-full min-w-[44rem] text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200/80 bg-slate-50/60 text-xs uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                    <th className="sticky left-0 top-0 z-30 min-w-40 border-b border-slate-200/80 bg-slate-50 px-3 py-3.5 font-semibold sm:min-w-52 sm:px-5 dark:border-white/5 dark:bg-[#0a0f1e]">
                      {isShelf ? "Shelf item" : "Counter item"}
                    </th>
                    <th className="sticky top-0 z-20 border-b border-slate-200/80 bg-slate-50 px-3 py-3.5 font-semibold dark:border-white/5 dark:bg-[#0a0f1e]">
                      Unit
                    </th>
                    <th className="sticky top-0 z-20 border-b border-slate-200/80 bg-slate-50 px-3 py-3.5 text-right font-semibold dark:border-white/5 dark:bg-[#0a0f1e]">
                      Live stock
                    </th>
                    {isShelf ? (
                      <>
                        <th className="sticky top-0 z-20 border-b border-slate-200/80 bg-slate-50 px-3 py-3.5 text-right font-semibold dark:border-white/5 dark:bg-[#0a0f1e]">
                          Used
                        </th>
                        <th className="sticky top-0 z-20 border-b border-slate-200/80 bg-slate-50 px-3 py-3.5 text-right font-semibold dark:border-white/5 dark:bg-[#0a0f1e]">
                          Implied
                        </th>
                      </>
                    ) : (
                      <>
                        <th className="sticky top-0 z-20 border-b border-slate-200/80 bg-slate-50 px-3 py-3.5 text-right font-semibold dark:border-white/5 dark:bg-[#0a0f1e]">
                          Sold
                        </th>
                        <th className="sticky top-0 z-20 border-b border-slate-200/80 bg-slate-50 px-3 py-3.5 text-right font-semibold dark:border-white/5 dark:bg-[#0a0f1e]">
                          Produced
                        </th>
                        <th className="sticky top-0 z-20 border-b border-slate-200/80 bg-slate-50 px-3 py-3.5 text-right font-semibold dark:border-white/5 dark:bg-[#0a0f1e]">
                          To Produce
                        </th>
                      </>
                    )}
                    <th className="sticky top-0 z-20 border-b border-slate-200/80 bg-slate-50 px-3 py-3.5 text-right font-semibold sm:px-5 dark:border-white/5 dark:bg-[#0a0f1e]">
                      {isShelf ? "Items" : "Sources"}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                  {rows.map((r) => (
                    <tr
                      key={r.item.id}
                      className={`transition-colors hover:bg-slate-50/70 dark:hover:bg-white/[0.03] ${
                        r.item.is_suspended ? "opacity-50" : ""
                      }`}
                    >
                      <td className="sticky left-0 z-10 min-w-40 bg-white px-3 py-3 sm:min-w-52 sm:px-5 dark:bg-[#0a0f1e]">
                        <Link
                          to={`${base}/production-management/${
                            isShelf ? "shelf" : "counter"
                          }/${r.item.id}`}
                          className="group block"
                        >
                          <div className="flex items-center gap-2">
                            <p className="truncate font-semibold transition-colors group-hover:text-amber-600 dark:group-hover:text-amber-400">
                              {r.item.name}
                            </p>
                            {r.item.is_suspended && (
                              <Badge tone="rose">SUSPENDED</Badge>
                            )}
                            {!r.item.track_stock && (
                              <Badge tone="slate">TRACKING OFF</Badge>
                            )}
                          </div>
                          <p className="truncate text-xs font-normal normal-case tracking-normal text-slate-400">
                            {r.item.category?.name ?? "UNCATEGORIZED"}
                          </p>
                        </Link>
                      </td>
                      <td className="px-3 py-3 text-xs text-slate-500 dark:text-slate-400">
                        {r.item.unit_of_measure}
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums">
                        {fmtNum(r.stock)}
                      </td>
                      {isShelf ? (
                        <>
                          <td className="px-3 py-3 text-right font-display font-bold tabular-nums text-amber-600 dark:text-amber-400">
                            {fmtNum(r.used)}
                          </td>
                          <td className="px-3 py-3 text-right tabular-nums text-indigo-600 dark:text-indigo-400">
                            {fmtNum(r.implied)}
                          </td>
                        </>
                      ) : (
                        <>
                          <td className="px-3 py-3 text-right font-display font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                            {fmtNum(r.sold)}
                          </td>
                          <td className="px-3 py-3 text-right tabular-nums text-indigo-600 dark:text-indigo-400">
                            {fmtNum(r.produced)}
                          </td>
                          <td
                            className={`px-3 py-3 text-right tabular-nums ${
                              r.toProduce > 0
                                ? "font-semibold text-amber-600 dark:text-amber-400"
                                : "text-slate-400 dark:text-slate-500"
                            }`}
                          >
                            {fmtNum(r.toProduce)}
                          </td>
                        </>
                      )}
                      <td className="px-3 py-3 text-right font-display font-bold tabular-nums sm:px-5">
                        {r.linked}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-slate-200 bg-slate-100/70 dark:border-white/10 dark:bg-white/[0.05]">
                    <td className="sticky left-0 z-10 bg-slate-100 px-3 py-3 sm:px-5 dark:bg-[#0a0f1e]">
                      <p className="font-display text-sm font-bold">TOTALS</p>
                      <p className="text-xs font-normal text-slate-400">
                        {rows.length} item{rows.length === 1 ? "" : "s"}
                      </p>
                    </td>
                    <td className="px-3 py-3" />
                    <td className="px-3 py-3 text-right font-semibold tabular-nums">
                      {fmtNum(totals.stock)}
                    </td>
                    {isShelf ? (
                      <>
                        <td className="px-3 py-3 text-right font-display font-bold tabular-nums text-amber-600 dark:text-amber-400">
                          {fmtNum(totals.used)}
                        </td>
                        <td className="px-3 py-3 text-right font-semibold tabular-nums text-indigo-600 dark:text-indigo-400">
                          {fmtNum(totals.implied)}
                        </td>
                      </>
                    ) : (
                      <>
                        <td className="px-3 py-3 text-right font-display font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                          {fmtNum(totals.sold)}
                        </td>
                        <td className="px-3 py-3 text-right font-semibold tabular-nums text-indigo-600 dark:text-indigo-400">
                          {fmtNum(totals.produced)}
                        </td>
                        <td className="px-3 py-3 text-right font-semibold tabular-nums text-amber-600 dark:text-amber-400">
                          {fmtNum(totals.toProduce)}
                        </td>
                      </>
                    )}
                    <td className="px-3 py-3 text-right font-display font-bold tabular-nums sm:px-5">
                      {totals.linked}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </>
        </Card>
        )}

        {/* Production activity */}
        <Card className="mt-6 overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-200/80 px-4 py-4 sm:px-5 dark:border-white/5">
            <div>
              <h3 className="font-display font-semibold">
                Production activity
              </h3>
            </div>
            <Badge tone="amber">{moves.length}</Badge>
          </div>

          {moves.length === 0 ? (
            <p className="px-6 py-16 text-center text-sm text-slate-400">
              No production activity yet.
            </p>
          ) : (
            <>
            {/* Mobile: compact list — fits the screen */}
            <ul className="divide-y divide-slate-100 sm:hidden dark:divide-white/5">
              {moves.map((m) => (
                <li key={`${m.kind}-${m.id}`} className="px-4 py-3">
                  <div className="flex items-center gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <p className="truncate text-sm font-semibold">
                          {m.item_name}
                        </p>
                        <Badge tone={moveMeta(m).tone}>
                          {moveMeta(m).label}
                        </Badge>
                      </div>
                      <p className="truncate text-xs text-slate-400">
                        {m.section}
                        {m.kind === "PRODUCED" || m.kind === "TRADE_IN"
                          ? ` · ${m.reason}`
                          : m.trade_party_name
                            ? ` · ${m.trade_party_name}`
                            : ""}
                      </p>
                      <p className="mt-0.5 truncate text-[11px] text-slate-400">
                        {new Date(m.created_at).toLocaleString(undefined, {
                          dateStyle: "medium",
                          timeStyle: "short",
                        })}{" "}
                        · {m.created_by_name ?? "—"}
                      </p>
                    </div>
                    <p className="shrink-0 font-display text-sm font-bold tabular-nums">
                      {fmtNum(m.qty)}{" "}
                      <span className="text-[10px] font-normal text-slate-400">
                        {m.unit_of_measure}
                      </span>
                    </p>
                  </div>
                </li>
              ))}
            </ul>

            {/* Tablet / desktop: table */}
            <div className="hidden overflow-x-auto scroll-slim sm:block">
              <table className="w-full min-w-[40rem] text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200/80 bg-slate-50/60 text-xs uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                    <th className="px-5 py-3.5 font-semibold">Date</th>
                    <th className="px-4 py-3.5 font-semibold">Type</th>
                    <th className="px-4 py-3.5 font-semibold">Item</th>
                    <th className="px-4 py-3.5 text-right font-semibold">
                      Qty
                    </th>
                    <th className="px-4 py-3.5 font-semibold">Detail</th>
                    <th className="px-5 py-3.5 font-semibold">Recorded by</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                  {moves.map((m) => (
                    <tr
                      key={`${m.kind}-${m.id}`}
                      className="transition-colors hover:bg-slate-50/70 dark:hover:bg-white/[0.03]"
                    >
                      <td className="px-5 py-3.5 whitespace-nowrap text-slate-500 tabular-nums dark:text-slate-400">
                        {new Date(m.created_at).toLocaleString(undefined, {
                          dateStyle: "medium",
                          timeStyle: "short",
                        })}
                      </td>
                      <td className="px-4 py-3.5">
                        <Badge tone={moveMeta(m).tone}>
                          {moveMeta(m).label}
                        </Badge>
                      </td>
                      <td className="px-4 py-3.5">
                        <p className="truncate font-semibold">{m.item_name}</p>
                        <p className="truncate text-xs text-slate-400">
                          {m.section}
                        </p>
                      </td>
                      <td className="px-4 py-3.5 text-right font-display font-bold tabular-nums">
                        {fmtNum(m.qty)}{" "}
                        <span className="text-xs font-normal text-slate-400">
                          {m.unit_of_measure}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 text-slate-500 dark:text-slate-400">
                        {m.kind === "PRODUCED" || m.kind === "TRADE_IN" ? (
                          <span className="text-xs">{m.reason}</span>
                        ) : m.trade_party_name ? (
                          <p className="truncate text-xs font-medium">
                            {m.trade_party_name}
                          </p>
                        ) : (
                          <span className="text-xs text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-5 py-3.5 text-slate-500 dark:text-slate-400">
                        {m.created_by_name ?? "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            </>
          )}
        </Card>
      </div>
    </DashboardLayout>
  );
}
