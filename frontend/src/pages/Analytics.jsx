import { CalendarDays, ChartColumn } from "lucide-react";
import DashboardLayout from "../components/DashboardLayout";
import PageHero from "../components/PageHero";
import { useAuth } from "../context/AuthContext";
import { analyticsNav } from "../lib/analyticsNav";
import { roleBase } from "../lib/api";

export default function Analytics() {
  const { user } = useAuth();
  const nav = analyticsNav(roleBase(user));
  const selfOnly = user?.role === "BRANCH_EMPLOYEE";

  return (
    <DashboardLayout nav={nav} title="Analytics">
      <div className="mx-auto max-w-4xl">
        <PageHero
          icon={ChartColumn}
          title="Analytics"
          sub={
            selfOnly
              ? "Your personal sales performance — receipts you've served."
              : "Sales, revenue, items, employees and trading-time performance across the business."
          }
        />

        <p className="mt-6 flex items-center gap-2 text-sm text-slate-500 dark:text-slate-400">
          <CalendarDays className="h-4 w-4" />
          Pick a report from the sidebar — each offers a visual view and a
          raw-data view, filtered by date range and branch.
        </p>
      </div>
    </DashboardLayout>
  );
}
