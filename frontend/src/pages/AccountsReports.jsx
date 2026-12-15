import { CalendarDays, ChevronRight } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import DashboardLayout from "../components/DashboardLayout";
import DateFilter from "../components/DateFilter";
import { useDateRange, withRange } from "../lib/dateRange";
import { Card, ErrorState, Spinner } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { accountsNav } from "../lib/accountsNav";
import { api, roleBase } from "../lib/api";
import { useBranchPick } from "../lib/branchPick";

const fmtNum = (v) =>
  Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 });

const fmtD = (v) =>
  new Date(`${v}T00:00:00`).toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });

const selectCls =
  "rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm text-slate-900 shadow-sm transition-all hover:border-slate-300 focus:border-indigo-500 focus:outline-none focus:ring-4 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:hover:border-white/20 dark:focus:border-indigo-400";

const COLUMNS = [
  ["sales_total", "Sales"],
  ["credits_total", "Credits"],
  ["gifts_total", "Gifts"],
  ["expenses_total", "Expenses"],
  ["stock_bought_total", "Stock bought"],
  ["prepayments_total", "Prepayments"],
];

export default function AccountsReports() {
  const { user } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const base = roleBase(user);

  const nav = accountsNav(base);

  const { range, onRange } = useDateRange();
  const [days, setDays] = useState([]);
  const [branches, setBranches] = useState([]);
  const [branch, setBranch] = useBranchPick(user);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);

  useEffect(() => {
    api("/branches/")
      .then(setBranches)
      .catch(() => setBranches([]));
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = withRange(range);
      if (branch) params.set("branch", branch);
      const qs = params.toString();
      setDays(await api(`/reports/daily/${qs ? `?${qs}` : ""}`));
      setLoadError(null);
    } catch (err) {
      setLoadError(err.message);
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [branch, range, toast]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <DashboardLayout nav={nav} title="Daily Reports">
      <div className="mx-auto max-w-6xl">
        <div className="mb-6 flex flex-wrap items-start gap-3.5">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-600 to-violet-600 text-white shadow-md shadow-indigo-600/25">
            <CalendarDays className="h-5.5 w-5.5" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="font-display text-xl font-bold sm:text-2xl">
              Daily Reports
            </h2>
            <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
              Every day with activity — click a day to view the full report.
            </p>
          </div>
          <select
            value={branch}
            onChange={(e) => setBranch(e.target.value)}
            className={`${selectCls} w-full sm:w-auto`}
            aria-label="Filter by branch"
          >
            <option value="">All branches</option>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name} — {b.location}
              </option>
            ))}
          </select>
        </div>

        <DateFilter onChange={onRange} className="mb-6" />

        {loading ? (
          <div className="flex justify-center py-16">
            <Spinner />
          </div>
        ) : loadError && days.length === 0 ? (
          <Card>
            <ErrorState message={loadError} onRetry={load} />
          </Card>
        ) : days.length === 0 ? (
          <Card className="flex flex-col items-center gap-2 px-6 py-16 text-center">
            <CalendarDays className="h-10 w-10 text-slate-300 dark:text-slate-600" />
            <p className="text-sm font-medium text-slate-500 dark:text-slate-400">
              No activity recorded yet.
            </p>
          </Card>
        ) : (
          <Card className="overflow-hidden p-0">
            {/* Mobile: compact cards — fits the screen, no sideways scroll */}
            <ul className="divide-y divide-slate-100 sm:hidden dark:divide-white/5">
              {days.map((d) => (
                <li
                  key={d.date}
                  onClick={() =>
                    navigate(
                      `${base}/accounts/reports/${d.date}${
                        branch ? `?branch=${branch}` : ""
                      }`
                    )
                  }
                  className="cursor-pointer px-4 py-3.5 transition-colors hover:bg-indigo-50/60 dark:hover:bg-indigo-500/5"
                >
                  <div className="flex items-center gap-2">
                    <p className="font-display font-bold">{fmtD(d.date)}</p>
                    <ChevronRight className="ml-auto h-4 w-4 shrink-0 text-slate-300 dark:text-slate-600" />
                  </div>
                  <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1">
                    {COLUMNS.map(([key, label]) => (
                      <div
                        key={key}
                        className="flex items-baseline justify-between gap-2"
                      >
                        <dt className="text-xs text-slate-400">{label}</dt>
                        <dd className="text-xs font-semibold tabular-nums">
                          {Number(d[key]) ? (
                            fmtNum(d[key])
                          ) : (
                            <span className="text-slate-300 dark:text-slate-600">
                              —
                            </span>
                          )}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </li>
              ))}
            </ul>

            {/* Tablet / desktop: table */}
            <div className="hidden overflow-x-auto scroll-slim sm:block">
              <table className="w-full min-w-[60rem] text-sm">
                <thead>
                  <tr className="border-b border-slate-200/80 bg-slate-50/60 text-left text-[10px] font-bold uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                    <th className="px-5 py-3">Date</th>
                    {COLUMNS.map(([, label]) => (
                      <th
                        key={label}
                        className="px-4 py-3 text-right"
                      >
                        {label}
                      </th>
                    ))}
                    <th className="w-8 px-3 py-3" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                  {days.map((d) => (
                    <tr
                      key={d.date}
                      onClick={() =>
                        navigate(
                          `${base}/accounts/reports/${d.date}${
                            branch ? `?branch=${branch}` : ""
                          }`
                        )
                      }
                      className="cursor-pointer transition-colors hover:bg-indigo-50/60 dark:hover:bg-indigo-500/5"
                    >
                      <td className="px-5 py-3.5">
                        <span className="font-display font-bold">
                          {fmtD(d.date)}
                        </span>
                      </td>
                      {COLUMNS.map(([key]) => (
                        <td
                          key={key}
                          className="px-4 py-3.5 text-right tabular-nums"
                        >
                          {Number(d[key]) ? (
                            <span className="font-semibold">
                              {fmtNum(d[key])}
                            </span>
                          ) : (
                            <span className="text-slate-300 dark:text-slate-600">
                              —
                            </span>
                          )}
                        </td>
                      ))}
                      <td className="px-3 py-3.5 text-slate-300 dark:text-slate-600">
                        <ChevronRight className="h-4 w-4" />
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
