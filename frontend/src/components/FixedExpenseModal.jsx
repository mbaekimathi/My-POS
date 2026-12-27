import { CalendarClock, X } from "lucide-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useAuth } from "../context/AuthContext";
import { api, BRANCH_ROLES } from "../lib/api";
import { initialBranchPick, useBranchPick } from "../lib/branchPick";
import LiveSuggestInput from "./LiveSuggestInput";
import { normalizePhone, phoneDraft } from "../lib/phone";
import { Button, Card, Input, PhoneInput } from "./ui";

const inputCls =
  "w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 shadow-sm transition-all hover:border-slate-300 focus:border-indigo-500 focus:outline-none focus:ring-4 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:hover:border-white/20 dark:focus:border-indigo-400";

const selectCls = inputCls;

// Starter suggestions for the name field — free text is allowed too.
const NAME_SUGGESTIONS = [
  "RENT",
  "ELECTRICITY",
  "WATER",
  "FUEL",
  "GARBAGE",
  "INTERNET",
  "SECURITY",
  "TRANSPORT",
  "SALARIES",
  "LICENSES",
];

const DUE_DAYS = Array.from({ length: 31 }, (_, i) => i + 1);

function fieldError(err, field) {
  const v = err?.data?.[field];
  if (!v) return null;
  return Array.isArray(v) ? v[0] : String(v);
}

export default function FixedExpenseModal({
  open,
  onClose,
  onSaved,
  initial = null,
  lockedBranch,
}) {
  const { user } = useAuth();
  const editing = initial != null;
  const [branches, setBranches] = useState([]);
  const [name, setName] = useState("");
  const [supplier, setSupplier] = useState(null);
  const [supplierName, setSupplierName] = useState("");
  const [contact, setContact] = useState("");
  const [amount, setAmount] = useState("");
  const [dueDay, setDueDay] = useState("1");
  const [note, setNote] = useState("");
  const [active, setActive] = useState(true);
  const [branch, setBranch] = useBranchPick(user);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState(null);

  useEffect(() => {
    if (!open) return;
    setName(initial?.name ?? "");
    setSupplier(initial?.supplier ? { id: initial.supplier } : null);
    setSupplierName(initial?.supplier_name ?? "");
    setContact(phoneDraft(initial?.supplier_contact ?? ""));
    setAmount(initial?.amount ?? "");
    setDueDay(String(initial?.due_day ?? "1"));
    setNote(initial?.note ?? "");
    setActive(initial?.active ?? true);
    setBranch(
      initial?.branch != null
        ? String(initial.branch)
        : initialBranchPick(user)
    );
    setFormError(null);
    setSubmitting(false);
    api("/branches/")
      .then(setBranches)
      .catch(() => setBranches([]));
  }, [open, initial, setBranch, user]);

  const submit = async (e) => {
    e.preventDefault();
    setFormError(null);
    if (contact && !normalizePhone(contact)) {
      setFormError({
        data: {
          contact: [
            "Enter a valid phone number, e.g. +254712345678.",
          ],
        },
      });
      return;
    }
    setSubmitting(true);
    try {
      const body = {
        name,
        supplier: supplier?.id
          ? { id: supplier.id, name: supplierName, contact }
          : supplierName.trim()
            ? { name: supplierName, contact }
            : null,
        branch: (lockedBranch ?? branch) || null,
        amount,
        due_day: Number(dueDay),
        note,
        active,
      };
      const saved = await api(
        editing ? `/fixed-expenses/${initial.id}/` : "/fixed-expenses/",
        { method: editing ? "PATCH" : "POST", body }
      );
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
              <CalendarClock className="h-4.5 w-4.5 text-indigo-600 dark:text-indigo-400" />
              <h3 className="font-display font-semibold">
                {editing ? "Edit fixed expense" : "Add fixed expense"}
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
            <Input
              label="Expense"
              name="name"
              value={name}
              onChange={(e) => setName(e.target.value.toUpperCase())}
              placeholder="RENT, ELECTRICITY, WATER…"
              list="fixed-expense-names"
              error={fieldError(formError, "name")}
              className="uppercase"
              required
            />
            <datalist id="fixed-expense-names">
              {NAME_SUGGESTIONS.map((n) => (
                <option key={n} value={n} />
              ))}
            </datalist>
            <LiveSuggestInput
              id="fixed-supplier"
              label="Payee (supplier)"
              value={supplierName}
              onChange={(v) => {
                setSupplierName(v);
                setSupplier(null);
              }}
              onPick={(s) => {
                setSupplier(s);
                setSupplierName(s.name);
                setContact(phoneDraft(s.contact || ""));
              }}
              endpoint="/suppliers/"
              placeholder="WHO GETS PAID — OPTIONAL"
              inputCls={`${inputCls} uppercase`}
              error={fieldError(formError, "supplier")}
            />
            <PhoneInput
              label="Payee contact"
              name="contact"
              value={contact}
              onChange={(e) => setContact(e.target.value)}
              error={fieldError(formError, "contact")}
            />
            <div className="grid grid-cols-2 gap-3">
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
              <div className="space-y-1.5">
                <label
                  htmlFor="fixed-due-day"
                  className="block text-sm font-semibold text-slate-700 dark:text-slate-300"
                >
                  Due day of month
                </label>
                <select
                  id="fixed-due-day"
                  value={dueDay}
                  onChange={(e) => setDueDay(e.target.value)}
                  className={selectCls}
                  required
                >
                  {DUE_DAYS.map((d) => (
                    <option key={d} value={d}>
                      {d}
                      {d === 1 ? "st" : d === 2 ? "nd" : d === 3 ? "rd" : "th"}
                    </option>
                  ))}
                </select>
                {fieldError(formError, "due_day") && (
                  <p className="text-xs text-rose-500">
                    {fieldError(formError, "due_day")}
                  </p>
                )}
              </div>
            </div>
            <Input
              label="Note"
              name="note"
              value={note}
              onChange={(e) => setNote(e.target.value.toUpperCase())}
              placeholder="OPTIONAL NOTE"
              error={fieldError(formError, "note")}
            />
            {branches.length > 0 && (
              <div className="space-y-1.5">
                <label
                  htmlFor="fixed-branch"
                  className="block text-sm font-semibold text-slate-700 dark:text-slate-300"
                >
                  Branch
                </label>
                <select
                  id="fixed-branch"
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

            {editing && (
              <label className="flex cursor-pointer items-center gap-2.5 text-sm font-semibold text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={active}
                  onChange={(e) => setActive(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 accent-indigo-600"
                />
                Active — still expected to be paid
              </label>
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
              {editing ? "Save changes" : "Save fixed expense"}
            </Button>
          </form>
        </Card>
      </div>
    </div>,
    document.body
  );
}
