import { PiggyBank, X } from "lucide-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useAuth } from "../context/AuthContext";
import { api, BRANCH_ROLES } from "../lib/api";
import { initialBranchPick, useBranchPick } from "../lib/branchPick";
import { posSettingsOf } from "../lib/posSettings";
import { Button, Card, Input } from "./ui";

const inputCls =
  "w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 shadow-sm transition-all hover:border-slate-300 focus:border-indigo-500 focus:outline-none focus:ring-4 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:hover:border-white/20 dark:focus:border-indigo-400";

const selectCls = inputCls;

const fmtNum = (v) =>
  Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 });

export const PAYMENT_MODES = [
  ["CASH", "Cash"],
  ["MPESA", "M-Pesa"],
  ["MPESA_TILL", "M-Pesa Till"],
  ["MPESA_PAYBILL", "M-Pesa Paybill"],
  ["MPESA_POCHI", "Pochi la Biashara"],
  ["MPESA_PHONE", "Phone Number"],
  ["VISA", "Visa Card"],
];

// Modes that ride on M-Pesa rails — a transaction code is recorded.
export const MOBILE_MODES = new Set([
  "MPESA",
  "MPESA_TILL",
  "MPESA_PAYBILL",
  "MPESA_POCHI",
  "MPESA_PHONE",
]);

export const ALL_MODE_KEYS = PAYMENT_MODES.map(([m]) => m);

// Payment modes enabled for a branch (from its POS settings) — all
// modes when no branch is picked or none are configured.
export function paymentMethodsOf(branch) {
  return branch ? posSettingsOf(branch).payment_methods : ALL_MODE_KEYS;
}

function fieldError(err, field) {
  const v = err?.data?.[field];
  if (!v) return null;
  return Array.isArray(v) ? v[0] : String(v);
}

// Branch currently selected in an entry modal — honours lockedBranch.
export function modalBranch(branches, lockedBranch, branch) {
  return branches.find(
    (b) => String(b.id) === String(lockedBranch ?? branch)
  );
}

export function ModeSelect({
  id,
  value,
  onChange,
  label = "Channel",
  methods,
  allowMultiple = false,
}) {
  const options = methods?.length
    ? PAYMENT_MODES.filter(([m]) => methods.includes(m))
    : PAYMENT_MODES;
  return (
    <div className="space-y-1.5">
      <label
        htmlFor={id}
        className="block text-sm font-semibold text-slate-700 dark:text-slate-300"
      >
        {label}
      </label>
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={selectCls}
      >
        {options.map(([v, label]) => (
          <option key={v} value={v}>
            {label}
          </option>
        ))}
        {allowMultiple && options.length > 1 && (
          <option value="MULTIPLE">Multiple channels</option>
        )}
      </select>
    </div>
  );
}

