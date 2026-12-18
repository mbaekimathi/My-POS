import {
  ArrowRight,
  Boxes,
  FlaskConical,
  ShoppingBasket,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import DashboardLayout from "../components/DashboardLayout";
import PageHero from "../components/PageHero";
import { Badge, Button, Card, ErrorState, Spinner } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useStockFeed } from "../context/StockFeedContext";
import { useToast } from "../context/ToastContext";
import { api, roleBase } from "../lib/api";
import { iso } from "../lib/dateRange";
import { productionNav } from "../lib/storeNav";

const fmtNum = (v) =>
  Number(v).toLocaleString(undefined, { maximumFractionDigits: 4 });

const MOVE_META = {
  PRODUCED: { label: "PRODUCED", tone: "emerald" },
  TRADE_IN: { label: "RETURNED", tone: "sky" },
  TRADE_OUT: { label: "USED", tone: "amber" },
};

const moveMeta = (m) => MOVE_META[m.kind] ?? MOVE_META.TRADE_OUT;

const qtyCls =
  "w-28 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm text-right tabular-nums text-slate-900 shadow-sm transition-all focus:outline-none focus:ring-2 focus:border-amber-500 focus:ring-amber-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:focus:border-amber-400";

function firstErr(d) {
  if (!d) return null;
  if (typeof d === "string") return d;
  if (Array.isArray(d)) return firstErr(d[0]);
  if (typeof d === "object") return firstErr(Object.values(d)[0]);
  return String(d);
}

