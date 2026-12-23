import { ArrowRight, Boxes, ShoppingBasket } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import DashboardLayout from "../components/DashboardLayout";
import PageHero from "../components/PageHero";
import {
  SessionCoverageNote,
  TillSessionSelect,
  useTillSessionRange,
} from "../components/TillSessionFilter";
import { Badge, Card, ErrorState, Spinner } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useStockFeed } from "../context/StockFeedContext";
import { useToast } from "../context/ToastContext";
import StockBranchPicker from "../components/StockBranchPicker";
import { api, roleBase } from "../lib/api";
import { useStockBranch, withStockBranch } from "../lib/stockBranch";
import { iso, useDateRange, withRange } from "../lib/dateRange";
import { useRequestGate } from "../lib/requestGate";
import { productionNav } from "../lib/storeNav";

const fmtNum = (v) =>
  Number(v).toLocaleString(undefined, { maximumFractionDigits: 6 });

const MOVE_META = {
  PRODUCED: { label: "PRODUCED", tone: "emerald" },
  TRADE_IN: { label: "RETURNED", tone: "sky" },
  TRADE_OUT: { label: "USED", tone: "amber" },
};

const moveMeta = (m) => MOVE_META[m.kind] ?? MOVE_META.TRADE_OUT;

const moveDetail = (m) =>
  m.kind === "PRODUCED"
    ? m.batch?.shelf_item_name
      ? `${m.reason ?? "PRODUCED"} · from ${m.batch.shelf_item_name}`
      : m.reason
    : m.kind === "TRADE_IN"
      ? m.reason
      : (m.trade_party_name ?? "—");

