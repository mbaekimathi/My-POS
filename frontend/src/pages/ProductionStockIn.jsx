import { PackagePlus, Search, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import CodePromptModal from "../components/CodePromptModal";
import DashboardLayout from "../components/DashboardLayout";
import DateFilter from "../components/DateFilter";
import { iso, useDateRange, withRange } from "../lib/dateRange";
import { Badge, Card, ErrorState, Spinner } from "../components/ui";
import { useAuth } from "../context/AuthContext";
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

// Movements made through this page carry this reason prefix (the note is
// appended after it) — the history below filters on it.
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

export default function ProductionStockIn() {
  const { user } = useAuth();
  const toast = useToast();
  const base = roleBase(user);
  const nav = useMemo(() => productionNav(base), [base]);

  const [items, setItems] = useState([]);
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);

  const [search, setSearch] = useState("");
  const [qty, setQty] = useState({});
  const [note, setNote] = useState("");
  const [formError, setFormError] = useState(null);
  const [promptOpen, setPromptOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const today = iso(new Date());
  const { range, onRange } = useDateRange({ from: today, to: today });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = withRange(range).toString();
      const [itemData, moveData] = await Promise.all([
        api("/items/"),
        api(
          `/stock-movements/?kind=PRODUCED&limit=200${qs ? `&${qs}` : ""}`
        ),
      ]);
      setItems(itemData);
      setHistory(
        moveData.filter((m) => (m.reason ?? "").startsWith(REASON_PREFIX))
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

  const query = search.trim().toUpperCase();
  const visible = items
    .filter((i) => i.section === "COUNTER")
    .filter(
      (i) =>
        !query ||
        i.name.includes(query) ||
        (i.category?.name ?? "").includes(query)
    );

  const canStock = (i) => !i.track_serials && !i.is_suspended;

  const lines = items
    .filter((i) => canStock(i) && Number(qty[i.id]) > 0)
    .map((i) => ({ item: i, qty: Number(qty[i.id]) }));

  const lineQtyTotal = lines.reduce((s, l) => s + l.qty, 0);

  const submit = () => {
    setFormError(null);
    if (lines.length === 0) {
      setFormError("Enter a quantity for at least one item.");
      return;
    }
    setPromptOpen(true);
  };

  return (
    <DashboardLayout nav={nav} title="Product Stock In">
      <div className="mx-auto max-w-6xl">
        <div className="mb-5 flex items-start gap-3.5">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-600 to-teal-600 text-white shadow-md shadow-emerald-600/25">
            <PackagePlus className="h-5.5 w-5.5" />
          </span>
          <div>
            <h2 className="font-display text-xl font-bold sm:text-2xl">
              Product Stock In
            </h2>
            <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
              Stock in the portions you have produced — enter quantities, then
              sign with your 6-digit code to add them to counter stock.
            </p>
          </div>
        </div>

        <div className="grid items-start gap-5 lg:grid-cols-[1fr_20rem] xl:grid-cols-[1fr_22rem]">
          <Card className="overflow-hidden">
            <div className="flex flex-wrap items-center gap-3 border-b border-slate-200/80 px-4 py-3.5 sm:px-5 dark:border-white/5">
              <Badge tone="emerald">Counter items</Badge>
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
                    const st = stockStatus(item);
                    const stockable = canStock(item);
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
                              {item.category?.name ?? "UNCATEGORIZED"} ·{" "}
                              {item.unit_of_measure}
                            </p>
                            <div className="mt-1 flex items-center gap-1.5">
                              <Badge tone={st.tone}>{st.label}</Badge>
                              <span className="text-[11px] tabular-nums text-slate-400">
                                {`${fmtNum(item.stock_qty)} in stock`}
                              </span>
                            </div>
                          </div>
                          {stockable ? (
                            <div className="w-20 shrink-0">
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                inputMode="decimal"
                                value={qty[item.id] ?? ""}
                                onChange={(e) =>
                                  setQty((prev) => ({
                                    ...prev,
                                    [item.id]: e.target.value,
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
                        <th className="px-3 py-3 text-right font-semibold">
                          In stock
                        </th>
                        <th className="px-3 py-3 text-center font-semibold">
                          Status
                        </th>
                        <th className="w-28 px-3 py-3 text-right font-semibold">
                          Qty made
                        </th>
                        <th className="w-12 px-3 py-3" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                      {visible.map((item) => {
                        const st = stockStatus(item);
                        const stockable = canStock(item);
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
                                {item.category?.name ?? "UNCATEGORIZED"} ·{" "}
                                {item.unit_of_measure}
                              </p>
                            </td>
                            <td className="px-3 py-2.5 text-right font-display font-bold tabular-nums">
                              {fmtNum(item.stock_qty)}
                            </td>
                            <td className="px-3 py-2.5 text-center">
                              <Badge tone={st.tone}>{st.label}</Badge>
                            </td>
                            <td className="px-3 py-2.5">
                              {stockable ? (
                                <input
                                  type="number"
                                  min="0"
                                  step="0.01"
                                  inputMode="decimal"
                                  value={qty[item.id] ?? ""}
                                  onChange={(e) =>
                                    setQty((prev) => ({
                                      ...prev,
                                      [item.id]: e.target.value,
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

        {/* Stock-in history */}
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
                {history.map((m) => (
                  <li key={m.id} className="px-4 py-3">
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
                    <p className="mt-0.5 truncate text-xs text-slate-400">
                      {fmtDT(m.created_at)} · {m.created_by_name ?? "—"}
                    </p>
                    {m.reason.slice(REASON_PREFIX.length).trim() && (
                      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                        {m.reason.slice(REASON_PREFIX.length).trim()}
                      </p>
                    )}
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
                    <th className="px-4 py-3.5 font-semibold">Note</th>
                    <th className="px-5 py-3.5 font-semibold">Signed by</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                  {history.map((m) => (
                    <tr
                      key={m.id}
                      className="transition-colors hover:bg-slate-50/70 dark:hover:bg-white/[0.03]"
                    >
                      <td className="px-5 py-3.5 whitespace-nowrap text-slate-500 tabular-nums dark:text-slate-400">
                        {fmtDT(m.created_at)}
                      </td>
                      <td className="px-4 py-3.5 font-semibold">
                        {m.item_name}
                      </td>
                      <td className="px-4 py-3.5 text-right font-display font-bold tabular-nums">
                        {fmtNum(m.qty)}{" "}
                        <span className="text-xs font-normal text-slate-400">
                          {m.unit_of_measure}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 text-xs text-slate-500 dark:text-slate-400">
                        {m.reason.slice(REASON_PREFIX.length).trim() || "—"}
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

      <CodePromptModal
        open={promptOpen}
        title="Sign stock in"
        hint="Enter your 6-digit code to stock these portions into counter stock."
        endpoint="/production-stock-in/"
        submitLabel="Sign & stock in"
        extraBody={{
          note,
          lines: lines.map((l) => ({ item: l.item.id, qty: l.qty })),
        }}
        onClose={() => setPromptOpen(false)}
        onDone={async () => {
          setPromptOpen(false);
          toast.success(
            `Stocked in ${lines.length} item${
              lines.length === 1 ? "" : "s"
            } (${fmtNum(lineQtyTotal)} total).`
          );
          setQty({});
          setNote("");
          await load();
        }}
      />
    </DashboardLayout>
  );
}
