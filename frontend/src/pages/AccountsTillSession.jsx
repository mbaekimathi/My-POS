import { ArrowLeft, Printer, Vault } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import DashboardLayout from "../components/DashboardLayout";
import DateFilter from "../components/DateFilter";
import { iso, useDateRange, withRange } from "../lib/dateRange";
import { printPdf } from "../lib/pdf";
import DrawingModal, { PAYMENT_MODES } from "../components/DrawingModal";
import ExpenseModal from "../components/ExpenseModal";
import PrepaymentModal from "../components/PrepaymentModal";
import TillCloseModal from "../components/TillCloseModal";
import {
  Badge,
  Button,
  Card,
  ErrorState,
  Spinner,
} from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { tillActionsNav } from "../lib/accountsNav";
import { api, roleBase } from "../lib/api";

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

const fmtTime = (v) =>
  new Date(v).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
  });

const MODE_LABELS = Object.fromEntries(PAYMENT_MODES);

const fmtFloats = (f) => {
  const parts = Object.entries(f ?? {})
    .filter(([, v]) => Number(v))
    .map(([m, v]) => `${MODE_LABELS[m] ?? m} ${fmtNum(v)}`);
  return parts.length ? parts.join(" · ") : "—";
};

const TYPE_TONES = {
  SALES: "emerald",
  PENDING: "amber",
  CREDITS: "amber",
  PREPAYMENT: "indigo",
  EXPENSE: "rose",
  DRAWING: "rose",
  RETURN: "rose",
};

const MONEY_IN = [
  ["sales", "Sales collected", 1],
  ["credits", "Credit payments collected", 1],
  ["pending_collected", "Earlier receipts collected", 1],
  ["prepayments", "Prepayments collected", 1],
];

const MONEY_OUT = [
  ["returns", "Returns paid", -1],
  ["expenses", "Expenses paid", -1],
  ["banking", "Banking (Owner drawing)", -1],
];

const INFO_ROWS = [
  ["sales_all", "Sales (all: credits + sales + gifts)"],
  ["credits_sold", "Credits sold"],
  ["gifts", "Gifts"],
];

const thCls = "px-4 py-3 text-left";
const thRight = "px-4 py-3 text-right";

function SectionCard({ title, count, action, children }) {
  return (
    <Card className="overflow-hidden p-0">
      <div className="flex items-center justify-between gap-3 border-b border-slate-200/80 px-5 py-4 dark:border-white/5">
        <h3 className="font-display font-bold">{title}</h3>
        {action ?? (count != null && <Badge tone="slate">{count}</Badge>)}
      </div>
      {children}
    </Card>
  );
}

function MoneyCell({ value, sign }) {
  return Number(value) ? (
    <span
      className={`tabular-nums ${
        sign < 0 ? "text-rose-600 dark:text-rose-400" : ""
      }`}
    >
      {sign < 0 ? "−" : ""}
      {fmtNum(value)}
    </span>
  ) : (
    <span className="text-slate-300 dark:text-slate-600">—</span>
  );
}

