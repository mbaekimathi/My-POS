import {
  Banknote,
  Building2,
  CreditCard,
  Phone,
  Smartphone,
  Split,
  Wallet,
} from "lucide-react";
import { useEffect, useState } from "react";
import { paymentDetailText } from "../lib/posSettings";
import {
  ALL_MODE_KEYS,
  MOBILE_MODES,
  PAYMENT_MODES,
} from "./DrawingModal";
import { Button, Input } from "./ui";

const fmtNum = (v) =>
  Number(v).toLocaleString(undefined, { maximumFractionDigits: 6 });

export const MODE_LABELS = Object.fromEntries(PAYMENT_MODES);

const MPESA_MODES = MOBILE_MODES;
const codeLabel = (m) =>
  m === "MPESA_PHONE" ? "Phone number paid from" : "M-Pesa transaction code";
const SPLIT_MODES = ALL_MODE_KEYS;
const EMPTY_SPLIT = Object.fromEntries(ALL_MODE_KEYS.map((m) => [m, ""]));
const EMPTY_CODES = Object.fromEntries(
  [...MOBILE_MODES].map((m) => [m, ""])
);

const MODES = [
  { key: "CASH", label: "Cash", icon: Banknote },
  { key: "MPESA", label: "M-Pesa", icon: Smartphone },
  { key: "MPESA_TILL", label: "M-Pesa Till", icon: Smartphone },
  { key: "MPESA_PAYBILL", label: "M-Pesa Paybill", icon: Building2 },
  { key: "MPESA_POCHI", label: "Pochi la Biashara", icon: Wallet },
  { key: "MPESA_PHONE", label: "Phone Number", icon: Phone },
  { key: "VISA", label: "Visa", icon: CreditCard },
  { key: "MULTIPLE", label: "Multiple", icon: Split },
];

