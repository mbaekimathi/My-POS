import {
  Banknote,
  Building2,
  Plus,
  Settings2,
  SlidersHorizontal,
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

const KINDS = [
  ["EARNING", "Earning"],
  ["DEDUCTION", "Deduction"],
];

const CATEGORIES = {
  EARNING: [
    ["BASIC", "Basic salary"],
    ["ALLOWANCE", "Allowance"],
    ["OVERTIME", "Overtime"],
    ["OTHER", "Other"],
  ],
  DEDUCTION: [
    ["LOAN", "Loan repayment"],
    ["SACCO", "SACCO deduction"],
    ["OTHER", "Other"],
  ],
};

const fieldCls =
  "rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm text-slate-900 shadow-sm transition-all placeholder:text-slate-400 hover:border-slate-300 focus:outline-none focus:ring-4 focus:border-indigo-500 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:placeholder:text-slate-500 dark:hover:border-white/20 dark:focus:border-indigo-400";

const EMPTY = { name: "", kind: "EARNING", category: "BASIC", taxable: true };

export default function PayrollPayItems() {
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
    { icon: SlidersHorizontal, label: "Pay Items", active: true },
  ];

  const [items, setItems] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [form, setForm] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const [rowBusy, setRowBusy] = useState(null);

  const load = useCallback(async () => {
    try {
      setItems(await api("/payroll/pay-items/"));
      setLoadError(null);
    } catch (err) {
      setLoadError(err.message);
      toast.error(err.message);
    }
  }, [toast]);

  useEffect(() => {
    load();
  }, [load]);

  const set = (key) => (e) =>
    setForm((f) => {
      const next = { ...f, [key]: e.target.value };
      if (key === "kind") {
        next.category = CATEGORIES[next.kind][0][0];
        if (next.kind === "DEDUCTION") next.taxable = false;
      }
      return next;
    });

  const create = async (e) => {
    e.preventDefault();
    if (!form.name.trim()) {
      toast.error("Name the pay item.");
      return;
    }
    setBusy(true);
    try {
      const created = await api("/payroll/pay-items/", {
        method: "POST",
        body: { ...form, name: form.name.trim() },
      });
      setItems((list) =>
        [...list, created].sort(
          (a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name)
        )
      );
      setForm(EMPTY);
      toast.success(`"${created.name}" added.`);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const toggleActive = async (item) => {
    setRowBusy(item.id);
    try {
      const updated = await api(`/payroll/pay-items/${item.id}/`, {
        method: "PATCH",
        body: { is_active: !item.is_active },
      });
      setItems((list) => list.map((i) => (i.id === item.id ? updated : i)));
    } catch (err) {
      toast.error(err.message);
    } finally {
      setRowBusy(null);
    }
  };

  const remove = async (item) => {
    setRowBusy(item.id);
    try {
      await api(`/payroll/pay-items/${item.id}/`, { method: "DELETE" });
      setItems((list) => list.filter((i) => i.id !== item.id));
      toast.success(`"${item.name}" removed.`);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setRowBusy(null);
    }
  };

  return (
    <DashboardLayout nav={nav} title="Payroll — Pay Items">
      <div className="mx-auto max-w-4xl">
        <PageHero
          icon={SlidersHorizontal}
          title="Pay items"
          sub="Reusable earnings and deductions — basic salary, allowances, overtime, loans and SACCO — assigned per employee."
        />

        {canManage && (
          <Card className="mb-5 p-4 sm:p-5">
            <form
              onSubmit={create}
              className="flex flex-wrap items-end gap-3"
            >
              <label className="min-w-48 flex-1 space-y-1.5">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Name
                </span>
                <input
                  className={`${fieldCls} w-full`}
                  value={form.name}
                  onChange={set("name")}
                  placeholder="e.g. House Allowance"
                />
              </label>
              <label className="space-y-1.5">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Kind
                </span>
                <select
                  className={`${fieldCls} w-full sm:w-auto`}
                  value={form.kind}
                  onChange={set("kind")}
                >
                  {KINDS.map(([v, l]) => (
                    <option key={v} value={v}>
                      {l}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1.5">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Category
                </span>
                <select
                  className={`${fieldCls} w-full sm:w-auto`}
                  value={form.category}
                  onChange={set("category")}
                >
                  {CATEGORIES[form.kind].map(([v, l]) => (
                    <option key={v} value={v}>
                      {l}
                    </option>
                  ))}
                </select>
              </label>
              {form.kind === "EARNING" && (
                <label className="flex items-center gap-2 pb-2.5 text-sm font-medium">
                  <input
                    type="checkbox"
                    checked={form.taxable}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, taxable: e.target.checked }))
                    }
                    className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                  />
                  Taxable
                </label>
              )}
              <Button type="submit" loading={busy}>
                <Plus className="h-4 w-4" />
                Add item
              </Button>
            </form>
          </Card>
        )}

        {!items ? (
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
              {items.length === 0 && (
                <li className="px-5 py-12 text-center text-sm text-slate-400">
                  No pay items yet — add one above.
                </li>
              )}
              {items.map((item) => (
                <li
                  key={item.id}
                  className={`flex items-center gap-3 px-5 py-3.5 ${
                    item.is_active ? "" : "opacity-50"
                  }`}
                >
                  <span
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                      item.kind === "EARNING"
                        ? "bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10 dark:text-emerald-400"
                        : "bg-rose-50 text-rose-500 dark:bg-rose-500/10 dark:text-rose-400"
                    }`}
                  >
                    {item.kind === "EARNING" ? (
                      <Banknote className="h-4.5 w-4.5" />
                    ) : (
                      <Building2 className="h-4.5 w-4.5" />
                    )}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold">
                      {item.name}
                    </p>
                    <p className="text-xs text-slate-400">
                      {item.category}
                      {item.kind === "EARNING" &&
                        (item.taxable ? " · taxable" : " · non-taxable")}
                    </p>
                  </div>
                  <Badge
                    tone={item.kind === "EARNING" ? "emerald" : "rose"}
                  >
                    {item.kind === "EARNING" ? "Earning" : "Deduction"}
                  </Badge>
                  {!item.is_active && <Badge tone="slate">Inactive</Badge>}
                  {canManage && (
                    <div className="flex items-center gap-1">
                      <Button
                        size="sm"
                        variant="ghost"
                        loading={rowBusy === item.id}
                        onClick={() => toggleActive(item)}
                      >
                        {item.is_active ? "Deactivate" : "Activate"}
                      </Button>
                      <button
                        onClick={() => remove(item)}
                        disabled={rowBusy === item.id}
                        className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-500 dark:hover:bg-rose-500/10"
                        aria-label={`Delete ${item.name}`}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>
    </DashboardLayout>
  );
}
