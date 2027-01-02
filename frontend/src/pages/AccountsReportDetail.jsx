import {
  ArrowLeftRight,
  ArrowUpFromLine,
  Ban,
  CalendarDays,
  CreditCard,
  ExternalLink,
  FileDiff,
  FileDown,
  HandCoins,
  PackageOpen,
  Pencil,
  Printer,
  Share2,
  ShoppingCart,
  Timer,
  UserRound,
  Vault,
  Wallet,
} from "lucide-react";
import { Fragment, useCallback, useEffect, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import DashboardLayout from "../components/DashboardLayout";
import { PAYMENT_MODES } from "../components/DrawingModal";
import PageHero from "../components/PageHero";
import TillEditModal from "../components/TillEditModal";
import TillEditsModal from "../components/TillEditsModal";
import { Badge, Button, Card, ErrorState, Spinner } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { accountsNav } from "../lib/accountsNav";
import { api, roleBase } from "../lib/api";
import { downloadPdf, openPdf, printPdf, sharePdf } from "../lib/pdf";
import { KIND_TONES, STATUS_LABELS, STATUS_TONES } from "./Receipts";

const fmtNum = (v) =>
  Number(v).toLocaleString(undefined, { maximumFractionDigits: 6 });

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

const editedBadgeCls =
  "inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-700 ring-1 ring-inset ring-amber-600/20 transition-colors hover:bg-amber-200 dark:bg-amber-500/15 dark:text-amber-400 dark:ring-amber-400/20 dark:hover:bg-amber-500/25";

const editLinkCls =
  "inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 transition-colors hover:text-indigo-500 disabled:opacity-50 dark:text-indigo-400 dark:hover:text-indigo-300";

const MODE_LABELS = Object.fromEntries(PAYMENT_MODES);

const fmtFloats = (f) => {
  const parts = Object.entries(f ?? {})
    .filter(([, v]) => Number(v))
    .map(([m, v]) => `${MODE_LABELS[m] ?? m} ${fmtNum(v)}`);
  return parts.length ? parts.join(" · ") : "—";
};

// sign: +1 money in (emerald), −1 money out (rose), 0 neutral — same
// in/out colour convention as the till-session money flow. Each
// labelled group closes with a subtotal row (per-channel sums of its
// `keys` + the grand total), like the till matrix's Total collected.
const FLOW_GROUPS = [
  {
    label: null,
    rows: [{ key: "opening_float", label: "Opening float", sign: 0 }],
  },
  {
    label: "Money in",
    sign: 1,
    sum: "Total money in",
    keys: ["sales", "credits", "prepayments", "trade_payments"],
    rows: [
      { key: "sales", label: "Sales collected", sign: 1 },
      { key: "credits", label: "Credit payments collected", sign: 1 },
      { key: "prepayments", label: "Customer prepayments collected", sign: 1 },
      { key: "trade_payments", label: "Trade payments collected", sign: 1 },
    ],
  },
  {
    label: "Money out",
    sign: -1,
    sum: "Total money out",
    keys: ["returns", "expenses", "banking"],
    rows: [
      { key: "returns", label: "Returns paid", sign: -1 },
      { key: "expenses", label: "Expenses paid", sign: -1 },
      { key: "banking", label: "Banking (Owner drawing)", sign: -1 },
    ],
  },
];

const FLOW_IN_BG = "bg-emerald-50/50 dark:bg-emerald-500/[0.04]";
const FLOW_OUT_BG = "bg-rose-50/50 dark:bg-rose-500/[0.03]";
const FLOW_IN_TXT = "text-emerald-600 dark:text-emerald-400";
const FLOW_OUT_TXT = "text-rose-600 dark:text-rose-400";
const COUNTED_BG = "bg-sky-50/70 dark:bg-sky-500/[0.06]";
const INFO_BG = "bg-slate-50/70 dark:bg-white/[0.03]";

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

function Section({
  icon: Icon,
  title,
  items,
  total,
  tone,
  mobile,
  footer,
  children,
}) {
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
        <>
          {/* Mobile: compact cards — fits the screen, no sideways scroll */}
          {mobile}
          {/* Tablet / desktop: table */}
          <div className="hidden overflow-x-auto scroll-slim sm:block">
            <table className="w-full min-w-[44rem] text-sm">{children}</table>
          </div>
        </>
      )}
      {footer}
    </Card>
  );
}

const mli = "px-4 py-3";
const mmeta =
  "mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-slate-400";
const mamt = "ml-auto shrink-0 font-semibold tabular-nums";
const mlist =
  "divide-y divide-slate-100 sm:hidden dark:divide-white/5";
const msep = <span aria-hidden="true">·</span>;

// Closing figures for a till session — counted is the summed
// closing_counts; variance mirrors the till list's live figure
// (counted minus the window's expected recomputed now —
// `live_expected`, falling back to the close-time `expected_amounts`),
// the frozen `variance` surviving as a tooltip when post-close edits
// moved the expected.
const countedTotal = (s) =>
  Object.values(s.closing_counts ?? {}).reduce(
    (t, v) => t + Number(v),
    0
  );

const sessionVariance = (s) => {
  if (s.is_open || !Object.keys(s.closing_counts ?? {}).length) {
    return null;
  }
  const expected = Object.values(
    s.live_expected ?? s.expected_amounts ?? {}
  ).reduce((t, v) => t + Number(v), 0);
  return countedTotal(s) - expected;
};

