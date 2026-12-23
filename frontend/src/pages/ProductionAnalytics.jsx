import {
  Boxes,
  ChartLine,
  ChevronRight,
  Factory,
  PackagePlus,
  Search,
  TriangleAlert,
} from "lucide-react";
import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import { useNavigate } from "react-router-dom";
import DashboardLayout from "../components/DashboardLayout";
import {
  SessionCoverageNote,
  TillSessionSelect,
  useTillSessionRange,
} from "../components/TillSessionFilter";
import { iso, useDateRange, withRange } from "../lib/dateRange";
import { useRequestGate } from "../lib/requestGate";
import PageHero from "../components/PageHero";
import {
  Badge,
  Card,
  ErrorState,
  Spinner,
  StatCard,
} from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useStockFeed } from "../context/StockFeedContext";
import { useToast } from "../context/ToastContext";
import StockBranchPicker from "../components/StockBranchPicker";
import { api, roleBase } from "../lib/api";
import { useStockBranch, withStockBranch } from "../lib/stockBranch";
import { productionNav } from "../lib/storeNav";

const fmtNum = (v) =>
  Number(v).toLocaleString(undefined, { maximumFractionDigits: 6 });

const fmtDT = (v) =>
  new Date(v).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });

// Movements made through a plain stock-in carry this reason prefix; runs
// made through the shelf-first flow are matched by their `batch` instead.
const REASON_PREFIX = "PRODUCTION STOCK IN";

function batchHeadline(batch) {
  if (batch.shelf_item) {
    return `${batch.shelf_item_name} — ${fmtNum(batch.qty_used)} ${
      batch.shelf_unit
    } used`;
  }
  return "PRODUCT STOCK IN" + (batch.note ? ` — ${batch.note}` : "");
}

function batchSub(batch) {
  const parts = [];
  if (batch.shelf_item) {
    const waste = Number(batch.waste_qty ?? 0);
    const deducted = Number(batch.deducted_qty ?? 0);
    const qtyUsed = Number(batch.qty_used ?? 0);
    parts.push(
      `accounted ${fmtNum(batch.accounted_qty)} ${batch.shelf_unit}`
    );
    if (deducted < qtyUsed) {
      parts.push(`deducted ${fmtNum(deducted)} ${batch.shelf_unit} now`);
    }
    if (waste > 0) {
      parts.push(
        `waste ${fmtNum(waste)} ${batch.shelf_unit}` +
          (batch.waste_reason ? ` (${batch.waste_reason})` : "")
      );
    } else if (waste < 0) {
      parts.push(`+${fmtNum(-waste)} ${batch.shelf_unit} over yield`);
    }
    if (batch.note) parts.push(batch.note);
  }
  parts.push(batch.created_by_name ?? "—");
  parts.push(fmtDT(batch.created_at));
  return parts.join(" · ");
}

