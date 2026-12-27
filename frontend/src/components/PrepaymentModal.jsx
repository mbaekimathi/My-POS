import { HandCoins, X } from "lucide-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useAuth } from "../context/AuthContext";
import { api, BRANCH_ROLES } from "../lib/api";
import { initialBranchPick, useBranchPick } from "../lib/branchPick";
import { modalBranch, ModeSelect, usePaymentMethods } from "./DrawingModal";
import LiveSuggestInput from "./LiveSuggestInput";
import { normalizePhone, phoneDraft } from "../lib/phone";
import { Button, Card, Input, PhoneInput } from "./ui";

const inputCls =
  "w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 shadow-sm transition-all hover:border-slate-300 focus:border-indigo-500 focus:outline-none focus:ring-4 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:hover:border-white/20 dark:focus:border-indigo-400";

const selectCls = inputCls;

function fieldError(err, field) {
  const v = err?.data?.[field];
  if (!v) return null;
  return Array.isArray(v) ? v[0] : String(v);
}

export default function PrepaymentModal({
  open,
  onClose,
  onSaved,
  lockedBranch,
}) {
  const { user } = useAuth();
  const [branches, setBranches] = useState([]);
  const [client, setClient] = useState(null);
  const [clientName, setClientName] = useState("");
  const [phone, setPhone] = useState("");
  const [amount, setAmount] = useState("");
  const [mode, setMode] = useState("CASH");
  const [note, setNote] = useState("");
  const [branch, setBranch] = useBranchPick(user);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState(null);

  useEffect(() => {
    if (!open) return;
    setClient(null);
    setClientName("");
    setPhone("");
    setAmount("");
    setMode("CASH");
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

  const methods = usePaymentMethods(
    modalBranch(branches, lockedBranch, branch)
  );
  const activeMode = methods.includes(mode) ? mode : methods[0];

  const submit = async (e) => {
    e.preventDefault();
    setFormError(null);
    if (!normalizePhone(phone)) {
      setFormError({
        data: {
          phone: ["Enter a valid phone number, e.g. +254712345678."],
        },
      });
      return;
    }
    setSubmitting(true);
    try {
      const saved = await api("/prepayments/", {
        method: "POST",
        body: {
          client: {
            ...(client?.id ? { id: client.id } : {}),
            name: clientName,
            phone,
          },
          branch: (lockedBranch ?? branch) || null,
          note,
          amount,
          mode: activeMode,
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
              <HandCoins className="h-4.5 w-4.5 text-indigo-600 dark:text-indigo-400" />
              <h3 className="font-display font-semibold">
                Record customer prepayment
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
            <LiveSuggestInput
              id="prepayment-client"
              label="Client"
              required
              value={clientName}
              onChange={(v) => {
                setClientName(v);
                setClient(null);
              }}
              onPick={(s) => {
                setClient(s);
                setClientName(s.name);
                setPhone(phoneDraft(s.phone || ""));
              }}
              endpoint="/clients/"
              placeholder="CLIENT NAME"
              inputCls={`${inputCls} uppercase`}
              error={fieldError(formError, "client")}
            />
            <PhoneInput
              label="Client phone"
              name="phone"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              error={fieldError(formError, "phone")}
              required
            />
            <Input
              label="Amount paid"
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
            <ModeSelect
              id="prepayment-mode"
              label="Paid via"
              value={activeMode}
              onChange={setMode}
              methods={methods}
            />
            <Input
              label="Note"
              name="note"
              value={note}
              onChange={(e) => setNote(e.target.value.toUpperCase())}
              placeholder="WHAT IS THE PREPAYMENT FOR?"
              error={fieldError(formError, "note")}
            />
            {branches.length > 0 && (
              <div className="space-y-1.5">
                <label
                  htmlFor="prepayment-branch"
                  className="block text-sm font-semibold text-slate-700 dark:text-slate-300"
                >
                  Branch
                </label>
                <select
                  id="prepayment-branch"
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
              Save prepayment
            </Button>
          </form>
        </Card>
      </div>
    </div>,
    document.body
  );
}
