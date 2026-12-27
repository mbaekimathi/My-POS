import {
  ArrowLeft,
  ArrowLeftRight,
  Building2,
  CreditCard,
  FileDown,
  Gift,
  HandCoins,
  Loader2,
  Pencil,
  Printer,
  ReceiptText,
  ShieldCheck,
  ShoppingBag,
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

const PERMISSIONS = [
  {
    key: "can_make_sales",
    icon: ShoppingBag,
    tone: "bg-teal-50 text-teal-500 dark:bg-teal-500/10 dark:text-teal-400",
    label: "Make sales",
    hint: "Their code may complete paid sales at the POS. Quotations are always allowed.",
    on: (n) => `${n} can now make sales.`,
    off: (n) => `${n} can no longer make sales.`,
  },
  {
    key: "can_give_credit",
    icon: CreditCard,
    tone: "bg-orange-50 text-orange-500 dark:bg-orange-500/10 dark:text-orange-400",
    label: "Give credit",
    hint: "Their code may complete credit sales at the POS.",
    on: (n) => `${n} can now give credit.`,
    off: (n) => `${n} can no longer give credit.`,
  },
  {
    key: "can_give_gifts",
    icon: Gift,
    tone: "bg-pink-50 text-pink-500 dark:bg-pink-500/10 dark:text-pink-400",
    label: "Give gifts",
    hint: "Their code may complete gift vouchers at the POS.",
    on: (n) => `${n} can now give gifts.`,
    off: (n) => `${n} can no longer give gifts.`,
  },
  {
    key: "can_record_payments",
    icon: HandCoins,
    tone: "bg-emerald-50 text-emerald-500 dark:bg-emerald-500/10 dark:text-emerald-400",
    label: "Record payments",
    hint: "Their code may record a payment while completing a POS sale. Confirming pending receipts afterwards (Accounts → Receipts, or Pay/Pay all on a client) is open to everyone.",
    on: (n) => `${n} can now record payments.`,
    off: (n) => `${n} can no longer record payments.`,
  },
  {
    key: "can_edit_till",
    icon: Pencil,
    tone: "bg-amber-50 text-amber-500 dark:bg-amber-500/10 dark:text-amber-400",
    label: "Edit till sessions",
    hint: "Can correct till floats, notes and counted amounts. Edits on a closed till still need a second employee's code.",
    on: (n) => `${n} can now edit till sessions.`,
    off: (n) => `${n} can no longer edit till sessions.`,
  },
  {
    key: "can_void_receipts",
    icon: ReceiptText,
    tone: "bg-indigo-50 text-indigo-500 dark:bg-indigo-500/10 dark:text-indigo-400",
    label: "Void (cancel) receipts",
    hint: "Can authorise receipt cancellations and reverts to pending — at the POS with their 6-digit code and in Accounts. Cancelling restores stock and records collected payments as returns; reverting returns the collected payments.",
    on: (n) => `${n} can now void receipts.`,
    off: (n) => `${n} can no longer void receipts.`,
  },
  {
    key: "can_reprint_receipts",
    icon: Printer,
    tone: "bg-sky-50 text-sky-500 dark:bg-sky-500/10 dark:text-sky-400",
    label: "Reprint receipts",
    hint: "Their 6-digit code may authorise reprints from the branch receipts page. First prints at the POS are unaffected.",
    on: (n) => `${n} can now reprint receipts.`,
    off: (n) => `${n} can no longer reprint receipts.`,
  },
  {
    key: "can_export_reports",
    icon: FileDown,
    tone: "bg-violet-50 text-violet-500 dark:bg-violet-500/10 dark:text-violet-400",
    label: "Export reports",
    hint: "Can open, share, download and print report PDFs directly — and their 6-digit code may authorise exports for others. Off = an authorised code is asked before every export.",
    on: (n) => `${n} can now export reports.`,
    off: (n) => `${n} now needs approval to export reports.`,
  },
  {
    key: "can_change_receipt_kind",
    icon: ArrowLeftRight,
    tone: "bg-rose-50 text-rose-500 dark:bg-rose-500/10 dark:text-rose-400",
    label: "Change receipt type",
    hint: "Their 6-digit code may authorise changing a receipt between sale, credit and gift, or stamping a pending receipt confirmed, in Accounts → Receipts. Quotations and cancelled receipts can't be changed.",
    on: (n) => `${n} can now authorise receipt type changes.`,
    off: (n) => `${n} can no longer authorise receipt type changes.`,
  },
];

function PermissionToggle({
  icon: Icon,
  tone,
  label,
  hint,
  checked,
  disabled,
  busy,
  onChange,
}) {
  return (
    <div
      className={`flex items-center gap-4 rounded-xl border border-slate-200/80 px-4 py-3.5 transition-colors dark:border-white/10 ${
        disabled
          ? "opacity-70"
          : "hover:border-slate-300 hover:bg-slate-50/70 dark:hover:border-white/20 dark:hover:bg-white/[0.03]"
      }`}
    >
      <span
        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${tone}`}
      >
        <Icon className="h-4.5 w-4.5" />
      </span>
      <div className="min-w-0 flex-1">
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
        aria-label={label}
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
      end: true,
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
  const [saving, setSaving] = useState(null);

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

  const setFlag = async (perm, on) => {
    if (!canManage || saving || !employee) return;
    const prev = employee[perm.key];
    setSaving(perm.key);
    setEmployee((e) => ({ ...e, [perm.key]: on }));
    try {
      await api(`/admin/users/${employee.id}/`, {
        method: "PATCH",
        body: { [perm.key]: on },
      });
      toast.success((on ? perm.on : perm.off)(employee.full_name));
    } catch (e) {
      setEmployee((emp) => ({ ...emp, [perm.key]: prev }));
      toast.error(e.message);
    } finally {
      setSaving(null);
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
              <div className="mb-4 flex items-center gap-2.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-50 text-indigo-500 dark:bg-indigo-500/10 dark:text-indigo-400">
                  <ShieldCheck className="h-4 w-4" />
                </span>
                <div>
                  <h3 className="font-display text-sm font-bold uppercase tracking-wide">
                    What they can do
                  </h3>
                  <p className="text-xs text-slate-400 dark:text-slate-500">
                    New employees start with everything on — switch off
                    what they shouldn't do.
                  </p>
                  {employee.role === "BRANCH_MANAGER" && (
                    <p className="mt-1 text-xs text-amber-500 dark:text-amber-400">
                      Branch managers stay authorised at their allocated
                      branches — these switches only limit them elsewhere.
                    </p>
                  )}
                </div>
              </div>
              <div className="space-y-3">
                {PERMISSIONS.map((perm) => (
                  <PermissionToggle
                    key={perm.key}
                    icon={perm.icon}
                    tone={perm.tone}
                    label={perm.label}
                    hint={perm.hint}
                    checked={!!employee[perm.key]}
                    disabled={!canManage}
                    busy={saving === perm.key}
                    onChange={(on) => setFlag(perm, on)}
                  />
                ))}
              </div>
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
