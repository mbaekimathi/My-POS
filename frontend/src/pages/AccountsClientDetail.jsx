import {
  ArrowLeft,
  CreditCard,
  HandCoins,
  ReceiptText,
  User,
  Wallet,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import DashboardLayout from "../components/DashboardLayout";
import DateFilter from "../components/DateFilter";
import { useDateRange, withRange } from "../lib/dateRange";
import ClientPayModal from "../components/ClientPayModal";
import ReceiptDetailModal from "../components/ReceiptDetailModal";
import {
  KIND_TONES,
  PaymentStatusBadge,
} from "../components/receiptMeta";
import { Badge, Button, Card, ErrorState, Spinner } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { accountsNav } from "../lib/accountsNav";
import { api, roleBase } from "../lib/api";
import { receiptLabel } from "../lib/receiptNo";

const fmtNum = (v) =>
  Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 });

const fmtDT = (v) =>
  new Date(v).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

const fmtD = (v) =>
  new Date(v).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

function Stat({ label, value, tone = "" }) {
  return (
    <div>
      <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">
        {label}
      </p>
      <p
        className={`mt-0.5 truncate text-sm font-semibold tabular-nums ${tone}`}
      >
        {value}
      </p>
    </div>
  );
}

export default function AccountsClientDetail() {
  const { id } = useParams();
  const { user } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const base = roleBase(user);
  const nav = accountsNav(base);

  const { range, onRange } = useDateRange();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [selected, setSelected] = useState(null);
  const [payAllOpen, setPayAllOpen] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = withRange(range).toString();
      setData(await api(`/clients/${id}/${qs ? `?${qs}` : ""}`));
      setLoadError(null);
    } catch (err) {
      setLoadError(err.message);
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [id, range, toast]);

  useEffect(() => {
    load();
  }, [load]);

  const payments = useMemo(() => {
    if (!data) return [];
    return data.sales
      .flatMap((s) =>
        s.payments.map((p) => ({
          ...p,
          receipt_no: s.receipt_no,
          offline_receipt_no: s.offline_receipt_no,
          sale: s.id,
        }))
      )
      .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
  }, [data]);

  const client = data?.client;

  const creditOutstanding = useMemo(
    () =>
      (data?.sales ?? []).reduce(
        (s, x) =>
          x.kind === "CREDIT" && !x.is_cancelled
            ? s + Number(x.balance)
            : s,
        0
      ),
    [data]
  );
  const payable = (s) =>
    s.kind === "CREDIT" &&
    !s.is_cancelled &&
    Number(s.balance) > 0;

  return (
    <DashboardLayout
      nav={nav}
      title={client ? client.name : "Client account"}
    >
      {loading ? (
        <div className="flex justify-center py-16">
          <Spinner />
        </div>
      ) : loadError || !data ? (
        <div className="mx-auto max-w-4xl space-y-5">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => navigate(`${base}/accounts/clients`)}
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            All clients
          </Button>
          <Card>
            <ErrorState
              message={loadError ?? "Client not found."}
              onRetry={load}
            />
          </Card>
        </div>
      ) : (
        <div className="mx-auto max-w-5xl space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => navigate(`${base}/accounts/clients`)}
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              All clients
            </Button>
            <DateFilter onChange={onRange} />
          </div>

          <Card className="overflow-hidden">
            <div className="flex items-center gap-4 bg-gradient-to-r from-indigo-600 to-violet-600 px-6 py-5 text-white">
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-white/15 ring-1 ring-white/25">
                <User className="h-6 w-6" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate font-display text-lg font-bold">
                  {client.name}
                </p>
                <p className="text-xs text-indigo-100">
                  {client.phone ? `${client.phone} · ` : ""}client since{" "}
                  {fmtD(client.created_at)}
                </p>
              </div>
              <div className="flex shrink-0 flex-col items-end gap-2">
                <Badge
                  tone="indigo"
                  className="bg-white/15 text-white ring-white/25"
                >
                  CLIENT ACCOUNT
                </Badge>
                {creditOutstanding > 0 && (
                  <button
                    type="button"
                    onClick={() => setPayAllOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-xs font-bold text-indigo-700 shadow transition-colors hover:bg-indigo-50"
                  >
                    <HandCoins className="h-3.5 w-3.5" />
                    Pay all · {fmtNum(creditOutstanding)}
                  </button>
                )}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-x-6 gap-y-3 px-6 py-4 sm:grid-cols-5">
              <Stat label="Receipts" value={data.sales.length} />
              <Stat label="Billed" value={fmtNum(client.billed)} />
              <Stat
                label="Paid"
                value={fmtNum(client.paid)}
                tone="text-emerald-600 dark:text-emerald-400"
              />
              <Stat
                label="Balance"
                value={fmtNum(client.balance)}
                tone={
                  Number(client.balance) > 0
                    ? "text-amber-600 dark:text-amber-400"
                    : ""
                }
              />
              <Stat
                label="Prepaid"
                value={fmtNum(
                  data.prepayments.reduce(
                    (s, p) => s + Number(p.amount),
                    0
                  )
                )}
                tone="text-violet-600 dark:text-violet-400"
              />
            </div>
          </Card>

          <Card className="overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-200/80 px-5 py-4 dark:border-white/5">
              <h3 className="flex items-center gap-2 font-display font-semibold">
                <ReceiptText className="h-4 w-4 text-indigo-500" />
                Receipts
              </h3>
              <Badge tone="indigo">{data.sales.length}</Badge>
            </div>
            {data.sales.length === 0 ? (
              <p className="px-6 py-12 text-center text-sm text-slate-400">
                No receipts recorded for this client.
              </p>
            ) : (
              <>
                {/* Mobile: compact cards */}
                <ul className="divide-y divide-slate-100 sm:hidden dark:divide-white/5">
                  {data.sales.map((s) => (
                    <li
                      key={s.id}
                      onClick={() => setSelected(s.id)}
                      className="cursor-pointer px-4 py-3.5 transition-colors hover:bg-indigo-50/60 dark:hover:bg-indigo-500/5"
                    >
                      <div className="flex items-center gap-2">
                        <p className="font-display text-sm font-bold">
                          {receiptLabel(s)}
                        </p>
                        <Badge tone={KIND_TONES[s.kind] ?? "slate"}>
                          {s.kind}
                        </Badge>
                        <span className="ml-auto font-semibold tabular-nums">
                          {fmtNum(s.total)}
                        </span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-slate-400">
                        <span className="truncate">{s.branch_name}</span>
                        <span aria-hidden="true">·</span>
                        <span>{fmtDT(s.created_at)}</span>
                        <span aria-hidden="true">·</span>
                        <span>balance {fmtNum(s.balance)}</span>
                      </div>
                      <div className="mt-1.5 flex items-center justify-between gap-2">
                        <PaymentStatusBadge
                          kind={s.kind}
                          status={s.payment_status}
                          cancelled={s.is_cancelled}
                        />
                        {payable(s) && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelected(s.id);
                            }}
                            className="rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-bold text-white shadow-sm transition-colors hover:bg-emerald-700"
                          >
                            Pay
                          </button>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>

                {/* Tablet / desktop: table */}
                <div className="hidden overflow-x-auto scroll-slim sm:block">
                  <table className="w-full min-w-[44rem] text-left text-sm">
                    <thead>
                      <tr className="border-b border-slate-200/80 bg-slate-50/60 text-xs uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                        <th className="px-5 py-3 font-semibold">Receipt</th>
                        <th className="px-4 py-3 font-semibold">Type</th>
                        <th className="px-4 py-3 font-semibold">Branch</th>
                        <th className="px-4 py-3 font-semibold">Date</th>
                        <th className="px-4 py-3 text-right font-semibold">
                          Total
                        </th>
                        <th className="px-4 py-3 text-right font-semibold">
                          Balance
                        </th>
                        <th className="px-5 py-3 font-semibold">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                      {data.sales.map((s) => (
                        <tr
                          key={s.id}
                          onClick={() => setSelected(s.id)}
                          className="cursor-pointer transition-colors hover:bg-indigo-50/60 dark:hover:bg-indigo-500/5"
                        >
                          <td className="px-5 py-3 font-display font-bold">
                            {receiptLabel(s)}
                          </td>
                          <td className="px-4 py-3">
                            <Badge tone={KIND_TONES[s.kind] ?? "slate"}>
                              {s.kind}
                            </Badge>
                          </td>
                          <td className="px-4 py-3 text-slate-500 dark:text-slate-400">
                            {s.branch_name}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 tabular-nums text-slate-500 dark:text-slate-400">
                            {fmtDT(s.created_at)}
                          </td>
                          <td className="px-4 py-3 text-right font-semibold tabular-nums">
                            {fmtNum(s.total)}
                          </td>
                          <td className="px-4 py-3 text-right tabular-nums">
                            {fmtNum(s.balance)}
                          </td>
                          <td className="px-5 py-3">
                            <div className="flex items-center gap-2.5">
                              <PaymentStatusBadge
                                kind={s.kind}
                                status={s.payment_status}
                                cancelled={s.is_cancelled}
                              />
                              {payable(s) && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setSelected(s.id);
                                  }}
                                  className="rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-bold text-white shadow-sm transition-colors hover:bg-emerald-700"
                                >
                                  Pay
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </Card>

          <Card className="overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-200/80 px-5 py-4 dark:border-white/5">
              <h3 className="flex items-center gap-2 font-display font-semibold">
                <Wallet className="h-4 w-4 text-emerald-500" />
                Payments
              </h3>
              <Badge tone="emerald">{payments.length}</Badge>
            </div>
            {payments.length === 0 ? (
              <p className="px-6 py-12 text-center text-sm text-slate-400">
                No payments recorded yet.
              </p>
            ) : (
              <>
                {/* Mobile: compact cards */}
                <ul className="divide-y divide-slate-100 sm:hidden dark:divide-white/5">
                  {payments.map((p) => (
                    <li
                      key={p.id}
                      onClick={() => setSelected(p.sale)}
                      className="cursor-pointer px-4 py-3.5 transition-colors hover:bg-indigo-50/60 dark:hover:bg-indigo-500/5"
                    >
                      <div className="flex items-center gap-2">
                        <p className="font-display text-sm font-bold">
                          {receiptLabel(p)}
                        </p>
                        <Badge tone="slate">{p.mode}</Badge>
                        <span className="ml-auto font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                          {fmtNum(p.amount)}
                        </span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-slate-400">
                        <span>{fmtDT(p.created_at)}</span>
                        {p.mpesa_code && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{p.mpesa_code}</span>
                          </>
                        )}
                        {p.created_by_name && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="truncate">
                              {p.created_by_name}
                            </span>
                          </>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>

                {/* Tablet / desktop: table */}
                <div className="hidden overflow-x-auto scroll-slim sm:block">
                  <table className="w-full min-w-[40rem] text-left text-sm">
                    <thead>
                      <tr className="border-b border-slate-200/80 bg-slate-50/60 text-xs uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                        <th className="px-5 py-3 font-semibold">Date</th>
                        <th className="px-4 py-3 font-semibold">Receipt</th>
                        <th className="px-4 py-3 font-semibold">Mode</th>
                        <th className="px-4 py-3 font-semibold">M-Pesa code</th>
                        <th className="px-4 py-3 text-right font-semibold">
                          Amount
                        </th>
                        <th className="px-5 py-3 font-semibold">Received by</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                      {payments.map((p) => (
                        <tr
                          key={p.id}
                          onClick={() => setSelected(p.sale)}
                          className="cursor-pointer transition-colors hover:bg-indigo-50/60 dark:hover:bg-indigo-500/5"
                        >
                          <td className="whitespace-nowrap px-5 py-3 tabular-nums text-slate-500 dark:text-slate-400">
                            {fmtDT(p.created_at)}
                          </td>
                          <td className="px-4 py-3 font-display font-bold">
                            {receiptLabel(p)}
                          </td>
                          <td className="px-4 py-3">
                            <Badge tone="slate">{p.mode}</Badge>
                          </td>
                          <td className="px-4 py-3 text-slate-500 dark:text-slate-400">
                            {p.mpesa_code || "—"}
                          </td>
                          <td className="px-4 py-3 text-right font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                            {fmtNum(p.amount)}
                          </td>
                          <td className="max-w-40 truncate px-5 py-3 text-slate-500 dark:text-slate-400">
                            {p.created_by_name ?? "—"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </Card>

          <Card className="overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-200/80 px-5 py-4 dark:border-white/5">
              <h3 className="flex items-center gap-2 font-display font-semibold">
                <HandCoins className="h-4 w-4 text-violet-500" />
                Prepayments
              </h3>
              <Badge tone="violet">{data.prepayments.length}</Badge>
            </div>
            {data.prepayments.length === 0 ? (
              <p className="px-6 py-12 text-center text-sm text-slate-400">
                No prepayments recorded for this client.
              </p>
            ) : (
              <>
                {/* Mobile: compact cards */}
                <ul className="divide-y divide-slate-100 sm:hidden dark:divide-white/5">
                  {data.prepayments.map((p) => (
                    <li key={p.id} className="px-4 py-3.5">
                      <div className="flex items-center gap-2">
                        <Badge tone="slate">{p.mode}</Badge>
                        <span className="text-xs text-slate-400">
                          {fmtDT(p.created_at)}
                        </span>
                        <span className="ml-auto font-semibold tabular-nums text-violet-600 dark:text-violet-400">
                          {fmtNum(p.amount)}
                        </span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-slate-400">
                        <span>{p.branch_name ?? "—"}</span>
                        {p.note && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="truncate">{p.note}</span>
                          </>
                        )}
                        {p.created_by_name && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="truncate">
                              {p.created_by_name}
                            </span>
                          </>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>

                {/* Tablet / desktop: table */}
                <div className="hidden overflow-x-auto scroll-slim sm:block">
                  <table className="w-full min-w-[40rem] text-left text-sm">
                    <thead>
                      <tr className="border-b border-slate-200/80 bg-slate-50/60 text-xs uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                        <th className="px-5 py-3 font-semibold">Date</th>
                        <th className="px-4 py-3 font-semibold">Branch</th>
                        <th className="px-4 py-3 font-semibold">Note</th>
                        <th className="px-4 py-3 font-semibold">Mode</th>
                        <th className="px-4 py-3 text-right font-semibold">
                          Amount
                        </th>
                        <th className="px-5 py-3 font-semibold">Recorded by</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                      {data.prepayments.map((p) => (
                        <tr
                          key={p.id}
                          className="transition-colors hover:bg-slate-50/70 dark:hover:bg-white/[0.03]"
                        >
                          <td className="whitespace-nowrap px-5 py-3 tabular-nums text-slate-500 dark:text-slate-400">
                            {fmtDT(p.created_at)}
                          </td>
                          <td className="px-4 py-3 text-slate-500 dark:text-slate-400">
                            {p.branch_name ?? "—"}
                          </td>
                          <td className="max-w-56 truncate px-4 py-3">
                            {p.note || (
                              <span className="text-slate-300 dark:text-slate-600">
                                —
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            <Badge tone="slate">{p.mode}</Badge>
                          </td>
                          <td className="px-4 py-3 text-right font-semibold tabular-nums text-violet-600 dark:text-violet-400">
                            {fmtNum(p.amount)}
                          </td>
                          <td className="max-w-40 truncate px-5 py-3 text-slate-500 dark:text-slate-400">
                            {p.created_by_name ?? "—"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </Card>

          <div className="flex items-center gap-2 text-xs text-slate-400">
            <CreditCard className="h-3.5 w-3.5" />
            Click a receipt or payment to open it — pending balances can be
            collected there.
          </div>
        </div>
      )}

      <ReceiptDetailModal
        saleId={selected}
        onClose={() => setSelected(null)}
        onChanged={load}
      />
      <ClientPayModal
        open={payAllOpen}
        client={client}
        outstanding={creditOutstanding}
        onClose={() => setPayAllOpen(false)}
        onSaved={(amt) => {
          toast.success(
            `Payment of ${fmtNum(amt)} recorded across the client's credit receipts.`
          );
          load();
        }}
      />
    </DashboardLayout>
  );
}
