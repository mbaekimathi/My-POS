import {
  ChevronRight,
  CircleDollarSign,
  Play,
  Settings2,
  UsersRound,
  Wallet,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import DashboardLayout from "../components/DashboardLayout";
import PageHero from "../components/PageHero";
import { Badge, Button, Card, ErrorState, Spinner } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { api, roleBase } from "../lib/api";

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const STATUS_TONES = { DRAFT: "slate", APPROVED: "indigo", PAID: "emerald" };

const fmt = (v) =>
  Number(v ?? 0).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const fieldCls =
  "rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm text-slate-900 shadow-sm transition-all hover:border-slate-300 focus:outline-none focus:ring-4 focus:border-indigo-500 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:focus:border-indigo-400";

export default function PayrollRuns() {
  const { user: me } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const base = roleBase(me);
  const canManage =
    me?.is_staff ||
    ["ADMIN", "IT_SUPPORT", "COMPANY_MANAGER", "COMPANY_ACCOUNTANT"].includes(
      me?.role
    );

  const nav = [
    {
      icon: UsersRound,
      label: "HR Management",
      to: `${base}/hr-management`,
    },
    {
      icon: Wallet,
      label: "Payroll",
      to: `${base}/hr-management/payroll/portal`,
    },
    {
      icon: Settings2,
      label: "Payroll Settings",
      to: `${base}/hr-management/payroll`,
    },
    { icon: CircleDollarSign, label: "Payroll Runs", active: true },
  ];

  const now = new Date();
  const [runs, setRuns] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [year, setYear] = useState(now.getFullYear());
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    try {
      setRuns(await api("/payroll/runs/"));
      setLoadError(null);
    } catch (err) {
      setLoadError(err.message);
      toast.error(err.message);
    }
  }, [toast]);

  useEffect(() => {
    load();
  }, [load]);

  const create = async () => {
    setCreating(true);
    try {
      const run = await api("/payroll/runs/", {
        method: "POST",
        body: { period_year: year, period_month: month },
      });
      toast.success(`Payroll ${run.period_label} drafted.`);
      navigate(`${base}/hr-management/payroll/runs/${run.id}`);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setCreating(false);
    }
  };

  return (
    <DashboardLayout nav={nav} title="Payroll — Runs">
      <div className="mx-auto max-w-5xl">
        <PageHero
          icon={CircleDollarSign}
          title="Payroll runs"
          sub="Draft a month's payroll, approve it, then mark it paid — payslip numbers lock on approval."
        >
          {canManage && (
            <div className="flex flex-wrap items-center gap-2">
              <select
                className={fieldCls}
                value={month}
                onChange={(e) => setMonth(Number(e.target.value))}
                aria-label="Payroll month"
              >
                {MONTHS.map((m, i) => (
                  <option key={m} value={i + 1}>
                    {m}
                  </option>
                ))}
              </select>
              <select
                className={fieldCls}
                value={year}
                onChange={(e) => setYear(Number(e.target.value))}
                aria-label="Payroll year"
              >
                {Array.from({ length: 5 }, (_, i) => now.getFullYear() - 2 + i).map(
                  (y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  )
                )}
              </select>
              <Button loading={creating} onClick={create}>
                <Play className="h-4 w-4" />
                New run
              </Button>
            </div>
          )}
        </PageHero>

        {!runs ? (
          <Card>
            {loadError ? (
              <ErrorState message={loadError} onRetry={load} />
            ) : (
              <div className="flex justify-center py-16">
                <Spinner />
              </div>
            )}
          </Card>
        ) : runs.length === 0 ? (
          <Card className="flex flex-col items-center gap-2 px-6 py-16 text-center">
            <CircleDollarSign className="h-10 w-10 text-slate-300 dark:text-slate-600" />
            <p className="text-sm font-medium text-slate-500 dark:text-slate-400">
              No payroll runs yet — draft the first month above.
            </p>
          </Card>
        ) : (
          <Card className="overflow-hidden p-0">
            <div className="overflow-x-auto scroll-slim">
              <table className="w-full min-w-[46rem] text-sm">
                <thead>
                  <tr className="border-b border-slate-200/80 bg-slate-50/60 text-left text-[10px] font-bold uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                    <th className="px-5 py-3">Period</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Payslips</th>
                    <th className="px-4 py-3 text-right">Gross</th>
                    <th className="px-4 py-3 text-right">Net pay</th>
                    <th className="px-4 py-3">Created by</th>
                    <th className="w-10 px-4 py-3" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                  {runs.map((run) => (
                    <tr
                      key={run.id}
                      onClick={() =>
                        navigate(
                          `${base}/hr-management/payroll/runs/${run.id}`
                        )
                      }
                      className="cursor-pointer transition-colors hover:bg-indigo-50/60 dark:hover:bg-indigo-500/5"
                    >
                      <td className="px-5 py-3.5 font-semibold">
                        {MONTHS[run.period_month - 1]} {run.period_year}
                      </td>
                      <td className="px-4 py-3.5">
                        <Badge tone={STATUS_TONES[run.status] ?? "slate"}>
                          {run.status}
                        </Badge>
                      </td>
                      <td className="px-4 py-3.5 text-right tabular-nums">
                        {run.payslip_count}
                      </td>
                      <td className="px-4 py-3.5 text-right tabular-nums">
                        {fmt(run.total_gross)}
                      </td>
                      <td className="px-4 py-3.5 text-right font-semibold tabular-nums">
                        {fmt(run.total_net)}
                      </td>
                      <td className="px-4 py-3.5 text-slate-500 dark:text-slate-400">
                        {run.created_by_name ?? "—"}
                      </td>
                      <td className="px-4 py-3.5 text-right">
                        <ChevronRight className="ml-auto h-4 w-4 text-slate-300" />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )}
      </div>
    </DashboardLayout>
  );
}
