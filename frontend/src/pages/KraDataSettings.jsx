import {
  Banknote,
  CalendarClock,
  CalendarRange,
  Check,
  Clock,
  FileCheck2,
  Landmark,
  Percent,
  ReceiptText,
  SlidersHorizontal,
  Target,
  Wand2,
} from "lucide-react";
import { useEffect, useState } from "react";
import DashboardLayout from "../components/DashboardLayout";
import PageHero from "../components/PageHero";
import { Badge, Button, Card, Spinner } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { api, API_BASE, BRANCH_ROLES } from "../lib/api";
import { kraNav } from "../lib/kraNav";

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

// Generated-data mode — a fixed KES target per category, or a
// percentage of that category's actual filtered total.
const GEN_MODES = [
  {
    key: "amount",
    icon: Banknote,
    title: "Fixed amount",
    desc: "Each category tallies to a set KES amount.",
  },
  {
    key: "percent",
    icon: Percent,
    title: "% of actual",
    desc: "Each category tallies to a share of its actual filtered total.",
  },
];

// Sample categories — keys must match the `/kra/sample/` response.
// A blank amount falls back to the shared default target.
const SAMPLE_CATEGORIES = [
  { key: "sales", label: "Sales", sub: "Paid + credit receipts" },
  { key: "gifts", label: "Gifts", sub: "Issued gift receipts" },
  { key: "expenses", label: "Expenses", sub: "Recorded expense entries" },
  { key: "stock", label: "Stock purchases", sub: "Stock-in movements" },
  { key: "payroll", label: "Payslips", sub: "Prorated payslip gross" },
  { key: "drawings", label: "Drawings", sub: "Till drawings" },
];

function Toggle({ checked, onChange, label }) {
  return (
    <button
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={onChange}
      className={`group relative h-7 w-[52px] shrink-0 cursor-pointer rounded-full p-1 transition-colors duration-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-[#060a14] ${
        checked
          ? "bg-gradient-to-r from-indigo-600 to-violet-600 shadow-inner"
          : "bg-slate-300 shadow-inner hover:bg-slate-400/80 dark:bg-white/15 dark:hover:bg-white/20"
      }`}
    >
      <span
        className={`absolute top-1/2 -translate-y-1/2 flex h-5 w-5 items-center justify-center rounded-full bg-white shadow-md ring-1 ring-black/5 transition-all duration-300 ${
          checked ? "left-[26px]" : "left-1"
        }`}
      >
        <Check
          className={`h-3 w-3 text-indigo-600 transition-opacity duration-200 ${
            checked ? "opacity-100" : "opacity-0"
          }`}
        />
      </span>
    </button>
  );
}

