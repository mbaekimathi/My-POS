import DashboardLayout from "../../components/DashboardLayout";
import { useAuth } from "../../context/AuthContext";
import { ROLE_LABELS } from "../../lib/api";
import { mainNav } from "../../lib/mainNav";

export default function RoleDashboard({ role }) {
  const { user } = useAuth();
  return (
    <DashboardLayout
      nav={mainNav(user)}
      title={`${ROLE_LABELS[role] ?? role} Dashboard`}
    />
  );
}