export default function ProductionAnalytics() {
  const { user } = useAuth();
  const [stockBranch, setStockBranch] = useStockBranch(user);
  const toast = useToast();
  const base = roleBase(user);
  const nav = useMemo(() => productionNav(base), [base]);

  const [history, setHistory] = useState([]);
  const [shelfRows, setShelfRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [search, setSearch] = useState("");
  const today = iso(new Date());
  const { range, onRange } = useDateRange({ from: today, to: today });
  // Till-session pick scopes the range to the session's coverage
  // window (prev till's close → this till's close) and exposes the
  // session's branch so sold figures count only that till's receipts.
  const {
    sessions,
    session,
    sessionId,
    branch,
    pickSession,
    ready: sessionsReady,
  } = useTillSessionRange(onRange);

  const gate = useRequestGate();
  const load = useCallback(
    async ({ silent = false } = {}) => {
      const seq = gate.begin();
      if (!silent) setLoading(true);
      try {
        const qs = withRange(range).toString();
        const suffix = qs ? `?${qs}` : "";
        const and = qs ? `&${qs}` : "";
        const salesParams = withRange(range);
        if (branch) salesParams.set("branch", branch);
        const salesSuffix = salesParams.toString()
          ? `?${salesParams}`
          : "";
        const [
          moveData,
          itemData,
          linkData,
          tradeData,
          returnData,
          batchData,
          salesData,
        ] = await Promise.all([
          api(
            withStockBranch(
              `/stock-movements/?kind=PRODUCED&limit=200${and}`,
              stockBranch
            )
          ),
          api(withStockBranch("/items/", stockBranch)),
          api(withStockBranch("/production-links/", stockBranch)),
          api(
            withStockBranch(
              `/stock-movements/?kind=TRADE_OUT&trade_reason=PRODUCTION&limit=2000${and}`,
              stockBranch
            )
          ),
          api(
            withStockBranch(
              `/stock-movements/?kind=TRADE_IN&trade_reason=PRODUCTION&limit=2000${and}`,
              stockBranch
            )
          ),
          api(
            withStockBranch(`/production-batches/${suffix}`, stockBranch)
          ),
          api(`/branches/sales-summary/${salesSuffix}`),
        ]);
        if (!gate.isCurrent(seq)) return;
        setHistory(
          moveData.filter(
            (m) => m.batch || (m.reason ?? "").startsWith(REASON_PREFIX)
          )
        );

        // Per shelf item: portions sold, est. used (sold portions ÷
        // yield) and traded (outstanding pool = unbatched trades −
        // consumed − returned, the same maths as
        // ProductionUsageView.suggested).
        const est = {};
        const portionsSold = {};
        for (const l of linkData) {
          const soldRow = salesData.find((r) => r.item === l.counter_item);
          if (!soldRow) continue;
          const q = Number(soldRow.qty) || 0;
          portionsSold[l.shelf_item] =
            (portionsSold[l.shelf_item] ?? 0) + q;
          est[l.shelf_item] =
            (est[l.shelf_item] ?? 0) + q / (Number(l.yield_qty) || 1);
        }
        const traded = {};
        for (const m of tradeData)
          if (!m.batch)
            traded[m.item] = (traded[m.item] ?? 0) + (Number(m.qty) || 0);
        const covered = {};
        for (const b of batchData)
          covered[b.shelf_item] =
            (covered[b.shelf_item] ?? 0) +
            Math.max(
              0,
              (Number(b.qty_used) || 0) - (Number(b.deducted_qty) || 0)
            );
        const returned = {};
        for (const m of returnData)
          returned[m.item] = (returned[m.item] ?? 0) + (Number(m.qty) || 0);
        const linkCount = {};
        for (const l of linkData)
          linkCount[l.shelf_item] = (linkCount[l.shelf_item] ?? 0) + 1;
        setShelfRows(
          itemData
            .filter((i) => i.section === "SHELF" && !i.is_suspended)
            .map((i) => ({
              ...i,
              est: est[i.id] ?? 0,
              portions: portionsSold[i.id] ?? 0,
              req: Math.max(
                0,
                (traded[i.id] ?? 0) -
                  (covered[i.id] ?? 0) -
                  (returned[i.id] ?? 0)
              ),
              linked: linkCount[i.id] ?? 0,
            }))
            .sort(
              (a, b) =>
                b.est + b.req - (a.est + a.req) ||
                a.name.localeCompare(b.name)
            )
        );
        setLoadError(null);
      } catch (err) {
        if (!gate.isCurrent(seq)) return;
        setLoadError(err.message);
        if (!silent) toast.error(err.message);
      } finally {
        if (gate.isCurrent(seq)) setLoading(false);
      }
    },
    [range, branch, toast, stockBranch, gate]
  );

  useEffect(() => {
    if (sessionsReady) load();
  }, [sessionsReady, load]);

  const feed = useStockFeed();
  useEffect(() => {
    if (feed?.version != null) load({ silent: true });
  }, [feed?.version, load]);

  const query = search.trim().toUpperCase();
  const filtered = useMemo(
    () =>
      query
        ? history.filter(
            (m) =>
              (m.item_name ?? "").toUpperCase().includes(query) ||
              (m.reason ?? "").toUpperCase().includes(query) ||
              (m.batch?.shelf_item_name ?? "")
                .toUpperCase()
                .includes(query) ||
              (m.batch?.created_by_name ?? "")
                .toUpperCase()
                .includes(query) ||
              (m.created_by_name ?? "").toUpperCase().includes(query)
          )
        : history,
    [history, query]
  );

  const filteredShelf = useMemo(
    () =>
      query
        ? shelfRows.filter((i) => i.name.toUpperCase().includes(query))
        : shelfRows,
    [shelfRows, query]
  );

  // Headline figures — all derived from the generated movement rows.
  const stats = useMemo(() => {
    const batchIds = new Set();
    let wasteRuns = 0;
    let portions = 0;
    for (const m of filtered) {
      portions += Number(m.qty) || 0;
      const b = m.batch;
      if (b && !batchIds.has(b.id)) {
        batchIds.add(b.id);
        if (Number(b.waste_qty) > 0) wasteRuns += 1;
      }
    }
    return {
      runs: batchIds.size,
      lines: filtered.length,
      portions,
      wasteRuns,
    };
  }, [filtered]);

  return (
    <DashboardLayout nav={nav} title="Production Analytics">
      <div className="mx-auto max-w-6xl">
        <PageHero
          icon={ChartLine}
          tone="emerald"
          title="Production Analytics"
          sub="Generated record of production activity — runs, portions produced and wastage for the filtered period."
          className="mb-5"
        />

        {loading && history.length === 0 ? (
          <div className="flex justify-center py-20">
            <Spinner />
          </div>
        ) : loadError && history.length === 0 ? (
          <Card>
            <ErrorState message={loadError} onRetry={load} />
          </Card>
        ) : (
          <>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard
                icon={Factory}
                label="Production runs"
                value={stats.runs}
                sub="batched shelf-to-counter sessions"
                tone="emerald"
              />
              <StatCard
                icon={PackagePlus}
                label="Portions produced"
                value={fmtNum(stats.portions)}
                sub="counter items stocked in"
                tone="indigo"
              />
              <StatCard
                icon={ChartLine}
                label="Stock-in lines"
                value={stats.lines}
                sub="generated movement rows"
                tone="violet"
              />
              <StatCard
                icon={TriangleAlert}
                label="Runs with wastage"
                value={stats.wasteRuns}
                sub="unaccounted shelf variance"
                tone="amber"
              />
            </div>

            <ShelfCard
              rows={filteredShelf}
              search={search}
              onSearch={setSearch}
              sessions={sessions}
              session={session}
              sessionId={sessionId}
              onSession={pickSession}
              base={base}
              stockBranch={stockBranch}
              setStockBranch={setStockBranch}
            />

            <HistoryCard history={filtered} />
          </>
        )}
      </div>
    </DashboardLayout>
  );
}

function HistoryCard({ history }) {
  // Group movements by their production batch — one block per session.
  const groups = useMemo(() => {
    const out = [];
    const byBatch = new Map();
    for (const m of history) {
      const b = m.batch?.id;
      if (!b) {
        out.push({ key: `m-${m.id}`, batch: null, rows: [m] });
        continue;
      }
      let g = byBatch.get(b);
      if (!g) {
        g = { key: `b-${b}`, batch: m.batch, rows: [] };
        byBatch.set(b, g);
        out.push(g);
      }
      g.rows.push(m);
    }
    return out;
  }, [history]);

  const renderMobileRow = (m) => (
    <div key={m.id} className="px-4 py-3">
      <div className="flex items-baseline justify-between gap-3">
        <p className="min-w-0 truncate text-sm font-semibold">
          {m.item_name}
        </p>
        <p className="shrink-0 font-display text-sm font-bold tabular-nums">
          {fmtNum(m.qty)}{" "}
          <span className="text-xs font-normal text-slate-400">
            {m.unit_of_measure}
          </span>
        </p>
      </div>
      {!m.batch && (
        <>
          <p className="mt-0.5 truncate text-xs text-slate-400">
            {fmtDT(m.created_at)} · {m.created_by_name ?? "—"}
          </p>
          {m.reason.slice(REASON_PREFIX.length).trim() && (
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {m.reason.slice(REASON_PREFIX.length).trim()}
            </p>
          )}
        </>
      )}
    </div>
  );

  const renderDesktopRow = (m) => (
    <tr
      key={m.id}
      className="transition-colors hover:bg-slate-50/70 dark:hover:bg-white/[0.03]"
    >
      <td className="px-5 py-3 whitespace-nowrap text-slate-500 tabular-nums dark:text-slate-400">
        {m.batch ? "" : fmtDT(m.created_at)}
      </td>
      <td className="px-4 py-3 font-semibold">{m.item_name}</td>
      <td className="px-4 py-3 text-right font-display font-bold tabular-nums">
        {fmtNum(m.qty)}{" "}
        <span className="text-xs font-normal text-slate-400">
          {m.unit_of_measure}
        </span>
      </td>
      <td className="px-4 py-3 text-xs text-slate-500 dark:text-slate-400">
        {m.batch
          ? m.reason
          : m.reason.slice(REASON_PREFIX.length).trim() || "—"}
      </td>
      <td className="px-5 py-3 text-slate-500 dark:text-slate-400">
        {m.batch ? "" : m.created_by_name ?? "—"}
      </td>
    </tr>
  );

  const mobileHead = (g) => (
    <div className="border-b border-slate-100 bg-slate-50/70 px-4 py-2.5 dark:border-white/5 dark:bg-white/[0.03]">
      <p className="flex items-center gap-1.5 text-xs font-bold text-slate-700 dark:text-slate-200">
        <Boxes className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
        {batchHeadline(g.batch)}
      </p>
      <p className="mt-0.5 text-[11px] text-slate-400">
        {batchSub(g.batch)}
      </p>
    </div>
  );

  const desktopHead = (g) => (
    <tr
      key={`${g.key}-head`}
      className="bg-slate-50/70 dark:bg-white/[0.03]"
    >
      <td colSpan={5} className="px-5 py-2.5">
        <p className="flex items-center gap-1.5 text-xs font-bold text-slate-700 dark:text-slate-200">
          <Boxes className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
          {batchHeadline(g.batch)}
        </p>
        <p className="mt-0.5 text-[11px] text-slate-400">
          {batchSub(g.batch)}
        </p>
      </td>
    </tr>
  );

  return (
    <Card className="mt-6 overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 px-5 py-4 dark:border-white/5">
        <div className="flex items-center gap-2">
          <h3 className="font-display font-semibold">Production records</h3>
          <Badge tone="emerald">{history.length}</Badge>
        </div>
        <p className="text-xs text-slate-400">
          Stock-ins generated by runs — filtered range.
        </p>
      </div>

      {history.length === 0 ? (
        <p className="px-6 py-16 text-center text-sm text-slate-400">
          No production records in this period.
        </p>
      ) : (
        <>
          {/* Mobile: compact list — fits the screen, no sideways scroll */}
          <ul className="divide-y divide-slate-100 sm:hidden dark:divide-white/5">
            {groups.map((g) => (
              <li key={g.key}>
                {g.batch && mobileHead(g)}
                {g.rows.map(renderMobileRow)}
              </li>
            ))}
          </ul>

          {/* Tablet / desktop: table */}
          <div className="hidden overflow-x-auto scroll-slim sm:block">
            <table className="w-full min-w-[34rem] text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200/80 bg-slate-50/60 text-xs uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                  <th className="px-5 py-3.5 font-semibold">Date</th>
                  <th className="px-4 py-3.5 font-semibold">Item</th>
                  <th className="px-4 py-3.5 text-right font-semibold">
                    Qty
                  </th>
                  <th className="px-4 py-3.5 font-semibold">Detail</th>
                  <th className="px-5 py-3.5 font-semibold">Signed by</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                {groups.map((g) => (
                  <Fragment key={g.key}>
                    {g.batch && desktopHead(g)}
                    {g.rows.map(renderDesktopRow)}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Card>
  );
}

// Shelf-first analytics: per shelf item, the stock sales imply was consumed
// (est. used) vs the outstanding production pool traded from store —
// filtered to the picked till session / date range.
function ShelfCard({
  rows,
  search,
  onSearch,
  sessions,
  session,
  sessionId,
  onSession,
  base,
  stockBranch,
  setStockBranch,
}) {
  const navigate = useNavigate();

  const mini = (label, value, cls) => (
    <div className="rounded-lg bg-slate-50 px-2 py-1.5 dark:bg-white/5">
      <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
        {label}
      </p>
      <p
        className={`font-display text-sm font-bold tabular-nums ${
          cls ?? ""
        }`}
      >
        {value}
      </p>
    </div>
  );

  const open = (id) =>
    navigate(`${base}/production-management/shelf/${id}`);

  return (
    <Card className="mt-6 overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 px-5 py-4 dark:border-white/5">
        <div className="flex items-center gap-2">
          <h3 className="font-display font-semibold">Shelf items</h3>
          <Badge tone="emerald">{rows.length}</Badge>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <StockBranchPicker
            branch={stockBranch}
            onChange={setStockBranch}
          />
          <TillSessionSelect
            sessions={sessions}
            value={sessionId}
            onChange={onSession}
          />
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              value={search}
              onChange={(e) => onSearch(e.target.value.toUpperCase())}
              placeholder="SEARCH"
              autoComplete="off"
              className="w-44 rounded-xl border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm uppercase text-slate-900 shadow-sm transition-all placeholder:text-slate-400 hover:border-slate-300 focus:outline-none focus:ring-4 focus:border-emerald-500 focus:ring-emerald-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:placeholder:text-slate-500 dark:hover:border-white/20 dark:focus:border-emerald-400"
            />
          </div>
        </div>
      </div>
      <SessionCoverageNote session={session} />

      {rows.length === 0 ? (
        <p className="px-6 py-16 text-center text-sm text-slate-400">
          No shelf items.
        </p>
      ) : (
        <>
          {/* Mobile: compact stat cells */}
          <ul className="divide-y divide-slate-100 sm:hidden dark:divide-white/5">
            {rows.map((i) => {
              const v = i.req - i.est;
              return (
                <li
                  key={i.id}
                  onClick={() => open(i.id)}
                  className="cursor-pointer px-4 py-3.5 transition-colors hover:bg-slate-50/70 dark:hover:bg-white/[0.03]"
                >
                  <div className="flex items-baseline justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold">
                        {i.name}
                      </p>
                      <p className="mt-0.5 truncate text-xs text-slate-400">
                        {[i.category?.name, i.unit_of_measure]
                          .filter(Boolean)
                          .join(" · ")}
                        {i.linked ? ` · ${i.linked} linked` : ""}
                      </p>
                    </div>
                    <ChevronRight className="h-4 w-4 shrink-0 text-slate-300 dark:text-slate-600" />
                  </div>
                  <div className="mt-2 grid grid-cols-2 gap-2">
                    {mini(
                      "Portions sold",
                      fmtNum(i.portions),
                      "text-emerald-600 dark:text-emerald-400"
                    )}
                    {mini(
                      "Traded",
                      fmtNum(i.req),
                      "text-indigo-600 dark:text-indigo-400"
                    )}
                    {mini("Est. used", fmtNum(i.est))}
                    {mini(
                      "Variance",
                      fmtNum(v),
                      v > 0
                        ? "text-amber-600 dark:text-amber-400"
                        : v < 0
                          ? "text-rose-600 dark:text-rose-400"
                          : undefined
                    )}
                  </div>
                </li>
              );
            })}
          </ul>

          {/* Tablet / desktop: table */}
          <div className="hidden overflow-x-auto scroll-slim sm:block">
            <table className="w-full min-w-[34rem] text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200/80 bg-slate-50/60 text-xs uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                  <th className="px-5 py-3.5 font-semibold">Item</th>
                  <th className="px-4 py-3.5 font-semibold">Unit</th>
                  <th className="px-4 py-3.5 text-right font-semibold">
                    Portions sold
                  </th>
                  <th className="px-4 py-3.5 text-right font-semibold">
                    Traded
                  </th>
                  <th className="px-4 py-3.5 text-right font-semibold">
                    Est. used
                  </th>
                  <th className="px-4 py-3.5 text-right font-semibold">
                    Variance
                  </th>
                  <th className="w-10 px-4 py-3.5" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                {rows.map((i) => {
                  const v = i.req - i.est;
                  return (
                    <tr
                      key={i.id}
                      onClick={() => open(i.id)}
                      className="cursor-pointer transition-colors hover:bg-slate-50/70 dark:hover:bg-white/[0.03]"
                    >
                      <td className="px-5 py-3">
                        <p className="font-semibold">{i.name}</p>
                        <p className="text-xs text-slate-400">
                          {i.category?.name}
                          {i.linked ? ` · ${i.linked} linked` : ""}
                        </p>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-500 dark:text-slate-400">
                        {i.unit_of_measure}
                      </td>
                      <td className="px-4 py-3 text-right font-display font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                        {fmtNum(i.portions)}
                      </td>
                      <td className="px-4 py-3 text-right font-display font-bold tabular-nums text-indigo-600 dark:text-indigo-400">
                        {fmtNum(i.req)}
                      </td>
                      <td className="px-4 py-3 text-right font-display font-bold tabular-nums">
                        {fmtNum(i.est)}
                      </td>
                      <td
                        className={`px-4 py-3 text-right font-display font-bold tabular-nums ${
                          v > 0
                            ? "text-amber-600 dark:text-amber-400"
                            : v < 0
                              ? "text-rose-600 dark:text-rose-400"
                              : "text-slate-400"
                        }`}
                      >
                        {fmtNum(v)}
                      </td>
                      <td className="px-4 py-3 text-right text-slate-300 dark:text-slate-600">
                        <ChevronRight className="ml-auto h-4 w-4" />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>


          <p className="border-t border-slate-200/80 bg-slate-50/60 px-5 py-3 text-xs leading-relaxed text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
            <strong>Portions sold</strong> — counter portions sold in the
            range (a picked till session counts only its branch's
            receipts). <strong>Traded</strong> — the
            outstanding store-requested pool — trades not yet consumed by
            a batch, minus store returns. <strong>Est. used</strong> — portions
            sold in the range ÷ yield, the shelf stock sales
            imply. <strong>Variance</strong> — traded
            minus est. used: positive is stock out but not yet accounted by
            sales, negative is sales exceeding the traded pool.
          </p>
        </>
      )}
    </Card>
  );
}
