import { FileText, Landmark } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { fmtNum, Panel } from "../components/analytics";
import DashboardLayout from "../components/DashboardLayout";
import DateFilter from "../components/DateFilter";
import KraReportModal from "../components/KraReportModal";
import PageHero from "../components/PageHero";
import KraViewToggle from "../components/KraViewToggle";
import { SampleBanner } from "../components/SampleReport";
import { Button, Card, ErrorState, Spinner } from "../components/ui";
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

export default function Kra() {
  const { user } = useAuth();
  const toast = useToast();
  const [branch, setBranch] = useBranchPick(user);
  const { range, onRange } = useDateRange(todayRange());

  const { view, selectView } = useKraView();
  const [compliance, setCompliance] = useState(null);
  const [branches, setBranches] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [reportOpen, setReportOpen] = useState(false);

  // Books-of-account PDF — the checked sections ride ?sections= on the
  // same from/to/branch scope as the page.
  const reportPath = (sections) => {
    const params = withRange(range);
    if (branch) params.set("branch", branch);
    params.set("sections", sections.join(","));
    // Follow the page's Actual | Generated toggle — the endpoint builds
    // the report from the labelled sample when generated is picked.
    if (view === "sample") params.set("view", "generated");
    return `/kra/compliance/pdf/?${params.toString()}`;
  };
  const reportName = () =>
    `books-of-account${view === "sample" ? "-sample" : ""}-${
      range?.from || "start"
    }_${range?.to || new Date().toISOString().slice(0, 10)}.pdf`;

  // Generated view — the labelled sample tallied to the settings
  // target over the same shared date filter.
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
  const fmtKes = (v) => fmtNum(Math.round(num(v)));

  // Simple trial balance — Debit = money in (received + owed to you),
  // Credit = money out (costs paid + taxes owed to KRA). The tax rows
  // mirror the KRA settings selection: the VAT row carries the set
  // rate, and only the enabled payroll deductions appear.
  const includePayrollTax = compliance?.tax?.include_payroll !== false;
  const payrollItems = compliance?.tax?.payroll_items ?? {
    paye: true,
    nssf: true,
    sha: true,
    ahl: true,
  };
  const DED_ROWS = [
    { key: "paye", label: "PAYE", line: "PAYE withheld" },
    { key: "nssf", label: "NSSF", line: "NSSF" },
    { key: "sha", label: "SHA", line: "SHA" },
    { key: "ahl", label: "Housing Levy (AHL)", line: "Housing Levy (AHL)" },
  ];
  const taxRows =
    compliance?.tax == null
      ? [
          {
            label: "Taxes owed to KRA",
            sub: "PAYE · NSSF · SHA · levy · VAT",
            cr:
              amt("payroll", "PAYE withheld") +
              amt("payroll", "NSSF") +
              amt("payroll", "SHA") +
              amt("payroll", "Housing Levy (AHL)") +
              amt("vat", "Net payable"),
          },
        ]
      : [
          {
            label: `VAT on sales — ${fmtNum(compliance.tax.rate ?? 16)}%`,
            sub: "Est. output on the filtered sales",
            cr: num(compliance.tax.vat),
          },
          ...(includePayrollTax
            ? DED_ROWS.filter((d) => payrollItems[d.key] !== false).map(
                (d) => ({
                  label: d.label,
                  sub: "Payroll deduction — prorated to the period",
                  cr: num(compliance.tax.payroll_amounts?.[d.key]),
                })
              )
            : []),
        ];
  const tbDebits = [
    {
      label: "Sales collected (cash)",
      sub: `${booksByKey.collections?.count ?? 0} payments received`,
      dr: num(booksByKey.collections?.total),
    },
    {
      label: "Sales on credit — still owed",
      sub: `${booksByKey.debtors?.count ?? 0} unpaid receipts`,
      dr: num(booksByKey.debtors?.total),
    },
  ];
  const tbCredits = [
    {
      label: "Stock bought",
      sub: `${blines("expenses")["Stock purchases"]?.count ?? 0} purchases`,
      cr: amt("expenses", "Stock purchases"),
    },
    {
      label: "Fixed costs (rent, bills)",
      sub: "monthly bills prorated to the period",
      cr: amt("expenses", "Fixed costs"),
    },
    { label: "Daily expenses", cr: amt("expenses", "Daily expenses") },
    {
      label: "Salaries & wages",
      sub: "monthly payroll prorated to the period",
      cr: amt("expenses", "Salaries & wages"),
    },
    {
      label: "Salary advances",
      sub: "cash advanced to staff",
      cr: amt("expenses", "Salary advances"),
    },
    {
      label: "Refunds to customers",
      cr: amt("expenses", "Returns & refunds"),
    },
    { section: "Taxes owed to KRA" },
    ...taxRows,
  ];

  // Generated view — the same Accounts table, built from the sample
  // report's picked records instead of the compliance books.
  const catByKey = Object.fromEntries(
    (sample?.categories ?? []).map((c) => [c.key, c])
  );
  const pickedSales = catByKey.sales?.rows ?? [];
  const cashPicked = pickedSales.filter((r) => r.kind === "SALE");
  const creditPicked = pickedSales.filter((r) => r.kind === "CREDIT");
  const pickedSlipRows = catByKey.payroll?.rows ?? [];
  const sumRows = (rows, key = "amount") =>
    rows.reduce((s, r) => s + Number(r[key] ?? 0), 0);
  const stax = sample?.tax;
  const sRate = Number(stax?.rate ?? 16) / 100;
  const sDebits = [
    {
      label: "Sales collected (cash)",
      sub: `${cashPicked.length} sampled receipts`,
      dr: sumRows(cashPicked),
    },
    {
      label: "Sales on credit — still owed",
      sub: `${creditPicked.length} sampled receipts`,
      dr: sumRows(creditPicked),
    },
  ];
  const sCredits = [
    {
      label: "Stock bought",
      sub: `${catByKey.stock?.count ?? 0} sampled purchases`,
      cr: num(catByKey.stock?.achieved),
    },
    {
      label: "Daily expenses",
      sub: `${catByKey.expenses?.count ?? 0} sampled`,
      cr: num(catByKey.expenses?.achieved),
    },
    {
      label: "Salaries & wages",
      sub: `${catByKey.payroll?.count ?? 0} sampled payslips`,
      cr: num(catByKey.payroll?.achieved),
    },
    { section: "Taxes owed to KRA" },
    {
      label: `VAT on sales — ${fmtNum(stax?.rate ?? 16)}%`,
      sub: "Est. output on the sampled sales",
      cr:
        (num(catByKey.sales?.achieved) * sRate) / (1 + sRate || 1),
    },
    ...(stax?.include_payroll !== false
      ? DED_ROWS.filter(
          (d) => stax?.payroll_items?.[d.key] !== false
        ).map((d) => ({
          label: d.label,
          sub: "Payroll deduction — sampled payslips",
          cr: sumRows(pickedSlipRows, d.key),
        }))
      : []),
  ];

  const drRows = view === "sample" ? sDebits : tbDebits;
  const crRows = view === "sample" ? sCredits : tbCredits;
  const tbDrTotal = drRows.reduce((s, r) => s + (r.dr ?? 0), 0);
  const tbCrTotal = crRows.reduce((s, r) => s + (r.cr ?? 0), 0);
  const tbNet = tbDrTotal - tbCrTotal;
  const tbRows = [
    { section: "Money in" },
    ...drRows,
    { section: "Money out" },
    ...crRows,
    {
      label: "Totals",
      strong: true,
      dr: tbDrTotal,
      cr: tbCrTotal,
    },
    {
      label: "Net position",
      sub: "money in − money out",
      strong: true,
      net: tbNet,
    },
  ];

  return (
    <DashboardLayout nav={kraNav(user)} title="KRA">
      <div className="mx-auto max-w-4xl">
        <PageHero
          icon={Landmark}
          title="KRA · Books of account"
          sub="Every account and its balance for the filtered period."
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
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setReportOpen(true)}
          >
            <FileText className="h-3.5 w-3.5" />
            Report
          </Button>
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
        {(view === "sample" ? sampleLoading : loading) &&
        !(view === "sample" ? sample : compliance) ? (
          <div className="flex justify-center py-20">
            <Spinner />
          </div>
        ) : (view === "sample" ? sampleError : loadError) &&
          !(view === "sample" ? sample : compliance) ? (
          <Card>
            <ErrorState
              message={view === "sample" ? sampleError : loadError}
              onRetry={view === "sample" ? loadSample : load}
            />
          </Card>
        ) : (
          <Panel
            icon={Landmark}
            title="Accounts"
            sub={
              view === "sample"
                ? "Debit / credit for the filtered period (KES) — GENERATED SAMPLE"
                : "Debit / credit for the filtered period (KES)"
            }
            tone="from-slate-600 to-slate-800"
          >
            <table className="w-full border-collapse">
              <thead>
                <tr className="border-b border-slate-200/80 dark:border-white/10">
                  <th className="py-2.5 pl-5 pr-3 text-left text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                    Account
                  </th>
                  <th className="whitespace-nowrap px-3 py-2.5 text-right text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                    Debit (Dr)
                  </th>
                  <th className="whitespace-nowrap py-2.5 pl-3 pr-5 text-right text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                    Credit (Cr)
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-50 dark:divide-white/[0.04]">
                {tbRows.map((r, i) =>
                  r.section ? (
                    <tr key={i}>
                      <td
                        colSpan={3}
                        className="pb-1 pl-5 pr-3 pt-4 text-[10px] font-bold uppercase tracking-[0.18em] text-slate-400 dark:text-slate-500"
                      >
                        {r.section}
                      </td>
                    </tr>
                  ) : (
                    <tr
                      key={i}
                      className={
                        r.strong
                          ? "border-t-2 border-slate-200 dark:border-white/10"
                          : ""
                      }
                    >
                      <td
                        className={`py-2 pl-5 pr-3 text-sm ${
                          r.strong
                            ? "font-bold"
                            : "text-slate-600 dark:text-slate-300"
                        }`}
                      >
                        {r.label}
                        {r.sub && (
                          <span className="ml-1.5 text-xs text-slate-400 dark:text-slate-500">
                            {r.sub}
                          </span>
                        )}
                      </td>
                      {r.net != null ? (
                        <td
                          colSpan={2}
                          className={`whitespace-nowrap py-2 pl-3 pr-5 text-right text-sm font-bold tabular-nums ${
                            r.net >= 0
                              ? "text-emerald-600 dark:text-emerald-400"
                              : "text-rose-600 dark:text-rose-400"
                          }`}
                        >
                          {r.net >= 0 ? "+" : "−"}
                          {fmtKes(Math.abs(r.net))}
                        </td>
                      ) : (
                        <>
                          <td
                            className={`whitespace-nowrap px-3 py-2 text-right text-sm tabular-nums text-emerald-600 dark:text-emerald-400 ${
                              r.strong ? "font-bold" : "font-semibold"
                            }`}
                          >
                            {r.dr == null ? "" : fmtKes(r.dr)}
                          </td>
                          <td
                            className={`whitespace-nowrap py-2 pl-3 pr-5 text-right text-sm tabular-nums text-rose-600 dark:text-rose-400 ${
                              r.strong ? "font-bold" : "font-semibold"
                            }`}
                          >
                            {r.cr == null ? "" : fmtKes(r.cr)}
                          </td>
                        </>
                      )}
                    </tr>
                  )
                )}
              </tbody>
            </table>
            <p className="border-t border-slate-100 px-5 py-2.5 text-[11px] text-slate-400 dark:border-white/5 dark:text-slate-500">
              <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                Dr = money in
              </span>
              {" — collected from sales + still owed · "}
              <span className="font-semibold text-rose-600 dark:text-rose-400">
                Cr = money out
              </span>
              {" — costs paid + taxes owed to KRA."}
            </p>
          </Panel>
        )}
      </div>
      <KraReportModal
        open={reportOpen}
        generated={view === "sample"}
        pathFor={reportPath}
        filename={reportName}
        onClose={() => setReportOpen(false)}
      />
    </DashboardLayout>
  );
}
