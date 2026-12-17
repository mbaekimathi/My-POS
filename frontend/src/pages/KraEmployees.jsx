import { ReceiptText, Search, UsersRound } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import DashboardLayout from "../components/DashboardLayout";
import DateFilter from "../components/DateFilter";
import ModalShell from "../components/ModalShell";
import PageHero from "../components/PageHero";
import {
  Card,
  ErrorState,
  Spinner,
} from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { api } from "../lib/api";
import { KRA_FILTER_KEY, iso, useDateRange } from "../lib/dateRange";
import { kraNav } from "../lib/kraNav";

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

const inputCls =
  "rounded-xl border border-slate-200 bg-white py-2 pl-9 pr-3.5 text-sm text-slate-900 shadow-sm transition-all hover:border-slate-300 focus:border-indigo-500 focus:outline-none focus:ring-4 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:hover:border-white/20 dark:focus:border-indigo-400";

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
              <DeductionRow
                key={s.name}
                label={s.name}
                value={s.amount}
              />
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

export default function KraEmployees() {
  const { user } = useAuth();
  const toast = useToast();
  const nav = kraNav(user);

  const [slips, setSlips] = useState([]);
  const [q, setQ] = useState("");
  const { range, onRange } = useDateRange();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [detail, setDetail] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setSlips(await api("/payroll/payslips/"));
      setLoadError(null);
    } catch (err) {
      setLoadError(err.message);
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    load();
  }, [load]);

  const needle = q.trim().toLowerCase();
  const visible = slips.filter((s) => {
    // Shared KRA filter — a payslip counts when its payroll month
    // overlaps the selected range.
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
      (s.employee_code ?? "").toLowerCase().includes(needle) ||
      s.payslip_number.toLowerCase().includes(needle) ||
      (s.breakdown?.employee?.kra_pin ?? "")
        .toLowerCase()
        .includes(needle)
    );
  });

  const totals = visible.reduce(
    (t, s) => ({
      gross: t.gross + Number(s.gross || 0),
      deductions: t.deductions + Number(s.total_deductions || 0),
      net: t.net + Number(s.net || 0),
    }),
    { gross: 0, deductions: 0, net: 0 }
  );

  return (
    <DashboardLayout nav={nav} title="Employees">
      <div className="mx-auto max-w-6xl">
        <PageHero
          icon={UsersRound}
          title="Employees"
          sub="Paid payslips and their deductions — for PAYE and statutory filing."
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

        <DateFilter
          onChange={onRange}
          persistKey={KRA_FILTER_KEY}
          className="mb-6"
        />

        {loading ? (
          <div className="flex justify-center py-16">
            <Spinner />
          </div>
        ) : loadError && slips.length === 0 ? (
          <Card>
            <ErrorState message={loadError} onRetry={load} />
          </Card>
        ) : visible.length === 0 ? (
          <Card className="flex flex-col items-center gap-2 px-6 py-16 text-center">
            <ReceiptText className="h-10 w-10 text-slate-300 dark:text-slate-600" />
            <p className="text-sm font-medium text-slate-500 dark:text-slate-400">
              {needle || range.from || range.to
                ? "No payslips match your filters."
                : "No paid payslips yet — mark a payroll run as Paid first."}
            </p>
          </Card>
        ) : (
          <Card className="overflow-hidden p-0">
            {/* Mobile: compact cards */}
            <ul className="divide-y divide-slate-100 sm:hidden dark:divide-white/5">
              {visible.map((s) => (
                <li key={s.id}>
                  <button
                    type="button"
                    onClick={() => setDetail(s)}
                    className="w-full px-4 py-3.5 text-left transition-colors hover:bg-indigo-50/60 dark:hover:bg-indigo-500/5"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold">
                          {s.employee_name}
                        </p>
                        <p className="truncate font-mono text-[11px] text-slate-400">
                          {s.payslip_number} · {periodName(s.period, true)}
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="font-semibold tabular-nums">
                          {fmt(s.net)}
                        </p>
                        <p className="text-[11px] tabular-nums text-rose-500">
                          −{fmt(s.total_deductions)}
                        </p>
                      </div>
                    </div>
                  </button>
                </li>
              ))}
            </ul>

            {/* Tablet / desktop: table */}
            <div className="hidden overflow-x-auto scroll-slim sm:block">
              <table className="w-full min-w-[64rem] text-sm">
                <thead>
                  <tr className="border-b border-slate-200/80 bg-slate-50/60 text-left text-[10px] font-bold uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                    <th className="px-5 py-3">Employee</th>
                    <th className="px-4 py-3">Payslip</th>
                    <th className="px-4 py-3 text-right">Gross</th>
                    <th className="px-4 py-3 text-right">PAYE</th>
                    <th className="px-4 py-3 text-right">NSSF</th>
                    <th className="px-4 py-3 text-right">SHA</th>
                    <th className="px-4 py-3 text-right">AHL</th>
                    <th className="px-4 py-3 text-right">Other</th>
                    <th className="px-4 py-3 text-right">Deductions</th>
                    <th className="px-5 py-3 text-right">Net pay</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                  {visible.map((s) => (
                    <tr
                      key={s.id}
                      onClick={() => setDetail(s)}
                      className="cursor-pointer transition-colors hover:bg-indigo-50/60 dark:hover:bg-indigo-500/5"
                    >
                      <td className="px-5 py-3">
                        <p className="font-semibold">{s.employee_name}</p>
                        <p className="text-xs text-slate-400">
                          {s.employee_code} ·{" "}
                          {s.breakdown?.employee?.kra_pin || "no KRA PIN"}
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        <span className="font-mono text-xs font-semibold">
                          {s.payslip_number}
                        </span>
                        <span className="block text-xs text-slate-400">
                          {periodName(s.period)}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        {fmt(s.gross)}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums text-rose-500">
                        {fmt(s.paye)}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums text-rose-500">
                        {fmt(s.nssf)}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums text-rose-500">
                        {fmt(s.sha)}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums text-rose-500">
                        {fmt(s.ahl)}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums text-rose-500">
                        {fmt(s.other_deductions)}
                      </td>
                      <td className="px-4 py-3 text-right font-semibold tabular-nums text-rose-600">
                        {fmt(s.total_deductions)}
                      </td>
                      <td className="px-5 py-3 text-right font-semibold tabular-nums">
                        {fmt(s.net)}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-slate-200 bg-slate-50/60 text-xs font-bold dark:border-white/10 dark:bg-white/[0.02]">
                    <td className="px-5 py-3" colSpan={2}>
                      {visible.length} payslip
                      {visible.length === 1 ? "" : "s"}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {fmt(totals.gross)}
                    </td>
                    <td colSpan={4} />
                    <td className="px-4 py-3 text-right tabular-nums text-rose-600">
                      {fmt(totals.deductions)}
                    </td>
                    <td className="px-5 py-3 text-right tabular-nums">
                      {fmt(totals.net)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </Card>
        )}
      </div>

      <DeductionsModal slip={detail} onClose={() => setDetail(null)} />
    </DashboardLayout>
  );
}
