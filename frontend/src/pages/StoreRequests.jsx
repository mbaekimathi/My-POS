import {
  BadgeCheck,
  Eye,
  PackageCheck,
  PackageSearch,
  XCircle,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import DashboardLayout from "../components/DashboardLayout";
import DateFilter from "../components/DateFilter";
import { useDateRange, withRange } from "../lib/dateRange";
import StockSettingsModal from "../components/StockSettingsModal";
import StoreRequestItemsModal from "../components/StoreRequestItemsModal";
import { Badge, Button, Card, ErrorState, Spinner } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useStoreRequests } from "../context/StoreRequestsContext";
import { useToast } from "../context/ToastContext";
import { api, roleBase } from "../lib/api";
import { LAST_STORE_SECTION_KEY, storeNav } from "../lib/storeNav";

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

const firstErr = (d) => {
  if (!d) return null;
  if (typeof d === "string") return d;
  if (Array.isArray(d)) return firstErr(d[0]);
  if (typeof d === "object") return firstErr(Object.values(d)[0]);
  return String(d);
};

export default function StoreRequests() {
  const { user } = useAuth();
  const toast = useToast();
  const base = roleBase(user);
  const section =
    sessionStorage.getItem(LAST_STORE_SECTION_KEY) ?? "COUNTER";
  const [settingsOpen, setSettingsOpen] = useState(false);
  const nav = useMemo(
    () =>
      storeNav(base, section, {
        open: settingsOpen,
        onOpen: () => setSettingsOpen(true),
      }),
    [base, section, settingsOpen]
  );

  const { range, onRange } = useDateRange();
  const [requests, setRequests] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [busy, setBusy] = useState({});
  const [errors, setErrors] = useState({});
  const [viewing, setViewing] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = withRange(range).toString();
      setRequests(await api(`/store-requests/${qs ? `?${qs}` : ""}`));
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

  // Refetch whenever the pending set changes elsewhere (new request in,
  // or one decided from another screen).
  const ctx = useStoreRequests();
  const ctxKey = (ctx?.pending ?? []).map((r) => r.id).join(",");
  const lastCtxKey = useRef(ctxKey);
  useEffect(() => {
    if (lastCtxKey.current === ctxKey) return;
    lastCtxKey.current = ctxKey;
    load();
  }, [ctxKey, load]);

  const pending = requests.filter((r) => r.status === "PENDING");
  const decided = requests.filter((r) => r.status !== "PENDING");

  const decide = async (r, action) => {
    setBusy((b) => ({ ...b, [r.id]: action }));
    setErrors((e) => ({ ...e, [r.id]: null }));
    try {
      const updated = await api(`/store-requests/${r.id}/${action}/`, {
        method: "POST",
      });
      setRequests((prev) =>
        prev.map((x) => (x.id === updated.id ? updated : x))
      );
      ctx?.refresh();
      toast.success(
        action === "approve"
          ? `${reqNo(r.id)} approved — stock traded out to production.`
          : `${reqNo(r.id)} rejected.`
      );
    } catch (err) {
      setErrors((e) => ({
        ...e,
        [r.id]: firstErr(err.data) ?? err.message,
      }));
    } finally {
      setBusy((b) => ({ ...b, [r.id]: null }));
    }
  };

  const insufficient = (r) =>
    r.lines.filter(
      (l) =>
        l.in_stock != null && Number(l.qty) > Number(l.in_stock)
    );

  return (
    <DashboardLayout nav={nav} title="Store Requests">
      <div className="mx-auto max-w-4xl">
        <div className="mb-6 flex items-start gap-3.5">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-600 to-violet-600 text-white shadow-md shadow-indigo-600/25">
            <PackageCheck className="h-5.5 w-5.5" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="font-display text-xl font-bold sm:text-2xl">
              Store Requests
            </h2>
            <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
              Requests from production — approving trades the items out of the
              store into production.
            </p>
          </div>
          {pending.length > 0 && (
            <Badge tone="amber" className="mt-2">
              {pending.length} pending
            </Badge>
          )}
        </div>

        <DateFilter onChange={onRange} className="mb-6" />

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
        ) : (
          <>
            {pending.length === 0 ? (
              <Card className="flex flex-col items-center gap-2 px-6 py-16 text-center">
                <PackageSearch className="h-10 w-10 text-slate-300 dark:text-slate-600" />
                <p className="text-sm font-medium text-slate-500 dark:text-slate-400">
                  No requests waiting for approval.
                </p>
              </Card>
            ) : (
              <div className="space-y-4">
                {pending.map((r) => {
                  const short = insufficient(r);
                  return (
                    <Card key={r.id} className="overflow-hidden">
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-slate-200/80 px-5 py-3.5 dark:border-white/5">
                        <p className="font-display font-bold">{reqNo(r.id)}</p>
                        <Badge tone="amber">PENDING</Badge>
                        <p className="text-xs text-slate-400">
                          {fmtDT(r.created_at)} · requested by{" "}
                          <span className="font-semibold text-slate-500 dark:text-slate-300">
                            {r.requested_by_name ?? "—"}
                          </span>
                        </p>
                      </div>

                      <ul className="divide-y divide-slate-100 dark:divide-white/5">
                        {r.lines.map((l) => {
                          const over =
                            l.in_stock != null &&
                            Number(l.qty) > Number(l.in_stock);
                          return (
                            <li
                              key={l.id}
                              className="flex items-center gap-4 px-5 py-2.5"
                            >
                              <div className="min-w-0 flex-1">
                                <p className="truncate text-sm font-semibold">
                                  {l.item_name}
                                </p>
                                <p className="text-xs text-slate-400">
                                  {l.section} ·{" "}
                                  {l.in_stock == null
                                    ? "stock not tracked"
                                    : `${fmtNum(l.in_stock)} in stock`}
                                </p>
                              </div>
                              <p
                                className={`font-display text-sm font-bold tabular-nums ${
                                  over
                                    ? "text-rose-500"
                                    : "text-slate-700 dark:text-slate-200"
                                }`}
                              >
                                {fmtNum(l.qty)} {l.unit_of_measure}
                              </p>
                            </li>
                          );
                        })}
                      </ul>

                      {r.notes && (
                        <p className="border-t border-slate-200/80 px-5 py-2.5 text-xs text-slate-500 dark:border-white/5 dark:text-slate-400">
                          Note: {r.notes}
                        </p>
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200/80 bg-slate-50/60 px-5 py-3.5 dark:border-white/5 dark:bg-white/[0.02]">
                        <div className="min-w-0 flex-1">
                          {errors[r.id] ? (
                            <p className="text-xs font-medium text-rose-500">
                              {errors[r.id]}
                            </p>
                          ) : short.length > 0 ? (
                            <p className="text-xs font-medium text-amber-500">
                              Not enough stock for:{" "}
                              {short.map((l) => l.item_name).join(", ")}.
                            </p>
                          ) : (
                            <p className="text-xs text-slate-400">
                              Approving trades the items out of the store for
                              production.
                            </p>
                          )}
                        </div>
                        <div className="flex items-center gap-2">
                          <Button
                            size="sm"
                            variant="secondary"
                            loading={busy[r.id] === "reject"}
                            disabled={!!busy[r.id]}
                            onClick={() => decide(r, "reject")}
                          >
                            <XCircle className="h-4 w-4" />
                            Reject
                          </Button>
                          <Button
                            size="sm"
                            variant="success"
                            loading={busy[r.id] === "approve"}
                            disabled={!!busy[r.id]}
                            onClick={() => decide(r, "approve")}
                          >
                            <BadgeCheck className="h-4 w-4" />
                            Approve
                          </Button>
                        </div>
                      </div>
                    </Card>
                  );
                })}
              </div>
            )}

            {decided.length > 0 && (
              <Card className="mt-6 overflow-hidden">
                <div className="flex items-center justify-between border-b border-slate-200/80 px-5 py-4 dark:border-white/5">
                  <h3 className="font-display font-semibold">
                    Recent decisions
                  </h3>
                  <Badge tone="slate">{decided.length}</Badge>
                </div>
                {/* Mobile: compact list — fits the screen */}
                <ul className="divide-y divide-slate-100 sm:hidden dark:divide-white/5">
                  {decided.map((r) => (
                    <li key={r.id} className="px-4 py-3">
                      <div className="flex items-center gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <p className="font-display text-sm font-bold">
                              {reqNo(r.id)}
                            </p>
                            <Badge tone={STATUS_TONES[r.status] ?? "slate"}>
                              {r.status}
                            </Badge>
                          </div>
                          <p className="mt-0.5 truncate text-xs text-slate-400">
                            {r.lines.length} item
                            {r.lines.length === 1 ? "" : "s"} ·{" "}
                            {fmtNum(
                              r.lines.reduce(
                                (s, l) => s + Number(l.qty),
                                0
                              )
                            )}{" "}
                            qty · {r.requested_by_name ?? "—"}
                          </p>
                          <p className="mt-0.5 truncate text-[11px] text-slate-400">
                            Decided {fmtDT(r.decided_at)}
                            {r.decided_by_name
                              ? ` · ${r.decided_by_name}`
                              : ""}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setViewing(r)}
                          aria-label={`View items in ${reqNo(r.id)}`}
                          title="View requested items"
                          className="shrink-0 rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-indigo-600 dark:hover:bg-white/10 dark:hover:text-indigo-400"
                        >
                          <Eye className="h-4 w-4" />
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>

                {/* Tablet / desktop: table */}
                <div className="hidden overflow-x-auto scroll-slim sm:block">
                  <table className="w-full min-w-[36rem] text-left text-sm">
                    <thead>
                      <tr className="border-b border-slate-200/80 bg-slate-50/60 text-xs uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                        <th className="px-5 py-3.5 font-semibold">Request</th>
                        <th className="px-4 py-3.5 font-semibold">Items</th>
                        <th className="px-4 py-3.5 font-semibold">Status</th>
                        <th className="px-4 py-3.5 font-semibold">
                          Requested by
                        </th>
                        <th className="px-5 py-3.5 font-semibold">Decided</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                      {decided.map((r) => (
                        <tr
                          key={r.id}
                          className="transition-colors hover:bg-slate-50/70 dark:hover:bg-white/[0.03]"
                        >
                          <td className="px-5 py-3.5 font-display font-bold">
                            {reqNo(r.id)}
                          </td>
                          <td className="px-4 py-3.5 text-slate-500 dark:text-slate-400">
                            <span className="flex items-center gap-2">
                              {r.lines.length} item
                              {r.lines.length === 1 ? "" : "s"} ·{" "}
                              {fmtNum(
                                r.lines.reduce(
                                  (s, l) => s + Number(l.qty),
                                  0
                                )
                              )}{" "}
                              qty
                              <button
                                type="button"
                                onClick={() => setViewing(r)}
                                aria-label={`View items in ${reqNo(r.id)}`}
                                title="View requested items"
                                className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-indigo-600 dark:hover:bg-white/10 dark:hover:text-indigo-400"
                              >
                                <Eye className="h-4 w-4" />
                              </button>
                            </span>
                          </td>
                          <td className="px-4 py-3.5">
                            <Badge tone={STATUS_TONES[r.status] ?? "slate"}>
                              {r.status}
                            </Badge>
                          </td>
                          <td className="px-4 py-3.5 text-slate-500 dark:text-slate-400">
                            {r.requested_by_name ?? "—"}
                          </td>
                          <td className="px-5 py-3.5 whitespace-nowrap text-slate-500 tabular-nums dark:text-slate-400">
                            <p>{fmtDT(r.decided_at)}</p>
                            <p className="text-xs text-slate-400">
                              {r.decided_by_name ?? "—"}
                            </p>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>
            )}
          </>
        )}
      </div>
      <StoreRequestItemsModal
        request={viewing}
        onClose={() => setViewing(null)}
      />
      <StockSettingsModal
        section={section === "SHELF" ? "SHELF" : "COUNTER"}
        open={settingsOpen}
        readOnly={!!user?.role?.startsWith("BRANCH_")}
        onClose={() => setSettingsOpen(false)}
      />
    </DashboardLayout>
  );
}
