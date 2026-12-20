import { KeyRound, PlugZap, Wifi } from "lucide-react";
import { useEffect, useState } from "react";
import DashboardLayout from "../components/DashboardLayout";
import PageHero from "../components/PageHero";
import { Badge, Card, Spinner } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { api, BRANCH_ROLES } from "../lib/api";
import { kraNav } from "../lib/kraNav";

// eTIMS credentials — stored under `etims` in POS defaults. Secrets
// (consumer_secret, cmc_key) come back masked from the API; the backend
// keeps the stored value when the mask is saved back unchanged.
const ETIMS_ENVS = [
  {
    key: "sandbox",
    label: "Sandbox",
    hint: "https://sbx.kra.go.ke",
  },
  {
    key: "production",
    label: "Production",
    hint: "https://api.kra.go.ke",
  },
];

const EMPTY_ETIMS = {
  environment: "sandbox",
  base_url: "",
  consumer_key: "",
  consumer_secret: "",
  tin: "",
  bhf_id: "00",
  dvc_srl_no: "",
  cmc_key: "",
};

const fieldCls =
  "w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-900 shadow-sm transition-all focus:border-indigo-500 focus:outline-none focus:ring-4 focus:ring-indigo-500/15 disabled:opacity-60 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:focus:border-indigo-400";

function Field({ label, hint, children }) {
  return (
    <label className="block">
      <span className="block text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
        {label}
      </span>
      <span className="mt-1.5 block">{children}</span>
      {hint && (
        <span className="mt-1 block text-xs text-slate-400">{hint}</span>
      )}
    </label>
  );
}

