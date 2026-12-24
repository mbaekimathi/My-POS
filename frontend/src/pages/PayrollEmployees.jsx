import {
  Banknote,
  Plus,
  Save,
  Search,
  UsersRound,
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

const EMPTY_PROFILE = {
  id_number: "",
  kra_pin: "",
  nssf_number: "",
  sha_number: "",
  contract_status: "PERMANENT",
  contract_start: "",
  contract_end: "",
  basic_salary: "",
  pay_date: "",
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
      end: true,
    },
    { icon: Banknote, label: "Employee Setup", active: true },
  ];

  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState(null);

  const [detail, setDetail] = useState(null); // {employee, profile, items}
  const [detailLoading, setDetailLoading] = useState(false);
  const [form, setForm] = useState(EMPTY_PROFILE);
  const [saving, setSaving] = useState(false);

  const [showUnregistered, setShowUnregistered] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const userList = await api("/payroll/employees/?all=1");
      setUsers(userList);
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
  const matches = (u) =>
    !query ||
    u.full_name.toLowerCase().includes(query) ||
    u.email.toLowerCase().includes(query) ||
    (u.login_code ?? "").includes(query);
  const visible = sorted.filter((u) => u.registered && matches(u));
  const unregistered = sorted.filter((u) => !u.registered && matches(u));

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
          basic_salary: form.basic_salary === "" ? "0" : form.basic_salary,
          pay_date: form.pay_date || null,
        },
      });
      setDetail(data);
      setForm({ ...EMPTY_PROFILE, ...(data.profile ?? {}) });
      setUsers((us) =>
        us.map((u) =>
          u.id === selectedId
            ? {
                ...u,
                registered: true,
                contract_status: data.profile?.contract_status,
              }
            : u
        )
      );
      toast.success("Payroll profile saved.");
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <DashboardLayout nav={nav} title="Payroll — Employee Setup">
      <div className="mx-auto max-w-6xl">
        <PageHero
          icon={Banknote}
          title="Employee payroll setup"
          sub="Each employee's gross pay, contract and payment details — statutory numbers optional."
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
                    {query
                      ? "No registered employees match."
                      : "No employees registered yet."}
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
              {canManage && unregistered.length > 0 && (
                <div className="border-t border-slate-200/80 dark:border-white/5">
                  <button
                    type="button"
                    onClick={() => setShowUnregistered((s) => !s)}
                    className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left text-xs font-semibold text-slate-500 transition-colors hover:bg-slate-50 hover:text-indigo-600 dark:text-slate-400 dark:hover:bg-white/[0.03] dark:hover:text-indigo-400"
                  >
                    <span className="flex items-center gap-1.5">
                      <Plus className="h-3.5 w-3.5" />
                      Register an employee
                    </span>
                    <Badge tone="indigo">{unregistered.length}</Badge>
                  </button>
                  {showUnregistered && (
                    <ul className="max-h-56 divide-y divide-slate-100 overflow-y-auto scroll-slim border-t border-slate-100 dark:divide-white/5 dark:border-white/5">
                      {unregistered.map((u) => (
                        <li key={u.id}>
                          <button
                            onClick={() => select(u.id)}
                            className={`flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors ${
                              u.id === selectedId
                                ? "bg-indigo-50 dark:bg-indigo-500/10"
                                : "hover:bg-slate-50 dark:hover:bg-white/[0.03]"
                            }`}
                          >
                            <Avatar user={u} size="sm" />
                            <div className="min-w-0 flex-1">
                              <p
                                className={`truncate text-sm font-semibold ${
                                  u.id === selectedId
                                    ? "text-indigo-700 dark:text-indigo-400"
                                    : ""
                                }`}
                              >
                                {u.full_name}
                              </p>
                              <p className="truncate text-xs text-slate-400">
                                {ROLE_LABELS[u.role] ?? u.role} · not on
                                payroll
                              </p>
                            </div>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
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
                    <Field label="Gross pay">
                      <input
                        className={fieldCls}
                        value={form.basic_salary}
                        onChange={set("basic_salary")}
                        placeholder="Amount before deductions"
                        inputMode="decimal"
                      />
                    </Field>
                    <Field label="Pay date">
                      <input
                        type="date"
                        className={fieldCls}
                        value={form.pay_date ?? ""}
                        onChange={set("pay_date")}
                      />
                    </Field>
                    <Field label="ID number">
                      <input
                        className={fieldCls}
                        value={form.id_number}
                        onChange={set("id_number")}
                      />
                    </Field>
                    <Field label="KRA PIN (optional)">
                      <input
                        className={fieldCls}
                        value={form.kra_pin}
                        onChange={set("kra_pin")}
                        placeholder="A000000000X"
                      />
                    </Field>
                    <Field label="NSSF number (optional)">
                      <input
                        className={fieldCls}
                        value={form.nssf_number}
                        onChange={set("nssf_number")}
                      />
                    </Field>
                    <Field label="SHA number (optional)">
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
              </div>
            )}
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}