// The "Confirm payment" form shared by the receipts modals — mode grid,
// per-branch payment-method details, single or split amounts. It builds
// and validates the `payments` payload; the parent decides how it is
// submitted (`onSubmit(payments)`) and owns `submitting`/`error` for the
// server round-trip.
export default function PaymentForm({
  sale,
  bcfg,
  submitting = false,
  error = null,
  onSubmit,
}) {
  const [mode, setMode] = useState("CASH");
  const [amount, setAmount] = useState("");
  const [mpesaCode, setMpesaCode] = useState("");
  const [split, setSplit] = useState(EMPTY_SPLIT);
  const [splitCodes, setSplitCodes] = useState(EMPTY_CODES);
  const [formError, setFormError] = useState(null);

  // A fresh receipt — or a new balance after a payment/refund — resets
  // the form to the outstanding amount.
  useEffect(() => {
    setMode("CASH");
    setAmount(String(Number(sale?.balance) || ""));
    setMpesaCode("");
    setSplit(EMPTY_SPLIT);
    setSplitCodes(EMPTY_CODES);
    setFormError(null);
  }, [sale?.id, sale?.balance]);

  const splitModes = SPLIT_MODES.filter((m) =>
    bcfg.payment_methods.includes(m)
  );
  const modes = MODES.filter((m) =>
    m.key === "MULTIPLE"
      ? splitModes.length > 1
      : splitModes.includes(m.key)
  );
  const activeMode = modes.some((m) => m.key === mode)
    ? mode
    : splitModes[0];

  const submit = (e) => {
    e.preventDefault();
    setFormError(null);

    const payments =
      activeMode === "MULTIPLE"
        ? Object.entries(split)
            .filter(
              ([m, v]) => splitModes.includes(m) && Number(v) > 0
            )
            .map(([m, v]) => ({
              mode: m,
              amount: v,
              mpesa_code: MPESA_MODES.has(m) ? splitCodes[m] : "",
            }))
        : [
            {
              mode: activeMode,
              amount,
              mpesa_code: MPESA_MODES.has(activeMode) ? mpesaCode : "",
            },
          ];

    if (payments.length === 0) {
      setFormError({ message: "Enter at least one payment amount." });
      return;
    }
    if (
      payments.some(
        (p) => MPESA_MODES.has(p.mode) && !p.mpesa_code.trim()
      )
    ) {
      setFormError({
        message:
          "Enter the M-Pesa transaction code or phone number.",
      });
      return;
    }
    onSubmit?.(payments);
  };

  const shownError = formError?.message || error?.message || null;

  return (
    <form onSubmit={submit} className="mt-3 space-y-3">
      <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
        {modes.map(({ key, label, icon: Icon }) => (
          <button
            key={key}
            type="button"
            onClick={() => setMode(key)}
            className={`flex items-center justify-center gap-1.5 rounded-xl border px-2 py-2 text-xs font-semibold transition-all ${
              activeMode === key
                ? "border-indigo-500 bg-indigo-50 text-indigo-700 ring-2 ring-indigo-500/20 dark:border-indigo-400 dark:bg-indigo-500/10 dark:text-indigo-300"
                : "border-slate-200 text-slate-500 hover:border-slate-300 hover:text-slate-700 dark:border-white/15 dark:bg-white/5 dark:text-slate-300 dark:hover:border-white/25 dark:hover:bg-white/10 dark:hover:text-slate-100"
            }`}
          >
            <Icon className="h-3.5 w-3.5" />
            {label}
          </button>
        ))}
      </div>

      {activeMode !== "MULTIPLE" &&
        paymentDetailText(bcfg.payment_details, activeMode) && (
          <p className="text-[11px] font-semibold text-slate-400">
            Pay to: {paymentDetailText(bcfg.payment_details, activeMode)}
          </p>
        )}

      {activeMode === "MULTIPLE" ? (
        <div className="space-y-3">
          {splitModes.map((m) => (
            <div key={m} className="flex flex-wrap items-end gap-2">
              <div className="w-20 shrink-0 pb-2 text-xs font-semibold text-slate-600 dark:text-slate-300">
                {MODE_LABELS[m]}
                {paymentDetailText(bcfg.payment_details, m) && (
                  <span className="block text-[10px] font-normal text-slate-400">
                    {paymentDetailText(bcfg.payment_details, m)}
                  </span>
                )}
              </div>
              <div className="min-w-20 flex-1">
                <Input
                  label="Amount"
                  name={`split-${m}`}
                  type="number"
                  min="0"
                  step="0.01"
                  inputMode="decimal"
                  value={split[m]}
                  onChange={(e) =>
                    setSplit((s) => ({
                      ...s,
                      [m]: e.target.value,
                    }))
                  }
                  placeholder="0.00"
                />
              </div>
              {MPESA_MODES.has(m) && Number(split[m]) > 0 && (
                <div className="min-w-24 flex-1">
                  <Input
                    label={codeLabel(m)}
                    name={`split-code-${m}`}
                    value={splitCodes[m]}
                    onChange={(e) =>
                      setSplitCodes((s) => ({
                        ...s,
                        [m]: e.target.value.toUpperCase(),
                      }))
                    }
                    placeholder={m === "MPESA_PHONE" ? "PHONE" : "TXN CODE"}
                    required
                  />
                </div>
              )}
            </div>
          ))}
        </div>
      ) : (
        <div className="space-y-3">
          <Input
            label="Amount"
            name="amount"
            type="number"
            min="0.01"
            max={sale?.balance}
            step="0.01"
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="0.00"
            hint={`Balance: ${fmtNum(sale?.balance)} — enter less for a partial payment.`}
            required
          />
          {MPESA_MODES.has(activeMode) && (
            <Input
              label={codeLabel(activeMode)}
              name="mpesa_code"
              value={mpesaCode}
              onChange={(e) =>
                setMpesaCode(e.target.value.toUpperCase())
              }
              placeholder={
                activeMode === "MPESA_PHONE"
                  ? "E.G. 0712 345 678"
                  : "E.G. SH12AB3CD4"
              }
              required
            />
          )}
        </div>
      )}

      {shownError && (
        <p className="text-xs font-semibold text-rose-500">{shownError}</p>
      )}

      <Button type="submit" loading={submitting} className="w-full">
        Record payment
      </Button>
    </form>
  );
}
