import { useAuth } from "../context/AuthContext";
import { KRA_FILTER_KEY } from "../lib/dateRange";
import { kraNav } from "../lib/kraNav";
import Receipts from "./Receipts";

export default function KraReceipts() {
  const { user } = useAuth();
  return (
    <Receipts
      nav={kraNav(user)}
      filterPersistKey={KRA_FILTER_KEY}
      sampleView
      etimsInvoice
    />
  );
}
