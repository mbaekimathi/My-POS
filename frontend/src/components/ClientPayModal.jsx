import { HandCoins, X } from "lucide-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../lib/api";
import { MOBILE_MODES, ModeSelect } from "./DrawingModal";
import { Button, Card, Input } from "./ui";

const fmtNum = (v) =>
  Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 });

function fieldError(err, field) {
  const v = err?.data?.[field];
  if (!v) return null;
  return Array.isArray(v) ? v[0] : String(v);
}

export default function ClientPayModal({
  open,
  client,
  outstanding,
  onClose,
  onSaved,
}) {
  const [mode, setMode] = useState("CASH");
  const [amount, setAmount] = useState("");
  const [mpesaCode, setMpesaCode] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState(null);

  useEffect(() => {
    if (!open) return;
    setMode("CASH");
    setAmount(String(Number(outstanding) || ""));
    setMpesaCode("");
    setFormError(null);
    setSubmitting(false);
  }, [open, outstanding]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open || !client) return null;

  const mobile = MOBILE_MODES.has(mode);

  const submit = async (e) => {
    e.preventDefault();
    setFormError(null);
    if (!(Number(amount) > 0)) {
      setFormError({ data: { amount: ["Enter an amount."] } });
      return;
    }
    if (mobile && !mpesaCode.trim()) {
      setFormError({
        data: { mpesa_code: ["Enter the transaction code."] },
      });
      return;
    }
    setSubmitting(true);
    try {
      await api(`/clients/${client.id}/pay/`, {
        method: "POST",
        body: {
          payments: [
            {
              mode,
              amount,
              mpesa_code: mobile ? mpesaCode.trim() : "",
            },
          ],
        },
      });
      onSaved?.(Number(amount));
      onClose();
    } catch (err) {
      setFormError(err);
    } finally {
      setSubmitting(false);
    }
  };

  return createPortal(
    <div className="fixed inset-x-0 top-0 z-[70] flex h-dvh items-center justify-center p-4">
      <div
        className="absolute inset-0 bg-slate-950/50 backdrop-blur-sm"
        onClick={onClose}
      />
      <div className="scroll-slim relative max-h-[90dvh] w-full max-w-md animate-menu-pop overflow-y-auto">
        <Card>
          <div className="flex items-center justify-between border-b border-slate-200/80 px-5 py-4 dark:border-white/5">
            <div className="flex items-center gap-2.5">
              <HandCoins className="h-4.5 w-4.5 text-emerald-600 dark:text-emerald-400" />
              <h3 className="font-display font-semibold">
                Pay all — {client.name}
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
            <p className="text-xs text-slate-500 dark:text-slate-400">
              One payment settles this client's outstanding credit
              receipts, oldest first. Outstanding:{" "}
              <span className="font-bold tabular-nums text-amber-600 dark:text-amber-400">
                {fmtNum(outstanding)}
              </span>
            </p>

            <ModeSelect
              id="client-pay-mode"
              value={mode}
              onChange={setMode}
              label="Payment channel"
            />
            <Input
              label="Amount"
              name="client_pay_amount"
              type="number"
              min="0.01"
              max={outstanding}
              step="0.01"
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="0.00"
              hint="Enter less to pay part of the balance."
              error={fieldError(formError, "amount")}
              required
            />
            {mobile && (
              <Input
                label={
                  mode === "MPESA_PHONE"
                    ? "Phone number paid from"
                    : "M-Pesa transaction code"
                }
                name="client_pay_mpesa"
                value={mpesaCode}
                onChange={(e) =>
                  setMpesaCode(e.target.value.toUpperCase())
                }
                placeholder={
                  mode === "MPESA_PHONE"
                    ? "E.G. 0712 345 678"
                    : "E.G. SH12AB3CD4"
                }
                error={fieldError(formError, "mpesa_code")}
                required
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
            {fieldError(formError, "payments") && (
              <p className="text-sm text-rose-500">
                {fieldError(formError, "payments")}
              </p>
            )}

            <Button type="submit" loading={submitting} className="w-full">
              Record payment
            </Button>
          </form>
        </Card>
      </div>
    </div>,
    document.body
  );
}
