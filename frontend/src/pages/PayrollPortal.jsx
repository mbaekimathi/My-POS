import {
  ChevronRight,
  ReceiptText,
  Search,
  Settings2,
  UserRoundPlus,
  UsersRound,
  Wallet,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import DashboardLayout from "../components/DashboardLayout";
import PageHero from "../components/PageHero";
import PayrollCodeGate from "../components/PayrollCodeGate";
import PayrollEmployeeModal from "../components/PayrollEmployeeModal";
import {
  Avatar,
  Badge,
  Card,
  ErrorState,
  Spinner,
} from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { api, roleBase, ROLE_LABELS } from "../lib/api";
import { isPayrollUnlocked } from "../lib/payrollUnlock";

const inputCls =
  "w-full rounded-xl border border-slate-200 bg-white py-2 pl-9 pr-3.5 text-sm text-slate-900 shadow-sm transition-all placeholder:text-slate-400 hover:border-slate-300 focus:border-indigo-500 focus:outline-none focus:ring-4 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:placeholder:text-slate-500 dark:hover:border-white/20 dark:focus:border-indigo-400";

const STATUS_TONES = {
  APPROVED: "emerald",
  PENDING: "amber",
  SUSPENDED: "rose",
  REJECTED: "rose",
};

const CONTRACT_LABELS = {
  PERMANENT: "Permanent",
  CONTRACT: "Fixed-term contract",
  CASUAL: "Casual",
  PROBATION: "Probation",
};

export default function PayrollPortal() {
  const { user: me } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const base = roleBase(me);
  const canManage =
    me?.is_staff ||
    ["ADMIN", "IT_SUPPORT", "COMPANY_MANAGER", "COMPANY_ACCOUNTANT"].includes(
      me?.role
    );

  const [users, setUsers] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [search, setSearch] = useState("");
  const [registerOpen, setRegisterOpen] = useState(false);
  const [unlocked, setUnlocked] = useState(isPayrollUnlocked);

  const nav = [
    {
      icon: UsersRound,
      label: "HR Management",
      to: `${base}/hr-management`,
      end: true,
    },
    ...(canManage && unlocked
      ? [
          {
            icon: UserRoundPlus,
            label: "Register employee",
            active: registerOpen,
            onClick: () => setRegisterOpen(true),
          },
        ]
      : []),
    { icon: Wallet, label: "Payroll", active: true },
    {
      icon: ReceiptText,
      label: "Payslip Report",
      to: `${base}/hr-management/payroll/payslip-report`,
      end: true,
    },
    {
      icon: Settings2,
      label: "Payroll Settings",
      to: `${base}/hr-management/payroll`,
      end: true,
    },
  ];

  const load = useCallback(async () => {
    try {
      setUsers(await api("/payroll/employees/"));
      setLoadError(null);
    } catch (err) {
      setLoadError(err.message);
      toast.error(err.message);
    }
  }, [toast]);

  useEffect(() => {
    if (unlocked) load();
  }, [load, unlocked]);

  const onRegistered = (employee) => {
    toast.success(`${employee.full_name} registered for payroll.`);
    load();
    navigate(`${base}/hr-management/payroll/portal/${employee.id}`);
  };

  const needle = search.trim().toLowerCase();
  const visible = (users ?? [])
    .filter(
      (u) =>
        !needle ||
        u.full_name.toLowerCase().includes(needle) ||
        (u.email ?? "").toLowerCase().includes(needle) ||
        (u.login_code ?? "").includes(needle)
    )
    .sort((a, b) => a.full_name.localeCompare(b.full_name));

  return (
    <DashboardLayout nav={nav} title="Payroll">
      {!unlocked ? (
        <PayrollCodeGate
          back={`${base}/hr-management`}
          onUnlock={() => setUnlocked(true)}
        />
      ) : (
      <div className="mx-auto max-w-3xl">
        <PageHero
          icon={Wallet}
          title="Payroll"
          sub="Each registered employee's payroll portal — profile, pay items and payslip history."
        >
          <div className="relative w-full sm:w-auto">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, email, code…"
              className={inputCls}
              aria-label="Search employees"
            />
          </div>
        </PageHero>

        {!users ? (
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
          <Card className="overflow-hidden p-0">
            <ul className="divide-y divide-slate-100 dark:divide-white/5">
              {visible.length === 0 && (
                <li className="px-5 py-12 text-center text-sm text-slate-400">
                  {users.length === 0
                    ? "No employees registered for payroll yet."
                    : "No employees match your search."}
                </li>
              )}
              {visible.map((u) => (
                <li key={u.id}>
                  <button
                    onClick={() =>
                      navigate(
                        `${base}/hr-management/payroll/portal/${u.id}`
                      )
                    }
                    className="flex w-full items-center gap-3 px-5 py-3.5 text-left transition-colors hover:bg-indigo-50/60 dark:hover:bg-indigo-500/5"
                  >
                    <Avatar user={u} size="sm" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold">
                        {u.full_name}
                        {u.id === me?.id && (
                          <span className="ml-1.5 text-xs font-normal text-slate-400">
                            (you)
                          </span>
                        )}
                      </p>
                      <p className="truncate text-xs text-slate-400">
                        {ROLE_LABELS[u.role] ?? u.role} · {u.login_code}
                        {u.contract_status
                          ? ` · ${CONTRACT_LABELS[u.contract_status] ?? u.contract_status}`
                          : ""}
                      </p>
                    </div>
                    {!u.is_active && (
                      <Badge tone="violet">Payslip only</Badge>
                    )}
                    {u.status !== "APPROVED" && (
                      <Badge tone={STATUS_TONES[u.status] ?? "slate"}>
                        {u.status}
                      </Badge>
                    )}
                    <ChevronRight className="h-4 w-4 text-slate-300" />
                  </button>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>
      )}

      {unlocked && (
        <PayrollEmployeeModal
          open={registerOpen}
          onClose={() => setRegisterOpen(false)}
          onSaved={onRegistered}
        />
      )}
    </DashboardLayout>
  );
}
