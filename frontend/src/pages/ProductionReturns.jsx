import {
  ChevronDown,
  ChevronUp,
  Loader2,
  PackageMinus,
  Search,
  Send,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import DashboardLayout from "../components/DashboardLayout";
import DateFilter from "../components/DateFilter";
import { iso, useDateRange, withRange } from "../lib/dateRange";
import PageHero from "../components/PageHero";
import { Badge, Card, ErrorState, Spinner } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import StockActionSelect from "../components/StockActionSelect";
import StockBranchPicker from "../components/StockBranchPicker";
import { api, roleBase } from "../lib/api";
import { cleanQty } from "../lib/num";
import { useStockBranch, withStockBranch } from "../lib/stockBranch";
import {
  featureEnabled,
  preferredStoreSection,
  useFeatureSections,
} from "../lib/sections";
import { productionNav, productionStoreActions } from "../lib/storeNav";

const fmtNum = (v) =>
  Number(v).toLocaleString(undefined, { maximumFractionDigits: 6 });

const fmtDT = (v) =>
  new Date(v).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });

const rtnNo = (id) => `RTN-${String(id).padStart(4, "0")}`;

const STATUS_TONES = {
  PENDING: "amber",
  RECEIVED: "emerald",
  REJECTED: "rose",
};

const SECTIONS = [
  { key: "COUNTER", label: "Counter" },
  { key: "SHELF", label: "Shelf" },
];

const fieldCls =
  "w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 shadow-sm transition-all placeholder:text-slate-400 hover:border-slate-300 focus:outline-none focus:ring-4 focus:border-amber-500 focus:ring-amber-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:placeholder:text-slate-500 dark:hover:border-white/20 dark:focus:border-amber-400";

const cellCls =
  "w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-sm text-right tabular-nums text-slate-900 shadow-sm transition-all placeholder:text-slate-300 focus:outline-none focus:ring-2 focus:border-amber-500 focus:ring-amber-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:placeholder:text-slate-600 dark:focus:border-amber-400";

const firstErr = (d) => {
  if (!d) return null;
  if (typeof d === "string") return d;
  if (Array.isArray(d)) return firstErr(d[0]);
  if (typeof d === "object") return firstErr(Object.values(d)[0]);
  return String(d);
};

// Stock status is conveyed by colouring the qty cell — no badge column.
function qtyTone(item) {
  if (!item || !item.track_stock) {
    return "text-slate-400 dark:text-slate-500";
  }
  const q = Number(item.stock_qty ?? 0);
  if (q <= 0) return "text-rose-600 dark:text-rose-400";
  const level = item.low_stock_alert ? Number(item.low_stock_level ?? 5) : 5;
  if (q <= level) return "text-amber-600 dark:text-amber-400";
  return "text-emerald-600 dark:text-emerald-400";
}

