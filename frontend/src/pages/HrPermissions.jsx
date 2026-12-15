import {
  ChevronRight,
  ReceiptText,
  RefreshCw,
  Search,
  ShieldCheck,
  UsersRound,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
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

const inputCls =
  "w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 shadow-sm transition-all placeholder:text-slate-400 hover:border-slate-300 focus:border-indigo-500 focus:outline-none focus:ring-4 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:placeholder:text-slate-500 dark:hover:border-white/20 dark:focus:border-indigo-400";

export default function HrPermissions() {
  const { user: me } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const base = roleBase(me);
  const [users, setUsers] = useState(null);
  const [error, setError] = useState(null);
  const [search, setSearch] = useState("");

  const nav = [
    {
      icon: UsersRound,
      label: "HR Management",
      to: `${base}/hr-management`,
    },
    { icon: ShieldCheck, label: "Permissions", active: true },
  ];

  const load = useCallback(async () => {
    try {
      setUsers(await api("/admin/users/"));
      setError(null);
    } catch (e) {
      setError(e.message);
      toast.error(e.message);
    }
  }, [toast]);

  useEffect(() => {
    load();
  }, [load]);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (users ?? []).filter(
      (u) =>
        !q ||
        u.full_name.toLowerCase().includes(q) ||
        u.login_code.includes(q) ||
        (u.email ?? "").toLowerCase().includes(q)
    );
  }, [users, search]);

  return (
    <DashboardLayout nav={nav} title="Employee Permissions">
      <div className="mx-auto max-w-4xl">
        <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3.5">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-600 to-violet-600 text-white shadow-md shadow-indigo-600/25">
              <ShieldCheck className="h-5.5 w-5.5" />
            </span>
            <div>
              <h2 className="font-display text-xl font-bold sm:text-2xl">
                Employee Permissions
              </h2>
              <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
                Pick an employee to manage what they are allowed to do.
              </p>
            </div>
          </div>
          <button
            onClick={load}
            className="rounded-lg p-2 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-white/10"
            aria-label="Refresh"
          >
            <RefreshCw className="h-4 w-4" />
          </button>
        </div>

        {!users ? (
          <Card>
            {error ? (
              <ErrorState message={error} onRetry={load} />
            ) : (
              <div className="flex justify-center py-24">
                <Spinner className="h-8 w-8" />
              </div>
            )}
          </Card>
        ) : (
          <div className="space-y-4">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name, code or email"
                autoComplete="off"
                className={`${inputCls} pl-10`}
              />
            </div>

            <Card className="divide-y divide-slate-100 overflow-hidden p-0 dark:divide-white/5">
              {shown.map((u) => (
                <button
                  key={u.id}
                  type="button"
                  onClick={() =>
                    navigate(`${base}/hr-management/permissions/${u.id}`)
                  }
                  className="flex w-full items-center gap-3 px-5 py-3.5 text-left transition-colors hover:bg-indigo-50/60 dark:hover:bg-indigo-500/5"
                >
                  <Avatar user={u} size="sm" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">
                      {u.full_name}
                      {u.id === me?.id && (
                        <span className="ml-1.5 text-xs text-slate-400">
                          (you)
                        </span>
                      )}
                    </p>
                    <p className="truncate text-xs text-slate-400">
                      <span className="font-mono">{u.login_code}</span>
                      {" · "}
                      {u.email}
                    </p>
                  </div>
                  <Badge tone={ROLE_TONES[u.role] ?? "slate"}>
                    {ROLE_LABELS[u.role] ?? u.role}
                  </Badge>
                  <Badge
                    tone={u.status === "APPROVED" ? "emerald" : STATUS_TONES[u.status]}
                    className="hidden sm:inline-flex"
                  >
                    {u.status}
                  </Badge>
                  {u.can_void_receipts ? (
                    <Badge tone="emerald">
                      <ReceiptText className="h-3 w-3" />
                      Can void
                    </Badge>
                  ) : (
                    <Badge tone="slate">No void</Badge>
                  )}
                  <ChevronRight className="h-4 w-4 shrink-0 text-slate-300 dark:text-slate-600" />
                </button>
              ))}
              {shown.length === 0 && (
                <p className="px-5 py-10 text-center text-sm text-slate-400">
                  No employees match this search.
                </p>
              )}
            </Card>
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}
