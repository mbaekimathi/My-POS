import {
  ArrowDownToLine,
  HandCoins,
  Package,
  PiggyBank,
  Wallet,
} from "lucide-react";
import { Fragment, useCallback, useEffect, useState } from "react";
import { fmtNum, Panel } from "../components/analytics";
import DashboardLayout from "../components/DashboardLayout";
import DateFilter from "../components/DateFilter";
import KraViewToggle from "../components/KraViewToggle";
import PageHero from "../components/PageHero";
import { SampleBanner } from "../components/SampleReport";
import { Card, ErrorState, Spinner, StatCard } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { api } from "../lib/api";
import { useBranchPick } from "../lib/branchPick";
import {
  KRA_FILTER_KEY,
  todayRange,
  useDateRange,
  withRange,
} from "../lib/dateRange";
import { useKraSample, useKraView } from "../lib/kraView";
import { kraNav } from "../lib/kraNav";

const selectCls =
  "rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm text-slate-900 shadow-sm transition-all hover:border-slate-300 focus:border-indigo-500 focus:outline-none focus:ring-4 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:hover:border-white/20 dark:focus:border-indigo-400";

const sumLines = (lines) =>
  lines.reduce((s, l) => s + Number(l.amount ?? 0), 0);

export default function KraRevenue() {
  const { user } = useAuth();
  const toast = useToast();
  const [branch, setBranch] = useBranchPick(user);
  const { range, onRange } = useDateRange(todayRange());
  const { view, selectView } = useKraView();

  const [compliance, setCompliance] = useState(null);
  const [branches, setBranches] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);

  const {
    data: sample,
    loading: sampleLoading,
    error: sampleError,
    reload: loadSample,
  } = useKraSample(range, { branch, enabled: view === "sample" });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = withRange(range);
      if (branch) params.set("branch", branch);
      const qs = params.toString() ? `?${params.toString()}` : "";
      const [c, b] = await Promise.all([
        api(`/kra/compliance/${qs}`),
        api("/branches/"),
      ]);
      setCompliance(c);
      setBranches(Array.isArray(b) ? b : (b.branches ?? []));
      setLoadError(null);
    } catch (err) {
      setLoadError(err.message);
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [branch, range, toast]);

  useEffect(() => {
    if (view === "actual") load();
  }, [view, load]);

  const booksByKey = Object.fromEntries(
    (compliance?.books ?? []).map((b) => [b.key, b])
  );
  const blines = (key) =>
    Object.fromEntries(
      (booksByKey[key]?.lines ?? []).map((l) => [l.label, l])
    );
  const amt = (key, label) =>
    Math.abs(Number(blines(key)[label]?.amount ?? 0));
  const num = (v) => Number(v ?? 0);

  const actualGroups = [
    {
      key: "revenue",
      label: "Revenue",
      lines: [
        {
          label: "Sales collected",
          sub: `${booksByKey.collections?.count ?? 0} payments received`,
          amount: num(booksByKey.collections?.total),
        },
        {
          label: "Sales on credit — still owed",
          sub: `${booksByKey.debtors?.count ?? 0} unpaid receipts`,
          amount: num(booksByKey.debtors?.total),
        },
      ],
    },
    {
      key: "expenses",
      label: "Expenses cost",
      lines: [
        {
          label: "Fixed costs (rent, bills)",
          sub: "monthly bills prorated to the period",
          amount: amt("expenses", "Fixed costs"),
        },
        { label: "Daily expenses", amount: amt("expenses", "Daily expenses") },
        {
          label: "Salaries & wages",
          sub: "monthly payroll prorated to the period",
          amount: amt("expenses", "Salaries & wages"),
        },
        { label: "Salary advances", amount: amt("expenses", "Salary advances") },
        {
          label: "Refunds to customers",
          amount: amt("expenses", "Returns & refunds"),
        },
      ],
    },
    {
      key: "stock",
      label: "Stock cost",
      lines: [
        {
          label: "Stock purchases",
          sub: `${blines("expenses")["Stock purchases"]?.count ?? 0} purchases`,
          amount: amt("expenses", "Stock purchases"),
        },
      ],
    },
    {
      key: "drawings",
      label: "Drawings",
      lines: [
        { label: "Banked", amount: amt("cashbook", "Banked") },
        {
          label: "Owner drawings",
          amount: amt("cashbook", "Owner drawings"),
        },
        {
          label: "Transaction costs",
          amount: amt("cashbook", "Transaction costs"),
        },
      ],
    },
  ];

  const catByKey = Object.fromEntries(
    (sample?.categories ?? []).map((c) => [c.key, c])
  );
  const pickedSales = catByKey.sales?.rows ?? [];
  const cashPicked = pickedSales.filter((r) => r.kind === "SALE");
  const creditPicked = pickedSales.filter((r) => r.kind === "CREDIT");
  const sampleGroups = [
    {
      key: "revenue",
      label: "Revenue",
      lines: [
        {
          label: "Sales collected",
          sub: `${cashPicked.length} sampled receipts`,
          amount: sumLines(cashPicked),
        },
        {
          label: "Sales on credit — still owed",
          sub: `${creditPicked.length} sampled receipts`,
          amount: sumLines(creditPicked),
        },
      ],
    },
    {
      key: "expenses",
      label: "Expenses cost",
      lines: [
        {
          label: "Daily expenses",
          sub: `${catByKey.expenses?.count ?? 0} sampled`,
          amount: num(catByKey.expenses?.achieved),
        },
        {
          label: "Salaries & wages",
          sub: `${catByKey.payroll?.count ?? 0} sampled payslips`,
          amount: num(catByKey.payroll?.achieved),
        },
      ],
    },
    {
      key: "stock",
      label: "Stock cost",
      lines: [
        {
          label: "Stock purchases",
          sub: `${catByKey.stock?.count ?? 0} sampled purchases`,
          amount: num(catByKey.stock?.achieved),
        },
      ],
    },
    {
      key: "drawings",
      label: "Drawings",
      lines: [
        {
          label: "Banked & owner drawings",
          sub: `${catByKey.drawings?.count ?? 0} sampled`,
          amount: num(catByKey.drawings?.achieved),
        },
      ],
    },
  ];

  const groups = view === "sample" ? sampleGroups : actualGroups;
  const totals = Object.fromEntries(
    groups.map((g) => [g.key, sumLines(g.lines)])
  );
  const net =
    (totals.revenue ?? 0) -
    (totals.expenses ?? 0) -
    (totals.stock ?? 0) -
    (totals.drawings ?? 0);

  const CARDS = [
    {
      key: "revenue",
      icon: ArrowDownToLine,
      label: "Revenue",
      tone: "emerald",
      sub: "collected + still owed",
    },
    {
      key: "expenses",
      icon: Wallet,
      label: "Expenses cost",
      tone: "amber",
      sub: "bills, salaries & refunds",
    },
    {
      key: "stock",
      icon: Package,
      label: "Stock cost",
      tone: "indigo",
      sub: "stock purchases",
    },
    {
      key: "drawings",
      icon: PiggyBank,
      label: "Drawings",
      tone: "violet",
      sub: "banked + owner drawings",
    },
  ];

  const busy = view === "sample" ? sampleLoading : loading;
  const err = view === "sample" ? sampleError : loadError;
  const ready = view === "sample" ? sample : compliance;

  return (
    <DashboardLayout nav={kraNav(user)} title="Revenue">
      <div className="mx-auto max-w-4xl">
        <PageHero
          icon={HandCoins}
          tone="emerald"
          title="Revenue"
          sub="Revenue, expenses cost, stock cost and drawings for the filtered period."
        >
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
        </PageHero>

        <div className="mb-6 flex flex-wrap items-center gap-3">
          <DateFilter
            onChange={onRange}
            defaultMode="day"
            persistKey={KRA_FILTER_KEY}
          />
          <div className="ml-auto">
            <KraViewToggle view={view} onChange={selectView} />
          </div>
        </div>

        {view === "sample" && <SampleBanner />}
        {busy && !ready ? (
          <div className="flex justify-center py-20">
            <Spinner />
          </div>
        ) : err && !ready ? (
          <Card>
            <ErrorState
              message={err}
              onRetry={view === "sample" ? loadSample : load}
            />
          </Card>
        ) : (
          <>
            <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {CARDS.map((c) => (
                <StatCard
                  key={c.key}
                  icon={c.icon}
                  label={c.label}
                  value={fmtNum(totals[c.key])}
                  sub={c.sub}
                  tone={c.tone}
                />
              ))}
            </div>

            <Panel
              icon={HandCoins}
              title="Summary"
              sub={
                view === "sample"
                  ? "Money in vs money out for the filtered period (KES) — GENERATED SAMPLE"
                  : "Money in vs money out for the filtered period (KES)"
              }
              tone="from-slate-600 to-slate-800"
            >
              <table className="w-full border-collapse">
                <thead>
                  <tr className="border-b border-slate-200/80 dark:border-white/10">
                    <th className="py-2.5 pl-5 pr-3 text-left text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                      Account
                    </th>
                    <th className="whitespace-nowrap py-2.5 pl-3 pr-5 text-right text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                      Amount
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-50 dark:divide-white/[0.04]">
                  {groups.map((g) => (
                    <Fragment key={g.key}>
                      <tr>
                        <td
                          colSpan={2}
                          className="pb-1 pl-5 pr-3 pt-4 text-[10px] font-bold uppercase tracking-[0.18em] text-slate-400 dark:text-slate-500"
                        >
                          {g.label}
                        </td>
                      </tr>
                      {g.lines.map((l, i) => (
                        <tr key={i}>
                          <td className="py-2 pl-5 pr-3 text-sm text-slate-600 dark:text-slate-300">
                            {l.label}
                            {l.sub && (
                              <span className="ml-1.5 text-xs text-slate-400 dark:text-slate-500">
                                {l.sub}
                              </span>
                            )}
                          </td>
                          <td
                            className={`whitespace-nowrap py-2 pl-3 pr-5 text-right text-sm font-semibold tabular-nums ${
                              g.key === "revenue"
                                ? "text-emerald-600 dark:text-emerald-400"
                                : "text-rose-600 dark:text-rose-400"
                            }`}
                          >
                            {fmtNum(l.amount)}
                          </td>
                        </tr>
                      ))}
                      <tr>
                        <td className="py-2 pl-5 pr-3 text-sm font-bold">
                          {g.label} — total
                        </td>
                        <td
                          className={`whitespace-nowrap py-2 pl-3 pr-5 text-right text-sm font-bold tabular-nums ${
                            g.key === "revenue"
                              ? "text-emerald-600 dark:text-emerald-400"
                              : "text-rose-600 dark:text-rose-400"
                          }`}
                        >
                          {fmtNum(totals[g.key])}
                        </td>
                      </tr>
                    </Fragment>
                  ))}
                  <tr className="border-t-2 border-slate-200 dark:border-white/10">
                    <td className="py-2.5 pl-5 pr-3 text-sm font-bold">
                      Net position
                      <span className="ml-1.5 text-xs font-normal text-slate-400 dark:text-slate-500">
                        revenue − expenses − stock − drawings
                      </span>
                    </td>
                    <td
                      className={`whitespace-nowrap py-2.5 pl-3 pr-5 text-right text-sm font-bold tabular-nums ${
                        net >= 0
                          ? "text-emerald-600 dark:text-emerald-400"
                          : "text-rose-600 dark:text-rose-400"
                      }`}
                    >
                      {net >= 0 ? "+" : "−"}
                      {fmtNum(Math.abs(net))}
                    </td>
                  </tr>
                </tbody>
              </table>
            </Panel>
          </>
        )}
      </div>
    </DashboardLayout>
  );
}
