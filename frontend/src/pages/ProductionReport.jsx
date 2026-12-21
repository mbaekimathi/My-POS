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
  Scale,
  Search,
  ShoppingBasket,
  Unlink,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import DashboardLayout from "../components/DashboardLayout";
import {
  SessionCoverageNote,
  TillSessionSelect,
  useTillSessionRange,
} from "../components/TillSessionFilter";
import { iso, useDateRange, withRange } from "../lib/dateRange";
import PageHero from "../components/PageHero";
import { Badge, Card, ErrorState, Spinner, StatCard } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useStockFeed } from "../context/StockFeedContext";
import { useToast } from "../context/ToastContext";
import { api, roleBase } from "../lib/api";
import { productionNav } from "../lib/storeNav";

const fmtNum = (v) => {
  const n = Number(v);
  return Number.isFinite(n)
    ? n.toLocaleString(undefined, { maximumFractionDigits: 4 })
    : "0";
};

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
  { key: "COUNTER", label: "Counter items", icon: ShoppingBasket },
];

// Issued-to-production vs what the period's sales imply was used —
// positive means stock went to production but hasn't come back through
// the till yet (unsold portions, unrecorded production or waste).
const shelfVariance = (r) =>
  Number(r.issued ?? 0) - Number(r.sold_equiv ?? 0);

const varianceCls = (v) =>
  Number(v) > 0
    ? "font-semibold text-amber-600 dark:text-amber-400"
    : Number(v) < 0
      ? "font-semibold text-rose-600 dark:text-rose-400"
      : "text-emerald-600 dark:text-emerald-400";

// Counter item → its (first) production link — drives the "Shelf used"
// figure: sold portions ÷ yield = the shelf units those sales consumed.
const linkByCounter = (links) => {
  const m = {};
  for (const l of links) {
    if (m[l.counter_item] == null) m[l.counter_item] = l;
  }
  return m;
};

