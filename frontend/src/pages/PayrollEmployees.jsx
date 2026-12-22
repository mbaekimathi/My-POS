import {
  Banknote,
  Building2,
  Plus,
  Save,
  Search,
  Settings2,
  Trash2,
  UsersRound,
  Wallet,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import DashboardLayout from "../components/DashboardLayout";
import PageHero from "../components/PageHero";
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
import { api, roleBase, ROLE_LABELS } from "../lib/api";

const CONTRACTS = [
  ["PERMANENT", "Permanent"],
  ["CONTRACT", "Fixed-term contract"],
  ["CASUAL", "Casual"],
  ["PROBATION", "Probation"],
];

const PAYMENT_METHODS = [
  ["BANK", "Bank transfer"],
  ["MPESA", "M-Pesa"],
  ["CASH", "Cash"],
  ["CHEQUE", "Cheque"],
];

const fieldCls =
  "w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 shadow-sm transition-all placeholder:text-slate-400 hover:border-slate-300 focus:outline-none focus:ring-4 focus:border-indigo-500 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:placeholder:text-slate-500 dark:hover:border-white/20 dark:focus:border-indigo-400";

const amountCls =
  "w-28 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm text-right tabular-nums text-slate-900 shadow-sm transition-all focus:outline-none focus:ring-2 focus:border-indigo-500 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:focus:border-indigo-400";

const EMPTY_PROFILE = {
  id_number: "",
  kra_pin: "",
  nssf_number: "",
  sha_number: "",
  contract_status: "PERMANENT",
  contract_start: "",
  contract_end: "",
  bank_name: "",
  bank_branch: "",
  bank_code: "",
  bank_account: "",
  account_name: "",
  mpesa_phone: "",
  payment_method: "",
};

function Field({ label, children }) {
  return (
    <label className="block space-y-1.5">
      <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
        {label}
      </span>
      {children}
    </label>
  );
}

export default function PayrollEmployees() {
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
    { icon: Banknote, label: "Employee Setup", active: true },
  ];

  const [users, setUsers] = useState([]);
  const [payItems, setPayItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState(null);

  const [detail, setDetail] = useState(null); // {employee, profile, items}
  const [detailLoading, setDetailLoading] = useState(false);
  const [form, setForm] = useState(EMPTY_PROFILE);
  const [saving, setSaving] = useState(false);

  const [newItemId, setNewItemId] = useState("");
  const [newAmount, setNewAmount] = useState("");
  const [itemDrafts, setItemDrafts] = useState({});
  const [itemBusy, setItemBusy] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [userList, itemList] = await Promise.all([
        api("/payroll/employees/?all=1"),
        api("/payroll/pay-items/"),
      ]);
      setUsers(userList);
      setPayItems(itemList);
      setLoadError(null);
    } catch (err) {
      setLoadError(err.message);
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    load();
  }, [load]);

  const loadDetail = useCallback(
    async (userId) => {
      setDetailLoading(true);
      try {
        const data = await api(`/payroll/employees/${userId}/`);
        setDetail(data);
        setForm({ ...EMPTY_PROFILE, ...(data.profile ?? {}) });
      } catch (err) {
        toast.error(err.message);
      } finally {
        setDetailLoading(false);
      }
    },
    [toast]
  );

  const select = (userId) => {
    setSelectedId(userId);
    setNewItemId("");
    setNewAmount("");
    setItemDrafts({});
    loadDetail(userId);
  };

  const sorted = useMemo(
    () =>
      [...users].sort((a, b) =>
        a.full_name.localeCompare(b.full_name)
      ),
    [users]
  );

  const query = search.trim().toLowerCase();
  const visible = sorted.filter(
    (u) =>
      !query ||
      u.full_name.toLowerCase().includes(query) ||
      u.email.toLowerCase().includes(query) ||
      (u.login_code ?? "").includes(query)
  );

  const assignedIds = useMemo(
    () => new Set((detail?.items ?? []).map((i) => i.pay_item.id)),
    [detail]
  );

  const availableItems = payItems.filter(
    (p) => p.is_active && !assignedIds.has(p.id)
  );

  const set = (key) => (e) =>
    setForm((f) => ({ ...f, [key]: e.target.value }));

  const saveProfile = async () => {
    setSaving(true);
    try {
      const data = await api(`/payroll/employees/${selectedId}/`, {
        method: "PATCH",
        body: {
          ...form,
          contract_start: form.contract_start || null,
          contract_end: form.contract_end || null,
        },
      });
      setDetail(data);
      setForm({ ...EMPTY_PROFILE, ...(data.profile ?? {}) });
      toast.success("Payroll profile saved.");
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  const addItem = async () => {
    if (!newItemId) {
      toast.error("Pick a pay item to assign.");
      return;
    }
    if (!(Number(newAmount) >= 0)) {
      toast.error("Enter the amount.");
      return;
    }
    setItemBusy("new");
    try {
      const created = await api(
        `/payroll/employees/${selectedId}/items/`,
        {
          method: "POST",
          body: { pay_item_id: Number(newItemId), amount: newAmount },
        }
      );
      setDetail((d) => ({ ...d, items: [...d.items, created] }));
      setNewItemId("");
      setNewAmount("");
      toast.success("Pay item assigned.");
    } catch (err) {
      toast.error(err.message);
    } finally {
      setItemBusy(null);
    }
  };

  const saveItemAmount = async (item) => {
    const raw = itemDrafts[item.id];
    if (raw === undefined || Number(raw) === Number(item.amount)) return;
    setItemBusy(item.id);
    try {
      const updated = await api(`/payroll/employee-items/${item.id}/`, {
        method: "PATCH",
        body: { amount: raw },
      });
      setDetail((d) => ({
        ...d,
        items: d.items.map((i) => (i.id === item.id ? updated : i)),
      }));
      setItemDrafts((d) => {
        const next = { ...d };
        delete next[item.id];
        return next;
      });
      toast.success("Amount updated.");
    } catch (err) {
      toast.error(err.message);
    } finally {
      setItemBusy(null);
    }
  };

  const removeItem = async (item) => {
    setItemBusy(item.id);
    try {
      await api(`/payroll/employee-items/${item.id}/`, {
        method: "DELETE",
      });
      setDetail((d) => ({
        ...d,
        items: d.items.filter((i) => i.id !== item.id),
      }));
      toast.success("Pay item removed.");
    } catch (err) {
      toast.error(err.message);
    } finally {
      setItemBusy(null);
    }
  };

  return (
    <DashboardLayout nav={nav} title="Payroll — Employee Setup">
      <div className="mx-auto max-w-6xl">
        <PageHero
          icon={Banknote}
          title="Employee payroll setup"
          sub="Statutory numbers, contract and payment details, plus each employee's pay items."
        />

        {loading ? (
          <Card>
            <div className="flex justify-center py-16">
              <Spinner />
            </div>
          </Card>
        ) : loadError ? (
          <Card>
            <ErrorState message={loadError} onRetry={load} />
          </Card>
        ) : (
          <div className="grid items-start gap-5 lg:grid-cols-[18rem_1fr]">
            {/* Employee picker */}
            <Card className="overflow-hidden">
              <div className="border-b border-slate-200/80 px-4 py-3.5 dark:border-white/5">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search employees"
                    autoComplete="off"
                    className={`${fieldCls} py-2 pl-9`}
                  />
                </div>
              </div>
              <ul className="max-h-[30rem] divide-y divide-slate-100 overflow-y-auto scroll-slim dark:divide-white/5">
                {visible.length === 0 && (
                  <li className="px-4 py-10 text-center text-sm text-slate-400">
                    No employees found.
                  </li>
                )}
                {visible.map((u) => {
                  const active = u.id === selectedId;
                  return (
                    <li key={u.id}>
                      <button
                        onClick={() => select(u.id)}
                        className={`flex w-full items-center gap-3 px-4 py-3 text-left transition-colors ${
                          active
                            ? "bg-indigo-50 dark:bg-indigo-500/10"
                            : "hover:bg-slate-50 dark:hover:bg-white/[0.03]"
                        }`}
                      >
                        <Avatar user={u} size="sm" />
                        <div className="min-w-0 flex-1">
                          <p
                            className={`truncate text-sm font-semibold ${
                              active
                                ? "text-indigo-700 dark:text-indigo-400"
                                : ""
                            }`}
                          >
                            {u.full_name}
                          </p>
                          <p className="truncate text-xs text-slate-400">
                            {ROLE_LABELS[u.role] ?? u.role}
                          </p>
                        </div>
                        {u.is_active === false && (
                          <Badge tone="violet">Payslip only</Badge>
                        )}
                        {u.status !== "APPROVED" && (
                          <Badge tone="amber">{u.status}</Badge>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </Card>

            {/* Selected employee setup */}
            {!selectedId ? (
              <Card className="px-6 py-16 text-center text-sm text-slate-400">
                Select an employee to set up their payroll details.
              </Card>
            ) : detailLoading || !detail ? (
              <Card>
                <div className="flex justify-center py-16">
                  <Spinner />
                </div>
              </Card>
            ) : (
              <div className="space-y-5">
                {/* Profile */}
                <Card className="overflow-hidden">
                  <div className="flex items-center justify-between gap-3 border-b border-slate-200/80 bg-gradient-to-r from-indigo-500/[0.05] to-violet-500/[0.06] px-5 py-4 dark:border-white/5 dark:from-indigo-500/10 dark:to-violet-500/10">
                    <div>
                      <h3 className="font-display font-semibold">
                        {detail.employee.full_name}
                      </h3>
                      <p className="text-xs text-slate-400">
                        Code {detail.employee.login_code} ·{" "}
                        {ROLE_LABELS[detail.employee.role] ??
                          detail.employee.role}
                        {" · "}
                        <Link
                          to={`${base}/hr-management/payroll/portal/${selectedId}`}
                          className="font-medium text-indigo-600 hover:underline dark:text-indigo-400"
                        >
                          Open portal
                        </Link>
                      </p>
                    </div>
                    {canManage && (
                      <Button
                        size="sm"
                        loading={saving}
                        onClick={saveProfile}
                      >
                        <Save className="h-4 w-4" />
                        Save profile
                      </Button>
                    )}
                  </div>

                  <fieldset
                    disabled={!canManage}
                    className="grid gap-4 p-4 sm:grid-cols-2 sm:p-5 lg:grid-cols-3"
                  >
                    <Field label="ID number">
                      <input
                        className={fieldCls}
                        value={form.id_number}
                        onChange={set("id_number")}
                      />
                    </Field>
                    <Field label="KRA PIN">
                      <input
                        className={fieldCls}
                        value={form.kra_pin}
                        onChange={set("kra_pin")}
                        placeholder="A000000000X"
                      />
                    </Field>
                    <Field label="NSSF number">
                      <input
                        className={fieldCls}
                        value={form.nssf_number}
                        onChange={set("nssf_number")}
                      />
                    </Field>
                    <Field label="SHA number">
                      <input
                        className={fieldCls}
                        value={form.sha_number}
                        onChange={set("sha_number")}
                      />
                    </Field>
                    <Field label="Contract status">
                      <select
                        className={fieldCls}
                        value={form.contract_status}
                        onChange={set("contract_status")}
                      >
                        {CONTRACTS.map(([v, l]) => (
                          <option key={v} value={v}>
                            {l}
                          </option>
                        ))}
                      </select>
                    </Field>
                    <Field label="Contract start">
                      <input
                        type="date"
                        className={fieldCls}
                        value={form.contract_start ?? ""}
                        onChange={set("contract_start")}
                      />
                    </Field>
                    <Field label="Contract end">
                      <input
                        type="date"
                        className={fieldCls}
                        value={form.contract_end ?? ""}
                        onChange={set("contract_end")}
                      />
                    </Field>
                    <Field label="Payment method">
                      <select
                        className={fieldCls}
                        value={form.payment_method}
                        onChange={set("payment_method")}
                      >
                        <option value="">Auto — filled details</option>
                        {PAYMENT_METHODS.map(([v, l]) => (
                          <option key={v} value={v}>
                            {l}
                          </option>
                        ))}
                      </select>
                    </Field>
                    {(!form.payment_method ||
                      form.payment_method === "BANK") && (
                      <>
                        <Field label="Bank name">
                          <input
                            className={fieldCls}
                            value={form.bank_name}
                            onChange={set("bank_name")}
                            placeholder="e.g. KCB"
                          />
                        </Field>
                        <Field label="Bank branch">
                          <input
                            className={fieldCls}
                            value={form.bank_branch}
                            onChange={set("bank_branch")}
                          />
                        </Field>
                        <Field label="Bank code">
                          <input
                            className={fieldCls}
                            value={form.bank_code}
                            onChange={set("bank_code")}
                            placeholder="EFT bank/branch code"
                          />
                        </Field>
                        <Field label="Account number">
                          <input
                            className={fieldCls}
                            value={form.bank_account}
                            onChange={set("bank_account")}
                          />
                        </Field>
                        <Field label="Account name">
                          <input
                            className={fieldCls}
                            value={form.account_name}
                            onChange={set("account_name")}
                            placeholder="Defaults to employee name"
                          />
                        </Field>
                      </>
                    )}
                    {(!form.payment_method ||
                      form.payment_method === "MPESA") && (
                      <Field label="M-Pesa phone">
                        <input
                          className={fieldCls}
                          value={form.mpesa_phone}
                          onChange={set("mpesa_phone")}
                          placeholder="2547…"
                        />
                      </Field>
                    )}
                  </fieldset>
                </Card>

                {/* Pay items */}
                <Card className="overflow-hidden">
                  <div className="flex items-center justify-between gap-3 border-b border-slate-200/80 px-5 py-4 dark:border-white/5">
                    <h3 className="font-display font-semibold">
                      Earnings &amp; deductions
                    </h3>
                    <Badge tone="indigo">{detail.items.length}</Badge>
                  </div>

                  <ul className="divide-y divide-slate-100 dark:divide-white/5">
                    {detail.items.length === 0 && (
                      <li className="px-5 py-8 text-center text-sm text-slate-400">
                        No pay items assigned yet.
                      </li>
                    )}
                    {detail.items.map((item) => (
                      <li
                        key={item.id}
                        className="flex flex-wrap items-center gap-2.5 px-5 py-3"
                      >
                        <span
                          className={`flex h-8 w-8 items-center justify-center rounded-lg ${
                            item.pay_item.kind === "EARNING"
                              ? "bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10 dark:text-emerald-400"
                              : "bg-rose-50 text-rose-500 dark:bg-rose-500/10 dark:text-rose-400"
                          }`}
                        >
                          {item.pay_item.kind === "EARNING" ? (
                            <Banknote className="h-4 w-4" />
                          ) : (
                            <Building2 className="h-4 w-4" />
                          )}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-semibold">
                            {item.pay_item.name}
                          </p>
                          <p className="text-xs text-slate-400">
                            {item.pay_item.category}
                            {item.pay_item.kind === "EARNING" &&
                              (item.pay_item.taxable
                                ? " · taxable"
                                : " · non-taxable")}
                          </p>
                        </div>
                        <input
                          className={amountCls}
                          value={itemDrafts[item.id] ?? item.amount}
                          onChange={(e) =>
                            setItemDrafts((d) => ({
                              ...d,
                              [item.id]: e.target.value,
                            }))
                          }
                          disabled={!canManage}
                          inputMode="decimal"
                          aria-label={`${item.pay_item.name} amount`}
                        />
                        {canManage && itemDrafts[item.id] !== undefined && (
                          <Button
                            size="sm"
                            variant="secondary"
                            loading={itemBusy === item.id}
                            onClick={() => saveItemAmount(item)}
                          >
                            <Save className="h-3.5 w-3.5" />
                          </Button>
                        )}
                        {canManage && (
                          <button
                            onClick={() => removeItem(item)}
                            disabled={itemBusy === item.id}
                            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-500 dark:hover:bg-rose-500/10"
                            aria-label={`Remove ${item.pay_item.name}`}
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>

                  {canManage && (
                    <div className="flex flex-wrap items-center gap-2.5 border-t border-slate-200/80 bg-slate-50/60 px-5 py-3.5 dark:border-white/5 dark:bg-white/[0.02]">
                      <select
                        className={`${fieldCls} max-w-xs py-2`}
                        value={newItemId}
                        onChange={(e) => setNewItemId(e.target.value)}
                        aria-label="Pay item to assign"
                      >
                        <option value="">Assign a pay item…</option>
                        {availableItems.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} ({p.kind === "EARNING" ? "+" : "−"})
                          </option>
                        ))}
                      </select>
                      <input
                        className={amountCls}
                        value={newAmount}
                        onChange={(e) => setNewAmount(e.target.value)}
                        placeholder="Amount"
                        inputMode="decimal"
                        aria-label="Amount"
                      />
                      <Button
                        size="sm"
                        variant="secondary"
                        loading={itemBusy === "new"}
                        onClick={addItem}
                      >
                        <Plus className="h-4 w-4" />
                        Assign
                      </Button>
                    </div>
                  )}
                </Card>
              </div>
            )}
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}
