import {
  ChevronDown,
  FileDown,
  ReceiptText,
  Search,
  Settings2,
  UsersRound,
  Wallet,
} from "lucide-react";
import { Fragment, useCallback, useEffect, useState } from "react";
import DashboardLayout from "../components/DashboardLayout";
import DateFilter from "../components/DateFilter";
import ModalShell from "../components/ModalShell";
import PageHero from "../components/PageHero";
import PayrollCodeGate from "../components/PayrollCodeGate";
import {
  Badge,
  Card,
  ErrorState,
  Spinner,
} from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { api, apiBlob, roleBase } from "../lib/api";
import { iso, useDateRange } from "../lib/dateRange";
import { isPayrollUnlocked } from "../lib/payrollUnlock";
import { downloadBlob } from "../lib/pdf";

const fmt = (v) =>
  Number(v ?? 0).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const periodName = (period, short = false) => {
  const [y, m] = String(period ?? "").split("-").map(Number);
  if (!y || !m) return period || "—";
  return `${short ? MONTHS[m - 1].slice(0, 3) : MONTHS[m - 1]} ${y}`;
};

const STATUS_TABS = [
  { key: "PAID", label: "Paid" },
  { key: "APPROVED", label: "Approved" },
  { key: "DRAFT", label: "Draft" },
  { key: "ALL", label: "All" },
];

const RUN_TONES = {
  DRAFT: "slate",
  APPROVED: "indigo",
  PAID: "emerald",
  "AD-HOC": "violet",
};

// The deduction category columns — hidden until the "Total deductions"
// header is clicked open. `other` reads `other_deductions` on slips.
const DEDUCTION_COLS = [
  ["paye", "PAYE"],
  ["nssf", "NSSF"],
  ["sha", "SHA"],
  ["ahl", "AHL"],
  ["other", "Other"],
];
const colVal = (row, key) =>
  fmt(row[key === "other" && row.other === undefined ? "other_deductions" : key]);

const inputCls =
  "w-full rounded-xl border border-slate-200 bg-white py-2 pl-9 pr-3.5 text-sm text-slate-900 shadow-sm transition-all placeholder:text-slate-400 hover:border-slate-300 focus:border-indigo-500 focus:outline-none focus:ring-4 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:placeholder:text-slate-500 dark:hover:border-white/20 dark:focus:border-indigo-400";

function DeductionRow({ label, value, strong = false }) {
  return (
    <div className="flex items-baseline justify-between py-1.5 text-sm">
      <span className="text-slate-500 dark:text-slate-400">{label}</span>
      <span
        className={`tabular-nums ${
          strong
            ? "font-bold text-slate-900 dark:text-slate-100"
            : "font-medium text-rose-500"
        }`}
      >
        −{fmt(value)}
      </span>
    </div>
  );
}

function DeductionsModal({ slip, onClose }) {
  if (!slip) return null;
  const bd = slip.breakdown || {};
  const statutory = bd.statutory ?? [];
  const other = bd.deductions ?? [];

  return (
    <ModalShell
      icon={ReceiptText}
      title={`Deductions · ${slip.payslip_number}`}
      sub={`${slip.employee_name} — ${periodName(slip.period)}`}
      onClose={onClose}
      wide
    >
      <div className="space-y-5">
        <div className="rounded-xl border border-slate-200/80 bg-slate-50/80 px-4 py-3 dark:border-white/10 dark:bg-white/[0.03]">
          <div className="grid grid-cols-2 gap-x-6 gap-y-1.5 text-sm sm:grid-cols-3">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Employee
              </p>
              <p className="mt-0.5 font-semibold">{slip.employee_name}</p>
            </div>
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                KRA PIN
              </p>
              <p className="mt-0.5 font-mono font-semibold">
                {bd.employee?.kra_pin || "—"}
              </p>
            </div>
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Period
              </p>
              <p className="mt-0.5 font-semibold">
                {periodName(slip.period)}
              </p>
            </div>
          </div>
        </div>

        <div>
          <p className="mb-1 text-[10px] font-bold uppercase tracking-widest text-indigo-500/80 dark:text-indigo-400/80">
            Statutory deductions
          </p>
          <div className="divide-y divide-slate-100 dark:divide-white/5">
            {statutory.map((s) => (
              <DeductionRow key={s.name} label={s.name} value={s.amount} />
            ))}
            {statutory.length === 0 && (
              <p className="py-2 text-sm text-slate-400">None.</p>
            )}
          </div>
        </div>

        <div>
          <p className="mb-1 text-[10px] font-bold uppercase tracking-widest text-indigo-500/80 dark:text-indigo-400/80">
            Other deductions
          </p>
          <div className="divide-y divide-slate-100 dark:divide-white/5">
            {other.map((d, i) => (
              <DeductionRow
                key={`${d.name}-${i}`}
                label={d.name}
                value={d.amount}
              />
            ))}
            {other.length === 0 && (
              <p className="py-2 text-sm text-slate-400">None.</p>
            )}
          </div>
        </div>

        <div className="space-y-1 border-t-4 border-double border-slate-300 pt-3 dark:border-white/15">
          <div className="flex justify-between text-sm">
            <span className="text-slate-500">Gross pay</span>
            <span className="font-semibold tabular-nums">
              {fmt(slip.gross)}
            </span>
          </div>
          <div className="flex justify-between text-sm">
            <span className="text-slate-500">Total deductions</span>
            <span className="font-semibold tabular-nums text-rose-500">
              −{fmt(slip.total_deductions)}
            </span>
          </div>
          <div className="flex justify-between text-base">
            <span className="font-semibold">Net pay</span>
            <span className="font-display font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
              {fmt(slip.net)}
            </span>
          </div>
        </div>
      </div>
    </ModalShell>
  );
}