export default function ProductionDetail({ section = "SHELF" }) {
  const { user } = useAuth();
  const [stockBranch, setStockBranch] = useStockBranch(user);
  const toast = useToast();
  const base = roleBase(user);
  const nav = useMemo(() => productionNav(base), [base]);
  const { itemId } = useParams();
  const id = Number(itemId);
  const isShelf = section === "SHELF";
  const SectionIcon = isShelf ? Boxes : ShoppingBasket;

  const [items, setItems] = useState([]);
  const [links, setLinks] = useState([]);
  const [moves, setMoves] = useState([]);
  const [soldMap, setSoldMap] = useState({});
  const [prodMap, setProdMap] = useState({});
  const [batches, setBatches] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(null);

  const today = iso(new Date());
  // Same window the analytics page drives — picking a till session sets
  // the range to its coverage window and scopes sold figures to the
  // session's branch; "All sessions" resets to all-time.
  const { range, onRange } = useDateRange({ from: today, to: today });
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
        const [itemData, linkData, sales, report, produced, traded, returned, batchData] =
          await Promise.all([
            api(withStockBranch("/items/", stockBranch)),
            api(withStockBranch("/production-links/", stockBranch)),
            api(`/branches/sales-summary/${salesSuffix}`),
            api(withStockBranch(`/production-report/${suffix}`, stockBranch)),
            api(
              withStockBranch(
                `/stock-movements/?kind=PRODUCED&item=${id}&limit=2000${and}`,
                stockBranch
              )
            ),
            api(
              withStockBranch(
                `/stock-movements/?kind=TRADE_OUT&trade_reason=PRODUCTION&item=${id}&limit=2000${and}`,
                stockBranch
              )
            ),
            api(
              withStockBranch(
                `/stock-movements/?kind=TRADE_IN&trade_reason=PRODUCTION&item=${id}&limit=2000${and}`,
                stockBranch
              )
            ),
            api(
              withStockBranch(`/production-batches/${suffix}`, stockBranch)
            ),
          ]);
        if (!gate.isCurrent(seq)) return;
        setItems(itemData);
        setLinks(linkData);
        setSoldMap(
          Object.fromEntries(sales.map((r) => [r.item, Number(r.qty)]))
        );
        setProdMap(Object.fromEntries(report.map((r) => [r.id, r])));
        setMoves(
          [...produced, ...traded, ...returned].sort(
            (a, b) => new Date(b.created_at) - new Date(a.created_at)
          )
        );
        setBatches(batchData);
        setLoadError(null);
        setLoaded(true);
      } catch (err) {
        if (!gate.isCurrent(seq)) return;
        setLoadError(err.message);
        if (!silent) toast.error(err.message);
      } finally {
        if (gate.isCurrent(seq)) setLoading(false);
      }
    },
    [id, range, branch, toast, stockBranch, gate]
  );

  useEffect(() => {
    if (sessionsReady) load();
  }, [sessionsReady, load]);

  const feed = useStockFeed();
  useEffect(() => {
    if (feed?.version != null) load({ silent: true });
  }, [feed?.version, load]);

  const itemsById = useMemo(
    () => Object.fromEntries(items.map((i) => [i.id, i])),
    [items]
  );

  const item = itemsById[id];
  const wrongSection = item && item.section !== section;

  const itemLinks = useMemo(
    () =>
      links.filter((l) =>
        isShelf ? l.shelf_item === id : l.counter_item === id
      ),
    [links, isShelf, id]
  );

  const soldQty = isShelf ? 0 : soldMap[id] ?? 0;
  const stockedIn = Number(prodMap[id]?.produced ?? 0);
  const inStock = Number(item?.stock_qty ?? 0);

  // Period wording for the filtered figures — matches the analytics
  // page (default today, till-session or manual range).
  const periodLabel = session
    ? "in session"
    : !range.from && !range.to
      ? "all-time"
      : range.from === range.to && range.from === today
        ? "today"
        : "in range";

  // Shelf usage per shelf item that produced this counter item — every
  // batch whose PRODUCED lines include it, so shelf items with no
  // current ProductionLink still show up as "used to prepare it".
  const usedBy = useMemo(() => {
    if (isShelf) return {};
    const map = {};
    for (const b of batches) {
      if (!b.shelf_item) continue;
      const producedQty = (b.produced ?? [])
        .filter((p) => p.item === id)
        .reduce((s, p) => s + Number(p.qty), 0);
      if (!producedQty) continue;
      const e = (map[b.shelf_item] ??= {
        produced: 0,
        used: 0,
        runs: 0,
        name: b.shelf_item_name,
        unit: b.shelf_unit,
      });
      e.produced += producedQty;
      e.used += Number(b.qty_used) || 0;
      e.runs += 1;
    }
    return map;
  }, [batches, id, isShelf]);

  // Breakdown rows — shelf view: one per linked counter item; counter
  // view: one per shelf item that produced it (linked + recorded).
  const rows = useMemo(() => {
    if (isShelf) {
      return itemLinks.map((l) => {
        const otherId = l.counter_item;
        const other = itemsById[otherId];
        const sold = soldMap[l.counter_item] ?? 0;
        const yieldQty = Number(l.yield_qty) || 0;
        return {
          link: l,
          other,
          otherId,
          sold,
          // linked counter item's stock / produced totals
          otherStock: Number(other?.stock_qty ?? 0),
          otherProduced: Number(prodMap[l.counter_item]?.produced ?? 0),
          // shelf units implied by the sold portions via this link
          usage: yieldQty ? sold / yieldQty : 0,
        };
      });
    }
    const linkedIds = new Set(itemLinks.map((l) => l.shelf_item));
    const mk = (sid, link) => {
      const use = usedBy[sid];
      const other = itemsById[sid];
      const yieldQty = link ? Number(link.yield_qty) : 0;
      return {
        link,
        other,
        otherId: sid,
        name: other?.name ?? link?.shelf_item_name ?? use?.name,
        unit: link?.shelf_unit ?? use?.unit ?? other?.unit_of_measure,
        stockQty: Number(other?.stock_qty ?? 0),
        producedQty: use?.produced ?? 0,
        usedQty: use?.used ?? 0,
        // This item's produced portions converted back to shelf units —
        // the share of the batch's accounted usage it explains.
        madeQty: yieldQty ? (use?.produced ?? 0) / yieldQty : null,
        runs: use?.runs ?? 0,
      };
    };
    return [
      ...itemLinks.map((l) => mk(l.shelf_item, l)),
      ...Object.keys(usedBy)
        .map(Number)
        .filter((sid) => !linkedIds.has(sid))
        .map((sid) => mk(sid, null)),
    ];
  }, [itemLinks, itemsById, isShelf, soldMap, prodMap, usedBy]);

  const totalUsage = rows.reduce((s, r) => s + (r.usage ?? 0), 0);
  // Shelf view is read-only — the issued stock traded in from the store
  // against what production generated (Σ stocked-in ÷ link yield).
  const issuedQty = Number(prodMap[id]?.issued ?? 0);
  const returnedQty = Number(prodMap[id]?.returned ?? 0);
  // Outstanding issued pool — the same "Traded" figure the analytics
  // shelf card reports for this item in the same window: unbatched
  // TRADE_OUT(PRODUCTION) − batch-covered − store returns.
  const outstandingQty = useMemo(() => {
    if (!isShelf) return 0;
    const unbatched = moves
      .filter((m) => m.kind === "TRADE_OUT" && !m.batch)
      .reduce((s, m) => s + Number(m.qty), 0);
    const covered = batches
      .filter((b) => b.shelf_item === id)
      .reduce(
        (s, b) =>
          s +
          Math.max(
            0,
            (Number(b.qty_used) || 0) - (Number(b.deducted_qty) || 0)
          ),
        0
      );
    const returnedSum = moves
      .filter((m) => m.kind === "TRADE_IN")
      .reduce((s, m) => s + Number(m.qty), 0);
    return Math.max(0, unbatched - covered - returnedSum);
  }, [moves, batches, id, isShelf]);
  const generatedQty = isShelf
    ? rows.reduce(
        (s, r) =>
          s +
          (Number(r.link.yield_qty)
            ? r.otherProduced / Number(r.link.yield_qty)
            : 0),
        0
      )
    : rows.reduce((s, r) => s + r.producedQty, 0);

  const title = item?.name ?? "Production Detail";

  return (
    <DashboardLayout nav={nav} title={title}>
      <div className="mx-auto max-w-5xl">
        <PageHero
          icon={SectionIcon}
          tone="amber"
          title={title}
          badges={item?.is_suspended && <Badge tone="rose">SUSPENDED</Badge>}
          eyebrow={
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">
              <Link
                to={`${base}/production-management`}
                className="transition-colors hover:text-amber-600 dark:hover:text-amber-400"
              >
                Production Management
              </Link>{" "}
              · {isShelf ? "Shelf item" : "Counter item"}
            </p>
          }
          sub={
            item &&
            (isShelf
              ? `${fmtNum(item.stock_qty)} ${item.unit_of_measure} in stock · ${fmtNum(totalUsage)} ${item.unit_of_measure} used by sold portions ${periodLabel}`
              : `${fmtNum(inStock)} ${item.unit_of_measure} in stock · ${fmtNum(soldQty)} sold ${periodLabel} · ${fmtNum(stockedIn)} stocked-in ${periodLabel}`)
          }
        />

        <Card className="mb-6 overflow-hidden">
          <div className="flex flex-wrap items-center gap-3 px-4 py-3.5 sm:px-5">
            <StockBranchPicker
              branch={stockBranch}
              onChange={setStockBranch}
            />
            <TillSessionSelect
              sessions={sessions}
              value={sessionId}
              onChange={pickSession}
            />
          </div>
          <SessionCoverageNote session={session} />
        </Card>

        {loading && !loaded ? (
          <Card>
            <div className="flex justify-center py-16">
              <Spinner />
            </div>
          </Card>
        ) : loadError && !loaded ? (
          <Card>
            <ErrorState message={loadError} onRetry={load} />
          </Card>
        ) : !item || wrongSection ? (
          <Card>
            <ErrorState message="This item was not found here." />
          </Card>
        ) : (
          <>
            {/* Shelf items that produced this item / items it produces */}
            <Card className="overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 px-4 py-4 sm:px-5 dark:border-white/5">
                <h3 className="font-display font-semibold">
                  {isShelf
                    ? `1 ${item.unit_of_measure} produces`
                    : "Produced from"}
                </h3>
                <Badge tone="amber">{rows.length}</Badge>
              </div>

              {rows.length === 0 ? (
                <p className="px-6 py-12 text-center text-sm text-slate-400">
                  {isShelf
                    ? "No linked counter items. Set up links in Production Settings."
                    : `No shelf items have produced ${item.name} yet.`}
                </p>
              ) : (
                <div className="overflow-x-auto scroll-slim">
                  <table className="w-full min-w-[34rem] text-left text-sm">
                    <thead>
                      <tr className="border-b border-slate-200/80 bg-slate-50/60 text-xs uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                        <th className="px-5 py-3 font-semibold">
                          {isShelf ? "Counter item" : "Shelf item"}
                        </th>
                        <th className="px-4 py-3 text-right font-semibold">
                          {isShelf ? `Per ${item.unit_of_measure}` : "Yield"}
                        </th>
                        {isShelf ? (
                          <>
                            <th className="px-4 py-3 text-right font-semibold">
                              In stock
                            </th>
                            <th className="px-4 py-3 text-right font-semibold">
                              Stocked in
                            </th>
                            <th className="px-4 py-3 text-right font-semibold">
                              {item.unit_of_measure} used
                            </th>
                            <th className="px-5 py-3 text-right font-semibold">
                              Sold
                            </th>
                          </>
                        ) : (
                          <>
                            <th className="px-4 py-3 text-right font-semibold">
                              Available
                            </th>
                            <th className="px-4 py-3 text-right font-semibold">
                              Produced
                            </th>
                            <th className="px-4 py-3 text-right font-semibold">
                              Used
                            </th>
                            <th className="px-5 py-3 text-right font-semibold">
                              Made ≈
                            </th>
                          </>
                        )}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                      {rows.map((r) => (
                        <tr
                          key={r.link?.id ?? `s-${r.otherId}`}
                          className="transition-colors hover:bg-slate-50/70 dark:hover:bg-white/[0.03]"
                        >
                          <td className="px-5 py-3.5">
                            <Link
                              to={`${base}/production-management/${
                                isShelf ? "counter" : "shelf"
                              }/${r.otherId}`}
                              className="block truncate text-sm font-semibold transition-colors hover:text-amber-600 dark:hover:text-amber-400"
                            >
                              {isShelf
                                ? (r.other?.name ?? r.link.counter_item_name)
                                : r.name}
                            </Link>
                            {!isShelf && !r.link && (
                              <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                                not linked
                              </p>
                            )}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3.5 text-right">
                            {r.link ? (
                              <>
                                <span className="font-display font-bold tabular-nums text-amber-600 dark:text-amber-400">
                                  {fmtNum(r.link.yield_qty)}
                                </span>{" "}
                                <span className="text-[10px] font-semibold uppercase text-slate-400">
                                  {isShelf
                                    ? r.link.counter_unit
                                    : `${r.link.counter_unit}/${r.link.shelf_unit}`}
                                </span>
                              </>
                            ) : (
                              <span className="text-slate-300 dark:text-slate-600">
                                —
                              </span>
                            )}
                          </td>
                          {isShelf ? (
                            <>
                              <td className="whitespace-nowrap px-4 py-3.5 text-right">
                                <span
                                  className={`font-display font-bold tabular-nums ${
                                    r.otherStock <= 0
                                      ? "text-rose-600 dark:text-rose-400"
                                      : "text-sky-600 dark:text-sky-400"
                                  }`}
                                >
                                  {fmtNum(r.otherStock)}
                                </span>{" "}
                                <span className="text-[10px] font-semibold uppercase text-slate-400">
                                  {r.link.counter_unit}
                                </span>
                              </td>
                              <td className="whitespace-nowrap px-4 py-3.5 text-right">
                                <span className="font-display font-bold tabular-nums text-violet-600 dark:text-violet-400">
                                  {fmtNum(r.otherProduced)}
                                </span>{" "}
                                <span className="text-[10px] font-semibold uppercase text-slate-400">
                                  {r.link.counter_unit}
                                </span>
                              </td>
                              <td className="whitespace-nowrap px-4 py-3.5 text-right">
                                <span className="font-display font-bold tabular-nums text-amber-600 dark:text-amber-400">
                                  {fmtNum(r.usage)}
                                </span>{" "}
                                <span className="text-[10px] font-semibold uppercase text-slate-400">
                                  {r.link.shelf_unit}
                                </span>
                              </td>
                              <td className="whitespace-nowrap px-5 py-3.5 text-right">
                                <span className="font-display font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                                  {fmtNum(r.sold)}
                                </span>{" "}
                                <span className="text-[10px] font-semibold uppercase text-slate-400">
                                  {r.link.counter_unit}
                                </span>
                              </td>
                            </>
                          ) : (
                            <>
                              <td className="whitespace-nowrap px-4 py-3.5 text-right">
                                <span
                                  className={`font-display font-bold tabular-nums ${
                                    r.stockQty <= 0
                                      ? "text-rose-600 dark:text-rose-400"
                                      : "text-sky-600 dark:text-sky-400"
                                  }`}
                                >
                                  {fmtNum(r.stockQty)}
                                </span>{" "}
                                <span className="text-[10px] font-semibold uppercase text-slate-400">
                                  {r.unit}
                                </span>
                              </td>
                              <td className="whitespace-nowrap px-4 py-3.5 text-right">
                                <span
                                  className={`font-display text-sm font-bold tabular-nums ${
                                    r.producedQty > 0
                                      ? "text-emerald-600 dark:text-emerald-400"
                                      : "text-slate-400"
                                  }`}
                                >
                                  +{fmtNum(r.producedQty)}{" "}
                                  {item.unit_of_measure}
                                  <ArrowRight className="ml-1 inline h-3.5 w-3.5" />
                                </span>
                              </td>
                              <td className="whitespace-nowrap px-4 py-3.5 text-right">
                                <span
                                  className="font-display font-bold tabular-nums text-amber-600 dark:text-amber-400"
                                  title={`${r.runs} production run${
                                    r.runs === 1 ? "" : "s"
                                  }`}
                                >
                                  {fmtNum(r.usedQty)}
                                </span>{" "}
                                <span className="text-[10px] font-semibold uppercase text-slate-400">
                                  {r.unit}
                                </span>
                              </td>
                              <td className="whitespace-nowrap px-5 py-3.5 text-right">
                                {r.madeQty == null ? (
                                  <span className="text-slate-300 dark:text-slate-600">
                                    —
                                  </span>
                                ) : (
                                  <>
                                    <span className="font-display font-bold tabular-nums text-indigo-600 dark:text-indigo-400">
                                      {fmtNum(r.madeQty)}
                                    </span>{" "}
                                    <span className="text-[10px] font-semibold uppercase text-slate-400">
                                      {r.unit}
                                    </span>
                                  </>
                                )}
                              </td>
                            </>
                          )}
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="border-t-2 border-slate-200 bg-slate-100/70 dark:border-white/10 dark:bg-white/[0.05]">
                        <td className="px-5 py-3 font-display text-sm font-bold">
                          TOTALS
                        </td>
                        <td className="px-4 py-3" />
                        {isShelf ? (
                          <>
                            <td className="whitespace-nowrap px-4 py-3 text-right font-display font-bold tabular-nums">
                              {fmtNum(
                                rows.reduce((s, r) => s + r.otherStock, 0)
                              )}
                            </td>
                            <td className="whitespace-nowrap px-4 py-3 text-right font-display font-bold tabular-nums text-violet-600 dark:text-violet-400">
                              {fmtNum(
                                rows.reduce((s, r) => s + r.otherProduced, 0)
                              )}
                            </td>
                            <td className="whitespace-nowrap px-4 py-3 text-right font-display font-bold tabular-nums text-amber-600 dark:text-amber-400">
                              {fmtNum(totalUsage)} {item.unit_of_measure}
                            </td>
                            <td className="whitespace-nowrap px-5 py-3 text-right font-display font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                              {fmtNum(rows.reduce((s, r) => s + r.sold, 0))}
                            </td>
                          </>
                        ) : (
                          <>
                            <td className="px-4 py-3" />
                            <td className="whitespace-nowrap px-4 py-3 text-right font-display font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                              +{fmtNum(generatedQty)} {item.unit_of_measure}
                            </td>
                            <td className="whitespace-nowrap px-4 py-3 text-right font-display font-bold tabular-nums text-amber-600 dark:text-amber-400">
                              {fmtNum(
                                rows.reduce((s, r) => s + r.usedQty, 0)
                              )}
                            </td>
                            <td className="whitespace-nowrap px-5 py-3" />
                          </>
                        )}
                      </tr>
                    </tfoot>
                  </table>
                </div>
              )}

              {rows.length > 0 && (
                <div className="border-t border-slate-200/80 bg-slate-50/60 px-4 py-4 sm:px-5 dark:border-white/5 dark:bg-white/[0.02]">
                  <p className="text-xs text-slate-400">
                    {isShelf
                      ? `${fmtNum(issuedQty)} ${item.unit_of_measure} issued from the store ${periodLabel} · ${fmtNum(returnedQty)} returned · ${fmtNum(outstandingQty)} outstanding pool · ${fmtNum(generatedQty)} generated`
                      : `${fmtNum(stockedIn)} ${item.unit_of_measure} stocked-in ${periodLabel} · ${fmtNum(soldQty)} ${item.unit_of_measure} sold ${periodLabel}`}
                  </p>
                </div>
              )}
            </Card>

            {/* Activity for this item */}
            <Card className="mt-6 overflow-hidden">
              <div className="flex items-center justify-between border-b border-slate-200/80 px-4 py-4 sm:px-5 dark:border-white/5">
                <h3 className="font-display font-semibold">
                  Production activity
                </h3>
                <Badge tone="amber">{moves.length}</Badge>
              </div>
              {moves.length === 0 ? (
                <p className="px-6 py-12 text-center text-sm text-slate-400">
                  No production activity for {item.name} yet.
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
                            <Badge tone={moveMeta(m).tone}>
                              {moveMeta(m).label}
                            </Badge>
                            <p className="truncate text-xs text-slate-400">
                              {moveDetail(m)}
                            </p>
                          </div>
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
                  <table className="w-full min-w-[34rem] text-left text-sm">
                    <thead>
                      <tr className="border-b border-slate-200/80 bg-slate-50/60 text-xs uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                        <th className="px-5 py-3.5 font-semibold">Date</th>
                        <th className="px-4 py-3.5 font-semibold">Type</th>
                        <th className="px-4 py-3.5 text-right font-semibold">
                          Qty
                        </th>
                        <th className="px-4 py-3.5 font-semibold">Detail</th>
                        <th className="px-5 py-3.5 font-semibold">
                          Recorded by
                        </th>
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
                          <td className="px-4 py-3.5 text-right font-display font-bold tabular-nums">
                            {fmtNum(m.qty)}{" "}
                            <span className="text-xs font-normal text-slate-400">
                              {m.unit_of_measure}
                            </span>
                          </td>
                          <td className="px-4 py-3.5 text-xs text-slate-500 dark:text-slate-400">
                            {moveDetail(m)}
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
          </>
        )}
      </div>
    </DashboardLayout>
  );
}
