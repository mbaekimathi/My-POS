import {
  Landmark,
  Plus,
  Save,
  Settings2,
  Trash2,
  UsersRound,
  Wallet,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import DashboardLayout from "../components/DashboardLayout";
import PageHero from "../components/PageHero";
import { Badge, Button, Card, ErrorState, Spinner } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { api, roleBase } from "../lib/api";

const fieldCls =
  "rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm text-slate-900 shadow-sm transition-all placeholder:text-slate-400 hover:border-slate-300 focus:outline-none focus:ring-4 focus:border-indigo-500 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:placeholder:text-slate-500 dark:hover:border-white/20 dark:focus:border-indigo-400";

const numCls =
  "w-28 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm text-right tabular-nums text-slate-900 shadow-sm transition-all focus:outline-none focus:ring-2 focus:border-indigo-500 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:focus:border-indigo-400";

const STAT_FIELDS = {
  PERSONAL_RELIEF: { label: "Personal relief", fields: [["amount", "Monthly amount (KES)"]] },
  NSSF: {
    label: "NSSF",
    fields: [
      ["rate", "Rate %"],
      ["lel", "Lower earnings limit"],
      ["uel", "Upper earnings limit"],
    ],
  },
  SHA: {
    label: "SHA",
    fields: [
      ["rate", "Rate % of gross"],
      ["min", "Minimum (KES)"],
    ],
  },
  AHL: {
    label: "Affordable Housing Levy",
    fields: [
      ["employee_rate", "Employee %"],
      ["employer_rate", "Employer %"],
    ],
  },
};

export default function PayrollTax() {
  const { user: me } = useAuth();
  const toast = useToast();
  const base = roleBase(me);
  const canManage =
    me?.is_staff ||
    ["ADMIN", "IT_SUPPORT", "COMPANY_MANAGER", "COMPANY_ACCOUNTANT"].includes(
      me?.role
    );

  const nav = [
    {
      icon: UsersRound,
      label: "HR Management",
      to: `${base}/hr-management`,
    },
    {
      icon: Wallet,
      label: "Payroll",
      to: `${base}/hr-management/payroll/portal`,
    },
    {
      icon: Settings2,
      label: "Payroll Settings",
      to: `${base}/hr-management/payroll`,
    },
    { icon: Landmark, label: "Tax & Statutory", active: true },
  ];

  const [config, setConfig] = useState(null); // {bands, statutory}
  const [effectiveFrom, setEffectiveFrom] = useState("");
  const [loadError, setLoadError] = useState(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const data = await api("/payroll/tax-config/");
      setConfig(data);
      setEffectiveFrom(data.effective_from);
      setLoadError(null);
    } catch (err) {
      setLoadError(err.message);
      toast.error(err.message);
    }
  }, [toast]);

  useEffect(() => {
    load();
  }, [load]);

  const setBand = (i, key, value) =>
    setConfig((c) => ({
      ...c,
      bands: c.bands.map((b, j) => (j === i ? { ...b, [key]: value } : b)),
    }));

  const addBand = () =>
    setConfig((c) => ({
      ...c,
      bands: [...c.bands, { lower: "", upper: "", rate: "" }],
    }));

  const removeBand = (i) =>
    setConfig((c) => ({ ...c, bands: c.bands.filter((_, j) => j !== i) }));

  const setStat = (key, param, value) =>
    setConfig((c) => ({
      ...c,
      statutory: {
        ...c.statutory,
        [key]: { ...c.statutory[key], [param]: value },
      },
    }));

  const save = async () => {
    setSaving(true);
    try {
      const body = {
        effective_from: effectiveFrom || undefined,
        bands: config.bands.map((b) => ({
          lower: Number(b.lower),
          upper: b.upper === "" || b.upper === null ? null : Number(b.upper),
          rate: Number(b.rate),
        })),
        statutory: Object.fromEntries(
          Object.entries(config.statutory).map(([k, params]) => [
            k,
            Object.fromEntries(
              Object.entries(params).map(([p, v]) => [p, Number(v)])
            ),
          ])
        ),
      };
      await api("/payroll/tax-config/", { method: "PUT", body });
      toast.success("Statutory rates saved.");
      load();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <DashboardLayout nav={nav} title="Payroll — Tax & Statutory">
      <div className="mx-auto max-w-4xl space-y-5">
        <PageHero
          icon={Landmark}
          title="Tax & statutory rates"
          sub="Database-driven PAYE bands and statutory rates — every figure is versioned by its effective date."
          className="mb-0"
        >
          {canManage && config && (
            <Button size="sm" loading={saving} onClick={save}>
              <Save className="h-4 w-4" />
              Save rates
            </Button>
          )}
        </PageHero>

        {!config ? (
          <Card>
            {loadError ? (
              <ErrorState message={loadError} onRetry={load} />
            ) : (
              <div className="flex justify-center py-16">
                <Spinner />
              </div>
            )}
          </Card>
        ) : (
          <>
            {canManage && (
              <Card className="flex flex-wrap items-center gap-3 p-4 sm:p-5">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Effective from
                </span>
                <input
                  type="date"
                  className={fieldCls}
                  value={effectiveFrom}
                  onChange={(e) => setEffectiveFrom(e.target.value)}
                />
                <p className="text-xs text-slate-400">
                  Saving writes a new revision — past payslips keep the rates
                  they were computed with.
                </p>
              </Card>
            )}

            {/* PAYE bands */}
            <Card className="overflow-hidden">
              <div className="flex items-center justify-between gap-3 border-b border-slate-200/80 bg-gradient-to-r from-indigo-500/[0.05] to-violet-500/[0.06] px-5 py-4 dark:border-white/5 dark:from-indigo-500/10 dark:to-violet-500/10">
                <h3 className="font-display font-semibold">PAYE tax bands</h3>
                <Badge tone="indigo">{config.bands.length} bands</Badge>
              </div>
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200/80 bg-slate-50/60 text-left text-[10px] font-bold uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                    <th className="px-5 py-3">From (KES)</th>
                    <th className="px-4 py-3">To (KES)</th>
                    <th className="px-4 py-3">Rate %</th>
                    {canManage && <th className="w-12 px-4 py-3" />}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                  {config.bands.map((band, i) => (
                    <tr key={i}>
                      <td className="px-5 py-2.5">
                        <input
                          className={numCls}
                          value={band.lower}
                          onChange={(e) => setBand(i, "lower", e.target.value)}
                          inputMode="decimal"
                          disabled={!canManage}
                          aria-label={`Band ${i + 1} lower limit`}
                        />
                      </td>
                      <td className="px-4 py-2.5">
                        <input
                          className={numCls}
                          value={band.upper ?? ""}
                          onChange={(e) => setBand(i, "upper", e.target.value)}
                          placeholder="No limit"
                          inputMode="decimal"
                          disabled={!canManage}
                          aria-label={`Band ${i + 1} upper limit`}
                        />
                      </td>
                      <td className="px-4 py-2.5">
                        <input
                          className={`${numCls} w-20`}
                          value={band.rate}
                          onChange={(e) => setBand(i, "rate", e.target.value)}
                          inputMode="decimal"
                          disabled={!canManage}
                          aria-label={`Band ${i + 1} rate`}
                        />
                      </td>
                      {canManage && (
                        <td className="px-4 py-2.5">
                          <button
                            onClick={() => removeBand(i)}
                            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-500 dark:hover:bg-rose-500/10"
                            aria-label="Remove band"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
              {canManage && (
                <div className="border-t border-slate-200/80 px-5 py-3 dark:border-white/5">
                  <Button size="sm" variant="secondary" onClick={addBand}>
                    <Plus className="h-4 w-4" />
                    Add band
                  </Button>
                </div>
              )}
            </Card>

            {/* Statutory rates */}
            <Card className="overflow-hidden">
              <div className="border-b border-slate-200/80 bg-gradient-to-r from-indigo-500/[0.05] to-violet-500/[0.06] px-5 py-4 dark:border-white/5 dark:from-indigo-500/10 dark:to-violet-500/10">
                <h3 className="font-display font-semibold">Statutory rates</h3>
              </div>
              <div className="grid gap-4 p-4 sm:grid-cols-2 sm:p-5">
                {Object.entries(STAT_FIELDS).map(([key, def]) => {
                  const params = config.statutory[key];
                  return (
                    <div
                      key={key}
                      className="rounded-xl border border-slate-200/80 p-4 dark:border-white/10"
                    >
                      <p className="text-sm font-semibold">{def.label}</p>
                      <div className="mt-2.5 flex flex-wrap gap-3">
                        {def.fields.map(([param, label]) => (
                          <label key={param} className="block space-y-1">
                            <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                              {label}
                            </span>
                            <input
                              className={`${numCls} block`}
                              value={params?.[param] ?? ""}
                              onChange={(e) =>
                                setStat(key, param, e.target.value)
                              }
                              inputMode="decimal"
                              disabled={!canManage}
                            />
                          </label>
                        ))}
                        {!params && (
                          <p className="self-end text-xs text-slate-400">
                            Not configured
                          </p>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </Card>
          </>
        )}
      </div>
    </DashboardLayout>
  );
}
