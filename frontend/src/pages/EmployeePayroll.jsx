import {
  ArrowLeft,
  Banknote,
  Building2,
  ChevronRight,
  FileDown,
  FileText,
  HandCoins,
  IdCard,
  Pencil,
  PiggyBank,
  Printer,
  ReceiptText,
  Trash2,
  Undo2,
  UsersRound,
  Wallet,
  X,
} from "lucide-react";
import { Fragment, useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import DashboardLayout from "../components/DashboardLayout";
import ModalShell from "../components/ModalShell";
import PageHero from "../components/PageHero";
import PdfPreviewModal from "../components/PdfPreviewModal";
import PayrollCodeGate from "../components/PayrollCodeGate";
import {
  Badge,
  Button,
  Card,
  ErrorState,
  Input,
  Spinner,
  StatCard,
} from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { api, roleBase, ROLE_LABELS } from "../lib/api";
import { isPayrollUnlocked } from "../lib/payrollUnlock";
import { downloadPdf, printPdf } from "../lib/pdf";

const fmt = (v) =>
  Number(v ?? 0).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

// Stat cards show whole-shilling amounts — the tables keep the cents.
const fmtStat = (v) =>
  Number(v ?? 0).toLocaleString(undefined, { maximumFractionDigits: 0 });

const fmtD = (v) =>
  v
    ? new Date(v).toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : "—";

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const periodName = (period, short = false) => {
  const [y, m] = String(period ?? "").split("-").map(Number);
  if (!y || !m) return period || "—";
  return `${short ? MONTHS[m - 1].slice(0, 3) : MONTHS[m - 1]} ${y}`;
};

const CONTRACT_LABELS = {
  PERMANENT: "Permanent",
  CONTRACT: "Fixed-term contract",
  CASUAL: "Casual",
  PROBATION: "Probation",
};

const ADV_TONES = {
  OUTSTANDING: "amber",
  RECOVERING: "indigo",
  RECOVERED: "emerald",
};

const METHODS = [
  ["BANK", "Bank transfer"],
  ["MPESA", "M-Pesa"],
  ["CASH", "Cash"],
  ["CHEQUE", "Cheque"],
];

const METHOD_LABELS = Object.fromEntries(METHODS);

const fieldCls =
  "w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 shadow-sm transition-all placeholder:text-slate-400 hover:border-slate-300 focus:outline-none focus:ring-4 focus:border-indigo-500 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:placeholder:text-slate-500 dark:hover:border-white/20 dark:focus:border-indigo-400";

const today = () => new Date().toISOString().slice(0, 10);

function fieldError(err, field) {
  const v = err?.data?.[field];
  if (!v) return null;
  return Array.isArray(v) ? v[0] : String(v);
}

// A field-level API error stays quiet only while every key lands on an
// input that renders it — anything else (`detail`, `non_field_errors`,
// or a 400 on a field the form doesn't show) must surface as a message
// or the form looks dead on submit.
function unshownError(err, rendered) {
  if (!err?.message) return null;
  const data = err.data;
  if (!data || typeof data !== "object") return err.message;
  const key = Object.keys(data).find((k) => !rendered.includes(k));
  if (!key) return null;
  const v = Array.isArray(data[key]) ? data[key][0] : data[key];
  return key === "detail" || key === "non_field_errors"
    ? String(v)
    : `${key.replaceAll("_", " ")}: ${v}`;
}

function FormError({ error, fields }) {
  const msg = unshownError(error, fields);
  return msg ? <p className="text-sm text-rose-500">{msg}</p> : null;
}

const PAY_FIELDS = ["payslip", "amount", "paid_on", "reference", "notes"];
const ADVANCE_FIELDS = [
  "amount", "monthly_recovery", "issued_on", "reference", "reason",
];
const DEDUCTION_FIELDS = [
  "category", "kind", "incident_on", "activity_amount", "amount",
  "description",
];


function PayModal({
  slips = [],
  advances = [],
  deductions = [],
  basicSalary = 0,
  initialId = null,
  employee,
  onClose,
  onSaved,
}) {
  const toast = useToast();
  const [slipId, setSlipId] = useState(initialId ?? slips[0]?.id ?? null);
  const slip = slips.find((s) => s.id === slipId) ?? null;
  const openAdvances = advances.filter(
    (a) => Number(a.outstanding) > 0.004
  );
  const advanceDue = openAdvances.reduce(
    (s, a) => s + Number(a.outstanding || 0),
    0
  );
  const slipAdvance = slip ? Number(slip.advance_recovery || 0) : 0;
  const slipOtherDeductions = slip
    ? Math.max(0, Number(slip.total_deductions || 0) - slipAdvance)
    : 0;
  const slipBalance = slip ? Number(slip.balance ?? slip.net) : 0;
  const slipPaid = slip ? Number(slip.paid || 0) : 0;
  const baseAmount = slip
    ? slipBalance
    : basicSalary > 0
      ? basicSalary
      : advanceDue;
  const recoverableAdvance =
    !slip || slipAdvance <= 0.004
      ? (openAdvances.at(-1) ?? null)
      : null;
  const recoverInstallment = recoverableAdvance
    ? Math.min(
        Number(recoverableAdvance.outstanding || 0),
        Number(recoverableAdvance.monthly_recovery || 0) > 0
          ? Number(recoverableAdvance.monthly_recovery)
          : Number(recoverableAdvance.outstanding || 0)
      )
    : 0;
  const [recoverAdvance, setRecoverAdvance] = useState(false);
  const [recoverIds, setRecoverIds] = useState(() => new Set());
  const recoverableDeductions = deductions.filter(
    (d) => !d.payslip_number && !d.receipt_number
  );
  const deductionsTotal = recoverableDeductions
    .filter((d) => recoverIds.has(d.id))
    .reduce((s, d) => s + Number(d.amount || 0), 0);
  const [form, setForm] = useState({
    amount: baseAmount > 0 ? String(baseAmount) : "",
    paid_on: today(),
    method: "BANK",
    reference: "",
    notes: "",
  });
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState(null);

  const set = (key) => (e) =>
    setForm((f) => ({ ...f, [key]: e.target.value }));

  const chooseSlip = (e) => {
    const next =
      slips.find((s) => s.id === Number(e.target.value)) ?? null;
    setSlipId(next?.id ?? null);
    setRecoverAdvance(false);
    setRecoverIds(new Set());
    setForm((f) => ({
      ...f,
      amount: next
        ? String(next.balance ?? next.net)
        : basicSalary > 0
          ? String(basicSalary)
          : advanceDue > 0
            ? String(advanceDue)
            : "",
    }));
  };

  const toggleRecover = () => {
    const next = !recoverAdvance;
    setRecoverAdvance(next);
    setForm((f) => ({
      ...f,
      amount: String(
        Math.max(
          0,
          baseAmount - (next ? recoverInstallment : 0) - deductionsTotal
        )
      ),
    }));
  };

  const toggleDeduction = (id) => {
    const next = new Set(recoverIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setRecoverIds(next);
    const total = recoverableDeductions
      .filter((d) => next.has(d.id))
      .reduce((s, d) => s + Number(d.amount || 0), 0);
    setForm((f) => ({
      ...f,
      amount: String(
        Math.max(
          0,
          baseAmount - (recoverAdvance ? recoverInstallment : 0) - total
        )
      ),
    }));
  };

  const submit = async (e) => {
    e.preventDefault();
    setFormError(null);
    setSubmitting(true);
    try {
      const payment = await api(
        `/payroll/employees/${employee.id}/payments/`,
        {
          method: "POST",
          body: {
            ...form,
            payslip: slip?.id ?? null,
            recover_advance: recoverAdvance,
            recover_deductions: [...recoverIds],
          },
        }
      );
      toast.success(`Payment ${payment.receipt_number} recorded.`);
      onSaved?.(payment);
    } catch (err) {
      setFormError(err);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ModalShell
      icon={Banknote}
      iconCls="bg-gradient-to-br from-emerald-600 to-teal-600 shadow-emerald-600/25"
      title="Pay employee"
      sub={`${employee.full_name}${slip ? ` · ${periodName(slip.period)} salary` : " · ad-hoc payment"}`}
      onClose={onClose}
    >
      <form onSubmit={submit} className="space-y-4">
        {slips.length > 0 && (
          <div className="space-y-1.5">
            <label
              htmlFor="pay-slip"
              className="block text-sm font-semibold text-slate-700 dark:text-slate-300"
            >
              Payslip
            </label>
            <select
              id="pay-slip"
              className={fieldCls}
              value={slipId ?? ""}
              onChange={chooseSlip}
            >
              {slips.map((s) => (
                <option key={s.id} value={s.id}>
                  {periodName(s.period)} · {s.payslip_number} —{" "}
                  {fmt(s.balance ?? s.net)} due
                </option>
              ))}
            </select>
            {fieldError(formError, "payslip") && (
              <p className="text-xs text-rose-500">
                {fieldError(formError, "payslip")}
              </p>
            )}
          </div>
        )}

        {slip && (
          <div className="rounded-xl border border-slate-200/80 bg-slate-50/80 px-4 py-3 dark:border-white/10 dark:bg-white/[0.03]">
            <div className="flex items-center justify-between">
              <p className="text-[10px] font-bold uppercase tracking-widest text-slate-400">
                Payslip breakdown
              </p>
              <span className="font-mono text-[10px] text-slate-400">
                {slip.payslip_number}
              </span>
            </div>
            <dl className="mt-2 space-y-1 text-xs">
              <div className="flex justify-between">
                <dt className="text-slate-500">Gross pay</dt>
                <dd className="font-medium tabular-nums">
                  {fmt(slip.gross)}
                </dd>
              </div>
              {slipOtherDeductions > 0.004 && (
                <div className="flex justify-between">
                  <dt className="text-slate-500">Deductions</dt>
                  <dd className="font-medium tabular-nums text-rose-500">
                    −{fmt(slipOtherDeductions)}
                  </dd>
                </div>
              )}
              {slipAdvance > 0.004 && (
                <div className="flex justify-between">
                  <dt className="text-amber-600 dark:text-amber-400">
                    Advance recovery
                  </dt>
                  <dd className="font-semibold tabular-nums text-amber-600 dark:text-amber-400">
                    −{fmt(slipAdvance)}
                  </dd>
                </div>
              )}
              <div className="flex justify-between border-t border-slate-200/80 pt-1.5 dark:border-white/10">
                <dt className="font-semibold">Net pay</dt>
                <dd className="font-bold tabular-nums">{fmt(slip.net)}</dd>
              </div>
              {slipPaid > 0.004 && (
                <div className="flex justify-between">
                  <dt className="text-slate-500">Already paid</dt>
                  <dd className="font-medium tabular-nums text-slate-500">
                    −{fmt(slipPaid)}
                  </dd>
                </div>
              )}
              <div className="flex justify-between">
                <dt className="font-semibold text-emerald-600 dark:text-emerald-400">
                  Balance due
                </dt>
                <dd className="font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                  {fmt(slipBalance)}
                </dd>
              </div>
            </dl>
          </div>
        )}

        {!slip && openAdvances.length > 0 && (
          <div className="flex items-start gap-2.5 rounded-xl border border-amber-200/70 bg-amber-50/70 px-3.5 py-2.5 text-xs text-amber-800 dark:border-amber-500/15 dark:bg-amber-500/[0.07] dark:text-amber-300">
            <HandCoins className="mt-0.5 h-4 w-4 shrink-0" />
            <p>
              <span className="font-semibold">
                {openAdvances.length} advance
                {openAdvances.length === 1 ? "" : "s"} outstanding · KES{" "}
                {fmt(advanceDue)}
              </span>{" "}
              — recovered automatically on upcoming payslips, or tick
              "Recover advance" below to claw it back now.
            </p>
          </div>
        )}
        <Input
          label="Amount"
          name="amount"
          type="number"
          min="0.01"
          step="0.01"
          inputMode="decimal"
          value={form.amount}
          onChange={set("amount")}
          hint={
            recoverAdvance || deductionsTotal > 0
              ? `${[
                  recoverAdvance
                    ? `advance recovery of ${fmt(recoverInstallment)}`
                    : null,
                  deductionsTotal > 0
                    ? `logged deductions of ${fmt(deductionsTotal)}`
                    : null,
                ]
                  .filter(Boolean)
                  .join(" and ")} already deducted from this amount`
              : slip
                ? `Outstanding balance: ${fmt(slip.balance ?? slip.net)}`
                : "Ad-hoc payment — not tied to a payslip"
          }
          error={fieldError(formError, "amount")}
          required
        />
        {recoverableAdvance && (
          <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-emerald-200/80 bg-emerald-50/50 px-3.5 py-3 transition-colors hover:bg-emerald-50 dark:border-emerald-500/20 dark:bg-emerald-500/[0.06] dark:hover:bg-emerald-500/10">
            <input
              type="checkbox"
              checked={recoverAdvance}
              onChange={toggleRecover}
              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500/30 dark:border-white/20 dark:bg-white/10"
            />
            <span className="text-xs">
              <span className="block font-semibold text-emerald-800 dark:text-emerald-300">
                Recover advance — deduct KES {fmt(recoverInstallment)}
              </span>
              <span className="mt-0.5 block text-emerald-700/80 dark:text-emerald-400/70">
                Deducts the "recover per month" amount of{" "}
                {recoverableAdvance.advance_number} from this payment, then
                clears it from the outstanding salary advance.
              </span>
            </span>
          </label>
        )}
        {recoverableDeductions.length > 0 && (
          <div className="rounded-xl border border-rose-200/80 bg-rose-50/50 px-3.5 py-3 dark:border-rose-500/20 dark:bg-rose-500/[0.06]">
            <p className="text-xs font-semibold text-rose-800 dark:text-rose-300">
              Recover logged deductions
            </p>
            <div className="mt-2 space-y-0.5">
              {recoverableDeductions.map((d) => (
                <label
                  key={d.id}
                  className="flex cursor-pointer items-center gap-2.5 rounded-lg px-1.5 py-1.5 text-xs transition-colors hover:bg-rose-100/60 dark:hover:bg-rose-500/10"
                >
                  <input
                    type="checkbox"
                    checked={recoverIds.has(d.id)}
                    onChange={() => toggleDeduction(d.id)}
                    className="h-4 w-4 shrink-0 rounded border-slate-300 text-rose-500 focus:ring-rose-500/30 dark:border-white/20 dark:bg-white/10"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="font-medium text-slate-700 dark:text-slate-200">
                      {d.kind}
                    </span>
                    <span className="text-slate-400">
                      {" "}
                      · {d.category}
                      {d.description ? ` · ${d.description}` : ""}
                    </span>
                  </span>
                  <span className="shrink-0 font-semibold tabular-nums text-rose-500 dark:text-rose-400">
                    −{fmt(d.amount)}
                  </span>
                </label>
              ))}
            </div>
            <p className="mt-2 text-[11px] leading-relaxed text-rose-700/70 dark:text-rose-400/60">
              Ticked deductions come off this payment and are marked
              recovered — they won't be deducted again on a future
              payslip.
            </p>
          </div>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Input
            label="Date paid"
            name="paid_on"
            type="date"
            value={form.paid_on}
            onChange={set("paid_on")}
            error={fieldError(formError, "paid_on")}
            required
          />
          <div className="space-y-1.5">
            <label
              htmlFor="pay-method"
              className="block text-sm font-semibold text-slate-700 dark:text-slate-300"
            >
              Method
            </label>
            <select
              id="pay-method"
              className={fieldCls}
              value={form.method}
              onChange={set("method")}
            >
              {METHODS.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </div>
        </div>
        <Input
          label="Reference"
          name="reference"
          value={form.reference}
          onChange={set("reference")}
          placeholder="EFT / M-Pesa transaction ref"
          error={fieldError(formError, "reference")}
        />
        <Input
          label="Notes"
          name="notes"
          value={form.notes}
          onChange={set("notes")}
          placeholder="Optional"
          error={fieldError(formError, "notes")}
        />
        <FormError error={formError} fields={PAY_FIELDS} />
        <Button type="submit" loading={submitting} className="w-full">
          <Banknote className="h-4 w-4" />
          Pay {fmt(form.amount)}
        </Button>
      </form>
    </ModalShell>
  );
}

function AdvanceModal({ employee, onClose, onSaved }) {
  const toast = useToast();
  const [form, setForm] = useState({
    amount: "",
    issued_on: today(),
    method: "MPESA",
    reference: "",
    reason: "",
    monthly_recovery: "0",
  });
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState(null);

  const set = (key) => (e) =>
    setForm((f) => ({ ...f, [key]: e.target.value }));

  const submit = async (e) => {
    e.preventDefault();
    setFormError(null);
    setSubmitting(true);
    try {
      const advance = await api(
        `/payroll/employees/${employee.id}/advances/`,
        { method: "POST", body: form }
      );
      toast.success(`Advance ${advance.advance_number} issued.`);
      onSaved?.(advance);
    } catch (err) {
      setFormError(err);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ModalShell
      icon={HandCoins}
      iconCls="bg-gradient-to-br from-amber-500 to-orange-600 shadow-amber-600/25"
      title="Pay salary advance"
      sub={`${employee.full_name} — recovered through payroll deductions`}
      onClose={onClose}
    >
      <form onSubmit={submit} className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <Input
            label="Amount"
            name="adv-amount"
            type="number"
            min="0.01"
            step="0.01"
            inputMode="decimal"
            value={form.amount}
            onChange={set("amount")}
            error={fieldError(formError, "amount")}
            required
          />
          <Input
            label="Recover per month"
            name="monthly_recovery"
            type="number"
            min="0"
            step="0.01"
            inputMode="decimal"
            value={form.monthly_recovery}
            onChange={set("monthly_recovery")}
            hint="0 = full balance next run"
            error={fieldError(formError, "monthly_recovery")}
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Input
            label="Date issued"
            name="issued_on"
            type="date"
            value={form.issued_on}
            onChange={set("issued_on")}
            error={fieldError(formError, "issued_on")}
            required
          />
          <div className="space-y-1.5">
            <label
              htmlFor="adv-method"
              className="block text-sm font-semibold text-slate-700 dark:text-slate-300"
            >
              Method
            </label>
            <select
              id="adv-method"
              className={fieldCls}
              value={form.method}
              onChange={set("method")}
            >
              {METHODS.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </div>
        </div>
        <Input
          label="Reference"
          name="adv-reference"
          value={form.reference}
          onChange={set("reference")}
          placeholder="EFT / M-Pesa transaction ref"
          error={fieldError(formError, "reference")}
        />
        <Input
          label="Reason"
          name="reason"
          value={form.reason}
          onChange={set("reason")}
          placeholder="e.g. Emergency, school fees"
          error={fieldError(formError, "reason")}
        />
        <FormError error={formError} fields={ADVANCE_FIELDS} />
        <Button type="submit" loading={submitting} className="w-full">
          <HandCoins className="h-4 w-4" />
          Issue advance
        </Button>
      </form>
    </ModalShell>
  );
}

function DeductionModal({ employee, onClose, onSaved }) {
  const toast = useToast();
  const [options, setOptions] = useState({ categories: [], kinds: [] });
  const [adding, setAdding] = useState(null); // "category" | "kind" | null
  const [newName, setNewName] = useState("");
  const [addBusy, setAddBusy] = useState(false);
  const [form, setForm] = useState({
    category: "",
    kind: "",
    incident_on: today(),
    activity_amount: "",
    amount: "",
    description: "",
  });
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState(null);

  useEffect(() => {
    let live = true;
    Promise.all([
      api("/payroll/deduction-categories/"),
      api("/payroll/deduction-kinds/"),
    ])
      .then(([categories, kinds]) => {
        if (!live) return;
        setOptions({ categories, kinds });
        setForm((f) => ({
          ...f,
          category: f.category || categories[0]?.name || "",
          kind: f.kind || kinds[0]?.name || "",
        }));
      })
      .catch((err) => live && toast.error(err.message));
    return () => {
      live = false;
    };
  }, [toast]);

  const set = (key) => (e) =>
    setForm((f) => {
      const next = { ...f, [key]: e.target.value };
      // The deduction defaults to the incident's full value until the
      // user overrides it.
      if (key === "activity_amount" && !f.amount) {
        next.amount = e.target.value;
      }
      return next;
    });

  const pick = (key) => (e) => {
    if (e.target.value === "__new__") {
      setAdding(key);
      setNewName("");
      return;
    }
    set(key)(e);
  };

  const addOption = async () => {
    const name = newName.trim();
    if (!name) return;
    setAddBusy(true);
    try {
      const created = await api(
        adding === "category"
          ? "/payroll/deduction-categories/"
          : "/payroll/deduction-kinds/",
        { method: "POST", body: { name } }
      );
      const listKey = adding === "category" ? "categories" : "kinds";
      setOptions((o) => ({
        ...o,
        [listKey]: [...o[listKey], created].sort((a, b) =>
          a.name.localeCompare(b.name)
        ),
      }));
      setForm((f) => ({ ...f, [adding]: created.name }));
      setAdding(null);
      setNewName("");
    } catch (err) {
      toast.error(err.message);
    } finally {
      setAddBusy(false);
    }
  };

  const optionField = (key, label, list) => (
    <div className="space-y-1.5">
      <label
        htmlFor={`ded-${key}`}
        className="block text-sm font-semibold text-slate-700 dark:text-slate-300"
      >
        {label}
      </label>
      {adding === key ? (
        <div className="flex items-center gap-2">
          <input
            id={`ded-${key}`}
            className={fieldCls}
            value={newName}
            autoFocus
            placeholder={`New ${label.toLowerCase()}…`}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                addOption();
              }
              if (e.key === "Escape") setAdding(null);
            }}
          />
          <Button
            type="button"
            size="sm"
            loading={addBusy}
            onClick={addOption}
          >
            Add
          </Button>
          <button
            type="button"
            onClick={() => setAdding(null)}
            className="shrink-0 rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-white/10"
            aria-label="Cancel"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      ) : (
        <select
          id={`ded-${key}`}
          className={fieldCls}
          value={form[key]}
          onChange={pick(key)}
        >
          {list.map((o) => (
            <option key={o.id} value={o.name}>
              {o.name}
            </option>
          ))}
          <option value="__new__">+ Add new…</option>
        </select>
      )}
      {fieldError(formError, key) && (
        <p className="text-xs text-rose-500">{fieldError(formError, key)}</p>
      )}
    </div>
  );

  const submit = async (e) => {
    e.preventDefault();
    setFormError(null);
    if (!(Number(form.activity_amount) > 0)) {
      setFormError({
        data: { activity_amount: "Enter what the incident cost." },
      });
      return;
    }
    if (!(Number(form.amount) > 0)) {
      setFormError({ data: { amount: "Enter the amount to deduct." } });
      return;
    }
    setSubmitting(true);
    try {
      const entry = await api(
        `/payroll/employees/${employee.id}/deductions/`,
        { method: "POST", body: form }
      );
      toast.success(
        `${entry.kind || "Deduction"} logged — tick it and Apply to deduct it on the next payroll run.`
      );
      onSaved?.(entry);
    } catch (err) {
      setFormError(err);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ModalShell
      icon={PiggyBank}
      iconCls="bg-gradient-to-br from-rose-500 to-pink-600 shadow-rose-600/25"
      title="Log deduction"
      sub={`${employee.full_name} — deducted once applied, on the next payroll run`}
      onClose={onClose}
    >
      <form onSubmit={submit} className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          {optionField("category", "Category", options.categories)}
          {optionField("kind", "Type of deduction", options.kinds)}
        </div>

        <Input
          label="Date of activity"
          name="incident_on"
          type="date"
          value={form.incident_on}
          onChange={set("incident_on")}
          error={fieldError(formError, "incident_on")}
          required
        />

        <div className="grid grid-cols-2 gap-3">
          <Input
            label="Activity amount"
            name="activity_amount"
            type="number"
            min="0.01"
            step="0.01"
            inputMode="decimal"
            value={form.activity_amount}
            onChange={set("activity_amount")}
            hint="What the incident cost"
            error={fieldError(formError, "activity_amount")}
            required
          />
          <Input
            label="Amount to deduct"
            name="ded-amount"
            type="number"
            min="0.01"
            step="0.01"
            inputMode="decimal"
            value={form.amount}
            onChange={set("amount")}
            hint="Recovered from pay"
            error={fieldError(formError, "amount")}
            required
          />
        </div>

        <Input
          label="Detail"
          name="description"
          value={form.description}
          onChange={set("description")}
          placeholder="e.g. 3 glasses broken at the counter"
          error={fieldError(formError, "description")}
        />

        <FormError error={formError} fields={DEDUCTION_FIELDS} />
        <Button type="submit" loading={submitting} className="w-full">
          <PiggyBank className="h-4 w-4" />
          Log deduction
        </Button>
      </form>
    </ModalShell>
  );
}

function KV({ label, value }) {
  return (
    <div className="rounded-xl border border-slate-100 bg-slate-50/80 px-3.5 py-2.5 dark:border-white/5 dark:bg-white/[0.04]">
      <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
        {label}
      </p>
      <p className="mt-0.5 truncate text-sm font-medium">
        {value || "—"}
      </p>
    </div>
  );
}

function ModalSection({ label, children }) {
  return (
    <div>
      <p className="mb-2 text-[10px] font-bold uppercase tracking-widest text-indigo-500/80 dark:text-indigo-400/80">
        {label}
      </p>
      <div className="grid gap-3 sm:grid-cols-3">{children}</div>
    </div>
  );
}

const fmtDT = (v) =>
  v
    ? new Date(v).toLocaleString("en-GB", {
        day: "numeric",
        month: "short",
        year: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "—";

function DocDivider() {
  return <div className="my-4 border-t-2 border-dashed border-slate-200" />;
}

function DocRow({ label, value, mono = false, strong = false, warn = false }) {
  return (
    <div className="flex items-baseline text-[13px]">
      <span className="shrink-0 text-[10px] font-bold uppercase tracking-[0.18em] text-slate-400">
        {label}
      </span>
      <span className="mx-2 flex-1 -translate-y-0.5 border-b-2 border-dotted border-slate-300" />
      <span
        className={`tabular-nums ${mono ? "font-mono text-[12px]" : ""} ${
          warn
            ? "font-bold text-rose-500"
            : strong
              ? "font-bold text-slate-900"
              : "font-medium text-slate-700"
        }`}
      >
        {value ?? "—"}
      </span>
    </div>
  );
}

function DocLabel({ children }) {
  return (
    <p className="mb-2 text-[9px] font-black uppercase tracking-[0.3em] text-slate-400">
      {children}
    </p>
  );
}

function ReceiptModal({ doc, emp, payslips, onClose }) {
  const toast = useToast();
  const [busy, setBusy] = useState(null);
  if (!doc) return null;

  const isPay = doc.kind === "payment";
  const o = doc.obj;
  const slip = isPay
    ? (payslips ?? []).find((s) => s.id === o.payslip)
    : null;
  const balance = slip ? Number(slip.balance ?? slip.net) : null;
  const slipAdv = slip ? Number(slip.advance_recovery || 0) : 0;
  const slipOtherDed = slip
    ? Math.max(0, Number(slip.total_deductions || 0) - slipAdv)
    : 0;
  const recoveredTotal =
    Number(o.advance_recovery?.amount || 0) +
    Number(o.deduction_recovery?.amount || 0);

  const tile = isPay
    ? "bg-gradient-to-br from-violet-500 to-indigo-600"
    : "bg-gradient-to-br from-amber-500 to-orange-600";
  const stamp = isPay ? "PAID" : o.status;
  const stampCls =
    stamp === "RECOVERED" || isPay
      ? "border-emerald-500/70 text-emerald-600"
      : stamp === "RECOVERING"
        ? "border-indigo-500/70 text-indigo-600"
        : "border-amber-500/70 text-amber-600";
  const docNo = isPay ? o.receipt_number : o.advance_number;

  const run = (key, fn) => async () => {
    setBusy(key);
    try {
      await fn();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <ModalShell
      icon={ReceiptText}
      iconCls={tile}
      title={doc.title}
      sub={doc.filename}
      onClose={onClose}
      wide
      flush
    >
      <div className="bg-slate-100 px-4 py-6 sm:px-8 dark:bg-slate-950/60">
        {/* Paper */}
        <div className="relative mx-auto w-full max-w-md rounded-md bg-white px-7 py-7 text-slate-800 shadow-[0_24px_60px_-12px_rgba(15,23,42,.4)] ring-1 ring-slate-900/10">
          {/* Stamp */}
          <div
            className={`pointer-events-none absolute right-6 top-6 -rotate-12 rounded-md border-[3px] px-3 py-0.5 text-sm font-black uppercase tracking-[0.3em] ${stampCls}`}
          >
            {stamp}
          </div>

          {/* Letterhead */}
          <div className="flex items-center gap-3 pr-20">
            <span
              className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-[10px] font-black tracking-wider text-white shadow-md ${tile}`}
            >
              {isPay ? "PAY" : "ADV"}
            </span>
            <div className="min-w-0">
              <p className="font-display text-base font-black tracking-wide">
                MY-ACCOUNTANT
              </p>
              <p className="text-[10px] uppercase tracking-[0.25em] text-slate-400">
                Payroll · {isPay ? "Payments" : "Advances"}
              </p>
            </div>
          </div>

          <DocDivider />

          <div className="text-center">
            <p className="font-display text-xl font-black tracking-[0.06em]">
              {isPay ? "PAYMENT RECEIPT" : "SALARY ADVANCE"}
            </p>
            <p className="mt-1 font-mono text-xs font-bold tracking-[0.25em] text-slate-500">
              {docNo}
            </p>
          </div>

          <DocDivider />

          <div className="space-y-2">
            {isPay ? (
              <>
                <DocRow label="Paid on" value={fmtDT(o.paid_on)} />
                <DocRow
                  label="Method"
                  value={METHOD_LABELS[o.method] ?? o.method}
                />
                <DocRow label="Generated" value={fmtDT(o.created_at)} />
              </>
            ) : (
              <>
                <DocRow label="Issued on" value={fmtD(o.issued_on)} />
                <DocRow
                  label="Method"
                  value={METHOD_LABELS[o.method] ?? o.method}
                />
                <DocRow
                  label="Monthly recovery"
                  value={
                    Number(o.monthly_recovery) > 0
                      ? fmt(o.monthly_recovery)
                      : "Full balance"
                  }
                />
              </>
            )}
          </div>

          <DocDivider />

          <DocLabel>{isPay ? "Paid to" : "Advanced to"}</DocLabel>
          <p className="font-display text-lg font-bold leading-tight">
            {emp?.full_name}
          </p>
          <p className="mt-0.5 text-xs text-slate-500">
            Staff {emp?.login_code} · {ROLE_LABELS[emp?.role] ?? emp?.role}
          </p>
          <div className="mt-3 space-y-2">
            {isPay ? (
              <>
                <DocRow label="Received by" value={o.paid_by_name} />
                <DocRow
                  label="Payslip"
                  value={o.payslip_number || "Ad-hoc"}
                  mono
                />
                <DocRow
                  label="Period"
                  value={o.period ? periodName(o.period) : null}
                />
              </>
            ) : (
              <>
                <DocRow label="Issued by" value={o.issued_by_name} />
                <DocRow label="Reference" value={o.reference} mono />
              </>
            )}
          </div>

          <DocDivider />

          <DocLabel>{isPay ? "Payment" : "Advance"}</DocLabel>
          <table className="w-full text-[13px]">
            <thead>
              <tr className="border-y-2 border-slate-800 text-left text-[9px] font-black uppercase tracking-[0.2em] text-slate-500">
                <th className="py-2 pr-2">Detail</th>
                <th className="py-2 pr-2">Ref</th>
                <th className="py-2 text-right">Amount</th>
              </tr>
            </thead>
            <tbody>
              <tr className="border-b border-dashed border-slate-200">
                <td className="py-2.5 pr-2 font-medium">
                  {isPay
                    ? o.payslip
                      ? `Salary payment — ${periodName(o.period, true)}`
                      : o.notes || "Ad-hoc payment"
                    : o.reason || "Salary advance"}
                </td>
                <td className="py-2.5 pr-2 text-slate-500">
                  {o.reference || "—"}
                </td>
                <td className="py-2.5 text-right font-bold tabular-nums">
                  {fmt(o.amount)}
                </td>
              </tr>
            </tbody>
          </table>

          <div className="mt-2 space-y-1.5 border-t-4 border-double border-slate-800 pt-3">
            {isPay ? (
              <>
                {slip && (
                  <>
                    <DocRow label="Gross pay" value={fmt(slip.gross)} />
                    {slipOtherDed > 0.004 && (
                      <DocRow
                        label="Deductions"
                        value={`−${fmt(slipOtherDed)}`}
                        warn
                      />
                    )}
                    {slipAdv > 0.004 && (
                      <DocRow
                        label="Advance recovery"
                        value={`−${fmt(slipAdv)}`}
                        warn
                      />
                    )}
                    <DocRow label="Net pay" value={fmt(slip.net)} strong />
                    <DocRow
                      label="Paid to date"
                      value={`−${fmt(slip.paid)}`}
                    />
                  </>
                )}
                <DocRow
                  label="This payment"
                  value={`KES ${fmt(o.amount)}`}
                  strong
                />
                {o.advance_recovery && (
                  <DocRow
                    label={`Advance · ${o.advance_recovery.advance_number}`}
                    value={`−${fmt(o.advance_recovery.amount)}`}
                    warn
                  />
                )}
                {(o.deduction_recovery?.entries ?? []).map((e, i) => (
                  <DocRow
                    key={i}
                    label={`${e.kind}${
                      e.description ? ` · ${e.description}` : ""
                    }`}
                    value={`−${fmt(e.amount)}`}
                    warn
                  />
                ))}
                {recoveredTotal > 0.004 && (
                  <DocRow
                    label="Total settled"
                    value={`KES ${fmt(Number(o.amount) + recoveredTotal)}`}
                    strong
                  />
                )}
                {slip && (
                  <DocRow
                    label="Balance"
                    value={fmt(Math.max(0, balance))}
                    warn={balance != null && balance > 0.004}
                  />
                )}
              </>
            ) : (
              <>
                <DocRow label="Advance" value={fmt(o.amount)} />
                <DocRow label="Recovered" value={fmt(o.recovered)} />
                <DocRow
                  label="Outstanding"
                  value={fmt(o.outstanding)}
                  warn={Number(o.outstanding) > 0.004}
                  strong
                />
              </>
            )}
          </div>

          {isPay && o.notes && (
            <p className="mt-3 text-xs italic text-slate-400">{o.notes}</p>
          )}

          {/* Barcode + footer */}
          <div className="mt-6">
            <div
              className="h-9 w-full"
              style={{
                backgroundImage:
                  "repeating-linear-gradient(90deg,#1e293b 0 1px,transparent 1px 3px,#1e293b 3px 6px,transparent 6px 7px,#1e293b 7px 8px,transparent 8px 11px,#1e293b 11px 12px,transparent 12px 14px)",
              }}
            />
            <p className="mt-1.5 text-center font-mono text-[10px] tracking-[0.35em] text-slate-400">
              {docNo}
            </p>
            <p className="mt-3 text-center text-[9px] uppercase tracking-[0.25em] text-slate-400">
              Generated by My-Accountant · {fmtDT(o.created_at)}
            </p>
          </div>
        </div>

        {/* Actions */}
        <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            loading={busy === "print"}
            onClick={run("print", () => printPdf(doc.path, doc.filename))}
          >
            <Printer className="h-4 w-4" />
            Print
          </Button>
          <Button
            size="sm"
            loading={busy === "download"}
            onClick={run("download", () =>
              downloadPdf(doc.path, doc.filename)
            )}
          >
            <FileDown className="h-4 w-4" />
            Download
          </Button>
        </div>
      </div>
    </ModalShell>
  );
}

export default function EmployeePayroll() {
  const { user: me } = useAuth();
  const toast = useToast();
  const { userId } = useParams();
  const base = roleBase(me);
  const canManage =
    me?.is_staff ||
    ["ADMIN", "IT_SUPPORT", "COMPANY_MANAGER", "COMPANY_ACCOUNTANT"].includes(
      me?.role
    );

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
            icon: ReceiptText,
            label: "Pay slip",
            onClick: () => setPayOpen(true),
          },
          {
            icon: HandCoins,
            label: "Issue advance",
            onClick: () => setAdvanceOpen(true),
          },
          {
            icon: PiggyBank,
            label: "Log deduction",
            onClick: () => setDeductionOpen(true),
          },
        ]
      : []),
  ];

  const [data, setData] = useState(null); // {employee, profile, items, payslips, payments, advances, deductions}
  const [loadError, setLoadError] = useState(null);
  const [payOpen, setPayOpen] = useState(false);
  const [paySlipId, setPaySlipId] = useState(null);
  const [pdfDoc, setPdfDoc] = useState(null);
  const [slipOpen, setSlipOpen] = useState(() => new Set());
  const [advanceOpen, setAdvanceOpen] = useState(false);
  const [deductionOpen, setDeductionOpen] = useState(false);
  const [selected, setSelected] = useState(() => new Set());
  const [applyBusy, setApplyBusy] = useState(false);
  const [entryBusy, setEntryBusy] = useState(null);
  const [panel, setPanel] = useState(null); // "profile" | "items" | null
  const [receipt, setReceipt] = useState(null); // {kind, obj, path, filename, title}

  const load = useCallback(async () => {
    try {
      setData(await api(`/payroll/employees/${userId}/`));
      setLoadError(null);
    } catch (err) {
      setLoadError(err.message);
      toast.error(err.message);
    }
  }, [userId, toast]);

  useEffect(() => {
    if (unlocked) load();
  }, [load, unlocked]);

  const openReceipt = (payment) =>
    setReceipt({
      kind: "payment",
      obj: payment,
      path: `/payroll/payments/${payment.id}/pdf/`,
      filename: `${payment.receipt_number}.pdf`,
      title: `Payment receipt ${payment.receipt_number}`,
    });

  const openVoucher = (adv) =>
    setReceipt({
      kind: "advance",
      obj: adv,
      path: `/payroll/advances/${adv.id}/pdf/`,
      filename: `${adv.advance_number}.pdf`,
      title: `Advance voucher ${adv.advance_number}`,
    });

  const toggleDeduction = (id) =>
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const applySelected = async () => {
    if (selected.size === 0) return;
    setApplyBusy(true);
    try {
      await api(`/payroll/employees/${userId}/deductions/apply/`, {
        method: "POST",
        body: { ids: [...selected] },
      });
      toast.success(
        `${selected.size} deduction${selected.size === 1 ? "" : "s"} applied — deducted on the next payroll run.`
      );
      setSelected(new Set());
      load();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setApplyBusy(false);
    }
  };

  const removeDeduction = async (d) => {
    setEntryBusy(d.id);
    try {
      await api(`/payroll/deductions/${d.id}/`, { method: "DELETE" });
      toast.success("Deduction removed.");
      setSelected((s) => {
        const next = new Set(s);
        next.delete(d.id);
        return next;
      });
      load();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setEntryBusy(null);
    }
  };

  const unapplyDeduction = async (d) => {
    setEntryBusy(d.id);
    try {
      await api(`/payroll/deductions/${d.id}/`, {
        method: "PATCH",
        body: { applied: false },
      });
      toast.success("Deduction moved back to pending.");
      load();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setEntryBusy(null);
    }
  };

  const emp = data?.employee;
  const profile = data?.profile;
  const items = data?.items ?? [];
  const payslips = data?.payslips ?? [];
  const payments = data?.payments ?? [];
  const advances = data?.advances ?? [];
  const deductions = data?.deductions ?? [];

  const pendingDeductions = deductions.filter((d) => !d.applied);
  const pendingTotal = pendingDeductions.reduce(
    (s, d) => s + Number(d.amount || 0),
    0
  );
  const selectedTotal = pendingDeductions
    .filter((d) => selected.has(d.id))
    .reduce((s, d) => s + Number(d.amount || 0), 0);

  const adhocPayments = payments.filter((p) => !p.payslip);
  const advancesOpen = advances.filter((a) => Number(a.outstanding) > 0.004);
  const advanceOutstanding = advancesOpen.reduce(
    (s, a) => s + Number(a.outstanding || 0),
    0
  );
  const paidTotal = payments.reduce((s, p) => s + Number(p.amount || 0), 0);
  const grossTotal = payslips.reduce((s, p) => s + Number(p.gross || 0), 0);
  const grossPay = Number(profile?.basic_salary || 0) || grossTotal;
  const toggleSlip = (id) =>
    setSlipOpen((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const payableSlips = payslips.filter(
    (s) => Number(s.balance ?? s.net) > 0.004
  );
  const dueCount = payableSlips.length;
  const dueTotal = payslips.reduce(
    (sum, s) => sum + Math.max(0, Number(s.balance ?? s.net)),
    0
  );
  const itemsTotal = (kind) =>
    items
      .filter((i) => i.pay_item.kind === kind)
      .reduce((s, i) => s + Number(i.amount || 0), 0);

  return (
    <DashboardLayout
      nav={nav}
      title={emp ? `Payroll — ${emp.full_name}` : "Payroll"}
    >
      <div className="mx-auto max-w-5xl space-y-5">
        {!unlocked ? (
          <PayrollCodeGate
            back={`${base}/hr-management/payroll/portal`}
            onUnlock={() => setUnlocked(true)}
          />
        ) : !data ? (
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
          <>
            <PageHero
              icon={Wallet}
              title={emp.full_name}
              sub={`${ROLE_LABELS[emp.role] ?? emp.role} · Staff code ${emp.login_code}`}
            >
              <Link to={`${base}/hr-management/payroll/portal`}>
                <Button variant="secondary" size="sm">
                  <ArrowLeft className="h-4 w-4" />
                  All employees
                </Button>
              </Link>
              {canManage && (
                <Link to={`${base}/hr-management/payroll/employees`}>
                  <Button variant="secondary" size="sm">
                    <Pencil className="h-4 w-4" />
                    Edit setup
                  </Button>
                </Link>
              )}
            </PageHero>

            {/* Money position at a glance */}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
              <StatCard
                icon={ReceiptText}
                tone="violet"
                label="Gross pay"
                value={fmtStat(grossPay)}
                sub={
                  Number(profile?.basic_salary || 0) > 0
                    ? "monthly · before deductions"
                    : `before deductions · ${payslips.length} slip${payslips.length === 1 ? "" : "s"}`
                }
              />
              <StatCard
                icon={Wallet}
                tone="amber"
                label={dueCount > 0 ? "Net pay due" : "Next pay"}
                value={fmtStat(
                  dueCount > 0
                    ? dueTotal
                    : Number(profile?.basic_salary || 0)
                )}
                sub={
                  dueCount > 0
                    ? `${dueCount} slip${dueCount === 1 ? "" : "s"} unpaid`
                    : Number(profile?.basic_salary || 0) > 0
                      ? profile?.pay_date
                        ? `expected ${fmtD(profile.pay_date)}`
                        : "next payslip"
                      : "Nothing owing"
                }
              />
              <StatCard
                icon={HandCoins}
                tone="indigo"
                label="Advances out"
                value={fmtStat(advanceOutstanding)}
                sub={
                  advancesOpen.length > 0
                    ? `${advancesOpen.length} advance${advancesOpen.length === 1 ? "" : "s"} recovering`
                    : "None outstanding"
                }
              />
              <StatCard
                icon={PiggyBank}
                tone="rose"
                label="Deductions pending"
                value={fmtStat(pendingTotal)}
                sub={
                  pendingDeductions.length > 0
                    ? `${pendingDeductions.length} entr${pendingDeductions.length === 1 ? "y" : "ies"} to apply`
                    : "Nothing pending"
                }
              />
              <StatCard
                icon={Banknote}
                tone="emerald"
                label="Paid to date"
                value={fmtStat(paidTotal)}
                sub={`${payments.length} receipt${payments.length === 1 ? "" : "s"}`}
              />
            </div>

            {/* Profile + pay items — two halves, each opens its own popup */}
            <Card className="overflow-hidden p-0">
              <div className="grid sm:grid-cols-2 sm:divide-x divide-y divide-slate-100 sm:divide-y-0 dark:divide-white/5">
                <button
                  type="button"
                  onClick={() => setPanel("profile")}
                  className="group flex w-full items-center gap-4 px-5 py-4 text-left transition-colors hover:bg-indigo-50/60 dark:hover:bg-indigo-500/5"
                >
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 dark:bg-indigo-500/10 dark:text-indigo-400">
                    <IdCard className="h-5 w-5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold">Payroll profile</p>
                    <p className="truncate text-xs text-slate-400">
                      {profile
                        ? `${profile.kra_pin || "No KRA PIN"} · ${CONTRACT_LABELS[profile.contract_status] ?? profile.contract_status}`
                        : "Not set up yet"}
                    </p>
                  </div>
                  <ChevronRight className="h-4.5 w-4.5 shrink-0 text-slate-300 transition-transform group-hover:translate-x-0.5 group-hover:text-indigo-500 dark:text-slate-600" />
                </button>
                <button
                  type="button"
                  onClick={() => setPanel("items")}
                  className="group flex w-full items-center gap-4 px-5 py-4 text-left transition-colors hover:bg-indigo-50/60 dark:hover:bg-indigo-500/5"
                >
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10 dark:text-emerald-400">
                    <Banknote className="h-5 w-5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold">
                      Earnings &amp; deductions
                    </p>
                    <p className="truncate text-xs text-slate-400">
                      {items.length === 0
                        ? "No pay items assigned"
                        : `${items.length} pay item${items.length === 1 ? "" : "s"} assigned`}
                    </p>
                  </div>
                  <Badge tone="indigo">{items.length}</Badge>
                  <ChevronRight className="h-4.5 w-4.5 shrink-0 text-slate-300 transition-transform group-hover:translate-x-0.5 group-hover:text-indigo-500 dark:text-slate-600" />
                </button>
              </div>
            </Card>

            {/* Deduction log — breakages, losses, deficits */}
            <Card className="overflow-hidden p-0">
              <div className="flex items-center justify-between gap-3 border-b border-slate-200/80 px-5 py-4 dark:border-white/5">
                <div>
                  <h3 className="font-display font-semibold">Deductions</h3>
                  <p className="mt-0.5 text-xs text-slate-400">
                    Tick pending entries, then Apply — they land on the
                    next payroll run.
                  </p>
                </div>
                <Badge tone="rose">{deductions.length}</Badge>
              </div>
              <div className="overflow-x-auto scroll-slim">
                <table className="w-full min-w-[44rem] text-sm">
                  <thead>
                    <tr className="border-b border-slate-200/80 bg-slate-50/60 text-left text-[10px] font-bold uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                      {canManage && <th className="w-10 px-4 py-3" />}
                      <th className="px-4 py-3">Date</th>
                      <th className="px-4 py-3">Deduction</th>
                      <th className="px-4 py-3 text-right">Incident</th>
                      <th className="px-4 py-3 text-right">To deduct</th>
                      <th className="px-4 py-3">Status</th>
                      {canManage && (
                        <th className="w-14 px-4 py-3 text-right" />
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                    {deductions.map((d) => (
                      <tr
                        key={d.id}
                        className="transition-colors hover:bg-indigo-50/60 dark:hover:bg-indigo-500/5"
                      >
                        {canManage && (
                          <td className="px-4 py-3">
                            {!d.applied && (
                              <input
                                type="checkbox"
                                checked={selected.has(d.id)}
                                onChange={() => toggleDeduction(d.id)}
                                className="h-4 w-4 rounded border-slate-300 text-rose-500 focus:ring-rose-500/30 dark:border-white/20 dark:bg-white/10"
                                aria-label={`Select ${d.kind || "deduction"} of ${fmt(d.amount)}`}
                              />
                            )}
                          </td>
                        )}
                        <td className="px-4 py-3">{fmtD(d.incident_on)}</td>
                        <td className="px-4 py-3">
                          <span className="font-medium">{d.kind}</span>
                          <span className="block max-w-52 truncate text-xs text-slate-400">
                            {d.category}
                            {d.description ? ` · ${d.description}` : ""}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums text-slate-500 dark:text-slate-400">
                          {fmt(d.activity_amount)}
                        </td>
                        <td className="px-4 py-3 text-right font-semibold tabular-nums text-rose-500 dark:text-rose-400">
                          −{fmt(d.amount)}
                        </td>
                        <td className="px-4 py-3">
                          {d.payslip_number ? (
                            <Badge tone="emerald">
                              Applied · {d.period ?? d.payslip_number}
                            </Badge>
                          ) : d.receipt_number ? (
                            <Badge tone="emerald">
                              Recovered · {d.receipt_number}
                            </Badge>
                          ) : !d.applied ? (
                            <Badge tone="amber">Pending</Badge>
                          ) : (
                            <Badge tone="indigo">Queued</Badge>
                          )}
                        </td>
                        {canManage && (
                          <td className="px-4 py-3 text-right">
                            {!d.applied ? (
                              <button
                                onClick={() => removeDeduction(d)}
                                disabled={entryBusy === d.id}
                                className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-500 dark:hover:bg-rose-500/10"
                                aria-label="Delete deduction"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            ) : (
                              !d.payslip_number &&
                              !d.receipt_number && (
                                <button
                                  onClick={() => unapplyDeduction(d)}
                                  disabled={entryBusy === d.id}
                                  className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-indigo-50 hover:text-indigo-600 dark:hover:bg-indigo-500/10"
                                  aria-label="Unapply deduction"
                                  title="Move back to pending"
                                >
                                  <Undo2 className="h-4 w-4" />
                                </button>
                              )
                            )}
                          </td>
                        )}
                      </tr>
                    ))}
                    {deductions.length === 0 && (
                      <tr>
                        <td
                          colSpan={canManage ? 7 : 5}
                          className="px-5 py-12 text-center text-sm text-slate-400"
                        >
                          <PiggyBank className="mx-auto mb-2 h-8 w-8 text-slate-300 dark:text-slate-600" />
                          No deductions logged — record a breakage, loss or
                          deficit above.
                        </td>
                      </tr>
                    )}
                  </tbody>
                  {pendingDeductions.length > 0 && (
                    <tfoot>
                      <tr className="border-t border-slate-200/80 bg-slate-50/60 text-sm dark:border-white/5 dark:bg-white/[0.02]">
                        {canManage && <td className="px-4 py-3" />}
                        <td
                          colSpan={3}
                          className="px-4 py-3 text-xs font-semibold text-slate-500 dark:text-slate-400"
                        >
                          {pendingDeductions.length} pending ·{" "}
                          {selected.size > 0
                            ? `${selected.size} selected — KES ${fmt(selectedTotal)}`
                            : "none selected"}
                        </td>
                        <td className="px-4 py-3 text-right font-bold tabular-nums text-rose-500 dark:text-rose-400">
                          −{fmt(pendingTotal)}
                        </td>
                        <td colSpan={canManage ? 2 : 1} />
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
              {canManage && pendingDeductions.length > 0 && (
                <div className="flex items-center justify-between gap-3 border-t border-slate-200/80 bg-rose-50/50 px-5 py-3 dark:border-white/5 dark:bg-rose-500/[0.05]">
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Applied deductions land on the next payroll run — until
                    then they can only be unapplied.
                  </p>
                  <Button
                    size="sm"
                    loading={applyBusy}
                    disabled={selected.size === 0}
                    onClick={applySelected}
                  >
                    <PiggyBank className="h-4 w-4" />
                    Apply selected
                    {selected.size > 0 && ` (${selected.size})`}
                  </Button>
                </div>
              )}
            </Card>

            {/* Salary advances */}
            <Card className="overflow-hidden p-0">
              <div className="flex items-center justify-between gap-3 border-b border-slate-200/80 px-5 py-4 dark:border-white/5">
                <h3 className="font-display font-semibold">
                  Salary advances
                </h3>
                <Badge tone="amber">{advances.length}</Badge>
              </div>
              <div className="overflow-x-auto scroll-slim">
                <table className="w-full min-w-[48rem] text-sm">
                  <thead>
                    <tr className="border-b border-slate-200/80 bg-slate-50/60 text-left text-[10px] font-bold uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                      <th className="px-5 py-3">Advance</th>
                      <th className="px-4 py-3">Issued</th>
                      <th className="px-4 py-3 text-right">Amount</th>
                      <th className="px-4 py-3 text-right">Recovered</th>
                      <th className="px-4 py-3 text-right">Outstanding</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="w-14 px-4 py-3 text-right">PDF</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                    {advances.map((adv) => (
                      <tr
                        key={adv.id}
                        className="transition-colors hover:bg-indigo-50/60 dark:hover:bg-indigo-500/5"
                      >
                        <td className="px-5 py-3 font-mono text-xs font-semibold">
                          {adv.advance_number}
                          {adv.reason && (
                            <span className="block max-w-44 truncate font-sans text-[11px] font-normal text-slate-400">
                              {adv.reason}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          {fmtD(adv.issued_on)}
                          <span className="block text-xs text-slate-400">
                            {METHOD_LABELS[adv.method] ?? adv.method}
                            {Number(adv.monthly_recovery) > 0 &&
                              ` · ${fmt(adv.monthly_recovery)}/mo`}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums">
                          {fmt(adv.amount)}
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums">
                          {fmt(adv.recovered)}
                        </td>
                        <td className="px-4 py-3 text-right font-semibold tabular-nums">
                          {fmt(adv.outstanding)}
                        </td>
                        <td className="px-4 py-3">
                          <Badge tone={ADV_TONES[adv.status] ?? "slate"}>
                            {adv.status}
                          </Badge>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <button
                            onClick={() => openVoucher(adv)}
                            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-indigo-50 hover:text-indigo-600 dark:hover:bg-indigo-500/10"
                            aria-label={`View voucher ${adv.advance_number}`}
                          >
                            <FileText className="h-4 w-4" />
                          </button>
                        </td>
                      </tr>
                    ))}
                    {advances.length === 0 && (
                      <tr>
                        <td
                          colSpan={7}
                          className="px-5 py-12 text-center text-sm text-slate-400"
                        >
                          <HandCoins className="mx-auto mb-2 h-8 w-8 text-slate-300 dark:text-slate-600" />
                          No advances — issue one and it's recovered
                          automatically on the next payroll run.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </Card>

            {/* Payslips & payments — expand a slip for its receipts */}
            <Card className="overflow-hidden p-0">
              <div className="flex items-center justify-between gap-3 border-b border-slate-200/80 px-5 py-4 dark:border-white/5">
                <div>
                  <h3 className="font-display font-semibold">
                    Payslips &amp; payments
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-400">
                    Expand a slip for its payment receipts — pay an
                    outstanding balance or open the PDF.
                  </p>
                </div>
                <Badge tone="indigo">{payslips.length}</Badge>
              </div>
              {canManage && dueCount > 0 && (
                <div className="flex w-full items-center gap-3 border-b border-amber-200/60 bg-amber-50/70 px-5 py-2.5 dark:border-amber-500/10 dark:bg-amber-500/[0.06]">
                  <span className="relative flex h-2.5 w-2.5 shrink-0">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber-400 opacity-75" />
                    <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-amber-500" />
                  </span>
                  <p className="flex-1 text-xs font-semibold text-amber-800 dark:text-amber-300">
                    {dueCount} payslip{dueCount === 1 ? "" : "s"} awaiting
                    payment · KES {fmt(dueTotal)} due
                  </p>
                </div>
              )}
              <div className="overflow-x-auto scroll-slim">
                <table className="w-full min-w-[56rem] text-sm">
                  <thead>
                    <tr className="border-b border-slate-200/80 bg-slate-50/60 text-left text-[10px] font-bold uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                      <th className="px-5 py-3">Payslip</th>
                      <th className="px-4 py-3">Period</th>
                      <th className="px-4 py-3 text-right">Gross</th>
                      <th className="px-4 py-3 text-right">Deductions</th>
                      <th className="px-4 py-3 text-right">Net</th>
                      <th className="px-4 py-3 text-right">Paid</th>
                      <th className="px-4 py-3 text-right">Balance</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="w-14 px-4 py-3 text-right">PDF</th>
                      {canManage && <th className="w-16 px-4 py-3" />}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                    {payslips.map((s) => {
                      const bal = Math.max(0, Number(s.balance ?? s.net));
                      const open = slipOpen.has(s.id);
                      const slipPayments = payments.filter(
                        (p) => p.payslip === s.id
                      );
                      const [statusLabel, statusTone] =
                        bal <= 0.004
                          ? ["PAID", "emerald"]
                          : Number(s.paid) > 0.004
                            ? ["PART PAID", "amber"]
                            : s.run_status === "DRAFT"
                              ? ["DRAFT", "slate"]
                              : ["DUE", "amber"];
                      return (
                        <Fragment key={s.id}>
                          <tr
                            onClick={() => toggleSlip(s.id)}
                            className="cursor-pointer transition-colors hover:bg-indigo-50/60 dark:hover:bg-indigo-500/5"
                          >
                            <td className="px-5 py-3 font-mono text-xs font-semibold">
                              <span className="inline-flex items-center gap-1.5">
                                <ChevronRight
                                  className={`h-3.5 w-3.5 text-slate-400 transition-transform ${
                                    open ? "rotate-90" : ""
                                  }`}
                                />
                                {s.payslip_number}
                              </span>
                            </td>
                            <td className="px-4 py-3">
                              {periodName(s.period)}
                            </td>
                            <td className="px-4 py-3 text-right tabular-nums">
                              {fmt(s.gross)}
                            </td>
                            <td className="px-4 py-3 text-right tabular-nums text-rose-500 dark:text-rose-400">
                              −{fmt(s.total_deductions)}
                            </td>
                            <td className="px-4 py-3 text-right font-semibold tabular-nums">
                              {fmt(s.net)}
                            </td>
                            <td className="px-4 py-3 text-right tabular-nums">
                              {fmt(s.paid)}
                            </td>
                            <td
                              className={`px-4 py-3 text-right font-semibold tabular-nums ${
                                bal > 0.004
                                  ? "text-amber-600 dark:text-amber-400"
                                  : "text-slate-400"
                              }`}
                            >
                              {fmt(bal)}
                            </td>
                            <td className="px-4 py-3">
                              <Badge tone={statusTone}>{statusLabel}</Badge>
                            </td>
                            <td className="px-4 py-3 text-right">
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setPdfDoc({
                                    path: `/payroll/payslips/${s.id}/pdf/`,
                                    filename: `${s.payslip_number}.pdf`,
                                    title: `Payslip ${s.payslip_number}`,
                                  });
                                }}
                                className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-indigo-50 hover:text-indigo-600 dark:hover:bg-indigo-500/10"
                                aria-label={`View payslip ${s.payslip_number}`}
                              >
                                <FileText className="h-4 w-4" />
                              </button>
                            </td>
                            {canManage && (
                              <td className="px-4 py-3 text-right">
                                {bal > 0.004 && (
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setPaySlipId(s.id);
                                      setPayOpen(true);
                                    }}
                                    className="rounded-lg px-2.5 py-1 text-xs font-bold text-emerald-600 transition-colors hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-500/10"
                                  >
                                    Pay
                                  </button>
                                )}
                              </td>
                            )}
                          </tr>
                          {open && (
                            <tr className="bg-slate-50/50 dark:bg-white/[0.02]">
                              <td
                                colSpan={canManage ? 10 : 9}
                                className="px-5 py-3"
                              >
                                {slipPayments.length === 0 ? (
                                  <p className="py-1 text-xs text-slate-400">
                                    No payments recorded on this slip
                                    yet.
                                  </p>
                                ) : (
                                  <table className="w-full text-xs">
                                    <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                                      {slipPayments.map((p) => (
                                        <tr key={p.id}>
                                          <td className="py-2 pr-3 font-mono font-semibold">
                                            {p.receipt_number}
                                          </td>
                                          <td className="px-3 py-2">
                                            {fmtD(p.paid_on)}
                                          </td>
                                          <td className="px-3 py-2 text-slate-500 dark:text-slate-400">
                                            {METHOD_LABELS[p.method] ??
                                              p.method}
                                            {p.reference &&
                                              ` · ${p.reference}`}
                                          </td>
                                          <td className="px-3 py-2 text-slate-500 dark:text-slate-400">
                                            {p.paid_by_name || "—"}
                                          </td>
                                          <td className="px-3 py-2 text-right font-semibold tabular-nums">
                                            {fmt(p.amount)}
                                          </td>
                                          <td className="w-10 py-2 text-right">
                                            <button
                                              onClick={(e) => {
                                                e.stopPropagation();
                                                openReceipt(p);
                                              }}
                                              className="rounded-lg p-1 text-slate-400 transition-colors hover:bg-indigo-50 hover:text-indigo-600 dark:hover:bg-indigo-500/10"
                                              aria-label={`View receipt ${p.receipt_number}`}
                                            >
                                              <FileText className="h-3.5 w-3.5" />
                                            </button>
                                          </td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                )}
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                    {adhocPayments.map((p) => (
                      <tr
                        key={`pay-${p.id}`}
                        className="transition-colors hover:bg-indigo-50/60 dark:hover:bg-indigo-500/5"
                      >
                        <td className="px-5 py-3 font-mono text-xs font-semibold">
                          {p.receipt_number}
                          <span className="block font-sans text-[11px] font-normal text-slate-400">
                            {METHOD_LABELS[p.method] ?? p.method}
                            {p.reference ? ` · ${p.reference}` : ""} ·{" "}
                            {p.paid_by_name || "—"}
                          </span>
                        </td>
                        <td className="px-4 py-3">{fmtD(p.paid_on)}</td>
                        <td className="px-4 py-3 text-right tabular-nums text-slate-400">
                          —
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums text-slate-400">
                          —
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums text-slate-400">
                          —
                        </td>
                        <td className="px-4 py-3 text-right font-semibold tabular-nums">
                          {fmt(p.amount)}
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums text-slate-400">
                          —
                        </td>
                        <td className="px-4 py-3">
                          <Badge tone="slate">AD-HOC</Badge>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <button
                            onClick={() => openReceipt(p)}
                            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-indigo-50 hover:text-indigo-600 dark:hover:bg-indigo-500/10"
                            aria-label={`View receipt ${p.receipt_number}`}
                          >
                            <FileText className="h-4 w-4" />
                          </button>
                        </td>
                        {canManage && <td className="px-4 py-3" />}
                      </tr>
                    ))}
                    {payslips.length === 0 && adhocPayments.length === 0 && (
                      <tr>
                        <td
                          colSpan={canManage ? 10 : 9}
                          className="px-5 py-12 text-center text-sm text-slate-400"
                        >
                          <ReceiptText className="mx-auto mb-2 h-8 w-8 text-slate-300 dark:text-slate-600" />
                          No payslips or payments yet — payslips appear
                          here after a payroll run.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </Card>
          </>
        )}
      </div>

      {payOpen && emp && (
        <PayModal
          slips={payableSlips}
          advances={advances}
          deductions={deductions}
          basicSalary={Number(profile?.basic_salary || 0)}
          initialId={paySlipId}
          employee={emp}
          onClose={() => {
            setPayOpen(false);
            setPaySlipId(null);
          }}
          onSaved={(payment) => {
            setPayOpen(false);
            setPaySlipId(null);
            load();
            if (payment) openReceipt(payment);
          }}
        />
      )}
      {advanceOpen && emp && (
        <AdvanceModal
          employee={emp}
          onClose={() => setAdvanceOpen(false)}
          onSaved={(advance) => {
            setAdvanceOpen(false);
            load();
            if (advance) openVoucher(advance);
          }}
        />
      )}
      {deductionOpen && emp && (
        <DeductionModal
          employee={emp}
          onClose={() => setDeductionOpen(false)}
          onSaved={() => {
            setDeductionOpen(false);
            load();
          }}
        />
      )}
      {panel === "profile" && emp && (
        <ModalShell
          icon={IdCard}
          iconCls="bg-gradient-to-br from-indigo-600 to-violet-600 shadow-indigo-600/25"
          title="Payroll profile"
          sub={`${emp.full_name} · Staff code ${emp.login_code}`}
          onClose={() => setPanel(null)}
          wide
        >
          {!profile ? (
            <p className="py-8 text-center text-sm text-slate-400">
              No payroll profile yet — set it up under Payroll Settings →
              Employee setup.
            </p>
          ) : (
            <div className="space-y-4">
              <ModalSection label="Statutory numbers">
                <KV label="ID number" value={profile.id_number} />
                <KV label="KRA PIN" value={profile.kra_pin} />
                <KV label="NSSF no" value={profile.nssf_number} />
                <KV label="SHA no" value={profile.sha_number} />
              </ModalSection>
              <ModalSection label="Contract">
                <KV label="Gross pay" value={fmt(profile.basic_salary)} />
                <KV
                  label="Status"
                  value={CONTRACT_LABELS[profile.contract_status]}
                />
                <KV label="Start" value={fmtD(profile.contract_start)} />
                <KV label="End" value={fmtD(profile.contract_end)} />
              </ModalSection>
              <ModalSection label="Payment details">
                <KV
                  label="Method"
                  value={METHOD_LABELS[profile.payment_method]}
                />
                <KV label="Pay date" value={fmtD(profile.pay_date)} />
                <KV
                  label="Bank"
                  value={
                    profile.bank_name
                      ? `${profile.bank_name}${
                          profile.bank_branch
                            ? ` · ${profile.bank_branch}`
                            : ""
                        }`
                      : ""
                  }
                />
                <KV
                  label="Account"
                  value={
                    profile.bank_account
                      ? `${profile.account_name || emp.full_name} · ${profile.bank_account}`
                      : ""
                  }
                />
                <KV label="M-Pesa" value={profile.mpesa_phone} />
              </ModalSection>
            </div>
          )}
        </ModalShell>
      )}

      {panel === "items" && emp && (
        <ModalShell
          icon={Banknote}
          iconCls="bg-gradient-to-br from-emerald-600 to-teal-600 shadow-emerald-600/25"
          title="Earnings & deductions"
          sub={`${emp.full_name} · ${items.length} pay item${items.length === 1 ? "" : "s"}`}
          onClose={() => setPanel(null)}
          wide
        >
          <ul className="divide-y divide-slate-100 dark:divide-white/5">
            {items.length === 0 && (
              <li className="py-8 text-center text-sm text-slate-400">
                No pay items assigned.
              </li>
            )}
            {items.map((item) => (
              <li
                key={item.id}
                className="flex items-center gap-3 py-3 first:pt-0 last:pb-0"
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
                    {item.after_advances &&
                      item.pay_item.kind === "DEDUCTION" &&
                      " · after advances"}
                    {!item.is_active && " · inactive"}
                  </p>
                </div>
                <span
                  className={`text-sm font-semibold tabular-nums ${
                    item.pay_item.kind === "EARNING"
                      ? "text-emerald-600 dark:text-emerald-400"
                      : "text-rose-500 dark:text-rose-400"
                  }`}
                >
                  {item.pay_item.kind === "EARNING" ? "+" : "−"}
                  {fmt(item.amount)}
                </span>
              </li>
            ))}
          </ul>
          {items.length > 0 && (
            <div className="mt-4 grid grid-cols-2 gap-3 border-t border-slate-200/80 pt-4 dark:border-white/5">
              <div className="rounded-xl bg-emerald-50 px-3.5 py-2.5 dark:bg-emerald-500/10">
                <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-600/80 dark:text-emerald-400/80">
                  Total earnings
                </p>
                <p className="font-display text-sm font-bold tabular-nums text-emerald-700 dark:text-emerald-300">
                  {fmt(itemsTotal("EARNING"))}
                </p>
              </div>
              <div className="rounded-xl bg-rose-50 px-3.5 py-2.5 dark:bg-rose-500/10">
                <p className="text-[10px] font-bold uppercase tracking-wider text-rose-500/80 dark:text-rose-400/80">
                  Total deductions
                </p>
                <p className="font-display text-sm font-bold tabular-nums text-rose-600 dark:text-rose-300">
                  {fmt(itemsTotal("DEDUCTION"))}
                </p>
              </div>
            </div>
          )}
        </ModalShell>
      )}

      <ReceiptModal
        doc={receipt}
        emp={emp}
        payslips={payslips}
        onClose={() => setReceipt(null)}
      />
      <PdfPreviewModal doc={pdfDoc} onClose={() => setPdfDoc(null)} />
    </DashboardLayout>
  );
}
