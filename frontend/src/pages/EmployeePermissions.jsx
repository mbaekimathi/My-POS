import {
  ArrowLeft,
  Building2,
  Loader2,
  ReceiptText,
  ShieldCheck,
  UsersRound,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import DashboardLayout from "../components/DashboardLayout";
import {
  Avatar,
  Badge,
  Card,
  ErrorState,
  Spinner,
} from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import {
  api,
  ROLE_LABELS,
  ROLE_TONES,
  roleBase,
  STATUS_TONES,
} from "../lib/api";

function PermissionToggle({ label, hint, checked, disabled, busy, onChange }) {
  return (
    <div
      className={`flex items-center justify-between gap-4 rounded-xl border border-slate-200/80 px-4 py-3 transition-colors dark:border-white/10 ${
        disabled
          ? "opacity-70"
          : "hover:border-slate-300 hover:bg-slate-50/70 dark:hover:border-white/20 dark:hover:bg-white/[0.03]"
      }`}
    >
      <div className="min-w-0">
        <p className="text-sm font-semibold">{label}</p>
        {hint && (
          <p className="mt-0.5 text-xs text-slate-400 dark:text-slate-500">
            {hint}
          </p>
        )}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled || busy}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-6.5 w-12 shrink-0 items-center rounded-full transition-colors duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed dark:focus-visible:ring-offset-[#060a14] ${
          checked
            ? "bg-gradient-to-r from-indigo-600 to-violet-600 shadow-md shadow-indigo-600/25"
            : "bg-slate-300 dark:bg-white/15"
        }`}
      >
        {busy ? (
          <Loader2 className="mx-auto h-4 w-4 animate-spin text-white" />
        ) : (
          <span
            className={`ml-0.5 h-5.5 w-5.5 rounded-full bg-white shadow ring-1 ring-black/10 transition-transform duration-200 ${
              checked ? "translate-x-[22px]" : ""
            }`}
          />
        )}
      </button>
    </div>
  );
}

export default function EmployeePermissions() {
  const { userId } = useParams();
  const { user: me } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const base = roleBase(me);

  // Admin / IT support edit permissions; other viewers (e.g. branch
  // managers) see a read-only portal.
  const canManage = me?.role === "ADMIN" || me?.role === "IT_SUPPORT";

  const nav = [
    {
      icon: UsersRound,
      label: "HR Management",
      to: `${base}/hr-management`,
    },
    {
      icon: ShieldCheck,
      label: "Permissions",
      to: `${base}/hr-management/permissions`,
      active: true,
    },
  ];

  const [employee, setEmployee] = useState(null);
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);

  // The detail endpoint is admin-only, so the employee is resolved from
  // the list endpoint — branch managers can load it too (branch-scoped).
  const load = useCallback(async () => {
    try {
      const list = await api("/admin/users/");
      const found = list.find((u) => String(u.id) === String(userId));
      setEmployee(found ?? null);
      setMissing(!found);
      setError(null);
    } catch (e) {
      setError(e.message);
      toast.error(e.message);
    }
  }, [userId, toast]);

  useEffect(() => {
    setEmployee(null);
    setMissing(false);
    load();
  }, [load]);

  const setVoid = async (on) => {
    if (!canManage || saving || !employee) return;
    const prev = employee.can_void_receipts;
    setSaving(true);
    setEmployee((e) => ({ ...e, can_void_receipts: on }));
    try {
      await api(`/admin/users/${employee.id}/`, {
        method: "PATCH",
        body: { can_void_receipts: on },
      });
      toast.success(
        on
          ? `${employee.full_name} can now void receipts.`
          : `${employee.full_name} can no longer void receipts.`
      );
    } catch (e) {
      setEmployee((emp) => ({ ...emp, can_void_receipts: prev }));
      toast.error(e.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <DashboardLayout
      nav={nav}
      title={
        employee ? `${employee.full_name} · Permissions` : "Permissions"
      }
    >
      <div className="mx-auto max-w-3xl space-y-4">
        <button
          type="button"
          onClick={() => navigate(`${base}/hr-management/permissions`)}
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-500 transition-colors hover:text-indigo-600 dark:text-slate-400 dark:hover:text-indigo-400"
        >
          <ArrowLeft className="h-4 w-4" />
          All employees
        </button>

        {!employee ? (
          <Card>
            {missing ? (
              <ErrorState message="Employee not found." />
            ) : error ? (
              <ErrorState message={error} onRetry={load} />
            ) : (
              <div className="flex justify-center py-24">
                <Spinner className="h-8 w-8" />
              </div>
            )}
          </Card>
        ) : (
          <>
            <Card className="flex flex-wrap items-center gap-4 p-5">
              <Avatar user={employee} size="lg" />
              <div className="min-w-0 flex-1">
                <p className="font-display text-lg font-bold">
                  {employee.full_name}
                  {employee.id === me?.id && (
                    <span className="ml-1.5 text-xs font-normal text-slate-400">
                      (you)
                    </span>
                  )}
                </p>
                <p className="truncate text-sm text-slate-500 dark:text-slate-400">
                  {employee.email}
                  {employee.phone ? ` · ${employee.phone}` : ""}
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  <Badge tone={ROLE_TONES[employee.role] ?? "slate"}>
                    {ROLE_LABELS[employee.role] ?? employee.role}
                  </Badge>
                  <Badge tone={STATUS_TONES[employee.status]}>
                    {employee.status}
                  </Badge>
                  <Badge tone="slate" className="font-mono">
                    {employee.login_code}
                  </Badge>
                  {employee.branches?.map((b) => (
                    <Badge key={b.id} tone="violet">
                      <Building2 className="h-3 w-3" />
                      {b.name}
                    </Badge>
                  ))}
                </div>
              </div>
            </Card>

            <Card className="p-5">
              <div className="mb-3 flex items-center gap-2.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-50 text-indigo-500 dark:bg-indigo-500/10 dark:text-indigo-400">
                  <ReceiptText className="h-4 w-4" />
                </span>
                <h3 className="font-display text-sm font-bold uppercase tracking-wide">
                  Receipt permissions
                </h3>
              </div>
              <PermissionToggle
                label="Void (cancel) receipts"
                hint="Can authorise receipt cancellations — at the POS with their 6-digit code and in Accounts. Cancelling restores stock and records collected payments as returns."
                checked={!!employee.can_void_receipts}
                disabled={!canManage}
                busy={saving}
                onChange={setVoid}
              />
              {!canManage && (
                <p className="mt-3 text-xs text-slate-400 dark:text-slate-500">
                  Only Admin and IT Support can change permissions.
                </p>
              )}
            </Card>
          </>
        )}
      </div>
    </DashboardLayout>
  );
}
