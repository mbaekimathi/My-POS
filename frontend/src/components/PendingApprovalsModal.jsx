import {
  Building2,
  CheckCircle2,
  RefreshCw,
  Store,
  UserCheck,
  X,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useToast } from "../context/ToastContext";
import { api, ASSIGNABLE_ROLES, BRANCH_ROLES, ROLE_LABELS } from "../lib/api";
import { Avatar, Badge, Button, Card, ErrorState, Spinner } from "./ui";

const selectCls =
  "w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-medium dark:border-white/10 dark:bg-white/5 dark:text-slate-100";

const branchChipCls = (selected) =>
  `rounded-full px-3 py-1 text-xs font-semibold transition-all ${
    selected
      ? "bg-gradient-to-r from-indigo-600 to-violet-600 text-white shadow-md shadow-indigo-600/25"
      : "bg-white text-slate-500 ring-1 ring-slate-200 hover:bg-slate-50 hover:text-slate-700 dark:bg-white/5 dark:text-slate-400 dark:ring-white/10 dark:hover:bg-white/10"
  }`;

export default function PendingApprovalsModal({ open, onClose }) {
  const toast = useToast();
  const [users, setUsers] = useState(null);
  const [branches, setBranches] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [drafts, setDrafts] = useState({});
  const [busy, setBusy] = useState({});

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [pendingUsers, branchList] = await Promise.all([
        api("/admin/users/?status=PENDING"),
        api("/branches/"),
      ]);
      setUsers(pendingUsers);
      setBranches(branchList);
      setError(null);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setUsers(null);
    setDrafts({});
    setBusy({});
    load();
  }, [open, load]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const draftFor = (id) => drafts[id] ?? { role: "", branches: [] };

  const patchDraft = (id, patch) =>
    setDrafts((d) => ({ ...d, [id]: { ...draftFor(id), ...d[id], ...patch } }));

  const toggleBranch = (id, branchId) => {
    const current = draftFor(id).branches;
    patchDraft(id, {
      branches: current.includes(branchId)
        ? current.filter((b) => b !== branchId)
        : [...current, branchId],
    });
  };

  const needsBranch = (draft) =>
    BRANCH_ROLES.has(draft.role) && draft.branches.length === 0;

  const approve = async (u) => {
    const draft = draftFor(u.id);
    if (!draft.role || needsBranch(draft)) return;
    setBusy((b) => ({ ...b, [u.id]: true }));
    try {
      await api(`/admin/users/${u.id}/`, {
        method: "PATCH",
        body: {
          status: "APPROVED",
          role: draft.role,
          branch_ids: draft.branches,
        },
      });
      setUsers((list) => list.filter((x) => x.id !== u.id));
      toast.success(`${u.full_name} approved as ${ROLE_LABELS[draft.role]}.`);
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusy((b) => ({ ...b, [u.id]: false }));
    }
  };

  if (!open) return null;

  return createPortal(
    <div className="fixed inset-x-0 top-0 z-[60] flex h-dvh items-center justify-center p-4">
      <div
        className="absolute inset-0 bg-slate-950/50 backdrop-blur-sm"
        onClick={onClose}
      />
      <div className="relative flex max-h-[85dvh] w-full max-w-2xl animate-menu-pop flex-col">
        <Card className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-200/80 px-5 py-4 dark:border-white/5">
            <div className="flex items-center gap-2.5">
              <UserCheck className="h-4.5 w-4.5 text-indigo-600 dark:text-indigo-400" />
              <h3 className="font-display font-semibold">Pending approvals</h3>
              {users && <Badge tone="amber">{users.length}</Badge>}
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={load}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-white/10"
                aria-label="Refresh"
              >
                <RefreshCw className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-white/10"
                aria-label="Close"
              >
                <X className="h-4.5 w-4.5" />
              </button>
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto scroll-slim">
            {loading && !users ? (
              <div className="flex justify-center py-16">
                <Spinner />
              </div>
            ) : error && !users ? (
              <ErrorState message={error} onRetry={load} />
            ) : users?.length === 0 ? (
              <div className="flex flex-col items-center gap-2 px-6 py-16 text-center">
                <UserCheck className="h-10 w-10 text-slate-300 dark:text-slate-600" />
                <p className="text-sm font-medium text-slate-500 dark:text-slate-400">
                  No accounts waiting for approval.
                </p>
              </div>
            ) : (
              <ul className="divide-y divide-slate-100 dark:divide-white/5">
                {users?.map((u) => {
                  const draft = draftFor(u.id);
                  return (
                    <li key={u.id} className="space-y-3 px-5 py-4">
                      <div className="flex items-center gap-3">
                        <Avatar user={u} size="sm" />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-semibold">
                            {u.full_name}
                          </p>
                          <p className="truncate text-xs text-slate-400">
                            {u.email}
                            {u.phone ? ` · ${u.phone}` : ""} · Code{" "}
                            <span className="font-mono">{u.login_code}</span>
                          </p>
                        </div>
                        <span className="shrink-0 text-[11px] text-slate-400">
                          Joined{" "}
                          {new Date(u.date_joined).toLocaleDateString()}
                        </span>
                      </div>

                      <div className="grid gap-3 sm:grid-cols-2">
                        <div className="space-y-1.5">
                          <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                            Role
                          </label>
                          <select
                            value={draft.role}
                            onChange={(e) =>
                              patchDraft(u.id, { role: e.target.value })
                            }
                            className={selectCls}
                          >
                            <option value="" disabled hidden>
                              Select role
                            </option>
                            {ASSIGNABLE_ROLES.map((r) => (
                              <option key={r} value={r}>
                                {ROLE_LABELS[r]}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="space-y-1.5">
                          <label className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                            <Building2 className="h-3.5 w-3.5" />
                            Branches
                          </label>
                          {branches.length === 0 ? (
                            <p className="flex items-center gap-1.5 py-1 text-xs text-slate-400">
                              <Store className="h-3.5 w-3.5" />
                              No branches registered yet.
                            </p>
                          ) : (
                            <div className="flex flex-wrap gap-1.5">
                              {branches.map((b) => (
                                <button
                                  key={b.id}
                                  type="button"
                                  onClick={() => toggleBranch(u.id, b.id)}
                                  className={branchChipCls(
                                    draft.branches.includes(b.id)
                                  )}
                                >
                                  {b.name}
                                  {b.location ? ` · ${b.location}` : ""}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-3">
                        <p
                          className={`text-[11px] ${
                            needsBranch(draft)
                              ? "font-medium text-amber-500"
                              : "text-slate-400"
                          }`}
                        >
                          {draft.branches.length > 0
                            ? `${draft.branches.length} branch${
                                draft.branches.length !== 1 ? "es" : ""
                              } selected`
                            : BRANCH_ROLES.has(draft.role)
                              ? `${ROLE_LABELS[draft.role]} requires a branch`
                              : "No branch selected"}
                        </p>
                        <Button
                          size="sm"
                          variant="success"
                          loading={busy[u.id]}
                          disabled={!draft.role || needsBranch(draft)}
                          onClick={() => approve(u)}
                        >
                          <CheckCircle2 className="h-4 w-4" />
                          Approve
                        </Button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </Card>
      </div>
    </div>,
    document.body
  );
}
