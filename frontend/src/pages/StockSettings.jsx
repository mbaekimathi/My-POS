import { Settings2 } from "lucide-react";
import { useEffect } from "react";
import DashboardLayout from "../components/DashboardLayout";
import StockSettingsCard from "../components/StockSettingsCard";
import { useAuth } from "../context/AuthContext";
import { roleBase } from "../lib/api";
import { LAST_STORE_SECTION_KEY, storeNav } from "../lib/storeNav";

export default function StockSettings({ section }) {
  const { user } = useAuth();
  const base = roleBase(user);
  const sectionName = section === "SHELF" ? "Shelf" : "Counter";
  const readOnly = !!user?.role?.startsWith("BRANCH_");

  useEffect(() => {
    sessionStorage.setItem(LAST_STORE_SECTION_KEY, section);
  }, [section]);

  return (
    <DashboardLayout
      nav={storeNav(base, section)}
      title={`${sectionName} Stock Settings`}
    >
      <div className="mx-auto max-w-4xl">
        <div className="mb-6 flex items-start gap-3.5">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-600 to-violet-600 text-white shadow-md shadow-indigo-600/25">
            <Settings2 className="h-5.5 w-5.5" />
          </span>
          <div>
            <h2 className="font-display text-xl font-bold sm:text-2xl">
              {sectionName} Stock Settings
            </h2>
            <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
              Control which extra details the {sectionName.toLowerCase()} stock
              in, stock out and trade forms collect.
            </p>
          </div>
        </div>

        <StockSettingsCard section={section} readOnly={readOnly} />
      </div>
    </DashboardLayout>
  );
}