export default function PayslipReport() {
  const { user: me } = useAuth();
  const toast = useToast();
  const base = roleBase(me);
  const [unlocked, setUnlocked] = useState(isPayrollUnlocked);

  const nav = [
    {
      icon: UsersRound,
      label: "HR Management",
      to: `${base}/hr-management`,
      end: true,
    },
    {
      icon: Wallet,
      label: "Payroll",
      to: `${base}/hr-management/payroll/portal`,
      end: true,
    },
    { icon: ReceiptText, label: "Payslip Report", active: true },
    {
      icon: Settings2,
      label: "Payroll Settings",
      to: `${base}/hr-management/payroll`,
      end: true,
    },
  ];

  const [slips, setSlips] = useState([]);
  const [payments, setPayments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("PAID");
  const { range, onRange } = useDateRange();
  const [detail, setDetail] = useState(null);
  const [pdfBusy, setPdfBusy] = useState(null);
  const [expanded, setExpanded] = useState(null);
  const [showDedCols, setShowDedCols] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [slipList, paymentList] = await Promise.all([
        api(`/payroll/payslips/?status=${status}`),
        api("/payroll/payments/"),
      ]);
      setSlips(slipList);
      setPayments(paymentList);
      setLoadError(null);
    } catch (err) {
      setLoadError(err.message);
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [status, toast]);

  useEffect(() => {
    if (unlocked) load();
  }, [load, unlocked]);

  const downloadSlip = async (slip) => {
    setPdfBusy(slip.id);
    try {
      const blob = await apiBlob(
        slip.paymentId
          ? `/payroll/payments/${slip.paymentId}/pdf/`
          : `/payroll/payslips/${slip.id}/pdf/`
      );
      downloadBlob(blob, `${slip.payslip_number}.pdf`);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setPdfBusy(null);
    }
  };

  // Ad-hoc payments (no payslip) join the report as receipt rows —
  // gross = cash + what was recovered from it, so the columns still
  // reconcile: gross − total deductions = net paid.
  const adhocRows =
    status === "APPROVED" || status === "DRAFT"
      ? []
      : payments
          .filter((p) => !p.payslip)
          .map((p) => {
            const recovered =
              Number(p.advance_recovery?.amount || 0) +
              Number(p.deduction_recovery?.amount || 0);
            return {
              id: `pay-${p.id}`,
              paymentId: p.id,
              employee: p.employee,
              employee_name: p.employee_name,
              payslip_number: p.receipt_number,
              period: String(p.paid_on ?? "").slice(0, 7),
              run_status: "AD-HOC",
              gross: Number(p.amount || 0) + recovered,
              paye: 0,
              nssf: 0,
              sha: 0,
              ahl: 0,
              other_deductions: recovered,
              total_deductions: recovered,
              net: Number(p.amount || 0),
              breakdown: null,
            };
          });
  const rows = [...slips, ...adhocRows];

  const needle = q.trim().toLowerCase();
  const visible = rows.filter((s) => {
    // A payslip counts when its payroll month overlaps the range.
    if (range.from || range.to) {
      const [y, m] = String(s.period ?? "").split("-").map(Number);
      if (!y || !m) return false;
      const pStart = `${s.period}-01`;
      const pEnd = iso(new Date(y, m, 0));
      if (range.from && pEnd < range.from) return false;
      if (range.to && pStart > range.to) return false;
    }
    if (!needle) return true;
    return (
      s.employee_name.toLowerCase().includes(needle) ||
      s.payslip_number.toLowerCase().includes(needle) ||
      (s.breakdown?.employee?.kra_pin ?? "")
        .toLowerCase()
        .includes(needle)
    );
  });

  const totals = visible.reduce(
    (t, s) => ({
      gross: t.gross + Number(s.gross || 0),
      paye: t.paye + Number(s.paye || 0),
      nssf: t.nssf + Number(s.nssf || 0),
      sha: t.sha + Number(s.sha || 0),
      ahl: t.ahl + Number(s.ahl || 0),
      other: t.other + Number(s.other_deductions || 0),
      deductions: t.deductions + Number(s.total_deductions || 0),
      net: t.net + Number(s.net || 0),
    }),
    {
      gross: 0,
      paye: 0,
      nssf: 0,
      sha: 0,
      ahl: 0,
      other: 0,
      deductions: 0,
      net: 0,
    }
  );

  // One row per employee — deductions summed across their payslips in
  // the current filter. Expanding a row lists the slips behind it.
  const employees = (() => {
    const map = new Map();
    for (const s of visible) {
      const key =
        s.employee ??
        s.breakdown?.employee?.kra_pin ??
        s.employee_name ??
        `x${s.id}`;
      let e = map.get(key);
      if (!e) {
        e = {
          key,
          name: s.employee_name,
          kra_pin: s.breakdown?.employee?.kra_pin || "",
          slips: [],
          gross: 0,
          paye: 0,
          nssf: 0,
          sha: 0,
          ahl: 0,
          other: 0,
          deductions: 0,
          net: 0,
        };
        map.set(key, e);
      }
      e.slips.push(s);
      e.gross += Number(s.gross || 0);
      e.paye += Number(s.paye || 0);
      e.nssf += Number(s.nssf || 0);
      e.sha += Number(s.sha || 0);
      e.ahl += Number(s.ahl || 0);
      e.other += Number(s.other_deductions || 0);
      e.deductions += Number(s.total_deductions || 0);
      e.net += Number(s.net || 0);
    }
    for (const e of map.values()) {
      e.slips.sort(
        (a, b) =>
          String(b.period).localeCompare(String(a.period)) ||
          String(b.payslip_number).localeCompare(String(a.payslip_number))
      );
    }
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
  })();

  return (
    <DashboardLayout nav={nav} title="Payslip Report">
      {!unlocked ? (
        <PayrollCodeGate
          back={`${base}/hr-management`}
          onUnlock={() => setUnlocked(true)}
        />
      ) : (
      <div className="mx-auto max-w-6xl">
        <PageHero
          icon={ReceiptText}
          title="Payslip report"
          sub="Per-employee totals across payroll runs — click Total deductions to unhide the category columns, expand a row for its payslips."
        >
          <div className="relative w-full sm:w-auto">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search name, KRA PIN, payslip…"
              className={`${inputCls} w-full`}
              aria-label="Search payslips"
            />
          </div>
        </PageHero>

        <div className="mb-6 flex flex-wrap items-center gap-3">
          <div className="flex w-fit flex-wrap gap-1 rounded-xl border border-slate-200 p-1 dark:border-white/10">
            {STATUS_TABS.map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => setStatus(t.key)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                  status === t.key
                    ? "bg-gradient-to-r from-indigo-600 to-violet-600 text-white shadow-md shadow-indigo-600/30"
                    : "text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-white/10"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
          <DateFilter onChange={onRange} />
        </div>

        {loading ? (
          <div className="flex justify-center py-16">
            <Spinner />
          </div>
        ) : loadError && visible.length === 0 ? (
          <Card>
            <ErrorState message={loadError} onRetry={load} />
          </Card>
        ) : visible.length === 0 ? (
          <Card className="flex flex-col items-center gap-2 px-6 py-16 text-center">
            <ReceiptText className="h-10 w-10 text-slate-300 dark:text-slate-600" />
            <p className="text-sm font-medium text-slate-500 dark:text-slate-400">
              {needle || range.from || range.to
                ? "No payslips match your filters."
                : "No payslips yet — run payroll first."}
            </p>
          </Card>
        ) : (
          <Card className="overflow-hidden p-0">
            {/* Mobile: one card per employee */}
            <ul className="divide-y divide-slate-100 sm:hidden dark:divide-white/5">
              {employees.map((e) => (
                <li key={e.key}>
                  <button
                    type="button"
                    onClick={() =>
                      setExpanded((x) => (x === e.key ? null : e.key))
                    }
                    className="w-full px-4 py-3.5 text-left transition-colors hover:bg-indigo-50/60 dark:hover:bg-indigo-500/5"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold">
                          {e.name}
                        </p>
                        <p className="truncate text-[11px] text-slate-400">
                          {e.slips.length} payslip
                          {e.slips.length === 1 ? "" : "s"}
                          {e.kra_pin ? ` · ${e.kra_pin}` : ""}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <div className="text-right">
                          <p className="font-semibold tabular-nums">
                            {fmt(e.net)}
                          </p>
                          <p className="text-[11px] tabular-nums text-rose-500">
                            −{fmt(e.deductions)}
                          </p>
                        </div>
                        <ChevronDown
                          className={`h-4 w-4 shrink-0 text-slate-400 transition-transform ${
                            expanded === e.key ? "rotate-180" : ""
                          }`}
                        />
                      </div>
                    </div>
                  </button>
                  {expanded === e.key && (
                    <ul className="divide-y divide-slate-100 bg-slate-50/60 dark:divide-white/5 dark:bg-white/[0.02]">
                      {e.slips.map((s) => (
                        <li key={s.id}>
                          <button
                            type="button"
                            onClick={() =>
                              s.paymentId ? downloadSlip(s) : setDetail(s)
                            }
                            className="flex w-full items-center justify-between gap-3 px-6 py-2.5 text-left transition-colors hover:bg-indigo-50/60 dark:hover:bg-indigo-500/5"
                          >
                            <div className="min-w-0">
                              <p className="truncate font-mono text-xs font-semibold">
                                {s.payslip_number}
                              </p>
                              <p className="text-[11px] text-slate-400">
                                {periodName(s.period, true)} ·{" "}
                                {s.run_status}
                              </p>
                            </div>
                            <div className="text-right">
                              <p className="text-sm font-semibold tabular-nums">
                                {fmt(s.net)}
                              </p>
                              <p className="text-[11px] tabular-nums text-rose-500">
                                −{fmt(s.total_deductions)}
                              </p>
                            </div>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ul>

            {/* Tablet / desktop: per-employee table — the deduction
                category columns stay hidden until "Total deductions"
                is clicked open. */}
            <div className="hidden overflow-x-auto scroll-slim sm:block">
              <table
                className={`w-full text-sm ${
                  showDedCols ? "min-w-[62rem]" : "min-w-[42rem]"
                }`}
              >
                <thead>
                  <tr className="border-b border-slate-200/80 bg-slate-50/60 text-left text-[10px] font-bold uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                    <th className="px-5 py-3">Employee</th>
                    <th className="px-4 py-3 text-right">Gross</th>
                    {showDedCols &&
                      DEDUCTION_COLS.map(([k, l]) => (
                        <th key={k} className="px-4 py-3 text-right">
                          {l}
                        </th>
                      ))}
                    <th className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => setShowDedCols((v) => !v)}
                        title={
                          showDedCols
                            ? "Hide the deduction columns"
                            : "Show the deduction columns"
                        }
                        className="inline-flex items-center gap-1 uppercase tracking-wide transition-colors hover:text-indigo-500 dark:hover:text-indigo-400"
                      >
                        Total deductions
                        <ChevronDown
                          className={`h-3 w-3 transition-transform ${
                            showDedCols ? "" : "-rotate-90"
                          }`}
                        />
                      </button>
                    </th>
                    <th className="px-5 py-3 text-right">Net paid</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                  {employees.map((e) => (
                    <Fragment key={e.key}>
                      <tr
                        onClick={() =>
                          setExpanded((x) => (x === e.key ? null : e.key))
                        }
                        className="cursor-pointer transition-colors hover:bg-indigo-50/60 dark:hover:bg-indigo-500/5"
                      >
                        <td className="px-5 py-3">
                          <p className="flex items-center gap-1.5 font-semibold">
                            {e.name}
                            <ChevronDown
                              className={`h-3.5 w-3.5 shrink-0 text-slate-400 transition-transform ${
                                expanded === e.key ? "rotate-180" : ""
                              }`}
                            />
                          </p>
                          <p className="text-xs text-slate-400">
                            {e.kra_pin || "no KRA PIN"} · {e.slips.length}{" "}
                            payslip{e.slips.length === 1 ? "" : "s"}
                          </p>
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums">
                          {fmt(e.gross)}
                        </td>
                        {showDedCols &&
                          DEDUCTION_COLS.map(([k]) => (
                            <td
                              key={k}
                              className="px-4 py-3 text-right tabular-nums text-rose-500"
                            >
                              {fmt(e[k])}
                            </td>
                          ))}
                        <td className="px-4 py-3 text-right font-semibold tabular-nums text-rose-600">
                          {fmt(e.deductions)}
                        </td>
                        <td className="px-5 py-3 text-right font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                          {fmt(e.net)}
                        </td>
                      </tr>
                      {expanded === e.key && (
                        <tr className="bg-slate-50/60 dark:bg-white/[0.02]">
                          <td
                            colSpan={showDedCols ? 9 : 4}
                            className="px-5 pb-4 pt-1.5"
                          >
                            <table className="w-full text-xs">
                              <thead>
                                <tr className="border-b border-slate-200/80 text-left text-[10px] font-bold uppercase tracking-wide text-slate-400 dark:border-white/5">
                                  <th className="py-1.5 pl-4">Payslip</th>
                                  <th className="px-3 py-1.5 text-right">
                                    Gross
                                  </th>
                                  {showDedCols &&
                                    DEDUCTION_COLS.map(([k, l]) => (
                                      <th
                                        key={k}
                                        className="px-3 py-1.5 text-right"
                                      >
                                        {l}
                                      </th>
                                    ))}
                                  <th className="px-3 py-1.5 text-right">
                                    Deductions
                                  </th>
                                  <th className="py-1.5 pr-1 text-right">
                                    Net
                                  </th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                                {e.slips.map((s) => (
                                  <tr
                                    key={s.id}
                                    onClick={() =>
                                      s.paymentId
                                        ? downloadSlip(s)
                                        : setDetail(s)
                                    }
                                    title={
                                      s.paymentId
                                        ? "Click to download the receipt"
                                        : "Click for the deduction breakdown"
                                    }
                                    className="cursor-pointer transition-colors hover:bg-indigo-50/60 dark:hover:bg-indigo-500/5"
                                  >
                                    <td className="py-2.5 pl-4">
                                      <span className="font-mono font-semibold">
                                        {s.payslip_number}
                                      </span>
                                      <span className="ml-2 text-slate-400">
                                        {periodName(s.period, true)}
                                      </span>
                                      <Badge
                                        tone={
                                          RUN_TONES[s.run_status] ?? "slate"
                                        }
                                        className="ml-2"
                                      >
                                        {s.run_status}
                                      </Badge>
                                    </td>
                                    <td className="px-3 py-2.5 text-right tabular-nums">
                                      {fmt(s.gross)}
                                    </td>
                                    {showDedCols &&
                                      DEDUCTION_COLS.map(([k]) => (
                                        <td
                                          key={k}
                                          className="px-3 py-2.5 text-right tabular-nums text-rose-500"
                                        >
                                          {colVal(s, k)}
                                        </td>
                                      ))}
                                    <td className="px-3 py-2.5 text-right font-semibold tabular-nums text-rose-600">
                                      {fmt(s.total_deductions)}
                                    </td>
                                    <td className="py-2.5 pr-1 text-right">
                                      <div className="flex items-center justify-end gap-2">
                                        <span className="font-semibold tabular-nums">
                                          {fmt(s.net)}
                                        </span>
                                        <button
                                          onClick={(ev) => {
                                            ev.stopPropagation();
                                            downloadSlip(s);
                                          }}
                                          disabled={pdfBusy === s.id}
                                          className="rounded-lg p-1 text-slate-400 transition-colors hover:bg-indigo-50 hover:text-indigo-600 dark:hover:bg-indigo-500/10"
                                          aria-label={`Download ${s.payslip_number}`}
                                        >
                                          <FileDown className="h-3.5 w-3.5" />
                                        </button>
                                      </div>
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-slate-200 bg-slate-50/60 text-xs font-bold dark:border-white/10 dark:bg-white/[0.02]">
                    <td className="px-5 py-3">
                      {employees.length} employee
                      {employees.length === 1 ? "" : "s"} · {visible.length}{" "}
                      payslip{visible.length === 1 ? "" : "s"}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {fmt(totals.gross)}
                    </td>
                    {showDedCols &&
                      DEDUCTION_COLS.map(([k]) => (
                        <td
                          key={k}
                          className="px-4 py-3 text-right tabular-nums text-rose-600"
                        >
                          {fmt(totals[k])}
                        </td>
                      ))}
                    <td className="px-4 py-3 text-right tabular-nums text-rose-600">
                      {fmt(totals.deductions)}
                    </td>
                    <td className="px-5 py-3 text-right tabular-nums text-emerald-600 dark:text-emerald-400">
                      {fmt(totals.net)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </Card>
        )}
      </div>
      )}

      <DeductionsModal slip={detail} onClose={() => setDetail(null)} />
    </DashboardLayout>
  );
}
