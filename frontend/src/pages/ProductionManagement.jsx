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
import { Badge, Card, ErrorState, Spinner } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { api, roleBase } from "../lib/api";
import { productionNav } from "../lib/storeNav";

const fmtNum = (v) =>
  Number(v).toLocaleString(undefined, { maximumFractionDigits: 4 });

const TABS = [
  { key: "COUNTER", label: "Counter Items", icon: ShoppingBasket },
  { key: "SHELF", label: "Shelf Items", icon: Boxes },
];

const fieldCls =
  "w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 shadow-sm transition-all placeholder:text-slate-400 hover:border-slate-300 focus:outline-none focus:ring-4 focus:border-amber-500 focus:ring-amber-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:placeholder:text-slate-500 dark:hover:border-white/20 dark:focus:border-amber-400";

export default function ProductionManagement() {
  const { user } = useAuth();
  const toast = useToast();
  const base = roleBase(user);
  const nav = useMemo(() => productionNav(base), [base]);

  const [items, setItems] = useState([]);
  const [links, setLinks] = useState([]);
  const [moves, setMoves] = useState([]);
  const [soldMap, setSoldMap] = useState({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);

  const [tab, setTab] = useState("COUNTER");
  const [search, setSearch] = useState("");
  const [expanded, setExpanded] = useState({});
  const today = iso(new Date());
  const { range, onRange } = useDateRange({ from: today, to: today });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = withRange(range).toString();
      const [itemData, linkData, traded, produced, sales] =
        await Promise.all([
          api("/items/"),
          api("/production-links/"),
          api(
            `/stock-movements/?kind=TRADE_OUT&trade_reason=PRODUCTION${
              qs ? `&${qs}` : ""
            }`
          ),
          api(`/stock-movements/?kind=PRODUCED${qs ? `&${qs}` : ""}`),
          api(`/branches/sales-summary/${qs ? `?${qs}` : ""}`),
        ]);
      setItems(itemData);
      setLinks(linkData);
      setMoves(
        [...traded, ...produced]
          .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
          .slice(0, 100)
      );
      setSoldMap(
        Object.fromEntries(sales.map((r) => [r.item, Number(r.qty)]))
      );
      setLoadError(null);
    } catch (err) {
      setLoadError(err.message);
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [range, toast]);

  useEffect(() => {
    load();
  }, [load]);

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
    const key = tab === "SHELF" ? "shelf_item" : "counter_item";
    const counts = {};
    for (const l of links) {
      counts[l[key]] = (counts[l[key]] ?? 0) + 1;
    }
    return counts;
  }, [links, tab]);

  const query = search.trim().toUpperCase();
  const visible = items
    .filter((i) => i.section === tab && (linkCounts[i.id] ?? 0) > 0)
    .filter(
      (i) =>
        !query ||
        i.name.includes(query) ||
        (i.category?.name ?? "").includes(query)
    );

  const rowKey = tab === "SHELF" ? "shelf_item" : "counter_item";
  const colKey = tab === "SHELF" ? "counter_item" : "shelf_item";

  const linkMap = useMemo(() => {
    const m = new Map();
    for (const l of links) m.set(`${l.shelf_item}:${l.counter_item}`, l);
    return m;
  }, [links]);

  // Matrix columns: every opposite-section item linked to a visible row.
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
        <div className="mb-6 flex items-start gap-3.5">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-amber-500 to-orange-600 text-white shadow-md shadow-amber-600/25">
            <Factory className="h-5.5 w-5.5" />
          </span>
          <div>
            <h2 className="font-display text-xl font-bold sm:text-2xl">
              Production Management
            </h2>
            <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
              Counter-item sales drive shelf usage — open an item for its full
              production breakdown.
            </p>
          </div>
        </div>

        <div className="mb-5 flex flex-wrap items-center gap-3">
          <div className="inline-flex gap-1 rounded-xl border border-slate-200 p-1 dark:border-white/10">
            {TABS.map((t) => (
              <button
                key={t.key}
                onClick={() => {
                  setTab(t.key);
                  setSearch("");
                }}
                className={`flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition-colors ${
                  tab === t.key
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
                tab === "SHELF"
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
        </div>

        <Card className="overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 px-4 py-4 sm:px-5 dark:border-white/5">
            <div>
              <h3 className="font-display font-semibold">
                {tab === "SHELF"
                  ? "Shelf × counter matrix"
                  : "Counter × shelf matrix"}
              </h3>
              <p className="mt-0.5 text-xs text-slate-400">
                Each cell is the portions of the counter item produced from 1
                unit of the shelf source.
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
              No linked {tab === "SHELF" ? "shelf" : "counter"} items. Set up
              links in Production Settings.
            </p>
          ) : (
            <>
            {/* Mobile: expandable list — fits the screen */}
            <ul className="divide-y divide-slate-100 sm:hidden dark:divide-white/5">
              {visible.map((item) => {
                const count = linkCounts[item.id] ?? 0;
                const stat =
                  tab === "SHELF"
                    ? shelfUsage[item.id] ?? 0
                    : soldMap[item.id] ?? 0;
                const open = !!expanded[item.id];
                return (
                  <li
                    key={item.id}
                    className={`px-4 py-3 ${
                      item.is_suspended ? "opacity-50" : ""
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <Link
                        to={`${base}/production-management/${
                          tab === "SHELF" ? "shelf" : "counter"
                        }/${item.id}`}
                        className="min-w-0 flex-1"
                      >
                        <p className="truncate text-sm font-semibold">
                          {item.name}
                        </p>
                        <p className="truncate text-xs text-slate-400">
                          {item.category?.name ?? "UNCATEGORIZED"} ·{" "}
                          {`${fmtNum(item.stock_qty)} ${item.unit_of_measure} in stock`}
                        </p>
                      </Link>
                      <div className="shrink-0 text-right">
                        <p
                          className={`font-display text-sm font-bold tabular-nums ${
                            tab === "SHELF"
                              ? "text-amber-600 dark:text-amber-400"
                              : "text-emerald-600 dark:text-emerald-400"
                          }`}
                        >
                          {fmtNum(stat)}
                        </p>
                        <p className="text-[9px] font-bold uppercase tracking-wider text-slate-400">
                          {tab === "SHELF" ? "Used" : "Sold"}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setExpanded((prev) => ({
                            ...prev,
                            [item.id]: !prev[item.id],
                          }))
                        }
                        aria-label={`Toggle links for ${item.name}`}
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
                      {count} linked {tab === "SHELF" ? "counter" : "shelf"}{" "}
                      item{count === 1 ? "" : "s"}
                    </p>
                    {open && (
                      <ul className="mt-2 space-y-1 rounded-xl bg-slate-50 p-2.5 dark:bg-white/[0.04]">
                        {colItems.map((c) => {
                          const l = linkMap.get(
                            tab === "SHELF"
                              ? `${item.id}:${c.id}`
                              : `${c.id}:${item.id}`
                          );
                          if (!l) return null;
                          return (
                            <li
                              key={c.id}
                              className="flex items-center justify-between gap-2 text-xs"
                            >
                              <Link
                                to={`${base}/production-management/${
                                  tab === "SHELF" ? "counter" : "shelf"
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
                      {tab === "SHELF" ? "Shelf item" : "Counter item"}
                    </th>
                    <th className="sticky top-0 z-20 min-w-16 border-b border-slate-200/80 bg-slate-50 px-3 py-3 text-right font-semibold dark:border-white/5 dark:bg-[#0a0f1e]">
                      {tab === "SHELF" ? "Used" : "Sold"}
                    </th>
                    {colItems.map((c) => (
                      <th
                        key={c.id}
                        className="sticky top-0 z-20 w-10 min-w-10 border-b border-slate-200/80 bg-slate-50 px-1 py-3 text-center align-bottom font-semibold dark:border-white/5 dark:bg-[#0a0f1e]"
                      >
                        <Link
                          to={`${base}/production-management/${
                            tab === "SHELF" ? "counter" : "shelf"
                          }/${c.id}`}
                          title={`${c.name} (${c.unit_of_measure})`}
                          className="inline-block max-h-28 overflow-hidden whitespace-nowrap align-bottom transition-colors [writing-mode:vertical-rl] rotate-180 hover:text-amber-600 sm:max-h-36 dark:hover:text-amber-400"
                        >
                          {c.name}
                        </Link>
                      </th>
                    ))}
                    <th className="sticky top-0 z-20 min-w-16 border-b border-slate-200/80 bg-slate-50 px-3 py-3 text-right font-semibold sm:px-5 dark:border-white/5 dark:bg-[#0a0f1e]">
                      {tab === "SHELF" ? "Items" : "Sources"}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                  {visible.map((item) => {
                    const count = linkCounts[item.id] ?? 0;
                    const stat =
                      tab === "SHELF"
                        ? shelfUsage[item.id] ?? 0
                        : soldMap[item.id] ?? 0;
                    return (
                      <tr
                        key={item.id}
                        className={`transition-colors hover:bg-slate-50/70 dark:hover:bg-white/[0.03] ${
                          item.is_suspended ? "opacity-50" : ""
                        }`}
                      >
                        <td className="sticky left-0 z-10 min-w-40 bg-white px-3 py-3 sm:min-w-52 sm:px-5 dark:bg-[#0a0f1e]">
                          <Link
                            to={`${base}/production-management/${
                              tab === "SHELF" ? "shelf" : "counter"
                            }/${item.id}`}
                            className="group block"
                          >
                            <p className="truncate text-sm font-semibold transition-colors group-hover:text-amber-600 dark:group-hover:text-amber-400">
                              {item.name}
                            </p>
                            <p className="truncate text-xs font-normal normal-case tracking-normal text-slate-400">
                              {item.category?.name ?? "UNCATEGORIZED"} ·{" "}
                              {`${fmtNum(item.stock_qty)} ${item.unit_of_measure} in stock`}
                            </p>
                          </Link>
                        </td>
                        <td
                          className={`px-3 py-3 text-right font-display font-bold tabular-nums ${
                            tab === "SHELF"
                              ? "text-amber-600 dark:text-amber-400"
                              : "text-emerald-600 dark:text-emerald-400"
                          }`}
                        >
                          {fmtNum(stat)}
                        </td>
                        {colItems.map((c) => {
                          const l = linkMap.get(
                            tab === "SHELF"
                              ? `${item.id}:${c.id}`
                              : `${c.id}:${item.id}`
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
                          {count}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            </>
          )}
        </Card>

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
                        <Badge
                          tone={m.kind === "PRODUCED" ? "emerald" : "amber"}
                        >
                          {m.kind === "PRODUCED" ? "PRODUCED" : "USED"}
                        </Badge>
                      </div>
                      <p className="truncate text-xs text-slate-400">
                        {m.section}
                        {m.kind === "PRODUCED"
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
                        <Badge
                          tone={m.kind === "PRODUCED" ? "emerald" : "amber"}
                        >
                          {m.kind === "PRODUCED" ? "PRODUCED" : "USED"}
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
                        {m.kind === "PRODUCED" ? (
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
