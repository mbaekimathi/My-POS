import { Building2, Pencil, Store, X } from "lucide-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { api, ASSIGNABLE_ROLES, BRANCH_ROLES, ROLE_LABELS } from "../lib/api";
import { Button, Card, Input } from "./ui";

const STATUSES = ["APPROVED", "PENDING", "SUSPENDED", "REJECTED"];

const selectCls =
  "w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-medium text-slate-900 shadow-sm transition-all hover:border-slate-300 focus:border-indigo-500 focus:outline-none focus:ring-4 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:hover:border-white/20 dark:focus:border-indigo-400";

const branchChipCls = (selected) =>
  `rounded-full px-3 py-1 text-xs font-semibold transition-all ${
    selected
      ? "bg-gradient-to-r from-indigo-600 to-violet-600 text-white shadow-md shadow-indigo-600/25"
      : "bg-white text-slate-500 ring-1 ring-slate-200 hover:bg-slate-50 hover:text-slate-700 dark:bg-white/5 dark:text-slate-400 dark:ring-white/10 dark:hover:bg-white/10"
  }`;

const statusLabel = (s) => s[0] + s.slice(1).toLowerCase();

export default function EmployeeEditModal({
  open,
  employee,
  branches,
  onClose,
  onSaved,
}) {
  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!open || !employee) return;
    setForm({
      first_name: employee.first_name ?? "",
      last_name: employee.last_name ?? "",
      email: employee.email ?? "",
      phone: employee.phone ?? "",
      login_code: employee.login_code ?? "",
      role: employee.role === "PENDING" ? "" : employee.role,
      status: employee.status,
      branch_ids: (employee.branches ?? []).map((b) => b.id),
      password: "",
      confirm_password: "",
    });
    setError(null);
    setSaving(false);
  }, [open, employee]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open || !employee || !form) return null;

  const set = (key) => (e) =>
    setForm((f) => ({ ...f, [key]: e.target.value }));

  const toggleBranch = (id) =>
    setForm((f) => ({
      ...f,
      branch_ids: f.branch_ids.includes(id)
        ? f.branch_ids.filter((b) => b !== id)
        : [...f.branch_ids, id],
    }));

  const valid =
    form.first_name.trim() &&
    form.last_name.trim() &&
    form.email.trim() &&
    /^\d{6}$/.test(form.login_code) &&
    form.role &&
    (!BRANCH_ROLES.has(form.role) || form.branch_ids.length > 0) &&
    (!form.password ||
      (/^\d{6}$/.test(form.password) &&
        form.password === form.confirm_password));

  const submit = async (e) => {
    e.preventDefault();
    if (!valid) return;
    setSaving(true);
    setError(null);
    try {
      await api(`/admin/users/${employee.id}/`, {
        method: "PATCH",
        body: {
          first_name: form.first_name.trim(),
          last_name: form.last_name.trim(),
          email: form.email.trim(),
          phone: form.phone.trim(),
          login_code: form.login_code,
          role: form.role,
          status: form.status,
          branch_ids: form.branch_ids,
          ...(form.password
            ? {
                password: form.password,
                confirm_password: form.confirm_password,
              }
            : {}),
        },
      });
      onSaved?.();
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  return createPortal(
    <div className="fixed inset-x-0 top-0 z-[60] flex h-dvh items-center justify-center p-4">
      <div
        className="absolute inset-0 bg-slate-950/50 backdrop-blur-sm"
        onClick={onClose}
      />
      <div className="relative flex max-h-[85dvh] w-full max-w-lg animate-menu-pop flex-col">
        <Card className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-200/80 px-5 py-4 dark:border-white/5">
            <div className="flex items-center gap-2.5">
              <Pencil className="h-4.5 w-4.5 text-indigo-600 dark:text-indigo-400" />
              <h3 className="font-display font-semibold">
                Edit {employee.full_name}
              </h3>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-white/10"
              aria-label="Close"
            >
              <X className="h-4.5 w-4.5" />
            </button>
          </div>

          <form
            onSubmit={submit}
            className="min-h-0 flex-1 space-y-4 overflow-y-auto scroll-slim p-5"
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <Input
                label="First name"
                value={form.first_name}
                onChange={set("first_name")}
                required
              />
              <Input
                label="Last name"
                value={form.last_name}
                onChange={set("last_name")}
                required
              />
            </div>
            <Input
              label="Email"
              type="email"
              value={form.email}
              onChange={set("email")}
              required
            />
            <div className="grid gap-4 sm:grid-cols-2">
              <Input
                label="Phone"
                value={form.phone}
                onChange={set("phone")}
              />
              <Input
                label="Login code"
                inputMode="numeric"
                maxLength={6}
                autoComplete="off"
                value={form.login_code}
                onChange={(e) =>
                  setForm((f) => ({
                    ...f,
                    login_code: e.target.value.replace(/\D/g, ""),
                  }))
                }
                hint="6-digit code used to sign in"
                required
              />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label className="block text-sm font-semibold text-slate-700 dark:text-slate-300">
                  Role
                </label>
                <select
                  value={form.role}
                  onChange={set("role")}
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
                <label className="block text-sm font-semibold text-slate-700 dark:text-slate-300">
                  Status
                </label>
                <select
                  value={form.status}
                  onChange={set("status")}
                  className={selectCls}
                >
                  {STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {statusLabel(s)}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Input
                label="New password"
                type="password"
                inputMode="numeric"
                maxLength={6}
                autoComplete="new-password"
                value={form.password}
                onChange={(e) =>
                  setForm((f) => ({
                    ...f,
                    password: e.target.value.replace(/\D/g, ""),
                  }))
                }
                hint="Leave blank to keep current"
              />
              <Input
                label="Confirm password"
                type="password"
                inputMode="numeric"
                maxLength={6}
                autoComplete="new-password"
                value={form.confirm_password}
                onChange={(e) =>
                  setForm((f) => ({
                    ...f,
                    confirm_password: e.target.value.replace(/\D/g, ""),
                  }))
                }
                hint={
                  form.password &&
                  form.confirm_password &&
                  form.password !== form.confirm_password
                    ? "Passwords do not match"
                    : undefined
                }
              />
            </div>

            <div className="space-y-1.5">
              <label className="flex items-center gap-1.5 text-sm font-semibold text-slate-700 dark:text-slate-300">
                <Building2 className="h-4 w-4 text-indigo-500" />
                Branches
                {BRANCH_ROLES.has(form.role) && (
                  <span className="text-xs font-medium text-amber-500">
                    — required for {ROLE_LABELS[form.role]}
                  </span>
                )}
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
                      onClick={() => toggleBranch(b.id)}
                      className={branchChipCls(
                        form.branch_ids.includes(b.id)
                      )}
                    >
                      {b.name}
                      {b.location ? ` · ${b.location}` : ""}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {error && <p className="text-sm text-rose-500">{error}</p>}

            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="ghost" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" loading={saving} disabled={!valid}>
                Save changes
              </Button>
            </div>
          </form>
        </Card>
      </div>
    </div>,
    document.body
  );
}
