import {
  ArrowLeft,
  Ban,
  Boxes,
  ChartColumn,
  ChevronRight,
  ClipboardList,
  FlaskConical,
  Link2,
  PackagePlus,
  Search,
  ShoppingBasket,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import DashboardLayout from "../components/DashboardLayout";
import DateFilter from "../components/DateFilter";
import { iso, useDateRange, withRange } from "../lib/dateRange";
import PageHero from "../components/PageHero";
import { Badge, Card, ErrorState, Spinner, StatCard } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useStockFeed } from "../context/StockFeedContext";
import { useToast } from "../context/ToastContext";
import { api, roleBase } from "../lib/api";
import { productionNav } from "../lib/storeNav";

const fmtNum = (v) =>
  Number(v).toLocaleString(undefined, { maximumFractionDigits: 4 });

const fmtDT = (v) =>
  new Date(v).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });

const fieldCls =
  "w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 shadow-sm transition-all placeholder:text-slate-400 hover:border-slate-300 focus:outline-none focus:ring-4 focus:border-amber-500 focus:ring-amber-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:placeholder:text-slate-500 dark:hover:border-white/20 dark:focus:border-amber-400";

const MAIN_TABS = [
  { key: "GENERAL", label: "General", icon: ClipboardList },
  { key: "SHELF", label: "Shelf items", icon: Boxes },
];

