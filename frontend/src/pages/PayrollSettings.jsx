import {
  Banknote,
  CalendarClock,
  ChevronRight,
  CircleDollarSign,
  Landmark,
  Settings2,
  ShieldCheck,
  SlidersHorizontal,
  UsersRound,
  Wallet,
} from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import DashboardLayout from "../components/DashboardLayout";
import PageHero from "../components/PageHero";
import { Badge, Card } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { roleBase } from "../lib/api";

const STORAGE_KEY = "payroll_settings";

const FREQUENCIES = ["Monthly", "Semi-monthly", "Bi-weekly", "Weekly"];
const MONTH_PAYDAYS = [
  "Last day of month",
  "25th",
  "28th",
  "1st of next month",
  "5th of next month",
];
const WEEK_PAYDAYS = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

const DEFAULTS = {
  frequency: "Monthly",
  payday: "Last day of month",
};

const isWeekly = (f) => f === "Weekly" || f === "Bi-weekly";
const paydaysFor = (f) => (isWeekly(f) ? WEEK_PAYDAYS : MONTH_PAYDAYS);

const selectCls =
  "rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium dark:border-white/10 dark:bg-white/5";

function LinkCard({ to, icon: Icon, title, sub }) {
  return (
    <Link
      to={to}
      className="group flex items-center gap-3.5 rounded-xl border border-slate-200/80 p-4 transition-all hover:border-indigo-300/60 hover:bg-indigo-50/40 dark:border-white/10 dark:hover:border-indigo-400/30 dark:hover:bg-indigo-500/[0.06]"
    >
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 text-white shadow-md shadow-indigo-600/25 transition-transform group-hover:scale-105">
        <Icon className="h-5 w-5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold">{title}</span>
        <span className="mt-0.5 block text-xs leading-relaxed text-slate-500 dark:text-slate-400">
          {sub}
        </span>
      </span>
      <ChevronRight className="h-4 w-4 shrink-0 text-slate-300 transition-transform group-hover:translate-x-0.5 group-hover:text-indigo-500" />
    </Link>
  );
}

export default function PayrollSettings() {
  const { user } = useAuth();
  const base = roleBase(user);

  const nav = [
    {
      icon: UsersRound,
      label: "HR Management",
      to: `${base}/hr-management`,
    },
    {
      icon: ShieldCheck,
      label: "Permissions",
      to: `${base}/hr-management/permissions`,
    },
    {
      icon: Wallet,
      label: "Payroll",
      to: `${base}/hr-management/payroll/portal`,
    },
    { icon: Settings2, label: "Payroll Settings", active: true },
  ];

  const [settings, setSettings] = useState(() => {
    try {
      return {
        ...DEFAULTS,
        ...(JSON.parse(localStorage.getItem(STORAGE_KEY)) ?? {}),
      };
    } catch {
      return DEFAULTS;
    }
  });

  const save = (patch) =>
    setSettings((s) => {
      const next = { ...s, ...patch };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      return next;
    });

  const setFrequency = (frequency) => {
    const patch = { frequency };
    if (isWeekly(frequency) !== isWeekly(settings.frequency)) {
      patch.payday = paydaysFor(frequency)[0];
    }
    save(patch);
  };

  return (
    <DashboardLayout nav={nav} title="Payroll Settings">
      <div className="mx-auto max-w-3xl space-y-6">
        {/* Page header */}
        <PageHero
          icon={Settings2}
          title="Payroll settings"
          sub="Set up employees, pay items and statutory rates — then run, approve and pay each month's payroll."
          className="mb-0"
        />

        {/* Setup links */}
        <Card className="overflow-hidden">
          <div className="border-b border-slate-200/80 bg-gradient-to-r from-indigo-500/[0.05] to-violet-500/[0.06] px-5 py-4 dark:border-white/5 dark:from-indigo-500/10 dark:to-violet-500/10">
            <h3 className="font-display font-semibold">Set up payroll</h3>
          </div>
          <div className="grid gap-3 p-4 sm:grid-cols-2 sm:p-5">
            <LinkCard
              to={`${base}/hr-management/payroll/portal`}
              icon={Wallet}
              title="Payroll portal"
              sub="Each employee's payroll view — profile, pay items and payslip history."
            />
            <LinkCard
              to={`${base}/hr-management/payroll/employees`}
              icon={Banknote}
              title="Employee setup"
              sub="KRA PIN, NSSF & SHA numbers, contract, bank/M-Pesa and each employee's pay items."
            />
            <LinkCard
              to={`${base}/hr-management/payroll/pay-items`}
              icon={SlidersHorizontal}
              title="Pay items"
              sub="Basic salary, allowances, overtime, loans and SACCO — taxable or non-taxable."
            />
            <LinkCard
              to={`${base}/hr-management/payroll/tax`}
              icon={Landmark}
              title="Tax & statutory rates"
              sub="PAYE bands, NSSF, SHA and Housing Levy — versioned, never hardcoded."
            />
            <LinkCard
              to={`${base}/hr-management/payroll/runs`}
              icon={CircleDollarSign}
              title="Payroll runs"
              sub="Draft → approve → pay. Locked payslips, PDFs and bank/M-Pesa/P10 exports."
            />
          </div>
        </Card>

        {/* Pay cycle */}
        <Card className="overflow-hidden">
          <div className="flex items-center justify-between gap-3 border-b border-slate-200/80 bg-gradient-to-r from-indigo-500/[0.05] to-violet-500/[0.06] px-5 py-4 dark:border-white/5 dark:from-indigo-500/10 dark:to-violet-500/10">
            <h3 className="font-display font-semibold">Pay cycle</h3>
            <Badge tone="indigo">{settings.frequency}</Badge>
          </div>

          <div className="space-y-3 p-4 sm:p-5">
            <div className="flex items-center gap-3.5 rounded-xl border border-slate-200/80 p-4 transition-colors hover:border-indigo-300/60 hover:bg-indigo-50/40 dark:border-white/10 dark:hover:border-indigo-400/30 dark:hover:bg-indigo-500/[0.06]">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 text-white shadow-md shadow-indigo-600/25">
                <CalendarClock className="h-5 w-5" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold">Pay frequency</p>
                <p className="mt-0.5 text-sm leading-relaxed text-slate-500 dark:text-slate-400">
                  How often payroll is run for staff.
                </p>
              </div>
              <select
                value={settings.frequency}
                onChange={(e) => setFrequency(e.target.value)}
                className={selectCls}
                aria-label="Pay frequency"
              >
                {FREQUENCIES.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-3.5 rounded-xl border border-slate-200/80 p-4 transition-colors hover:border-indigo-300/60 hover:bg-indigo-50/40 dark:border-white/10 dark:hover:border-indigo-400/30 dark:hover:bg-indigo-500/[0.06]">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 text-white shadow-md shadow-indigo-600/25">
                <Settings2 className="h-5 w-5" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold">Pay day</p>
                <p className="mt-0.5 text-sm leading-relaxed text-slate-500 dark:text-slate-400">
                  When salaries are paid out each{" "}
                  {isWeekly(settings.frequency) ? "week" : "month"}.
                </p>
              </div>
              <select
                value={settings.payday}
                onChange={(e) => save({ payday: e.target.value })}
                className={selectCls}
                aria-label="Pay day"
              >
                {paydaysFor(settings.frequency).map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </Card>
      </div>
    </DashboardLayout>
  );
}