export default function KraSettings() {
  const { user } = useAuth();
  const toast = useToast();
  const [defaults, setDefaults] = useState(null);
  const [etims, setEtims] = useState(EMPTY_ETIMS);
  const [savingEtims, setSavingEtims] = useState(false);
  const [testingEtims, setTestingEtims] = useState(false);
  const [etimsTest, setEtimsTest] = useState(null);
  const canEditTax = !BRANCH_ROLES.has(user?.role);

  useEffect(() => {
    api("/branches/pos-defaults/")
      .then((data) => {
        const settings = data?.settings ?? {};
        setDefaults(settings);
        setEtims({ ...EMPTY_ETIMS, ...(settings.etims ?? {}) });
      })
      .catch((err) => toast.error(err.message));
  }, [toast]);

  // eTIMS API credentials — one explicit save for the whole form.
  const setEtimsField = (key) => (e) =>
    setEtims((s) => ({ ...s, [key]: e.target.value }));

  const saveEtims = async () => {
    setSavingEtims(true);
    try {
      const settings = {
        ...(defaults ?? {}),
        etims: { ...(defaults?.etims ?? {}), ...etims },
      };
      const data = await api("/branches/pos-defaults/", {
        method: "PATCH",
        body: { settings },
      });
      const saved = data?.settings ?? settings;
      setDefaults(saved);
      setEtims({ ...EMPTY_ETIMS, ...(saved.etims ?? {}) });
      toast.success("eTIMS API settings saved.");
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSavingEtims(false);
    }
  };

  // POST — ask the backend to request an OAuth token with the saved
  // credentials; secrets stay server-side.
  const testEtims = async () => {
    setTestingEtims(true);
    setEtimsTest(null);
    try {
      const data = await api("/branches/pos-defaults/etims-test/", {
        method: "POST",
      });
      setEtimsTest(data);
    } catch (err) {
      setEtimsTest({
        ok: false,
        detail: err.data?.detail || err.message,
        status: err.data?.status || err.status,
      });
    } finally {
      setTestingEtims(false);
    }
  };

  const envHint = ETIMS_ENVS.find((e) => e.key === etims.environment)?.hint;

  return (
    <DashboardLayout nav={kraNav(user)} title="KRA Settings">
      <div className="mx-auto max-w-3xl space-y-6">
        {/* Page header */}
        <PageHero
          icon={PlugZap}
          title="eTIMS API"
          sub="KRA eTIMS API setup — app credentials and device identity."
          className="mb-0"
        />

        {/* eTIMS API */}
        <Card className="overflow-hidden">
          <div className="flex items-center justify-between gap-3 border-b border-slate-200/80 bg-gradient-to-r from-indigo-500/[0.05] to-violet-500/[0.06] px-5 py-4 dark:border-white/5 dark:from-indigo-500/10 dark:to-violet-500/10">
            <h3 className="font-display font-semibold">
              eTIMS API credentials
            </h3>
            <Badge
              tone={
                etims.environment === "production"
                  ? "emerald"
                  : "amber"
              }
            >
              {etims.environment === "production"
                ? "Production"
                : "Sandbox"}
            </Badge>
          </div>

          <div className="space-y-4 p-4 sm:p-5">
            <p className="text-sm text-slate-500 dark:text-slate-400">
              Credentials from your KRA eTIMS app (
              developer.go.ke → KRA-ETIMS-SBX). The app is
              identified by its consumer key/secret; each device is
              initialised with the TIN, branch ID and device serial
              to receive a CMC communication key.
            </p>

            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Environment">
                <select
                  value={etims.environment}
                  disabled={!canEditTax || savingEtims}
                  onChange={setEtimsField("environment")}
                  className={fieldCls}
                >
                  {ETIMS_ENVS.map((e) => (
                    <option key={e.key} value={e.key}>
                      {e.label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field
                label="Base URL"
                hint={
                  envHint
                    ? `Typically ${envHint} for ${etims.environment}.`
                    : undefined
                }
              >
                <input
                  type="url"
                  value={etims.base_url}
                  disabled={!canEditTax || savingEtims}
                  onChange={setEtimsField("base_url")}
                  placeholder={envHint || "https://…"}
                  className={fieldCls}
                />
              </Field>
              <Field label="Consumer key">
                <input
                  type="text"
                  value={etims.consumer_key}
                  disabled={!canEditTax || savingEtims}
                  onChange={setEtimsField("consumer_key")}
                  placeholder="From the developer.go.ke app"
                  className={fieldCls}
                />
              </Field>
              <Field
                label="Consumer secret"
                hint="Saved secrets show masked — type a new value to rotate."
              >
                <input
                  type="password"
                  value={etims.consumer_secret}
                  disabled={!canEditTax || savingEtims}
                  onChange={setEtimsField("consumer_secret")}
                  placeholder="••••••••"
                  autoComplete="new-password"
                  className={fieldCls}
                />
              </Field>
              <Field label="Taxpayer PIN (TIN)" hint="e.g. P051234567X">
                <input
                  type="text"
                  value={etims.tin}
                  disabled={!canEditTax || savingEtims}
                  onChange={setEtimsField("tin")}
                  placeholder="P…"
                  className={fieldCls}
                />
              </Field>
              <Field label="Branch ID (bhfId)" hint="00 for head office.">
                <input
                  type="text"
                  value={etims.bhf_id}
                  disabled={!canEditTax || savingEtims}
                  onChange={setEtimsField("bhf_id")}
                  placeholder="00"
                  className={fieldCls}
                />
              </Field>
              <Field
                label="Device serial no (dvcSrlNo)"
                hint="Fixed per install — a new serial requires re-initialisation."
              >
                <input
                  type="text"
                  value={etims.dvc_srl_no}
                  disabled={!canEditTax || savingEtims}
                  onChange={setEtimsField("dvc_srl_no")}
                  placeholder="e.g. MYACC-001"
                  className={fieldCls}
                />
              </Field>
              <Field
                label="CMC key (cmcKey)"
                hint="Returned by the device initialisation call — paste it here once issued."
              >
                <input
                  type="password"
                  value={etims.cmc_key}
                  disabled={!canEditTax || savingEtims}
                  onChange={setEtimsField("cmc_key")}
                  placeholder="••••••••"
                  autoComplete="new-password"
                  className={fieldCls}
                />
              </Field>
            </div>

            <div className="flex items-center justify-between gap-3 border-t border-slate-100 pt-4 dark:border-white/5">
              <p className="flex items-center gap-2 text-xs text-slate-400">
                <KeyRound className="h-3.5 w-3.5" />
                Secrets are write-only — they are never returned by
                the API.
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={!canEditTax || testingEtims}
                  onClick={testEtims}
                  className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 shadow-sm transition-all hover:border-indigo-300 hover:text-indigo-700 disabled:cursor-not-allowed disabled:opacity-60 dark:border-white/10 dark:bg-white/5 dark:text-slate-200 dark:hover:border-indigo-400/40 dark:hover:text-indigo-300"
                >
                  {testingEtims ? (
                    <Spinner className="h-3.5 w-3.5" />
                  ) : (
                    <Wifi className="h-4 w-4" />
                  )}
                  Test connection
                </button>
                <button
                  type="button"
                  disabled={!canEditTax || savingEtims}
                  onClick={saveEtims}
                  className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 px-4 py-2 text-sm font-semibold text-white shadow-md shadow-indigo-600/25 transition-all hover:shadow-lg disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {savingEtims && <Spinner className="h-3.5 w-3.5" />}
                  Save API settings
                </button>
              </div>
            </div>
            {etimsTest && (
              <div
                className={`animate-fade-up rounded-xl border px-4 py-3 text-sm ${
                  etimsTest.ok
                    ? "border-emerald-300/60 bg-emerald-50/60 text-emerald-800 dark:border-emerald-400/30 dark:bg-emerald-500/10 dark:text-emerald-300"
                    : "border-rose-300/60 bg-rose-50/60 text-rose-800 dark:border-rose-400/30 dark:bg-rose-500/10 dark:text-rose-300"
                }`}
              >
                <p className="font-semibold">
                  {etimsTest.ok
                    ? `Connected — ${etimsTest.detail}${
                        etimsTest.latency_ms != null
                          ? ` (${etimsTest.latency_ms} ms)`
                          : ""
                      }`
                    : `Connection failed${
                        etimsTest.status ? ` (${etimsTest.status})` : ""
                      }`}
                </p>
                {!etimsTest.ok && etimsTest.detail && (
                  <p className="mt-0.5 break-words opacity-80">
                    {etimsTest.detail}
                  </p>
                )}
              </div>
            )}
            {!canEditTax && (
              <p className="text-xs text-slate-400">
                Only company staff can change the eTIMS API setup.
              </p>
            )}
          </div>
        </Card>
      </div>
    </DashboardLayout>
  );
}
