import {
  Boxes,
  PackagePlus,
  Search,
  TriangleAlert,
  X,
} from "lucide-react";
import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import { Link } from "react-router-dom";
import CodePromptModal from "../components/CodePromptModal";
import DashboardLayout from "../components/DashboardLayout";
import DateFilter from "../components/DateFilter";
import { iso, useDateRange, withRange } from "../lib/dateRange";
import PageHero from "../components/PageHero";
import { Badge, Card, ErrorState, Spinner } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useStockFeed } from "../context/StockFeedContext";
import { useToast } from "../context/ToastContext";
import { api, roleBase } from "../lib/api";
import { productionNav } from "../lib/storeNav";

const fmtNum = (v) =>
  Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 });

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

const fieldCls =
  "w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 shadow-sm transition-all placeholder:text-slate-400 hover:border-slate-300 focus:outline-none focus:ring-4 focus:border-emerald-500 focus:ring-emerald-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:placeholder:text-slate-500 dark:hover:border-white/20 dark:focus:border-emerald-400";

const cellCls =
  "w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-sm text-right tabular-nums text-slate-900 shadow-sm transition-all placeholder:text-slate-300 focus:outline-none focus:ring-2 focus:border-emerald-500 focus:ring-emerald-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:placeholder:text-slate-600 dark:focus:border-emerald-400";

function stockStatus(item) {
  if (!item.track_stock) return { label: "NOT TRACKED", tone: "slate" };
  const q = Number(item.stock_qty ?? 0);
  if (q <= 0) return { label: "OUT OF STOCK", tone: "rose" };
  const level = item.low_stock_alert ? Number(item.low_stock_level ?? 5) : 5;
  if (q <= level) return { label: "LOW STOCK", tone: "amber" };
  return { label: "IN STOCK", tone: "emerald" };
}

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

