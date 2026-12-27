import {
  ArrowLeftRight,
  ArrowRight,
  Ban,
  Banknote,
  Building2,
  CreditCard,
  FileCheck2,
  Phone,
  Printer,
  ReceiptText,
  Smartphone,
  Split,
  Vault,
  Wallet,
  X,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { api, hasPerm, roleBase } from "../lib/api";
import {
  normalizePhone,
  phoneDraft,
  PHONE_PLACEHOLDER,
} from "../lib/phone";
import {
  paymentDetailText,
  payThroughLines,
  posSettingsOf,
} from "../lib/posSettings";
import { printReceipt } from "../lib/printer";
import { warmReceiptPdfLibs } from "../lib/receiptPdf";
import {
  ALL_MODE_KEYS,
  MOBILE_MODES,
  PAYMENT_MODES,
  useDefaultPosSettings,
} from "./DrawingModal";
import { QRCodeSVG } from "qrcode.react";
import Barcode from "./Barcode";
import CodePromptModal from "./CodePromptModal";
import LiveSuggestInput from "./LiveSuggestInput";
import {
  KIND_TONES,
  PAYABLE_KINDS,
  STATUS_LABELS,
  STATUS_TONES,
  receiptTitle,
} from "./receiptMeta";
import {
  Badge,
  Button,
  Card,
  ErrorState,
  Input,
  Spinner,
} from "./ui";

const fmtNum = (v) =>
  Number(v).toLocaleString(undefined, { maximumFractionDigits: 6 });

const fmtMoney = (v) =>
  Number(v).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const fmtDT = (v) =>
  new Date(v).toLocaleString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

const inputCls =
  "w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 shadow-sm transition-all placeholder:text-slate-400 hover:border-slate-300 focus:border-indigo-500 focus:outline-none focus:ring-4 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:placeholder:text-slate-500 dark:hover:border-white/20 dark:focus:border-indigo-400";

const CHANGE_KINDS = [
  { key: "SALE", label: "Sale" },
  { key: "CREDIT", label: "Credit" },
  { key: "GIFT", label: "Gift" },
];

const CHANGE_STATUSES = [
  { key: "CONFIRMED", label: "Confirmed" },
  { key: "PENDING", label: "Pending" },
  { key: "CANCELLED", label: "Cancelled" },
];

const STATUS_BADGE_TONES = { ...STATUS_TONES, CANCELLED: "rose" };
const STATUS_BADGE_LABELS = { ...STATUS_LABELS, CANCELLED: "Cancelled" };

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

const MODE_LABELS = Object.fromEntries(PAYMENT_MODES);

const MPESA_MODES = MOBILE_MODES;
const codeLabel = (m) =>
  m === "MPESA_PHONE" ? "Phone number paid from" : "M-Pesa transaction code";
const SPLIT_MODES = ALL_MODE_KEYS;
const EMPTY_SPLIT = Object.fromEntries(ALL_MODE_KEYS.map((m) => [m, ""]));
const EMPTY_CODES = Object.fromEntries(
  [...MOBILE_MODES].map((m) => [m, ""])
);

/* ---------- receipt paper decorations ---------- */

function Zigzag({ flip = false }) {
  const points = Array.from(
    { length: 41 },
    (_, i) => `${i * 2.5},${i % 2 === 0 ? 8 : 0}`
  ).join(" ");
  return (
    <svg
      viewBox="0 0 100 8"
      preserveAspectRatio="none"
      aria-hidden
      className={`block h-2 w-full shrink-0 text-white ${flip ? "rotate-180" : ""}`}
    >
      <polygon points={points} fill="currentColor" />
    </svg>
  );
}

/* ---------- modal ---------- */

export default function ReceiptDetailModal({
  saleId,
  onClose,
  onChanged,
  etimsInvoice = false,
  // KRA generated receipts fetch from /kra/generated/<id>/ instead of
  // /receipts/<id>/ — the payload then carries `generated: true` and
  // every mutation control below is hidden.
  detailUrl = null,
}) {
  const { user: me } = useAuth();
  const toast = useToast();
  const [sale, setSale] = useState(null);
  const [branch, setBranch] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);

  const [mode, setMode] = useState("CASH");
  const [amount, setAmount] = useState("");
  const [mpesaCode, setMpesaCode] = useState("");
  const [split, setSplit] = useState(EMPTY_SPLIT);
  const [splitCodes, setSplitCodes] = useState(EMPTY_CODES);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [kindOpen, setKindOpen] = useState(false);
  const [targetKind, setTargetKind] = useState(null);
  const [targetStatus, setTargetStatus] = useState(null);
  const [changePrompt, setChangePrompt] = useState(false);
  const [kindClient, setKindClient] = useState({
    id: null,
    name: "",
    phone: "",
  });
  const [etimsSending, setEtimsSending] = useState(false);
  const [etimsError, setEtimsError] = useState(null);

  const applySale = useCallback((s) => {
    setSale(s);
    setAmount(String(Number(s.balance) || ""));
    setMpesaCode("");
    setSplit(EMPTY_SPLIT);
    setSplitCodes(EMPTY_CODES);
    setFormError(null);
    setConfirmCancel(false);
    setKindOpen(false);
    setTargetKind(null);
    setTargetStatus(null);
    setChangePrompt(false);
    setKindClient({ id: null, name: "", phone: "" });
    setEtimsError(null);
  }, []);

  const load = useCallback(async () => {
    if (!saleId) return;
    setLoading(true);
    try {
      applySale(await api(detailUrl || `/receipts/${saleId}/`));
      setLoadError(null);
    } catch (err) {
      setLoadError(err.message);
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [saleId, detailUrl, applySale, toast]);

  useEffect(() => {
    setSale(null);
    setBranch(null);
    load();
  }, [load]);

  // Preload the PDF-print libraries so the Print button's dialog opens
  // without a chunk-download delay.
  useEffect(() => {
    if (sale) warmReceiptPdfLibs();
  }, [sale]);

  // branch contact lines for the receipt header
  useEffect(() => {
    if (!sale?.branch) return;
    api(`/branches/${sale.branch}/`)
      .then(setBranch)
      .catch(() => setBranch(null));
  }, [sale?.branch]);

  const payable = sale && PAYABLE_KINDS.has(sale.kind);
  const balance = sale ? Number(sale.balance) : 0;
  const paid = sale ? Number(sale.amount_paid) : 0;
  const changeable =
    sale &&
    !sale.generated &&
    !sale.is_cancelled &&
    sale.kind !== "QUOTATION";
  const needsClient =
    targetKind && targetKind !== "SALE" && sale && !sale.client;
  const kindReady =
    targetKind &&
    (!needsClient ||
      kindClient.id ||
      (kindClient.name.trim() && normalizePhone(kindClient.phone)));
  const changeReady = kindReady || !!targetStatus;
  // Status axis (the backend's `receipt_status`): confirmed once
  // stamped or while it carries money — reverting to pending refunds
  // the payments and clears the stamp.
  const curStatus =
    sale && (sale.is_confirmed || paid > 0) ? "CONFIRMED" : "PENDING";
  const statusHint =
    targetStatus === "PENDING"
      ? paid > 0
        ? `${fmtNum(paid)} collected will be returned to the customer — the receipt goes back to unpaid.`
        : "The confirmation stamp is removed — the receipt goes back to pending."
      : targetStatus === "CANCELLED"
        ? paid > 0
          ? `${fmtNum(paid)} already collected will be recorded as a return and deducted from the till. Stock moved by this receipt is restored.`
          : "No payment was collected, so nothing is deducted. Stock moved by this receipt is restored."
        : targetStatus === "CONFIRMED"
          ? "Stamps the receipt confirmed by the authorising employee."
          : null;

  // Per-branch POS settings: receipt layout + enabled payment methods.
  // A branchless sale follows the global defaults instead.
  const defaultCfg = useDefaultPosSettings();
  const bcfg = branch ? posSettingsOf(branch) : defaultCfg;
  const rc = bcfg.receipt;
  const payThrough = payThroughLines(bcfg);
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

  const submit = async (e) => {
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
        message: "Enter the M-Pesa transaction code or phone number.",
      });
      return;
    }

    setSubmitting(true);
    try {
      const updated = await api(`/receipts/${saleId}/`, {
        method: "POST",
        body: { payments },
      });
      applySale(updated);
      onChanged?.();
      toast.success(
        updated.payment_status === "CONFIRMED"
          ? "Payment confirmed — receipt fully paid."
          : "Partial payment recorded."
      );
    } catch (err) {
      setFormError(err);
    } finally {
      setSubmitting(false);
    }
  };

  const cancel = async () => {
    setCancelling(true);
    try {
      const updated = await api(`/receipts/${saleId}/cancel/`, {
        method: "POST",
      });
      applySale(updated);
      onChanged?.();
      toast.success(
        Number(updated.amount_paid) > 0
          ? `Receipt cancelled — ${fmtNum(updated.amount_paid)} returned.`
          : "Receipt cancelled."
      );
    } catch (err) {
      toast.error(err.message);
    } finally {
      setCancelling(false);
      setConfirmCancel(false);
    }
  };

  // KRA receipts page only (`etimsInvoice` prop) — submit the receipt
  // to eTIMS as a sales invoice (OSCU saveTrnsSalesOsdc).
  const invoiceEtims = async () => {
    setEtimsSending(true);
    setEtimsError(null);
    try {
      const data = await api(`/receipts/${saleId}/etims-invoice/`, {
        method: "POST",
      });
      if (data.invoice) {
        setSale((s) => ({ ...s, etims_invoice: data.invoice }));
        toast.success("Receipt invoiced to eTIMS.");
      } else {
        setEtimsError(data.detail || "eTIMS rejected the invoice.");
      }
    } catch (err) {
      setEtimsError(err.data?.detail || err.message);
    } finally {
      setEtimsSending(false);
    }
  };

  if (!saleId) return null;

  const stamp = sale?.is_cancelled
    ? { label: "CANCELLED", cls: "border-rose-500/70 text-rose-600/80" }
    : payable
      ? sale.payment_status === "CONFIRMED"
        ? {
            label: "PAID",
            cls: "border-emerald-500/70 text-emerald-600/80",
          }
        : sale.payment_status === "PARTIAL"
          ? {
              label: "PART PAID",
              cls: "border-amber-500/70 text-amber-600/80",
            }
          : {
              label: "UNPAID",
              cls: "border-slate-400/80 text-slate-500/80",
            }
      : null;

  return createPortal(
    <div className="fixed inset-x-0 top-0 z-[70] flex h-dvh items-center justify-center p-4">
      <div
        className="absolute inset-0 bg-slate-950/60 backdrop-blur-sm"
        onClick={onClose}
      />
      <div className="relative w-full max-w-sm animate-menu-pop">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="absolute -right-1.5 -top-1.5 z-20 flex h-7 w-7 items-center justify-center rounded-full bg-white text-slate-500 shadow-lg ring-1 ring-slate-200 transition-colors hover:text-slate-800"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="scroll-slim flex max-h-[94dvh] flex-col overflow-y-auto">
          {loading && !sale ? (
            <Card className="flex justify-center py-16">
              <Spinner />
            </Card>
          ) : loadError && !sale ? (
            <Card>
              <ErrorState message={loadError} onRetry={load} />
            </Card>
          ) : sale ? (
            <>
              {/* ---------- confirm payment ---------- */}
              {!sale.generated &&
                !sale.is_cancelled &&
                payable &&
                balance > 0 && (
                <Card className="mb-3 shrink-0 p-4">
                  <h3 className="font-display text-sm font-semibold">
                    Confirm payment
                  </h3>
                  {sale.till_open === false ? (
                    <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50/60 px-4 py-3 dark:border-amber-500/20 dark:bg-amber-500/5">
                      <div className="flex items-start gap-2.5">
                        <Vault className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-amber-700 dark:text-amber-300">
                            Till closed
                          </p>
                          <p className="mt-0.5 text-xs text-amber-700/90 dark:text-amber-300/80">
                            The till for this branch is closed — open it
                            before recording a payment.
                          </p>
                          <div className="mt-2.5 flex items-center gap-2">
                            <Link to={`${roleBase(me)}/accounts/till`}>
                              <Button variant="secondary" size="sm">
                                <Vault className="h-3.5 w-3.5" />
                                Open the till
                              </Button>
                            </Link>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={load}
                            >
                              Recheck
                            </Button>
                          </div>
                        </div>
                      </div>
                    </div>
                  ) : (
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
                      paymentDetailText(
                        bcfg.payment_details,
                        activeMode
                      ) && (
                        <p className="text-[11px] font-semibold text-slate-400">
                          Pay to:{" "}
                          {paymentDetailText(
                            bcfg.payment_details,
                            activeMode
                          )}
                        </p>
                      )}

                    {activeMode === "MULTIPLE" ? (
                      <div className="space-y-3">
                        {splitModes.map((m) => (
                          <div
                            key={m}
                            className="flex flex-wrap items-end gap-2"
                          >
                            <div className="w-20 shrink-0 pb-2 text-xs font-semibold text-slate-600 dark:text-slate-300">
                              {MODE_LABELS[m]}
                              {paymentDetailText(
                                bcfg.payment_details,
                                m
                              ) && (
                                <span className="block text-[10px] font-normal text-slate-400">
                                  {paymentDetailText(
                                    bcfg.payment_details,
                                    m
                                  )}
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
                            {MPESA_MODES.has(m) &&
                              Number(split[m]) > 0 && (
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
                                    placeholder={
                                      m === "MPESA_PHONE"
                                        ? "PHONE"
                                        : "TXN CODE"
                                    }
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
                          max={sale.balance}
                          step="0.01"
                          inputMode="decimal"
                          value={amount}
                          onChange={(e) => setAmount(e.target.value)}
                          placeholder="0.00"
                          hint={`Balance: ${fmtNum(sale.balance)} — enter less for a partial payment.`}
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

                    {formError?.message && (
                      <p className="text-xs font-semibold text-rose-500">
                        {formError.message}
                      </p>
                    )}

                    <Button
                      type="submit"
                      loading={submitting}
                      className="w-full"
                    >
                      Record payment
                    </Button>
                  </form>
                  )}
                </Card>
              )}

              {/* ---------- paper receipt ---------- */}
              <Zigzag />
              <div
                id="pos-receipt"
                className={`scroll-slim relative min-h-0 shrink overflow-y-auto bg-white px-5 py-4 font-sans text-[13px] leading-snug text-slate-900 shadow-2xl ${
                  bcfg.printer.paper === "58" ? "receipt-58" : ""
                }`}
              >
                {stamp && (
                  <div
                    className={`pointer-events-none absolute right-4 top-20 z-10 -rotate-12 rounded border-[3px] px-2.5 py-0.5 text-sm font-black uppercase tracking-[0.2em] ${stamp.cls}`}
                    style={{ borderStyle: "double" }}
                  >
                    {stamp.label}
                  </div>
                )}

                <p className="text-center text-[12px] font-extrabold tracking-[0.35em] text-slate-900">
                  REPRINTED
                </p>
                <div className="mt-1 border-2 border-slate-900 p-2">
                <div className="text-center">
                  <span className="mx-auto mb-1 flex h-8 w-8 items-center justify-center rounded-xl bg-slate-900 text-white">
                    <ReceiptText className="h-4 w-4" />
                  </span>
                  <p className="text-lg font-extrabold uppercase leading-tight tracking-wide">
                    {branch?.name ?? sale.branch_name ?? "Branch"}
                  </p>
                  {[
                    branch?.location && rc.show_location
                      ? branch.location
                      : null,
                    branch?.contact && rc.show_contact
                      ? branch.contact
                      : null,
                    branch?.email && rc.show_email ? branch.email : null,
                  ]
                    .filter(Boolean)
                    .join(" · ") && (
                    <p className="mt-0.5 text-[12px] font-extrabold uppercase leading-snug">
                      {[
                        branch?.location && rc.show_location
                          ? branch.location
                          : null,
                        branch?.contact && rc.show_contact
                          ? branch.contact
                          : null,
                        branch?.email && rc.show_email
                          ? branch.email
                          : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  )}
                </div>
                <p className="mt-2 bg-slate-900 py-1 text-center text-[12px] font-extrabold uppercase tracking-[0.25em] text-white">
                  {receiptTitle(sale)}
                </p>
                {sale.generated && (
                  <p className="mt-1.5 text-center">
                    <Badge tone="violet">Generated sample</Badge>
                  </p>
                )}
                <div className="mt-2 space-y-px text-[12px]">
                  {!sale.verification_code && (
                    <>
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="shrink-0 font-extrabold uppercase text-slate-900">
                          No
                        </span>
                        <span className="font-extrabold">
                          {sale.receipt_no}
                        </span>
                      </div>
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="shrink-0 font-extrabold uppercase text-slate-900">
                          Date
                        </span>
                        <span className="font-extrabold">
                          {fmtDT(sale.created_at)}
                        </span>
                      </div>
                    </>
                  )}
                  {sale.client_name && (
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="shrink-0 font-extrabold uppercase text-slate-900">
                        Client
                      </span>
                      <span className="font-extrabold">
                        {sale.client_name}
                      </span>
                    </div>
                  )}
                  {sale.client_phone && (
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="shrink-0 font-extrabold uppercase text-slate-900">
                        Phone
                      </span>
                      <span className="font-extrabold">
                        {sale.client_phone}
                      </span>
                    </div>
                  )}
                  {sale.served_by_name && rc.show_served_by && (
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="shrink-0 font-extrabold uppercase text-slate-900">
                        Served by
                      </span>
                      <span className="font-extrabold">
                        {sale.served_by_name}
                      </span>
                    </div>
                  )}
                  {sale.is_confirmed && (
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="shrink-0 font-extrabold uppercase text-emerald-600">
                        Confirmed
                      </span>
                      <span className="font-extrabold text-emerald-600">
                        {fmtDT(sale.confirmed_at)}
                        {sale.confirmed_by_name
                          ? ` · ${sale.confirmed_by_name}`
                          : ""}
                      </span>
                    </div>
                  )}
                </div>
                <table className="mt-2 w-full text-[12px]">
                  <thead>
                    <tr className="border-b-2 border-slate-900 text-left uppercase">
                      <th className="py-0.5 font-extrabold">Item</th>
                      <th className="py-0.5 text-right font-extrabold">
                        Qty
                      </th>
                      <th className="py-0.5 text-right font-extrabold">
                        Total
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {sale.lines.map((l) => (
                      <tr
                        key={l.id}
                        className="border-b border-slate-700 align-top"
                      >
                        <td className="py-1 pr-1.5">
                          <p className="font-extrabold leading-tight">
                            {l.item_name}
                          </p>
                          <p className="font-extrabold text-slate-900">
                            {fmtNum(l.qty)} {l.unit_of_measure} x{" "}
                            {fmtMoney(l.unit_price)}
                          </p>
                          {l.serials?.length > 0 && (
                            <p className="font-extrabold text-slate-900">
                              S/N: {l.serials.join(", ")}
                            </p>
                          )}
                        </td>
                        <td className="py-1 text-right font-extrabold tabular-nums">
                          {fmtNum(l.qty)}
                        </td>
                        <td className="py-1 text-right font-extrabold tabular-nums">
                          {fmtMoney(l.line_total)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="mt-1.5 border-t-2 border-slate-900 pt-1">
                  <div className="flex items-baseline justify-between">
                    <span className="text-[13px] font-extrabold uppercase tracking-widest">
                      Total
                    </span>
                    <span className="text-lg font-extrabold tabular-nums">
                      {fmtMoney(sale.total)}
                    </span>
                  </div>
                  {sale.tax_applied && Number(sale.tax_rate) > 0 && (
                    <div className="mt-0.5 space-y-px text-[12px]">
                      <div className="flex items-baseline justify-between">
                        <span className="font-extrabold uppercase text-slate-900">
                          Taxable
                        </span>
                        <span className="font-extrabold tabular-nums">
                          {fmtMoney(
                            Number(sale.total) - Number(sale.tax_amount ?? 0)
                          )}
                        </span>
                      </div>
                      <div className="flex items-baseline justify-between">
                        <span className="font-extrabold uppercase text-slate-900">
                          VAT {fmtNum(sale.tax_rate)}%
                        </span>
                        <span className="font-extrabold tabular-nums">
                          {fmtMoney(sale.tax_amount)}
                        </span>
                      </div>
                    </div>
                  )}
                  {payable && (
                    <div className="mt-0.5 space-y-px text-[12px]">
                      <div className="flex items-baseline justify-between">
                        <span className="font-extrabold uppercase text-slate-900">
                          Paid
                        </span>
                        <span className="font-extrabold tabular-nums">
                          {fmtMoney(sale.amount_paid)}
                        </span>
                      </div>
                      <div className="flex items-baseline justify-between">
                        <span className="font-extrabold uppercase text-slate-900">
                          Balance
                        </span>
                        <span className="font-extrabold tabular-nums">
                          {fmtMoney(sale.balance)}
                        </span>
                      </div>
                    </div>
                  )}
                </div>
                {sale.payments?.length > 0 && (
                  <div className="mt-1.5 border-t border-dashed border-slate-700 pt-1.5">
                    <p className="mb-0.5 text-[12px] font-extrabold uppercase tracking-widest text-slate-900">
                      Payments
                    </p>
                    <div className="space-y-0.5 text-[12px]">
                      {sale.payments.map((p) => {
                        const refund = Number(p.amount) < 0;
                        return (
                          <div
                            key={p.id}
                            className="flex items-baseline justify-between gap-2"
                          >
                            <span
                              className={`min-w-0 font-extrabold ${
                                refund ? "text-rose-600" : ""
                              }`}
                            >
                              {refund ? "Refund · " : ""}
                              {MODE_LABELS[p.mode] ?? p.mode}
                              {p.mpesa_code && (
                                <span className="font-extrabold text-slate-900">
                                  {" "}
                                  · {p.mpesa_code}
                                </span>
                              )}
                            </span>
                            <span
                              className={`shrink-0 font-extrabold tabular-nums ${
                                refund ? "text-rose-600" : ""
                              }`}
                            >
                              {fmtMoney(p.amount)}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
                {sale.is_cancelled && (
                  <div className="mt-1.5 border-t border-dashed border-slate-700 pt-1.5">
                    <p className="text-center text-[12px] font-extrabold text-rose-600">
                      * CANCELLED {fmtDT(sale.cancelled_at)}
                      {sale.cancelled_by_name
                        ? ` · ${sale.cancelled_by_name}`
                        : ""}{" "}
                      *
                    </p>
                    <p className="text-center text-[12px] font-extrabold text-slate-900">
                      Stock restored
                      {Number(sale.amount_paid) > 0 &&
                        ` · ${fmtNum(sale.amount_paid)} returned`}
                    </p>
                  </div>
                )}
                {rc.qr_enabled && rc.website && (
                  <div className="pt-1.5">
                    <QRCodeSVG
                      value={rc.website}
                      size={64}
                      className="mx-auto block"
                    />
                    <p className="mt-1 break-all text-center text-[12px] font-extrabold text-slate-900">
                      {rc.website}
                    </p>
                  </div>
                )}
                <div className="mt-2 border-t-2 border-slate-900 pt-1.5">
                  {sale.verification_code ? (
                    <QRCodeSVG
                      value={`${window.location.origin}/verify/${sale.verification_code}`}
                      size={80}
                      className="mx-auto block"
                    />
                  ) : (
                    <Barcode value={sale.receipt_no} height={34} />
                  )}
                </div>
                <div className="mt-1.5 space-y-0.5 text-center text-[12px]">
                  {sale.kind === "QUOTATION" && (
                    <p className="font-extrabold">
                      * This is a quotation, not an invoice *
                    </p>
                  )}
                  {sale.kind === "CREDIT" &&
                    !sale.is_cancelled &&
                    (balance > 0 ? (
                      <p className="font-extrabold">
                        * Goods taken on credit — payment pending *
                      </p>
                    ) : (
                      <p className="font-extrabold">* Credit paid in full *</p>
                    ))}
                  {rc.show_payment_methods !== false &&
                    !sale.is_cancelled &&
                    sale.kind !== "GIFT" &&
                    payThrough.length > 0 && (
                      <div className="pt-1">
                        <p className="font-extrabold">
                          {balance > 0
                            ? "Pay through:"
                            : "Payment methods:"}
                        </p>
                        {payThrough.map((line) => (
                          <p key={line} className="font-extrabold">
                            {line}
                          </p>
                        ))}
                      </div>
                    )}
                  {rc.footer && (
                    <p className="pt-0.5 font-extrabold">{rc.footer}</p>
                  )}
                </div>
                </div>
              </div>
              <Zigzag flip />

              {/* ---------- actions ---------- */}
              <div className="mt-3 shrink-0 space-y-2.5 pb-1">
                <div className="flex gap-2.5">
                  <Button
                    className="flex-1"
                    onClick={printReceipt}
                  >
                    <Printer className="h-4 w-4" />
                    Print
                  </Button>
                  <Button
                    variant="secondary"
                    className="flex-1"
                    onClick={onClose}
                  >
                    Close
                  </Button>
                </div>

                {etimsInvoice &&
                  !sale.generated &&
                  !sale.is_cancelled &&
                  sale.kind !== "QUOTATION" &&
                  (sale.etims_invoice ? (
                    <Card className="space-y-1.5 p-4">
                      <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-emerald-600 dark:text-emerald-400">
                        <FileCheck2 className="h-3.5 w-3.5" />
                        Invoiced to eTIMS
                      </p>
                      {sale.etims_invoice.rcptSign && (
                        <p className="break-all font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          {sale.etims_invoice.rcptSign}
                        </p>
                      )}
                      <p className="text-[11px] text-slate-400">
                        SDC {sale.etims_invoice.sdcDateTime ?? "—"}
                        {sale.etims_invoice.invoiced_by &&
                          ` · by ${sale.etims_invoice.invoiced_by}`}
                      </p>
                    </Card>
                  ) : (
                    <>
                      <Button
                        variant="secondary"
                        className="w-full"
                        disabled={etimsSending}
                        onClick={invoiceEtims}
                      >
                        {etimsSending ? (
                          <Spinner className="h-4 w-4" />
                        ) : (
                          <FileCheck2 className="h-4 w-4" />
                        )}
                        {etimsSending
                          ? "Invoicing to eTIMS…"
                          : "Invoice to eTIMS"}
                      </Button>
                      {etimsError && (
                        <p className="rounded-lg border border-rose-300/60 bg-rose-50/60 px-3 py-2 text-xs text-rose-700 dark:border-rose-400/30 dark:bg-rose-500/10 dark:text-rose-300">
                          {etimsError}
                        </p>
                      )}
                    </>
                  ))}

                {!sale.is_cancelled &&
                  payable &&
                  balance <= 0 &&
                  sale.payments.length > 0 && (
                    <Card className="flex items-center gap-2.5 p-4">
                      <Badge tone="emerald">Fully paid</Badge>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        No balance remaining.
                      </p>
                    </Card>
                  )}

                {sale.kind_changes?.length > 0 && (
                  <Card className="p-4">
                    <p className="text-xs font-bold uppercase tracking-wide text-slate-400">
                      Type changes
                    </p>
                    <ul className="mt-2 space-y-1.5">
                      {sale.kind_changes.map((c) => (
                        <li key={c.id}>
                          <div className="flex items-center gap-1.5">
                            <Badge tone={KIND_TONES[c.from_kind] ?? "slate"}>
                              {c.from_kind}
                            </Badge>
                            <ArrowRight className="h-3 w-3 text-slate-400" />
                            <Badge tone={KIND_TONES[c.to_kind] ?? "slate"}>
                              {c.to_kind}
                            </Badge>
                            <span className="ml-auto text-[11px] text-slate-400">
                              {fmtDT(c.created_at)}
                            </span>
                          </div>
                          <p className="mt-0.5 text-[11px] text-slate-400">
                            Approved by {c.approved_by_name ?? "—"}
                            {c.changed_by_name &&
                            c.changed_by_name !== c.approved_by_name
                              ? ` · changed by ${c.changed_by_name}`
                              : ""}
                          </p>
                        </li>
                      ))}
                    </ul>
                  </Card>
                )}

                {sale.status_changes?.length > 0 && (
                  <Card className="p-4">
                    <p className="text-xs font-bold uppercase tracking-wide text-slate-400">
                      Status changes
                    </p>
                    <ul className="mt-2 space-y-1.5">
                      {sale.status_changes.map((c) => (
                        <li key={c.id}>
                          <div className="flex items-center gap-1.5">
                            <Badge
                              tone={
                                STATUS_BADGE_TONES[c.from_status] ??
                                "slate"
                              }
                            >
                              {STATUS_BADGE_LABELS[c.from_status] ??
                                c.from_status}
                            </Badge>
                            <ArrowRight className="h-3 w-3 text-slate-400" />
                            <Badge
                              tone={
                                STATUS_BADGE_TONES[c.to_status] ??
                                "slate"
                              }
                            >
                              {STATUS_BADGE_LABELS[c.to_status] ??
                                c.to_status}
                            </Badge>
                            <span className="ml-auto text-[11px] text-slate-400">
                              {fmtDT(c.created_at)}
                            </span>
                          </div>
                          <p className="mt-0.5 text-[11px] text-slate-400">
                            Approved by {c.approved_by_name ?? "—"}
                            {c.changed_by_name &&
                            c.changed_by_name !== c.approved_by_name
                              ? ` · changed by ${c.changed_by_name}`
                              : ""}
                          </p>
                        </li>
                      ))}
                    </ul>
                  </Card>
                )}

                {changeable &&
                  (kindOpen ? (
                    <Card className="border-indigo-200 p-4 dark:border-indigo-500/20">
                      <p className="text-sm font-semibold text-indigo-700 dark:text-indigo-300">
                        Change receipt
                      </p>
                      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                        Pick the new type or status — an authorised
                        employee's 6-digit code approves the change.
                      </p>
                      <p className="mt-3 text-[10px] font-bold uppercase tracking-wide text-slate-400 dark:text-slate-500">
                        Type
                      </p>
                      <div className="mt-1.5 grid grid-cols-2 gap-1.5">
                        {CHANGE_KINDS.filter(
                          (k) => k.key !== sale.kind
                        ).map((k) => {
                          const blocked =
                            k.key === "GIFT" &&
                            Number(sale.amount_paid) > 0;
                          return (
                            <button
                              key={k.key}
                              type="button"
                              disabled={blocked}
                              title={
                                blocked
                                  ? "This receipt has collected payments — cancel it instead."
                                  : undefined
                              }
                              onClick={() => {
                                setTargetKind(k.key);
                                setTargetStatus(null);
                              }}
                              className={`rounded-xl border px-3 py-2 text-xs font-bold transition-all disabled:cursor-not-allowed disabled:opacity-40 ${
                                targetKind === k.key
                                  ? "border-indigo-500 bg-indigo-50 text-indigo-700 ring-2 ring-indigo-500/20 dark:border-indigo-400 dark:bg-indigo-500/10 dark:text-indigo-300"
                                  : "border-slate-200 text-slate-500 hover:border-slate-300 hover:text-slate-700 dark:border-white/15 dark:bg-white/5 dark:text-slate-300 dark:hover:border-white/25 dark:hover:bg-white/10 dark:hover:text-slate-100"
                              }`}
                            >
                              {k.label}
                            </button>
                          );
                        })}
                      </div>
                      <p className="mt-3 text-[10px] font-bold uppercase tracking-wide text-slate-400 dark:text-slate-500">
                        Status
                      </p>
                      <div className="mt-1.5 grid grid-cols-2 gap-1.5">
                        {CHANGE_STATUSES.filter(
                          (k) => k.key !== curStatus
                        ).map((k) => (
                          <button
                            key={k.key}
                            type="button"
                            onClick={() => {
                              setTargetStatus(k.key);
                              setTargetKind(null);
                            }}
                            className={`rounded-xl border px-3 py-2 text-xs font-bold transition-all ${
                              targetStatus === k.key
                                ? k.key === "CANCELLED"
                                  ? "border-rose-500 bg-rose-50 text-rose-700 ring-2 ring-rose-500/20 dark:border-rose-400 dark:bg-rose-500/10 dark:text-rose-300"
                                  : "border-indigo-500 bg-indigo-50 text-indigo-700 ring-2 ring-indigo-500/20 dark:border-indigo-400 dark:bg-indigo-500/10 dark:text-indigo-300"
                                : "border-slate-200 text-slate-500 hover:border-slate-300 hover:text-slate-700 dark:border-white/15 dark:bg-white/5 dark:text-slate-300 dark:hover:border-white/25 dark:hover:bg-white/10 dark:hover:text-slate-100"
                            }`}
                          >
                            {k.label}
                          </button>
                        ))}
                      </div>
                      {targetStatus && statusHint && (
                        <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                          {statusHint}
                        </p>
                      )}
                      {needsClient && (
                        <div className="mt-3 space-y-2.5">
                          <LiveSuggestInput
                            endpoint="/clients/"
                            value={kindClient.phone}
                            onChange={(v) =>
                              setKindClient((c) => ({
                                ...c,
                                id: null,
                                phone: v,
                              }))
                            }
                            onPick={(s) =>
                              setKindClient({
                                id: s.id,
                                name: s.name,
                                phone: phoneDraft(s.phone),
                              })
                            }
                            pickValue={(s) => s.phone}
                            placeholder={PHONE_PLACEHOLDER}
                            inputCls={`${inputCls} uppercase`}
                            phone
                          />
                          <LiveSuggestInput
                            endpoint="/clients/"
                            value={kindClient.name}
                            onChange={(v) =>
                              setKindClient((c) => ({ ...c, name: v }))
                            }
                            onPick={(s) =>
                              setKindClient({
                                id: s.id,
                                name: s.name,
                                phone: phoneDraft(s.phone),
                              })
                            }
                            pickValue={(s) => s.name}
                            placeholder="CLIENT NAME"
                            inputCls={`${inputCls} uppercase`}
                          />
                        </div>
                      )}
                      <div className="mt-3 flex gap-2">
                        <Button
                          size="sm"
                          className="flex-1"
                          disabled={!changeReady}
                          onClick={() => setChangePrompt(true)}
                        >
                          Authorise &amp; change
                        </Button>
                        <Button
                          variant="secondary"
                          size="sm"
                          className="flex-1"
                          onClick={() => {
                            setKindOpen(false);
                            setTargetKind(null);
                            setTargetStatus(null);
                            setKindClient({
                              id: null,
                              name: "",
                              phone: "",
                            });
                          }}
                        >
                          Keep as is
                        </Button>
                      </div>
                    </Card>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setKindOpen(true)}
                      className="mx-auto flex items-center gap-1.5 text-xs font-semibold text-slate-400 transition-colors hover:text-indigo-500"
                    >
                      <ArrowLeftRight className="h-3.5 w-3.5" />
                      Change type or status
                    </button>
                  ))}

                {!sale.generated &&
                  !sale.is_cancelled &&
                  hasPerm(me, "can_void_receipts") &&
                  (confirmCancel ? (
                    <Card className="border-rose-200 p-4 dark:border-rose-500/20">
                      <p className="text-sm font-semibold text-rose-700 dark:text-rose-400">
                        Cancel this receipt?
                      </p>
                      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                        {Number(sale.amount_paid) > 0
                          ? `${fmtNum(sale.amount_paid)} already collected will be recorded as a return and deducted from the till. `
                          : "No payment was collected, so nothing is deducted. "}
                        Stock moved by this receipt is restored.
                      </p>
                      <div className="mt-3 flex gap-2">
                        <Button
                          variant="danger"
                          size="sm"
                          className="flex-1"
                          loading={cancelling}
                          onClick={cancel}
                        >
                          Confirm cancellation
                        </Button>
                        <Button
                          variant="secondary"
                          size="sm"
                          className="flex-1"
                          onClick={() => setConfirmCancel(false)}
                        >
                          Keep receipt
                        </Button>
                      </div>
                    </Card>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmCancel(true)}
                      className="mx-auto flex items-center gap-1.5 text-xs font-semibold text-slate-400 transition-colors hover:text-rose-500"
                    >
                      <Ban className="h-3.5 w-3.5" />
                      Cancel receipt
                    </button>
                  ))}
              </div>

              <CodePromptModal
                open={changePrompt}
                title={
                  targetStatus
                    ? "Authorise status change"
                    : "Authorise type change"
                }
                hint={
                  targetStatus
                    ? `Change ${sale.receipt_no} to ${STATUS_BADGE_LABELS[targetStatus] ?? targetStatus}. Enter the 6-digit code of an employee allowed to ${
                        targetStatus === "CONFIRMED"
                          ? "change receipt types"
                          : "void receipts"
                      }.`
                    : `Change ${sale.receipt_no} from ${sale.kind} to ${targetKind}. Enter the 6-digit code of an employee allowed to change receipt types.`
                }
                endpoint={
                  targetStatus
                    ? `/receipts/${saleId}/status/`
                    : `/receipts/${saleId}/kind/`
                }
                extraBody={
                  targetStatus
                    ? { status: targetStatus }
                    : {
                        kind: targetKind,
                        ...(needsClient
                          ? {
                              client: kindClient.id
                                ? { id: kindClient.id }
                                : {
                                    name: kindClient.name,
                                    phone: kindClient.phone,
                                  },
                            }
                          : {}),
                      }
                }
                submitLabel={
                  targetStatus ? "Change status" : "Change type"
                }
                onClose={() => setChangePrompt(false)}
                onDone={(updated) => {
                  setChangePrompt(false);
                  const refund = paid > 0;
                  const from = targetStatus
                    ? STATUS_BADGE_LABELS[curStatus]
                    : sale.kind;
                  applySale(updated);
                  onChanged?.();
                  if (targetStatus === "PENDING") {
                    toast.success(
                      refund
                        ? `Receipt reverted to pending — ${fmtNum(
                            paid
                          )} returned.`
                        : "Receipt reverted to pending."
                    );
                  } else if (targetStatus === "CANCELLED") {
                    toast.success(
                      refund
                        ? `Receipt cancelled — ${fmtNum(paid)} returned.`
                        : "Receipt cancelled."
                    );
                  } else if (targetStatus === "CONFIRMED") {
                    toast.success(
                      `Receipt confirmed by ${
                        updated.confirmed_by_name ?? "an authorised employee"
                      }.`
                    );
                  } else {
                    toast.success(
                      `Receipt changed from ${from} to ${updated.kind}.`
                    );
                  }
                }}
              />
            </>
          ) : null}
        </div>
      </div>
    </div>,
    document.body
  );
}
