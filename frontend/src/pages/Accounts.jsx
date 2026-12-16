import {
  CreditCard,
  Receipt,
  Truck,
  Users,
} from "lucide-react";
import { Link } from "react-router-dom";
import DashboardLayout from "../components/DashboardLayout";
import { useAuth } from "../context/AuthContext";
import { accountsNav } from "../lib/accountsNav";
import { roleBase } from "../lib/api";

const SECTIONS = [
  {
    icon: Users,
    label: "Clients",
    to: "clients",
    blurb: "Every client account — receipts, payments and prepayments.",
    tone: "from-indigo-600 to-violet-600 shadow-indigo-600/25",
  },
  {
    icon: Truck,
    label: "Suppliers",
    to: "suppliers",
    blurb: "Supplier accounts — expenses paid and stock delivered.",
    tone: "from-amber-500 to-orange-600 shadow-amber-600/25",
  },
  {
    icon: CreditCard,
    label: "Credits",
    to: "credits",
    blurb: "Clients buying on credit and their outstanding balances.",
    tone: "from-emerald-600 to-teal-600 shadow-emerald-600/25",
  },
];

export default function Accounts() {
  const { user } = useAuth();
  const base = roleBase(user);
  const nav = accountsNav(base);

  return (
    <DashboardLayout nav={nav} title="Accounts">
      <div className="mx-auto max-w-4xl">
        <div className="mb-6 flex items-start gap-3.5">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-600 to-violet-600 text-white shadow-md shadow-indigo-600/25">
            <Receipt className="h-5.5 w-5.5" />
          </span>
          <div>
            <h2 className="font-display text-xl font-bold sm:text-2xl">
              Accounts
            </h2>
            <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
              Till sessions, daily reports, expenses and prepayments.
            </p>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          {SECTIONS.map((s) => (
            <Link
              key={s.to}
              to={`${base}/accounts/${s.to}`}
              className="group rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm shadow-slate-900/[0.03] transition-all duration-300 hover:-translate-y-1 hover:shadow-xl hover:shadow-slate-900/[0.07] dark:border-white/10 dark:bg-white/[0.04] dark:shadow-none dark:hover:bg-white/[0.06]"
            >
              <span
                className={`inline-flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br text-white shadow-md transition-transform duration-300 group-hover:scale-110 ${s.tone}`}
              >
                <s.icon className="h-5 w-5" />
              </span>
              <p className="mt-3 font-display font-bold">{s.label}</p>
              <p className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                {s.blurb}
              </p>
            </Link>
          ))}
        </div>

        <p className="mt-6 text-sm text-slate-500 dark:text-slate-400">
          Use the sidebar to browse receipts or the till & reports.
        </p>
      </div>
    </DashboardLayout>
  );
}
