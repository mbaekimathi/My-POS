import {
  CalendarDays,
  ChartColumn,
  HandCoins,
  PackageOpen,
  ShoppingCart,
  Timer,
  UsersRound,
} from "lucide-react";
import { Link } from "react-router-dom";
import DashboardLayout from "../components/DashboardLayout";
import { useAuth } from "../context/AuthContext";
import { analyticsNav } from "../lib/analyticsNav";
import { roleBase } from "../lib/api";

const SECTIONS = [
  {
    icon: ShoppingCart,
    label: "Sales",
    to: "sales",
    blurb:
      "Receipt volume, sales value, transaction mix and branch split.",
    tone: "from-indigo-600 to-violet-600 shadow-indigo-600/25",
  },
  {
    icon: HandCoins,
    label: "Revenue",
    to: "revenue",
    blurb:
      "Collections, issued value, outstanding balances and net money flow.",
    tone: "from-emerald-600 to-teal-600 shadow-emerald-600/25",
  },
  {
    icon: PackageOpen,
    label: "Items",
    to: "items",
    blurb: "Top-selling items by revenue and quantity, and categories.",
    tone: "from-violet-600 to-purple-600 shadow-violet-600/25",
  },
  {
    icon: UsersRound,
    label: "Employees",
    to: "employees",
    blurb: "Receipts served, items sold and money collected per employee.",
    tone: "from-indigo-600 to-violet-600 shadow-indigo-600/25",
  },
  {
    icon: Timer,
    label: "Day & Time",
    to: "time",
    blurb: "Trading performance by weekday, hour and the heatmap.",
    tone: "from-amber-500 to-orange-600 shadow-amber-600/25",
  },
];

export default function Analytics() {
  const { user } = useAuth();
  const base = roleBase(user);
  const nav = analyticsNav(base);
  const selfOnly = user?.role === "BRANCH_EMPLOYEE";

  return (
    <DashboardLayout nav={nav} title="Analytics">
      <div className="mx-auto max-w-4xl">
        <div className="mb-6 flex items-start gap-3.5">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-600 to-violet-600 text-white shadow-md shadow-indigo-600/25">
            <ChartColumn className="h-5.5 w-5.5" />
          </span>
          <div>
            <h2 className="font-display text-xl font-bold sm:text-2xl">
              Analytics
            </h2>
            <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
              {selfOnly
                ? "Your personal sales performance — receipts you've served."
                : "Sales, revenue, items, employees and trading-time performance across the business."}
            </p>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {SECTIONS.map((s) => (
            <Link
              key={s.to}
              to={`${base}/analytics/${s.to}`}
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

        <p className="mt-6 flex items-center gap-2 text-sm text-slate-500 dark:text-slate-400">
          <CalendarDays className="h-4 w-4" />
          Each report offers a visual view and a raw-data view, filtered by
          date range and branch.
        </p>
      </div>
    </DashboardLayout>
  );
}
