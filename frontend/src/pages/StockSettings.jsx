import { Settings2 } from "lucide-react";
import { useEffect } from "react";
import DashboardLayout from "../components/DashboardLayout";
import PageHero from "../components/PageHero";
import StockSettingsCard from "../components/StockSettingsCard";
import { useAuth } from "../context/AuthContext";
import { roleBase } from "../lib/api";
import { canEditStockSettings } from "../lib/stockSettings";
import { useFeatureSections } from "../lib/sections";
import { LAST_STORE_SECTION_KEY, storeNav } from "../lib/storeNav";

export default function StockSettings({ section }) {
  const { user } = useAuth();
  const feats = useFeatureSections();
  const base = roleBase(user);
  const sectionName = section === "SHELF" ? "Shelf" : "Counter";
  const readOnly = !canEditStockSettings(user);

  useEffect(() => {
    sessionStorage.setItem(LAST_STORE_SECTION_KEY, section);
  }, [section]);

  return (
    <DashboardLayout
      nav={storeNav(base, section, feats)}
      title={`${sectionName} Stock Settings`}
    >
      <div className="mx-auto max-w-4xl">
        <PageHero
          icon={Settings2}
          title={`${sectionName} Stock Settings`}
          sub={`Control which extra details the ${sectionName.toLowerCase()} stock in, stock out and trade forms collect.`}
        />

        <StockSettingsCard section={section} readOnly={readOnly} />
      </div>
    </DashboardLayout>
  );
}
