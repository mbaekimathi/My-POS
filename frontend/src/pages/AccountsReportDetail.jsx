import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Ban,
  CalendarDays,
  CreditCard,
  HandCoins,
  PackageOpen,
  PiggyBank,
  ShoppingCart,
  Timer,
  UserRound,
  Vault,
  Wallet,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import DashboardLayout from "../components/DashboardLayout";
import { PAYMENT_MODES } from "../components/DrawingModal";
import { Badge, Card, ErrorState, Spinner } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { accountsNav } from "../lib/accountsNav";
import { api, roleBase } from "../lib/api";
import { KIND_TONES, STATUS_LABELS, STATUS_TONES } from "./Receipts";

const fmtNum = (v) =>
  Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 });

const fmtTime = (v) =>
  new Date(v).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
  });

const fmtDate = (v) =>
  new Date(v).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
  });

const fmtD = (v) =>
  new Date(`${v}T00:00:00`).toLocaleDateString("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });

const thCls = "px-4 py-3 text-left";
const thRight = "px-4 py-3 text-right";
const theadCls =
  "border-b border-slate-200/80 bg-slate-50/60 text-[10px] font-bold uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]";
const tbodyCls = "divide-y divide-slate-100 dark:divide-white/5";
const cellCls = "px-4 py-3 text-slate-500 dark:text-slate-400";
const numCls = "px-4 py-3 text-right font-semibold tabular-nums";

const MODE_LABELS = Object.fromEntries(PAYMENT_MODES);

const fmtFloats = (f) => {
  const parts = Object.entries(f ?? {})
    .filter(([, v]) => Number(v))
    .map(([m, v]) => `${MODE_LABELS[m] ?? m} ${fmtNum(v)}`);
  return parts.length ? parts.join(" · ") : "—";
};

const FLOW_ROWS = [
  { key: "opening_float", label: "Opening float", sign: 1 },
  { key: "sales", label: "Sales collected", sign: 1 },
  { key: "credits", label: "Credit payments collected", sign: 1 },
  { key: "prepayments", label: "Customer prepayments collected", sign: 1 },
  { key: "returns", label: "Returns paid", sign: -1 },
  { key: "expenses", label: "Expenses paid", sign: -1 },
  { key: "banking", label: "Banking (Owner drawing)", sign: -1 },
];

function Cell({ value }) {
  return Number(value) ? (
    <span className="tabular-nums">{fmtNum(value)}</span>
  ) : (
    <span className="text-slate-300 dark:text-slate-600">—</span>
  );
}

function ReceiptLink({ to, children, cancelled }) {
  return (
    <Link
      to={to}
      className={`font-semibold hover:underline ${
        cancelled ? "text-rose-500 line-through" : ""
      }`}
    >
      {children}
    </Link>
  );
}

function Section({ icon: Icon, title, items, total, tone, children }) {
  return (
    <Card className="overflow-hidden p-0">
      <div className="flex items-center justify-between gap-3 border-b border-slate-200/80 px-5 py-4 dark:border-white/5">
        <div className="flex items-center gap-2.5">
          <span
            className={`flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br text-white shadow-sm ${tone}`}
          >
            <Icon className="h-4 w-4" />
          </span>
          <h3 className="font-display font-bold">{title}</h3>
          <Badge tone="slate">{items.length}</Badge>
        </div>
        {total != null && (
          <p className="font-display text-lg font-bold tabular-nums">
            {fmtNum(total)}
          </p>
        )}
      </div>
      {items.length === 0 ? (
        <p className="px-5 py-6 text-center text-sm text-slate-400 dark:text-slate-500">
          Nothing recorded under {title.toLowerCase()} this day.
        </p>
      ) : (
        <div className="overflow-x-auto scroll-slim">
          <table className="w-full min-w-[44rem] text-sm">{children}</table>
        </div>
      )}
    </Card>
  );
}

function PaymentRows({ items, base }) {
  return (
    <>
      <thead>
        <tr className={theadCls}>
          <th className={`${thCls} pl-5`}>Receipt</th>
          <th className={thCls}>Client</th>
          <th className={thCls}>Channel</th>
          <th className={thCls}>Receipt date</th>
          <th className={thCls}>Paid at</th>
          <th className={`${thRight} pr-5`}>Amount</th>
        </tr>
      </thead>
      <tbody className={tbodyCls}>
        {items.map((p) => (
          <tr key={p.id}>
            <td className="px-4 py-3 pl-5">
              <ReceiptLink
                to={`${base}/accounts/receipts/${p.sale}`}
                cancelled={p.sale_cancelled}
              >
                {p.receipt_no}
              </ReceiptLink>
              {p.sale_cancelled && (
                <Badge tone="rose" className="ml-2">
                  Cancelled
                </Badge>
              )}
            </td>
            <td className="px-4 py-3 font-medium">
              {p.client_name ?? "—"}
            </td>
            <td className={cellCls}>
              {MODE_LABELS[p.mode] ?? p.mode}
              {p.mpesa_code && (
                <span className="ml-1.5 text-xs text-slate-400">
                  {p.mpesa_code}
                </span>
              )}
            </td>
            <td className={`${cellCls} tabular-nums`}>
              {fmtDate(p.receipt_date)}
            </td>
            <td className={`${cellCls} tabular-nums`}>
              {fmtTime(p.created_at)}
            </td>
            <td className={`${numCls} pr-5`}>{fmtNum(p.amount)}</td>
          </tr>
        ))}
      </tbody>
    </>
  );
}

function PendingSaleRows({ items, base }) {
  return (
    <>
      <thead>
        <tr className={theadCls}>
          <th className={`${thCls} pl-5`}>Receipt</th>
          <th className={thCls}>Client</th>
          <th className={thCls}>Served by</th>
          <th className={thCls}>Time</th>
          <th className={thRight}>Total</th>
          <th className={thRight}>Paid</th>
          <th className={`${thRight} pr-5`}>Balance</th>
        </tr>
      </thead>
      <tbody className={tbodyCls}>
        {items.map((s) => (
          <tr key={s.id}>
            <td className="px-4 py-3 pl-5">
              <ReceiptLink to={`${base}/accounts/receipts/${s.id}`}>
                {s.receipt_no}
              </ReceiptLink>
            </td>
            <td className="px-4 py-3 font-medium">
              {s.client_name ?? "—"}
            </td>
            <td className={cellCls}>{s.served_by_name ?? "—"}</td>
            <td className={`${cellCls} tabular-nums`}>
              {fmtTime(s.created_at)}
            </td>
            <td className={`${numCls} text-slate-500 dark:text-slate-400`}>
              {fmtNum(s.total)}
            </td>
            <td className={`${numCls} text-emerald-600 dark:text-emerald-400`}>
              {fmtNum(s.amount_paid)}
            </td>
            <td className={`${numCls} pr-5 text-amber-600 dark:text-amber-400`}>
              {fmtNum(s.balance)}
            </td>
          </tr>
        ))}
      </tbody>
    </>
  );
}

function CreditRows({ items, base }) {
  return (
    <>
      <thead>
        <tr className={theadCls}>
          <th className={`${thCls} pl-5`}>Receipt</th>
          <th className={thCls}>Client</th>
          <th className={thCls}>Status</th>
          <th className={thCls}>Time</th>
          <th className={thRight}>Total</th>
          <th className={thRight}>Collected</th>
          <th className={`${thRight} pr-5`}>Balance</th>
        </tr>
      </thead>
      <tbody className={tbodyCls}>
        {items.map((s) => (
          <tr key={s.id}>
            <td className="px-4 py-3 pl-5">
              <ReceiptLink to={`${base}/accounts/receipts/${s.id}`}>
                {s.receipt_no}
              </ReceiptLink>
            </td>
            <td className="px-4 py-3 font-medium">
              {s.client_name ?? "—"}
            </td>
            <td className="px-4 py-3">
              <Badge tone={STATUS_TONES[s.payment_status] ?? "slate"}>
                {s.payment_status === "CONFIRMED"
                  ? "Cleared"
                  : STATUS_LABELS[s.payment_status] ?? s.payment_status}
              </Badge>
            </td>
            <td className={`${cellCls} tabular-nums`}>
              {fmtTime(s.created_at)}
            </td>
            <td className={`${numCls} text-slate-500 dark:text-slate-400`}>
              {fmtNum(s.total)}
            </td>
            <td className={`${numCls} text-emerald-600 dark:text-emerald-400`}>
              {fmtNum(s.amount_paid)}
            </td>
            <td className={`${numCls} pr-5 text-amber-600 dark:text-amber-400`}>
              {fmtNum(s.balance)}
            </td>
          </tr>
        ))}
      </tbody>
    </>
  );
}

export default function AccountsReportDetail() {
  const { user } = useAuth();
  const toast = useToast();
  const { date } = useParams();
  const [searchParams] = useSearchParams();
  const branch = searchParams.get("branch") || "";
  const base = roleBase(user);

  const nav = accountsNav(base);

  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setReport(
        await api(
          `/reports/daily/${date}/${branch ? `?branch=${branch}` : ""}`
        )
      );
      setLoadError(null);
    } catch (err) {
      setLoadError(err.message);
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [date, branch, toast]);

  useEffect(() => {
    load();
  }, [load]);

  const modes = report?.modes ?? [];
  const rows = report?.rows ?? {};
  const itemsTotal = report
    ? report.items_sold.reduce((t, i) => t + Number(i.amount), 0)
    : 0;

  return (
    <DashboardLayout nav={nav} title="Daily Report">
      <div className="mx-auto max-w-6xl">
        <div className="mb-6 flex items-start gap-3.5">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-600 to-violet-600 text-white shadow-md shadow-indigo-600/25">
            <CalendarDays className="h-5.5 w-5.5" />
          </span>
          <div>
            <h2 className="font-display text-xl font-bold sm:text-2xl">
              {fmtD(date)}
            </h2>
            <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
              Money flow for the day by channel, with the receipts behind
              every figure.
            </p>
          </div>
        </div>

        {loading ? (
          <div className="flex justify-center py-16">
            <Spinner />
          </div>
        ) : loadError && !report ? (
          <Card>
            <ErrorState message={loadError} onRetry={load} />
          </Card>
        ) : report ? (
          <div className="space-y-5">
            <Card className="overflow-hidden p-0">
              <div className="flex items-center gap-2.5 border-b border-slate-200/80 px-5 py-4 dark:border-white/5">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-indigo-600 to-violet-600 text-white shadow-sm">
                  <Vault className="h-4 w-4" />
                </span>
                <h3 className="font-display font-bold">Money flow</h3>
              </div>
              <div className="overflow-x-auto scroll-slim">
                <table className="w-full min-w-[52rem] text-sm">
                  <thead>
                    <tr className={theadCls}>
                      <th className={`${thCls} pl-5`}>Flow</th>
                      {modes.map((m) => (
                        <th key={m} className={thRight}>
                          {MODE_LABELS[m] ?? m}
                        </th>
                      ))}
                      <th className={thRight}>Pending receipts</th>
                      <th className={`${thRight} pr-5`}>Credits</th>
                    </tr>
                  </thead>
                  <tbody className={tbodyCls}>
                    {FLOW_ROWS.map(({ key, label, sign }) => (
                      <tr key={key}>
                        <td className="px-4 py-3 pl-5 font-semibold">
                          {label}
                        </td>
                        {modes.map((m) => (
                          <td
                            key={m}
                            className={`px-4 py-3 text-right ${
                              sign < 0
                                ? "text-rose-600 dark:text-rose-400"
                                : ""
                            }`}
                          >
                            {Number(rows[key]?.[m]) ? (
                              <span className="tabular-nums">
                                {sign < 0 ? "−" : ""}
                                {fmtNum(rows[key][m])}
                              </span>
                            ) : (
                              <span className="text-slate-300 dark:text-slate-600">
                                —
                              </span>
                            )}
                          </td>
                        ))}
                        <td className="px-4 py-3 text-right">
                          {key === "sales" ? (
                            <Cell value={report.pending_receipts} />
                          ) : (
                            <span className="text-slate-300 dark:text-slate-600">
                              —
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 pr-5 text-right">
                          {key === "credits" ? (
                            <Cell value={report.credit_balance} />
                          ) : (
                            <span className="text-slate-300 dark:text-slate-600">
                              —
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t-2 border-slate-200 bg-slate-50/60 dark:border-white/10 dark:bg-white/[0.03]">
                      <td className="px-4 py-3.5 pl-5 font-display font-bold">
                        Expected in till
                      </td>
                      {modes.map((m) => (
                        <td
                          key={m}
                          className="px-4 py-3.5 text-right font-display font-bold tabular-nums"
                        >
                          {fmtNum(rows.expected?.[m] ?? 0)}
                        </td>
                      ))}
                      <td className="px-4 py-3.5" />
                      <td className="px-4 py-3.5 pr-5" />
                    </tr>
                  </tfoot>
                </table>
              </div>
            </Card>

            <Section
              icon={PackageOpen}
              title="Items sold"
              tone="from-emerald-500 to-teal-600"
              items={report.items_sold}
              total={itemsTotal}
            >
              <thead>
                <tr className={theadCls}>
                  <th className={`${thCls} pl-5`}>Item</th>
                  <th className={thCls}>Unit</th>
                  <th className={thRight}>Qty sold</th>
                  <th className={`${thRight} pr-5`}>Amount</th>
                </tr>
              </thead>
              <tbody className={tbodyCls}>
                {report.items_sold.map((i) => (
                  <tr key={i.item}>
                    <td className="px-4 py-3 pl-5 font-semibold">
                      {i.item_name}
                    </td>
                    <td className={cellCls}>{i.unit_of_measure}</td>
                    <td className={`${numCls} text-slate-500 dark:text-slate-400`}>
                      {fmtNum(i.sold_qty)}
                    </td>
                    <td className={`${numCls} pr-5`}>{fmtNum(i.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </Section>

            <Section
              icon={ArrowDownToLine}
              title="Sales collected"
              tone="from-emerald-500 to-teal-600"
              items={report.sale_payments}
              total={modes.reduce(
                (t, m) => t + Number(rows.sales?.[m] ?? 0),
                0
              )}
            >
              <PaymentRows items={report.sale_payments} base={base} />
            </Section>

            <Section
              icon={Timer}
              title="Pending receipts"
              tone="from-amber-500 to-orange-600"
              items={report.pending_sale_receipts}
              total={report.pending_receipts}
            >
              <PendingSaleRows
                items={report.pending_sale_receipts}
                base={base}
              />
            </Section>

            <Section
              icon={CreditCard}
              title="Credit payments collected"
              tone="from-amber-500 to-orange-600"
              items={report.credit_payments}
              total={modes.reduce(
                (t, m) => t + Number(rows.credits?.[m] ?? 0),
                0
              )}
            >
              <PaymentRows items={report.credit_payments} base={base} />
            </Section>

            <Section
              icon={ShoppingCart}
              title="Credits issued this day"
              tone="from-violet-500 to-purple-600"
              items={report.credit_receipts}
              total={report.credit_balance}
            >
              <CreditRows items={report.credit_receipts} base={base} />
            </Section>

            <Section
              icon={Ban}
              title="Returns paid (cancelled receipts)"
              tone="from-rose-500 to-pink-600"
              items={report.returns}
              total={report.returns.reduce(
                (t, s) => t + Number(s.amount_paid),
                0
              )}
            >
              <thead>
                <tr className={theadCls}>
                  <th className={`${thCls} pl-5`}>Receipt</th>
                  <th className={thCls}>Type</th>
                  <th className={thCls}>Client</th>
                  <th className={thCls}>Cancelled by</th>
                  <th className={thCls}>Cancelled at</th>
                  <th className={`${thRight} pr-5`}>Returned</th>
                </tr>
              </thead>
              <tbody className={tbodyCls}>
                {report.returns.map((s) => (
                  <tr key={s.id}>
                    <td className="px-4 py-3 pl-5">
                      <ReceiptLink
                        to={`${base}/accounts/receipts/${s.id}`}
                        cancelled
                      >
                        {s.receipt_no}
                      </ReceiptLink>
                    </td>
                    <td className="px-4 py-3">
                      <Badge tone={KIND_TONES[s.kind] ?? "slate"}>
                        {s.kind}
                      </Badge>
                    </td>
                    <td className="px-4 py-3 font-medium">
                      {s.client_name ?? "—"}
                    </td>
                    <td className={cellCls}>
                      {s.cancelled_by_name ?? "—"}
                    </td>
                    <td className={`${cellCls} tabular-nums`}>
                      {fmtTime(s.cancelled_at)}
                    </td>
                    <td className={`${numCls} pr-5 text-rose-600 dark:text-rose-400`}>
                      {fmtNum(s.amount_paid)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </Section>

            <Section
              icon={HandCoins}
              title="Customer prepayments"
              tone="from-cyan-500 to-sky-600"
              items={report.prepayments}
              total={modes.reduce(
                (t, m) => t + Number(rows.prepayments?.[m] ?? 0),
                0
              )}
            >
              <thead>
                <tr className={theadCls}>
                  <th className={`${thCls} pl-5`}>Client</th>
                  <th className={thCls}>Phone</th>
                  <th className={thCls}>Branch</th>
                  <th className={thCls}>Channel</th>
                  <th className={thCls}>Note</th>
                  <th className={thCls}>Time</th>
                  <th className={`${thRight} pr-5`}>Amount</th>
                </tr>
              </thead>
              <tbody className={tbodyCls}>
                {report.prepayments.map((p) => (
                  <tr key={p.id}>
                    <td className="px-4 py-3 pl-5 font-semibold">
                      {p.client_name}
                    </td>
                    <td className={cellCls}>{p.client_phone}</td>
                    <td className={cellCls}>{p.branch_name ?? "—"}</td>
                    <td className={cellCls}>
                      {MODE_LABELS[p.mode] ?? p.mode}
                    </td>
                    <td className={`${cellCls} max-w-44 text-xs`}>
                      {p.note || "—"}
                    </td>
                    <td className={`${cellCls} tabular-nums`}>
                      {fmtTime(p.created_at)}
                    </td>
                    <td className={`${numCls} pr-5`}>{fmtNum(p.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </Section>

            <Section
              icon={Wallet}
              title="Expenses paid"
              tone="from-rose-500 to-pink-600"
              items={report.expenses}
              total={modes.reduce(
                (t, m) => t + Number(rows.expenses?.[m] ?? 0),
                0
              )}
            >
              <thead>
                <tr className={theadCls}>
                  <th className={`${thCls} pl-5`}>Supplier</th>
                  <th className={thCls}>Branch</th>
                  <th className={thCls}>Description</th>
                  <th className={thCls}>Channel</th>
                  <th className={thCls}>Recorded by</th>
                  <th className={thCls}>Time</th>
                  <th className={`${thRight} pr-5`}>Amount</th>
                </tr>
              </thead>
              <tbody className={tbodyCls}>
                {report.expenses.map((e) => (
                  <tr key={e.id}>
                    <td className="px-4 py-3 pl-5 font-semibold">
                      {e.supplier_name}
                    </td>
                    <td className={cellCls}>{e.branch_name ?? "—"}</td>
                    <td className={`${cellCls} max-w-44 text-xs`}>
                      {e.description || "—"}
                    </td>
                    <td className={cellCls}>
                      {MODE_LABELS[e.mode] ?? e.mode}
                    </td>
                    <td className={cellCls}>{e.created_by_name ?? "—"}</td>
                    <td className={`${cellCls} tabular-nums`}>
                      {fmtTime(e.created_at)}
                    </td>
                    <td className={`${numCls} pr-5`}>{fmtNum(e.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </Section>

            <Section
              icon={ArrowUpFromLine}
              title="Banking & owner drawings"
              tone="from-indigo-500 to-blue-600"
              items={report.drawings}
              total={modes.reduce(
                (t, m) => t + Number(rows.banking?.[m] ?? 0),
                0
              )}
            >
              <thead>
                <tr className={theadCls}>
                  <th className={`${thCls} pl-5`}>Type</th>
                  <th className={thCls}>Branch</th>
                  <th className={thCls}>Channel</th>
                  <th className={thCls}>Note</th>
                  <th className={thCls}>Time</th>
                  <th className={thRight}>Amount</th>
                  <th className={thRight}>Txn cost</th>
                  <th className={`${thRight} pr-5`}>Total out</th>
                </tr>
              </thead>
              <tbody className={tbodyCls}>
                {report.drawings.map((d) => (
                  <tr key={d.id}>
                    <td className="px-4 py-3 pl-5 font-semibold">
                      {d.kind === "OWNER_DRAWING" ? "Owner drawing" : "Banking"}
                    </td>
                    <td className={cellCls}>{d.branch_name ?? "—"}</td>
                    <td className={cellCls}>
                      {MODE_LABELS[d.mode] ?? d.mode}
                    </td>
                    <td className={`${cellCls} max-w-44 text-xs`}>
                      {d.note || "—"}
                    </td>
                    <td className={`${cellCls} tabular-nums`}>
                      {fmtTime(d.created_at)}
                    </td>
                    <td className={`${numCls} text-slate-500 dark:text-slate-400`}>
                      {fmtNum(d.amount)}
                    </td>
                    <td className={`${numCls} text-slate-500 dark:text-slate-400`}>
                      {Number(d.transaction_cost)
                        ? fmtNum(d.transaction_cost)
                        : "—"}
                    </td>
                    <td className={`${numCls} pr-5 text-rose-600 dark:text-rose-400`}>
                      {fmtNum(d.total_deducted)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </Section>

            <Section
              icon={Vault}
              title="Till sessions opened"
              tone="from-slate-500 to-slate-600"
              items={report.till_sessions}
            >
              <thead>
                <tr className={theadCls}>
                  <th className={`${thCls} pl-5`}>Branch</th>
                  <th className={thCls}>Status</th>
                  <th className={thCls}>Float channels</th>
                  <th className={thCls}>Opened by</th>
                  <th className={thCls}>Opened at</th>
                  <th className={`${thRight} pr-5`}>Float</th>
                </tr>
              </thead>
              <tbody className={tbodyCls}>
                {report.till_sessions.map((s) => (
                  <tr key={s.id}>
                    <td className="px-4 py-3 pl-5 font-semibold">
                      {s.branch_name ?? "GENERAL"}
                    </td>
                    <td className="px-4 py-3">
                      <Badge tone={s.is_open ? "emerald" : "slate"}>
                        {s.is_open ? "OPEN" : "CLOSED"}
                      </Badge>
                    </td>
                    <td className={cellCls}>
                      {fmtFloats(s.floats)}
                    </td>
                    <td className={cellCls}>{s.opened_by_name ?? "—"}</td>
                    <td className={`${cellCls} tabular-nums`}>
                      {fmtTime(s.opened_at)}
                    </td>
                    <td className={`${numCls} pr-5`}>
                      {fmtNum(s.opening_float)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </Section>

            <Section
              icon={UserRound}
              title="Employee sales performance"
              tone="from-indigo-500 to-violet-600"
              items={report.employees}
              total={report.employees.reduce(
                (t, e) => t + Number(e.sales_total),
                0
              )}
            >
              <thead>
                <tr className={theadCls}>
                  <th className={`${thCls} pl-5`}>Employee</th>
                  <th className={thRight}>Receipts</th>
                  <th className={thRight}>Items sold</th>
                  <th className={`${thRight} pr-5`}>Sales value</th>
                </tr>
              </thead>
              <tbody className={tbodyCls}>
                {report.employees.map((e) => (
                  <tr key={e.name}>
                    <td className="px-4 py-3 pl-5 font-semibold">
                      {e.name}
                    </td>
                    <td className={`${numCls} text-slate-500 dark:text-slate-400`}>
                      {e.receipts}
                    </td>
                    <td className={`${numCls} text-slate-500 dark:text-slate-400`}>
                      {fmtNum(e.items_qty)}
                    </td>
                    <td className={`${numCls} pr-5`}>
                      {fmtNum(e.sales_total)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </Section>
          </div>
        ) : null}
      </div>

    </DashboardLayout>
  );
}
