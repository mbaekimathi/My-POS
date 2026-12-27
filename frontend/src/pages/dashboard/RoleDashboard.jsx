import { Bike, ChevronRight, Settings2, Warehouse } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import DashboardLayout from "../../components/DashboardLayout";
import PosSettingsModal from "../../components/PosSettingsModal";
import { Card } from "../../components/ui";
import CompanyTrends from "./CompanyTrends";
import StoreItemAnalytics from "./StoreItemAnalytics";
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

function SectionLinkCard({ to, icon: Icon, title, sub, tone }) {
  return (
    <Link to={to}>
      <Card className="group flex items-center gap-4 p-5 transition-all hover:-translate-y-0.5 hover:shadow-lg">
        <span
          className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br text-white shadow-md transition-transform duration-300 group-hover:scale-110 ${tone}`}
        >
          <Icon className="h-5.5 w-5.5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-display font-bold">{title}</p>
          <p className="text-xs text-slate-400">{sub}</p>
        </div>
        <ChevronRight className="h-5 w-5 shrink-0 text-slate-300 transition-transform duration-300 group-hover:translate-x-0.5 dark:text-slate-600" />
      </Card>
    </Link>
  );
}

export default function RoleDashboard({ role }) {
  const { user } = useAuth();
  const toast = useToast();
  const feats = useFeatureSections();
  const [defaults, setDefaults] = useState(null);
  // The company store manager's dashboard is store-scoped: store
  // management + deliveries cards and item analytics only (the
  // backend trims the analytics payload to the items block).
  const storeManager = role === "COMPANY_STORE_MANAGER";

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
        {storeManager ? (
          <>
            <div className="mx-auto grid max-w-4xl gap-4 sm:grid-cols-2">
              {featureEnabled(feats, "store_management") && (
                <SectionLinkCard
                  to={`${roleBase(user)}/store-management`}
                  icon={Warehouse}
                  title="Store Management"
                  sub="Items, stock, requisitions and suppliers."
                  tone="from-amber-500 to-orange-600 shadow-amber-600/25"
                />
              )}
              {featureEnabled(feats, "deliveries") && (
                <SectionLinkCard
                  to={`${roleBase(user)}/deliveries`}
                  icon={Bike}
                  title="Deliveries"
                  sub="Dispatched orders, riders and journey times."
                  tone="from-sky-500 to-indigo-600 shadow-sky-600/25"
                />
              )}
            </div>
            {featureEnabled(feats, "analytics") && (
              <div className="mx-auto max-w-7xl pt-4">
                <StoreItemAnalytics />
              </div>
            )}
          </>
        ) : (
          <>
            {canAccessSection(user, "analytics") && (
              <div className="mx-auto max-w-7xl">
                <CompanyTrends />
              </div>
            )}
            {canAccessSection(user, "deliveries") &&
              featureEnabled(feats, "deliveries") && (
              <div className="mx-auto grid max-w-4xl gap-4 pt-4 sm:grid-cols-2">
                <SectionLinkCard
                  to={`${roleBase(user)}/deliveries`}
                  icon={Bike}
                  title="Deliveries"
                  sub="Dispatched orders, riders and journey times."
                  tone="from-sky-500 to-indigo-600 shadow-sky-600/25"
                />
              </div>
            )}
          </>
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
