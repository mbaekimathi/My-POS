import { useNavigate, useParams } from "react-router-dom";
import DashboardLayout from "../components/DashboardLayout";
import ReceiptDetailModal from "../components/ReceiptDetailModal";
import { useAuth } from "../context/AuthContext";
import { accountsNav } from "../lib/accountsNav";
import { roleBase } from "../lib/api";

export default function ReceiptDetail() {
  const { user } = useAuth();
  const { id } = useParams();
  const base = roleBase(user);
  const navigate = useNavigate();

  const nav = accountsNav(base);

  return (
    <DashboardLayout nav={nav} title="Receipt">
      <ReceiptDetailModal
        saleId={id}
        onClose={() => navigate(`${base}/accounts/receipts`)}
      />
    </DashboardLayout>
  );
}
