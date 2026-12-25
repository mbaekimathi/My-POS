import { Bike, ChevronRight, Settings2 } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import DashboardLayout from "../../components/DashboardLayout";
import PosSettingsModal from "../../components/PosSettingsModal";
import { Card } from "../../components/ui";
import CompanyTrends from "./CompanyTrends";
import { useAuth } from "../../context/AuthContext";
import { useToast } from "../../context/ToastContext";
import {
  api,
  BRANCH_ROLES,
  canAccessSection,
  roleBase,
  ROLE_LABELS,
} from "../../lib/api";
import { mainNav } from "../../lib/mainNav";
import {
  applyFeatureSections,
  featureEnabled,
  useFeatureSections,
} from "../../lib/sections";

export default function RoleDashboard({ role }) {
  const { user } = useAuth();
  const toast = useToast();
  const feats = useFeatureSections();
  const [defaults, setDefaults] = useState(null);

  const openSettings = async () => {
    try {
      const data = await api("/branches/pos-defaults/");
      setDefaults(data?.settings ?? {});
    } catch (err) {
      toast.error(err.message);
    }
  };

  // Global POS defaults — the settings every branch starts with until
  // it saves custom ones. Company-side only; branch roles manage their
  // own branch's settings inside the POS.
  const footerNav =
    user && !BRANCH_ROLES.has(user.role)
      ? [{ icon: Settings2, label: "Settings", onClick: openSettings }]
      : undefined;

  return (
    <>
      <DashboardLayout
        nav={mainNav(user, feats)}
        footerNav={footerNav}
        title={`${ROLE_LABELS[role] ?? role} Dashboard`}
      >
        {canAccessSection(user, "analytics") && (
          <div className="mx-auto max-w-7xl">
            <CompanyTrends />
          </div>
        )}
        {canAccessSection(user, "deliveries") &&
          featureEnabled(feats, "deliveries") && (
          <div className="mx-auto grid max-w-4xl gap-4 pt-4 sm:grid-cols-2">
            <Link to={`${roleBase(user)}/deliveries`}>
              <Card className="group flex items-center gap-4 p-5 transition-all hover:-translate-y-0.5 hover:shadow-lg">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-sky-500 to-indigo-600 text-white shadow-md shadow-sky-600/25 transition-transform duration-300 group-hover:scale-110">
                  <Bike className="h-5.5 w-5.5" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="font-display font-bold">Deliveries</p>
                  <p className="text-xs text-slate-400">
                    Dispatched orders, riders and journey times.
                  </p>
                </div>
                <ChevronRight className="h-5 w-5 shrink-0 text-slate-300 transition-transform duration-300 group-hover:translate-x-0.5 dark:text-slate-600" />
              </Card>
            </Link>
          </div>
        )}
      </DashboardLayout>
      {defaults && (
        <PosSettingsModal
          defaults={defaults}
          onClose={() => setDefaults(null)}
          onSaved={(updated) => {
            applyFeatureSections(updated?.settings);
            setDefaults(null);
            toast.success("Default POS settings saved.");
          }}
        />
      )}
    </>
  );
}