export default function ProductionDetail({ section = "SHELF" }) {
  const { user } = useAuth();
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
  const [soldTodayMap, setSoldTodayMap] = useState({});
  const [prodMap, setProdMap] = useState({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);

  const [useQty, setUseQty] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState(null);

  const load = useCallback(
    async ({ silent = false } = {}) => {
      if (!silent) setLoading(true);
      const today = iso(new Date());
      try {
        const [itemData, linkData, sales, salesToday, report, produced, traded, returned] =
          await Promise.all([
            api("/items/"),
            api("/production-links/"),
            api("/branches/sales-summary/"),
            api(`/branches/sales-summary/?from=${today}&to=${today}`),
            api("/production-report/"),
            api(`/stock-movements/?kind=PRODUCED&item=${id}`),
            api(
              `/stock-movements/?kind=TRADE_OUT&trade_reason=PRODUCTION&item=${id}`
            ),
            api(
              `/stock-movements/?kind=TRADE_IN&trade_reason=PRODUCTION&item=${id}`
            ),
          ]);
        setItems(itemData);
        setLinks(linkData);
        setSoldMap(
          Object.fromEntries(sales.map((r) => [r.item, Number(r.qty)]))
        );
        setSoldTodayMap(
          Object.fromEntries(salesToday.map((r) => [r.item, Number(r.qty)]))
        );
        setProdMap(Object.fromEntries(report.map((r) => [r.id, r])));
        setMoves(
          [...produced, ...traded, ...returned].sort(
            (a, b) => new Date(b.created_at) - new Date(a.created_at)
          )
        );
        setLoadError(null);
      } catch (err) {
        setLoadError(err.message);
        if (!silent) toast.error(err.message);
      } finally {
        setLoading(false);
      }
    },
    [id, toast]
  );

  useEffect(() => {
    load();
  }, [load]);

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
  const soldToday = isShelf ? 0 : soldTodayMap[id] ?? 0;
  const stockedIn = Number(prodMap[id]?.produced ?? 0);
  const inStock = Number(item?.stock_qty ?? 0);
  // Counter items: portions needed to cover today's sales, spread evenly
  // across the linked shelf items — each row's "use" is share / yield
  // (no manual input), so a run produces exactly `needed` portions.
  const needed = isShelf ? 0 : Math.max(0, soldToday - inStock);
  const neededShare = itemLinks.length ? needed / itemLinks.length : 0;

  // Breakdown rows — one per link, viewed from this item's side.
  const rows = useMemo(
    () =>
      itemLinks.map((l) => {
        const otherId = isShelf ? l.counter_item : l.shelf_item;
        const other = itemsById[otherId];
        const sold = isShelf ? soldMap[l.counter_item] ?? 0 : soldQty;
        const yieldQty = Number(l.yield_qty) || 0;
        return {
          link: l,
          other,
          otherId,
          sold,
          // linked counter item's stock / produced totals (shelf view)
          otherStock: Number(other?.stock_qty ?? 0),
          otherProduced: Number(prodMap[l.counter_item]?.produced ?? 0),
          // shelf units implied by the sold portions via this link
          usage: yieldQty ? sold / yieldQty : 0,
          qty: isShelf
            ? Number(useQty) || 0
            : yieldQty
              ? neededShare / yieldQty
              : 0,
        };
      }),
    [
      itemLinks,
      itemsById,
      isShelf,
      soldMap,
      soldQty,
      useQty,
      neededShare,
      prodMap,
    ]
  );

  const totalUsage = rows.reduce((s, r) => s + r.usage, 0);
  const totalProduced = rows.reduce(
    (s, r) => s + r.qty * Number(r.link.yield_qty),
    0
  );
  const overStock = isShelf
    ? item?.track_stock &&
      (Number(useQty) || 0) > Number(item?.stock_qty ?? 0)
    : rows.some(
        (r) =>
          r.other?.track_stock && r.qty > Number(r.other?.stock_qty ?? 0)
      );
  const canSubmit = rows.some((r) => r.qty > 0) && !overStock;

  const submit = async () => {
    setFormError(null);
    const lines = rows
      .filter((r) => r.qty > 0)
      .map((r) => ({
        shelf_item: isShelf ? id : r.link.shelf_item,
        qty: r.qty,
      }));
    if (lines.length === 0) {
      setFormError("Nothing to produce — no portions are needed.");
      return;
    }
    setSubmitting(true);
    try {
      await api("/production-runs/", { method: "POST", body: { lines } });
      toast.success("Production recorded — counter stock updated.");
      setUseQty("");
      await load();
      feed?.refresh();
    } catch (err) {
      setFormError(firstErr(err.data) ?? err.message);
    } finally {
      setSubmitting(false);
    }
  };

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
              ? `${fmtNum(item.stock_qty)} ${item.unit_of_measure} in stock · ${fmtNum(totalUsage)} ${item.unit_of_measure} used by sold portions`
              : `${fmtNum(inStock)} ${item.unit_of_measure} in stock · ${fmtNum(soldToday)} sold today · ${fmtNum(stockedIn)} stocked in`)
          }
        />

        {loading ? (
          <Card>
            <div className="flex justify-center py-16">
              <Spinner />
            </div>
          </Card>
        ) : loadError ? (
          <Card>
            <ErrorState message={loadError} onRetry={load} />
          </Card>
        ) : !item || wrongSection ? (
          <Card>
            <ErrorState message="This item was not found here." />
          </Card>
        ) : (
          <>
            {/* Breakdown of linked items */}
            <Card className="overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 px-4 py-4 sm:px-5 dark:border-white/5">
                <div>
                  <h3 className="font-display font-semibold">
                    {isShelf
                      ? `1 ${item.unit_of_measure} produces`
                      : "Produced from"}
                  </h3>
                  {!isShelf && (
                    <p className="mt-0.5 text-xs text-slate-400">
                      {fmtNum(soldToday)} sold today − {fmtNum(inStock)} in
                      stock →{" "}
                      {needed > 0
                        ? `${fmtNum(needed)} ${item.unit_of_measure} to produce`
                        : "nothing to produce"}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  {isShelf && (
                    <>
                      <span className="text-xs font-semibold uppercase tracking-wide text-slate-400">
                        Use
                      </span>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        inputMode="decimal"
                        value={useQty}
                        onChange={(e) => setUseQty(e.target.value)}
                        onKeyDown={(e) =>
                          e.key === "Enter" && canSubmit && submit()
                        }
                        placeholder="0"
                        className={`${qtyCls} ${
                          overStock
                            ? "border-rose-400 dark:border-rose-500"
                            : ""
                        }`}
                        aria-label={`Use ${item.name}`}
                      />
                      <span className="text-sm font-semibold text-slate-500 dark:text-slate-300">
                        {item.unit_of_measure}
                      </span>
                    </>
                  )}
                  <Badge tone="amber">{rows.length}</Badge>
                </div>
              </div>

              {rows.length === 0 ? (
                <p className="px-6 py-12 text-center text-sm text-slate-400">
                  No linked {isShelf ? "counter" : "shelf"} items. Set up links
                  in Production Settings.
                </p>
              ) : (
                <ul className="divide-y divide-slate-100 dark:divide-white/5">
                  {rows.map(
                    ({
                      link,
                      other,
                      otherId,
                      sold,
                      otherStock,
                      otherProduced,
                      usage,
                      qty,
                    }) => {
                    const over =
                      !isShelf &&
                      other?.track_stock &&
                      qty > Number(other?.stock_qty ?? 0);
                    const produced = qty * Number(link.yield_qty);
                    return (
                      <li
                        key={link.id}
                        className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3.5 sm:px-5"
                      >
                        <Link
                          to={`${base}/production-management/${
                            isShelf ? "counter" : "shelf"
                          }/${otherId}`}
                          className="group min-w-0 flex-1"
                        >
                          <p className="truncate text-sm font-semibold group-hover:text-amber-600 dark:group-hover:text-amber-400">
                            {other?.name ??
                              (isShelf
                                ? link.counter_item_name
                                : link.shelf_item_name)}
                          </p>
                          <p className="truncate text-xs text-slate-400">
                            {isShelf ? (
                              <>
                                {fmtNum(link.yield_qty)} {link.counter_unit} per{" "}
                                {link.shelf_unit} · {fmtNum(otherStock)} in
                                stock · {fmtNum(otherProduced)} stocked in ·{" "}
                                {fmtNum(sold)} sold → {fmtNum(usage)}{" "}
                                {link.shelf_unit} used
                              </>
                            ) : (
                              <>
                                {fmtNum(link.yield_qty)} {link.counter_unit}/
                                {link.shelf_unit} ·{" "}
                                {`${fmtNum(other?.stock_qty ?? 0)} ${link.shelf_unit} available`}
                                {soldQty > 0 &&
                                  ` · sold used ${fmtNum(usage)} ${link.shelf_unit}`}
                              </>
                            )}
                          </p>
                        </Link>

                        {!isShelf && (
                          <div
                            className="flex items-center gap-2 text-xs text-slate-400"
                            title={`${fmtNum(neededShare)} ${item.unit_of_measure} needed ÷ ${fmtNum(link.yield_qty)} ${link.counter_unit}/${link.shelf_unit}`}
                          >
                            <span className="font-semibold uppercase tracking-wide">
                              Use
                            </span>
                            <span
                              className={`rounded-lg bg-slate-100 px-2.5 py-1 font-display text-sm font-bold tabular-nums dark:bg-white/10 ${
                                over
                                  ? "text-rose-500"
                                  : "text-slate-700 dark:text-slate-200"
                              }`}
                            >
                              {fmtNum(qty)}
                            </span>
                            <span className="truncate font-semibold text-slate-500 dark:text-slate-300">
                              {link.shelf_unit}
                            </span>
                          </div>
                        )}

                        <span
                          className={`w-full text-left font-display text-sm font-bold tabular-nums sm:w-32 sm:text-right ${
                            produced > 0
                              ? "text-emerald-600 dark:text-emerald-400"
                              : "text-slate-400"
                          }`}
                        >
                          +{fmtNum(produced)} {link.counter_unit}
                          <ArrowRight className="ml-1 inline h-3.5 w-3.5" />
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}

              {rows.length > 0 && (
                <div className="flex flex-wrap items-center gap-3 border-t border-slate-200/80 bg-slate-50/60 px-4 py-4 sm:px-5 dark:border-white/5 dark:bg-white/[0.02]">
                  <div className="min-w-0 flex-1">
                    {overStock ? (
                      <p className="text-xs font-medium text-rose-500">
                        Not enough shelf stock for the required quantities.
                      </p>
                    ) : formError ? (
                      <p className="text-xs font-medium text-rose-500">
                        {formError}
                      </p>
                    ) : (
                      <p className="text-xs text-slate-400">
                        {isShelf
                          ? "Deducts the shelf item and stocks each linked counter item."
                          : needed > 0
                            ? `${fmtNum(soldToday)} sold today − ${fmtNum(inStock)} in stock — deducts the shelf items and produces +${fmtNum(totalProduced)} ${item.unit_of_measure} of ${item.name}.`
                            : `Counter stock already covers today's sales — nothing to produce.`}
                      </p>
                    )}
                  </div>
                  <Button
                    size="sm"
                    onClick={submit}
                    loading={submitting}
                    disabled={!canSubmit}
                    className="bg-gradient-to-r from-amber-500 to-orange-600 shadow-amber-600/30 hover:from-amber-400 hover:to-orange-500 hover:shadow-amber-600/40"
                  >
                    <FlaskConical className="h-4 w-4" /> Run Production
                  </Button>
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
                              {m.kind === "PRODUCED" || m.kind === "TRADE_IN"
                                ? m.reason
                                : (m.trade_party_name ?? "—")}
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
                            {m.kind === "PRODUCED" || m.kind === "TRADE_IN"
                              ? m.reason
                              : (m.trade_party_name ?? "—")}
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