export default function KraDataSettings() {
  const { user } = useAuth();
  const toast = useToast();

  const [defaults, setDefaults] = useState(null);
  const canEdit = !BRANCH_ROLES.has(user?.role);

  // Tax scope — lives in the global POS defaults so the compliance
  // endpoint applies it consistently for every viewer.
  const [taxMode, setTaxMode] = useState("rate_payroll");
  const [taxRate, setTaxRate] = useState("16");
  const [payrollItems, setPayrollItems] = useState(ALL_DEDUCTIONS);
  const [savingTax, setSavingTax] = useState(false);

  // Sample report settings — `sample` group in the POS defaults; the
  // generated views tally real records to each category's target
  // (`sample.targets.<key>`), falling back to `sample.target`.
  const [sampleTarget, setSampleTarget] = useState("10000");
  const [sampleTol, setSampleTol] = useState("2");
  const [targets, setTargets] = useState({});
  const [sampleMode, setSampleMode] = useState("amount");
  const [samplePercent, setSamplePercent] = useState("10");
  const [percents, setPercents] = useState({});
  // How many receipts the generated sales split into
  // (`sample.receipt_count`) — blank samples real receipts at random.
  const [receiptCount, setReceiptCount] = useState("");
  const [savingSample, setSavingSample] = useState(false);

  // Filings automation — `automation` group in the POS defaults
  // (`enabled`, `frequency`, `filings`, `start_time`, `end_time`,
  // `receipts_per_day`, `receipts_min`/`max`, `amount_min`/`max`,
  // `cron_key`, `last_run`).
  const [autoGen, setAutoGen] = useState(false);
  const [frequency, setFrequency] = useState(FREQUENCIES[0]);
  const [filings, setFilings] = useState(() => new Set(FILINGS));
  const [savingAuto, setSavingAuto] = useState(false);
  const [genStart, setGenStart] = useState("08:00");
  const [genEnd, setGenEnd] = useState("18:00");
  const [genCountMin, setGenCountMin] = useState("20");
  const [genCountMax, setGenCountMax] = useState("20");
  const [genAmtMin, setGenAmtMin] = useState("10000");
  const [genAmtMax, setGenAmtMax] = useState("10000");
  const [lastRun, setLastRun] = useState(null);
  const [running, setRunning] = useState(false);
  // Month backfill — "Generate month" posts ?from=YYYY-MM-01&to=… the
  // endpoint fills each day at that day's seeded quota (idempotent).
  const [backfillMonth, setBackfillMonth] = useState(() => {
    const d = new Date();
    d.setDate(1);
    d.setMonth(d.getMonth() - 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  });
  const [backfilling, setBackfilling] = useState(false);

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
        const catTargets = settings.sample?.targets ?? {};
        setTargets(
          Object.fromEntries(
            SAMPLE_CATEGORIES.map((c) => [
              c.key,
              catTargets[c.key] != null ? String(catTargets[c.key]) : "",
            ])
          )
        );
        setSampleMode(
          settings.sample?.mode === "percent" ? "percent" : "amount"
        );
        setSamplePercent(String(settings.sample?.percent ?? 10));
        const catPcts = settings.sample?.target_percents ?? {};
        setPercents(
          Object.fromEntries(
            SAMPLE_CATEGORIES.map((c) => [
              c.key,
              catPcts[c.key] != null ? String(catPcts[c.key]) : "",
            ])
          )
        );
        setReceiptCount(
          settings.sample?.receipt_count != null
            ? String(settings.sample.receipt_count)
            : ""
        );
        const auto = settings.automation ?? {};
        setAutoGen(auto.enabled === true);
        if (auto.frequency && FREQUENCIES.includes(auto.frequency)) {
          setFrequency(auto.frequency);
        }
        if (Array.isArray(auto.filings)) {
          setFilings(
            new Set(auto.filings.filter((f) => FILINGS.includes(f)))
          );
        }
        setGenStart(auto.start_time ?? "08:00");
        setGenEnd(auto.end_time ?? "18:00");
        setGenCountMin(
          String(auto.receipts_min ?? auto.receipts_per_day ?? 20)
        );
        setGenCountMax(
          String(auto.receipts_max ?? auto.receipts_per_day ?? 20)
        );
        const baseTarget =
          catTargets.sales ?? settings.sample?.target ?? 10000;
        setGenAmtMin(String(auto.amount_min ?? baseTarget));
        setGenAmtMax(String(auto.amount_max ?? baseTarget));
        setLastRun(auto.last_run ?? null);
      })
      .catch((err) => toast.error(err.message));
  }, [toast]);

  // Merge `patch` into one settings group and write the whole
  // settings object back — PosDefaultsView replaces `data` wholesale.
  const save = async (group, patch, done, rollback) => {
    try {
      const settings = {
        ...(defaults ?? {}),
        [group]: { ...(defaults?.[group] ?? {}), ...patch },
      };
      const data = await api("/branches/pos-defaults/", {
        method: "PATCH",
        body: { settings },
      });
      setDefaults(data?.settings ?? settings);
      toast.success(done);
    } catch (err) {
      rollback?.();
      toast.error(err.message);
    }
  };

  const saveTax = async (patch, rollback) => {
    setSavingTax(true);
    try {
      await save("tax", patch, "Tax settings saved.", rollback);
    } finally {
      setSavingTax(false);
    }
  };

  const selectTaxMode = (mode) => {
    if (!canEdit || savingTax || mode.key === taxMode) return;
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
    if (!canEdit || savingTax) return;
    const prev = payrollItems;
    const next = { ...payrollItems, [key]: !payrollItems[key] };
    setPayrollItems(next);
    saveTax({ payroll_items: next }, () => setPayrollItems(prev));
  };

  const saveSample = async (patch, rollback) => {
    setSavingSample(true);
    try {
      await save("sample", patch, "Data generation settings saved.", rollback);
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

  const commitCatTarget = (key) => {
    const stored = { ...(defaults?.sample?.targets ?? {}) };
    const raw = (targets[key] ?? "").trim();
    const prev = targets[key];
    const next = { ...stored };
    if (!raw) {
      delete next[key];
    } else {
      const v = parseFloat(raw);
      if (!Number.isFinite(v) || v <= 0) {
        setTargets({
          ...targets,
          [key]: stored[key] != null ? String(stored[key]) : "",
        });
        return;
      }
      next[key] = Math.round(v * 100) / 100;
    }
    setTargets({
      ...targets,
      [key]: next[key] != null ? String(next[key]) : "",
    });
    if (JSON.stringify(next) === JSON.stringify(stored)) return;
    saveSample({ targets: next }, () =>
      setTargets((t) => ({ ...t, [key]: prev }))
    );
  };

  const selectSampleMode = (mode) => {
    if (!canEdit || savingSample || mode === sampleMode) return;
    const prev = sampleMode;
    setSampleMode(mode);
    saveSample({ mode }, () => setSampleMode(prev));
  };

  const commitReceiptCount = () => {
    const stored = defaults?.sample?.receipt_count;
    const raw = receiptCount.trim();
    if (!raw) {
      if (stored == null) {
        setReceiptCount("");
        return;
      }
      setReceiptCount("");
      saveSample({ receipt_count: null }, () =>
        setReceiptCount(String(stored))
      );
      return;
    }
    const v = parseInt(raw, 10);
    if (!Number.isFinite(v) || v < 1 || v > 500) {
      setReceiptCount(stored != null ? String(stored) : "");
      return;
    }
    setReceiptCount(String(v));
    if (stored === v) return;
    saveSample({ receipt_count: v }, () =>
      setReceiptCount(stored != null ? String(stored) : "")
    );
  };

  const commitSamplePercent = () => {
    const stored = String(defaults?.sample?.percent ?? 10);
    let v = parseFloat(samplePercent);
    if (!Number.isFinite(v) || v <= 0 || v > 100) {
      setSamplePercent(stored);
      return;
    }
    v = Math.round(v * 100) / 100;
    setSamplePercent(String(v));
    if (String(v) === stored) return;
    saveSample({ percent: v }, () => setSamplePercent(stored));
  };

  const commitCatPercent = (key) => {
    const stored = { ...(defaults?.sample?.target_percents ?? {}) };
    const raw = (percents[key] ?? "").trim();
    const prev = percents[key];
    const next = { ...stored };
    if (!raw) {
      delete next[key];
    } else {
      const v = parseFloat(raw);
      if (!Number.isFinite(v) || v <= 0 || v > 100) {
        setPercents({
          ...percents,
          [key]: stored[key] != null ? String(stored[key]) : "",
        });
        return;
      }
      next[key] = Math.round(v * 100) / 100;
    }
    setPercents({
      ...percents,
      [key]: next[key] != null ? String(next[key]) : "",
    });
    if (JSON.stringify(next) === JSON.stringify(stored)) return;
    saveSample({ target_percents: next }, () =>
      setPercents((p) => ({ ...p, [key]: prev }))
    );
  };

  const saveAuto = async (patch, rollback) => {
    setSavingAuto(true);
    try {
      await save("automation", patch, "Automation settings saved.", rollback);
    } finally {
      setSavingAuto(false);
    }
  };

  const toggleAutoGen = () => {
    if (!canEdit || savingAuto) return;
    const next = !autoGen;
    setAutoGen(next);
    saveAuto({ enabled: next }, () => setAutoGen(!next));
  };

  const selectFrequency = (v) => {
    if (!canEdit || savingAuto) return;
    const prev = frequency;
    setFrequency(v);
    saveAuto({ frequency: v }, () => setFrequency(prev));
  };

  const isPct = sampleMode === "percent";

  // Receipt generation window — the automation run endpoint stamps the
  // day's `receipts_per_day` receipts at random times inside the window
  // and splits the default daily target across them.
  const commitGenTime = (key, value, setter, fallback) => {
    if (!canEdit || savingAuto) return;
    const stored = String(defaults?.automation?.[key] ?? fallback);
    const v = (value ?? "").trim();
    if (!/^\d{2}:\d{2}$/.test(v) || v === stored) {
      setter(stored);
      return;
    }
    saveAuto({ [key]: v }, () => setter(stored));
  };

  // The day's receipt count and target are min–max ranges — the
  // generator draws a random value inside each per day so consecutive
  // days never look like a sequence. Either bound alone = a fixed
  // value; reversed bounds swap on commit.
  const commitGenRange = (keys, loState, hiState, setLo, setHi, cap, fallback) => {
    if (!canEdit || savingAuto) return;
    const auto = defaults?.automation ?? {};
    const [loKey, hiKey] = keys;
    const storedLo = String(auto[loKey] ?? fallback);
    const storedHi = String(auto[hiKey] ?? fallback);
    let lo = parseInt(loState, 10);
    let hi = parseInt(hiState, 10);
    if (!Number.isFinite(lo) && !Number.isFinite(hi)) {
      setLo(storedLo);
      setHi(storedHi);
      return;
    }
    if (!Number.isFinite(lo)) lo = hi;
    if (!Number.isFinite(hi)) hi = lo;
    lo = Math.min(cap, Math.max(1, lo));
    hi = Math.min(cap, Math.max(1, hi));
    if (lo > hi) [lo, hi] = [hi, lo];
    setLo(String(lo));
    setHi(String(hi));
    if (String(lo) === storedLo && String(hi) === storedHi) return;
    saveAuto({ [loKey]: lo, [hiKey]: hi }, () => {
      setLo(storedLo);
      setHi(storedHi);
    });
  };

  const commitGenCounts = () =>
    commitGenRange(
      ["receipts_min", "receipts_max"],
      genCountMin,
      genCountMax,
      setGenCountMin,
      setGenCountMax,
      500,
      defaults?.automation?.receipts_per_day ?? 20
    );

  const commitGenAmounts = () =>
    commitGenRange(
      ["amount_min", "amount_max"],
      genAmtMin,
      genAmtMax,
      setGenAmtMin,
      setGenAmtMax,
      100_000_000,
      targets.sales?.trim() ? targets.sales : sampleTarget || 10000
    );

  // "Run now" exercises the same endpoint the hourly cron hits — the
  // staff JWT stands in for the cron key.
  const runNow = async () => {
    if (!canEdit || running) return;
    setRunning(true);
    try {
      const res = await api("/kra/automation/run/", { method: "POST" });
      toast.success(
        res.created > 0
          ? `Generated ${res.created} receipt${res.created === 1 ? "" : "s"}.`
          : "Nothing new to generate — today's due slots are filled."
      );
      if (res.enabled === false) setAutoGen(false);
      setLastRun(new Date().toISOString());
    } catch (err) {
      toast.error(err.message);
    } finally {
      setRunning(false);
    }
  };

  // Backfill a whole month — each day fills its full due window at its
  // own seeded quota; already-filled slots are skipped, so re-running
  // only tops up what's missing.
  const runMonth = async () => {
    if (!canEdit || backfilling || !backfillMonth) return;
    const [y, m] = backfillMonth.split("-").map(Number);
    if (!y || !m) return;
    const last = new Date(y, m, 0).getDate();
    const monthEnd = `${backfillMonth}-${String(last).padStart(2, "0")}`;
    const today = new Date();
    const todayD = `${today.getFullYear()}-${String(
      today.getMonth() + 1
    ).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
    // A current/future month only fills up to today — later days have
    // no due slots yet.
    const end = monthEnd > todayD ? todayD : monthEnd;
    setBackfilling(true);
    try {
      const res = await api(
        `/kra/automation/run/?from=${backfillMonth}-01&to=${end}`,
        { method: "POST" }
      );
      toast.success(
        res.created > 0
          ? `Generated ${res.created} receipt${res.created === 1 ? "" : "s"} across ${res.days} day${res.days === 1 ? "" : "s"}.`
          : "Nothing new to generate — that period is already filled."
      );
      if (res.enabled === false) setAutoGen(false);
      setLastRun(new Date().toISOString());
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBackfilling(false);
    }
  };

  // Per-receipt estimate — a range shows the spread across the day
  // (lowest target ÷ most receipts → highest target ÷ fewest).
  const estLo =
    Number(genCountMax) > 0 ? Number(genAmtMin) / Number(genCountMax) : 0;
  const estHi =
    Number(genCountMin) > 0 ? Number(genAmtMax) / Number(genCountMin) : 0;
  const estFmt = (v) =>
    v.toLocaleString(undefined, { maximumFractionDigits: 0 });
  const perReceipt =
    Math.round(estLo) === Math.round(estHi)
      ? `≈ KES ${estFmt(estLo)} per receipt`
      : `≈ KES ${estFmt(estLo)}–${estFmt(estHi)} per receipt`;

  // The cron key is minted server-side the first time the defaults are
  // read with automation enabled — read it off `defaults` so the URL
  // appears as soon as the toggle's save lands, without a reload.
  const cronKey = defaults?.automation?.cron_key ?? "";

  const toggleFiling = (name) => {
    if (!canEdit || savingAuto) return;
    const next = new Set(filings);
    if (next.has(name)) next.delete(name);
    else next.add(name);
    const prev = filings;
    setFilings(next);
    saveAuto({ filings: [...next] }, () => setFilings(prev));
  };

  return (
    <DashboardLayout nav={kraNav(user)} title="KRA Data Setting">
      <div className="mx-auto max-w-3xl space-y-6">
        <PageHero
          icon={SlidersHorizontal}
          title="KRA Data Setting"
          sub="Tax calculation, generated-data targets and filings automation."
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
                  disabled={!canEdit || savingTax}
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
                  disabled={!canEdit || savingTax}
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
            {!canEdit && (
              <p className="text-xs text-slate-400">
                Only company staff can change the tax calculation.
              </p>
            )}
          </div>
        </Card>

        {/* Generated data amounts */}
        <Card className="overflow-hidden">
          <div className="flex items-center justify-between gap-3 border-b border-slate-200/80 bg-gradient-to-r from-indigo-500/[0.05] to-violet-500/[0.06] px-5 py-4 dark:border-white/5 dark:from-indigo-500/10 dark:to-violet-500/10">
            <h3 className="font-display font-semibold">
              Generated data amounts
            </h3>
            <Badge tone="indigo">
              {isPct
                ? `${samplePercent || 10}% of actual`
                : `KES ${Number(sampleTarget || 0).toLocaleString()}`}{" "}
              ±{sampleTol}%
            </Badge>
          </div>

          <div className="space-y-3 p-4 sm:p-5">
            <p className="text-sm text-slate-500 dark:text-slate-400">
              The Generated data views randomly pick real records from
              the filtered period until each category tallies to its
              target (within the tolerance). Live records only — nothing
              is written back to the books.
            </p>

            {/* Fixed amount vs % of actual */}
            <div className="grid grid-cols-1 gap-1.5 rounded-2xl bg-slate-100/80 p-1.5 sm:grid-cols-2 dark:bg-white/[0.04]">
              {GEN_MODES.map((m) => {
                const on = sampleMode === m.key;
                const Icon = m.icon;
                return (
                  <button
                    key={m.key}
                    type="button"
                    disabled={!canEdit || savingSample}
                    aria-pressed={on}
                    onClick={() => selectSampleMode(m.key)}
                    className={`flex items-start gap-3 rounded-xl px-3.5 py-3 text-left transition-all duration-200 disabled:cursor-not-allowed disabled:opacity-60 ${
                      on
                        ? "bg-white shadow-md shadow-slate-900/[0.07] ring-1 ring-indigo-500/40 dark:bg-indigo-500/15 dark:shadow-black/20 dark:ring-indigo-400/40"
                        : "hover:bg-white/70 dark:hover:bg-white/[0.06]"
                    }`}
                  >
                    <span
                      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-white transition-colors ${
                        on
                          ? "bg-gradient-to-br from-indigo-500 to-violet-600 shadow-md shadow-indigo-600/25"
                          : "bg-slate-300 dark:bg-white/10"
                      }`}
                    >
                      <Icon className="h-4 w-4" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5 text-sm font-semibold">
                        {m.title}
                        {on && (
                          <Check className="h-3.5 w-3.5 text-indigo-500 dark:text-indigo-400" />
                        )}
                      </span>
                      <span className="mt-0.5 block text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                        {m.desc}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-3.5 rounded-xl border border-slate-200/80 p-4 dark:border-white/10">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-violet-500 to-purple-600 text-white shadow-md shadow-violet-600/25">
                <Target className="h-5 w-5" />
              </span>
              <div className="min-w-0 flex-1">
                <label
                  htmlFor="sample-target"
                  className="block text-sm font-semibold"
                >
                  {isPct
                    ? "Default share of actual"
                    : "Default target amount"}
                </label>
                <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
                  {isPct
                    ? "Percentage of each category's actual filtered total to generate."
                    : "Used by every category without its own amount below."}
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  id="sample-target"
                  type="number"
                  min="1"
                  max={isPct ? 100 : undefined}
                  step="0.01"
                  value={isPct ? samplePercent : sampleTarget}
                  disabled={!canEdit || savingSample}
                  onChange={(e) =>
                    isPct
                      ? setSamplePercent(e.target.value)
                      : setSampleTarget(e.target.value)
                  }
                  onBlur={
                    isPct ? commitSamplePercent : commitSampleTarget
                  }
                  onKeyDown={(e) => {
                    if (e.key === "Enter") e.currentTarget.blur();
                  }}
                  className="w-28 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-right text-sm font-semibold tabular-nums disabled:opacity-60 dark:border-white/10 dark:bg-white/5"
                />
                <span className="text-sm font-semibold text-slate-400">
                  {isPct ? "%" : "KES"}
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
                  disabled={!canEdit || savingSample}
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

            <div className="flex items-center gap-3.5 rounded-xl border border-slate-200/80 p-4 dark:border-white/10">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-amber-500 to-orange-600 text-white shadow-md shadow-amber-600/25">
                <ReceiptText className="h-5 w-5" />
              </span>
              <div className="min-w-0 flex-1">
                <label
                  htmlFor="receipt-count"
                  className="block text-sm font-semibold"
                >
                  Receipts to generate
                </label>
                <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
                  Split the generated sales into this many receipts —
                  each carries mixed items plus walk-in or client
                  details. Leave empty to pick real receipts at random.
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  id="receipt-count"
                  type="number"
                  min="1"
                  max="500"
                  step="1"
                  value={receiptCount}
                  placeholder="Auto"
                  disabled={!canEdit || savingSample}
                  onChange={(e) => setReceiptCount(e.target.value)}
                  onBlur={commitReceiptCount}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") e.currentTarget.blur();
                  }}
                  className="w-20 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-right text-sm font-semibold tabular-nums disabled:opacity-60 dark:border-white/10 dark:bg-white/5"
                />
              </div>
            </div>

            <p className="pt-2 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              {isPct
                ? "% of actual to generate per category"
                : "Amount to generate per category"}
            </p>
            {SAMPLE_CATEGORIES.map((c) => (
              <div
                key={c.key}
                className="flex items-center gap-3.5 rounded-xl border border-slate-200/80 p-4 dark:border-white/10"
              >
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 text-white shadow-md shadow-indigo-600/25">
                  <Landmark className="h-5 w-5" />
                </span>
                <div className="min-w-0 flex-1">
                  <label
                    htmlFor={`target-${c.key}`}
                    className="block text-sm font-semibold"
                  >
                    {c.label}
                  </label>
                  <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
                    {c.sub}
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <input
                    id={`target-${c.key}`}
                    type="number"
                    min="1"
                    max={isPct ? 100 : undefined}
                    step="0.01"
                    value={
                      isPct
                        ? (percents[c.key] ?? "")
                        : (targets[c.key] ?? "")
                    }
                    placeholder="Default"
                    disabled={!canEdit || savingSample}
                    onChange={(e) =>
                      isPct
                        ? setPercents({
                            ...percents,
                            [c.key]: e.target.value,
                          })
                        : setTargets({
                            ...targets,
                            [c.key]: e.target.value,
                          })
                    }
                    onBlur={() =>
                      isPct
                        ? commitCatPercent(c.key)
                        : commitCatTarget(c.key)
                    }
                    onKeyDown={(e) => {
                      if (e.key === "Enter") e.currentTarget.blur();
                    }}
                    className="w-28 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-right text-sm font-semibold tabular-nums disabled:opacity-60 dark:border-white/10 dark:bg-white/5"
                  />
                  <span className="text-sm font-semibold text-slate-400">
                    {isPct ? "%" : "KES"}
                  </span>
                </div>
              </div>
            ))}

            {savingSample && (
              <p className="flex items-center gap-2 text-xs text-slate-400">
                <Spinner className="h-3.5 w-3.5" /> Saving…
              </p>
            )}
            {!canEdit && (
              <p className="text-xs text-slate-400">
                Only company staff can change generated-data settings.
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
                  Automatically generate hourly receipts for the generated-data
                  views, plus KRA returns and filings from recorded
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
                    disabled={!canEdit || savingAuto}
                    onChange={(e) => selectFrequency(e.target.value)}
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
                    <ReceiptText className="h-4 w-4" /> Receipt generation
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                    Every hour the generator fills the day's due receipts —
                    stamped at random times inside the window and spread
                    across all active branches. Each day draws its own random
                    receipt count and target inside the ranges —{" "}
                    {perReceipt} — so no two days look like a sequence. Equal
                    min and max = a fixed value. They appear in generated-data
                    mode only.
                  </p>
                  <div className="mt-2.5 flex flex-wrap items-end gap-3">
                    <label className="block">
                      <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                        From
                      </span>
                      <input
                        type="time"
                        value={genStart}
                        disabled={!canEdit || savingAuto}
                        onChange={(e) => setGenStart(e.target.value)}
                        onBlur={() =>
                          commitGenTime(
                            "start_time",
                            genStart,
                            setGenStart,
                            "08:00"
                          )
                        }
                        className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium disabled:opacity-60 dark:border-white/10 dark:bg-white/5"
                      />
                    </label>
                    <label className="block">
                      <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                        To
                      </span>
                      <input
                        type="time"
                        value={genEnd}
                        disabled={!canEdit || savingAuto}
                        onChange={(e) => setGenEnd(e.target.value)}
                        onBlur={() =>
                          commitGenTime(
                            "end_time",
                            genEnd,
                            setGenEnd,
                            "18:00"
                          )
                        }
                        className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium disabled:opacity-60 dark:border-white/10 dark:bg-white/5"
                      />
                    </label>
                    <label className="block">
                      <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                        Receipts / day — min
                      </span>
                      <input
                        type="number"
                        min="1"
                        max="500"
                        step="1"
                        value={genCountMin}
                        disabled={!canEdit || savingAuto}
                        onChange={(e) => setGenCountMin(e.target.value)}
                        onBlur={commitGenCounts}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") e.currentTarget.blur();
                        }}
                        className="w-24 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-right text-xs font-semibold tabular-nums disabled:opacity-60 dark:border-white/10 dark:bg-white/5"
                      />
                    </label>
                    <label className="block">
                      <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                        max
                      </span>
                      <input
                        type="number"
                        min="1"
                        max="500"
                        step="1"
                        value={genCountMax}
                        disabled={!canEdit || savingAuto}
                        onChange={(e) => setGenCountMax(e.target.value)}
                        onBlur={commitGenCounts}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") e.currentTarget.blur();
                        }}
                        className="w-24 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-right text-xs font-semibold tabular-nums disabled:opacity-60 dark:border-white/10 dark:bg-white/5"
                      />
                    </label>
                    <label className="block">
                      <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                        Daily target (KES) — min
                      </span>
                      <input
                        type="number"
                        min="1"
                        step="100"
                        value={genAmtMin}
                        disabled={!canEdit || savingAuto}
                        onChange={(e) => setGenAmtMin(e.target.value)}
                        onBlur={commitGenAmounts}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") e.currentTarget.blur();
                        }}
                        className="w-28 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-right text-xs font-semibold tabular-nums disabled:opacity-60 dark:border-white/10 dark:bg-white/5"
                      />
                    </label>
                    <label className="block">
                      <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                        max
                      </span>
                      <input
                        type="number"
                        min="1"
                        step="100"
                        value={genAmtMax}
                        disabled={!canEdit || savingAuto}
                        onChange={(e) => setGenAmtMax(e.target.value)}
                        onBlur={commitGenAmounts}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") e.currentTarget.blur();
                        }}
                        className="w-28 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-right text-xs font-semibold tabular-nums disabled:opacity-60 dark:border-white/10 dark:bg-white/5"
                      />
                    </label>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={runNow}
                      loading={running}
                      disabled={!canEdit}
                    >
                      <Wand2 className="h-3.5 w-3.5" /> Run now
                    </Button>
                    {lastRun && (
                      <span className="flex items-center gap-1.5 pb-1 text-xs text-slate-400">
                        <Clock className="h-3.5 w-3.5" />
                        Last run{" "}
                        {new Date(lastRun).toLocaleString("en-GB", {
                          day: "numeric",
                          month: "short",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </span>
                    )}
                  </div>
                  <div className="mt-3 flex flex-wrap items-end gap-3">
                    <label className="block">
                      <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                        backfill a month
                      </span>
                      <input
                        type="month"
                        value={backfillMonth}
                        disabled={!canEdit || backfilling}
                        onChange={(e) => setBackfillMonth(e.target.value)}
                        className="w-36 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold disabled:opacity-60 dark:border-white/10 dark:bg-white/5"
                      />
                    </label>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={runMonth}
                      loading={backfilling}
                      disabled={!canEdit}
                    >
                      <CalendarRange className="h-3.5 w-3.5" /> Generate
                      month
                    </Button>
                    <span className="pb-1 text-xs text-slate-400">
                      Fills every day of the picked month at that day's
                      own quota — already-generated slots are skipped.
                    </span>
                  </div>
                  {cronKey && (
                    <div className="mt-3">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                        Hourly cron endpoint
                      </p>
                      <p className="mt-1 break-all rounded-lg bg-white/70 px-3 py-2 font-mono text-[11px] text-slate-600 ring-1 ring-indigo-200/60 dark:bg-white/5 dark:text-slate-300 dark:ring-white/10">
                        POST {API_BASE}/kra/automation/run/?key={cronKey}
                      </p>
                      <p className="mt-1 text-xs text-slate-400">
                        Schedule this URL to run every hour — each call fills
                        the receipts due since the last run, and a missed call
                        backfills on the next one.
                      </p>
                    </div>
                  )}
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
                          disabled={!canEdit || savingAuto}
                          onClick={() => toggleFiling(name)}
                          className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition-all disabled:cursor-not-allowed disabled:opacity-60 ${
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

            {savingAuto && (
              <p className="mt-3 flex items-center gap-2 text-xs text-slate-400">
                <Spinner className="h-3.5 w-3.5" /> Saving…
              </p>
            )}
          </div>
        </Card>
      </div>
    </DashboardLayout>
  );
}