export default function ProductionReturns() {
  const { user } = useAuth();
  const [stockBranch, setStockBranch] = useStockBranch(user);
  const toast = useToast();
  const base = roleBase(user);
  const feats = useFeatureSections();
  const nav = useMemo(() => productionNav(base), [base]);

  const [items, setItems] = useState([]);
  const [returns, setReturns] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);

  const [section, setSection] = useState("SHELF");
  // A switched-off store half can't be the target — its tab hides and
  // the pick falls back to the enabled section.
  const effSection = preferredStoreSection(feats, section);
  const [search, setSearch] = useState("");
  const [qty, setQty] = useState({});
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState(null);
  const [expanded, setExpanded] = useState({});
  const today = iso(new Date());
  const { range, onRange } = useDateRange({ from: today, to: today });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = withRange(range).toString();
      const [itemData, returnData] = await Promise.all([
        api(withStockBranch("/items/", stockBranch)),
        api(withStockBranch(`/store-returns/${qs ? `?${qs}` : ""}`, stockBranch)),
      ]);
      setItems(itemData);
      setReturns(returnData);
      setLoadError(null);
    } catch (err) {
      setLoadError(err.message);
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [range, toast, stockBranch]);

  useEffect(() => {
    load();
  }, [load]);

  const query = search.trim().toUpperCase();
  const visible = items
    .filter((i) => i.section === effSection)
    .filter(
      (i) =>
        !query ||
        i.name.includes(query) ||
        (i.category?.name ?? "").includes(query)
    );

  // Serial-tracked items can't go back in bulk — their serials are
  // counted individually. Suspended items CAN be returned.
  const canReturn = (i) => !i.track_serials;

  const lines = items
    .filter((i) => canReturn(i) && Number(qty[i.id]) > 0)
    .map((i) => ({ item: i, qty: Number(qty[i.id]) }));

  const lineQtyTotal = lines.reduce((s, l) => s + l.qty, 0);

  const submit = async () => {
    setFormError(null);
    if (lines.length === 0) {
      setFormError("Enter a quantity for at least one item.");
      return;
    }
    setSubmitting(true);
    try {
      await api(withStockBranch("/store-returns/", stockBranch), {
        method: "POST",
        body: {
          notes,
          lines: lines.map((l) => ({ item: l.item.id, qty: l.qty })),
        },
      });
      toast.success(
        `Return sent to the store — ${lines.length} item${
          lines.length === 1 ? "" : "s"
        } (${fmtNum(lineQtyTotal)} total).`
      );
      setQty({});
      setNotes("");
      await load();
    } catch (err) {
      setFormError(firstErr(err.data) ?? err.message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <DashboardLayout nav={nav} title="Return to Store">
      <div className="mx-auto max-w-6xl">
        <PageHero
          icon={PackageMinus}
          tone="amber"
          title="Return to Store"
          sub="Pick items and quantities to send back — the store is notified and stocks them back in once received."
          className="mb-5"
        />

        <div className="grid items-start gap-5 lg:grid-cols-[1fr_20rem] xl:grid-cols-[1fr_22rem]">
          <Card className="overflow-hidden">
            <div className="flex flex-wrap items-center gap-3 border-b border-slate-200/80 px-4 py-3.5 sm:px-5 dark:border-white/5">
              <StockActionSelect
                value="returns"
                actions={productionStoreActions(base, feats)}
              />
              <div className="flex gap-1 rounded-xl border border-slate-200 p-1 dark:border-white/10">
                {SECTIONS.filter((t) =>
                  featureEnabled(
                    feats,
                    t.key === "SHELF" ? "store_shelf" : "store_counter"
                  )
                ).map((t) => (
                  <button
                    key={t.key}
                    onClick={() => setSection(t.key)}
                    className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                      effSection === t.key
                        ? "bg-gradient-to-r from-amber-500 to-orange-600 text-white shadow-md shadow-amber-600/30"
                        : "text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-white/10"
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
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

            {loading ? (
              <div className="flex justify-center py-16">
                <Spinner />
              </div>
            ) : loadError && items.length === 0 ? (
              <ErrorState message={loadError} onRetry={load} />
            ) : visible.length === 0 ? (
              <p className="px-6 py-16 text-center text-sm text-slate-400">
                No items found.
              </p>
            ) : (
              <>
              {/* Mobile: compact list — fits the screen, no sideways scroll */}
              <ul className="divide-y divide-slate-100 sm:hidden dark:divide-white/5">
                {visible.map((item) => {
                  const returnable = canReturn(item);
                  return (
                    <li
                      key={item.id}
                      className={`px-4 py-3 ${
                        item.is_suspended ? "opacity-50" : ""
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-semibold">
                            {item.name}
                          </p>
                          <p className="truncate text-xs text-slate-400">
                            {item.unit_of_measure}
                          </p>
                          <p
                            className={`mt-1 text-[11px] font-semibold tabular-nums ${qtyTone(item)}`}
                          >
                            {`${fmtNum(item.stock_qty)} in stock`}
                          </p>
                        </div>
                        {returnable ? (
                          <div className="w-20 shrink-0">
                            <input
                              type="text"
                              inputMode="decimal"
                              value={qty[item.id] ?? ""}
                              onChange={(e) =>
                                setQty((prev) => ({
                                  ...prev,
                                  [item.id]: cleanQty(e.target.value),
                                }))
                              }
                              placeholder="0"
                              aria-label={`Quantity for ${item.name}`}
                              className={cellCls}
                            />
                          </div>
                        ) : (
                          <span className="w-20 shrink-0 text-center text-xs text-slate-300 dark:text-slate-600">
                            —
                          </span>
                        )}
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
                      <th className="px-3 py-3 font-semibold">Unit</th>
                      <th className="px-3 py-3 text-right font-semibold">
                        In stock
                      </th>
                      <th className="w-28 px-3 py-3 text-right font-semibold">
                        Qty
                      </th>
                      <th className="w-12 px-3 py-3" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                    {visible.map((item) => {
                      const returnable = canReturn(item);
                      return (
                        <tr
                          key={item.id}
                          className={`transition-colors hover:bg-slate-50/70 dark:hover:bg-white/[0.03] ${
                            item.is_suspended ? "opacity-50" : ""
                          }`}
                        >
                          <td className="px-5 py-2.5">
                            <p className="truncate font-semibold">
                              {item.name}
                            </p>
                          </td>
                          <td className="px-3 py-2.5 text-xs text-slate-500 dark:text-slate-400">
                            {item.unit_of_measure}
                          </td>
                          <td
                            className={`px-3 py-2.5 text-right font-display font-bold tabular-nums ${qtyTone(item)}`}
                          >
                            {fmtNum(item.stock_qty)}
                          </td>
                          <td className="px-3 py-2.5">
                            {returnable ? (
                              <input
                                type="text"
                                inputMode="decimal"
                                value={qty[item.id] ?? ""}
                                onChange={(e) =>
                                  setQty((prev) => ({
                                    ...prev,
                                    [item.id]: cleanQty(e.target.value),
                                  }))
                                }
                                placeholder="0"
                                aria-label={`Quantity for ${item.name}`}
                                className={cellCls}
                              />
                            ) : (
                              <p className="text-center text-xs text-slate-300 dark:text-slate-600">
                                —
                              </p>
                            )}
                          </td>
                          <td className="px-3 py-2.5" />
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              </>
            )}
          </Card>

          <div className="space-y-4 lg:sticky lg:top-24">
            <Card className="border-amber-200 p-5 dark:border-amber-500/25">
              <div className="mb-4 flex items-center gap-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-gradient-to-br from-amber-500 to-orange-600 text-white shadow shadow-amber-600/25">
                  <Send className="h-4.5 w-4.5" />
                </span>
                <div>
                  <h3 className="font-display text-sm font-bold">
                    Return details
                  </h3>
                  <p className="text-xs text-slate-400">
                    {lines.length} item{lines.length === 1 ? "" : "s"} ·{" "}
                    {fmtNum(lineQtyTotal)} qty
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

              <div className="space-y-1.5">
                <span className="block text-sm font-semibold text-slate-700 dark:text-slate-300">
                  Note to the store
                </span>
                <input
                  value={notes}
                  onChange={(e) => setNotes(e.target.value.toUpperCase())}
                  placeholder="OPTIONAL — E.G. LEFTOVER FROM MORNING RUN"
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
                disabled={submitting || loading}
                className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-amber-500 to-orange-600 px-4 py-2.5 text-sm font-semibold text-white shadow-md shadow-amber-600/30 transition-all hover:from-amber-400 hover:to-orange-500 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                Send return
              </button>
            </Card>
          </div>
        </div>

        {/* Return history */}
        <Card className="mt-6 overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 px-5 py-4 dark:border-white/5">
            <div className="flex items-center gap-2">
              <h3 className="font-display font-semibold">Store returns</h3>
              <Badge tone="amber">{returns.length}</Badge>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <StockBranchPicker
                branch={stockBranch}
                onChange={setStockBranch}
              />
              <DateFilter onChange={onRange} defaultMode="day" />
            </div>
          </div>

          {returns.length === 0 ? (
            <p className="px-6 py-16 text-center text-sm text-slate-400">
              No store returns yet — enter quantities above and send one.
            </p>
          ) : (
            <>
            {/* Mobile: compact expandable list */}
            <ul className="divide-y divide-slate-100 sm:hidden dark:divide-white/5">
              {returns.map((r) => {
                const open = !!expanded[r.id];
                return (
                  <ReturnListItem
                    key={r.id}
                    r={r}
                    open={open}
                    onToggle={() =>
                      setExpanded((prev) => ({
                        ...prev,
                        [r.id]: !prev[r.id],
                      }))
                    }
                  />
                );
              })}
            </ul>

            {/* Tablet / desktop: table */}
            <div className="hidden overflow-x-auto scroll-slim sm:block">
              <table className="w-full min-w-[40rem] text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200/80 bg-slate-50/60 text-xs uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                    <th className="px-5 py-3.5 font-semibold">Return</th>
                    <th className="px-4 py-3.5 font-semibold">Items</th>
                    <th className="px-4 py-3.5 font-semibold">Status</th>
                    <th className="px-4 py-3.5 font-semibold">Returned</th>
                    <th className="px-5 py-3.5 font-semibold">Decided</th>
                    <th className="w-10 px-3 py-3.5" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                  {returns.map((r) => {
                    const open = !!expanded[r.id];
                    return (
                      <ReturnRows
                        key={r.id}
                        r={r}
                        open={open}
                        onToggle={() =>
                          setExpanded((prev) => ({
                            ...prev,
                            [r.id]: !prev[r.id],
                          }))
                        }
                      />
                    );
                  })}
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

function ReturnRows({ r, open, onToggle }) {
  const totalQty = r.lines.reduce((s, l) => s + Number(l.qty), 0);
  return (
    <>
      <tr
        onClick={onToggle}
        className="cursor-pointer transition-colors hover:bg-slate-50/70 dark:hover:bg-white/[0.03]"
      >
        <td className="px-5 py-3.5 font-display font-bold">{rtnNo(r.id)}</td>
        <td className="px-4 py-3.5 text-slate-500 dark:text-slate-400">
          {r.lines.length} item{r.lines.length === 1 ? "" : "s"} ·{" "}
          {fmtNum(totalQty)} qty
        </td>
        <td className="px-4 py-3.5">
          <Badge tone={STATUS_TONES[r.status] ?? "slate"}>{r.status}</Badge>
        </td>
        <td className="px-4 py-3.5 whitespace-nowrap text-slate-500 tabular-nums dark:text-slate-400">
          <p>{fmtDT(r.created_at)}</p>
          <p className="text-xs text-slate-400">
            {r.returned_by_name ?? "—"}
          </p>
        </td>
        <td className="px-5 py-3.5 whitespace-nowrap text-slate-500 tabular-nums dark:text-slate-400">
          {r.decided_at ? (
            <>
              <p>{fmtDT(r.decided_at)}</p>
              <p className="text-xs text-slate-400">
                {r.decided_by_name ?? "—"}
              </p>
            </>
          ) : (
            "—"
          )}
        </td>
        <td className="px-3 py-3.5 text-slate-300 dark:text-slate-600">
          {open ? (
            <ChevronUp className="h-4 w-4" />
          ) : (
            <ChevronDown className="h-4 w-4" />
          )}
        </td>
      </tr>
      {open && (
        <tr className="bg-slate-50/60 dark:bg-white/[0.02]">
          <td colSpan={6} className="px-5 py-3">
            <ul className="space-y-1">
              {r.lines.map((l) => (
                <li
                  key={l.id}
                  className="flex items-center justify-between gap-3 text-xs"
                >
                  <span className="min-w-0 truncate font-semibold text-slate-600 dark:text-slate-300">
                    {l.item_name}
                    <span className="ml-1.5 font-normal text-slate-400">
                      {l.section}
                    </span>
                  </span>
                  <span className="shrink-0 tabular-nums text-slate-500 dark:text-slate-400">
                    {fmtNum(l.qty)} {l.unit_of_measure}
                  </span>
                </li>
              ))}
              {r.notes && (
                <li className="pt-1 text-xs text-slate-400">
                  Note: {r.notes}
                </li>
              )}
            </ul>
          </td>
        </tr>
      )}
    </>
  );
}

function ReturnListItem({ r, open, onToggle }) {
  const totalQty = r.lines.reduce((s, l) => s + Number(l.qty), 0);
  return (
    <li>
      <button
        type="button"
        onClick={onToggle}
        className="w-full px-4 py-3 text-left"
      >
        <div className="flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <p className="font-display text-sm font-bold">{rtnNo(r.id)}</p>
              <Badge tone={STATUS_TONES[r.status] ?? "slate"}>{r.status}</Badge>
            </div>
            <p className="mt-0.5 truncate text-xs text-slate-400">
              {r.lines.length} item{r.lines.length === 1 ? "" : "s"} ·{" "}
              {fmtNum(totalQty)} qty · {fmtDT(r.created_at)}
              {r.returned_by_name ? ` · ${r.returned_by_name}` : ""}
            </p>
          </div>
          {open ? (
            <ChevronUp className="h-4 w-4 shrink-0 text-slate-300 dark:text-slate-600" />
          ) : (
            <ChevronDown className="h-4 w-4 shrink-0 text-slate-300 dark:text-slate-600" />
          )}
        </div>
      </button>
      {open && (
        <div className="border-t border-slate-100 bg-slate-50/60 px-4 py-3 dark:border-white/5 dark:bg-white/[0.02]">
          <ul className="space-y-1">
            {r.lines.map((l) => (
              <li
                key={l.id}
                className="flex items-center justify-between gap-3 text-xs"
              >
                <span className="min-w-0 truncate font-semibold text-slate-600 dark:text-slate-300">
                  {l.item_name}
                  <span className="ml-1.5 font-normal text-slate-400">
                    {l.section}
                  </span>
                </span>
                <span className="shrink-0 tabular-nums text-slate-500 dark:text-slate-400">
                  {fmtNum(l.qty)} {l.unit_of_measure}
                </span>
              </li>
            ))}
            {r.decided_at && (
              <li className="pt-1 text-xs text-slate-400">
                Decided {fmtDT(r.decided_at)}
                {r.decided_by_name ? ` by ${r.decided_by_name}` : ""}
              </li>
            )}
            {r.notes && (
              <li className="pt-1 text-xs text-slate-400">Note: {r.notes}</li>
            )}
          </ul>
        </div>
      )}
    </li>
  );
}
