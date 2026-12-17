import { useAuth } from "../context/AuthContext";
import { KRA_FILTER_KEY } from "../lib/dateRange";
import { kraNav } from "../lib/kraNav";
import AnalyticsRevenue from "./AnalyticsRevenue";

export default function KraRevenue() {
  const { user } = useAuth();
  return (
    <AnalyticsRevenue
      nav={kraNav(user)}
      filterPersistKey={KRA_FILTER_KEY}
      sampleView
    />
  );
}
