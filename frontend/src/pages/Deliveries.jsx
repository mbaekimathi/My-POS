import {
  BadgeCheck,
  Bike,
  CheckCircle2,
  ChevronDown,
  Clock,
  KeyRound,
  MapPin,
  Navigation,
  PackageCheck,
  ShieldCheck,
  Timer,
  X,
  XCircle,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { Empty, Panel } from "../components/analytics";
import DashboardLayout from "../components/DashboardLayout";
import DateFilter from "../components/DateFilter";
import PageHero from "../components/PageHero";
import {
  Badge,
  Button,
  Card,
  ErrorState,
  Spinner,
  StatCard,
} from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { api, roleBase } from "../lib/api";
import { useBranchPick } from "../lib/branchPick";
import { useDateRange, withRange } from "../lib/dateRange";
import { fmtDuration } from "../lib/gmaps";
import { mainNav } from "../lib/mainNav";
import { useFeatureSections } from "../lib/sections";

const fmtMoney = (v) =>
  Number(v).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const fmtTime = (iso) =>
  iso
    ? new Date(iso).toLocaleString("en-GB", {
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "—";

const STATUS = {
  OPEN: { label: "Open ticket", tone: "amber" },
  ASSIGNED: { label: "Assigned", tone: "indigo" },
  EN_ROUTE: { label: "En route", tone: "sky" },
  PENDING: { label: "Pending confirmation", tone: "violet" },
  DELIVERED: { label: "Delivered", tone: "emerald" },
  CANCELLED: { label: "Cancelled", tone: "rose" },
};

const FILTERS = [
  ["", "All"],
  ["OPEN", "Open"],
  ["ASSIGNED", "Assigned"],
  ["EN_ROUTE", "En route"],
  ["PENDING", "To confirm"],
  ["DELIVERED", "Delivered"],
  ["CANCELLED", "Cancelled"],
];

const PAY_TONES = { CONFIRMED: "emerald", PARTIAL: "amber", PENDING: "rose" };

const inputCls =
  "rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-4 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-200";

function ConfirmModal({ delivery, onClose, onDone }) {
  const toast = useToast();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await api(`/deliveries/${delivery.id}/confirm/`, {
        method: "POST",
        body: { code: code.trim() },
      });
      toast.success(
        `${res.receipt_no} confirmed by ${res.confirmed_by_name ?? "staff"}.`
      );
      onDone();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4">
      <div
        className="absolute inset-0 bg-slate-950/60 backdrop-blur-sm"
        onClick={onClose}
      />
      <Card className="relative flex max-h-[92dvh] w-full animate-menu-pop flex-col overflow-hidden rounded-b-none sm:max-w-md sm:rounded-b-2xl">
        <div className="flex items-center justify-between gap-3 border-b border-slate-200/80 px-5 py-4 dark:border-white/5">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-violet-600 to-purple-600 text-white shadow-md shadow-violet-600/25">
              <ShieldCheck className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <h3 className="font-display font-bold">
                Confirm rider payment
              </h3>
              <p className="truncate text-xs text-slate-400">
                {delivery.receipt_no} · {delivery.rider_name ?? "Rider"}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-white/10"
            aria-label="Close"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        <div className="space-y-5 overflow-y-auto scroll-slim p-5">
          <div className="rounded-2xl bg-slate-50 px-4 py-1.5 dark:bg-white/[0.03]">
            <div className="flex items-baseline justify-between py-2 text-sm">
              <span className="text-slate-500 dark:text-slate-400">
                Receipt total
              </span>
              <span className="font-semibold tabular-nums">
                {fmtMoney(delivery.total)}
              </span>
            </div>
            <div className="flex items-baseline justify-between border-t border-slate-200/60 py-2.5 dark:border-white/5">
              <span className="text-sm font-semibold">
                Collected by rider
              </span>
              <span className="font-display text-xl font-bold tabular-nums text-violet-600 dark:text-violet-400">
                {fmtMoney(delivery.amount_paid)}
              </span>
            </div>
          </div>

          <p className="text-xs text-slate-500 dark:text-slate-400">
            Enter the 6-digit code of the employee who received the money
            to mark this delivery confirmed.
          </p>

          <div className="relative">
            <KeyRound className="pointer-events-none absolute left-3.5 top-1/2 h-4.5 w-4.5 -translate-y-1/2 text-slate-400" />
            <input
              value={code}
              onChange={(e) =>
                setCode(e.target.value.replace(/\D/g, "").slice(0, 6))
              }
              placeholder="6-DIGIT CODE"
              inputMode="numeric"
              autoComplete="off"
              autoFocus
              className={`${inputCls} w-full py-3 pl-10 text-lg font-bold tracking-[0.3em]`}
            />
          </div>

          {error && (
            <p className="rounded-xl bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-600 dark:bg-rose-500/10 dark:text-rose-400">
              {error}
            </p>
          )}
        </div>

        <div className="border-t border-slate-200/80 p-4 dark:border-white/5">
          <Button
            variant="primary"
            size="lg"
            className="w-full"
            loading={busy}
            disabled={busy || code.trim().length !== 6}
            onClick={submit}
          >
            <ShieldCheck className="h-4.5 w-4.5" />
            Confirm payment
          </Button>
        </div>
      </Card>
    </div>,
    document.body
  );
}

function Journey({ d }) {
  const delta = d.eta_delta_seconds;
  return (
    <div className="space-y-0.5 text-xs">
      <p className="text-slate-400">
        {fmtTime(d.started_at)} → {fmtTime(d.delivered_at)}
      </p>
      {d.actual_seconds != null && (
        <p className="font-semibold tabular-nums">
          {fmtDuration(d.actual_seconds)}
          {d.eta_seconds != null && (
            <span className="text-slate-400"> / est {fmtDuration(d.eta_seconds)}</span>
          )}
          {delta != null && (
            <span
              className={`ml-1 font-bold ${
                delta <= 0
                  ? "text-emerald-600 dark:text-emerald-400"
                  : "text-rose-500"
              }`}
            >
              {delta <= 0 ? "" : "+"}
              {fmtDuration(Math.abs(delta))}
            </span>
          )}
        </p>
      )}
    </div>
  );
}

export default function Deliveries() {
  const { user } = useAuth();
  const feats = useFeatureSections();
  const toast = useToast();
  const base = roleBase(user);
  const [branch, setBranch] = useBranchPick(user);
  const { range, onRange } = useDateRange();
  const [status, setStatus] = useState("");
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(null);
  const [confirming, setConfirming] = useState(null);
  const [ridersByBranch, setRidersByBranch] = useState({});
  const branches = user?.branches ?? [];

  const load = useCallback(
    async ({ silent = false } = {}) => {
      try {
        const params = withRange(range);
        if (status) params.set("status", status);
        if (branch) params.set("branch", branch);
        const res = await api(`/deliveries/?${params}`);
        setData(res);
        setError(null);
      } catch (err) {
        if (!silent) setError(err.message);
      }
    },
    [range, status, branch]
  );

  useEffect(() => {
    load();
  }, [load]);

  // The board refreshes itself — new tickets and rider progress show up
  // without a reload (skipped while the tab is hidden).
  useEffect(() => {
    const tick = () => {
      if (!document.hidden) load({ silent: true });
    };
    const id = setInterval(tick, 15000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [load]);

  const deliveries = data?.deliveries ?? [];
  const open = deliveries.filter((d) => d.status === "OPEN").length;
  const enRoute = deliveries.filter((d) => d.status === "EN_ROUTE").length;
  const pending = deliveries.filter(
    (d) => d.status === "PENDING"
  ).length;
  const delivered = deliveries.filter(
    (d) => d.status === "DELIVERED"
  ).length;

  const ridersFor = (branchId) =>
    ridersByBranch[branchId] ?? { loading: true, list: [] };

  const loadRiders = async (branchId) => {
    if (ridersByBranch[branchId]) return;
    try {
      const list = await api(`/deliveries/riders/?branch=${branchId}`);
      setRidersByBranch((m) => ({
        ...m,
        [branchId]: { loading: false, list },
      }));
    } catch (err) {
      setRidersByBranch((m) => ({
        ...m,
        [branchId]: { loading: false, list: [] },
      }));
      toast.error(err.message);
    }
  };

  const assign = async (d, rider) => {
    setBusy(d.id);
    try {
      await api(`/deliveries/${d.id}/assign/`, {
        method: "POST",
        body: { rider: rider ? Number(rider) : null },
      });
      toast.success(
        rider ? "Rider assigned." : "Delivery returned to open tickets."
      );
      load({ silent: true });
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };

  const cancel = async (d) => {
    if (!window.confirm(`Cancel the delivery for ${d.receipt_no}?`)) return;
    setBusy(d.id);
    try {
      await api(`/deliveries/${d.id}/cancel/`, { method: "POST" });
      toast.success("Delivery cancelled.");
      load({ silent: true });
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <DashboardLayout nav={mainNav(user, feats)} title="Deliveries">
      <PageHero
        icon={Bike}
        tone="from-sky-500 to-indigo-600 shadow-sky-600/25"
        title="Deliveries"
        sub="Dispatched orders, riders and journey times."
      >
        {branches.length > 0 && (
          <select
            value={branch}
            onChange={(e) => setBranch(e.target.value)}
            className={inputCls}
          >
            <option value="">All branches</option>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        )}
        <DateFilter onChange={onRange} />
      </PageHero>

      <div className="mb-5 flex flex-wrap gap-1.5">
        {FILTERS.map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setStatus(id)}
            className={`rounded-xl px-3.5 py-1.5 text-xs font-bold transition-all ${
              status === id
                ? "bg-gradient-to-r from-indigo-600 to-violet-600 text-white shadow-md shadow-indigo-600/25"
                : "bg-slate-100 text-slate-500 hover:bg-slate-200 dark:bg-white/5 dark:text-slate-400 dark:hover:bg-white/10"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          icon={PackageCheck}
          label="Open tickets"
          value={open}
          sub="waiting for a rider"
          tone="amber"
        />
        <StatCard
          icon={Navigation}
          label="En route"
          value={enRoute}
          sub="out for delivery"
          tone="indigo"
        />
        <StatCard
          icon={ShieldCheck}
          label="To confirm"
          value={pending}
          sub="rider payments unverified"
          tone="violet"
        />
        <StatCard
          icon={CheckCircle2}
          label="Delivered"
          value={delivered}
          sub="in the current filter"
          tone="emerald"
        />
      </div>

      {error ? (
        <ErrorState message={error} onRetry={() => load()} />
      ) : data === null ? (
        <div className="flex justify-center py-20">
          <Spinner className="h-8 w-8" />
        </div>
      ) : (
        <Panel
          icon={Bike}
          title="Delivery board"
          sub={`${deliveries.length} deliver${deliveries.length === 1 ? "y" : "ies"}`}
          tone="from-sky-500 to-indigo-600"
        >
          {deliveries.length === 0 ? (
            <Empty text="No deliveries in this filter — tick 'Deliver this order' at the POS to dispatch one." />
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-white/5">
              {deliveries.map((d) => {
                const s = STATUS[d.status] ?? STATUS.OPEN;
                const openTicket = d.status === "OPEN" || d.status === "ASSIGNED";
                const riders = ridersFor(d.branch);
                return (
                  <li key={d.id} className="px-5 py-4">
                    <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <Link
                            to={`${base}/accounts/receipts/${d.sale}`}
                            className="font-display text-sm font-bold text-indigo-600 hover:underline dark:text-indigo-400"
                          >
                            {d.receipt_no}
                          </Link>
                          <Badge tone={s.tone}>{s.label}</Badge>
                          <Badge tone={PAY_TONES[d.payment_status] ?? "slate"}>
                            {d.payment_status}
                          </Badge>
                        </div>
                        <p className="mt-1 flex items-center gap-1.5 text-sm text-slate-500 dark:text-slate-400">
                          <MapPin className="h-3.5 w-3.5 shrink-0" />
                          <span className="truncate">{d.address}</span>
                          {d.maps_url && (
                            <a
                              href={d.maps_url}
                              target="_blank"
                              rel="noreferrer"
                              className="shrink-0 font-bold text-indigo-600 hover:underline dark:text-indigo-400"
                            >
                              Navigate
                            </a>
                          )}
                        </p>
                        <p className="mt-0.5 text-xs text-slate-400">
                          {d.branch_name}
                          {d.client_name && ` · ${d.client_name}`}
                          {d.client_phone && ` · ${d.client_phone}`}
                          {" · "}
                          {fmtMoney(d.total)}
                          {Number(d.balance) > 0 &&
                            ` · owes ${fmtMoney(d.balance)}`}
                          {d.status === "PENDING" &&
                            ` · rider collected ${fmtMoney(d.amount_paid)}`}
                        </p>
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1.5">
                        <div className="flex items-center gap-1.5 text-xs">
                          <Clock className="h-3.5 w-3.5 text-slate-400" />
                          <span className="text-slate-400">
                            {fmtTime(d.created_at)}
                          </span>
                        </div>
                        {(d.status === "EN_ROUTE" ||
                          d.status === "PENDING" ||
                          d.status === "DELIVERED") && <Journey d={d} />}
                      </div>
                    </div>
                    <div className="mt-2.5 flex flex-wrap items-center gap-2">
                      {openTicket ? (
                        <div className="relative">
                          <select
                            value={d.rider ?? ""}
                            disabled={busy === d.id}
                            onFocus={() => loadRiders(d.branch)}
                            onChange={(e) => {
                              const v = e.target.value;
                              if (v === (d.rider ? String(d.rider) : "")) return;
                              assign(d, v || null);
                            }}
                            className={`${inputCls} appearance-none pr-8 font-semibold`}
                          >
                            <option value="">
                              {riders.loading
                                ? "Loading riders…"
                                : "Open ticket — pick a rider"}
                            </option>
                            {riders.list.map((r) => (
                              <option key={r.id} value={r.id}>
                                {r.name}
                              </option>
                            ))}
                          </select>
                          <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                        </div>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 dark:text-slate-400">
                          <Bike className="h-3.5 w-3.5" />
                          {d.rider_name ?? "—"}
                        </span>
                      )}
                      {d.status === "PENDING" && (
                        <Button
                          size="sm"
                          disabled={busy === d.id}
                          onClick={() => setConfirming(d)}
                        >
                          <ShieldCheck className="h-3.5 w-3.5" />
                          Confirm payment
                        </Button>
                      )}
                      {d.confirmed_by_name && (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                          <BadgeCheck className="h-3.5 w-3.5" />
                          Confirmed by {d.confirmed_by_name} ·{" "}
                          {fmtTime(d.confirmed_at)}
                        </span>
                      )}
                      {d.status !== "PENDING" &&
                        d.status !== "DELIVERED" &&
                        d.status !== "CANCELLED" && (
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={busy === d.id}
                            onClick={() => cancel(d)}
                            className="text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-500/10"
                          >
                            <XCircle className="h-3.5 w-3.5" />
                            Cancel
                          </Button>
                        )}
                      {d.status === "EN_ROUTE" && d.eta_seconds != null && (
                        <span className="inline-flex items-center gap-1 text-xs text-slate-400">
                          <Timer className="h-3.5 w-3.5" />
                          ETA {fmtDuration(d.eta_seconds)}
                        </span>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>
      )}

      {confirming && (
        <ConfirmModal
          delivery={confirming}
          onClose={() => setConfirming(null)}
          onDone={() => {
            setConfirming(null);
            load({ silent: true });
          }}
        />
      )}
    </DashboardLayout>
  );
}
