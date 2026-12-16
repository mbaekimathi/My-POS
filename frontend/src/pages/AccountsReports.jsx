import DashboardLayout from "../components/DashboardLayout";
import ReportsList from "../components/ReportsList";
import { useAuth } from "../context/AuthContext";
import { accountsNav } from "../lib/accountsNav";
import { roleBase } from "../lib/api";

export default function AccountsReports() {
  const { user } = useAuth();
  const base = roleBase(user);
  const nav = accountsNav(base);

  return (
    <DashboardLayout nav={nav} title="Daily Reports">
      <ReportsList />
    </DashboardLayout>
  );
}
