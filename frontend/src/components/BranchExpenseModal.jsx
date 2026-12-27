import { ChevronDown, Plus, RotateCcw, Truck, Wallet, X } from "lucide-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../lib/api";
import { normalizePhone, phoneDraft } from "../lib/phone";
import { posSettingsOf } from "../lib/posSettings";
import CodeInput from "./CodeInput";
import { ModeSelect } from "./DrawingModal";
import LiveSuggestInput from "./LiveSuggestInput";
import { Button, Card, PhoneInput } from "./ui";

const inputCls =
  "w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 shadow-sm transition-all hover:border-slate-300 focus:border-indigo-500 focus:outline-none focus:ring-4 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:hover:border-white/20 dark:focus:border-indigo-400";

const fmtMoney = (v) =>
  `KES ${Number(v).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function fieldError(err, field) {
  const v = err?.data?.[field];
  if (!v) return null;
  return Array.isArray(v) ? v[0] : String(v);
}

const firstErr = (d) => {
  if (!d) return null;
  if (typeof d === "string") return d;
  if (Array.isArray(d)) return firstErr(d[0]);
  if (typeof d === "object") return firstErr(Object.values(d)[0]);
  return String(d);
};

let lineKey = 0;
const newLine = () => ({ key: lineKey++, description: "", amount: "" });

// Till-side expense entry — the branch token version of ExpenseModal.
// Stack up as many expense rows as needed; each posts to the
// branch-scoped endpoint (staff /expenses/ rejects branch tokens),
// locked to this branch, and — like a sale — is signed with an
// employee's 6-digit code for the books' "recorded by" trail. The
// modal stays mounted so an accidental close keeps the draft —
// Clear wipes it manually.
export default function BranchExpenseModal({
  open,
  onClose,
  onSaved,
  branch,
  token,
}) {
  const [lines, setLines] = useState(() => [newLine()]);
  const [supplier, setSupplier] = useState({
    id: null,
    name: "",
    contact: "",
  });
  const [supplierOpen, setSupplierOpen] = useState(false);
  const [mode, setMode] = useState("CASH");
  const [code, setCode] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const methods = posSettingsOf(branch).payment_methods;
  const activeMode = methods.includes(mode) ? mode : methods[0];

  const resetDraft = () => {
    setLines([newLine()]);
    setSupplier({ id: null, name: "", contact: "" });
    setSupplierOpen(false);
    setMode(methods[0] ?? "CASH");
    setCode("");
    setFormError(null);
  };

  const updateLine = (key, patch) =>
    setLines((p) =>
      p.map((l) => (l.key === key ? { ...l, ...patch } : l))
    );

  const removeLine = (key) =>
    setLines((p) =>
      p.length === 1 ? [newLine()] : p.filter((l) => l.key !== key)
    );

  const total = lines.reduce(
    (sum, l) => sum + (Number(l.amount) > 0 ? Number(l.amount) : 0),
    0
  );

  const submit = async (e) => {
    e.preventDefault();
    setFormError(null);
    const rows = lines.filter(
      (l) => l.description.trim() !== "" || l.amount !== ""
    );
    if (rows.length === 0) {
      setFormError("Enter at least one expense.");
      return;
    }
    for (const l of rows) {
      if (!(Number(l.amount) > 0)) {
        setFormError("Enter an amount for every expense row.");
        return;
      }
    }
    if (supplier.name.trim()) {
      if (supplier.contact.trim() && !normalizePhone(supplier.contact)) {
        setSupplierOpen(true);
        setFormError(
          "Enter a valid supplier phone, e.g. +254712345678."
        );
        return;
      }
    }
    if (code.length !== 6) {
      setFormError("Enter your 6-digit code to sign the expense.");
      return;
    }

    const supplierBody = supplier.name.trim()
      ? supplier.id
        ? { id: supplier.id, contact: supplier.contact }
        : { name: supplier.name, contact: supplier.contact }
      : undefined;

    setSubmitting(true);
    const saved = [];
    try {
      for (const l of rows) {
        saved.push(
          await api(`/branches/${branch.id}/expenses/`, {
            method: "POST",
            token,
            body: {
              ...(supplierBody ? { supplier: supplierBody } : {}),
              description: l.description,
              amount: l.amount,
              mode: activeMode,
              code,
            },
          })
        );
      }
      resetDraft();
      onSaved?.(saved);
      onClose();
    } catch (err) {
      // Partial save — keep only the rows that didn't go through so a
      // retry never double-posts (match by key — edits re-create the
      // line objects).
      const savedKeys = new Set(
        rows.slice(0, saved.length).map((l) => l.key)
      );
      setLines((p) => p.filter((l) => !savedKeys.has(l.key)));
      setFormError(
        `Saved ${saved.length} of ${rows.length} — ` +
          (firstErr(err?.data) ?? err.message)
      );
    } finally {
      setSubmitting(false);
    }
  };

  if (!open || !branch?.id) return null;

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
              <Wallet className="h-4.5 w-4.5 text-indigo-600 dark:text-indigo-400" />
              <h3 className="font-display font-semibold">
                Register expense
              </h3>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={resetDraft}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-white/10"
                aria-label="Clear draft"
                title="Clear draft"
              >
                <RotateCcw className="h-4.5 w-4.5" />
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

          <form onSubmit={submit} className="space-y-4 p-5">
            <div className="space-y-3">
              <button
                type="button"
                onClick={() => setSupplierOpen((v) => !v)}
                className="flex w-full items-center gap-2.5 rounded-xl border border-dashed border-slate-300 px-3.5 py-2.5 text-left text-sm font-semibold text-slate-600 transition-colors hover:border-indigo-300 hover:text-indigo-600 dark:border-white/15 dark:text-slate-300 dark:hover:border-indigo-400/50 dark:hover:text-indigo-300"
              >
                <Truck className="h-4 w-4 shrink-0" />
                <span className="flex-1">Supplier details</span>
                {supplier.name.trim() && !supplierOpen && (
                  <span className="max-w-40 truncate text-xs font-bold text-indigo-600 dark:text-indigo-400">
                    {supplier.name}
                  </span>
                )}
                <ChevronDown
                  className={`h-4 w-4 shrink-0 transition-transform ${supplierOpen ? "rotate-180" : ""}`}
                />
              </button>
              {supplierOpen && (
                <div className="space-y-3">
                  <LiveSuggestInput
                    id="branch-expense-supplier"
                    label="Supplier"
                    value={supplier.name}
                    onChange={(v) =>
                      setSupplier({
                        id: null,
                        name: v,
                        contact: supplier.contact,
                      })
                    }
                    onPick={(s) =>
                      setSupplier({
                        id: s.id,
                        name: s.name,
                        contact: phoneDraft(s.contact || ""),
                      })
                    }
                    endpoint={`/branches/${branch.id}/suppliers/`}
                    token={token}
                    placeholder="SUPPLIER NAME"
                    inputCls={`${inputCls} uppercase`}
                    error={fieldError(formError, "supplier")}
                  />
                  <PhoneInput
                    label="Supplier contact"
                    name="contact"
                    value={supplier.contact}
                    onChange={(e) =>
                      setSupplier({
                        ...supplier,
                        contact: e.target.value,
                      })
                    }
                    error={fieldError(formError, "contact")}
                  />
                </div>
              )}
            </div>

            <div className="space-y-2">
              <p className="text-xs font-bold uppercase tracking-wide text-slate-400">
                Expenses ({lines.length})
              </p>
              {lines.map((l, i) => (
                <div
                  key={l.key}
                  className="flex items-start gap-2 rounded-xl border border-slate-200 p-2.5 dark:border-white/10"
                >
                  <span className="mt-2.5 w-5 shrink-0 text-center text-[11px] font-bold text-slate-300">
                    {i + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    <input
                      value={l.description}
                      onChange={(e) =>
                        updateLine(l.key, {
                          description: e.target.value.toUpperCase(),
                        })
                      }
                      placeholder="WHAT WAS THE EXPENSE FOR?"
                      aria-label={`Expense ${i + 1} description`}
                      autoComplete="off"
                      className={`${inputCls} uppercase`}
                    />
                  </div>
                  <div className="w-28 shrink-0">
                    <input
                      type="number"
                      min="0.01"
                      step="0.01"
                      inputMode="decimal"
                      value={l.amount}
                      onChange={(e) =>
                        updateLine(l.key, { amount: e.target.value })
                      }
                      placeholder="0.00"
                      aria-label={`Expense ${i + 1} amount`}
                      className={inputCls}
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => removeLine(l.key)}
                    className="mt-2 shrink-0 rounded-lg p-1 text-slate-300 transition-colors hover:bg-rose-50 hover:text-rose-500 dark:hover:bg-rose-500/10"
                    aria-label={`Remove expense ${i + 1}`}
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              ))}
              <button
                type="button"
                onClick={() => setLines((p) => [...p, newLine()])}
                className="inline-flex items-center gap-1.5 rounded-xl border border-dashed border-slate-300 px-3.5 py-2 text-sm font-semibold text-slate-500 transition-colors hover:border-indigo-300 hover:text-indigo-600 dark:border-white/15 dark:hover:border-indigo-400/50 dark:hover:text-indigo-300"
              >
                <Plus className="h-4 w-4" />
                Add another expense
              </button>
            </div>

            <div className="grid grid-cols-2 items-end gap-3">
              <ModeSelect
                id="branch-expense-mode"
                label="Paid via"
                value={activeMode}
                onChange={setMode}
                methods={methods}
              />
              <div className="pb-0.5 text-right">
                <p className="text-xs font-bold uppercase tracking-wide text-slate-400">
                  Total
                </p>
                <p className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
                  {fmtMoney(total)}
                </p>
              </div>
            </div>

            <CodeInput
              label="Your 6-digit code (signature)"
              masked
              value={code}
              onChange={setCode}
              autoComplete="off"
              error={fieldError(formError, "code")}
              required
            />

            {formError &&
              (typeof formError === "string" ? (
                <p className="text-sm text-rose-500">{formError}</p>
              ) : (
                <>
                  {formError?.message && !formError?.data && (
                    <p className="text-sm text-rose-500">
                      {formError.message}
                    </p>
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
                </>
              ))}

            <Button type="submit" loading={submitting} className="w-full">
              Save {lines.length > 1 ? `${lines.length} expenses` : "expense"}
            </Button>
          </form>
        </Card>
      </div>
    </div>,
    document.body
  );
}
