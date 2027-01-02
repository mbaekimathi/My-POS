import { Ban, Printer, ScanBarcode, Vault } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { qtyInput } from "../lib/num";
import {
  DEFAULT_POS_SETTINGS,
  RECEIPT_COPIES,
  posSettingsOf,
  receiptCopiesOf,
  receiptPaperClass,
  tillRequired,
} from "../lib/posSettings";
import { receiptLabel } from "../lib/receiptNo";
import { printReceipt } from "../lib/printer";
import { warmReceiptPdfLibs } from "../lib/receiptPdf";
import { PAYABLE_KINDS, receiptTitle } from "./receiptMeta";
import CodePromptModal from "./CodePromptModal";
import PaymentForm from "./PaymentForm";
import SerialPickModal from "./SerialPickModal";
import { Button, Card } from "./ui";

const fmtMoney = (v) =>
  Number(v).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const fmtNum = (v) =>
  Number(v).toLocaleString(undefined, { maximumFractionDigits: 6 });

const COPY_LABELS = Object.fromEntries(RECEIPT_COPIES);

function ReceiptCopy({ sale, branch, rc, copy, label, reprinted, payThrough }) {
  // The staff copy is a compact item slip: no line prices, scaled down.
  // It still carries the sale's total once the bill is titled — only an
  // unpaid "INVOICE TO PAY" staff slip keeps every amount off.
  const minimal = copy === "staff";
  const staffAmount = minimal && receiptTitle(sale) !== "INVOICE TO PAY";
  const paid = Number(sale.amount_paid ?? 0);
  const balance = Number(sale.balance ?? sale.total);
  const taxRate = Number(sale.tax_rate ?? 0);
  const taxAmt = Number(sale.tax_amount ?? 0);
  const taxable = Number(sale.total ?? 0) - taxAmt;
  const hideMeta = Boolean(rc.barcode_enabled && sale.verification_code);
  const contact = [
    branch?.location && rc.show_location ? branch.location : null,
    branch?.contact && rc.show_contact ? branch.contact : null,
    branch?.email && rc.show_email ? branch.email : null,
  ].filter(Boolean);
  const metaLabel = "shrink-0 font-extrabold uppercase text-slate-900";
  const metaRow = "flex items-baseline justify-between gap-2";
  return (
    <div
      className="border-2 border-slate-900 p-2"
      style={minimal ? { zoom: 0.8 } : undefined}
    >
      {reprinted && (
        <p className="pb-1.5 text-center text-xs font-extrabold tracking-[0.3em]">
          *** REPRINTED ***
        </p>
      )}
      {label && (
        <p className="pb-1.5 text-center text-[12px] font-extrabold tracking-[0.3em]">
          — {label} —
        </p>
      )}
      {sale.is_cancelled && (
        <p className="pb-1.5 text-center text-xs font-extrabold tracking-[0.3em] text-rose-600">
          *** CANCELLED ***
        </p>
      )}
      {sale.pending_sync && (
        <p className="pb-1.5 text-center text-xs font-extrabold tracking-[0.3em] text-amber-600">
          *** PENDING SYNC ***
        </p>
      )}
      <div className="text-center">
        <p className="text-lg font-extrabold uppercase leading-tight tracking-wide">
          {branch?.name ?? "Branch"}
        </p>
        {contact.length > 0 && (
          <p className="mt-0.5 text-[12px] font-extrabold uppercase leading-snug">
            {contact.join(" · ")}
          </p>
        )}
      </div>
      <p className="mt-2 py-1 text-center text-[12px] font-extrabold uppercase tracking-[0.25em]">
        {receiptTitle(sale)}
      </p>
      <div className="mt-2 space-y-px text-[12px]">
        {!hideMeta && (
          <>
            <div className={metaRow}>
              <span className={metaLabel}>No</span>
              <span className="font-extrabold">{receiptLabel(sale)}</span>
            </div>
            <div className={metaRow}>
              <span className={metaLabel}>Date</span>
              <span className="font-extrabold">
                {new Date(sale.created_at).toLocaleString()}
              </span>
            </div>
          </>
        )}
        {(sale.client_name || sale.trade_party_name) && (
          <div className={metaRow}>
            <span className={metaLabel}>
              {sale.client_name ? "Client" : "Trader"}
            </span>
            <span className="font-extrabold">
              {sale.client_name || sale.trade_party_name}
            </span>
          </div>
        )}
        {sale.client_phone && (
          <div className={metaRow}>
            <span className={metaLabel}>Phone</span>
            <span className="font-extrabold">{sale.client_phone}</span>
          </div>
        )}
        {sale.is_cancelled && (
          <>
            <div className={metaRow}>
              <span className="shrink-0 font-extrabold uppercase text-rose-500">
                Cancelled
              </span>
              <span className="font-extrabold text-rose-600">
                {new Date(sale.cancelled_at).toLocaleString()}
              </span>
            </div>
            <div className={metaRow}>
              <span className="shrink-0 font-extrabold uppercase text-rose-500">
                By
              </span>
              <span className="font-extrabold text-rose-600">
                {sale.cancelled_by_name ?? "—"}
              </span>
            </div>
          </>
        )}
        {sale.is_confirmed && (
          <div className={metaRow}>
            <span className="shrink-0 font-extrabold uppercase text-emerald-600">
              Confirmed
            </span>
            <span className="font-extrabold text-emerald-600">
              {new Date(sale.confirmed_at).toLocaleString()}
              {sale.confirmed_by_name ? ` · ${sale.confirmed_by_name}` : ""}
            </span>
          </div>
        )}
      </div>
      <table className="mt-2 w-full text-[12px]">
        <thead>
          <tr className="border-b-2 border-slate-900 text-left uppercase">
            <th className="py-0.5 font-extrabold">Item</th>
            {!minimal && (
              <th className="py-0.5 text-right font-extrabold">Total</th>
            )}
          </tr>
        </thead>
        <tbody>
          {(sale.lines ?? []).map((l) => (
            <tr
              key={l.id}
              className="border-b border-slate-700 align-top"
            >
              <td className="py-1 pr-1.5">
                <p className="font-extrabold leading-tight">{l.item_name}</p>
                <p className="font-extrabold text-slate-900">
                  {fmtNum(l.qty)} {l.unit_of_measure}
                  {!minimal && ` x ${fmtMoney(l.unit_price)}`}
                </p>
                {l.serials?.length > 0 && (
                  <p className="font-extrabold text-slate-900">
                    S/N: {l.serials.join(", ")}
                  </p>
                )}
              </td>
              {!minimal && (
                <td className="py-1 text-right font-extrabold tabular-nums">
                  {fmtMoney(l.line_total)}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      {!minimal ? (
        <div className="mt-1.5 border-t-2 border-slate-900 pt-1">
          <div className="flex items-baseline justify-between">
            <span className="text-[13px] font-extrabold uppercase tracking-widest">
              Total
            </span>
            <span className="text-lg font-extrabold tabular-nums">
              {fmtMoney(sale.total)}
            </span>
          </div>
          {sale.tax_applied && taxRate > 0 && (
            <div className="mt-0.5 space-y-px text-[12px]">
              <div className="flex items-baseline justify-between">
                <span className="font-extrabold uppercase text-slate-900">
                  Taxable
                </span>
                <span className="font-extrabold tabular-nums">
                  {fmtMoney(taxable)}
                </span>
              </div>
              <div className="flex items-baseline justify-between">
                <span className="font-extrabold uppercase text-slate-900">
                  VAT {fmtNum(taxRate)}%
                </span>
                <span className="font-extrabold tabular-nums">
                  {fmtMoney(taxAmt)}
                </span>
              </div>
            </div>
          )}
          {paid > 0 && (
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
      ) : staffAmount ? (
        <div className="mt-1.5 border-t-2 border-slate-900 pt-1">
          <div className="flex items-baseline justify-between">
            <span className="text-[13px] font-extrabold uppercase tracking-widest">
              Total
            </span>
            <span className="text-lg font-extrabold tabular-nums">
              {fmtMoney(sale.total)}
            </span>
          </div>
        </div>
      ) : (
        <div className="my-2 border-t border-dashed border-slate-700" />
      )}
      <div className="mt-2 space-y-0.5 text-center text-[12px]">
        {sale.served_by_name && rc.show_served_by && (
          <p className="font-extrabold">
            Served by: {sale.served_by_name}
          </p>
        )}
        {sale.kind === "QUOTATION" && (
          <p className="font-extrabold">* This is a quotation, not an invoice *</p>
        )}
        {!minimal &&
          sale.kind === "CREDIT" &&
          !sale.is_cancelled &&
          (balance > 0 ? (
            <p className="font-extrabold">
              * Goods taken on credit — payment pending *
            </p>
          ) : (
            <p className="font-extrabold">* Credit paid in full *</p>
          ))}
        {!minimal &&
          rc.show_payment_methods !== false &&
          !sale.is_cancelled &&
          sale.kind !== "GIFT" &&
          payThrough.length > 0 && (
            <div className="pt-1">
              <p className="font-extrabold">
                {balance > 0 ? "Pay through:" : "Payment methods:"}
              </p>
              {payThrough.map((line) => (
                <p key={line} className="font-extrabold">
                  {line}
                </p>
              ))}
            </div>
          )}
        {!minimal && rc.qr_enabled && rc.website && (
          <div className="pt-1.5">
            <QRCodeSVG
              value={rc.website}
              size={64}
              className="mx-auto block"
            />
            <p className="mt-1 break-all text-[12px] font-extrabold text-slate-900">
              {rc.website}
            </p>
          </div>
        )}
        {rc.barcode_enabled && sale.verification_code && (
          <div className="pt-1.5">
            <QRCodeSVG
              value={`${window.location.origin}/verify/${sale.verification_code}`}
              size={80}
              className="mx-auto block"
            />
          </div>
        )}
        {rc.footer && <p className="pt-0.5 font-extrabold">{rc.footer}</p>}
      </div>
    </div>
  );
}

// Delivery note — the extra slip appended after the receipt copies
// when the sale is dispatched: client details, destination and rider
// for the road, items without prices, the balance to collect on
// drop-off, and a received-by signature block.
function DeliveryCopy({ sale, delivery, branch, rc }) {
  const paid = Number(sale.amount_paid ?? 0);
  const balance = Number(sale.balance ?? sale.total);
  const contact = [
    branch?.location && rc.show_location ? branch.location : null,
    branch?.contact && rc.show_contact ? branch.contact : null,
    branch?.email && rc.show_email ? branch.email : null,
  ].filter(Boolean);
  const metaLabel = "shrink-0 font-extrabold uppercase text-slate-900";
  const metaRow = "flex items-baseline justify-between gap-2";
  return (
    <div className="border-2 border-slate-900 p-2">
      <div className="text-center">
        <p className="text-lg font-extrabold uppercase leading-tight tracking-wide">
          {branch?.name ?? "Branch"}
        </p>
        {contact.length > 0 && (
          <p className="mt-0.5 text-[12px] font-extrabold uppercase leading-snug">
            {contact.join(" · ")}
          </p>
        )}
      </div>
      <p className="mt-2 py-1 text-center text-[12px] font-extrabold uppercase tracking-[0.25em]">
        Delivery note
      </p>
      <div className="mt-2 space-y-px text-[12px]">
        <div className={metaRow}>
          <span className={metaLabel}>No</span>
          <span className="font-extrabold">{receiptLabel(sale)}</span>
        </div>
        <div className={metaRow}>
          <span className={metaLabel}>Date</span>
          <span className="font-extrabold">
            {new Date(sale.created_at).toLocaleString()}
          </span>
        </div>
        {(sale.client_name || sale.trade_party_name) && (
          <div className={metaRow}>
            <span className={metaLabel}>
              {sale.client_name ? "Client" : "Trader"}
            </span>
            <span className="font-extrabold">
              {sale.client_name || sale.trade_party_name}
            </span>
          </div>
        )}
        {sale.client_phone && (
          <div className={metaRow}>
            <span className={metaLabel}>Phone</span>
            <span className="font-extrabold">{sale.client_phone}</span>
          </div>
        )}
        <div className={metaRow}>
          <span className={metaLabel}>Rider</span>
          <span className="font-extrabold">
            {delivery.rider_name ?? "Any rider (unclaimed)"}
          </span>
        </div>
      </div>
      <div className="mt-1.5 rounded-md border border-slate-700 px-2 py-1.5 text-[12px]">
        <p className="font-extrabold uppercase text-slate-900">Deliver to</p>
        <p className="font-extrabold leading-snug">{delivery.address}</p>
        {delivery.note && (
          <p className="mt-0.5 font-extrabold text-slate-900">{delivery.note}</p>
        )}
      </div>
      <table className="mt-2 w-full text-[12px]">
        <thead>
          <tr className="border-b-2 border-slate-900 text-left uppercase">
            <th className="py-0.5 font-extrabold">Item</th>
          </tr>
        </thead>
        <tbody>
          {(sale.lines ?? []).map((l) => (
            <tr
              key={l.id}
              className="border-b border-slate-700 align-top"
            >
              <td className="py-1 pr-1.5">
                <p className="font-extrabold leading-tight">{l.item_name}</p>
                <p className="font-extrabold text-slate-900">
                  {fmtNum(l.qty)} {l.unit_of_measure}
                </p>
                {l.serials?.length > 0 && (
                  <p className="font-extrabold text-slate-900">
                    S/N: {l.serials.join(", ")}
                  </p>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-1.5 border-t-2 border-slate-900 pt-1 text-[12px]">
        <div className="flex items-baseline justify-between">
          <span className="font-extrabold uppercase text-slate-900">Total</span>
          <span className="font-extrabold tabular-nums">
            {fmtMoney(sale.total)}
          </span>
        </div>
        {paid > 0 && (
          <div className="flex items-baseline justify-between">
            <span className="font-extrabold uppercase text-slate-900">Paid</span>
            <span className="font-extrabold tabular-nums">
              {fmtMoney(sale.amount_paid)}
            </span>
          </div>
        )}
        {balance > 0 && (
          <div className="mt-0.5 flex items-baseline justify-between">
            <span className="text-[13px] font-extrabold uppercase tracking-widest">
              Collect
            </span>
            <span className="text-base font-extrabold tabular-nums">
              {fmtMoney(balance)}
            </span>
          </div>
        )}
      </div>
      <div className="mt-4 space-y-2 text-[12px] font-extrabold">
        <p>Received by: ____________________________</p>
        <p>Sign: ______________ Date: ______________</p>
      </div>
    </div>
  );
}

// All enabled copies of a receipt (customer/cashier/staff) — the inner
// content of #pos-receipt, shared by the modal and the hidden
// direct-print view on the POS. A dispatched sale gets one extra copy:
// the delivery note.
export function ReceiptCopies({
  sale,
  branch,
  rc,
  reprinted = false,
  payThrough = [],
}) {
  const copies = receiptCopiesOf(rc);
  return (
    <>
      {copies.map((copy, i) => (
        <div key={copy} className="receipt-copy">
          {i > 0 && (
            <div className="my-1.5 border-t-2 border-dashed border-slate-700" />
          )}
          <ReceiptCopy
            sale={sale}
            branch={branch}
            rc={rc}
            copy={copy}
            label={copies.length > 1 ? COPY_LABELS[copy] : null}
            reprinted={reprinted}
            payThrough={payThrough}
          />
        </div>
      ))}
      {sale.delivery?.address && (
        <div className="receipt-copy">
          <div className="my-1.5 border-t-2 border-dashed border-slate-700" />
          <DeliveryCopy
            sale={sale}
            delivery={sale.delivery}
            branch={branch}
            rc={rc}
          />
        </div>
      )}
    </>
  );
}

export default function ReceiptModal({
  sale,
  branch,
  onClose,
  reprinted = false,
  autoPrint = true,
  printLabel = "Print",
  closeLabel = "New sale",
  onCancelled = null,
  cancelToken,
  onPaid = null,
  payToken,
  onRefresh = null,
  settings,
  onPrint = null,
  printEndpoint = null,
  printToken,
  payThrough = [],
  paper = "80",
}) {
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [returnSel, setReturnSel] = useState({});
  const [returnQty, setReturnQty] = useState(null);
  const [returnSerials, setReturnSerials] = useState({});
  const [serialFor, setSerialFor] = useState(null);
  const [pendingPayments, setPendingPayments] = useState(null);
  const [authPrint, setAuthPrint] = useState(false);
  const rc = { ...DEFAULT_POS_SETTINGS.receipt, ...(settings ?? {}) };
  const doPrint = onPrint ?? printReceipt;
  const printAndClose = () =>
    Promise.resolve()
      .then(() => doPrint())
      .finally(() => onClose?.());
  // Reprints are gated server-side — a 6-digit code of a user allowed
  // to reprint is POSTed to printEndpoint before anything prints.
  const requestPrint = () => {
    if (printEndpoint) setAuthPrint(true);
    else printAndClose();
  };

  // Preload the PDF-print libraries while the receipt is on screen so
  // printing (auto or button) opens the dialog without a chunk-download
  // delay.
  useEffect(() => {
    if (sale) warmReceiptPdfLibs();
  }, [sale]);

  useEffect(() => {
    if (!sale || !autoPrint) return;
    const t = setTimeout(printAndClose, 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sale, autoPrint]);

  useEffect(() => {
    setConfirmCancel(false);
    setReturnSel({});
    setReturnQty(null);
    setReturnSerials({});
    setSerialFor(null);
    setPendingPayments(null);
    setAuthPrint(false);
  }, [sale?.id]);

  // Per-branch POS settings feed the payment-method grid — a branchless
  // receipt falls back to the bundled defaults.
  const payCfg = posSettingsOf(branch ?? { settings: {} });

  if (!sale) return null;

  const paid = Number(sale.amount_paid ?? 0);
  const balance = Number(sale.balance ?? 0);
  const payCard =
    onPaid &&
    PAYABLE_KINDS.has(sale.kind) &&
    balance > 0 &&
    !sale.is_cancelled;
  // Per-line pick + qty marked for return — each line starts ticked at
  // its full qty, so confirming untouched is the plain full cancel;
  // untick a line to keep it sold, or lower the qty to keep part of
  // it. Serial-tracked lines return by scanned serial instead — the
  // scanned count is the qty, and the serials go with the request so
  // the backend can match them against what the receipt sold.
  const hasSerialLines = (sale.lines ?? []).some(
    (l) => l.serials?.length
  );
  const lineReturnQty = (l) =>
    l.serials?.length
      ? (returnSerials[l.id] ?? []).length
      : Number(returnQty?.[l.id] ?? l.qty);
  const cancelItems =
    returnQty === null
      ? []
      : (sale.lines ?? [])
          .filter((l) => returnSel[l.id] ?? true)
          .map((l) => ({
            line: l.id,
            qty: lineReturnQty(l),
            ...(l.serials?.length
              ? { serials: returnSerials[l.id] ?? [] }
              : {}),
          }))
          .filter((i) => i.qty > 0);
  const cancelAll =
    returnQty !== null &&
    (sale.lines ?? []).every(
      (l) => (returnSel[l.id] ?? true) && lineReturnQty(l) >= Number(l.qty)
    );

  return createPortal(
    <div className="fixed inset-x-0 top-0 z-[70] flex h-dvh items-center justify-center p-4">
      <div
        className="absolute inset-0 bg-slate-950/60 backdrop-blur-sm"
        onClick={onClose}
      />
      <div className="relative w-full max-w-sm animate-menu-pop">
        <div className="scroll-slim flex max-h-[94dvh] flex-col overflow-y-auto">
          {/* Same "Confirm payment" card as the accounts receipt modal —
              the shared PaymentForm posts the payments through the
              code prompt (the branch token stands in for the staff
              session, so the 6-digit code names the authoriser). */}
          {payCard && (
            <Card className="mb-3 shrink-0 p-4">
              <h3 className="font-display text-sm font-semibold">
                Confirm payment
              </h3>
              {sale.till_open === false && tillRequired(payCfg) ? (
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
                      {onRefresh && (
                        <div className="mt-2.5 flex items-center gap-2">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={onRefresh}
                          >
                            Recheck
                          </Button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              ) : (
                <PaymentForm
                  sale={sale}
                  bcfg={payCfg}
                  onSubmit={setPendingPayments}
                />
              )}
            </Card>
          )}
          {returnQty !== null && (
            <Card className="mb-3 shrink-0 border-rose-200 p-4 dark:border-rose-500/20">
              <h3 className="font-display text-sm font-semibold text-rose-700 dark:text-rose-400">
                Cancel receipt
              </h3>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Tick the items to take back — untick a line to keep it
                sold, or lower a qty to keep part of it.
                {hasSerialLines &&
                  " Serial-tracked items return by the serial numbers you scan."}
              </p>
              <div className="mt-2.5 space-y-1.5">
                {(sale.lines ?? []).map((l) => {
                  const on = returnSel[l.id] ?? true;
                  return (
                    <div
                      key={l.id}
                      className="flex items-center gap-2 text-xs"
                    >
                      <input
                        type="checkbox"
                        checked={on}
                        onChange={(e) =>
                          setReturnSel((m) => ({
                            ...m,
                            [l.id]: e.target.checked,
                          }))
                        }
                        aria-label={`Cancel ${l.item_name}`}
                        className="h-3.5 w-3.5 shrink-0 accent-rose-500"
                      />
                      <span
                        className={`min-w-0 flex-1 truncate font-semibold ${
                          on
                            ? "text-slate-700 dark:text-slate-300"
                            : "text-slate-400 line-through dark:text-slate-600"
                        }`}
                      >
                        {l.item_name}
                      </span>
                      {l.serials?.length ? (
                        <button
                          type="button"
                          disabled={!on}
                          title="Scan the serial numbers being returned"
                          onClick={() =>
                            setSerialFor({
                              lineId: l.id,
                              name: l.item_name,
                              unit_of_measure: l.unit_of_measure,
                              category: { name: receiptLabel(sale) },
                              serials: l.serials,
                              available_serials: l.serials,
                              section: "RETURN",
                            })
                          }
                          className="flex w-20 shrink-0 items-center justify-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50/60 px-2 py-1 text-xs font-bold tabular-nums text-indigo-600 transition-colors hover:border-indigo-400 disabled:opacity-40 dark:border-indigo-400/30 dark:bg-indigo-500/10 dark:text-indigo-300 dark:hover:border-indigo-400/60"
                        >
                          <ScanBarcode className="h-3.5 w-3.5" />
                          {(returnSerials[l.id] ?? []).length}/
                          {l.serials.length}
                        </button>
                      ) : (
                        <>
                          <input
                            type="number"
                            min="0"
                            max={Number(l.qty)}
                            step="any"
                            disabled={!on}
                            value={returnQty[l.id] ?? qtyInput(l.qty)}
                            onChange={(e) =>
                              setReturnQty((m) => ({
                                ...m,
                                [l.id]: e.target.value,
                              }))
                            }
                            className="w-16 shrink-0 rounded-lg border border-slate-200 bg-white px-2 py-1 text-right text-xs font-bold tabular-nums text-slate-900 focus:border-rose-400 focus:outline-none disabled:opacity-40 dark:border-white/10 dark:bg-white/5 dark:text-slate-100"
                          />
                          <span className="shrink-0 tabular-nums text-slate-400">
                            of {fmtNum(l.qty)}
                          </span>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
              <div className="mt-3 flex gap-2">
                <Button
                  variant="danger"
                  size="sm"
                  className="flex-1"
                  disabled={cancelItems.length === 0}
                  onClick={() => setConfirmCancel(true)}
                >
                  {cancelAll ? "Continue" : "Return items"}
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  className="flex-1"
                  onClick={() => setReturnQty(null)}
                >
                  Keep receipt
                </Button>
              </div>
            </Card>
          )}
          <div
            id="pos-receipt"
            className={`scroll-slim min-h-0 shrink overflow-y-auto rounded-lg bg-white px-5 py-5 font-sans text-[13px] leading-snug text-slate-900 shadow-2xl ${receiptPaperClass(
              paper
            )}`}
          >
            <ReceiptCopies
              sale={sale}
              branch={branch}
              rc={rc}
              reprinted={reprinted}
              payThrough={payThrough}
            />
          </div>
          <div className="mt-3 shrink-0 space-y-2.5">
            <div className="flex gap-2.5">
              <Button className="flex-1" onClick={requestPrint}>
                <Printer className="h-4 w-4" />
                {printLabel}
              </Button>
              <Button
                variant="secondary"
                className="flex-1"
                onClick={onClose}
              >
                {closeLabel}
              </Button>
            </div>
            {onCancelled && !sale.is_cancelled && returnQty === null && (
              <button
                type="button"
                onClick={() =>
                  sale.lines?.length
                    ? setReturnQty({})
                    : setConfirmCancel(true)
                }
                className="mx-auto flex items-center gap-1.5 text-xs font-semibold text-slate-400 transition-colors hover:text-rose-500"
              >
                <Ban className="h-3.5 w-3.5" />
                Cancel receipt
              </button>
            )}
          </div>
        </div>
      </div>
      <CodePromptModal
        open={authPrint}
        title="Authorise reprint"
        hint={`Reprinting ${receiptLabel(sale)} needs the 6-digit code of an employee allowed to reprint receipts.`}
        endpoint={printEndpoint}
        token={printToken}
        submitLabel="Authorise & reprint"
        onClose={() => setAuthPrint(false)}
        onDone={() => {
          setAuthPrint(false);
          printAndClose();
        }}
      />
      <CodePromptModal
        open={!!pendingPayments}
        title="Authorise payment"
        hint={`Recording a payment on ${receiptLabel(sale)} needs the 6-digit code of an employee allowed to record payments.`}
        endpoint={`/branches/${sale.branch}/sales/${sale.id}/`}
        token={payToken}
        extraBody={
          pendingPayments ? { payments: pendingPayments } : undefined
        }
        submitLabel="Record payment"
        onClose={() => setPendingPayments(null)}
        onDone={(updated) => {
          setPendingPayments(null);
          onPaid?.(updated);
        }}
      />
      <CodePromptModal
        open={confirmCancel}
        title="Cancel receipt"
        hint={`This cancels ${receiptLabel(sale)} without deleting it — stock moved by it is restored${
          paid > 0
            ? ` and ${fmtNum(paid)} already collected is recorded as a return`
            : ""
        }. Enter the 6-digit code of a user allowed to void receipts.`}
        endpoint={`/branches/${sale.branch}/sales/${sale.id}/cancel/`}
        token={cancelToken}
        extraBody={
          returnQty === null || (cancelAll && !hasSerialLines)
            ? undefined
            : { items: cancelItems }
        }
        submitLabel="Confirm cancellation"
        onClose={() => setConfirmCancel(false)}
        onDone={(updated) => {
          setConfirmCancel(false);
          setReturnQty(null);
          setReturnSerials({});
          setSerialFor(null);
          onCancelled?.(updated);
        }}
      />
      <SerialPickModal
        open={!!serialFor}
        mode="out"
        title="RETURN"
        item={serialFor}
        serials={serialFor ? returnSerials[serialFor.lineId] ?? [] : []}
        onChange={(v) =>
          setReturnSerials((m) => ({ ...m, [serialFor.lineId]: v }))
        }
        onClose={() => setSerialFor(null)}
        zClass="z-[75]"
        poolLabel="Sold on this receipt — tap to return"
        invalidSerialMsg={(s) => `"${s}" was not sold on this receipt.`}
      />
    </div>,
    document.body
  );
}
