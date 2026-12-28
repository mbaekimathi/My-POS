import { KeyRound, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../lib/api";
import { Button, Card } from "./ui";

const inputCls =
  "w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-center text-lg font-bold tracking-[0.4em] text-slate-900 shadow-sm transition-all hover:border-slate-300 focus:border-indigo-500 focus:outline-none focus:ring-4 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:hover:border-white/20 dark:focus:border-indigo-400";

export default function CodePromptModal({ open, title, hint, endpoint, method = "POST", extraBody, token, submitLabel = "Sign & submit", onClose, onDone }) {
  const [code, setCode] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);
  const inFlight = useRef(false);

  useEffect(() => {
    if (!open) return;
    setCode("");
    setError(null);
    setSubmitting(false);
    inFlight.current = false;
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const attempt = async (value) => {
    if (inFlight.current) return;
    setError(null);
    if (!/^\d{6}$/.test(value)) {
      setError("Enter your 6-digit code.");
      return;
    }
    inFlight.current = true;
    setSubmitting(true);
    try {
      const updated = await api(endpoint, {
        method,
        body: { code: value, ...extraBody },
        token,
      });
      onDone?.(updated);
    } catch (err) {
      setError(err.message);
      setCode("");
    } finally {
      inFlight.current = false;
      setSubmitting(false);
    }
  };

  const submit = (e) => {
    e.preventDefault();
    attempt(code);
  };

  if (!open) return null;

  return createPortal(
    <div className="fixed inset-x-0 top-0 z-[80] flex h-dvh items-center justify-center p-4">
      <div
        className="absolute inset-0 bg-slate-950/50 backdrop-blur-sm"
        onClick={onClose}
      />
      <div className="relative w-full max-w-sm animate-menu-pop">
        <Card>
          <div className="flex items-center justify-between border-b border-slate-200/80 px-5 py-4 dark:border-white/5">
            <div className="flex items-center gap-2.5">
              <KeyRound className="h-4.5 w-4.5 text-indigo-600 dark:text-indigo-400" />
              <h3 className="font-display font-semibold">{title}</h3>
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
            {hint && (
              <p className="text-xs text-slate-500 dark:text-slate-400">{hint}</p>
            )}
            <input
              type="password"
              inputMode="numeric"
              maxLength={6}
              value={code}
              onChange={(e) => {
                const v = e.target.value.replace(/\D/g, "");
                setCode(v);
                if (v.length === 6) attempt(v);
              }}
              placeholder="——————"
              autoComplete="one-time-code"
              data-1p-ignore="true"
              data-lpignore="true"
              autoFocus
              disabled={submitting}
              className={inputCls}
            />
            {error && <p className="text-sm text-rose-500">{error}</p>}
            <Button type="submit" loading={submitting} className="w-full">
              {submitLabel}
            </Button>
          </form>
        </Card>
      </div>
    </div>,
    document.body
  );
}