const decorateCounter = (r, byCounter) => {
  const l = byCounter[r.id];
  return {
    ...r,
    shelf_equiv:
      l && Number(l.yield_qty)
        ? Number(r.sold ?? 0) / Number(l.yield_qty)
        : null,
    shelf_name: l?.shelf_item_name ?? null,
  };
};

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
  // Same till-session filter as the analytics page — a pick scopes the
  // report to the session's coverage window ("All sessions" = all
  // time). Sales stay all-branches: the variation equation compares
  // them against global stock movements, so narrowing `sold` to one
  // branch's till would corrupt it.
  const { range, onRange } = useDateRange({ from: today, to: today });
  const { sessions, session, sessionId, pickSession } =
    useTillSessionRange(onRange);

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
  // Shelf items report — most-issued first.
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
        Number(b.issued) - Number(a.issued) ||
        a.name.localeCompare(b.name)
    );

  const byCounter = useMemo(() => linkByCounter(links), [links]);

  // Counter items report — most-sold first.
  const counterRows = rows
    .filter((r) => r.section === "COUNTER")
    .filter(
      (r) =>
        !query ||
        r.name.includes(query) ||
        (r.category ?? "").includes(query)
    )
    .sort(
      (a, b) =>
        Number(b.sold) - Number(a.sold) ||
        a.name.localeCompare(b.name)
    )
    .map((r) => decorateCounter(r, byCounter));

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
          sub="Shelf → portions → counter: what was issued to production, what it produced and what sold — and the variance."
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
                      : `SEARCH ${
                          MAIN_TABS.find((t) => t.key === mainTab)?.label ??
                          "ITEMS"
                        }`
                  }
                  autoComplete="off"
                  className={`${fieldCls} py-2 pl-9 uppercase`}
                />
              </div>
              <TillSessionSelect
                sessions={sessions}
                value={sessionId}
                onChange={pickSession}
              />
            </div>
            <SessionCoverageNote session={session} flat />

            {mainTab === "GENERAL" ? (
              <GeneralReport
                rows={rows}
                batches={batches}
                links={links}
                query={query}
                onPick={selectItem}
              />
            ) : mainTab === "SHELF" ? (
              <ShelfList
                rows={shelfRows}
                batches={batches}
                unlinked={unlinkedBatches}
                onPick={selectItem}
              />
            ) : (
              <CounterList rows={counterRows} links={links} />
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
  const withVariance = rows.filter((r) => shelfVariance(r) !== 0).length;
  const sumCol = (key) =>
    rows.reduce((acc, r) => acc + Number(r[key] ?? 0), 0);
  const totals = {
    traded_in: sumCol("traded_in"),
    issued: sumCol("issued"),
    sold_equiv: sumCol("sold_equiv"),
    variance: rows.reduce((acc, r) => acc + shelfVariance(r), 0),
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
        <StatCard
          icon={Scale}
          label="With variance"
          value={withVariance}
          tone={withVariance ? "rose" : "emerald"}
        />
      </div>

      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 px-4 py-4 sm:px-5 dark:border-white/5">
          <div>
            <h3 className="font-display font-semibold">
              Shelf items — issued vs sold
            </h3>
            <p className="mt-0.5 text-xs text-slate-400">
              Issued = shelf units traded to production · Sold ≈ = linked
              counter portions sold ÷ yield (shelf units) · Variance =
              issued − sold ≈ · tap a row for the breakdown.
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
                        [
                          "Issued",
                          r.issued,
                          "text-amber-600 dark:text-amber-400",
                        ],
                        [
                          "Sold ≈",
                          r.sold_equiv,
                          "text-emerald-600 dark:text-emerald-400",
                          Number(r.portions) > 0
                            ? `${fmtNum(r.portions)} portions`
                            : null,
                        ],
                        ["Variance", shelfVariance(r), varianceCls(shelfVariance(r))],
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

            {/* Tablet / desktop: table — item column floats on scroll */}
            <div className="scroll-slim hidden overflow-x-auto sm:block">
              <table className="w-full min-w-[38rem] text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200/80 bg-slate-50/60 text-xs uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                    <th className="sticky left-0 z-10 w-40 max-w-40 border-r border-slate-200/60 bg-slate-50 px-4 py-3 font-semibold dark:border-white/5 dark:bg-slate-900">
                      Item
                    </th>
                    <th className="whitespace-nowrap px-2.5 py-3 font-semibold">
                      Unit
                    </th>
                    <th className="whitespace-nowrap px-2.5 py-3 text-right font-semibold">
                      Traded in
                    </th>
                    <th className="whitespace-nowrap px-2.5 py-3 text-right font-semibold">
                      Issued
                    </th>
                    <th className="whitespace-nowrap px-2.5 py-3 text-right font-semibold">
                      Sold ≈
                    </th>
                    <th className="whitespace-nowrap px-2.5 py-3 text-right font-semibold">
                      Variance
                    </th>
                    <th className="whitespace-nowrap px-2.5 py-3 text-right font-semibold">
                      Batches
                    </th>
                    <th className="w-8 px-2 py-3" />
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
                      <td className="sticky left-0 z-10 w-40 max-w-40 border-r border-slate-100 bg-white px-4 py-3 dark:border-white/5 dark:bg-slate-900">
                        <div className="flex items-center gap-1.5">
                          <p className="truncate font-semibold">{r.name}</p>
                          {r.is_suspended && (
                            <Badge tone="rose">SUSPENDED</Badge>
                          )}
                          {r.linked === 0 && (
                            <Badge tone="slate">NO LINKS</Badge>
                          )}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-2.5 py-3 text-xs text-slate-500 dark:text-slate-400">
                        {r.unit_of_measure}
                      </td>
                      <td className="whitespace-nowrap px-2.5 py-3 text-right tabular-nums">
                        {fmtNum(r.traded_in)}
                      </td>
                      <td className="whitespace-nowrap px-2.5 py-3 text-right font-semibold tabular-nums text-amber-600 dark:text-amber-400">
                        {fmtNum(r.issued)}
                      </td>
                      <td className="whitespace-nowrap px-2.5 py-3 text-right tabular-nums text-emerald-600 dark:text-emerald-400">
                        {fmtNum(r.sold_equiv)}
                        {Number(r.portions) > 0 && (
                          <span className="block text-[10px] font-normal text-slate-400">
                            {fmtNum(r.portions)} portions
                          </span>
                        )}
                      </td>
                      <td
                        className={`whitespace-nowrap px-2.5 py-3 text-right tabular-nums ${varianceCls(
                          shelfVariance(r)
                        )}`}
                      >
                        {fmtNum(shelfVariance(r))}
                        <span className="block text-[10px] font-normal text-slate-400">
                          {r.unit_of_measure}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-2.5 py-3 text-right tabular-nums">
                        {batchCount[r.id] ?? 0}
                      </td>
                      <td className="px-2 py-3">
                        <ChevronRight className="h-4 w-4 text-slate-300 dark:text-slate-600" />
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t border-slate-200/80 bg-slate-50/60 text-xs font-semibold dark:border-white/5 dark:bg-white/[0.02]">
                    <td
                      colSpan={2}
                      className="sticky left-0 z-10 border-r border-slate-200/60 bg-slate-50 px-4 py-3 text-slate-500 dark:border-white/5 dark:bg-slate-900 dark:text-slate-400"
                    >
                      Totals · {rows.length} item
                      {rows.length === 1 ? "" : "s"}
                    </td>
                    <td className="whitespace-nowrap px-2.5 py-3 text-right tabular-nums">
                      {fmtNum(totals.traded_in)}
                    </td>
                    <td className="whitespace-nowrap px-2.5 py-3 text-right tabular-nums text-amber-600 dark:text-amber-400">
                      {fmtNum(totals.issued)}
                    </td>
                    <td className="whitespace-nowrap px-2.5 py-3 text-right tabular-nums text-emerald-600 dark:text-emerald-400">
                      {fmtNum(totals.sold_equiv)}
                    </td>
                    <td
                      className={`px-3 py-3 text-right tabular-nums ${varianceCls(
                        totals.variance
                      )}`}
                    >
                      {fmtNum(totals.variance)}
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

const SHELF_COLS = [
  { label: "Unit", value: (r) => r.unit_of_measure, right: false },
  { label: "Opening", value: (r) => r.opening, sum: true },
  { label: "Traded in", value: (r) => r.traded_in, sum: true },
  {
    label: "Issued",
    value: (r) => r.issued,
    cls: () => "text-amber-600 dark:text-amber-400",
    sum: true,
  },
  {
    label: "Sold ≈",
    value: (r) => Number(r.sold_equiv ?? 0),
    cls: () => "text-emerald-600 dark:text-emerald-400",
    sub: (r) =>
      Number(r.portions) > 0
        ? `${fmtNum(r.portions)} portions`
        : null,
    sum: true,
  },
  {
    label: "Variance",
    value: (r) => shelfVariance(r),
    cls: (r) => varianceCls(shelfVariance(r)),
    sub: (r) => r.unit_of_measure,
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

const COUNTER_COLS = [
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
    label: "Shelf used",
    value: (r) => r.shelf_equiv,
    sub: (r) => r.shelf_name || null,
    cls: () => "text-indigo-600 dark:text-indigo-400",
    mobile: true,
  },
  {
    label: "Variation",
    value: (r) => r.variation,
    cls: (r) => roseOrSlate(r.variation),
    sum: true,
  },
  { label: "Closing", value: (r) => r.closing, cls: () => "font-semibold", sum: true },
];

const COUNTER_CAPTION =
  "Total = opening + traded in + produced · Shelf used = sold ÷ yield (the shelf units those sales consumed) · Live balance = total − usage − sales · Variation = live balance vs actual closing stock.";

/* ------------------------ Level 1: counter items ------------------------ */

function CounterList({ rows, links }) {
  const linkedIds = useMemo(
    () => new Set(links.map((l) => l.counter_item)),
    [links]
  );
  const linked = rows.filter((r) => linkedIds.has(r.id)).length;
  const suspended = rows.filter((r) => r.is_suspended).length;
  const produced = rows.reduce((acc, r) => acc + Number(r.produced ?? 0), 0);
  const unlinked = rows.filter((r) => !linkedIds.has(r.id));

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard
          icon={ShoppingBasket}
          label="Counter Items"
          value={rows.length}
          tone="emerald"
        />
        <StatCard
          icon={Link2}
          label="Linked to Shelf"
          value={linked}
          tone="indigo"
        />
        <StatCard
          icon={FlaskConical}
          label="Produced"
          value={fmtNum(produced)}
          tone="amber"
        />
        <StatCard icon={Ban} label="Suspended" value={suspended} tone="rose" />
      </div>

      <ItemTable
        title="Counter items"
        caption={COUNTER_CAPTION}
        rows={rows}
        cols={COUNTER_COLS}
      />

      {unlinked.length > 0 && (
        <Card className="overflow-hidden">
          <div className="flex items-center gap-2 border-b border-slate-200/80 px-4 py-4 sm:px-5 dark:border-white/5">
            <Unlink className="h-4 w-4 text-amber-600 dark:text-amber-400" />
            <h3 className="font-display font-semibold">
              Counter items with no shelf source
            </h3>
            <Badge tone="amber">{unlinked.length}</Badge>
          </div>
          <ul className="divide-y divide-slate-100 dark:divide-white/5">
            {unlinked.map((r) => (
              <li key={r.id} className="px-4 py-3 sm:px-5">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="text-sm font-semibold">{r.name}</p>
                  <p className="text-xs text-slate-400">
                    {r.category ?? "UNCATEGORIZED"} · {r.unit_of_measure}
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

function GeneralReport({ rows, batches, links, query, onPick }) {
  const match = (r) =>
    !query ||
    r.name.includes(query) ||
    (r.category ?? "").includes(query);
  const byCounter = linkByCounter(links);
  const shelf = rows
    .filter((r) => r.section === "SHELF" && match(r))
    .sort(
      (a, b) => Number(b.issued) - Number(a.issued) || a.name.localeCompare(b.name)
    );
  const counter = rows
    .filter((r) => r.section === "COUNTER" && match(r))
    .sort(
      (a, b) => Number(b.sold) - Number(a.sold) || a.name.localeCompare(b.name)
    )
    .map((r) => decorateCounter(r, byCounter));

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
        caption="Issued = shelf units traded to production · Sold ≈ = linked counter portions sold ÷ yield (shelf units) · Variance = issued − sold ≈ · Variation = live balance vs actual closing stock. Tap a row for its breakdown."
        rows={shelf}
        cols={SHELF_COLS}
        onPick={onPick}
      />
      <ItemTable
        title="Counter items"
        caption={COUNTER_CAPTION}
        rows={counter}
        cols={COUNTER_COLS}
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
                      .filter((c) => c.sum || c.mobile)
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
                            {c.value(r) === null ||
                            !Number.isFinite(Number(c.value(r)))
                              ? "—"
                              : fmtNum(c.value(r))}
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

          {/* Tablet / desktop: table — the item column stays put when the
              table scrolls sideways */}
          <div className="scroll-slim hidden overflow-x-auto sm:block">
            <table className="w-full min-w-[42rem] text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200/80 bg-slate-50/60 text-xs uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                  <th className="sticky left-0 z-10 w-40 max-w-40 border-r border-slate-200/60 bg-slate-50 px-4 py-3 font-semibold dark:border-white/5 dark:bg-slate-900">
                    Item
                  </th>
                  {cols.map((c) => (
                    <th
                      key={c.label}
                      className={`whitespace-nowrap px-2.5 py-3 font-semibold ${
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
                    <td className="sticky left-0 z-10 w-40 max-w-40 border-r border-slate-100 bg-white px-4 py-3 dark:border-white/5 dark:bg-slate-900">
                      <div className="flex items-center gap-1.5">
                        <p className="truncate font-semibold">{r.name}</p>
                        {r.is_suspended && <Badge tone="rose">SUSPENDED</Badge>}
                        {!r.track_stock && (
                          <Badge tone="slate">TRACKING OFF</Badge>
                        )}
                      </div>
                    </td>
                    {cols.map((c) => (
                      <td
                        key={c.label}
                        className={`whitespace-nowrap px-2.5 py-3 tabular-nums ${
                          c.right === false
                            ? "text-xs text-slate-500 dark:text-slate-400"
                            : `text-right ${c.cls ? c.cls(r) : ""}`
                        }`}
                      >
                        {c.value(r) === null ||
                        !Number.isFinite(Number(c.value(r))) ? (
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
                  <td className="sticky left-0 z-10 w-40 max-w-40 border-r border-slate-200/60 bg-slate-50 px-4 py-3 text-slate-500 dark:border-white/5 dark:bg-slate-900 dark:text-slate-400">
                    Totals · {rows.length} item{rows.length === 1 ? "" : "s"}
                  </td>
                  {cols.map((c) => (
                    <td
                      key={c.label}
                      className={`whitespace-nowrap px-2.5 py-3 ${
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

  // Shelf units each linked counter item accounts for — twice: portions
  // PRODUCED ÷ yield (what runs declared) and portions SOLD ÷ yield
  // (what the till confirms).
  const equivByItem = useMemo(() => {
    const m = {};
    for (const l of itemLinks) {
      const r = rowById[l.counter_item];
      const y = Number(l.yield_qty) || 1;
      m[l.counter_item] = {
        made: Number(r?.produced ?? 0) / y,
        sold: Number(r?.sold ?? 0) / y,
      };
    }
    return m;
  }, [itemLinks, rowById]);
  const sumEquiv = (key) =>
    Object.values(equivByItem).reduce((s, v) => s + v[key], 0);
  const madeEquiv = sumEquiv("made");
  const soldEquiv = sumEquiv("sold");

  const unit = item.unit_of_measure;
  const issued = Number(item.issued ?? item.usage ?? 0);
  const returned = Number(item.returned ?? 0);
  // Issued but not yet converted into declared portions — still sitting
  // in production (or lost) once the produced share is accounted for.
  const leftUnproduced = Math.max(0, issued - madeEquiv);
  const variance = issued - soldEquiv;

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

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard
          icon={Boxes}
          label="Issued"
          value={`${fmtNum(issued)} ${unit}`}
          sub={
            returned > 0
              ? `${fmtNum(returned)} ${unit} returned to store`
              : "traded to production"
          }
          tone="amber"
        />
        <StatCard
          icon={PackagePlus}
          label="Produced ≈"
          value={`${fmtNum(madeEquiv)} ${unit}`}
          sub="portions made ÷ yield"
          tone="emerald"
        />
        <StatCard
          icon={ShoppingBasket}
          label="Sold ≈"
          value={`${fmtNum(soldEquiv)} ${unit}`}
          sub="portions sold ÷ yield"
          tone="indigo"
        />
        <StatCard
          icon={Scale}
          label="Variance"
          value={`${fmtNum(variance)} ${unit}`}
          sub="issued − sold ≈"
          tone={
            variance > 0 ? "amber" : variance < 0 ? "rose" : "emerald"
          }
        />
      </div>

      <Card className="overflow-hidden">
          <div className="border-b border-slate-200/80 px-4 py-4 sm:px-5 dark:border-white/5">
            <h3 className="font-display font-semibold">
              Counter items — produced vs sold
            </h3>
            <p className="mt-0.5 text-xs text-slate-400">
              Made ≈ = produced portions ÷ yield · Sold ≈ = sold portions ÷
              yield — the {unit} of {item.name} each counter item accounts
              for.
            </p>
          </div>
          {itemLinks.length === 0 ? (
            <p className="px-6 py-16 text-center text-sm text-slate-400">
              {item.name} has no linked counter items.
            </p>
          ) : (
            <div className="scroll-slim overflow-x-auto">
              <table className="w-full min-w-[36rem] text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200/80 bg-slate-50/60 text-xs uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                    <th className="sticky left-0 z-10 w-40 max-w-40 border-r border-slate-200/60 bg-slate-50 px-4 py-3 font-semibold dark:border-white/5 dark:bg-slate-900">
                      Item
                    </th>
                    <th className="whitespace-nowrap px-2.5 py-3 text-right font-semibold">
                      Opening
                    </th>
                    <th className="whitespace-nowrap px-2.5 py-3 text-right font-semibold">
                      Produced
                    </th>
                    <th className="whitespace-nowrap px-2.5 py-3 text-right font-semibold">
                      Made ≈ ({unit})
                    </th>
                    <th className="whitespace-nowrap px-2.5 py-3 text-right font-semibold">
                      Sold
                    </th>
                    <th className="whitespace-nowrap px-2.5 py-3 text-right font-semibold">
                      Sold ≈ ({unit})
                    </th>
                    <th className="whitespace-nowrap px-4 py-3 text-right font-semibold">
                      Closing
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                  {itemLinks.map((l) => {
                    const r = rowById[l.counter_item];
                    const eq = equivByItem[l.counter_item] ?? {
                      made: 0,
                      sold: 0,
                    };
                    return (
                      <tr
                        key={l.id}
                        className="transition-colors hover:bg-slate-50/70 dark:hover:bg-white/[0.03]"
                      >
                        <td className="sticky left-0 z-10 w-40 max-w-40 border-r border-slate-100 bg-white px-4 py-3 dark:border-white/5 dark:bg-slate-900">
                          <p className="truncate font-semibold">
                            {l.counter_item_name}
                          </p>
                        </td>
                        <td className="whitespace-nowrap px-2.5 py-3 text-right tabular-nums">
                          {fmtNum(r?.opening ?? 0)}{" "}
                          <span className="text-[10px] font-normal text-slate-400">
                            {l.counter_unit}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-2.5 py-3 text-right tabular-nums text-emerald-600 dark:text-emerald-400">
                          {fmtNum(r?.produced ?? 0)}{" "}
                          <span className="text-[10px] font-normal text-slate-400">
                            {l.counter_unit}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-2.5 py-3 text-right font-semibold tabular-nums text-amber-600 dark:text-amber-400">
                          {fmtNum(eq.made)}
                          <span className="block text-[10px] font-normal text-slate-400">
                            {item.name}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-2.5 py-3 text-right tabular-nums">
                          {fmtNum(r?.sold ?? 0)}{" "}
                          <span className="text-[10px] font-normal text-slate-400">
                            {l.counter_unit}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-2.5 py-3 text-right font-semibold tabular-nums text-indigo-600 dark:text-indigo-400">
                          {fmtNum(eq.sold)}
                          <span className="block text-[10px] font-normal text-slate-400">
                            {item.name}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-right font-semibold tabular-nums">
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
                    <td className="sticky left-0 z-10 border-r border-slate-200/60 bg-slate-50 px-4 py-3 text-slate-500 dark:border-white/5 dark:bg-slate-900 dark:text-slate-400">
                      Totals · {itemLinks.length} item
                      {itemLinks.length === 1 ? "" : "s"}
                    </td>
                    <td className="whitespace-nowrap px-2.5 py-3 text-right tabular-nums">
                      {fmtNum(
                        itemLinks.reduce(
                          (s, l) =>
                            s + Number(rowById[l.counter_item]?.opening ?? 0),
                          0
                        )
                      )}
                    </td>
                    <td className="whitespace-nowrap px-2.5 py-3 text-right tabular-nums text-emerald-600 dark:text-emerald-400">
                      {fmtNum(
                        itemLinks.reduce(
                          (s, l) =>
                            s +
                            Number(rowById[l.counter_item]?.produced ?? 0),
                          0
                        )
                      )}
                    </td>
                    <td className="whitespace-nowrap px-2.5 py-3 text-right tabular-nums text-amber-600 dark:text-amber-400">
                      {fmtNum(madeEquiv)}
                    </td>
                    <td className="whitespace-nowrap px-2.5 py-3 text-right tabular-nums">
                      {fmtNum(
                        itemLinks.reduce(
                          (s, l) =>
                            s + Number(rowById[l.counter_item]?.sold ?? 0),
                          0
                        )
                      )}
                    </td>
                    <td className="whitespace-nowrap px-2.5 py-3 text-right tabular-nums text-indigo-600 dark:text-indigo-400">
                      {fmtNum(soldEquiv)}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums">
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
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/80 bg-slate-50/60 px-4 py-3 sm:px-5 dark:border-white/5 dark:bg-white/[0.02]">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              {item.name} issued but not yet produced
            </p>
            <div className="flex items-center gap-2">
              <Badge tone={leftUnproduced > 0 ? "amber" : "emerald"}>
                {fmtNum(leftUnproduced)} {unit}
              </Badge>
              <Badge
                tone={
                  variance > 0 ? "amber" : variance < 0 ? "rose" : "emerald"
                }
              >
                {fmtNum(variance)} {unit} variance
              </Badge>
            </div>
          </div>
        </Card>
    </div>
  );
}
