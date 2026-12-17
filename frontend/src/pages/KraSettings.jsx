import {
  Banknote,
  CalendarClock,
  FileCheck2,
  Percent,
  Settings2,
  Target,
  Wand2,
} from "lucide-react";
import { useEffect, useState } from "react";
import DashboardLayout from "../components/DashboardLayout";
import PageHero from "../components/PageHero";
import { Badge, Card, Spinner } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { api, BRANCH_ROLES } from "../lib/api";
import { kraNav } from "../lib/kraNav";

const STORAGE_KEY = "kra_auto_generation";
const FILINGS = ["VAT 3 return", "PAYE return", "Income tax instalment"];
const FREQUENCIES = ["On statutory due dates", "Daily", "Weekly"];

// What the applied tax figure counts — stored in the global POS
// defaults under `tax` (`rate` %, `include_payroll`, `payroll_items`).
const TAX_MODES = [
  {
    key: "rate",
    icon: Percent,
    title: "Tax rate only",
    desc: "Apply just the set tax rate on sales — payroll deductions stay out of the tax total.",
    include_payroll: false,
  },
  {
    key: "rate_payroll",
    icon: Banknote,
    title: "Tax rate + payroll deductions",
    desc: "The set tax rate plus the enabled payroll deductions all count toward the tax total.",
    include_payroll: true,
  },
];

const DEDUCTIONS = [
  { key: "paye", label: "PAYE", sub: "Pay As You Earn" },
  { key: "nssf", label: "NSSF", sub: "National Social Security Fund" },
  { key: "sha", label: "SHA", sub: "Social Health Authority" },
  { key: "ahl", label: "AHL", sub: "Affordable Housing Levy" },
];

const ALL_DEDUCTIONS = { paye: true, nssf: true, sha: true, ahl: true };

