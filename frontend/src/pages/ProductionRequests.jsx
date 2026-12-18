import {
  ChevronDown,
  ChevronUp,
  Loader2,
  PackageSearch,
  Search,
  Send,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import DashboardLayout from "../components/DashboardLayout";
import DateFilter from "../components/DateFilter";
import { iso, useDateRange, withRange } from "../lib/dateRange";
import PageHero from "../components/PageHero";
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

const reqNo = (id) => `STR-${String(id).padStart(4, "0")}`;

const STATUS_TONES = {
  PENDING: "amber",
  APPROVED: "emerald",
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

function stockStatus(item) {
  if (!item.track_stock) return { label: "NOT TRACKED", tone: "slate" };
  const q = Number(item.stock_qty ?? 0);
  if (q <= 0) return { label: "OUT OF STOCK", tone: "rose" };
  const level = item.low_stock_alert ? Number(item.low_stock_level ?? 5) : 5;
  if (q <= level) return { label: "LOW STOCK", tone: "amber" };
  return { label: "IN STOCK", tone: "emerald" };
}

export default function ProductionRequests() {
  const { user } = useAuth();
  const toast = useToast();
  const base = roleBase(user);
  const nav = useMemo(() => productionNav(base), [base]);

  const [items, setItems] = useState([]);
  const [requests, setRequests] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);

  const [section, setSection] = useState("SHELF");
  const [search, setSearch] = useState("");
  const [qty, setQty] = useState({});
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState(null);
  const [expanded, setExpanded] = useState({});
  const [detailsOpen, setDetailsOpen] = useState(false);
  const today = iso(new Date());
  const { range, onRange } = useDateRange({ from: today, to: today });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = withRange(range).toString();
      const [itemData, requestData] = await Promise.all([
        api("/items/"),
        api(`/store-requests/${qs ? `?${qs}` : ""}`),
      ]);
      setItems(itemData);
      setRequests(requestData);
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
    .filter((i) => i.section === section)
    .filter(
      (i) =>
        !query ||
        i.name.includes(query) ||
        (i.category?.name ?? "").includes(query)
    );

  const canRequest = (i) =>
    !i.track_serials &&
    !i.is_suspended &&
    !(i.track_stock && Number(i.stock_qty ?? 0) <= 0);

  const lines = items
    .filter((i) => canRequest(i) && Number(qty[i.id]) > 0)
    .map((i) => ({ item: i, qty: Number(qty[i.id]) }));

  const lineQtyTotal = lines.reduce((s, l) => s + l.qty, 0);

  const overStock = (i) =>
    i.track_stock && Number(qty[i.id]) > Number(i.stock_qty ?? 0);
  const overLines = lines.filter(
    (l) => l.item.track_stock && l.qty > Number(l.item.stock_qty ?? 0)
  );

  const submit = async () => {
    setFormError(null);
    if (lines.length === 0) {
      setFormError("Enter a quantity for at least one item.");
      return;
    }
    if (overLines.length > 0) {
      setFormError(
        `Not enough stock — ${overLines
          .map(
            (l) =>
              `"${l.item.name}" (available ${fmtNum(l.item.stock_qty ?? 0)})`
          )
          .join(", ")}.`
      );
      return;
    }
    setSubmitting(true);
    try {
      await api("/store-requests/", {
        method: "POST",
        body: {
          notes,
          lines: lines.map((l) => ({ item: l.item.id, qty: l.qty })),
        },
      });
      toast.success(
        `Request sent to the store — ${lines.length} item${
          lines.length === 1 ? "" : "s"
        } (${fmtNum(lineQtyTotal)} total).`
      );
      setQty({});
      setNotes("");
      setDetailsOpen(false);
      await load();
    } catch (err) {
      setFormError(firstErr(err.data) ?? err.message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <DashboardLayout nav={nav} title="Request from Store">
      <div className="mx-auto max-w-6xl">
        <PageHero
          icon={PackageSearch}
          tone="amber"
          title="Request from Store"
          sub="Pick items and quantities — the store is notified and trades the stock out to production once approved."
          className="mb-5"
        />

        <div className="grid items-start gap-5 lg:grid-cols-[1fr_20rem] xl:grid-cols-[1fr_22rem]">
          <Card className="overflow-hidden">
            <div className="flex flex-wrap items-center gap-3 border-b border-slate-200/80 px-4 py-3.5 sm:px-5 dark:border-white/5">
              <div className="flex gap-1 rounded-xl border border-slate-200 p-1 dark:border-white/10">
                {SECTIONS.map((t) => (
                  <button
                    key={t.key}
                    onClick={() => setSection(t.key)}
                    className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                      section === t.key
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
                  const st = stockStatus(item);
                  const requestable = canRequest(item);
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
                        {requestable ? (
                          <div className="w-20 shrink-0">
                            <input
                              type="number"
                              min="0"
                              max={
                                item.track_stock
                                  ? Number(item.stock_qty ?? 0)
                                  : undefined
                              }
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
                              className={`${cellCls}${
                                overStock(item)
                                  ? " border-rose-400 focus:border-rose-500 focus:ring-rose-500/15 dark:border-rose-500/60"
                                  : ""
                              }`}
                            />
                            {overStock(item) && (
                              <p className="mt-0.5 text-right text-[10px] font-semibold text-rose-500">
                                max {fmtNum(item.stock_qty ?? 0)}
                              </p>
                            )}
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
                        Qty
                      </th>
                      <th className="w-12 px-3 py-3" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                    {visible.map((item) => {
                      const st = stockStatus(item);
                      const requestable = canRequest(item);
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
                            {requestable ? (
                              <>
                                <input
                                  type="number"
                                  min="0"
                                  max={
                                    item.track_stock
                                      ? Number(item.stock_qty ?? 0)
                                      : undefined
                                  }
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
                                  className={`${cellCls}${
                                    overStock(item)
                                      ? " border-rose-400 focus:border-rose-500 focus:ring-rose-500/15 dark:border-rose-500/60"
                                      : ""
                                  }`}
                                />
                                {overStock(item) && (
                                  <p className="mt-0.5 text-right text-[10px] font-semibold text-rose-500">
                                    max {fmtNum(item.stock_qty ?? 0)}
                                  </p>
                                )}
                              </>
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
            <Card className="border-amber-200 p-5 dark:border-amber-500/25">
              <div className="mb-4 flex items-center gap-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-gradient-to-br from-amber-500 to-orange-600 text-white shadow shadow-amber-600/25">
                  <Send className="h-4.5 w-4.5" />
                </span>
                <div>
                  <h3 className="font-display text-sm font-bold">
                    Request details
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
                  placeholder="OPTIONAL — E.G. FOR MORNING PRODUCTION"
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
                Send request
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
          aria-label={`Request details — ${lines.length} item${lines.length === 1 ? "" : "s"}`}
          className="fixed bottom-5 right-5 z-50 flex h-14 w-14 items-center justify-center rounded-full bg-gradient-to-br from-amber-500 to-orange-600 text-white shadow-xl shadow-amber-600/25 transition-transform active:scale-95 lg:hidden"
        >
          {detailsOpen ? (
            <X className="h-6 w-6" />
          ) : (
            <Send className="h-6 w-6" />
          )}
          {lines.length > 0 && (
            <span className="absolute -right-1 -top-1 flex h-6 min-w-6 items-center justify-center rounded-full bg-rose-600 px-1.5 font-display text-[11px] font-bold leading-none text-white shadow-md">
              {lines.length > 99 ? "99+" : lines.length}
            </span>
          )}
        </button>

        {/* Request history */}
        <Card className="mt-6 overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 px-5 py-4 dark:border-white/5">
            <div className="flex items-center gap-2">
              <h3 className="font-display font-semibold">Store requests</h3>
              <Badge tone="amber">{requests.length}</Badge>
            </div>
            <DateFilter onChange={onRange} defaultMode="day" />
          </div>

          {requests.length === 0 ? (
            <p className="px-6 py-16 text-center text-sm text-slate-400">
              No store requests yet — enter quantities above and send one.
            </p>
          ) : (
            <>
            {/* Mobile: compact expandable list */}
            <ul className="divide-y divide-slate-100 sm:hidden dark:divide-white/5">
              {requests.map((r) => {
                const open = !!expanded[r.id];
                return (
                  <RequestListItem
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
                    <th className="px-5 py-3.5 font-semibold">Request</th>
                    <th className="px-4 py-3.5 font-semibold">Items</th>
                    <th className="px-4 py-3.5 font-semibold">Status</th>
                    <th className="px-4 py-3.5 font-semibold">Requested</th>
                    <th className="px-5 py-3.5 font-semibold">Decided</th>
                    <th className="w-10 px-3 py-3.5" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                  {requests.map((r) => {
                    const open = !!expanded[r.id];
                    return (
                      <RequestRows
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

function RequestRows({ r, open, onToggle }) {
  const totalQty = r.lines.reduce((s, l) => s + Number(l.qty), 0);
  return (
    <>
      <tr
        onClick={onToggle}
        className="cursor-pointer transition-colors hover:bg-slate-50/70 dark:hover:bg-white/[0.03]"
      >
        <td className="px-5 py-3.5 font-display font-bold">{reqNo(r.id)}</td>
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
            {r.requested_by_name ?? "—"}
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

function RequestListItem({ r, open, onToggle }) {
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
              <p className="font-display text-sm font-bold">{reqNo(r.id)}</p>
              <Badge tone={STATUS_TONES[r.status] ?? "slate"}>{r.status}</Badge>
            </div>
            <p className="mt-0.5 truncate text-xs text-slate-400">
              {r.lines.length} item{r.lines.length === 1 ? "" : "s"} ·{" "}
              {fmtNum(totalQty)} qty · {fmtDT(r.created_at)}
              {r.requested_by_name ? ` · ${r.requested_by_name}` : ""}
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
