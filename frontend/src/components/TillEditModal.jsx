import { Pencil, ShieldCheck, X } from "lucide-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../lib/api";
import { PAYMENT_MODES } from "./DrawingModal";
import { Button, Card, Input } from "./ui";

const fmtNum = (v) =>
  Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 });

function fieldError(err, field) {
  const v = err?.data?.[field];
  if (!v) return null;
  return Array.isArray(v) ? v[0] : String(v);
}

const asStrings = (obj) =>
  Object.fromEntries(
    Object.entries(obj ?? {}).map(([m, v]) => [m, String(v)])
  );

const positiveOnly = (obj) =>
  Object.fromEntries(
    Object.entries(obj).filter(([, v]) => Number(v) > 0)
  );

export default function TillEditModal({
  open,
  session,
  modes,
  onClose,
  onSaved,
}) {
  const [floats, setFloats] = useState({});
  const [counts, setCounts] = useState({});
  const [note, setNote] = useState("");
  const [reason, setReason] = useState("");
  const [code, setCode] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState(null);

  const closed = session ? !session.is_open : false;

  useEffect(() => {
    if (!open || !session) return;
    setFloats(asStrings(session.floats));
    setCounts(asStrings(session.closing_counts));
    setNote(session.note ?? "");
    setReason(session.variance_reason ?? "");
    setCode("");
    setFormError(null);
    setSubmitting(false);
  }, [open, session]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open || !session) return null;

  const channels = modes?.length
    ? PAYMENT_MODES.filter(([m]) => modes.includes(m))
    : PAYMENT_MODES;

  const fail = (field, message) => {
    setFormError({ data: { [field]: [message] } });
    return false;
  };

  const submit = async (e) => {
    e.preventDefault();
    setFormError(null);
    const nextFloats = positiveOnly(floats);
    if (!Object.keys(nextFloats).length) {
      fail(
        "floats",
        "Enter a float amount for at least one channel."
      );
      return;
    }
    if (closed && !/^\d{6}$/.test(code)) {
      fail("code", "Enter the verifying employee's 6-digit code.");
      return;
    }
    setSubmitting(true);
    try {
      const body = {
        floats: nextFloats,
        note,
        variance_reason: reason,
      };
      if (closed) {
        const nextCounts = positiveOnly(counts);
        if (Object.keys(nextCounts).length) {
          body.closing_counts = nextCounts;
        }
        body.code = code;
      }
      const saved = await api(`/till/sessions/${session.id}/edit/`, {
        method: "POST",
        body,
      });
      onSaved?.(saved);
      onClose();
    } catch (err) {
      setFormError(err);
    } finally {
      setSubmitting(false);
    }
  };

  const floatTotal = Object.values(floats).reduce(
    (s, v) => s + (Number(v) > 0 ? Number(v) : 0),
    0
  );
  const countTotal = Object.values(counts).reduce(
    (s, v) => s + (Number(v) > 0 ? Number(v) : 0),
    0
  );

  return createPortal(
    <div className="fixed inset-x-0 top-0 z-50 flex h-dvh items-center justify-center p-4">
      <div
        className="absolute inset-0 bg-slate-950/50 backdrop-blur-sm"
        onClick={onClose}
      />
      <div className="scroll-slim relative max-h-[90dvh] w-full max-w-md animate-menu-pop overflow-y-auto">
        <Card>
          <div className="flex items-center justify-between border-b border-slate-200/80 px-5 py-4 dark:border-white/5">
            <div className="flex items-center gap-2.5">
              <Pencil className="h-4.5 w-4.5 text-indigo-600 dark:text-indigo-400" />
              <h3 className="font-display font-semibold">Edit till</h3>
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
            {closed ? (
              <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50/60 px-4 py-3 dark:border-amber-500/20 dark:bg-amber-500/5">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                <p className="text-xs text-amber-700 dark:text-amber-300">
                  This till is closed — a{" "}
                  <span className="font-semibold">
                    different employee
                  </span>{" "}
                  must verify this edit with their 6-digit code, and the
                  change is recorded on the till's edit history.
                </p>
              </div>
            ) : (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Only you can edit this till while it is open — the change
                is recorded on the till's edit history.
              </p>
            )}

            <div>
              <p className="mb-1.5 text-sm font-semibold text-slate-700 dark:text-slate-300">
                Starting float{" "}
                <span className="font-normal text-slate-400">
                  — leave blank where 0
                </span>
              </p>
              <div className="grid grid-cols-2 gap-3">
                {channels.map(([m, label]) => (
                  <Input
                    key={m}
                    label={label}
                    name={`edit-float-${m}`}
                    type="number"
                    min="0"
                    step="0.01"
                    inputMode="decimal"
                    value={floats[m] ?? ""}
                    onChange={(e) =>
                      setFloats((f) => ({ ...f, [m]: e.target.value }))
                    }
                    placeholder="0.00"
                  />
                ))}
              </div>
              <p className="mt-1.5 text-xs text-slate-400">
                Total{" "}
                <span className="font-display font-bold tabular-nums text-slate-900 dark:text-slate-100">
                  {fmtNum(floatTotal)}
                </span>
              </p>
              {fieldError(formError, "floats") && (
                <p className="mt-1 text-sm text-rose-500">
                  {fieldError(formError, "floats")}
                </p>
              )}
            </div>

            {closed && (
              <div>
                <p className="mb-1.5 text-sm font-semibold text-slate-700 dark:text-slate-300">
                  Counted at close{" "}
                  <span className="font-normal text-slate-400">
                    — leave blank where 0
                  </span>
                </p>
                <div className="grid grid-cols-2 gap-3">
                  {channels.map(([m, label]) => (
                    <Input
                      key={m}
                      label={label}
                      name={`edit-count-${m}`}
                      type="number"
                      min="0"
                      step="0.01"
                      inputMode="decimal"
                      value={counts[m] ?? ""}
                      onChange={(e) =>
                        setCounts((c) => ({
                          ...c,
                          [m]: e.target.value,
                        }))
                      }
                      placeholder="0.00"
                    />
                  ))}
                </div>
                <p className="mt-1.5 text-xs text-slate-400">
                  Total{" "}
                  <span className="font-display font-bold tabular-nums text-slate-900 dark:text-slate-100">
                    {fmtNum(countTotal)}
                  </span>
                </p>
                {fieldError(formError, "closing_counts") && (
                  <p className="mt-1 text-sm text-rose-500">
                    {fieldError(formError, "closing_counts")}
                  </p>
                )}
              </div>
            )}

            <Input
              label="Note"
              name="edit_till_note"
              value={note}
              onChange={(e) => setNote(e.target.value.toUpperCase())}
              placeholder="OPTIONAL NOTE"
              error={fieldError(formError, "note")}
            />
            <Input
              label="Variance reason"
              name="edit_variance_reason"
              value={reason}
              onChange={(e) => setReason(e.target.value.toUpperCase())}
              placeholder="OPTIONAL AUDIT NOTE"
              error={fieldError(formError, "variance_reason")}
            />

            {closed && (
              <Input
                label="Verifying employee's 6-digit code"
                name="verify_code"
                type="password"
                inputMode="numeric"
                maxLength={6}
                value={code}
                onChange={(e) =>
                  setCode(e.target.value.replace(/\D/g, ""))
                }
                placeholder="——————"
                hint="Another employee must authorise this edit — enter their code, not your own."
                error={fieldError(formError, "code")}
                required
                autoComplete="off"
              />
            )}

            {formError?.message && !formError?.data && (
              <p className="text-sm text-rose-500">{formError.message}</p>
            )}
            {fieldError(formError, "detail") && (
              <p className="text-sm text-rose-500">
                {fieldError(formError, "detail")}
              </p>
            )}
            {fieldError(formError, "non_field_errors") && (
              <p className="text-sm text-rose-500">
                {fieldError(formError, "non_field_errors")}
              </p>
            )}

            <Button type="submit" loading={submitting} className="w-full">
              Save changes
            </Button>
          </form>
        </Card>
      </div>
    </div>,
    document.body
  );
}