function VariancePill({ value, recorded, reason }) {
  if (value == null) {
    return <span className="text-slate-300 dark:text-slate-600">—</span>;
  }
  const n = Number(value);
  const cls =
    n === 0
      ? "bg-slate-100 text-slate-500 ring-slate-500/10 dark:bg-white/5 dark:text-slate-400 dark:ring-white/10"
      : n > 0
        ? "bg-emerald-50 text-emerald-700 ring-emerald-600/20 dark:bg-emerald-500/10 dark:text-emerald-400 dark:ring-emerald-400/20"
        : "bg-rose-50 text-rose-700 ring-rose-600/20 dark:bg-rose-500/10 dark:text-rose-400 dark:ring-rose-400/20";
  const title =
    [
      recorded != null && Math.abs(Number(recorded) - n) > 0.005
        ? `Recorded at close: ${
            Number(recorded) > 0 ? "+" : ""
          }${fmtNum(recorded)}`
        : null,
      reason || null,
    ]
      .filter(Boolean)
      .join(" · ") || undefined;
  return (
    <span
      className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums ring-1 ring-inset ${cls}`}
      title={title}
    >
      {n > 0 ? "+" : ""}
      {fmtNum(n)}
    </span>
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
              {s.client_name || s.trade_party_name || "—"}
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
              {s.client_name || s.trade_party_name || "—"}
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

function PaymentCards({ items, base }) {
  return (
    <ul className={mlist}>
      {items.map((p) => (
        <li key={p.id} className={mli}>
          <div className="flex items-center gap-2">
            <ReceiptLink
              to={`${base}/accounts/receipts/${p.sale}`}
              cancelled={p.sale_cancelled}
            >
              {p.receipt_no}
            </ReceiptLink>
            {p.sale_cancelled && <Badge tone="rose">Cancelled</Badge>}
            <span className={mamt}>{fmtNum(p.amount)}</span>
          </div>
          <p className={mmeta}>
            <span className="truncate font-medium text-slate-500 dark:text-slate-400">
              {p.client_name ?? "—"}
            </span>
            {msep}
            <span>
              {MODE_LABELS[p.mode] ?? p.mode}
              {p.mpesa_code ? ` ${p.mpesa_code}` : ""}
            </span>
            {msep}
            <span>
              {fmtDate(p.receipt_date)} · paid {fmtTime(p.created_at)}
            </span>
          </p>
        </li>
      ))}
    </ul>
  );
}

function PendingSaleCards({ items, base }) {
  return (
    <ul className={mlist}>
      {items.map((s) => (
        <li key={s.id} className={mli}>
          <div className="flex items-center gap-2">
            <ReceiptLink to={`${base}/accounts/receipts/${s.id}`}>
              {s.receipt_no}
            </ReceiptLink>
            <span className={`${mamt} text-amber-600 dark:text-amber-400`}>
              {fmtNum(s.balance)}
            </span>
          </div>
          <p className={mmeta}>
            <span className="truncate font-medium text-slate-500 dark:text-slate-400">
              {s.client_name || s.trade_party_name || "—"}
            </span>
            {msep}
            <span>{s.served_by_name ?? "—"}</span>
            {msep}
            <span>{fmtTime(s.created_at)}</span>
            {msep}
            <span>total {fmtNum(s.total)}</span>
            {msep}
            <span className="text-emerald-600 dark:text-emerald-400">
              paid {fmtNum(s.amount_paid)}
            </span>
          </p>
        </li>
      ))}
    </ul>
  );
}

function CreditCards({ items, base }) {
  return (
    <ul className={mlist}>
      {items.map((s) => (
        <li key={s.id} className={mli}>
          <div className="flex items-center gap-2">
            <ReceiptLink to={`${base}/accounts/receipts/${s.id}`}>
              {s.receipt_no}
            </ReceiptLink>
            <Badge tone={STATUS_TONES[s.payment_status] ?? "slate"}>
              {s.payment_status === "CONFIRMED"
                ? "Cleared"
                : STATUS_LABELS[s.payment_status] ?? s.payment_status}
            </Badge>
            <span className={`${mamt} text-amber-600 dark:text-amber-400`}>
              {fmtNum(s.balance)}
            </span>
          </div>
          <p className={mmeta}>
            <span className="truncate font-medium text-slate-500 dark:text-slate-400">
              {s.client_name || s.trade_party_name || "—"}
            </span>
            {msep}
            <span>{fmtTime(s.created_at)}</span>
            {msep}
            <span>total {fmtNum(s.total)}</span>
            {msep}
            <span className="text-emerald-600 dark:text-emerald-400">
              collected {fmtNum(s.amount_paid)}
            </span>
          </p>
        </li>
      ))}
    </ul>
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
  const [busy, setBusy] = useState(null);
  const [editCtx, setEditCtx] = useState(null);
  const [editsFor, setEditsFor] = useState(null);
  const [openingEdit, setOpeningEdit] = useState(null);

  const pdfPath = () =>
    `/reports/daily/${date}/pdf/${branch ? `?branch=${branch}` : ""}`;
  const pdfFile = `daily-report-${date}.pdf`;
  const pdfTitle = `Daily Report ${fmtD(date)}`;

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

  const rows = report?.rows ?? {};
  // Channels: the payload's activated/used modes, plus any channel a
  // closed till counted that wouldn't otherwise earn a column.
  const modes = [...(report?.modes ?? [])];
  // Sessions that actually counted at close — their per-channel
  // counts drive the "Money counted at close" / "Variance" rows under
  // Expected in till.
  const countedSessions = (report?.till_sessions ?? []).filter(
    (s) => !s.is_open && Object.keys(s.closing_counts ?? {}).length
  );
  for (const s of countedSessions) {
    for (const m of Object.keys(s.closing_counts)) {
      if (!modes.includes(m)) modes.push(m);
    }
  }

  // Row total across channels, and per-channel / grand sums of a
  // group's row keys for the subtotal rows.
  const rowTotal = (key) =>
    modes.reduce((t, m) => t + Number(rows[key]?.[m] ?? 0), 0);
  const groupModeSum = (keys, m) =>
    keys.reduce((t, k) => t + Number(rows[k]?.[m] ?? 0), 0);
  const groupTotal = (keys) =>
    modes.reduce((t, m) => t + groupModeSum(keys, m), 0);

  // Counted per channel / total, and the expected side of the same
  // counted sessions — each session's recomputed `live_expected`
  // (falling back to the close-time `expected_amounts`), so Variance
  // follows the till list's live convention.
  const hasCounts = countedSessions.length > 0;
  const countedByMode = (m) =>
    countedSessions.reduce(
      (t, s) => t + Number(s.closing_counts?.[m] ?? 0),
      0
    );
  const countedExpectedByMode = (m) =>
    countedSessions.reduce(
      (t, s) =>
        t +
        Number((s.live_expected ?? s.expected_amounts)?.[m] ?? 0),
      0
    );
  const varianceTotal = modes.reduce(
    (t, m) => t + countedByMode(m) - countedExpectedByMode(m),
    0
  );

  // Till edit links: the report row lacks the channel list the modal
  // needs, so the session detail is fetched on demand.
  const canEditTill = (s) =>
    s.is_open ? s.opened_by === user?.id : true;

  const openTillEdit = async (s) => {
    setOpeningEdit(s.id);
    try {
      const d = await api(`/till/sessions/${s.id}/`);
      setEditCtx({
        session: d.session,
        modes: d.edit_modes,
        drawings: d.lists?.banking,
      });
    } catch (err) {
      toast.error(err.message);
    } finally {
      setOpeningEdit(null);
    }
  };
  const itemsTotal = report
    ? report.items_sold.reduce((t, i) => t + Number(i.amount), 0) +
      (report.combos ?? []).reduce((t, c) => t + Number(c.amount), 0)
    : 0;

  // Daily target — split evenly across the employees who sold under
  // each targeted till's branch; attainment counts only their sales.
  const hasTarget = report?.target != null;
  const sharedSales = (report?.employees ?? []).reduce(
    (t, e) => t + (e.target_share != null ? Number(e.sales_total) : 0),
    0
  );
  const attainedPct =
    hasTarget && Number(report.target) > 0
      ? (sharedSales / Number(report.target)) * 100
      : null;

  return (
    <DashboardLayout nav={nav} title="Daily Report">
      <div className="mx-auto max-w-6xl">
        <PageHero
          icon={CalendarDays}
          title={fmtD(date)}
          sub="Money flow for the day by channel, with the receipts behind every figure."
        >
            <Button
              size="sm"
              loading={busy === "open"}
              onClick={run("open", () => openPdf(pdfPath(), pdfFile), {
                downloaded:
                  "Couldn't open a preview tab — the report was downloaded instead.",
              })}
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Open Report
            </Button>
            <Button
              variant="secondary"
              size="sm"
              loading={busy === "share"}
              onClick={run("share", () =>
                sharePdf(pdfPath(), pdfFile, { title: pdfTitle }), {
                copied: "Report details copied to clipboard.",
                downloaded:
                  "Sharing isn't available on this browser — the PDF was downloaded instead.",
              })}
            >
              <Share2 className="h-3.5 w-3.5" />
              Share
            </Button>
            <Button
              variant="secondary"
              size="sm"
              loading={busy === "download"}
              onClick={run("download", () =>
                downloadPdf(pdfPath(), pdfFile), {
                downloaded: "Report downloaded.",
              })}
            >
              <FileDown className="h-3.5 w-3.5" />
              Download
            </Button>
            <Button
              variant="secondary"
              size="sm"
              loading={busy === "print"}
              onClick={run("print", () => printPdf(pdfPath(), pdfFile), {
                printed: "Report sent to the printer.",
                shared: "Use the share sheet to print or save the report.",
                downloaded:
                  "Printing isn't available on this browser — the PDF was downloaded instead.",
              })}
            >
              <Printer className="h-3.5 w-3.5" />
              Print
            </Button>
        </PageHero>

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
              {/* Mobile: stacked flow rows — no sideways scroll */}
              <ul className="divide-y divide-slate-100 sm:hidden dark:divide-white/5">
                {FLOW_GROUPS.map((group) => (
                  <Fragment key={group.label ?? "opening"}>
                    {group.label && (
                      <li className="bg-slate-50/60 px-5 pb-1.5 pt-3 dark:bg-white/[0.02]">
                        <p
                          className={`text-[10px] font-bold uppercase tracking-widest ${
                            group.sign < 0 ? FLOW_OUT_TXT : FLOW_IN_TXT
                          }`}
                        >
                          {group.label}
                        </p>
                      </li>
                    )}
                    {group.rows.map(({ key, label, sign }) => {
                      const parts = modes
                        .map((m) => [m, Number(rows[key]?.[m] ?? 0)])
                        .filter(([, v]) => v);
                      const total = parts.reduce((t, [, v]) => t + v, 0);
                      return (
                        <li
                          key={key}
                          className={`px-5 py-3 ${
                            sign < 0
                              ? FLOW_OUT_BG
                              : sign > 0
                                ? FLOW_IN_BG
                                : ""
                          }`}
                        >
                          <div className="flex items-baseline justify-between gap-3">
                            <p className="text-sm font-medium">{label}</p>
                            <p
                              className={`font-semibold tabular-nums ${
                                total
                                  ? sign < 0
                                    ? FLOW_OUT_TXT
                                    : sign > 0
                                      ? FLOW_IN_TXT
                                      : ""
                                  : ""
                              }`}
                            >
                              {sign < 0 && total ? "−" : ""}
                              {fmtNum(total)}
                            </p>
                          </div>
                          <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-slate-400">
                            {parts.length ? (
                              parts.map(([m, v]) => (
                                <span key={m}>
                                  {MODE_LABELS[m] ?? m}{" "}
                                  <span
                                    className={
                                      sign < 0
                                        ? "text-rose-500 dark:text-rose-400"
                                        : sign > 0
                                          ? "font-medium text-emerald-600/80 dark:text-emerald-400/80"
                                          : "font-medium text-slate-500 dark:text-slate-300"
                                    }
                                  >
                                    {sign < 0 ? "−" : ""}
                                    {fmtNum(v)}
                                  </span>
                                </span>
                              ))
                            ) : (
                              <span>—</span>
                            )}
                          </p>
                        </li>
                      );
                    })}
                    {group.sum && (
                      <li
                        className={`border-t border-slate-200 px-5 py-3 dark:border-white/10 ${
                          group.sign < 0 ? FLOW_OUT_BG : FLOW_IN_BG
                        }`}
                      >
                        <div className="flex items-baseline justify-between gap-3">
                          <p className="font-display font-bold">
                            {group.sum}
                          </p>
                          <p
                            className={`font-display font-bold tabular-nums ${
                              group.sign < 0 ? FLOW_OUT_TXT : FLOW_IN_TXT
                            }`}
                          >
                            {group.sign < 0 && groupTotal(group.keys)
                              ? "−"
                              : ""}
                            {fmtNum(groupTotal(group.keys))}
                          </p>
                        </div>
                        <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-slate-400">
                          {modes.map((m) => {
                            const v = groupModeSum(group.keys, m);
                            return v ? (
                              <span key={m}>
                                {MODE_LABELS[m] ?? m}{" "}
                                <span
                                  className={`font-semibold ${
                                    group.sign < 0
                                      ? "text-rose-500 dark:text-rose-400"
                                      : "text-emerald-600/80 dark:text-emerald-400/80"
                                  }`}
                                >
                                  {group.sign < 0 ? "−" : ""}
                                  {fmtNum(v)}
                                </span>
                              </span>
                            ) : null;
                          })}
                        </p>
                      </li>
                    )}
                  </Fragment>
                ))}
                <li className="border-t-2 border-slate-200 bg-slate-50/60 px-5 py-3 dark:border-white/10 dark:bg-white/[0.03]">
                  <div className="flex items-baseline justify-between gap-3">
                    <p className="font-display font-bold">Expected in till</p>
                    <p className="font-display font-bold tabular-nums">
                      {fmtNum(
                        modes.reduce(
                          (t, m) => t + Number(rows.expected?.[m] ?? 0),
                          0
                        )
                      )}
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
                {hasCounts && (
                  <>
                    <li className={`px-5 py-3 ${COUNTED_BG}`}>
                      <div className="flex items-baseline justify-between gap-3">
                        <p className="text-sm font-semibold text-sky-700 dark:text-sky-300">
                          Money counted at close
                        </p>
                        <p className="font-semibold tabular-nums">
                          {fmtNum(
                            modes.reduce((t, m) => t + countedByMode(m), 0)
                          )}
                        </p>
                      </div>
                      <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-slate-400">
                        {modes.map((m) =>
                          countedSessions.some(
                            (s) => s.closing_counts?.[m] != null
                          ) ? (
                            <span key={m}>
                              {MODE_LABELS[m] ?? m}{" "}
                              <span className="font-semibold text-slate-600 dark:text-slate-300">
                                {fmtNum(countedByMode(m))}
                              </span>
                            </span>
                          ) : null
                        )}
                      </p>
                    </li>
                    <li className={`px-5 py-3 ${INFO_BG}`}>
                      <div className="flex items-baseline justify-between gap-3">
                        <p className="text-sm font-medium text-slate-600 dark:text-slate-300">
                          Variance
                        </p>
                        <p
                          className={`font-display font-bold tabular-nums ${
                            varianceTotal > 0
                              ? "text-emerald-600 dark:text-emerald-400"
                              : varianceTotal < 0
                                ? "text-rose-600 dark:text-rose-400"
                                : ""
                          }`}
                        >
                          {varianceTotal > 0 ? "+" : ""}
                          {fmtNum(varianceTotal)}
                        </p>
                      </div>
                      <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-slate-400">
                        {modes.map((m) => {
                          const v =
                            countedByMode(m) - countedExpectedByMode(m);
                          const uncounted = !countedSessions.some(
                            (s) => s.closing_counts?.[m] != null
                          );
                          if (uncounted && v === 0) return null;
                          return (
                            <span
                              key={m}
                              title={
                                uncounted
                                  ? "Not counted at close — treated as 0"
                                  : undefined
                              }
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
                          );
                        })}
                      </p>
                    </li>
                  </>
                )}
              </ul>

              {/* Tablet / desktop: matrix table */}
              <div className="hidden overflow-x-auto scroll-slim sm:block">
                <table className="w-full min-w-[52rem] text-sm">
                  <thead>
                    <tr className={theadCls}>
                      <th className={`${thCls} pl-5`}>Flow</th>
                      {modes.map((m) => (
                        <th key={m} className={thRight}>
                          {MODE_LABELS[m] ?? m}
                        </th>
                      ))}
                      <th className={`${thRight} pr-5`}>Total</th>
                    </tr>
                  </thead>
                  <tbody className={tbodyCls}>
                    {FLOW_GROUPS.map((group) => (
                      <Fragment key={group.label ?? "opening"}>
                        {group.label && (
                          <tr>
                            <td
                              colSpan={modes.length + 2}
                              className={`px-4 pb-1 pl-5 pt-4 text-[10px] font-bold uppercase tracking-widest ${
                                group.sign < 0 ? FLOW_OUT_TXT : FLOW_IN_TXT
                              }`}
                            >
                              {group.label}
                            </td>
                          </tr>
                        )}
                        {group.rows.map((item) => (
                          <tr
                            key={item.key}
                            className={
                              item.sign < 0
                                ? FLOW_OUT_BG
                                : item.sign > 0
                                  ? FLOW_IN_BG
                                  : ""
                            }
                          >
                            <td className="px-4 py-3 pl-5 font-semibold">
                              {item.label}
                            </td>
                            {modes.map((m) => (
                              <td
                                key={m}
                                className={`px-4 py-3 text-right ${
                                  item.sign < 0
                                    ? FLOW_OUT_TXT
                                    : item.sign > 0
                                      ? FLOW_IN_TXT
                                      : ""
                                }`}
                              >
                                {Number(rows[item.key]?.[m]) ? (
                                  <span className="tabular-nums">
                                    {item.sign < 0 ? "−" : ""}
                                    {fmtNum(rows[item.key][m])}
                                  </span>
                                ) : (
                                  <span className="text-slate-300 dark:text-slate-600">
                                    —
                                  </span>
                                )}
                              </td>
                            ))}
                            <td
                              className={`px-4 py-3 pr-5 text-right font-semibold tabular-nums ${
                                rowTotal(item.key)
                                  ? item.sign < 0
                                    ? FLOW_OUT_TXT
                                    : item.sign > 0
                                      ? FLOW_IN_TXT
                                      : "text-slate-600 dark:text-slate-300"
                                  : "text-slate-300 dark:text-slate-600"
                              }`}
                            >
                              {rowTotal(item.key)
                                ? `${item.sign < 0 ? "−" : ""}${fmtNum(
                                    rowTotal(item.key)
                                  )}`
                                : "—"}
                            </td>
                          </tr>
                        ))}
                        {group.sum && (
                          <tr
                            className={`border-t border-slate-200 dark:border-white/10 ${
                              group.sign < 0 ? FLOW_OUT_BG : FLOW_IN_BG
                            }`}
                          >
                            <td className="px-4 py-3 pl-5 font-display font-bold">
                              {group.sum}
                            </td>
                            {modes.map((m) => {
                              const v = groupModeSum(group.keys, m);
                              return (
                                <td
                                  key={m}
                                  className={`px-4 py-3 text-right font-semibold tabular-nums ${
                                    group.sign < 0
                                      ? FLOW_OUT_TXT
                                      : FLOW_IN_TXT
                                  }`}
                                >
                                  {v ? (
                                    <>
                                      {group.sign < 0 ? "−" : ""}
                                      {fmtNum(v)}
                                    </>
                                  ) : (
                                    <span className="text-slate-300 dark:text-slate-600">
                                      —
                                    </span>
                                  )}
                                </td>
                              );
                            })}
                            <td
                              className={`px-4 py-3 pr-5 text-right font-display font-bold tabular-nums ${
                                group.sign < 0 ? FLOW_OUT_TXT : FLOW_IN_TXT
                              }`}
                            >
                              {group.sign < 0 && groupTotal(group.keys)
                                ? "−"
                                : ""}
                              {fmtNum(groupTotal(group.keys))}
                            </td>
                          </tr>
                        )}
                      </Fragment>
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
                      <td className="px-4 py-3.5 pr-5 text-right font-display font-bold tabular-nums">
                        {fmtNum(rowTotal("expected"))}
                      </td>
                    </tr>
                    {hasCounts && (
                      <>
                        <tr className={COUNTED_BG}>
                          <td className="px-4 py-3 pl-5 font-semibold text-sky-700 dark:text-sky-300">
                            Money counted at close
                          </td>
                          {modes.map((m) => (
                            <td
                              key={m}
                              className="px-4 py-3 text-right font-medium tabular-nums text-sky-800 dark:text-sky-200"
                            >
                              {countedSessions.some(
                                (s) => s.closing_counts?.[m] != null
                              ) ? (
                                fmtNum(countedByMode(m))
                              ) : (
                                <span className="text-slate-300 dark:text-slate-600">
                                  —
                                </span>
                              )}
                            </td>
                          ))}
                          <td className="px-4 py-3 pr-5 text-right font-semibold tabular-nums text-sky-800 dark:text-sky-200">
                            {fmtNum(
                              modes.reduce(
                                (t, m) => t + countedByMode(m),
                                0
                              )
                            )}
                          </td>
                        </tr>
                        <tr className={INFO_BG}>
                          <td className="px-4 py-3 pl-5 font-medium text-slate-600 dark:text-slate-300">
                            Variance
                          </td>
                          {modes.map((m) => {
                            const v =
                              countedByMode(m) - countedExpectedByMode(m);
                            const uncounted = !countedSessions.some(
                              (s) => s.closing_counts?.[m] != null
                            );
                            const blank = uncounted && v === 0;
                            return (
                              <td
                                key={m}
                                title={
                                  uncounted && !blank
                                    ? "Not counted at close — treated as 0"
                                    : undefined
                                }
                                className={`px-4 py-3 text-right font-semibold tabular-nums ${
                                  blank
                                    ? ""
                                    : v > 0
                                      ? "text-emerald-600 dark:text-emerald-400"
                                      : v < 0
                                        ? "text-rose-600 dark:text-rose-400"
                                        : "text-slate-500 dark:text-slate-400"
                                }`}
                              >
                                {blank ? (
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
                            className={`px-4 py-3 pr-5 text-right font-display font-bold tabular-nums ${
                              varianceTotal > 0
                                ? "text-emerald-600 dark:text-emerald-400"
                                : varianceTotal < 0
                                  ? "text-rose-600 dark:text-rose-400"
                                  : ""
                            }`}
                          >
                            {varianceTotal > 0 ? "+" : ""}
                            {fmtNum(varianceTotal)}
                          </td>
                        </tr>
                      </>
                    )}
                  </tfoot>
                </table>
              </div>
              {hasCounts && (
                <p className="hidden border-t border-slate-100 px-5 py-3 text-xs text-slate-400 md:block dark:border-white/5 dark:text-slate-500">
                  Variance is money counted minus expected — a channel
                  left uncounted at close is treated as zero. Sessions
                  still open carry no counts, so they don't feed these
                  rows.
                </p>
              )}
            </Card>

            <Section
              icon={Vault}
              title="Till sessions opened"
              tone="from-slate-500 to-slate-600"
              items={report.till_sessions}
              mobile={
                <ul className={mlist}>
                  {report.till_sessions.map((s) => (
                    <li key={s.id} className={mli}>
                      <div className="flex items-center gap-2">
                        <p className="min-w-0 flex-1 truncate text-sm font-semibold">
                          {s.branch_name ?? "GENERAL"}
                        </p>
                        <Badge tone={s.is_open ? "emerald" : "slate"}>
                          {s.is_open ? "OPEN" : "CLOSED"}
                        </Badge>
                        {s.edits?.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setEditsFor(s)}
                            className={editedBadgeCls}
                            title="See what was edited"
                          >
                            <FileDiff className="h-3 w-3" />
                            EDITED
                          </button>
                        )}
                        <span className={mamt}>
                          {fmtNum(s.opening_float)}
                        </span>
                      </div>
                      <p className={mmeta}>
                        <span className="truncate">
                          {fmtFloats(s.floats)}
                        </span>
                        {msep}
                        <span>by {s.opened_by_name ?? "—"}</span>
                        {msep}
                        <span>{fmtTime(s.opened_at)}</span>
                        {!s.is_open && s.closed_at && (
                          <span>→ {fmtTime(s.closed_at)}</span>
                        )}
                        {s.target != null && (
                          <>
                            {msep}
                            <span>target {fmtNum(s.target)}</span>
                          </>
                        )}
                        {sessionVariance(s) != null && (
                          <>
                            {msep}
                            <span title={fmtFloats(s.closing_counts)}>
                              counted {fmtNum(countedTotal(s))}
                            </span>
                            {msep}
                            <VariancePill
                              value={sessionVariance(s)}
                              recorded={s.variance}
                              reason={s.variance_reason}
                            />
                          </>
                        )}
                        {canEditTill(s) && (
                          <>
                            {msep}
                            <button
                              type="button"
                              onClick={() => openTillEdit(s)}
                              disabled={openingEdit === s.id}
                              className={editLinkCls}
                            >
                              <Pencil className="h-3 w-3" />
                              {openingEdit === s.id
                                ? "Opening…"
                                : "Edit"}
                            </button>
                          </>
                        )}
                      </p>
                    </li>
                  ))}
                </ul>
              }
            >
              <thead>
                <tr className={theadCls}>
                  <th className={`${thCls} pl-5`}>Branch</th>
                  <th className={thCls}>Status</th>
                  <th className={thCls}>Float channels</th>
                  <th className={thCls}>Opened by</th>
                  <th className={thCls}>Opened at</th>
                  <th className={thRight}>Float</th>
                  <th className={thRight}>Target</th>
                  <th className={thRight}>Counted</th>
                  <th className={thRight}>Variance</th>
                  <th className={`${thCls} pr-5`}></th>
                </tr>
              </thead>
              <tbody className={tbodyCls}>
                {report.till_sessions.map((s) => (
                  <tr key={s.id}>
                    <td className="px-4 py-3 pl-5 font-semibold">
                      {s.branch_name ?? "GENERAL"}
                    </td>
                    <td className="px-4 py-3">
                      <span className="inline-flex items-center gap-1.5">
                        <Badge tone={s.is_open ? "emerald" : "slate"}>
                          {s.is_open ? "OPEN" : "CLOSED"}
                        </Badge>
                        {s.edits?.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setEditsFor(s)}
                            className={editedBadgeCls}
                            title="See what was edited"
                          >
                            <FileDiff className="h-3 w-3" />
                            EDITED
                          </button>
                        )}
                      </span>
                    </td>
                    <td className={cellCls}>
                      {fmtFloats(s.floats)}
                    </td>
                    <td className={cellCls}>{s.opened_by_name ?? "—"}</td>
                    <td className={`${cellCls} tabular-nums`}>
                      {fmtTime(s.opened_at)}
                      {!s.is_open && s.closed_at && (
                        <span className="text-slate-400 dark:text-slate-500">
                          {" "}
                          → {fmtTime(s.closed_at)}
                        </span>
                      )}
                    </td>
                    <td className={numCls}>
                      {fmtNum(s.opening_float)}
                    </td>
                    <td className={`${numCls} text-slate-500 dark:text-slate-400`}>
                      {s.target != null ? fmtNum(s.target) : "—"}
                    </td>
                    <td className={numCls}>
                      {Object.keys(s.closing_counts ?? {}).length ? (
                        <span title={fmtFloats(s.closing_counts)}>
                          {fmtNum(countedTotal(s))}
                        </span>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <VariancePill
                        value={sessionVariance(s)}
                        recorded={s.variance}
                        reason={s.variance_reason}
                      />
                    </td>
                    <td className="px-4 py-3 pr-5">
                      {canEditTill(s) && (
                        <button
                          type="button"
                          onClick={() => openTillEdit(s)}
                          disabled={openingEdit === s.id}
                          className={editLinkCls}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                          {openingEdit === s.id ? "Opening…" : "Edit"}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </Section>

            <Section
              icon={PackageOpen}
              title="Items sold"
              tone="from-emerald-500 to-teal-600"
              items={report.items_sold}
              total={itemsTotal}
              mobile={
                <ul className={mlist}>
                  {report.items_sold.map((i) => (
                    <li key={i.item} className={mli}>
                      <div className="flex items-center gap-2">
                        <p className="min-w-0 flex-1 truncate text-sm font-semibold">
                          {i.item_name}
                        </p>
                        <span className={mamt}>{fmtNum(i.amount)}</span>
                      </div>
                      <p className={mmeta}>
                        <span>{i.unit_of_measure}</span>
                        {msep}
                        <span>qty {fmtNum(i.sold_qty)}</span>
                      </p>
                    </li>
                  ))}
                </ul>
              }
              footer={
                (report.combos ?? []).length > 0 && (
                  <div className="border-t border-slate-200/80 px-5 py-4 dark:border-white/10">
                    <p className="mb-2.5 text-[10px] font-bold uppercase tracking-widest text-slate-400 dark:text-slate-500">
                      Combinations sold
                    </p>
                    <ul className="space-y-1.5">
                      {report.combos.map((c) => (
                        <li
                          key={c.item}
                          className="flex items-baseline justify-between gap-3 text-sm"
                        >
                          <span className="min-w-0 truncate font-medium">
                            {c.item_name}
                          </span>
                          <span className="shrink-0 font-semibold tabular-nums">
                            {fmtNum(c.amount)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )
              }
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
              icon={Timer}
              title="Pending receipts"
              tone="from-amber-500 to-orange-600"
              items={report.pending_sale_receipts}
              total={report.pending_receipts}
              mobile={
                <PendingSaleCards
                  items={report.pending_sale_receipts}
                  base={base}
                />
              }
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
              mobile={
                <PaymentCards items={report.credit_payments} base={base} />
              }
            >
              <PaymentRows items={report.credit_payments} base={base} />
            </Section>

            <Section
              icon={ShoppingCart}
              title="Credits issued this day"
              tone="from-violet-500 to-purple-600"
              items={report.credit_receipts}
              total={report.credit_balance}
              mobile={
                <CreditCards items={report.credit_receipts} base={base} />
              }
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
              mobile={
                <ul className={mlist}>
                  {report.returns.map((s) => (
                    <li key={s.id} className={mli}>
                      <div className="flex items-center gap-2">
                        <ReceiptLink
                          to={`${base}/accounts/receipts/${s.id}`}
                          cancelled
                        >
                          {s.receipt_no}
                        </ReceiptLink>
                        <Badge tone={KIND_TONES[s.kind] ?? "slate"}>
                          {s.kind}
                        </Badge>
                        <span
                          className={`${mamt} text-rose-600 dark:text-rose-400`}
                        >
                          {fmtNum(s.amount_paid)}
                        </span>
                      </div>
                      <p className={mmeta}>
                        <span className="truncate font-medium text-slate-500 dark:text-slate-400">
                          {s.client_name || s.trade_party_name || "—"}
                        </span>
                        {msep}
                        <span>by {s.cancelled_by_name ?? "—"}</span>
                        {msep}
                        <span>{fmtTime(s.cancelled_at)}</span>
                      </p>
                    </li>
                  ))}
                </ul>
              }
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
                      {s.client_name || s.trade_party_name || "—"}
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
              mobile={
                <ul className={mlist}>
                  {report.prepayments.map((p) => (
                    <li key={p.id} className={mli}>
                      <div className="flex items-center gap-2">
                        <p className="min-w-0 flex-1 truncate text-sm font-semibold">
                          {p.client_name}
                        </p>
                        <span className={mamt}>{fmtNum(p.amount)}</span>
                      </div>
                      <p className={mmeta}>
                        <span>{p.client_phone}</span>
                        {msep}
                        <span>{p.branch_name ?? "—"}</span>
                        {msep}
                        <span>{MODE_LABELS[p.mode] ?? p.mode}</span>
                        {p.note && (
                          <>
                            {msep}
                            <span className="truncate">{p.note}</span>
                          </>
                        )}
                        {msep}
                        <span>{fmtTime(p.created_at)}</span>
                      </p>
                    </li>
                  ))}
                </ul>
              }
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
              icon={ArrowLeftRight}
              title="Trade payments"
              tone="from-amber-500 to-orange-600"
              items={report.trade_payments ?? []}
              total={modes.reduce(
                (t, m) => t + Number(rows.trade_payments?.[m] ?? 0),
                0
              )}
              mobile={
                <ul className={mlist}>
                  {(report.trade_payments ?? []).map((p) => (
                    <li key={p.id} className={mli}>
                      <div className="flex items-center gap-2">
                        <p className="min-w-0 flex-1 truncate text-sm font-semibold">
                          {p.trade_party_name}
                        </p>
                        <span className={mamt}>{fmtNum(p.amount)}</span>
                      </div>
                      <p className={mmeta}>
                        <span>{p.branch_name ?? "—"}</span>
                        {msep}
                        <span>{MODE_LABELS[p.mode] ?? p.mode}</span>
                        {p.mpesa_code && (
                          <>
                            {msep}
                            <span>{p.mpesa_code}</span>
                          </>
                        )}
                        {p.note && (
                          <>
                            {msep}
                            <span className="truncate">{p.note}</span>
                          </>
                        )}
                        {msep}
                        <span>{fmtTime(p.created_at)}</span>
                      </p>
                    </li>
                  ))}
                </ul>
              }
            >
              <thead>
                <tr className={theadCls}>
                  <th className={`${thCls} pl-5`}>Trader</th>
                  <th className={thCls}>Branch</th>
                  <th className={thCls}>Channel</th>
                  <th className={thCls}>Items paid for</th>
                  <th className={thCls}>Note</th>
                  <th className={thCls}>Time</th>
                  <th className={`${thRight} pr-5`}>Amount</th>
                </tr>
              </thead>
              <tbody className={tbodyCls}>
                {(report.trade_payments ?? []).map((p) => (
                  <tr key={p.id}>
                    <td className="px-4 py-3 pl-5 font-semibold">
                      {p.trade_party_name}
                    </td>
                    <td className={cellCls}>{p.branch_name ?? "—"}</td>
                    <td className={cellCls}>
                      {MODE_LABELS[p.mode] ?? p.mode}
                      {p.mpesa_code && (
                        <span className="ml-1 text-xs text-slate-400">
                          {p.mpesa_code}
                        </span>
                      )}
                    </td>
                    <td className={`${cellCls} max-w-52 text-xs`}>
                      {(p.lines ?? [])
                        .map(
                          (l) =>
                            `${l.item_name} ×${fmtNum(l.qty)}`
                        )
                        .join(" · ") || "—"}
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
              mobile={
                <ul className={mlist}>
                  {report.expenses.map((e) => (
                    <li key={e.id} className={mli}>
                      <div className="flex items-center gap-2">
                        <p className="min-w-0 flex-1 truncate text-sm font-semibold">
                          {e.supplier_name}
                        </p>
                        <span
                          className={`${mamt} text-rose-600 dark:text-rose-400`}
                        >
                          {fmtNum(e.amount)}
                        </span>
                      </div>
                      <p className={mmeta}>
                        <span>{e.branch_name ?? "—"}</span>
                        {msep}
                        <span>{MODE_LABELS[e.mode] ?? e.mode}</span>
                        {e.description && (
                          <>
                            {msep}
                            <span className="truncate">{e.description}</span>
                          </>
                        )}
                        {msep}
                        <span>{e.created_by_name ?? "—"}</span>
                        {msep}
                        <span>{fmtTime(e.created_at)}</span>
                      </p>
                    </li>
                  ))}
                </ul>
              }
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
              mobile={
                <ul className={mlist}>
                  {report.drawings.map((d) => (
                    <li key={d.id} className={mli}>
                      <div className="flex items-center gap-2">
                        <p className="min-w-0 flex-1 truncate text-sm font-semibold">
                          {d.kind === "OWNER_DRAWING"
                            ? "Owner drawing"
                            : "Banking"}
                        </p>
                        <span
                          className={`${mamt} text-rose-600 dark:text-rose-400`}
                        >
                          {fmtNum(d.total_deducted)}
                        </span>
                      </div>
                      <p className={mmeta}>
                        <span>{d.branch_name ?? "—"}</span>
                        {msep}
                        <span>
                          {Object.keys(d.splits ?? {}).length > 1
                            ? fmtFloats(d.splits)
                            : (MODE_LABELS[d.mode] ?? d.mode)}
                        </span>
                        {d.received_by && (
                          <>
                            {msep}
                            <span className="truncate">
                              To {d.received_by}
                            </span>
                          </>
                        )}
                        {d.note && (
                          <>
                            {msep}
                            <span className="truncate">{d.note}</span>
                          </>
                        )}
                        {msep}
                        <span>{fmtTime(d.created_at)}</span>
                        {msep}
                        <span>
                          {fmtNum(d.amount)}
                          {Number(d.transaction_cost)
                            ? ` +${fmtNum(d.transaction_cost)} fee`
                            : ""}
                        </span>
                      </p>
                    </li>
                  ))}
                </ul>
              }
            >
              <thead>
                <tr className={theadCls}>
                  <th className={`${thCls} pl-5`}>Type</th>
                  <th className={thCls}>Branch</th>
                  <th className={thCls}>Channel</th>
                  <th className={thCls}>Received by</th>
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
                      {Object.keys(d.splits ?? {}).length > 1
                        ? fmtFloats(d.splits)
                        : (MODE_LABELS[d.mode] ?? d.mode)}
                    </td>
                    <td className={cellCls}>{d.received_by || "—"}</td>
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
              icon={UserRound}
              title="Employee sales performance"
              tone="from-indigo-500 to-violet-600"
              items={report.employees}
              total={report.employees.reduce(
                (t, e) => t + Number(e.sales_total),
                0
              )}
              mobile={
                <ul className={mlist}>
                  {report.employees.map((e) => (
                    <li key={e.name} className={mli}>
                      <div className="flex items-center gap-2">
                        <p className="min-w-0 flex-1 truncate text-sm font-semibold">
                          {e.name}
                        </p>
                        <span className={mamt}>
                          {fmtNum(e.sales_total)}
                        </span>
                      </div>
                      <p className={mmeta}>
                        <span>{e.receipts} receipts</span>
                        {msep}
                        <span>{fmtNum(e.items_qty)} items sold</span>
                        {e.target_share != null && (
                          <>
                            {msep}
                            <span>
                              share {fmtNum(e.target_share)} ·{" "}
                              <b
                                className={
                                  Number(e.target_pct) >= 100
                                    ? "text-emerald-600 dark:text-emerald-400"
                                    : "text-slate-500 dark:text-slate-400"
                                }
                              >
                                {e.target_pct}%
                              </b>{" "}
                              of target
                            </span>
                          </>
                        )}
                      </p>
                    </li>
                  ))}
                </ul>
              }
              footer={
                hasTarget && (
                  <div className="flex flex-wrap gap-x-6 gap-y-1 border-t border-slate-200/80 px-5 py-3 text-xs dark:border-white/10">
                    <span className="text-slate-500 dark:text-slate-400">
                      Daily target{" "}
                      <b className="tabular-nums text-slate-700 dark:text-slate-200">
                        {fmtNum(report.target)}
                      </b>
                    </span>
                    {attainedPct != null && (
                      <span className="text-slate-500 dark:text-slate-400">
                        Attained{" "}
                        <b
                          className={`tabular-nums ${
                            attainedPct >= 100
                              ? "text-emerald-600 dark:text-emerald-400"
                              : "text-slate-700 dark:text-slate-200"
                          }`}
                        >
                          {attainedPct.toFixed(1)}%
                        </b>
                      </span>
                    )}
                  </div>
                )
              }
            >
              <thead>
                <tr className={theadCls}>
                  <th className={`${thCls} pl-5`}>Employee</th>
                  <th className={thRight}>Receipts</th>
                  <th className={thRight}>Items sold</th>
                  <th className={`${thRight} ${hasTarget ? "" : "pr-5"}`}>
                    Sales value
                  </th>
                  {hasTarget && (
                    <>
                      <th className={thRight}>Target share</th>
                      <th className={`${thRight} pr-5`}>% of target</th>
                    </>
                  )}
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
                    <td className={`${numCls} ${hasTarget ? "" : "pr-5"}`}>
                      {fmtNum(e.sales_total)}
                    </td>
                    {hasTarget && (
                      <>
                        <td
                          className={`${numCls} text-slate-500 dark:text-slate-400`}
                        >
                          {e.target_share != null
                            ? fmtNum(e.target_share)
                            : "—"}
                        </td>
                        <td className={`${numCls} pr-5`}>
                          {e.target_pct != null ? (
                            <span
                              className={
                                Number(e.target_pct) >= 100
                                  ? "text-emerald-600 dark:text-emerald-400"
                                  : Number(e.target_pct) >= 50
                                    ? "text-amber-600 dark:text-amber-400"
                                    : "text-rose-600 dark:text-rose-400"
                              }
                            >
                              {e.target_pct}%
                            </span>
                          ) : (
                            <span className="font-normal text-slate-300 dark:text-slate-600">
                              —
                            </span>
                          )}
                        </td>
                      </>
                    )}
                  </tr>
                ))}
              </tbody>
            </Section>
          </div>
        ) : null}
      </div>

      <TillEditModal
        open={!!editCtx}
        session={editCtx?.session}
        modes={editCtx?.modes ?? []}
        drawings={editCtx?.drawings}
        onClose={() => setEditCtx(null)}
        onSaved={() => {
          toast.success("Till updated.");
          load();
        }}
      />
      <TillEditsModal
        open={!!editsFor}
        session={editsFor}
        onClose={() => setEditsFor(null)}
      />
    </DashboardLayout>
  );
}