export default function ProductionReport() {
  const { user } = useAuth();
  const toast = useToast();
  const nav = useMemo(() => productionNav(roleBase(user)), [user]);

  const [rows, setRows] = useState([]);
  const [batches, setBatches] = useState([]);
  const [links, setLinks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);

  const [mainTab, setMainTab] = useState("GENERAL");
  const [selectedId, setSelectedId] = useState(null);
  const [search, setSearch] = useState("");
  const today = iso(new Date());
  const { range, onRange } = useDateRange({ from: today, to: today });

  const load = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setLoading(true);
    try {
      const qs = withRange(range).toString();
      const suffix = qs ? `?${qs}` : "";
      const [reportData, batchData, linkData] = await Promise.all([
        api(`/production-report/${suffix}`),
        api(`/production-batches/${suffix}`),
        api("/production-links/"),
      ]);
      setRows(reportData);
      setBatches(batchData);
      setLinks(linkData);
      setLoadError(null);
    } catch (err) {
      setLoadError(err.message);
      if (!silent) toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [range, toast]);

  useEffect(() => {
    load();
  }, [load]);

  const feed = useStockFeed();
  useEffect(() => {
    if (feed?.version != null) load({ silent: true });
  }, [feed?.version, load]);

  const rowById = useMemo(
    () => Object.fromEntries(rows.map((r) => [r.id, r])),
    [rows]
  );

  const query = search.trim().toUpperCase();
  // Shelf items report — most-used first.
  const shelfRows = rows
    .filter((r) => r.section === "SHELF")
    .filter(
      (r) =>
        !query ||
        r.name.includes(query) ||
        (r.category ?? "").includes(query)
    )
    .sort(
      (a, b) =>
        Number(b.usage) - Number(a.usage) ||
        a.name.localeCompare(b.name)
    );

  const unlinkedBatches = useMemo(
    () => batches.filter((b) => !b.shelf_item),
    [batches]
  );

  const selected = selectedId ? rowById[selectedId] : null;
  const selectItem = (id) => setSelectedId(id);

  return (
    <DashboardLayout nav={nav} title="Production Report">
      <div className="mx-auto max-w-5xl">
        <PageHero
          icon={ChartColumn}
          tone="amber"
          title="Production Report"
          sub="Shelf stock traded to production — open an item for what it was made into and how much of it sold."
        />

        {loading ? (
          <div className="flex justify-center py-16">
            <Spinner />
          </div>
        ) : loadError && rows.length === 0 ? (
          <Card>
            <ErrorState message={loadError} onRetry={load} />
          </Card>
        ) : selected ? (
          <ItemDetail
            item={selected}
            links={links}
            rowById={rowById}
            onBack={() => setSelectedId(null)}
          />
        ) : (
          <>
            <div className="mb-5 flex flex-wrap items-center gap-3">
              <div className="inline-flex gap-1 rounded-xl border border-slate-200 p-1 dark:border-white/10">
                {MAIN_TABS.map((t) => (
                  <button
                    key={t.key}
                    onClick={() => {
                      setMainTab(t.key);
                      setSearch("");
                    }}
                    className={`flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition-colors ${
                      mainTab === t.key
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
                  onChange={(e) =>
                    setSearch(e.target.value.toUpperCase())
                  }
                  placeholder={
                    mainTab === "GENERAL"
                      ? "SEARCH ALL ITEMS"
                      : "SEARCH SHELF ITEMS"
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

            {mainTab === "GENERAL" ? (
              <GeneralReport
                rows={rows}
                batches={batches}
                query={query}
                onPick={selectItem}
              />
            ) : (
              <ShelfList
                rows={shelfRows}
                batches={batches}
                unlinked={unlinkedBatches}
                onPick={selectItem}
              />
            )}
          </>
        )}
      </div>
    </DashboardLayout>
  );
}

/* ------------------------- Level 1: shelf items ------------------------- */

function ShelfList({ rows, batches, unlinked, onPick }) {
  const batchCount = useMemo(() => {
    const m = {};
    for (const b of batches) {
      if (b.shelf_item) m[b.shelf_item] = (m[b.shelf_item] ?? 0) + 1;
    }
    return m;
  }, [batches]);

  const inProduction = rows.filter((r) => r.linked > 0).length;
  const suspended = rows.filter((r) => r.is_suspended).length;
  const sumCol = (key) =>
    rows.reduce((acc, r) => acc + Number(r[key] ?? 0), 0);
  const totals = {
    traded_in: sumCol("traded_in"),
    usage: sumCol("usage"),
    portions: sumCol("portions"),
    variation: sumCol("variation"),
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard
          icon={Boxes}
          label="Shelf Items"
          value={rows.length}
          tone="amber"
        />
        <StatCard
          icon={Link2}
          label="In Production"
          value={inProduction}
          tone="indigo"
        />
        <StatCard
          icon={FlaskConical}
          label="Production Batches"
          value={batches.length}
          tone="emerald"
        />
        <StatCard icon={Ban} label="Suspended" value={suspended} tone="rose" />
      </div>

      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 px-4 py-4 sm:px-5 dark:border-white/5">
          <div>
            <h3 className="font-display font-semibold">
              Shelf items — traded in & used
            </h3>
            <p className="mt-0.5 text-xs text-slate-400">
              Usage = shelf units traded out to production · Portions = counter
              portions sold through the item's links (≈ shelf units in
              brackets) · tap a row for its production & sales breakdown.
            </p>
          </div>
          <Badge tone="amber">{rows.length}</Badge>
        </div>
        {rows.length === 0 ? (
          <p className="px-6 py-16 text-center text-sm text-slate-400">
            No shelf items found.
          </p>
        ) : (
          <>
            {/* Mobile: compact list */}
            <ul className="divide-y divide-slate-100 sm:hidden dark:divide-white/5">
              {rows.map((r) => (
                <li
                  key={r.id}
                  className={r.is_suspended ? "opacity-50" : ""}
                >
                  <button
                    type="button"
                    onClick={() => onPick(r.id)}
                    className="block w-full px-4 py-3 text-left"
                  >
                    <div className="flex items-center gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <p className="truncate text-sm font-semibold">
                            {r.name}
                          </p>
                          {r.is_suspended && (
                            <Badge tone="rose">SUSPENDED</Badge>
                          )}
                          {r.linked === 0 && (
                            <Badge tone="slate">NO LINKS</Badge>
                          )}
                        </div>
                        <p className="truncate text-xs text-slate-400">
                          {r.category ?? "UNCATEGORIZED"} ·{" "}
                          {r.unit_of_measure}
                          {batchCount[r.id]
                            ? ` · ${batchCount[r.id]} batch${
                                batchCount[r.id] === 1 ? "" : "es"
                              }`
                            : ""}
                        </p>
                      </div>
                      <ChevronRight className="h-4 w-4 shrink-0 text-slate-300 dark:text-slate-600" />
                    </div>
                    <div className="mt-2.5 grid grid-cols-3 gap-1.5">
                      {[
                        ["Traded in", r.traded_in],
                        ["Usage", r.usage, "text-amber-600 dark:text-amber-400"],
                        [
                          "Portions sold",
                          r.portions,
                          "text-emerald-600 dark:text-emerald-400",
                          Number(r.sold_equiv) > 0
                            ? `≈ ${fmtNum(r.sold_equiv)} ${r.unit_of_measure}`
                            : null,
                        ],
                      ].map(([label, v, cls, sub]) => (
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
                            {v === null ? "—" : fmtNum(v)}
                          </p>
                          {sub && (
                            <p className="text-[9px] text-slate-400">{sub}</p>
                          )}
                        </div>
                      ))}
                    </div>
                  </button>
                </li>
              ))}
            </ul>

            {/* Tablet / desktop: table */}
            <div className="scroll-slim hidden overflow-x-auto sm:block">
              <table className="w-full min-w-[46rem] text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200/80 bg-slate-50/60 text-xs uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                    <th className="px-5 py-3.5 font-semibold">Item</th>
                    <th className="px-3 py-3.5 font-semibold">Unit</th>
                    <th className="px-3 py-3.5 text-right font-semibold">
                      Traded in
                    </th>
                    <th className="px-3 py-3.5 text-right font-semibold">
                      Used
                    </th>
                    <th className="px-3 py-3.5 text-right font-semibold">
                      Portions sold
                    </th>
                    <th className="px-3 py-3.5 text-right font-semibold">
                      Batches
                    </th>
                    <th className="w-10 px-3 py-3.5" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                  {rows.map((r) => (
                    <tr
                      key={r.id}
                      onClick={() => onPick(r.id)}
                      className={`cursor-pointer transition-colors hover:bg-amber-50/60 dark:hover:bg-amber-500/[0.06] ${
                        r.is_suspended ? "opacity-50" : ""
                      }`}
                    >
                      <td className="px-5 py-3">
                        <div className="flex items-center gap-2">
                          <p className="truncate font-semibold">{r.name}</p>
                          {r.is_suspended && (
                            <Badge tone="rose">SUSPENDED</Badge>
                          )}
                          {r.linked === 0 && (
                            <Badge tone="slate">NO LINKS</Badge>
                          )}
                        </div>
                        <p className="truncate text-xs text-slate-400">
                          {r.category ?? "UNCATEGORIZED"}
                        </p>
                      </td>
                      <td className="px-3 py-3 text-xs text-slate-500 dark:text-slate-400">
                        {r.unit_of_measure}
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums">
                        {fmtNum(r.traded_in)}
                      </td>
                      <td className="px-3 py-3 text-right font-semibold tabular-nums text-amber-600 dark:text-amber-400">
                        {fmtNum(r.usage)}
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums text-emerald-600 dark:text-emerald-400">
                        {fmtNum(r.portions)}
                        {Number(r.sold_equiv) > 0 && (
                          <span className="block text-[10px] font-normal text-slate-400">
                            ≈ {fmtNum(r.sold_equiv)} {r.unit_of_measure}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums">
                        {batchCount[r.id] ?? 0}
                      </td>
                      <td className="px-3 py-3">
                        <ChevronRight className="h-4 w-4 text-slate-300 dark:text-slate-600" />
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t border-slate-200/80 bg-slate-50/60 text-xs font-semibold dark:border-white/5 dark:bg-white/[0.02]">
                    <td
                      colSpan={2}
                      className="px-5 py-3 text-slate-500 dark:text-slate-400"
                    >
                      Totals · {rows.length} item
                      {rows.length === 1 ? "" : "s"}
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums">
                      {fmtNum(totals.traded_in)}
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums text-amber-600 dark:text-amber-400">
                      {fmtNum(totals.usage)}
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums text-emerald-600 dark:text-emerald-400">
                      {fmtNum(totals.portions)}
                    </td>
                    <td colSpan={2} />
                  </tr>
                </tfoot>
              </table>
            </div>
          </>
        )}
      </Card>

      {unlinked.length > 0 && (
        <Card className="overflow-hidden">
          <div className="flex items-center gap-2 border-b border-slate-200/80 px-4 py-4 sm:px-5 dark:border-white/5">
            <PackagePlus className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            <h3 className="font-display font-semibold">
              Stock-ins with no source item
            </h3>
            <Badge tone="emerald">{unlinked.length}</Badge>
          </div>
          <ul className="divide-y divide-slate-100 dark:divide-white/5">
            {unlinked.map((b) => (
              <li key={b.id} className="px-4 py-3 sm:px-5">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="text-sm font-semibold">
                    {b.produced
                      .map((p) => `${fmtNum(p.qty)} ${p.item_name}`)
                      .join(" + ") || "No lines"}
                  </p>
                  <p className="text-xs text-slate-400">
                    {fmtDT(b.created_at)} · {b.created_by_name ?? "—"}
                    {b.note ? ` · ${b.note}` : ""}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

/* ----------------- General tab: flat report for all items --------------- */

const roseOrSlate = (v) =>
  Number(v) !== 0
    ? "font-semibold text-rose-600 dark:text-rose-400"
    : "text-slate-500 dark:text-slate-400";

function GeneralReport({ rows, batches, query, onPick }) {
  const match = (r) =>
    !query ||
    r.name.includes(query) ||
    (r.category ?? "").includes(query);
  const shelf = rows
    .filter((r) => r.section === "SHELF" && match(r))
    .sort(
      (a, b) => Number(b.usage) - Number(a.usage) || a.name.localeCompare(b.name)
    );
  const counter = rows
    .filter((r) => r.section === "COUNTER" && match(r))
    .sort(
      (a, b) => Number(b.sold) - Number(a.sold) || a.name.localeCompare(b.name)
    );

  const shelfCols = [
    { label: "Unit", value: (r) => r.unit_of_measure, right: false },
    { label: "Opening", value: (r) => r.opening, sum: true },
    { label: "Traded in", value: (r) => r.traded_in, sum: true },
    {
      label: "Usage",
      value: (r) => r.usage,
      cls: () => "text-amber-600 dark:text-amber-400",
      sum: true,
    },
    {
      label: "Portions sold",
      value: (r) => r.portions,
      cls: () => "text-emerald-600 dark:text-emerald-400",
      sub: (r) =>
        Number(r.sold_equiv) > 0
          ? `≈ ${fmtNum(r.sold_equiv)} ${r.unit_of_measure}`
          : null,
      sum: true,
    },
    {
      label: "Variation",
      value: (r) => r.variation,
      cls: (r) => roseOrSlate(r.variation),
      sum: true,
    },
    { label: "Closing", value: (r) => r.closing, cls: () => "font-semibold", sum: true },
  ];

  const counterCols = [
    { label: "Unit", value: (r) => r.unit_of_measure, right: false },
    { label: "Opening", value: (r) => r.opening, sum: true },
    { label: "Traded in", value: (r) => r.traded_in, sum: true },
    {
      label: "Produced",
      value: (r) => r.produced,
      cls: () => "text-emerald-600 dark:text-emerald-400",
      sum: true,
    },
    {
      label: "Usage",
      value: (r) => r.usage,
      cls: () => "text-amber-600 dark:text-amber-400",
      sum: true,
    },
    { label: "Sold", value: (r) => r.sold, sum: true },
    {
      label: "Variation",
      value: (r) => r.variation,
      cls: (r) => roseOrSlate(r.variation),
      sum: true,
    },
    { label: "Closing", value: (r) => r.closing, cls: () => "font-semibold", sum: true },
  ];

  const inProduction = shelf.filter((r) => r.linked > 0).length;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard
          icon={Boxes}
          label="Shelf Items"
          value={shelf.length}
          tone="amber"
        />
        <StatCard
          icon={ShoppingBasket}
          label="Counter Items"
          value={counter.length}
          tone="emerald"
        />
        <StatCard
          icon={Link2}
          label="In Production"
          value={inProduction}
          tone="indigo"
        />
        <StatCard
          icon={FlaskConical}
          label="Batches"
          value={batches.length}
          tone="amber"
        />
      </div>

      <ItemTable
        title="Shelf items"
        caption="Traded in vs used in production · Portions sold = counter portions sold through the item's links (≈ shelf units) · Variation = live balance vs actual closing stock. Tap a row for its breakdown."
        rows={shelf}
        cols={shelfCols}
        onPick={onPick}
      />
      <ItemTable
        title="Counter items"
        caption="Total = opening + traded in + produced · Live balance = total − usage − sales · Variation = live balance vs actual closing stock."
        rows={counter}
        cols={counterCols}
      />
    </div>
  );
}

function ItemTable({ title, caption, rows, cols, onPick }) {
  const numCols = cols.filter((c) => c.sum);
  const totals = Object.fromEntries(
    numCols.map((c) => [
      c.label,
      rows.reduce((s, r) => s + Number(c.value(r) ?? 0), 0),
    ])
  );
  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 px-4 py-4 sm:px-5 dark:border-white/5">
        <div>
          <h3 className="font-display font-semibold">{title}</h3>
          {caption && (
            <p className="mt-0.5 text-xs text-slate-400">{caption}</p>
          )}
        </div>
        <Badge tone="amber">{rows.length}</Badge>
      </div>
      {rows.length === 0 ? (
        <p className="px-6 py-16 text-center text-sm text-slate-400">
          No items found.
        </p>
      ) : (
        <>
          {/* Mobile: compact cards */}
          <ul className="divide-y divide-slate-100 sm:hidden dark:divide-white/5">
            {rows.map((r) => (
              <li key={r.id} className={r.is_suspended ? "opacity-50" : ""}>
                <button
                  type="button"
                  onClick={onPick ? () => onPick(r.id) : undefined}
                  disabled={!onPick}
                  className="block w-full px-4 py-3 text-left disabled:cursor-default"
                >
                  <div className="flex items-center gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <p className="truncate text-sm font-semibold">
                          {r.name}
                        </p>
                        {r.is_suspended && <Badge tone="rose">SUSPENDED</Badge>}
                        {!r.track_stock && (
                          <Badge tone="slate">TRACKING OFF</Badge>
                        )}
                      </div>
                      <p className="truncate text-xs text-slate-400">
                        {r.category ?? "UNCATEGORIZED"} · {r.unit_of_measure}
                      </p>
                    </div>
                    {onPick && (
                      <ChevronRight className="h-4 w-4 shrink-0 text-slate-300 dark:text-slate-600" />
                    )}
                  </div>
                  <div className="mt-2.5 grid grid-cols-3 gap-1.5">
                    {cols
                      .filter((c) => c.sum)
                      .map((c) => (
                        <div
                          key={c.label}
                          className="rounded-lg bg-slate-50 px-2 py-1.5 dark:bg-white/[0.04]"
                        >
                          <p className="text-[9px] font-bold uppercase tracking-wider text-slate-400">
                            {c.label}
                          </p>
                          <p
                            className={`mt-0.5 text-xs tabular-nums ${
                              c.cls ? c.cls(r) : ""
                            }`}
                          >
                            {c.value(r) === null ? "—" : fmtNum(c.value(r))}
                          </p>
                          {c.sub?.(r) && (
                            <p className="text-[9px] text-slate-400">
                              {c.sub(r)}
                            </p>
                          )}
                        </div>
                      ))}
                  </div>
                </button>
              </li>
            ))}
          </ul>

          {/* Tablet / desktop: table */}
          <div className="scroll-slim hidden overflow-x-auto sm:block">
            <table className="w-full min-w-[56rem] text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200/80 bg-slate-50/60 text-xs uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                  <th className="px-5 py-3.5 font-semibold">Item</th>
                  {cols.map((c) => (
                    <th
                      key={c.label}
                      className={`px-3 py-3.5 font-semibold ${
                        c.right === false ? "" : "text-right"
                      }`}
                    >
                      {c.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                {rows.map((r) => (
                  <tr
                    key={r.id}
                    onClick={onPick ? () => onPick(r.id) : undefined}
                    className={`transition-colors ${
                      onPick
                        ? "cursor-pointer hover:bg-amber-50/60 dark:hover:bg-amber-500/[0.06]"
                        : "hover:bg-slate-50/70 dark:hover:bg-white/[0.03]"
                    } ${r.is_suspended ? "opacity-50" : ""}`}
                  >
                    <td className="px-5 py-3">
                      <div className="flex items-center gap-2">
                        <p className="truncate font-semibold">{r.name}</p>
                        {r.is_suspended && <Badge tone="rose">SUSPENDED</Badge>}
                        {!r.track_stock && (
                          <Badge tone="slate">TRACKING OFF</Badge>
                        )}
                      </div>
                      <p className="truncate text-xs text-slate-400">
                        {r.category ?? "UNCATEGORIZED"}
                      </p>
                    </td>
                    {cols.map((c) => (
                      <td
                        key={c.label}
                        className={`px-3 py-3 tabular-nums ${
                          c.right === false
                            ? "text-xs text-slate-500 dark:text-slate-400"
                            : `text-right ${c.cls ? c.cls(r) : ""}`
                        }`}
                      >
                        {c.value(r) === null ? (
                          <span className="text-slate-300 dark:text-slate-600">
                            —
                          </span>
                        ) : (
                          <>
                            {fmtNum(c.value(r))}
                            {c.sub?.(r) && (
                              <span className="block text-[10px] font-normal text-slate-400">
                                {c.sub(r)}
                              </span>
                            )}
                          </>
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t border-slate-200/80 bg-slate-50/60 text-xs font-semibold dark:border-white/5 dark:bg-white/[0.02]">
                  <td className="px-5 py-3 text-slate-500 dark:text-slate-400">
                    Totals · {rows.length} item{rows.length === 1 ? "" : "s"}
                  </td>
                  {cols.map((c) => (
                    <td
                      key={c.label}
                      className={`px-3 py-3 ${
                        c.right === false ? "" : "text-right tabular-nums"
                      }`}
                    >
                      {c.sum ? fmtNum(totals[c.label]) : ""}
                    </td>
                  ))}
                </tr>
              </tfoot>
            </table>
          </div>
        </>
      )}
    </Card>
  );
}

/* ----------------- Level 2: per-item Production / Sold ------------------ */

function ItemDetail({ item, links, rowById, onBack }) {
  const itemLinks = links.filter((l) => l.shelf_item === item.id);

  // Shelf-unit equivalent each linked counter item consumed in the
  // window = its produced portions ÷ yield.
  const usedByItem = useMemo(() => {
    const m = {};
    for (const l of itemLinks) {
      m[l.counter_item] =
        Number(rowById[l.counter_item]?.produced ?? 0) /
        Number(l.yield_qty);
    }
    return m;
  }, [itemLinks, rowById]);
  const usedEquiv = Object.values(usedByItem).reduce((s, v) => s + v, 0);

  const unit = item.unit_of_measure;
  // Shelf units traded out in the window vs what production accounted
  // for — the gap is stock issued but not yet made into portions.
  const issued = Number(item.usage ?? 0);
  const leftUnproduced = Math.max(0, issued - usedEquiv);

  return (
    <div className="space-y-5">
      <button
        type="button"
        onClick={onBack}
        className="inline-flex items-center gap-1.5 text-sm font-semibold text-amber-700 underline-offset-2 hover:underline dark:text-amber-400"
      >
        <ArrowLeft className="h-4 w-4" /> All shelf items
      </button>

      <div className="flex items-center gap-2">
        <h3 className="font-display text-lg font-bold">{item.name}</h3>
        {item.is_suspended && <Badge tone="rose">SUSPENDED</Badge>}
      </div>

      <Card className="overflow-hidden">
          <div className="border-b border-slate-200/80 px-4 py-4 sm:px-5 dark:border-white/5">
            <h3 className="font-display font-semibold">
              Counter items — produced vs sold
            </h3>
            <p className="mt-0.5 text-xs text-slate-400">
              Used = {unit} of {item.name} traded to make it (produced ÷
              yield) · the rest is the counter item's stock movement for the
              period: available = opening + traded in + produced.
            </p>
          </div>
          {itemLinks.length === 0 ? (
            <p className="px-6 py-16 text-center text-sm text-slate-400">
              {item.name} has no linked counter items.
            </p>
          ) : (
            <div className="scroll-slim overflow-x-auto">
              <table className="w-full min-w-[44rem] text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200/80 bg-slate-50/60 text-xs uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                    <th className="px-5 py-3.5 font-semibold">Item</th>
                    <th className="px-3 py-3.5 text-right font-semibold">
                      Used ({unit})
                    </th>
                    <th className="px-3 py-3.5 text-right font-semibold">
                      Opening
                    </th>
                    <th className="px-3 py-3.5 text-right font-semibold">
                      Produced
                    </th>
                    <th className="px-3 py-3.5 text-right font-semibold">
                      Available
                    </th>
                    <th className="px-3 py-3.5 text-right font-semibold">
                      Sold
                    </th>
                    <th className="px-5 py-3.5 text-right font-semibold">
                      Closing
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                  {itemLinks.map((l) => {
                    const r = rowById[l.counter_item];
                    const used = usedByItem[l.counter_item] ?? 0;
                    return (
                      <tr
                        key={l.id}
                        className="transition-colors hover:bg-slate-50/70 dark:hover:bg-white/[0.03]"
                      >
                        <td className="px-5 py-3">
                          <p className="truncate font-semibold">
                            {l.counter_item_name}
                          </p>
                          <p className="truncate text-xs text-slate-400">
                            {l.counter_unit} · yield{" "}
                            {fmtNum(l.yield_qty)}/{unit}
                          </p>
                        </td>
                        <td className="px-3 py-3 text-right font-semibold tabular-nums text-amber-600 dark:text-amber-400">
                          {fmtNum(used)}
                          <span className="block text-[10px] font-normal text-slate-400">
                            {item.name} ({unit})
                          </span>
                        </td>
                        <td className="px-3 py-3 text-right tabular-nums">
                          {fmtNum(r?.opening ?? 0)}{" "}
                          <span className="text-[10px] font-normal text-slate-400">
                            {l.counter_unit}
                          </span>
                        </td>
                        <td className="px-3 py-3 text-right tabular-nums text-emerald-600 dark:text-emerald-400">
                          {fmtNum(r?.produced ?? 0)}{" "}
                          <span className="text-[10px] font-normal text-slate-400">
                            {l.counter_unit}
                          </span>
                        </td>
                        <td className="px-3 py-3 text-right font-semibold tabular-nums">
                          {fmtNum(r?.total ?? 0)}{" "}
                          <span className="text-[10px] font-normal text-slate-400">
                            {l.counter_unit}
                          </span>
                        </td>
                        <td className="px-3 py-3 text-right tabular-nums">
                          {fmtNum(r?.sold ?? 0)}{" "}
                          <span className="text-[10px] font-normal text-slate-400">
                            {l.counter_unit}
                          </span>
                        </td>
                        <td className="px-5 py-3 text-right font-semibold tabular-nums">
                          {fmtNum(r?.closing ?? 0)}{" "}
                          <span className="text-[10px] font-normal text-slate-400">
                            {l.counter_unit}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="border-t border-slate-200/80 bg-slate-50/60 text-xs font-semibold dark:border-white/5 dark:bg-white/[0.02]">
                    <td className="px-5 py-3 text-slate-500 dark:text-slate-400">
                      Totals · {itemLinks.length} item
                      {itemLinks.length === 1 ? "" : "s"}
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums text-amber-600 dark:text-amber-400">
                      {fmtNum(usedEquiv)}
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums">
                      {fmtNum(
                        itemLinks.reduce(
                          (s, l) =>
                            s + Number(rowById[l.counter_item]?.opening ?? 0),
                          0
                        )
                      )}
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums text-emerald-600 dark:text-emerald-400">
                      {fmtNum(
                        itemLinks.reduce(
                          (s, l) =>
                            s +
                            Number(rowById[l.counter_item]?.produced ?? 0),
                          0
                        )
                      )}
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums">
                      {fmtNum(
                        itemLinks.reduce(
                          (s, l) =>
                            s + Number(rowById[l.counter_item]?.total ?? 0),
                          0
                        )
                      )}
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums">
                      {fmtNum(
                        itemLinks.reduce(
                          (s, l) =>
                            s + Number(rowById[l.counter_item]?.sold ?? 0),
                          0
                        )
                      )}
                    </td>
                    <td className="px-5 py-3 text-right tabular-nums">
                      {fmtNum(
                        itemLinks.reduce(
                          (s, l) =>
                            s + Number(rowById[l.counter_item]?.closing ?? 0),
                          0
                        )
                      )}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
          <div className="flex items-center justify-between gap-2 border-t border-slate-200/80 bg-slate-50/60 px-4 py-3 sm:px-5 dark:border-white/5 dark:bg-white/[0.02]">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              {item.name} left (without production)
            </p>
            <Badge tone={leftUnproduced > 0 ? "amber" : "emerald"}>
              {fmtNum(leftUnproduced)} {unit}
            </Badge>
          </div>
        </Card>
    </div>
  );
}
