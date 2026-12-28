import { ArrowLeft, LockKeyhole } from "lucide-react";
import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import { markPayrollUnlocked } from "../lib/payrollUnlock";
import { Button, Card } from "./ui";

const inputCls =
  "w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-center text-lg font-bold tracking-[0.4em] text-slate-900 shadow-sm transition-all hover:border-slate-300 focus:border-indigo-500 focus:outline-none focus:ring-4 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:hover:border-white/20 dark:focus:border-indigo-400";

export default function PayrollCodeGate({ back, onUnlock }) {
  const [code, setCode] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);
  const inFlight = useRef(false);

  const attempt = async (value) => {
    if (inFlight.current) return;
    setError(null);
    if (!/^\d{6}$/.test(value)) {
      setError("Enter the 6-digit code.");
      return;
    }
    inFlight.current = true;
    setSubmitting(true);
    try {
      await api("/payroll/verify-code/", {
        method: "POST",
        body: { code: value },
      });
      markPayrollUnlocked();
      onUnlock?.();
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

  return (
    <div className="mx-auto flex max-w-md justify-center py-10">
      <Card className="w-full overflow-hidden p-0">
        <div className="flex flex-col items-center border-b border-slate-200/80 px-6 pb-5 pt-8 text-center dark:border-white/5">
          <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-600 to-violet-600 text-white shadow-lg shadow-indigo-600/25">
            <LockKeyhole className="h-6 w-6" />
          </span>
          <h3 className="mt-4 font-display text-lg font-semibold">
            Payroll portal locked
          </h3>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Enter the 6-digit code of an admin, company accountant or IT
            support user to open payroll.
          </p>
        </div>
        <form onSubmit={submit} className="space-y-4 p-5">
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
            aria-label="6-digit code"
          />
          {error && <p className="text-sm text-rose-500">{error}</p>}
          <Button type="submit" loading={submitting} className="w-full">
            <LockKeyhole className="h-4 w-4" />
            Unlock payroll
          </Button>
          {back && (
            <div className="text-center">
              <Link
                to={back}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400 transition-colors hover:text-indigo-500"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Back to HR management
              </Link>
            </div>
          )}
        </form>
      </Card>
    </div>
  );
}
