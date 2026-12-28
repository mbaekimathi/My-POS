import { ShieldCheck, Target, X } from "lucide-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../lib/api";
import { Button, Card, Input } from "./ui";

const fmtNum = (v) =>
  Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 });

function fieldError(err, field) {
  const v = err?.data?.[field];
  if (!v) return null;
  return Array.isArray(v) ? v[0] : String(v);
}

export default function TillTargetModal({
  open,
  session,
  onClose,
  onSaved,
}) {
  const [target, setTarget] = useState("");
  const [code, setCode] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState(null);

  useEffect(() => {
    if (!open || !session) return;
    setTarget(session.target ?? "");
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

  const hasTarget = session.target != null;

  const fail = (field, message) => {
    setFormError({ data: { [field]: [message] } });
    return false;
  };

  const submit = async (e) => {
    e.preventDefault();
    setFormError(null);
    if (target === "" && !hasTarget) {
      fail("target", "Enter a target amount.");
      return;
    }
    if (target !== "" && (!Number.isFinite(Number(target)) || Number(target) < 0)) {
      fail("target", "Enter a target of 0 or more — blank clears it.");
      return;
    }
    if (target !== "" && Number(target) === Number(session.target)) {
      fail("target", "That is already the current target.");
      return;
    }
    if (!/^\d{6}$/.test(code)) {
      fail(
        "code",
        "Enter the authorising employee's 6-digit code."
      );
      return;
    }
    setSubmitting(true);
    try {
      const saved = await api(
        `/till/sessions/${session.id}/edit/`,
        {
          method: "POST",
          body: {
            target: target === "" ? null : Number(target),
            code,
          },
        }
      );
      onSaved?.(saved);
      onClose();
    } catch (err) {
      setFormError(err);
    } finally {
      setSubmitting(false);
    }
  };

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
              <Target className="h-4.5 w-4.5 text-indigo-600 dark:text-indigo-400" />
              <h3 className="font-display font-semibold">
                {hasTarget ? "Change daily target" : "Set daily target"}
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
            <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50/60 px-4 py-3 dark:border-amber-500/20 dark:bg-amber-500/5">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <p className="text-xs text-amber-700 dark:text-amber-300">
                The daily target is the sales amount this till is
                expected to issue — changing it must be confirmed by an{" "}
                <span className="font-semibold">
                  authorised employee
                </span>{" "}
                with their 6-digit code, and is recorded on the till's
                edit history.
              </p>
            </div>

            <Input
              label="Daily target amount"
              name="till_target"
              type="text"
              inputMode="decimal"
              value={target}
              onChange={(e) => {
                setFormError(null);
                setTarget(
                  e.target.value
                    .replace(/[^\d.]/g, "")
                    .replace(/(\..*)\./g, "$1")
                );
              }}
              placeholder="0.00"
              hint={
                hasTarget
                  ? `Current target ${fmtNum(
                      session.target
                    )} — leave blank to clear it.`
                  : "Leave blank to keep the till without a target."
              }
              error={fieldError(formError, "target")}
            />

            <Input
              label="Authorising employee's 6-digit code"
              name="target_verify_code"
              type="password"
              inputMode="numeric"
              maxLength={6}
              value={code}
              onChange={(e) => {
                setFormError(null);
                setCode(e.target.value.replace(/\D/g, ""));
              }}
              placeholder="——————"
              hint="An employee allowed to edit tills must confirm — enter their code, not your own."
              error={fieldError(formError, "code")}
              required
              autoComplete="one-time-code"
              data-1p-ignore="true"
              data-lpignore="true"
            />

            {formError?.message && !formError?.data && (
              <p className="text-sm text-rose-500">
                {formError.message}
              </p>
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
              Save target
            </Button>
          </form>
        </Card>
      </div>
    </div>,
    document.body
  );
}
