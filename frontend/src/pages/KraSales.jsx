import { useAuth } from "../context/AuthContext";
import { KRA_FILTER_KEY } from "../lib/dateRange";
import { kraNav } from "../lib/kraNav";
import AnalyticsSales from "./AnalyticsSales";

export default function KraSales() {
  const { user } = useAuth();
  return (
    <AnalyticsSales
      nav={kraNav(user)}
      filterPersistKey={KRA_FILTER_KEY}
      sampleView
    />
  );
}
