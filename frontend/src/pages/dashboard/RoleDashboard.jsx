import { Settings2 } from "lucide-react";
import { useState } from "react";
import DashboardLayout from "../../components/DashboardLayout";
import PosSettingsModal from "../../components/PosSettingsModal";
import { useAuth } from "../../context/AuthContext";
import { useToast } from "../../context/ToastContext";
import { api, BRANCH_ROLES, ROLE_LABELS } from "../../lib/api";
import { mainNav } from "../../lib/mainNav";

export default function RoleDashboard({ role }) {
  const { user } = useAuth();
  const toast = useToast();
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
        nav={mainNav(user)}
        footerNav={footerNav}
        title={`${ROLE_LABELS[role] ?? role} Dashboard`}
      />
      {defaults && (
        <PosSettingsModal
          defaults={defaults}
          onClose={() => setDefaults(null)}
          onSaved={() => {
            setDefaults(null);
            toast.success("Default POS settings saved.");
          }}
        />
      )}
    </>
  );
}
