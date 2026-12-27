import { PackageOpen } from "lucide-react";
import { AnalyticsShell } from "../components/analytics";
import {
  CategoryRaw,
  CategoryVisual,
  ItemsPanel,
} from "../components/itemAnalytics";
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
          ? "Items sold on receipts you've served."
          : "Every item in the period — all sales, credits and gifts, paid or not."
      }
      tone="from-violet-600 to-purple-600 shadow-violet-600/25"
      visual={(d) => (
        <>
          <CategoryVisual categories={d.items?.by_category} items={d.items} />
          <ItemsPanel items={d.items} />
        </>
      )}
      raw={(d) => (
        <>
          <CategoryRaw categories={d.items?.by_category} items={d.items} />
          <ItemsPanel items={d.items} />
        </>
      )}
    />
  );
}
