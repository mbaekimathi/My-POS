import {
  CheckCircle2,
  RefreshCw,
  ShieldCheck,
  UserCheck,
  Users,
  UserX,
  XCircle,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import DashboardLayout from "../../components/DashboardLayout";
import { Avatar, Badge, Button, Card, ErrorState, Spinner, StatCard } from "../../components/ui";
import { useToast } from "../../context/ToastContext";
import { api, ASSIGNABLE_ROLES, ROLE_LABELS, STATUS_TONES } from "../../lib/api";
const FILTERS = ["ALL", "PENDING", "APPROVED", "REJECTED"];

export default function AdminDashboard() {
  const toast = useToast();
  const [tab, setTab] = useState("overview");
  const [users, setUsers] = useState(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      setUsers(await api("/admin/users/"));
      setError("");
    } catch (e) {
      setError(e.message);
      toast.error(e.message);
    }
  }, [toast]);

  useEffect(() => {
    load();
  }, [load]);

  const updateUser = async (id, patch) => {
    const updated = await api(`/admin/users/${id}/`, { method: "PATCH", body: patch });
    setUsers((list) => list.map((u) => (u.id === id ? updated : u)));
  };

  const nav = [
    { icon: Users, label: "Users & Approvals", active: tab === "users", onClick: () => setTab("users") },
  ];

  const counts = useMemo(() => {
    const c = { total: 0, pending: 0, approved: 0, rejected: 0 };
    users?.forEach((u) => {
      c.total += 1;
      if (u.status === "PENDING") c.pending += 1;
      if (u.status === "APPROVED") c.approved += 1;
      if (u.status === "REJECTED") c.rejected += 1;
    });
    return c;
  }, [users]);

  return (
    <DashboardLayout
      nav={nav}
      title="Admin Dashboard"
      homeActive={tab === "overview"}
      onHome={() => setTab("overview")}
    >
      {!users ? (
        error ? (
          <Card>
            <ErrorState message={error} onRetry={load} />
          </Card>
        ) : (
          <div className="flex justify-center py-24"><Spinner className="h-8 w-8" /></div>
        )
      ) : tab === "overview" ? (
        <Overview counts={counts} users={users} goUsers={() => setTab("users")} />
      ) : (
        <UsersTable users={users} onUpdate={updateUser} reload={load} />
      )}
    </DashboardLayout>
  );
}

