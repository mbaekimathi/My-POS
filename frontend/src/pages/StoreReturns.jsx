import {
  BadgeCheck,
  Eye,
  PackageMinus,
  PackageSearch,
  XCircle,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import DashboardLayout from "../components/DashboardLayout";
import DateFilter from "../components/DateFilter";
import { useDateRange, withRange } from "../lib/dateRange";
import PageHero from "../components/PageHero";
import StoreRequestItemsModal from "../components/StoreRequestItemsModal";
import { Badge, Button, Card, ErrorState, Spinner } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useStoreRequests } from "../context/StoreRequestsContext";
import { useToast } from "../context/ToastContext";
import StockBranchPicker from "../components/StockBranchPicker";
import { api, roleBase } from "../lib/api";
import { useStockBranch, withStockBranch } from "../lib/stockBranch";
import {
  preferredStoreSection,
  useFeatureSections,
} from "../lib/sections";
import { LAST_STORE_SECTION_KEY, storeNav } from "../lib/storeNav";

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

const firstErr = (d) => {
  if (!d) return null;
  if (typeof d === "string") return d;
  if (Array.isArray(d)) return firstErr(d[0]);
  if (typeof d === "object") return firstErr(Object.values(d)[0]);
  return String(d);
};

export default function StoreReturns() {
  const { user } = useAuth();
  const toast = useToast();
  const base = roleBase(user);
  const feats = useFeatureSections();
  const section = preferredStoreSection(
    feats,
    sessionStorage.getItem(LAST_STORE_SECTION_KEY)
  );
  const nav = useMemo(
    () => storeNav(base, section, feats),
    [base, section, feats]
  );

  const { range, onRange } = useDateRange();
  const [stockBranch, setStockBranch] = useStockBranch(user);
  const [returns, setReturns] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [busy, setBusy] = useState({});
  const [errors, setErrors] = useState({});
  const [viewing, setViewing] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = withRange(range).toString();
      setReturns(
        await api(
          withStockBranch(
            `/store-returns/${qs ? `?${qs}` : ""}`,
            stockBranch
          )
        )
      );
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

  // Refetch whenever the pending set changes elsewhere (new return in,
  // or one decided from another screen).
  const ctx = useStoreRequests();
  const ctxKey = (ctx?.pendingReturns ?? []).map((r) => r.id).join(",");
  const lastCtxKey = useRef(ctxKey);
  useEffect(() => {
    if (lastCtxKey.current === ctxKey) return;
    lastCtxKey.current = ctxKey;
    load();
  }, [ctxKey, load]);

  const pending = returns.filter((r) => r.status === "PENDING");
  const decided = returns.filter((r) => r.status !== "PENDING");

  const decide = async (r, action) => {
    setBusy((b) => ({ ...b, [r.id]: action }));
    setErrors((e) => ({ ...e, [r.id]: null }));
    try {
      const updated = await api(
        withStockBranch(`/store-returns/${r.id}/${action}/`, stockBranch),
        { method: "POST" }
      );
      setReturns((prev) =>
        prev.map((x) => (x.id === updated.id ? updated : x))
      );
      ctx?.refresh();
      toast.success(
        action === "receive"
          ? `${rtnNo(r.id)} received — items stocked back into the store.`
          : `${rtnNo(r.id)} rejected.`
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

  return (
    <DashboardLayout nav={nav} title="Store Returns">
      <div className="mx-auto max-w-4xl">
        <PageHero
          icon={PackageMinus}
          title="Store Returns"
          sub="Items sent back by production — receiving stocks them back into the store."
          badges={
            pending.length > 0 && (
              <Badge tone="amber">{pending.length} pending</Badge>
            )
          }
        />

        <div className="mb-6 flex flex-wrap items-center gap-3">
          <StockBranchPicker
            branch={stockBranch}
            onChange={setStockBranch}
          />
          <DateFilter onChange={onRange} />
        </div>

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
                  No returns waiting to be received.
                </p>
              </Card>
            ) : (
              <div className="space-y-4">
                {pending.map((r) => (
                  <Card key={r.id} className="overflow-hidden">
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-slate-200/80 px-5 py-3.5 dark:border-white/5">
                      <p className="font-display font-bold">{rtnNo(r.id)}</p>
                      <Badge tone="amber">PENDING</Badge>
                      <p className="text-xs text-slate-400">
                        {fmtDT(r.created_at)} · returned by{" "}
                        <span className="font-semibold text-slate-500 dark:text-slate-300">
                          {r.returned_by_name ?? "—"}
                        </span>
                      </p>
                    </div>

                    <ul className="divide-y divide-slate-100 dark:divide-white/5">
                      {r.lines.map((l) => (
                        <li
                          key={l.id}
                          className="flex items-center gap-4 px-5 py-2.5"
                        >
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-semibold">
                              {l.item_name}
                            </p>
                            <p className="text-xs text-slate-400">
                              {l.section} · {l.unit_of_measure}
                            </p>
                          </div>
                          <p className="font-display text-sm font-bold tabular-nums">
                            {fmtNum(l.qty)}
                          </p>
                        </li>
                      ))}
                    </ul>

                    {r.notes && (
                      <p className="border-t border-slate-200/80 px-5 py-2.5 text-xs text-slate-500 dark:border-white/5 dark:text-slate-400">
                        Note: {r.notes}
                      </p>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200/80 bg-slate-50/60 px-5 py-3 dark:border-white/5 dark:bg-white/[0.02]">
                      <div className="min-w-0 flex-1">
                        {errors[r.id] ? (
                          <p className="text-xs font-medium text-rose-500">
                            {errors[r.id]}
                          </p>
                        ) : (
                          <p className="text-xs text-slate-400">
                            Receiving stocks the items back into the store.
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
                          loading={busy[r.id] === "receive"}
                          disabled={!!busy[r.id]}
                          onClick={() => decide(r, "receive")}
                        >
                          <BadgeCheck className="h-4 w-4" />
                          Receive
                        </Button>
                      </div>
                    </div>
                  </Card>
                ))}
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
                              {rtnNo(r.id)}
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
                            qty · {r.returned_by_name ?? "—"}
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
                          aria-label={`View items in ${rtnNo(r.id)}`}
                          title="View returned items"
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
                        <th className="px-5 py-3.5 font-semibold">Return</th>
                        <th className="px-4 py-3.5 font-semibold">Items</th>
                        <th className="px-4 py-3.5 font-semibold">Status</th>
                        <th className="px-4 py-3.5 font-semibold">
                          Returned by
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
                            {rtnNo(r.id)}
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
                                aria-label={`View items in ${rtnNo(r.id)}`}
                                title="View returned items"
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
                            {r.returned_by_name ?? "—"}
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
        refNo={rtnNo}
        byLabel="returned by"
        byName={viewing?.returned_by_name}
        highlightOver={false}
      />
    </DashboardLayout>
  );
}