export default function DrawingModal({
  open,
  onClose,
  onSaved,
  lockedBranch,
}) {
  const { user } = useAuth();
  const [branches, setBranches] = useState([]);
  const [kind, setKind] = useState("BANKING");
  const [mode, setMode] = useState("CASH");
  const [amount, setAmount] = useState("");
  const [splits, setSplits] = useState({});
  const [costMode, setCostMode] = useState("");
  const [txnCost, setTxnCost] = useState("");
  const [note, setNote] = useState("");
  const [branch, setBranch] = useBranchPick(user);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState(null);

  useEffect(() => {
    if (!open) return;
    setKind("BANKING");
    setMode("CASH");
    setAmount("");
    setSplits({});
    setCostMode("");
    setTxnCost("");
    setNote("");
    setBranch(initialBranchPick(user));
    setFormError(null);
    setSubmitting(false);
    api("/branches/")
      .then(setBranches)
      .catch(() => setBranches([]));
  }, [open, setBranch, user]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const methods = paymentMethodsOf(
    modalBranch(branches, lockedBranch, branch)
  );
  const multi = mode === "MULTIPLE" && methods.length > 1;
  const activeMode = multi
    ? "MULTIPLE"
    : methods.includes(mode)
      ? mode
      : methods[0];
  const channels = PAYMENT_MODES.filter(([m]) => methods.includes(m));
  const filled = Object.fromEntries(
    Object.entries(splits).filter(
      ([m, v]) => methods.includes(m) && Number(v) > 0
    )
  );
  const usedModes = Object.keys(filled);
  const splitCents = usedModes.reduce(
    (s, m) => s + Math.round(Number(filled[m]) * 100),
    0
  );
  const feeChannel = methods.includes(costMode)
    ? costMode
    : (usedModes[0] ?? methods[0]);

  const submit = async (e) => {
    e.preventDefault();
    setFormError(null);
    if (multi && usedModes.length === 0) {
      setFormError({
        message: "Enter an amount for at least one channel.",
      });
      return;
    }
    setSubmitting(true);
    try {
      const saved = await api("/till/drawings/", {
        method: "POST",
        body: {
          branch: (lockedBranch ?? branch) || null,
          kind,
          mode: multi ? usedModes[0] : activeMode,
          amount: multi ? (splitCents / 100).toFixed(2) : amount,
          transaction_cost: txnCost || "0",
          note,
          splits: multi ? filled : { [activeMode]: amount || "0" },
          cost_mode:
            Number(txnCost) > 0
              ? multi
                ? feeChannel
                : activeMode
              : "",
        },
      });
      onSaved?.(saved);
      onClose();
    } catch (err) {
      setFormError(err);
    } finally {
      setSubmitting(false);
    }
  };

  if (!open) return null;

  return createPortal(
    <div className="fixed inset-x-0 top-0 z-50 flex h-dvh items-center justify-center p-4">
      <div
        className="absolute inset-0 bg-slate-950/50 backdrop-blur-sm"
        onClick={onClose}
      />
      <div className="scroll-slim relative max-h-[90dvh] w-full max-w-lg animate-menu-pop overflow-y-auto">
        <Card>
          <div className="flex items-center justify-between border-b border-slate-200/80 px-5 py-4 dark:border-white/5">
            <div className="flex items-center gap-2.5">
              <PiggyBank className="h-4.5 w-4.5 text-indigo-600 dark:text-indigo-400" />
              <h3 className="font-display font-semibold">
                Register drawing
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

          <form onSubmit={submit} className="space-y-4 p-5">
            <div className="space-y-1.5">
              <label
                htmlFor="drawing-kind"
                className="block text-sm font-semibold text-slate-700 dark:text-slate-300"
              >
                Type
              </label>
              <select
                id="drawing-kind"
                value={kind}
                onChange={(e) => setKind(e.target.value)}
                className={selectCls}
              >
                <option value="BANKING">Banking</option>
                <option value="OWNER_DRAWING">Owner drawing</option>
              </select>
            </div>
            <ModeSelect
              id="drawing-mode"
              value={activeMode}
              onChange={setMode}
              methods={methods}
              allowMultiple
            />
            {multi ? (
              <div>
                <p className="mb-1.5 text-sm font-semibold text-slate-700 dark:text-slate-300">
                  Channels{" "}
                  <span className="font-normal text-slate-400">
                    — leave blank where 0
                  </span>
                </p>
                <div className="grid grid-cols-2 gap-3">
                  {channels.map(([m, label]) => (
                    <Input
                      key={m}
                      label={label}
                      name={`split-${m}`}
                      type="number"
                      min="0"
                      step="0.01"
                      inputMode="decimal"
                      value={splits[m] ?? ""}
                      onChange={(e) =>
                        setSplits((s) => ({
                          ...s,
                          [m]: e.target.value,
                        }))
                      }
                      placeholder="0.00"
                    />
                  ))}
                </div>
                <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400">
                  Total{" "}
                  <span className="font-display font-bold tabular-nums text-slate-900 dark:text-slate-100">
                    {fmtNum(splitCents / 100)}
                  </span>
                </p>
                {fieldError(formError, "splits") && (
                  <p className="mt-1 text-sm text-rose-500">
                    {fieldError(formError, "splits")}
                  </p>
                )}
              </div>
            ) : (
              <Input
                label="Amount"
                name="amount"
                type="number"
                min="0.01"
                step="0.01"
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="0.00"
                error={fieldError(formError, "amount")}
                required
              />
            )}
            <Input
              label="Transaction cost"
              name="transaction_cost"
              type="number"
              min="0"
              step="0.01"
              inputMode="decimal"
              value={txnCost}
              onChange={(e) => setTxnCost(e.target.value)}
              placeholder="0.00"
              hint="Charges on the withdrawal/transfer, if any."
              error={fieldError(formError, "transaction_cost")}
            />
            {multi && Number(txnCost) > 0 && (
              <ModeSelect
                id="drawing-cost-mode"
                label="Charge fee to"
                value={feeChannel}
                onChange={setCostMode}
                methods={methods}
              />
            )}
            <Input
              label="Note"
              name="note"
              value={note}
              onChange={(e) => setNote(e.target.value.toUpperCase())}
              placeholder="E.G. BANK DEPOSIT SLIP NO."
              error={fieldError(formError, "note")}
            />
            {branches.length > 0 && (
              <div className="space-y-1.5">
                <label
                  htmlFor="drawing-branch"
                  className="block text-sm font-semibold text-slate-700 dark:text-slate-300"
                >
                  Branch
                </label>
                <select
                  id="drawing-branch"
                  value={lockedBranch ?? branch}
                  onChange={(e) => setBranch(e.target.value)}
                  disabled={lockedBranch != null}
                  className={`${selectCls} disabled:cursor-not-allowed disabled:opacity-60`}
                >
                  {!BRANCH_ROLES.has(user?.role) && (
                    <option value="">General (no branch)</option>
                  )}
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name} — {b.location}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {formError?.message && !formError?.data && (
              <p className="text-sm text-rose-500">{formError.message}</p>
            )}
            {fieldError(formError, "non_field_errors") && (
              <p className="text-sm text-rose-500">
                {fieldError(formError, "non_field_errors")}
              </p>
            )}
            {fieldError(formError, "detail") && (
              <p className="text-sm text-rose-500">
                {fieldError(formError, "detail")}
              </p>
            )}

            <Button type="submit" loading={submitting} className="w-full">
              Save drawing
            </Button>
          </form>
        </Card>
      </div>
    </div>,
    document.body
  );
}