function Overview({ counts, users, goUsers }) {
  const pending = users.filter((u) => u.status === "PENDING").slice(0, 5);
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard icon={Users} label="Total Users" value={counts.total} tone="indigo" />
        <StatCard icon={ShieldCheck} label="Pending Approval" value={counts.pending} tone="amber" sub="Awaiting your review" />
        <StatCard icon={UserCheck} label="Approved" value={counts.approved} tone="emerald" />
        <StatCard icon={UserX} label="Rejected" value={counts.rejected} tone="rose" />
      </div>

      <Card className="overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200/80 px-5 py-4 dark:border-white/5">
          <h3 className="font-display font-semibold">Pending approvals</h3>
          <Button variant="ghost" size="sm" onClick={goUsers}>Manage all →</Button>
        </div>
        {pending.length === 0 ? (
          <p className="px-5 py-8 text-center text-sm text-slate-400">
            No accounts waiting for approval.
          </p>
        ) : (
          <>
            {/* Mobile: stacked rows */}
            <ul className="divide-y divide-slate-100 sm:hidden dark:divide-white/5">
              {pending.map((u) => (
                <li key={u.id} className="flex items-center gap-3 px-4 py-3.5 transition-colors hover:bg-slate-50 dark:hover:bg-white/[0.03]">
                  <Avatar user={u} size="sm" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{u.full_name}</p>
                    <p className="truncate text-xs text-slate-400">{u.email}</p>
                  </div>
                  <Badge tone="amber">Pending</Badge>
                </li>
              ))}
            </ul>
            {/* Tablet / desktop: full column table */}
            <div className="hidden overflow-x-auto scroll-slim sm:block">
              <table className="w-full table-fixed text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200/80 bg-slate-50/60 text-xs uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                    <th className="px-5 py-3.5 font-semibold">User</th>
                    <th className="w-2/5 px-4 py-3.5 font-semibold">Contact</th>
                    <th className="w-28 px-5 py-3.5 text-right font-semibold">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                  {pending.map((u) => (
                    <tr key={u.id} className="align-middle transition-colors hover:bg-slate-50/70 dark:hover:bg-white/[0.03]">
                      <td className="px-5 py-3.5">
                        <div className="flex items-center gap-3">
                          <Avatar user={u} size="sm" />
                          <p className="truncate font-medium">{u.full_name}</p>
                        </div>
                      </td>
                      <td className="truncate px-4 py-3.5 text-xs text-slate-500 dark:text-slate-400">{u.email}</td>
                      <td className="px-5 py-3.5 text-right">
                        <Badge tone="amber">Pending</Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Card>
    </div>
  );
}

function UsersTable({ users, onUpdate, reload }) {
  const toast = useToast();
  const [filter, setFilter] = useState("ALL");
  const [roles, setRoles] = useState({});
  const [busy, setBusy] = useState({});

  const shown = users.filter((u) => filter === "ALL" || u.status === filter);
  const roleFor = (u) => roles[u.id] ?? (u.role === "PENDING" ? "" : u.role);

  const run = async (id, patch) => {
    setBusy((b) => ({ ...b, [id]: true }));
    try {
      await onUpdate(id, patch);
      toast.success("Saved.");
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusy((b) => ({ ...b, [id]: false }));
    }
  };

  return (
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
            {f === "ALL" ? "All" : f[0] + f.slice(1).toLowerCase()}
          </button>
        ))}
        <button
          onClick={reload}
          className="ml-auto rounded-lg p-2 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-white/10"
          aria-label="Refresh"
        >
          <RefreshCw className="h-4 w-4" />
        </button>
      </div>

      <Card className="overflow-x-auto scroll-slim">
        <table className="w-full min-w-[480px] text-left text-sm sm:min-w-[620px] md:min-w-[720px]">
          <thead>
            <tr className="border-b border-slate-200/80 bg-slate-50/60 text-xs uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
              <th className="px-5 py-3.5 font-semibold">User</th>
              <th className="hidden px-5 py-3.5 font-semibold md:table-cell">Code</th>
              <th className="hidden px-5 py-3.5 font-semibold sm:table-cell">Contact</th>
              <th className="px-5 py-3.5 font-semibold">Status</th>
              <th className="px-5 py-3.5 font-semibold">Role</th>
              <th className="px-5 py-3.5 text-right font-semibold">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-white/5">
            {shown.map((u) => (
              <tr key={u.id} className="align-middle transition-colors hover:bg-slate-50/70 dark:hover:bg-white/[0.03]">
                <td className="px-5 py-3.5">
                  <div className="flex items-center gap-3">
                    <Avatar user={u} size="sm" />
                    <div className="min-w-0">
                      <p className="truncate font-medium">{u.full_name}</p>
                      <p className="truncate text-xs text-slate-400 sm:hidden">
                        {u.email}
                      </p>
                      <p className="hidden truncate text-xs text-slate-400 sm:block">
                        Joined {new Date(u.date_joined).toLocaleDateString()}
                      </p>
                    </div>
                  </div>
                </td>
                <td className="hidden px-5 py-3.5 font-mono md:table-cell">{u.login_code}</td>
                <td className="hidden px-5 py-3.5 sm:table-cell">
                  <p className="text-xs">{u.email}</p>
                  <p className="text-xs text-slate-400">{u.phone || "—"}</p>
                </td>
                <td className="px-5 py-3.5">
                  <Badge tone={STATUS_TONES[u.status]}>{u.status}</Badge>
                </td>
                <td className="px-5 py-3.5">
                  <select
                    value={roleFor(u)}
                    onChange={(e) => setRoles((r) => ({ ...r, [u.id]: e.target.value }))}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium dark:border-white/10 dark:bg-white/5"
                  >
                    <option value="" disabled>
                      Select role
                    </option>
                    {ASSIGNABLE_ROLES.map((r) => (
                      <option key={r} value={r}>{ROLE_LABELS[r]}</option>
                    ))}
                  </select>
                </td>
                <td className="px-5 py-3.5">
                  <div className="flex items-center justify-end gap-2">
                    {u.status !== "APPROVED" && (
                      <Button
                        size="sm"
                        variant="success"
                        loading={busy[u.id]}
                        disabled={!roleFor(u)}
                        onClick={() => run(u.id, { status: "APPROVED", role: roleFor(u) })}
                      >
                        <CheckCircle2 className="h-4 w-4" /> Approve
                      </Button>
                    )}
                    {u.status === "APPROVED" && roles[u.id] && roles[u.id] !== u.role && (
                      <Button
                        size="sm"
                        loading={busy[u.id]}
                        onClick={() => run(u.id, { role: roles[u.id] })}
                      >
                        Save role
                      </Button>
                    )}
                    {u.status !== "REJECTED" && (
                      <Button
                        size="sm"
                        variant="ghost"
                        loading={busy[u.id]}
                        className="text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-500/10"
                        onClick={() => run(u.id, { status: "REJECTED" })}
                      >
                        <XCircle className="h-4 w-4" />
                      </Button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
            {shown.length === 0 && (
              <tr>
                <td colSpan={6} className="px-5 py-10 text-center text-sm text-slate-400">
                  No users match this filter.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
