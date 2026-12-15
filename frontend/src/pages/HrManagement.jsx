import {
  Building2,
  Pencil,
  RefreshCw,
  ShieldOff,
  ShieldCheck,
  UserCheck,
  UsersRound,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import DashboardLayout from "../components/DashboardLayout";
import EmployeeEditModal from "../components/EmployeeEditModal";
import PendingApprovalsModal from "../components/PendingApprovalsModal";
import {
  Avatar,
  Badge,
  Button,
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

const FILTERS = ["ALL", "APPROVED", "PENDING", "SUSPENDED", "REJECTED"];

const statusLabel = (s) => s[0] + s.slice(1).toLowerCase();

export default function HrManagement() {
  const { user: me } = useAuth();
  const toast = useToast();
  const [users, setUsers] = useState(null);
  const [branches, setBranches] = useState([]);
  const [error, setError] = useState(null);
  const [filter, setFilter] = useState("ALL");
  const [approvalsOpen, setApprovalsOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [busy, setBusy] = useState({});

  // Branch managers can view their branch's employees but not edit.
  const canManage = me?.role === "ADMIN" || me?.role === "IT_SUPPORT";
  const base = roleBase(me);

  const nav = [
    {
      icon: ShieldCheck,
      label: "Permissions",
      to: `${base}/hr-management/permissions`,
    },
    ...(canManage
      ? [
          {
            icon: UserCheck,
            label: "Pending Approvals",
            active: approvalsOpen,
            onClick: () => setApprovalsOpen(true),
          },
        ]
      : []),
  ];

  const load = useCallback(async () => {
    try {
      const [userList, branchList] = await Promise.all([
        api("/admin/users/"),
        api("/branches/"),
      ]);
      setUsers(userList);
      setBranches(branchList);
      setError(null);
    } catch (e) {
      setError(e.message);
      toast.error(e.message);
    }
  }, [toast]);

  useEffect(() => {
    load();
  }, [load]);

  const pendingCount = useMemo(
    () => users?.filter((u) => u.status === "PENDING").length ?? 0,
    [users]
  );

  const shown = useMemo(
    () =>
      (users ?? []).filter((u) => filter === "ALL" || u.status === filter),
    [users, filter]
  );

  const suspend = async (u) => {
    const next = u.status === "SUSPENDED" ? "APPROVED" : "SUSPENDED";
    setBusy((b) => ({ ...b, [u.id]: true }));
    try {
      const updated = await api(`/admin/users/${u.id}/`, {
        method: "PATCH",
        body: { status: next },
      });
      setUsers((list) =>
        list.map((x) => (x.id === u.id ? { ...x, ...updated } : x))
      );
      toast.success(
        next === "SUSPENDED"
          ? `${u.full_name} suspended.`
          : `${u.full_name} reinstated.`
      );
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusy((b) => ({ ...b, [u.id]: false }));
    }
  };

  return (
    <DashboardLayout nav={nav} title="HR Management">
      <div className="mx-auto max-w-6xl">
        <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3.5">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-600 to-violet-600 text-white shadow-md shadow-indigo-600/25">
              <UsersRound className="h-5.5 w-5.5" />
            </span>
            <div>
              <h2 className="font-display text-xl font-bold sm:text-2xl">
                HR Management
              </h2>
              <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
                All employees — edit details, roles and branches, or suspend
                access.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Link to={`${base}/hr-management/permissions`}>
              <Button variant="secondary">
                <ShieldCheck className="h-4 w-4" />
                Permissions
              </Button>
            </Link>
            {canManage && (
              <Button
                variant="secondary"
                onClick={() => setApprovalsOpen(true)}
              >
                <UserCheck className="h-4 w-4" />
                Pending approvals
                {pendingCount > 0 && (
                  <Badge tone="amber">{pendingCount}</Badge>
                )}
              </Button>
            )}
          </div>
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
            <div className="flex flex-wrap items-center gap-2">
              {FILTERS.map((f) => (
                <button
                  key={f}
                  onClick={() => setFilter(f)}
                  className={`rounded-full px-4 py-1.5 text-xs font-semibold transition-all ${
                    filter === f
                      ? "bg-gradient-to-r from-indigo-600 to-violet-600 text-white shadow-md shadow-indigo-600/25"
                      : "bg-white text-slate-500 ring-1 ring-slate-200 hover:bg-slate-50 hover:text-slate-700 dark:bg-white/5 dark:text-slate-400 dark:ring-white/10 dark:hover:bg-white/10"
                  }`}
                >
                  {f === "ALL" ? "All" : statusLabel(f)}
                </button>
              ))}
              <button
                onClick={load}
                className="ml-auto rounded-lg p-2 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-white/10"
                aria-label="Refresh"
              >
                <RefreshCw className="h-4 w-4" />
              </button>
            </div>

            <Card className="overflow-x-auto scroll-slim">
              <table className="w-full min-w-[720px] text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200/80 bg-slate-50/60 text-xs uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                    <th className="px-5 py-3.5 font-semibold">Employee</th>
                    <th className="hidden px-5 py-3.5 font-semibold md:table-cell">
                      Code
                    </th>
                    <th className="hidden px-5 py-3.5 font-semibold lg:table-cell">
                      Contact
                    </th>
                    <th className="px-5 py-3.5 font-semibold">Role</th>
                    <th className="hidden px-5 py-3.5 font-semibold sm:table-cell">
                      Branches
                    </th>
                    <th className="px-5 py-3.5 font-semibold">Status</th>
                    <th className="px-5 py-3.5 text-right font-semibold">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                  {shown.map((u) => (
                    <tr
                      key={u.id}
                      className="align-middle transition-colors hover:bg-slate-50/70 dark:hover:bg-white/[0.03]"
                    >
                      <td className="px-5 py-3.5">
                        <div className="flex items-center gap-3">
                          <Avatar user={u} size="sm" />
                          <div className="min-w-0">
                            <p className="truncate font-medium">
                              {u.full_name}
                              {u.id === me?.id && (
                                <span className="ml-1.5 text-xs text-slate-400">
                                  (you)
                                </span>
                              )}
                            </p>
                            <p className="truncate text-xs text-slate-400 lg:hidden">
                              {u.email}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="hidden px-5 py-3.5 font-mono md:table-cell">
                        {u.login_code}
                      </td>
                      <td className="hidden px-5 py-3.5 lg:table-cell">
                        <p className="text-xs">{u.email}</p>
                        <p className="text-xs text-slate-400">
                          {u.phone || "—"}
                        </p>
                      </td>
                      <td className="px-5 py-3.5">
                        <Badge tone={ROLE_TONES[u.role] ?? "slate"}>
                          {ROLE_LABELS[u.role] ?? u.role}
                        </Badge>
                      </td>
                      <td className="hidden px-5 py-3.5 sm:table-cell">
                        {u.branches?.length ? (
                          <div className="flex max-w-[16rem] flex-wrap gap-1">
                            {u.branches.map((b) => (
                              <Badge key={b.id} tone="violet">
                                <Building2 className="h-3 w-3" />
                                {b.name}
                              </Badge>
                            ))}
                          </div>
                        ) : (
                          <span className="text-xs text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-5 py-3.5">
                        <Badge tone={STATUS_TONES[u.status]}>
                          {u.status}
                        </Badge>
                      </td>
                      <td className="px-5 py-3.5">
                        <div className="flex items-center justify-end gap-1">
                          {canManage && (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => setEditing(u)}
                            >
                              <Pencil className="h-4 w-4" />
                              Edit
                            </Button>
                          )}
                          {canManage && u.id !== me?.id && (
                            <Button
                              size="sm"
                              variant="ghost"
                              loading={busy[u.id]}
                              className={
                                u.status === "SUSPENDED"
                                  ? "text-emerald-600 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-500/10"
                                  : "text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-500/10"
                              }
                              onClick={() => suspend(u)}
                            >
                              {u.status === "SUSPENDED" ? (
                                <>
                                  <ShieldCheck className="h-4 w-4" />
                                  Reinstate
                                </>
                              ) : (
                                <>
                                  <ShieldOff className="h-4 w-4" />
                                  Suspend
                                </>
                              )}
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                  {shown.length === 0 && (
                    <tr>
                      <td
                        colSpan={7}
                        className="px-5 py-10 text-center text-sm text-slate-400"
                      >
                        No employees match this filter.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </Card>
          </div>
        )}
      </div>

      <PendingApprovalsModal
        open={approvalsOpen}
        onClose={() => {
          setApprovalsOpen(false);
          load();
        }}
      />
      <EmployeeEditModal
        open={!!editing}
        employee={editing}
        branches={branches}
        onClose={() => setEditing(null)}
        onSaved={() => {
          toast.success("Employee updated.");
          load();
        }}
      />
    </DashboardLayout>
  );
}
