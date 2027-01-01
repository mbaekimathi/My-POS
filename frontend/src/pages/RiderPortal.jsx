import {
  BadgeCheck,
  Banknote,
  Bike,
  Building2,
  CheckCircle2,
  Clock,
  CreditCard,
  MapPin,
  Navigation,
  PackageCheck,
  Phone,
  Smartphone,
  User,
  Wallet,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Empty, Panel } from "../components/analytics";
import DashboardLayout from "../components/DashboardLayout";
import { MOBILE_MODES } from "../components/DrawingModal";
import { Toggle } from "../components/ItemFormModal";
import { Badge, Button, Card, Spinner } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { api } from "../lib/api";
import {
  currentPosition,
  estimateRoute,
  fmtDuration,
} from "../lib/gmaps";
import { mainNav } from "../lib/mainNav";
import { useFeatureSections } from "../lib/sections";
import { PAYMENT_METHOD_MODES } from "../lib/posSettings";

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

const inputCls =
  "w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 shadow-sm transition-all placeholder:text-slate-400 hover:border-slate-300 focus:border-indigo-500 focus:outline-none focus:ring-4 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:placeholder:text-slate-500 dark:hover:border-white/20 dark:focus:border-indigo-400";

/* ---------- live journey clock ---------- */

function Elapsed({ since, eta }) {
  const [now, setNow] = useState(0);
  useEffect(() => {
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const secs = Math.max(0, Math.floor((now - new Date(since)) / 1000));
  const over = eta != null && secs > eta;
  return (
    <p
      className={`font-display text-2xl font-bold tabular-nums ${
        over ? "text-rose-500" : ""
      }`}
    >
      {fmtDuration(secs)}
      {eta != null && (
        <span className="ml-2 text-sm font-semibold text-slate-400">
          / ETA {fmtDuration(eta)}
        </span>
      )}
    </p>
  );
}

/* ---------- payment / complete modal ---------- */

const MODE_ICONS = {
  CASH: Banknote,
  MPESA: Smartphone,
  MPESA_TILL: Smartphone,
  MPESA_PAYBILL: Building2,
  MPESA_POCHI: Wallet,
  MPESA_PHONE: Phone,
  VISA: CreditCard,
};

function CompleteModal({ delivery, onClose, onDone }) {
  const toast = useToast();
  const balance = Number(delivery.balance);
  const paid = Number(
    delivery.amount_paid ?? Number(delivery.total) - balance
  );
  const payable = delivery.kind === "SALE" || delivery.kind === "CREDIT";
  // Only the payment channels enabled in the branch's POS settings.
  const allowed = delivery.payment_methods;
  const enabledModes =
    Array.isArray(allowed) && allowed.length
      ? PAYMENT_METHOD_MODES.filter(([id]) => allowed.includes(id))
      : PAYMENT_METHOD_MODES;
  const [mode, setMode] = useState(enabledModes[0]?.[0] ?? "CASH");
  const [amount, setAmount] = useState(
    balance > 0 ? balance.toFixed(2) : ""
  );
  const [code, setCode] = useState("");
  const [payLater, setPayLater] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const paySum = Number(amount) || 0;
  const amountValid =
    paySum > 0 && (!MOBILE_MODES.has(mode) || code.trim() !== "");
  const left = Math.max(0, balance - paySum);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const payments =
        payable && !payLater && amountValid
          ? [
              {
                mode,
                amount: paySum,
                mpesa_code: MOBILE_MODES.has(mode)
                  ? code.trim().toUpperCase()
                  : "",
              },
            ]
          : [];
      const body = payments.length
        ? { payments, pay_later: payLater }
        : { pay_later: payLater };
      const res = await api(`/deliveries/${delivery.id}/deliver/`, {
        method: "POST",
        body,
      });
      toast.success(
        res.status === "PENDING"
          ? `${res.receipt_no} delivered — awaiting branch confirmation of the payment.`
          : `${res.receipt_no} delivered.`
      );
      onDone();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  // A receipt still owing must either be paid off completely or be
  // closed with "customer pays later" (partial payment + pay later is
  // allowed — it clears part of the balance).
  const canSubmit =
    !busy &&
    (!payable || balance <= 0
      ? true
      : payLater
        ? paySum === 0 || (amountValid && paySum <= balance)
        : amountValid && left === 0);

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4">
      <div
        className="absolute inset-0 bg-slate-950/60 backdrop-blur-sm"
        onClick={onClose}
      />
      <Card className="relative flex max-h-[92dvh] w-full animate-menu-pop flex-col overflow-hidden rounded-b-none sm:max-w-md sm:rounded-b-2xl">
        {/* header */}
        <div className="flex items-center justify-between gap-3 border-b border-slate-200/80 px-5 py-4 dark:border-white/5">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-600 to-teal-600 text-white shadow-md shadow-emerald-600/25">
              <PackageCheck className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <h3 className="font-display font-bold">End delivery</h3>
              <p className="truncate text-xs text-slate-400">
                {delivery.receipt_no} · {delivery.address}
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

        {/* body */}
        <div className="space-y-5 overflow-y-auto scroll-slim p-5">
          {/* money summary */}
          <div className="rounded-2xl bg-slate-50 px-4 py-1.5 dark:bg-white/[0.03]">
            <div className="flex items-baseline justify-between py-2 text-sm">
              <span className="text-slate-500 dark:text-slate-400">
                Receipt total
              </span>
              <span className="font-semibold tabular-nums">
                {fmtMoney(delivery.total)}
              </span>
            </div>
            {paid > 0 && (
              <div className="flex items-baseline justify-between border-t border-slate-200/60 py-2 text-sm dark:border-white/5">
                <span className="text-slate-500 dark:text-slate-400">
                  Already paid
                </span>
                <span className="font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                  −{fmtMoney(paid)}
                </span>
              </div>
            )}
            <div className="flex items-baseline justify-between border-t border-slate-200/60 py-2.5 dark:border-white/5">
              <span className="text-sm font-semibold">To collect</span>
              <span
                className={`font-display text-xl font-bold tabular-nums ${
                  balance > 0
                    ? "text-amber-600 dark:text-amber-400"
                    : "text-emerald-600 dark:text-emerald-400"
                }`}
              >
                {fmtMoney(balance)}
              </span>
            </div>
          </div>

          {payable && balance > 0 ? (
            <div className="space-y-4">
              {/* method chips */}
              <div>
                <p className="mb-2 text-[10px] font-bold uppercase tracking-[0.18em] text-slate-400">
                  Payment method
                </p>
                <div
                  className={`grid gap-2 ${
                    enabledModes.length <= 3 ? "grid-cols-3" : "grid-cols-4"
                  }`}
                >
                  {enabledModes.map(([id, label]) => {
                    const Icon = MODE_ICONS[id] ?? Banknote;
                    const active = mode === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        disabled={payLater}
                        onClick={() => setMode(id)}
                        className={`flex flex-col items-center justify-center gap-1.5 rounded-xl border px-1.5 py-2.5 text-[10px] font-bold leading-tight transition-all disabled:opacity-45 ${
                          active
                            ? "border-indigo-500 bg-indigo-50 text-indigo-700 shadow-sm ring-2 ring-indigo-500/15 dark:border-indigo-400 dark:bg-indigo-500/10 dark:text-indigo-300"
                            : "border-slate-200 text-slate-500 hover:border-indigo-300 hover:text-slate-700 dark:border-white/10 dark:text-slate-400 dark:hover:border-indigo-500/40 dark:hover:text-slate-200"
                        }`}
                      >
                        <Icon className="h-4.5 w-4.5" />
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* amount */}
              <div>
                <label
                  htmlFor="collect-amount"
                  className="mb-2 block text-[10px] font-bold uppercase tracking-[0.18em] text-slate-400"
                >
                  Amount collected
                </label>
                <div className="relative">
                  <Banknote className="pointer-events-none absolute left-3.5 top-1/2 h-4.5 w-4.5 -translate-y-1/2 text-slate-400" />
                  <input
                    id="collect-amount"
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    disabled={payLater}
                    placeholder="0.00"
                    className={`${inputCls} py-3 pl-10 text-lg font-bold tabular-nums disabled:opacity-45`}
                  />
                </div>
              </div>

              {/* mobile-money reference */}
              {MOBILE_MODES.has(mode) && !payLater && (
                <div className="relative">
                  <Smartphone className="pointer-events-none absolute left-3.5 top-1/2 h-4.5 w-4.5 -translate-y-1/2 text-slate-400" />
                  <input
                    value={code}
                    onChange={(e) =>
                      setCode(e.target.value.toUpperCase())
                    }
                    placeholder={
                      mode === "MPESA_PHONE"
                        ? "PHONE NUMBER PAID FROM"
                        : "M-PESA REFERENCE CODE"
                    }
                    autoComplete="off"
                    className={`${inputCls} py-3 pl-10 uppercase`}
                  />
                </div>
              )}

              {!payLater && left > 0 && paySum > 0 && (
                <p className="rounded-xl bg-amber-50 px-3.5 py-2.5 text-xs font-semibold text-amber-600 dark:bg-amber-500/10 dark:text-amber-400">
                  Partial payment — {fmtMoney(left)} stays outstanding.
                </p>
              )}

              <Toggle
                label="Customer pays later"
                hint="The balance stays on the receipt"
                checked={payLater}
                onChange={setPayLater}
              />
            </div>
          ) : (
            <p className="flex items-center gap-2.5 rounded-2xl bg-emerald-50 px-4 py-3.5 text-sm font-semibold text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300">
              <BadgeCheck className="h-5 w-5 shrink-0" />
              Fully paid — hand over and close the run.
            </p>
          )}

          {error && (
            <p className="rounded-xl bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-600 dark:bg-rose-500/10 dark:text-rose-400">
              {error}
            </p>
          )}
        </div>

        {/* footer */}
        <div className="border-t border-slate-200/80 p-4 dark:border-white/5">
          <Button
            variant="success"
            size="lg"
            className="w-full"
            loading={busy}
            disabled={!canSubmit}
            onClick={submit}
          >
            <PackageCheck className="h-4.5 w-4.5" />
            {payable && balance > 0 && !payLater && paySum > 0
              ? `Record ${fmtMoney(paySum)} & complete`
              : payLater
                ? "Complete — customer pays later"
                : "Mark delivered"}
          </Button>
        </div>
      </Card>
    </div>,
    document.body
  );
}

/* ---------- main page ---------- */

export default function RiderPortal() {
  const { user } = useAuth();
  const feats = useFeatureSections();
  const toast = useToast();
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(null);
  const [completing, setCompleting] = useState(null);
  const seenTickets = useRef(null);

  const load = useCallback(async ({ silent = false } = {}) => {
    try {
      const res = await api("/deliveries/");
      setData(res);
      // Notify on a newly visible ticket (assigned to me or freshly open).
      const tickets = res.deliveries
        .filter((d) => d.status === "ASSIGNED" || d.status === "OPEN")
        .map((d) => d.id);
      if (seenTickets.current !== null) {
        const fresh = tickets.filter(
          (id) => !seenTickets.current.includes(id)
        );
        if (fresh.length) {
          const d = res.deliveries.find((x) => x.id === fresh[0]);
          toast.success(
            `New delivery${fresh.length > 1 ? ` (+${fresh.length - 1} more)` : ""}: ${d?.receipt_no ?? ""} → ${d?.address ?? ""}`
          );
        }
      }
      seenTickets.current = tickets;
    } catch (err) {
      if (!silent) toast.error(err.message);
    }
  }, [toast]);

  useEffect(() => {
    load();
  }, [load]);

  // Poll for new tickets — the rider's phone stays on this page.
  useEffect(() => {
    const tick = () => {
      if (!document.hidden) load({ silent: true });
    };
    const id = setInterval(tick, 10000);
    document.addEventListener("visibilitychange", tick);
    window.addEventListener("focus", tick);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
      window.removeEventListener("focus", tick);
    };
  }, [load]);

  const accept = async (d) => {
    setBusy(d.id);
    try {
      // Price the trip from the shop's pinned location — the run starts
      // there — falling back to the rider's own position for an
      // unpinned branch, so the estimated-vs-actual comparison is
      // meaningful.
      const pos =
        d.branch_lat != null && d.branch_lng != null
          ? { lat: Number(d.branch_lat), lng: Number(d.branch_lng) }
          : await currentPosition();
      // An unpinned destination serializes as "" — treat it as none.
      const destLat = d.lat === "" || d.lat == null ? null : Number(d.lat);
      const destLng = d.lng === "" || d.lng == null ? null : Number(d.lng);
      let route = null;
      if (pos && destLat != null && destLng != null) {
        route = await estimateRoute(data?.maps_key, pos, {
          lat: destLat,
          lng: destLng,
        });
      }
      await api(`/deliveries/${d.id}/accept/`, {
        method: "POST",
        body: {
          eta_seconds: route?.seconds ?? null,
          distance_meters: route?.meters ?? null,
        },
      });
      toast.success(`You're on the way — ${d.address}`);
      load({ silent: true });
    } catch (err) {
      toast.error(err.message);
      load({ silent: true });
    } finally {
      setBusy(null);
    }
  };

  const release = async (d) => {
    setBusy(d.id);
    try {
      await api(`/deliveries/${d.id}/release/`, { method: "POST" });
      toast.success("Ticket released — another rider can take it.");
      load({ silent: true });
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };

  const deliveries = data?.deliveries ?? [];
  const uid = user?.id;
  const tickets = deliveries.filter(
    (d) =>
      d.status === "OPEN" ||
      (d.status === "ASSIGNED" && d.rider === uid) ||
      // A sale-born run nobody has taken yet — the delivery started at
      // checkout; taking it only names the carrier.
      (d.status === "EN_ROUTE" && d.rider == null)
  );
  const active = deliveries.filter(
    (d) => d.status === "EN_ROUTE" && d.rider === uid
  );

  return (
    <DashboardLayout nav={mainNav(user, feats)} title="Rider Portal">
      {/* Live deliveries only — completed runs live on /delivered.
          Lists scroll inside their panel so the page fits the screen. */}
      <div className="mx-auto max-w-4xl space-y-5">
        {/* active journey */}
        {active.length > 0 && (
          <div>
            <Panel
              icon={Navigation}
              title="On the way"
              sub="deliveries in progress"
              tone="from-sky-500 to-blue-600"
              right={<Badge tone="sky">{active.length}</Badge>}
            >
              <ul className="max-h-[45dvh] divide-y divide-slate-100 overflow-y-auto scroll-slim dark:divide-white/5 lg:max-h-80">
                {active.map((d) => (
                  <li key={d.id} className="px-4 py-3.5 sm:px-5 sm:py-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0 flex-1 basis-52">
                        <p className="font-display font-bold">
                          {d.receipt_no}
                          <span className="ml-2 text-sm font-semibold text-slate-400">
                            {fmtMoney(d.total)}
                            {Number(d.balance) > 0 &&
                              ` · collect ${fmtMoney(d.balance)}`}
                          </span>
                        </p>
                        <p className="mt-0.5 flex items-center gap-1.5 text-sm text-slate-500 dark:text-slate-400">
                          <MapPin className="h-3.5 w-3.5 shrink-0" />
                          <span className="truncate">{d.address}</span>
                        </p>
                        {d.client_name && (
                          <p className="mt-0.5 text-xs text-slate-400">
                            {d.client_name}
                            {d.client_phone ? ` · ${d.client_phone}` : ""}
                          </p>
                        )}
                      </div>
                      <div className="w-full text-left sm:w-auto sm:text-right">
                        <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">
                          Elapsed
                        </p>
                        <Elapsed since={d.started_at} eta={d.eta_seconds} />
                      </div>
                    </div>
                    <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
                      {d.maps_url && (
                        <a
                          href={d.maps_url}
                          target="_blank"
                          rel="noreferrer"
                          className="w-full sm:w-auto"
                        >
                          <Button
                            variant="secondary"
                            size="sm"
                            className="w-full sm:w-auto"
                          >
                            <Navigation className="h-3.5 w-3.5" />
                            Navigate
                          </Button>
                        </a>
                      )}
                      <Button
                        size="sm"
                        className="w-full sm:w-auto"
                        disabled={busy === d.id}
                        onClick={() => setCompleting(d)}
                      >
                        <PackageCheck className="h-3.5 w-3.5" />
                        End delivery
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="w-full sm:w-auto"
                        disabled={busy === d.id}
                        onClick={() => release(d)}
                      >
                        Release ticket
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            </Panel>
          </div>
        )}

        {/* incoming tickets */}
        <Panel
          icon={PackageCheck}
          title="New deliveries"
          sub="tickets assigned to you + unclaimed runs on your branches"
          tone="from-amber-500 to-orange-600"
          right={tickets.length > 0 && <Badge tone="amber">{tickets.length}</Badge>}
        >
          {data === null ? (
            <div className="flex justify-center py-8">
              <Spinner />
            </div>
          ) : tickets.length === 0 ? (
            <Empty text="Nothing waiting — new deliveries appear here automatically." />
          ) : (
            <ul className="max-h-[45dvh] divide-y divide-slate-100 overflow-y-auto scroll-slim dark:divide-white/5 lg:max-h-[30rem]">
              {tickets.map((d) => (
                <li key={d.id} className="px-4 py-3.5 sm:px-5 sm:py-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0 flex-1 basis-52">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-display font-bold">
                          {d.receipt_no}
                        </p>
                        <Badge
                          tone={d.rider == null ? "amber" : "indigo"}
                        >
                          {d.rider == null
                            ? "Unclaimed — take it"
                            : "Assigned to you"}
                        </Badge>
                      </div>
                      <p className="mt-0.5 flex items-center gap-1.5 text-sm text-slate-500 dark:text-slate-400">
                        <MapPin className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">{d.address}</span>
                      </p>
                      {(d.client_name || d.client_phone) && (
                        <p className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                          <User className="h-3 w-3 shrink-0" />
                          <span className="truncate">
                            {d.client_name || "Client"}
                            {d.client_phone && (
                              <>
                                {" · "}
                                <a
                                  href={`tel:${d.client_phone}`}
                                  className="font-semibold text-indigo-500 hover:underline dark:text-indigo-400"
                                >
                                  {d.client_phone}
                                </a>
                              </>
                            )}
                          </span>
                        </p>
                      )}
                      {d.note && (
                        <p className="mt-0.5 truncate text-xs italic text-slate-400">
                          &ldquo;{d.note}&rdquo;
                        </p>
                      )}
                      <p className="mt-0.5 text-xs text-slate-400">
                        {d.branch_name} · {fmtMoney(d.total)}
                        {Number(d.balance) > 0 &&
                          ` · collect ${fmtMoney(d.balance)}`}
                        {" · "}
                        <Clock className="inline h-3 w-3" />{" "}
                        {fmtTime(d.created_at)}
                      </p>
                    </div>
                    <Button
                      size="sm"
                      className="w-full sm:w-auto"
                      loading={busy === d.id}
                      onClick={() => accept(d)}
                    >
                      <Bike className="h-3.5 w-3.5" />
                      {d.status === "EN_ROUTE" && d.rider == null
                        ? "Take this run"
                        : "Accept & ride"}
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>

      </div>

      {completing && (
        <CompleteModal
          delivery={completing}
          onClose={() => setCompleting(null)}
          onDone={() => {
            setCompleting(null);
            load({ silent: true });
          }}
        />
      )}
    </DashboardLayout>
  );
}