export default function ProductionStockIn() {
  const { user } = useAuth();
  const toast = useToast();
  const base = roleBase(user);
  const nav = useMemo(() => productionNav(base), [base]);

  const [items, setItems] = useState([]);
  const [links, setLinks] = useState([]);
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);

  const [sourceId, setSourceId] = useState("");
  const [usedQty, setUsedQty] = useState("");
  const [usage, setUsage] = useState(null);
  const [qty, setQty] = useState({});
  const [touched, setTouched] = useState({});
  const [wasteReason, setWasteReason] = useState("");
  const [search, setSearch] = useState("");
  const [note, setNote] = useState("");
  const [formError, setFormError] = useState(null);
  const [promptOpen, setPromptOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const today = iso(new Date());
  const { range, onRange } = useDateRange({ from: today, to: today });

  const load = useCallback(
    async ({ silent = false } = {}) => {
      if (!silent) setLoading(true);
      try {
        const qs = withRange(range).toString();
        const [itemData, linkData, moveData] = await Promise.all([
          api("/items/"),
          api("/production-links/"),
          api(
            `/stock-movements/?kind=PRODUCED&limit=200${qs ? `&${qs}` : ""}`
          ),
        ]);
        setItems(itemData);
        setLinks(linkData);
        setHistory(
          moveData.filter(
            (m) => m.batch || (m.reason ?? "").startsWith(REASON_PREFIX)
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
    [range, toast]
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

  const source = sourceId ? itemsById[Number(sourceId)] : null;
  const sourceLinks = useMemo(
    () =>
      source
        ? links.filter((l) => l.shelf_item === source.id)
        : [],
    [links, source]
  );

  // Every non-suspended shelf item is a selectable source — picking one
  // with no links shows the setup hint instead of hiding it entirely.
  const shelfSources = useMemo(
    () =>
      items.filter(
        (i) => i.section === "SHELF" && !i.is_suspended
      ),
    [items]
  );

  const pickSource = async (value) => {
    setSourceId(value);
    setUsedQty("");
    setUsage(null);
    setQty({});
    setTouched({});
    setWasteReason("");
    setFormError(null);
    if (!value) return;
    // Suggest "units used" from shelf stock already traded to production
    // but not yet accounted (store requests, earlier unbatched trades).
    // Best-effort — the input stays fully editable either way.
    try {
      const qs = withRange(range).toString();
      const u = await api(
        `/production-usage/?shelf_item=${value}${qs ? `&${qs}` : ""}`
      );
      setUsage(u);
      const sug = Number(u.suggested) || 0;
      if (sug > 0) {
        setUsedQty(String(sug));
        const newLinks = links.filter(
          (l) => l.shelf_item === Number(value)
        );
        setQty(
          Object.fromEntries(
            newLinks.map((l) => [
              l.counter_item,
              String(
                Math.round(sug * Number(l.yield_qty) * 100) / 100
              ),
            ])
          )
        );
      }
    } catch {
      /* suggestion is best-effort */
    }
  };

  // Entering "units used" pre-fills each linked item at yield — rows the
  // user edited by hand are left alone.
  const onUsedChange = (value) => {
    setUsedQty(value);
    const used = Number(value) || 0;
    setQty((prev) => {
      const next = { ...prev };
      for (const l of sourceLinks) {
        if (touched[l.counter_item]) continue;
        next[l.counter_item] = used
          ? String(
              Math.round(used * Number(l.yield_qty) * 100) / 100
            )
          : "";
      }
      return next;
    });
  };

  const setItemQty = (id, value) => {
    setTouched((prev) => ({ ...prev, [id]: true }));
    setQty((prev) => ({ ...prev, [id]: value }));
  };

  const query = search.trim().toUpperCase();
  const matches = (i) =>
    !query ||
    i.name.includes(query) ||
    (i.category?.name ?? "").includes(query);

  // Rows to render: every counter item in general mode, only the shelf
  // item's links in linked mode. `link` is null in general mode.
  const visible = source
    ? sourceLinks
        .map((l) => ({ item: itemsById[l.counter_item], link: l }))
        .filter((r) => r.item && matches(r.item))
    : items
        .filter((i) => i.section === "COUNTER")
        .filter(matches)
        .map((item) => ({ item, link: null }));

  const canStock = (i) => !i.track_serials && !i.is_suspended;

  const lines = visible
    .filter(({ item }) => canStock(item) && Number(qty[item.id]) > 0)
    .map(({ item, link }) => ({
      item,
      qty: Number(qty[item.id]),
      yieldQty: link ? Number(link.yield_qty) : null,
    }));

  const lineQtyTotal = lines.reduce((s, l) => s + l.qty, 0);

  // Utilisation: declared portions converted back to shelf units via each
  // link's yield, compared to the shelf units actually used.
  const used = Number(usedQty) || 0;
  const accounted = lines.reduce(
    (s, l) => s + l.qty / (l.yieldQty || 1),
    0
  );
  const waste = used - accounted;
  const pct = used > 0 ? (accounted / used) * 100 : 0;

  // Shelf units already traded to production but not yet accounted — the
  // covered part of `used` is NOT deducted again; only the overflow is.
  const unaccounted = Number(usage?.suggested ?? 0);
  const deductNow = Math.max(0, used - unaccounted);

  const submit = () => {
    setFormError(null);
    if (source) {
      if (!(used > 0)) {
        setFormError(
          `Enter how many ${source.unit_of_measure} of ${source.name} were used.`
        );
        return;
      }
    } else if (lines.length === 0) {
      setFormError("Enter a quantity for at least one item.");
      return;
    }
    setPromptOpen(true);
  };

  const renderQtyCell = ({ item, link }) => {
    const stockable = canStock(item);
    if (!stockable) {
      return (
        <p className="text-center text-xs text-slate-300 dark:text-slate-600">
          —
        </p>
      );
    }
    return (
      <>
        <input
          type="number"
          min="0"
          step="0.01"
          inputMode="decimal"
          value={qty[item.id] ?? ""}
          onChange={(e) => setItemQty(item.id, e.target.value)}
          placeholder="0"
          aria-label={`Quantity for ${item.name}`}
          className={cellCls}
        />
        {link && Number(qty[item.id]) > 0 && (
          <p className="mt-0.5 text-right text-[10px] tabular-nums text-slate-400">
            uses {fmtNum(Number(qty[item.id]) / Number(link.yield_qty))}{" "}
            {link.shelf_unit}
          </p>
        )}
      </>
    );
  };

  return (
    <DashboardLayout nav={nav} title="Product Stock In">
      <div className="mx-auto max-w-6xl">
        <PageHero
          icon={PackagePlus}
          tone="emerald"
          title="Product Stock In"
          sub="Stock in the portions you have produced — pick a shelf item to account for exactly what it became, or use a general stock-in."
          className="mb-5"
        />

        <div className="grid items-start gap-5 lg:grid-cols-[1fr_20rem] xl:grid-cols-[1fr_22rem]">
          <Card className="overflow-hidden">
            <div className="flex flex-wrap items-center gap-3 border-b border-slate-200/80 px-4 py-3.5 sm:px-5 dark:border-white/5">
              <select
                value={sourceId}
                onChange={(e) => pickSource(e.target.value)}
                className={`${fieldCls} w-auto min-w-56 py-2 uppercase`}
                aria-label="Stock-in source"
              >
                <option value="">GENERAL STOCK-IN (NO SOURCE)</option>
                {shelfSources.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.name} ({i.unit_of_measure})
                  </option>
                ))}
              </select>
              <div className="relative min-w-44 flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value.toUpperCase())}
                  placeholder="SEARCH ITEMS"
                  autoComplete="off"
                  className={`${fieldCls} py-2 pl-9 uppercase`}
                />
              </div>
            </div>

            {source && (
              <div className="border-b border-slate-200/80 bg-amber-50/50 px-4 py-3.5 sm:px-5 dark:border-white/5 dark:bg-amber-500/5">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                  <Boxes className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                  <span className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    Used
                  </span>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    inputMode="decimal"
                    value={usedQty}
                    onChange={(e) => onUsedChange(e.target.value)}
                    placeholder="0"
                    aria-label={`${source.unit_of_measure} of ${source.name} used`}
                    className={`${cellCls} w-28`}
                  />
                  <span className="text-sm font-semibold text-slate-600 dark:text-slate-300">
                    {source.unit_of_measure} of {source.name}
                  </span>
                  <span className="text-xs text-slate-400">
                    {fmtNum(source.stock_qty)} in stock
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setTouched({});
                      onUsedChange(usedQty);
                    }}
                    className="ml-auto text-xs font-semibold text-amber-700 underline-offset-2 hover:underline dark:text-amber-400"
                  >
                    Reset to yield
                  </button>
                </div>
                {unaccounted > 0 && (
                  <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                    {fmtNum(unaccounted)} {source.unit_of_measure} already
                    traded to production
                    {used > 0 &&
                      (deductNow > 0
                        ? ` — ${fmtNum(deductNow)} ${source.unit_of_measure} more will be deducted from shelf`
                        : ` — ${source.unit_of_measure} covered, nothing more deducted`)}
                  </p>
                )}
                {used > 0 && (
                  <div className="mt-2.5">
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200/70 dark:bg-white/10">
                      <div
                        className={`h-full rounded-full transition-all ${
                          waste > 0
                            ? "bg-amber-500"
                            : "bg-emerald-500"
                        }`}
                        style={{ width: `${Math.min(100, pct)}%` }}
                      />
                    </div>
                    <p
                      className={`mt-1.5 text-xs font-medium ${
                        waste > 0
                          ? "text-amber-700 dark:text-amber-400"
                          : "text-emerald-700 dark:text-emerald-400"
                      }`}
                    >
                      {fmtNum(accounted)} of {fmtNum(used)}{" "}
                      {source.unit_of_measure} accounted (
                      {fmtNum(pct)}%)
                      {waste > 0 &&
                        ` — ${fmtNum(waste)} ${source.unit_of_measure} unaccounted`}
                      {waste < 0 &&
                        ` — ${fmtNum(-waste)} ${source.unit_of_measure} over the set yield`}
                    </p>
                  </div>
                )}
              </div>
            )}

            {loading ? (
              <div className="flex justify-center py-16">
                <Spinner />
              </div>
            ) : loadError && items.length === 0 ? (
              <ErrorState message={loadError} onRetry={load} />
            ) : visible.length === 0 ? (
              <p className="px-6 py-16 text-center text-sm text-slate-400">
                {source ? (
                  <>
                    No counter items are linked to {source.name} yet.{" "}
                    <Link
                      to={`${base}/production-management/settings`}
                      className="font-semibold text-emerald-600 underline-offset-2 hover:underline dark:text-emerald-400"
                    >
                      Set them up in Production Settings
                    </Link>
                    .
                  </>
                ) : (
                  "No items found."
                )}
              </p>
            ) : (
              <>
                {/* Mobile: compact list — fits the screen, no sideways scroll */}
                <ul className="divide-y divide-slate-100 sm:hidden dark:divide-white/5">
                  {visible.map(({ item, link }) => {
                    const st = stockStatus(item);
                    return (
                      <li
                        key={item.id}
                        className={`px-4 py-3 ${
                          item.is_suspended ? "opacity-50" : ""
                        }`}
                      >
                        <div className="flex items-center gap-3">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <p className="truncate text-sm font-semibold">
                                {item.name}
                              </p>
                              {item.is_suspended && (
                                <Badge tone="rose">SUSPENDED</Badge>
                              )}
                            </div>
                            <p className="truncate text-xs text-slate-400">
                              {link
                                ? `${fmtNum(link.yield_qty)} ${item.unit_of_measure} per ${link.shelf_unit}`
                                : `${item.category?.name ?? "UNCATEGORIZED"} · ${item.unit_of_measure}`}
                            </p>
                            {!link && (
                              <div className="mt-1 flex items-center gap-1.5">
                                <Badge tone={st.tone}>{st.label}</Badge>
                                <span className="text-[11px] tabular-nums text-slate-400">
                                  {`${fmtNum(item.stock_qty)} in stock`}
                                </span>
                              </div>
                            )}
                          </div>
                          <div className="w-20 shrink-0">
                            {renderQtyCell({ item, link })}
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>

                {/* Tablet / desktop: table */}
                <div className="hidden overflow-x-auto scroll-slim sm:block">
                  <table className="w-full min-w-[30rem] text-left text-sm">
                    <thead>
                      <tr className="border-b border-slate-200/80 bg-slate-50/60 text-xs uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                        <th className="px-5 py-3 font-semibold">Item</th>
                        {!source && (
                          <>
                            <th className="px-3 py-3 text-right font-semibold">
                              In stock
                            </th>
                            <th className="px-3 py-3 text-center font-semibold">
                              Status
                            </th>
                          </>
                        )}
                        <th className="w-28 px-3 py-3 text-right font-semibold">
                          Qty made
                        </th>
                        {!source && <th className="w-12 px-3 py-3" />}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                      {visible.map(({ item, link }) => {
                        const st = stockStatus(item);
                        return (
                          <tr
                            key={item.id}
                            className={`transition-colors hover:bg-slate-50/70 dark:hover:bg-white/[0.03] ${
                              item.is_suspended ? "opacity-50" : ""
                            }`}
                          >
                            <td className="px-5 py-2.5">
                              <div className="flex items-center gap-2">
                                <p className="truncate font-semibold">
                                  {item.name}
                                </p>
                                {item.is_suspended && (
                                  <Badge tone="rose">SUSPENDED</Badge>
                                )}
                              </div>
                              <p className="truncate text-xs text-slate-400">
                                {link
                                  ? `${fmtNum(link.yield_qty)} ${item.unit_of_measure} per ${link.shelf_unit}`
                                  : `${item.category?.name ?? "UNCATEGORIZED"} · ${item.unit_of_measure}`}
                              </p>
                            </td>
                            {!source && (
                              <>
                                <td className="px-3 py-2.5 text-right font-display font-bold tabular-nums">
                                  {fmtNum(item.stock_qty)}
                                </td>
                                <td className="px-3 py-2.5 text-center">
                                  <Badge tone={st.tone}>{st.label}</Badge>
                                </td>
                              </>
                            )}
                            <td className="px-3 py-2.5">
                              {renderQtyCell({ item, link })}
                            </td>
                            {!source && <td className="px-3 py-2.5" />}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </Card>

          <div
            className={`scroll-slim lg:sticky lg:top-24 ${
              detailsOpen
                ? "max-lg:fixed max-lg:inset-x-4 max-lg:bottom-24 max-lg:z-50 max-lg:mx-auto max-lg:max-h-[75dvh] max-lg:max-w-sm max-lg:overflow-y-auto max-lg:rounded-2xl max-lg:shadow-2xl"
                : "max-lg:hidden"
            }`}
          >
            <Card className="border-emerald-200 p-5 dark:border-emerald-500/25">
              <div className="mb-4 flex items-center gap-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-gradient-to-br from-emerald-600 to-teal-600 text-white shadow shadow-emerald-600/25">
                  <PackagePlus className="h-4.5 w-4.5" />
                </span>
                <div>
                  <h3 className="font-display text-sm font-bold">
                    Stock-in details
                  </h3>
                  <p className="text-xs text-slate-400">
                    {source
                      ? `${fmtNum(used)} ${source.unit_of_measure} ${
                          source.name
                        } · ${lines.length} item${
                          lines.length === 1 ? "" : "s"
                        }`
                      : `${lines.length} item${
                          lines.length === 1 ? "" : "s"
                        } · ${fmtNum(lineQtyTotal)} qty`}
                  </p>
                </div>
              </div>

              {lines.length > 0 && (
                <ul className="mb-4 max-h-48 divide-y divide-slate-100 overflow-y-auto scroll-slim rounded-xl border border-slate-200/80 dark:divide-white/5 dark:border-white/10">
                  {lines.map((l) => (
                    <li
                      key={l.item.id}
                      className="flex items-center justify-between gap-2 px-3 py-2"
                    >
                      <p className="min-w-0 truncate text-xs font-semibold text-slate-700 dark:text-slate-200">
                        {l.item.name}
                      </p>
                      <p className="shrink-0 text-[11px] tabular-nums text-slate-400">
                        {fmtNum(l.qty)} {l.item.unit_of_measure}
                      </p>
                    </li>
                  ))}
                </ul>
              )}

              {source && used > 0 && waste > 0 && (
                <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-3 dark:border-amber-500/20 dark:bg-amber-500/10">
                  <p className="flex items-start gap-2 text-xs font-medium text-amber-700 dark:text-amber-400">
                    <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    {fmtNum(waste)} {source.unit_of_measure} of{" "}
                    {source.name} unaccounted — recorded as wastage.
                  </p>
                  <input
                    value={wasteReason}
                    onChange={(e) =>
                      setWasteReason(e.target.value.toUpperCase())
                    }
                    placeholder="WASTAGE REASON — OPTIONAL (E.G. TRIMMING, BONES)"
                    autoComplete="off"
                    className={`${fieldCls} mt-2.5 py-2 text-xs uppercase`}
                  />
                </div>
              )}

              <div className="space-y-1.5">
                <span className="block text-sm font-semibold text-slate-700 dark:text-slate-300">
                  Note
                </span>
                <input
                  value={note}
                  onChange={(e) => setNote(e.target.value.toUpperCase())}
                  placeholder="OPTIONAL — E.G. MORNING BATCH"
                  autoComplete="off"
                  className={`${fieldCls} uppercase`}
                />
              </div>

              {formError && (
                <p className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-600 dark:border-rose-500/20 dark:bg-rose-500/10 dark:text-rose-400">
                  {formError}
                </p>
              )}

              <button
                type="button"
                onClick={submit}
                disabled={loading}
                className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 px-4 py-2.5 text-sm font-semibold text-white shadow-md shadow-emerald-600/30 transition-all hover:from-emerald-500 hover:to-teal-500 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60"
              >
                Stock in
              </button>
            </Card>
          </div>
        </div>

        {detailsOpen && (
          <div
            className="fixed inset-0 z-40 bg-slate-950/40 backdrop-blur-sm lg:hidden"
            onClick={() => setDetailsOpen(false)}
          />
        )}
        <button
          type="button"
          onClick={() => setDetailsOpen((v) => !v)}
          aria-expanded={detailsOpen}
          aria-label={`Stock-in details — ${lines.length} item${lines.length === 1 ? "" : "s"}`}
          className="fixed bottom-5 right-5 z-50 flex h-14 w-14 items-center justify-center rounded-full bg-gradient-to-br from-emerald-600 to-teal-600 text-white shadow-xl shadow-emerald-600/25 transition-transform active:scale-95 lg:hidden"
        >
          {detailsOpen ? (
            <X className="h-6 w-6" />
          ) : (
            <PackagePlus className="h-6 w-6" />
          )}
          {lines.length > 0 && (
            <span className="absolute -right-1 -top-1 flex h-6 min-w-6 items-center justify-center rounded-full bg-rose-600 px-1.5 font-display text-[11px] font-bold leading-none text-white shadow-md">
              {lines.length > 99 ? "99+" : lines.length}
            </span>
          )}
        </button>

        {/* Stock-in history — grouped by production batch */}
        <HistoryCard history={history} onRange={onRange} />
      </div>

      <CodePromptModal
        open={promptOpen}
        title={source ? "Sign production" : "Sign stock in"}
        hint={
          source
            ? `Enter your 6-digit code to use ${fmtNum(used)} ${source.unit_of_measure} of ${source.name} and stock the produced portions.`
            : "Enter your 6-digit code to stock these portions into counter stock."
        }
        endpoint={source ? "/production-runs/" : "/production-stock-in/"}
        submitLabel={source ? "Sign & produce" : "Sign & stock in"}
        extraBody={{
          note,
          lines: source
            ? [
                {
                  shelf_item: source.id,
                  qty: used,
                  deduct: deductNow,
                  produces: lines.map((l) => ({
                    item: l.item.id,
                    qty: l.qty,
                  })),
                  waste_reason: wasteReason,
                },
              ]
            : lines.map((l) => ({ item: l.item.id, qty: l.qty })),
        }}
        onClose={() => setPromptOpen(false)}
        onDone={async () => {
          setPromptOpen(false);
          toast.success(
            source
              ? `Production recorded — ${fmtNum(used)} ${source.unit_of_measure} of ${source.name} into ${lines.length} item${lines.length === 1 ? "" : "s"}.`
              : `Stocked in ${lines.length} item${
                  lines.length === 1 ? "" : "s"
                } (${fmtNum(lineQtyTotal)} total).`
          );
          setQty({});
          setTouched({});
          setUsedQty("");
          setWasteReason("");
          setNote("");
          // This submission consumed the unaccounted trades — shrink the
          // suggestion so a second entry doesn't double-count them.
          setUsage((u) =>
            u
              ? {
                  ...u,
                  suggested: Math.max(
                    0,
                    Number(u.suggested) - (Number(usedQty) - deductNow)
                  ),
                }
              : u
          );
          await load();
          feed?.refresh();
        }}
      />
    </DashboardLayout>
  );
}

function HistoryCard({ history, onRange }) {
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
          <h3 className="font-display font-semibold">Product stock-ins</h3>
          <Badge tone="emerald">{history.length}</Badge>
        </div>
        <DateFilter onChange={onRange} defaultMode="day" />
      </div>

      {history.length === 0 ? (
        <p className="px-6 py-16 text-center text-sm text-slate-400">
          No product stock-ins yet — enter quantities above and stock in.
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
