import { UserRoundPlus } from "lucide-react";
import { useState } from "react";
import { api } from "../lib/api";
import ModalShell from "./ModalShell";
import { Button, Input } from "./ui";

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

const EMPTY = {
  first_name: "",
  last_name: "",
  phone: "",
  email: "",
  id_number: "",
  kra_pin: "",
  nssf_number: "",
  sha_number: "",
  contract_status: "PERMANENT",
  contract_start: "",
  contract_end: "",
  basic_salary: "",
  bank_name: "",
  bank_branch: "",
  bank_code: "",
  bank_account: "",
  account_name: "",
  mpesa_phone: "",
  payment_method: "",
};

function Section({ children }) {
  return (
    <p className="border-t border-slate-200/80 pt-4 text-[11px] font-semibold uppercase tracking-wider text-slate-400 first:border-0 first:pt-0 dark:border-white/10 dark:text-slate-500">
      {children}
    </p>
  );
}

function Field({ label, optional = false, children }) {
  return (
    <label className="block space-y-1.5">
      <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
        {label}
        {optional && (
          <span className="ml-1.5 font-normal normal-case text-slate-400">
            (optional)
          </span>
        )}
      </span>
      {children}
    </label>
  );
}

export default function PayrollEmployeeModal({ open, onClose, onSaved }) {
  const [form, setForm] = useState(EMPTY);
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);

  if (!open) return null;

  const set = (k) => (e) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  const err = (k) => {
    const v = errors[k];
    return v ? (Array.isArray(v) ? v[0] : String(v)) : "";
  };

  const valid =
    form.first_name.trim() && form.last_name.trim() && form.payment_method;

  const submit = async (e) => {
    e.preventDefault();
    if (!valid) return;
    setSaving(true);
    setErrors({});
    try {
      const created = await api("/payroll/employees/", {
        method: "POST",
        body: {
          ...form,
          contract_start: form.contract_start || null,
          contract_end: form.contract_end || null,
          basic_salary: form.basic_salary === "" ? "0" : form.basic_salary,
        },
      });
      setForm(EMPTY);
      onSaved?.(created);
      onClose();
    } catch (e2) {
      if (e2.data && typeof e2.data === "object") {
        setErrors(e2.data);
      } else {
        setErrors({ detail: e2.message });
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalShell
      icon={UserRoundPlus}
      title="Register employee"
      sub="Payslip-only — no app login is created."
      onClose={onClose}
      xl
    >
      <form onSubmit={submit} className="space-y-4">
        <Section>Employee</Section>
        <div className="grid gap-4 sm:grid-cols-2">
          <Input
            label="First name"
            required
            value={form.first_name}
            onChange={set("first_name")}
            error={err("first_name")}
          />
          <Input
            label="Last name"
            required
            value={form.last_name}
            onChange={set("last_name")}
            error={err("last_name")}
          />
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <Input
            label="ID number"
            inputMode="numeric"
            value={form.id_number}
            onChange={set("id_number")}
            error={err("id_number")}
            hint={!err("id_number") ? "National ID" : undefined}
          />
          <Input
            label="Phone"
            type="tel"
            value={form.phone}
            onChange={set("phone")}
            error={err("phone")}
          />
          <Input
            label="Email"
            type="email"
            value={form.email}
            onChange={set("email")}
            error={err("email")}
            hint={!err("email") ? "Optional" : undefined}
          />
        </div>

        <Section>Statutory</Section>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="KRA PIN" optional>
            <input
              className={fieldCls}
              value={form.kra_pin}
              onChange={set("kra_pin")}
              placeholder="A000000000X"
            />
          </Field>
          <Field label="NSSF number" optional>
            <input
              className={fieldCls}
              value={form.nssf_number}
              onChange={set("nssf_number")}
            />
          </Field>
          <Field label="SHA number" optional>
            <input
              className={fieldCls}
              value={form.sha_number}
              onChange={set("sha_number")}
            />
          </Field>
        </div>

        <Section>Contract</Section>
        <div className="grid gap-4 sm:grid-cols-3">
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
          <Field label="Contract start" optional>
            <input
              type="date"
              className={fieldCls}
              value={form.contract_start ?? ""}
              onChange={set("contract_start")}
            />
          </Field>
          <Field label="Contract end" optional>
            <input
              type="date"
              className={fieldCls}
              value={form.contract_end ?? ""}
              onChange={set("contract_end")}
            />
          </Field>
        </div>
        {err("contract_end") && (
          <p className="text-xs text-rose-500">{err("contract_end")}</p>
        )}

        <Section>Payment</Section>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Gross pay" optional>
            <input
              className={fieldCls}
              value={form.basic_salary}
              onChange={set("basic_salary")}
              placeholder="Amount before deductions"
              inputMode="decimal"
            />
          </Field>
          <Field label="Payment method">
            <select
              className={fieldCls}
              value={form.payment_method}
              onChange={set("payment_method")}
              required
            >
              <option value="" disabled hidden>
                Select payment method
              </option>
              {PAYMENT_METHODS.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </Field>
        </div>

        {form.payment_method === "BANK" && (
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Bank name">
              <input
                className={fieldCls}
                value={form.bank_name}
                onChange={set("bank_name")}
                placeholder="e.g. KCB"
              />
            </Field>
            <Field label="Bank branch" optional>
              <input
                className={fieldCls}
                value={form.bank_branch}
                onChange={set("bank_branch")}
              />
            </Field>
            <Field label="Bank code" optional>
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
            <Field label="Account name" optional>
              <input
                className={fieldCls}
                value={form.account_name}
                onChange={set("account_name")}
                placeholder="Defaults to employee name"
              />
            </Field>
          </div>
        )}
        {form.payment_method === "MPESA" && (
          <Field label="M-Pesa phone">
            <input
              className={fieldCls}
              value={form.mpesa_phone}
              onChange={set("mpesa_phone")}
              placeholder="2547…"
            />
          </Field>
        )}
        {(form.payment_method === "CASH" ||
          form.payment_method === "CHEQUE") && (
          <p className="text-xs text-slate-400">
            {form.payment_method === "CASH"
              ? "Paid in cash — no account details needed."
              : "Paid by cheque — no account details needed."}
          </p>
        )}

        {errors.detail && (
          <p className="text-sm text-rose-500">{errors.detail}</p>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={saving} disabled={!valid}>
            <UserRoundPlus className="h-4 w-4" />
            Register employee
          </Button>
        </div>
      </form>
    </ModalShell>
  );
}
