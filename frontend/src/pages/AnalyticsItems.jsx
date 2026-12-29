import { CalendarDays, PackageOpen } from "lucide-react";
import { AnalyticsShell } from "../components/analytics";
import { DailyItems } from "../components/itemAnalytics";
import { useAuth } from "../context/AuthContext";

export default function AnalyticsItems() {
  const { user } = useAuth();
  const selfOnly = user?.role === "BRANCH_EMPLOYEE";
  return (
    <AnalyticsShell
      icon={PackageOpen}
      title="Item Analytics"
      blurb={
        selfOnly
          ? "Items sold each day on confirmed receipts you've served."
          : "Items sold each day on confirmed receipts, and what they generated."
      }
      tone="from-violet-600 to-purple-600 shadow-violet-600/25"
      fixedStatus="CONFIRMED"
      tabs={[{ key: "days", label: "Per day", icon: CalendarDays }]}
      renderTab={(tab, d, drill) => (
        <DailyItems items={d.items} drill={drill} />
      )}
    />
  );
}
