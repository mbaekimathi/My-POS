import { Loader2, Settings2, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useToast } from "../context/ToastContext";
import { api } from "../lib/api";
import {
  STOCK_FIELD_MODES,
  STOCK_MODE_LABELS,
  STOCK_SETTING_FIELDS,
  stockSettingsOf,
} from "../lib/stockSettings";
import { Card, ErrorState, Spinner } from "./ui";

const MODE_STYLES = {
  REQUIRED:
    "bg-gradient-to-r from-emerald-600 to-teal-600 text-white shadow-md shadow-emerald-600/30",
  OPTIONAL:
    "bg-gradient-to-r from-amber-500 to-orange-600 text-white shadow-md shadow-amber-600/30",
  OFF: "bg-gradient-to-r from-slate-500 to-slate-600 text-white shadow-md shadow-slate-600/30",
};

export default function StockSettingsCard({
  section,
  readOnly = false,
  onClose,
}) {
  const toast = useToast();
  const sectionName = section === "SHELF" ? "Shelf" : "Counter";
  const [settings, setSettings] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [saving, setSaving] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api("/stock-settings/");
      setSettings(data.settings);
      setLoadError(null);
    } catch (err) {
      setLoadError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const cfg = stockSettingsOf(settings, section);

  const setMode = async (key, mode) => {
    if (readOnly || saving || cfg[key] === mode) return;
    const next = { ...cfg, [key]: mode };
    setSaving(key);
    setSettings((prev) => ({ ...(prev ?? {}), [section]: next }));
    try {
      const data = await api("/stock-settings/", {
        method: "PATCH",
        body: { settings: { [section]: { [key]: mode } } },
      });
      setSettings(data.settings);
      toast.success(`${sectionName} stock settings saved.`);
    } catch (err) {
      toast.error(err.message);
      load();
    } finally {
      setSaving(null);
    }
  };

  return (
    <Card className="overflow-hidden">
      <div className="border-b border-slate-200/80 px-5 py-4 dark:border-white/5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <Settings2 className="h-4.5 w-4.5 shrink-0 text-indigo-600 dark:text-indigo-400" />
            <h3 className="truncate font-display font-semibold">
              {sectionName} Stock Settings
            </h3>
          </div>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="shrink-0 rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-white/10"
              aria-label="Close"
            >
              <X className="h-4.5 w-4.5" />
            </button>
          )}
        </div>
        <p className="mt-1 text-xs text-slate-400">
          {readOnly
            ? "Read-only — only company staff can edit."
            : "Required collects the detail, Optional shows it without forcing it, Off hides it."}
        </p>
      </div>

      {loading ? (
        <div className="flex justify-center py-10">
          <Spinner />
        </div>
      ) : loadError ? (
        <ErrorState message={loadError} onRetry={load} className="py-10" />
      ) : (
        <ul className="divide-y divide-slate-100 dark:divide-white/5">
          {STOCK_SETTING_FIELDS.map((f) => (
            <li
              key={f.key}
              className="flex flex-wrap items-center gap-x-6 gap-y-3 px-5 py-4"
            >
              <div className="min-w-0 w-full sm:flex-1">
                <p className="text-sm font-semibold">{f.label}</p>
                <p className="mt-0.5 text-xs text-slate-400">{f.blurb}</p>
              </div>
              <div className="flex items-center gap-2">
                {saving === f.key && (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-slate-400" />
                )}
                <div className="flex gap-1 rounded-xl border border-slate-200 p-1 dark:border-white/10">
                  {STOCK_FIELD_MODES.map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      disabled={saving !== null || readOnly}
                      onClick={() => setMode(f.key, mode)}
                      className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors disabled:opacity-60 ${
                        cfg[f.key] === mode
                          ? MODE_STYLES[mode]
                          : "text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-white/10"
                      }`}
                    >
                      {STOCK_MODE_LABELS[mode]}
                    </button>
                  ))}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