export default function AccountsTillSession() {
  const { user } = useAuth();
  const toast = useToast();
  const { id } = useParams();
  const base = roleBase(user);

  const { range, onRange } = useDateRange();
  const [modal, setModal] = useState(null);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [closeOpen, setCloseOpen] = useState(false);
  const [flowView, setFlowView] = useState("expected");
  const [busy, setBusy] = useState(null);

  const run = (key, fn, messages = {}) => async () => {
    setBusy(key);
    try {
      const msg = messages[await fn()];
      if (msg) toast.success(msg);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = withRange(range).toString();
      setData(await api(`/till/sessions/${id}/${qs ? `?${qs}` : ""}`));
      setError(null);
    } catch (err) {
      setError(err.message);
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [id, range, toast]);

  useEffect(() => {
    load();
  }, [load]);

  const session = data?.session;
  // Daily report for the day the till was closed.
  const reportDate = session?.closed_at
    ? iso(new Date(session.closed_at))
    : null;
  const report = reportDate
    ? {
        path: `/reports/daily/${reportDate}/pdf/${
          session.branch ? `?branch=${session.branch}` : ""
        }`,
        file: `daily-report-${reportDate}.pdf`,
      }
    : null;
  const hasCounts =
    session?.closing_counts &&
    Object.keys(session.closing_counts).length > 0;
  const modes = data?.modes ?? [];
  const rows = data?.rows ?? {};
  const info = data?.info ?? {};
  const rowTotal = (key) =>
    modes.reduce((s, m) => s + Number(rows[key]?.[m] ?? 0), 0);

  const groupRow = (label) => (
    <tr key={`group-${label}`}>
      <td
        colSpan={modes.length + 2}
        className="px-4 pb-1 pl-5 pt-4 text-[10px] font-bold uppercase tracking-widest text-slate-400 dark:text-slate-500"
      >
        {label}
      </td>
    </tr>
  );

  const moneyRow = ([key, label, sign]) => (
    <tr key={key}>
      <td className="px-4 py-2 pl-5 font-medium">{label}</td>
      {modes.map((m) => (
        <td key={m} className="px-4 py-2 text-right">
          <MoneyCell value={rows[key]?.[m]} sign={sign} />
        </td>
      ))}
      <td className="px-4 py-2 pr-5 text-right font-semibold tabular-nums">
        <span
          className={
            sign < 0 && rowTotal(key)
              ? "text-rose-600 dark:text-rose-400"
              : ""
          }
        >
          {sign < 0 && rowTotal(key) ? "−" : ""}
          {fmtNum(rowTotal(key))}
        </span>
      </td>
    </tr>
  );

  const mGroup = (label) => (
    <li
      key={`m-${label}`}
      className="bg-slate-50/60 px-5 pb-1.5 pt-3 text-[10px] font-bold uppercase tracking-widest text-slate-400 dark:bg-white/[0.02] dark:text-slate-500"
    >
      {label}
    </li>
  );

  const mFlowRow = ([key, label, sign]) => {
    const parts = modes
      .map((m) => [m, Number(rows[key]?.[m] ?? 0)])
      .filter(([, v]) => v);
    const total = rowTotal(key);
    return (
      <li key={key} className="px-5 py-3">
        <div className="flex items-baseline justify-between gap-3">
          <p className="text-sm font-medium">{label}</p>
          <p
            className={`font-semibold tabular-nums ${
              sign < 0 && total ? "text-rose-600 dark:text-rose-400" : ""
            }`}
          >
            {sign < 0 && total ? "−" : ""}
            {fmtNum(total)}
          </p>
        </div>
        {parts.length > 0 && (
          <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-slate-400">
            {parts.map(([m, v]) => (
              <span key={m}>
                {MODE_LABELS[m] ?? m}{" "}
                <span
                  className={
                    sign < 0
                      ? "text-rose-500 dark:text-rose-400"
                      : "font-medium text-slate-500 dark:text-slate-300"
                  }
                >
                  {sign < 0 ? "−" : ""}
                  {fmtNum(v)}
                </span>
              </span>
            ))}
          </p>
        )}
      </li>
    );
  };

  const mInfoRow = (key, label, valueClass = "") => (
    <li
      key={key}
      className="flex items-baseline justify-between gap-3 px-5 py-3"
    >
      <p className="text-sm font-medium">{label}</p>
      <p className={`font-semibold tabular-nums ${valueClass}`}>
        {fmtNum(info[key] ?? 0)}
      </p>
    </li>
  );

  const issued = Number(info.sales_all ?? 0) - Number(info.gifts ?? 0);
  const collectedOwed =
    rowTotal("sales") +
    rowTotal("credits") +
    Number(info.pending_receipts ?? 0) +
    Number(info.credits_balance ?? 0);
  const checkDiff = issued - collectedOwed;

  const checkCell =
    Math.abs(checkDiff) < 0.005 ? (
      <span className="font-semibold text-emerald-600 dark:text-emerald-400">
        ✓ ties out
      </span>
    ) : checkDiff > 0 ? (
      <span className="font-semibold text-amber-600 dark:text-amber-400">
        +{fmtNum(checkDiff)} collected after close
      </span>
    ) : (
      <span className="font-semibold text-rose-600 dark:text-rose-400">
        {fmtNum(checkDiff)} gap
      </span>
    );

  const nav = tillActionsNav({
    onExpense: () => setModal("expense"),
    onPrepayment: () => setModal("prepayment"),
    onDrawing: () => setModal("drawing"),
    locked: !session?.is_open,
  });
  const saved = (kind) => () => {
    toast.success(
      kind === "expense"
        ? "Expense recorded."
        : kind === "drawing"
          ? "Drawing registered."
          : "Prepayment recorded."
    );
    load();
  };

  return (
    <DashboardLayout nav={nav} title="Till session">
      <div className="mx-auto max-w-6xl">
        <div className="mb-6 flex flex-wrap items-center gap-3.5">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-600 to-violet-600 text-white shadow-md shadow-indigo-600/25">
            <Vault className="h-5.5 w-5.5" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="font-display text-xl font-bold sm:text-2xl">
                {session ? (session.branch_name ?? "GENERAL") : "Till"}
              </h2>
              {session && (
                <Badge tone={session.is_open ? "emerald" : "slate"}>
                  {session.is_open ? "OPEN" : "CLOSED"}
                </Badge>
              )}
            </div>
            {session && (
              <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
                Opened {fmtDT(session.opened_at)}
                {session.opened_by_name ? ` · ${session.opened_by_name}` : ""}
                {session.closed_at &&
                  ` — Closed ${fmtDT(session.closed_at)}${
                    session.closed_by_name
                      ? ` · ${session.closed_by_name}`
                      : ""
                  }`}
                {" · "}Float: {fmtFloats(session.floats)}
                {" · "}Covers{" "}
                {data.window_start
                  ? `activity since ${fmtDT(data.window_start)}`
                  : "all earlier activity"}
                {data.opening_variance != null && (
                  <>
                    {" · "}Opening variance{" "}
                    <span
                      className={`font-semibold tabular-nums ${
                        Number(data.opening_variance) > 0
                          ? "text-emerald-600 dark:text-emerald-400"
                          : Number(data.opening_variance) < 0
                            ? "text-rose-600 dark:text-rose-400"
                            : ""
                      }`}
                    >
                      {Number(data.opening_variance) > 0 ? "+" : ""}
                      {fmtNum(data.opening_variance)}
                    </span>
                  </>
                )}
                {session.variance_reason && ` (${session.variance_reason})`}
              </p>
            )}
          </div>
          {session?.is_open ? (
            <Button
              variant="danger"
              size="sm"
              onClick={() => setCloseOpen(true)}
            >
              Close till
            </Button>
          ) : (
            session &&
            report && (
              <Button
                variant="secondary"
                size="sm"
                loading={busy === "print"}
                onClick={run(
                  "print",
                  () => printPdf(report.path, report.file),
                  {
                    printed: "Report sent to the printer.",
                    shared:
                      "Use the share sheet to print or save the report.",
                    downloaded:
                      "Printing isn't available on this browser — the PDF was downloaded instead.",
                  }
                )}
              >
                <Printer className="h-4 w-4" />
                Print report
              </Button>
            )
          )}
          <Link to={`${base}/accounts/till`}>
            <Button variant="secondary" size="sm">
              <ArrowLeft className="h-4 w-4" />
              Back to till
            </Button>
          </Link>
        </div>

        <DateFilter onChange={onRange} className="mb-5" />

        {loading && !data ? (
          <div className="flex justify-center py-16">
            <Spinner />
          </div>
        ) : error && !data ? (
          <Card>
            <ErrorState message={error} onRetry={load} />
          </Card>
        ) : data ? (
          <div className="space-y-5">
            <SectionCard
              title="Money flow"
              action={
                <div className="flex rounded-xl bg-slate-100 p-0.5 text-xs font-semibold dark:bg-white/5">
                  {[
                    ["expected", "Collected + expected"],
                    ["actual", "Collected only"],
                  ].map(([v, label]) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => setFlowView(v)}
                      className={`rounded-lg px-3 py-1.5 transition-all ${
                        flowView === v
                          ? "bg-white text-indigo-600 shadow-sm dark:bg-white/10 dark:text-indigo-300"
                          : "text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              }
            >
              {/* Mobile: stacked flow rows — no sideways scroll */}
              <ul className="divide-y divide-slate-100 sm:hidden dark:divide-white/5">
                {mFlowRow(["opening_float", "Opening float", 1])}
                {mGroup("Money collected")}
                {MONEY_IN.map(mFlowRow)}
                {mGroup("Money out")}
                {MONEY_OUT.map(mFlowRow)}
                <li className="border-t-2 border-slate-200 bg-slate-50/60 px-5 py-3 dark:border-white/10 dark:bg-white/[0.03]">
                  <div className="flex items-baseline justify-between gap-3">
                    <p className="font-display font-bold">Expected in till</p>
                    <p className="font-display font-bold tabular-nums">
                      {fmtNum(rowTotal("expected"))}
                    </p>
                  </div>
                  <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-slate-400">
                    {modes.map((m) => (
                      <span key={m}>
                        {MODE_LABELS[m] ?? m}{" "}
                        <span className="font-semibold text-slate-600 dark:text-slate-300">
                          {fmtNum(rows.expected?.[m] ?? 0)}
                        </span>
                      </span>
                    ))}
                  </p>
                </li>
                {flowView === "expected" && (
                  <>
                    {mGroup("Still to collect — expected money")}
                    {mInfoRow(
                      "pending_receipts",
                      "Pending receipts",
                      "text-amber-600 dark:text-amber-400"
                    )}
                    {mInfoRow(
                      "credits_balance",
                      "Credits outstanding",
                      "text-amber-600 dark:text-amber-400"
                    )}
                    <li className="flex items-baseline justify-between gap-3 border-t border-slate-200 bg-amber-50/60 px-5 py-3 dark:border-white/10 dark:bg-amber-500/5">
                      <p className="font-display font-bold">
                        Projected in till
                      </p>
                      <p className="font-display font-bold tabular-nums">
                        {fmtNum(
                          rowTotal("expected") +
                            Number(info.pending_receipts ?? 0) +
                            Number(info.credits_balance ?? 0)
                        )}
                      </p>
                    </li>
                    {mGroup("Issued while open — no money")}
                    {INFO_ROWS.map(([key, label]) => mInfoRow(key, label))}
                    <li className="flex items-baseline justify-between gap-3 px-5 py-3">
                      <p className="text-sm font-medium">
                        Check — issued = collected + owed
                      </p>
                      <p className="tabular-nums">{checkCell}</p>
                    </li>
                  </>
                )}
                {hasCounts && (
                  <>
                    <li className="px-5 py-3">
                      <div className="flex items-baseline justify-between gap-3">
                        <p className="text-sm font-medium">Counted at close</p>
                        <p className="font-semibold tabular-nums">
                          {fmtNum(
                            Object.values(session.closing_counts).reduce(
                              (s, v) => s + Number(v),
                              0
                            )
                          )}
                        </p>
                      </div>
                      <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-slate-400">
                        {modes.map(
                          (m) =>
                            session.closing_counts[m] != null && (
                              <span key={m}>
                                {MODE_LABELS[m] ?? m}{" "}
                                {fmtNum(session.closing_counts[m])}
                              </span>
                            )
                        )}
                      </p>
                    </li>
                    <li className="px-5 py-3">
                      <div className="flex items-baseline justify-between gap-3">
                        <p className="text-sm font-medium">Variance</p>
                        <p
                          className={`font-display font-bold tabular-nums ${
                            Number(session.variance) > 0
                              ? "text-emerald-600 dark:text-emerald-400"
                              : Number(session.variance) < 0
                                ? "text-rose-600 dark:text-rose-400"
                                : ""
                          }`}
                        >
                          {Number(session.variance) > 0 ? "+" : ""}
                          {fmtNum(session.variance ?? 0)}
                        </p>
                      </div>
                      <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-slate-400">
                        {modes.map((m) => {
                          const v =
                            session.closing_counts[m] != null
                              ? Number(session.closing_counts[m]) -
                                Number(rows.expected?.[m] ?? 0)
                              : null;
                          return (
                            v != null && (
                              <span
                                key={m}
                                className={
                                  v > 0
                                    ? "text-emerald-600 dark:text-emerald-400"
                                    : v < 0
                                      ? "text-rose-600 dark:text-rose-400"
                                      : ""
                                }
                              >
                                {MODE_LABELS[m] ?? m} {v > 0 ? "+" : ""}
                                {fmtNum(v)}
                              </span>
                            )
                          );
                        })}
                      </p>
                    </li>
                  </>
                )}
              </ul>

              {/* Tablet / desktop: matrix table */}
              <div className="hidden overflow-x-auto scroll-slim sm:block">
                <table className="w-full min-w-[40rem] text-sm">
                  <thead>
                    <tr className="border-b border-slate-200/80 bg-slate-50/60 text-left text-[10px] font-bold uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                      <th className="px-4 py-2.5 pl-5">Flow</th>
                      {modes.map((m) => (
                        <th key={m} className="px-4 py-2.5 text-right">
                          {MODE_LABELS[m] ?? m}
                        </th>
                      ))}
                      <th className="px-4 py-2.5 pr-5 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                    <tr>
                      <td className="px-4 py-2 pl-5 font-medium">
                        Opening float
                      </td>
                      {modes.map((m) => (
                        <td key={m} className="px-4 py-2 text-right">
                          <MoneyCell
                            value={rows.opening_float?.[m]}
                            sign={1}
                          />
                        </td>
                      ))}
                      <td className="px-4 py-2 pr-5 text-right font-semibold tabular-nums">
                        {fmtNum(rowTotal("opening_float"))}
                      </td>
                    </tr>
                    {groupRow("Money collected")}
                    {MONEY_IN.map(moneyRow)}
                    {groupRow("Money out")}
                    {MONEY_OUT.map(moneyRow)}
                    <tr className="border-t-2 border-slate-200 bg-slate-50/60 dark:border-white/10 dark:bg-white/[0.03]">
                      <td className="px-4 py-2.5 pl-5 font-display font-bold">
                        Expected in till
                      </td>
                      {modes.map((m) => (
                        <td
                          key={m}
                          className="px-4 py-2.5 text-right font-display font-bold tabular-nums"
                        >
                          {fmtNum(rows.expected?.[m] ?? 0)}
                        </td>
                      ))}
                      <td className="px-4 py-2.5 pr-5 text-right font-display font-bold tabular-nums">
                        {fmtNum(rowTotal("expected"))}
                      </td>
                    </tr>
                    {flowView === "expected" && (
                      <>
                        {groupRow("Still to collect — expected money")}
                        <tr>
                          <td className="px-4 py-2 pl-5 font-medium">
                            Pending receipts
                          </td>
                          {modes.map((m) => (
                            <td
                              key={m}
                              className="px-4 py-2 text-right text-slate-300 dark:text-slate-600"
                            >
                              —
                            </td>
                          ))}
                          <td className="px-4 py-2 pr-5 text-right font-semibold tabular-nums text-amber-600 dark:text-amber-400">
                            {fmtNum(info.pending_receipts ?? 0)}
                          </td>
                        </tr>
                        <tr>
                          <td className="px-4 py-2 pl-5 font-medium">
                            Credits outstanding
                          </td>
                          {modes.map((m) => (
                            <td
                              key={m}
                              className="px-4 py-2 text-right text-slate-300 dark:text-slate-600"
                            >
                              —
                            </td>
                          ))}
                          <td className="px-4 py-2 pr-5 text-right font-semibold tabular-nums text-amber-600 dark:text-amber-400">
                            {fmtNum(info.credits_balance ?? 0)}
                          </td>
                        </tr>
                        <tr className="border-t border-slate-200 bg-amber-50/60 dark:border-white/10 dark:bg-amber-500/5">
                          <td className="px-4 py-2.5 pl-5 font-display font-bold">
                            Projected in till
                          </td>
                          {modes.map((m) => (
                            <td
                              key={m}
                              className="px-4 py-2.5 text-right text-slate-300 dark:text-slate-600"
                            >
                              —
                            </td>
                          ))}
                          <td className="px-4 py-2.5 pr-5 text-right font-display font-bold tabular-nums">
                            {fmtNum(
                              rowTotal("expected") +
                                Number(info.pending_receipts ?? 0) +
                                Number(info.credits_balance ?? 0)
                            )}
                          </td>
                        </tr>
                        {groupRow("Issued while open — no money")}
                        {INFO_ROWS.map(([key, label]) => (
                          <tr key={key}>
                            <td className="px-4 py-2 pl-5 font-medium">
                              {label}
                            </td>
                            {modes.map((m) => (
                              <td
                                key={m}
                                className="px-4 py-2 text-right text-slate-300 dark:text-slate-600"
                              >
                                —
                              </td>
                            ))}
                            <td className="px-4 py-2 pr-5 text-right font-semibold tabular-nums">
                              {fmtNum(info[key] ?? 0)}
                            </td>
                          </tr>
                        ))}
                        <tr>
                          <td className="px-4 py-2.5 pl-5 font-medium">
                            Check — issued = collected + owed
                          </td>
                          {modes.map((m) => (
                            <td
                              key={m}
                              className="px-4 py-2.5 text-right text-slate-300 dark:text-slate-600"
                            >
                              —
                            </td>
                          ))}
                          <td className="px-4 py-2.5 pr-5 text-right tabular-nums">
                            {checkCell}
                          </td>
                        </tr>
                      </>
                    )}
                    {hasCounts && (
                      <>
                        <tr>
                          <td className="px-4 py-2 pl-5 font-medium">
                            Counted at close
                          </td>
                          {modes.map((m) => (
                            <td
                              key={m}
                              className="px-4 py-2 text-right tabular-nums"
                            >
                              {session.closing_counts[m] != null ? (
                                fmtNum(session.closing_counts[m])
                              ) : (
                                <span className="text-slate-300 dark:text-slate-600">
                                  —
                                </span>
                              )}
                            </td>
                          ))}
                          <td className="px-4 py-2 pr-5 text-right font-semibold tabular-nums">
                            {fmtNum(
                              Object.values(session.closing_counts).reduce(
                                (s, v) => s + Number(v),
                                0
                              )
                            )}
                          </td>
                        </tr>
                        <tr>
                          <td className="px-4 py-2 pl-5 font-medium">
                            Variance
                          </td>
                          {modes.map((m) => {
                            const v =
                              session.closing_counts[m] != null
                                ? Number(session.closing_counts[m]) -
                                  Number(rows.expected?.[m] ?? 0)
                                : null;
                            return (
                              <td
                                key={m}
                                className={`px-4 py-2 text-right font-semibold tabular-nums ${
                                  v == null
                                    ? ""
                                    : v > 0
                                      ? "text-emerald-600 dark:text-emerald-400"
                                      : v < 0
                                        ? "text-rose-600 dark:text-rose-400"
                                        : "text-slate-500 dark:text-slate-400"
                                }`}
                              >
                                {v == null ? (
                                  <span className="text-slate-300 dark:text-slate-600">
                                    —
                                  </span>
                                ) : (
                                  <>
                                    {v > 0 ? "+" : ""}
                                    {fmtNum(v)}
                                  </>
                                )}
                              </td>
                            );
                          })}
                          <td
                            className={`px-4 py-2 pr-5 text-right font-display font-bold tabular-nums ${
                              Number(session.variance) > 0
                                ? "text-emerald-600 dark:text-emerald-400"
                                : Number(session.variance) < 0
                                  ? "text-rose-600 dark:text-rose-400"
                                  : ""
                            }`}
                          >
                            {Number(session.variance) > 0 ? "+" : ""}
                            {fmtNum(session.variance ?? 0)}
                          </td>
                        </tr>
                      </>
                    )}
                  </tbody>
                </table>
              </div>
            </SectionCard>

            <SectionCard
              title="Transactions"
              count={data.transactions.length}
            >
              {data.transactions.length === 0 ? (
                <p className="px-5 py-6 text-center text-sm text-slate-400 dark:text-slate-500">
                  No transactions recorded while this till was open.
                </p>
              ) : (
                <>
                  {/* Mobile: compact cards — fits the screen, no sideways scroll */}
                  <ul className="divide-y divide-slate-100 sm:hidden dark:divide-white/5">
                    {data.transactions.map((t, i) => (
                      <li key={`${t.type}-${i}`} className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <Badge tone={TYPE_TONES[t.type] ?? "slate"}>
                            {t.label}
                          </Badge>
                          {t.carried && (
                            <Badge tone="amber">carried</Badge>
                          )}
                          <span
                            className={`ml-auto font-semibold tabular-nums ${
                              t.sign < 0
                                ? "text-rose-600 dark:text-rose-400"
                                : ""
                            }`}
                          >
                            {t.sign < 0 ? "−" : ""}
                            {fmtNum(t.amount)}
                          </span>
                        </div>
                        <p className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-slate-400">
                          <span>{fmtTime(t.created_at)}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-medium text-slate-500 dark:text-slate-400">
                            {t.ref}
                            {t.detail && ` ${t.detail}`}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{MODE_LABELS[t.mode] ?? t.mode}</span>
                        </p>
                      </li>
                    ))}
                  </ul>

                  {/* Tablet / desktop: table */}
                  <div className="hidden overflow-x-auto scroll-slim sm:block">
                    <table className="w-full min-w-[36rem] text-sm">
                      <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                        {data.transactions.map((t, i) => (
                          <tr key={`${t.type}-${i}`}>
                            <td className="px-4 py-2.5 pl-5 tabular-nums text-slate-400">
                              {fmtTime(t.created_at)}
                            </td>
                            <td className="px-4 py-2.5">
                              <Badge tone={TYPE_TONES[t.type] ?? "slate"}>
                                {t.label}
                              </Badge>
                              {t.carried && (
                                <Badge tone="amber" className="ml-1.5">
                                  carried
                                </Badge>
                              )}
                            </td>
                            <td className="px-4 py-2.5 font-medium">
                              {t.ref}
                              {t.detail && (
                                <span className="ml-1.5 text-xs font-normal text-slate-400">
                                  {t.detail}
                                </span>
                              )}
                            </td>
                            <td className="px-4 py-2.5 text-slate-500 dark:text-slate-400">
                              {MODE_LABELS[t.mode] ?? t.mode}
                            </td>
                            <td
                              className={`px-4 py-2.5 pr-5 text-right font-semibold tabular-nums ${
                                t.sign < 0
                                  ? "text-rose-600 dark:text-rose-400"
                                  : ""
                              }`}
                            >
                              {t.sign < 0 ? "−" : ""}
                              {fmtNum(t.amount)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </SectionCard>
          </div>
        ) : null}
      </div>

      <ExpenseModal
        open={modal === "expense"}
        onClose={() => setModal(null)}
        onSaved={saved("expense")}
        lockedBranch={session?.branch ?? null}
      />
      <PrepaymentModal
        open={modal === "prepayment"}
        onClose={() => setModal(null)}
        onSaved={saved("prepayment")}
        lockedBranch={session?.branch ?? null}
      />
      <DrawingModal
        open={modal === "drawing"}
        onClose={() => setModal(null)}
        onSaved={saved("drawing")}
        lockedBranch={session?.branch ?? null}
      />
      <TillCloseModal
        sessionId={closeOpen ? id : null}
        expected={rows.expected}
        modes={modes}
        branch={session?.branch}
        onClose={() => setCloseOpen(false)}
        onSaved={() => {
          toast.success("Till closed.");
          load();
        }}
      />
    </DashboardLayout>
  );
}