function Toggle({ checked, onChange, label }) {
  return (
    <button
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={onChange}
      className={`relative h-6 w-11 shrink-0 cursor-pointer rounded-full transition-colors duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-[#060a14] ${
        checked
          ? "bg-gradient-to-r from-indigo-600 to-violet-600 shadow-md shadow-indigo-600/30"
          : "bg-slate-200 hover:bg-slate-300 dark:bg-white/10 dark:hover:bg-white/15"
      }`}
    >
      <span
        className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform duration-200 ${
          checked ? "translate-x-[22px]" : "translate-x-0.5"
        }`}
      />
    </button>
  );
}

export default function KraSettings() {
  const { user } = useAuth();
  const toast = useToast();
  const [autoGen, setAutoGen] = useState(
    () => localStorage.getItem(STORAGE_KEY) === "true"
  );
  const [frequency, setFrequency] = useState(FREQUENCIES[0]);
  const [filings, setFilings] = useState(() => new Set(FILINGS));

  // Tax scope — lives in the global POS defaults so the compliance
  // endpoint applies it consistently for every viewer.
  const [defaults, setDefaults] = useState(null);
  const [taxMode, setTaxMode] = useState("rate_payroll");
  const [taxRate, setTaxRate] = useState("16");
  const [payrollItems, setPayrollItems] = useState(ALL_DEDUCTIONS);
  const [savingTax, setSavingTax] = useState(false);
  const [sampleTarget, setSampleTarget] = useState("10000");
  const [sampleTol, setSampleTol] = useState("2");
  const [savingSample, setSavingSample] = useState(false);
  const canEditTax = !BRANCH_ROLES.has(user?.role);

  useEffect(() => {
    api("/branches/pos-defaults/")
      .then((data) => {
        const settings = data?.settings ?? {};
        setDefaults(settings);
        setTaxMode(
          settings.tax?.include_payroll === false
            ? "rate"
            : "rate_payroll"
        );
        setTaxRate(String(settings.tax?.rate ?? 16));
        setPayrollItems({
          ...ALL_DEDUCTIONS,
          ...(settings.tax?.payroll_items ?? {}),
        });
        setSampleTarget(String(settings.sample?.target ?? 10000));
        setSampleTol(String(settings.sample?.tolerance ?? 2));
      })
      .catch((err) => toast.error(err.message));
  }, [toast]);

  // Merge `patch` into the stored `tax` group and write the whole
  // settings object back — PosDefaultsView replaces `data` wholesale.
  const saveTax = async (patch, rollback) => {
    setSavingTax(true);
    try {
      const settings = {
        ...(defaults ?? {}),
        tax: { ...(defaults?.tax ?? {}), ...patch },
      };
      const data = await api("/branches/pos-defaults/", {
        method: "PATCH",
        body: { settings },
      });
      setDefaults(data?.settings ?? settings);
      toast.success("Tax settings saved.");
    } catch (err) {
      rollback?.();
      toast.error(err.message);
    } finally {
      setSavingTax(false);
    }
  };

  const selectTaxMode = (mode) => {
    if (!canEditTax || savingTax || mode.key === taxMode) return;
    const prev = taxMode;
    setTaxMode(mode.key);
    saveTax(
      { include_payroll: mode.include_payroll },
      () => setTaxMode(prev)
    );
  };

  const commitTaxRate = () => {
    const stored = String(defaults?.tax?.rate ?? 16);
    let rate = parseFloat(taxRate);
    if (!Number.isFinite(rate) || rate < 0 || rate > 100) {
      setTaxRate(stored);
      return;
    }
    rate = Math.round(rate * 100) / 100;
    setTaxRate(String(rate));
    if (String(rate) === stored) return;
    saveTax({ rate }, () => setTaxRate(stored));
  };

  const toggleDeduction = (key) => {
    if (!canEditTax || savingTax) return;
    const prev = payrollItems;
    const next = { ...payrollItems, [key]: !payrollItems[key] };
    setPayrollItems(next);
    saveTax({ payroll_items: next }, () => setPayrollItems(prev));
  };

  // Sample report settings — stored under `sample` in the POS
  // defaults; the /kra/sample page tallies real records to `target`.
  const saveSample = async (patch, rollback) => {
    setSavingSample(true);
    try {
      const settings = {
        ...(defaults ?? {}),
        sample: { ...(defaults?.sample ?? {}), ...patch },
      };
      const data = await api("/branches/pos-defaults/", {
        method: "PATCH",
        body: { settings },
      });
      setDefaults(data?.settings ?? settings);
      toast.success("Sample settings saved.");
    } catch (err) {
      rollback?.();
      toast.error(err.message);
    } finally {
      setSavingSample(false);
    }
  };

  const commitSampleTarget = () => {
    const stored = String(defaults?.sample?.target ?? 10000);
    const v = parseFloat(sampleTarget);
    if (!Number.isFinite(v) || v <= 0) {
      setSampleTarget(stored);
      return;
    }
    const t = Math.round(v * 100) / 100;
    setSampleTarget(String(t));
    if (String(t) === stored) return;
    saveSample({ target: t }, () => setSampleTarget(stored));
  };

  const commitSampleTol = () => {
    const stored = String(defaults?.sample?.tolerance ?? 2);
    let v = parseFloat(sampleTol);
    if (!Number.isFinite(v) || v < 0 || v > 50) {
      setSampleTol(stored);
      return;
    }
    v = Math.round(v * 100) / 100;
    setSampleTol(String(v));
    if (String(v) === stored) return;
    saveSample({ tolerance: v }, () => setSampleTol(stored));
  };

  const toggleAutoGen = () => {
    setAutoGen((v) => {
      localStorage.setItem(STORAGE_KEY, String(!v));
      return !v;
    });
  };

  const toggleFiling = (name) =>
    setFilings((s) => {
      const next = new Set(s);
      next.has(name) ? next.delete(name) : next.add(name);
      return next;
    });

  return (
    <DashboardLayout nav={kraNav(user)} title="KRA Settings">
      <div className="mx-auto max-w-3xl space-y-6">
        {/* Page header */}
        <PageHero
          icon={Settings2}
          title="KRA settings"
          sub="Control how returns and filings are generated."
          className="mb-0"
        />

        {/* Tax calculation */}
        <Card className="overflow-hidden">
          <div className="flex items-center justify-between gap-3 border-b border-slate-200/80 bg-gradient-to-r from-indigo-500/[0.05] to-violet-500/[0.06] px-5 py-4 dark:border-white/5 dark:from-indigo-500/10 dark:to-violet-500/10">
            <h3 className="font-display font-semibold">Tax calculation</h3>
            <Badge tone="indigo">
              {taxMode === "rate"
                ? "Tax rate only"
                : "Rate + payroll"}
            </Badge>
          </div>

          <div className="space-y-3 p-4 sm:p-5">
            <p className="text-sm text-slate-500 dark:text-slate-400">
              Choose what is applied in the tax total on the KRA books —
              just the set tax rate, or the rate plus payroll deductions.
            </p>

            <div className="flex items-center gap-3.5 rounded-xl border border-slate-200/80 p-4 dark:border-white/10">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-teal-500 to-emerald-600 text-white shadow-md shadow-teal-600/25">
                <Percent className="h-5 w-5" />
              </span>
              <div className="min-w-0 flex-1">
                <label
                  htmlFor="tax-rate"
                  className="block text-sm font-semibold"
                >
                  Tax rate
                </label>
                <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
                  Applied to sales and purchases (VAT-inclusive estimate).
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  id="tax-rate"
                  type="number"
                  min="0"
                  max="100"
                  step="0.01"
                  value={taxRate}
                  disabled={!canEditTax || savingTax}
                  onChange={(e) => setTaxRate(e.target.value)}
                  onBlur={commitTaxRate}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") e.currentTarget.blur();
                  }}
                  className="w-20 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-right text-sm font-semibold tabular-nums disabled:opacity-60 dark:border-white/10 dark:bg-white/5"
                />
                <span className="text-sm font-semibold text-slate-400">
                  %
                </span>
              </div>
            </div>

            {TAX_MODES.map((mode) => {
              const on = taxMode === mode.key;
              const Icon = mode.icon;
              return (
                <button
                  key={mode.key}
                  type="button"
                  disabled={!canEditTax || savingTax}
                  onClick={() => selectTaxMode(mode)}
                  className={`flex w-full items-start gap-3.5 rounded-xl border p-4 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                    on
                      ? "border-indigo-400 bg-indigo-50/60 ring-1 ring-indigo-400/40 dark:border-indigo-400/60 dark:bg-indigo-500/10"
                      : "border-slate-200/80 hover:border-indigo-300/60 hover:bg-indigo-50/40 dark:border-white/10 dark:hover:border-indigo-400/30 dark:hover:bg-indigo-500/[0.06]"
                  }`}
                >
                  <span
                    className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-white shadow-md ${
                      on
                        ? "bg-gradient-to-br from-indigo-500 to-violet-600 shadow-indigo-600/25"
                        : "bg-slate-300 shadow-slate-400/20 dark:bg-white/10"
                    }`}
                  >
                    <Icon className="h-5 w-5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold">
                      {mode.title}
                    </span>
                    <span className="mt-0.5 block text-sm leading-relaxed text-slate-500 dark:text-slate-400">
                      {mode.desc}
                    </span>
                  </span>
                  <span
                    className={`mt-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 transition-colors ${
                      on
                        ? "border-indigo-600 dark:border-indigo-400"
                        : "border-slate-300 dark:border-white/20"
                    }`}
                  >
                    {on && (
                      <span className="h-2.5 w-2.5 rounded-full bg-indigo-600 dark:bg-indigo-400" />
                    )}
                  </span>
                </button>
              );
            })}

            {taxMode === "rate_payroll" && (
              <div className="animate-fade-up space-y-3 rounded-xl border border-dashed border-indigo-300/60 bg-indigo-50/40 p-4 dark:border-indigo-400/25 dark:bg-indigo-500/[0.05]">
                <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Payroll deductions applied
                </p>
                {DEDUCTIONS.map((d) => (
                  <div
                    key={d.key}
                    className="flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-semibold">{d.label}</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {d.sub}
                      </p>
                    </div>
                    <Toggle
                      checked={payrollItems[d.key]}
                      onChange={() => toggleDeduction(d.key)}
                      label={`Include ${d.label} in the tax total`}
                    />
                  </div>
                ))}
              </div>
            )}

            {savingTax && (
              <p className="flex items-center gap-2 text-xs text-slate-400">
                <Spinner className="h-3.5 w-3.5" /> Saving…
              </p>
            )}
            {!canEditTax && (
              <p className="text-xs text-slate-400">
                Only company staff can change the tax calculation.
              </p>
            )}
          </div>
        </Card>

        {/* Sample report */}
        <Card className="overflow-hidden">
          <div className="flex items-center justify-between gap-3 border-b border-slate-200/80 bg-gradient-to-r from-indigo-500/[0.05] to-violet-500/[0.06] px-5 py-4 dark:border-white/5 dark:from-indigo-500/10 dark:to-violet-500/10">
            <h3 className="font-display font-semibold">Sample report</h3>
            <Badge tone="indigo">
              KES {Number(sampleTarget || 0).toLocaleString()} ±
              {sampleTol}%
            </Badge>
          </div>

          <div className="space-y-3 p-4 sm:p-5">
            <p className="text-sm text-slate-500 dark:text-slate-400">
              The Sample page builds a labelled sample report — it
              randomly picks real receipts, expenses, stock-ins and
              payslips from the filtered period until each category
              tallies to the target amount (within the tolerance). Live
              records only — nothing is written back to the books.
            </p>

            <div className="flex items-center gap-3.5 rounded-xl border border-slate-200/80 p-4 dark:border-white/10">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-violet-500 to-purple-600 text-white shadow-md shadow-violet-600/25">
                <Target className="h-5 w-5" />
              </span>
              <div className="min-w-0 flex-1">
                <label
                  htmlFor="sample-target"
                  className="block text-sm font-semibold"
                >
                  Target amount
                </label>
                <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
                  Each category tallies to roughly this amount.
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  id="sample-target"
                  type="number"
                  min="1"
                  step="0.01"
                  value={sampleTarget}
                  disabled={!canEditTax || savingSample}
                  onChange={(e) => setSampleTarget(e.target.value)}
                  onBlur={commitSampleTarget}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") e.currentTarget.blur();
                  }}
                  className="w-28 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-right text-sm font-semibold tabular-nums disabled:opacity-60 dark:border-white/10 dark:bg-white/5"
                />
                <span className="text-sm font-semibold text-slate-400">
                  KES
                </span>
              </div>
            </div>

            <div className="flex items-center gap-3.5 rounded-xl border border-slate-200/80 p-4 dark:border-white/10">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-slate-500 to-slate-600 text-white shadow-md shadow-slate-600/25">
                <Percent className="h-5 w-5" />
              </span>
              <div className="min-w-0 flex-1">
                <label
                  htmlFor="sample-tol"
                  className="block text-sm font-semibold"
                >
                  Tolerance
                </label>
                <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
                  Accepted drift above or below the target (±%).
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  id="sample-tol"
                  type="number"
                  min="0"
                  max="50"
                  step="0.01"
                  value={sampleTol}
                  disabled={!canEditTax || savingSample}
                  onChange={(e) => setSampleTol(e.target.value)}
                  onBlur={commitSampleTol}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") e.currentTarget.blur();
                  }}
                  className="w-20 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-right text-sm font-semibold tabular-nums disabled:opacity-60 dark:border-white/10 dark:bg-white/5"
                />
                <span className="text-sm font-semibold text-slate-400">
                  %
                </span>
              </div>
            </div>

            {savingSample && (
              <p className="flex items-center gap-2 text-xs text-slate-400">
                <Spinner className="h-3.5 w-3.5" /> Saving…
              </p>
            )}
          </div>
        </Card>

        {/* Automation */}
        <Card className="overflow-hidden">
          <div className="flex items-center justify-between gap-3 border-b border-slate-200/80 bg-gradient-to-r from-indigo-500/[0.05] to-violet-500/[0.06] px-5 py-4 dark:border-white/5 dark:from-indigo-500/10 dark:to-violet-500/10">
            <h3 className="font-display font-semibold">Automation</h3>
            <Badge tone={autoGen ? "emerald" : "slate"}>
              {autoGen ? "Enabled" : "Disabled"}
            </Badge>
          </div>

          <div className="p-4 sm:p-5">
            <div className="flex items-start gap-3.5 rounded-xl border border-slate-200/80 p-4 transition-colors hover:border-indigo-300/60 hover:bg-indigo-50/40 dark:border-white/10 dark:hover:border-indigo-400/30 dark:hover:bg-indigo-500/[0.06]">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 text-white shadow-md shadow-indigo-600/25">
                <Wand2 className="h-5 w-5" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold">Auto generation</p>
                <p className="mt-0.5 text-sm leading-relaxed text-slate-500 dark:text-slate-400">
                  Automatically generate KRA returns and filings from recorded
                  transactions.
                </p>
              </div>
              <Toggle
                checked={autoGen}
                onChange={toggleAutoGen}
                label="Toggle auto generation"
              />
            </div>

            {autoGen && (
              <div className="mt-4 animate-fade-up space-y-4 rounded-xl border border-dashed border-indigo-300/60 bg-indigo-50/40 p-4 dark:border-indigo-400/25 dark:bg-indigo-500/[0.05]">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    <CalendarClock className="h-4 w-4" /> Frequency
                  </span>
                  <select
                    value={frequency}
                    onChange={(e) => setFrequency(e.target.value)}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium dark:border-white/10 dark:bg-white/5"
                  >
                    {FREQUENCIES.map((f) => (
                      <option key={f} value={f}>
                        {f}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    <FileCheck2 className="h-4 w-4" /> Filings to generate
                  </p>
                  <div className="mt-2.5 flex flex-wrap gap-2">
                    {FILINGS.map((name) => {
                      const on = filings.has(name);
                      return (
                        <button
                          key={name}
                          onClick={() => toggleFiling(name)}
                          className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition-all ${
                            on
                              ? "bg-gradient-to-r from-indigo-600 to-violet-600 text-white shadow-md shadow-indigo-600/25"
                              : "bg-white text-slate-500 ring-1 ring-slate-200 hover:bg-slate-50 hover:text-slate-700 dark:bg-white/5 dark:text-slate-400 dark:ring-white/10 dark:hover:bg-white/10"
                          }`}
                        >
                          {name}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </div>
        </Card>
      </div>
    </DashboardLayout>
  );
}
