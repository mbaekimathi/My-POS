import { Settings } from "lucide-react";
import DashboardLayout from "../components/DashboardLayout";
import { useAuth } from "../context/AuthContext";
import { roleBase } from "../lib/api";

export default function Kra() {
  const { user } = useAuth();
  const nav = [
    { icon: Settings, label: "Settings", to: `${roleBase(user)}/kra/settings` },
  ];
  return <DashboardLayout nav={nav} title="KRA" />;
}
