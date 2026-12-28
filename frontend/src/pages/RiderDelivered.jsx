import {
  Banknote,
  Building2,
  CheckCircle2,
  CreditCard,
  MapPin,
  MoveRight,
  PackageCheck,
  PencilLine,
  Phone,
  Smartphone,
  User,
  Wallet,
  X,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Empty, Panel } from "../components/analytics";
import DashboardLayout from "../components/DashboardLayout";
import { MOBILE_MODES } from "../components/DrawingModal";
import { Toggle } from "../components/ItemFormModal";
import { Badge, Button, Card, Spinner } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { api } from "../lib/api";
import { fmtDuration } from "../lib/gmaps";
import { mainNav } from "../lib/mainNav";
import { useFeatureSections } from "../lib/sections";
import { PAYMENT_METHOD_MODES } from "../lib/posSettings";

const MODE_LABEL = Object.fromEntries(PAYMENT_METHOD_MODES);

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

const MODE_ICONS = {
  CASH: Banknote,
  MPESA: Smartphone,
  MPESA_TILL: Smartphone,
  MPESA_PAYBILL: Building2,
  MPESA_POCHI: Wallet,
  MPESA_PHONE: Phone,
  VISA: CreditCard,
};

/* ---------- correct a pending collection ---------- */

function AmendModal({ delivery, onClose, onDone }) {
  const toast = useToast();
  // The collection awaiting branch sign-off — netted rows tagged to
  // this run (earlier corrections already cancel out server-side).
  const pending = delivery.pending_payments ?? [];
  const pendingSum = pending.reduce((s, p) => s + Number(p.amount), 0);
  // `balance` nets the pending collection out — add it back to get
  // what the customer still owed before this run's records.
  const owed = Number(delivery.balance) + pendingSum;
  const paid = Number(delivery.amount_paid) - pendingSum;
  const payable = delivery.kind === "SALE" || delivery.kind === "CREDIT";
  // Only the payment channels enabled in the branch's POS settings.
  const allowed = delivery.payment_methods;
  const enabledModes =
    Array.isArray(allowed) && allowed.length
      ? PAYMENT_METHOD_MODES.filter(([id]) => allowed.includes(id))
      : PAYMENT_METHOD_MODES;
  const first = pending[0];
  const [mode, setMode] = useState(
    first && enabledModes.some(([id]) => id === first.mode)
      ? first.mode
      : (enabledModes[0]?.[0] ?? "CASH")
  );
  const [amount, setAmount] = useState(
    pendingSum > 0 ? pendingSum.toFixed(2) : owed > 0 ? owed.toFixed(2) : ""
  );
  const [code, setCode] = useState(first?.mpesa_code ?? "");
  const [payLater, setPayLater] = useState(Boolean(delivery.pay_later));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const paySum = Number(amount) || 0;
  const amountValid =
    paySum > 0 && (!MOBILE_MODES.has(mode) || code.trim() !== "");
  const left = Math.max(0, owed - paySum);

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
      const res = await api(`/deliveries/${delivery.id}/amend/`, {
        method: "POST",
        body,
      });
      toast.success(
        res.status === "PENDING"
          ? `${res.receipt_no} corrected — still awaiting branch confirmation.`
          : `${res.receipt_no} corrected and closed.`
      );
      onDone();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  // Same rule as completing the run — a receipt still owing must be
  // paid off completely or closed with "customer pays later" (a
  // partial payment + pay later clears part of the balance).
  const canSubmit =
    !busy &&
    (!payable || owed <= 0
      ? true
      : payLater
        ? paySum === 0 || (amountValid && paySum <= owed)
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
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-amber-500 to-orange-600 text-white shadow-md shadow-amber-600/25">
              <PencilLine className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <h3 className="font-display font-bold">
                Correct collection
              </h3>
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
          {/* currently recorded */}
          {pending.length > 0 && (
            <div className="rounded-2xl bg-slate-50 px-4 py-3 dark:bg-white/[0.03]">
              <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-slate-400">
                Currently recorded — replaced on save
              </p>
              <div className="mt-2 space-y-2">
                {pending.map((p, i) => (
                  <div
                    key={`${p.mode}-${p.mpesa_code}-${i}`}
                    className="flex items-start justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-semibold">
                        {MODE_LABEL[p.mode] ?? p.mode}
                      </p>
                      {p.mpesa_code && (
                        <p className="mt-0.5 text-xs font-extrabold tracking-wider text-slate-400">
                          Ref: {p.mpesa_code}
                        </p>
                      )}
                    </div>
                    <span className="shrink-0 text-sm font-bold tabular-nums">
                      {fmtMoney(p.amount)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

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
                  owed > 0
                    ? "text-amber-600 dark:text-amber-400"
                    : "text-emerald-600 dark:text-emerald-400"
                }`}
              >
                {fmtMoney(owed)}
              </span>
            </div>
          </div>

          {payable && owed > 0 ? (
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
                  htmlFor="amend-amount"
                  className="mb-2 block text-[10px] font-bold uppercase tracking-[0.18em] text-slate-400"
                >
                  Amount collected
                </label>
                <div className="relative">
                  <Banknote className="pointer-events-none absolute left-3.5 top-1/2 h-4.5 w-4.5 -translate-y-1/2 text-slate-400" />
                  <input
                    id="amend-amount"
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
              <PackageCheck className="h-5 w-5 shrink-0" />
              Fully paid — save to keep the run closed.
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
            <PencilLine className="h-4.5 w-4.5" />
            {payable && owed > 0 && !payLater && paySum > 0
              ? `Save ${fmtMoney(paySum)} correction`
              : payLater
                ? "Save — customer pays later"
                : "Save correction"}
          </Button>
        </div>
      </Card>
    </div>,
    document.body
  );
}

export default function RiderDelivered() {
  const { user } = useAuth();
  const feats = useFeatureSections();
  const toast = useToast();
  const [data, setData] = useState(null);
  const [editing, setEditing] = useState(null);

  const load = useCallback(
    async ({ silent = false } = {}) => {
      try {
        setData(await api("/deliveries/"));
      } catch (err) {
        if (!silent) toast.error(err.message);
      }
    },
    [toast]
  );

  useEffect(() => {
    load();
  }, [load]);

  // Keep the history fresh — runs land here as they close.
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

  const done = (data?.deliveries ?? []).filter(
    (d) =>
      (d.status === "DELIVERED" || d.status === "PENDING") &&
      d.rider === user?.id
  );

  return (
    <DashboardLayout nav={mainNav(user, feats)} title="Delivered">
      <div className="mx-auto max-w-4xl">
        <Panel
          icon={CheckCircle2}
          title="Delivered"
          sub="your completed runs — Google estimate vs actual time"
          tone="from-emerald-600 to-teal-600"
          right={
            done.length > 0 && <Badge tone="emerald">{done.length}</Badge>
          }
        >
          {data === null ? (
            <div className="flex justify-center py-8">
              <Spinner />
            </div>
          ) : done.length === 0 ? (
            <Empty text="No completed deliveries yet." />
          ) : (
            <ul className="max-h-[70dvh] divide-y divide-slate-100 overflow-y-auto scroll-slim dark:divide-white/5">
              {done.map((d) => {
                const delta = d.eta_delta_seconds;
                const modes = d.paid_modes ?? [];
                return (
                  <li key={d.id} className="px-4 py-3.5 sm:px-5 sm:py-4">
                    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
                      <div className="min-w-0 flex-1 basis-52">
                        <p className="font-display font-bold">
                          {d.receipt_no}
                        </p>
                        <p className="mt-0.5 flex items-center gap-1.5 text-sm text-slate-500 dark:text-slate-400">
                          <MapPin className="h-3.5 w-3.5 shrink-0" />
                          <span className="truncate">{d.address}</span>
                        </p>
                        {(d.client_name || d.client_phone) && (
                          <p className="mt-0.5 flex items-center gap-1.5 text-sm text-slate-500 dark:text-slate-400">
                            <User className="h-3.5 w-3.5 shrink-0" />
                            <span className="truncate">
                              {d.client_name ?? "—"}
                            </span>
                            {d.client_phone && (
                              <a
                                href={`tel:${d.client_phone}`}
                                className="flex shrink-0 items-center gap-1 text-xs font-semibold text-sky-600 hover:underline dark:text-sky-400"
                              >
                                <Phone className="h-3 w-3" />
                                {d.client_phone}
                              </a>
                            )}
                          </p>
                        )}
                        <p className="mt-0.5 text-xs text-slate-400">
                          {fmtTime(d.started_at)} → {fmtTime(d.delivered_at)}
                        </p>
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                          {d.status === "PENDING" ? (
                            <Badge tone="violet">awaiting confirmation</Badge>
                          ) : (
                            d.confirmed_by_name && (
                              <Badge tone="emerald">
                                confirmed by {d.confirmed_by_name}
                              </Badge>
                            )
                          )}
                          {modes.map((m) => (
                            <Badge key={m} tone="indigo">
                              {MODE_LABEL[m] ?? m}
                            </Badge>
                          ))}
                          {d.pay_later ? (
                            <Badge tone="amber">To be paid later</Badge>
                          ) : modes.length === 0 ? (
                            d.payment_status === "PENDING" ? (
                              <Badge tone="amber">pays later</Badge>
                            ) : (
                              <Badge tone="slate">unpaid</Badge>
                            )
                          ) : null}
                          {Number(d.amount_paid) > 0 && (
                            <span className="text-xs font-bold tabular-nums text-slate-500 dark:text-slate-400">
                              KES {Number(d.amount_paid).toLocaleString()}
                            </span>
                          )}
                        </div>
                        {d.status === "PENDING" && (
                          <div className="mt-2 space-y-1.5">
                            {(d.pending_payments ?? []).map((p, i) => (
                              <p
                                key={`${p.mode}-${p.mpesa_code}-${i}`}
                                className="text-xs text-slate-500 dark:text-slate-400"
                              >
                                {MODE_LABEL[p.mode] ?? p.mode} ·{" "}
                                {fmtMoney(p.amount)}
                                {p.mpesa_code
                                  ? ` · ref ${p.mpesa_code}`
                                  : ""}
                              </p>
                            ))}
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() => setEditing(d)}
                            >
                              <PencilLine className="h-3.5 w-3.5" />
                              Correct details
                            </Button>
                          </div>
                        )}
                      </div>
                      <div className="flex w-full items-center justify-between gap-3 sm:w-auto sm:justify-end sm:gap-4">
                        <div className="text-center">
                          <p className="text-[10px] font-bold uppercase tracking-widest text-slate-400">
                            Expected
                          </p>
                          <p className="mt-0.5 text-base font-bold tabular-nums">
                            {d.eta_seconds != null
                              ? fmtDuration(d.eta_seconds)
                              : "—"}
                          </p>
                        </div>
                        <MoveRight className="h-4 w-4 shrink-0 text-slate-300 dark:text-slate-600" />
                        <div className="text-center">
                          <p className="text-[10px] font-bold uppercase tracking-widest text-slate-400">
                            Used
                          </p>
                          <p className="mt-0.5 text-base font-bold tabular-nums">
                            {fmtDuration(d.actual_seconds)}
                          </p>
                        </div>
                        {delta != null && (
                          <Badge tone={delta <= 0 ? "emerald" : "rose"}>
                            {delta <= 0
                              ? `−${fmtDuration(Math.abs(delta))}`
                              : `+${fmtDuration(delta)}`}
                          </Badge>
                        )}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>
      </div>
      {editing && (
        <AmendModal
          delivery={editing}
          onClose={() => setEditing(null)}
          onDone={() => {
            setEditing(null);
            load({ silent: true });
          }}
        />
      )}
    </DashboardLayout>
  );
}
