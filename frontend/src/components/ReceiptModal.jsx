import { Ban, Printer } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import {
  DEFAULT_POS_SETTINGS,
  RECEIPT_COPIES,
  receiptCopiesOf,
} from "../lib/posSettings";
import Barcode from "./Barcode";
import CodePromptModal from "./CodePromptModal";
import { Button } from "./ui";

const fmtMoney = (v) =>
  Number(v).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const fmtNum = (v) =>
  Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 });

export const KIND_TITLES = {
  SALE: "SALES RECEIPT",
  CREDIT: "CREDIT SALE",
  QUOTATION: "QUOTATION",
  GIFT: "GIFT VOUCHER",
};

const COPY_LABELS = Object.fromEntries(RECEIPT_COPIES);

function ReceiptCopy({ sale, branch, rc, copy, label, reprinted, payThrough }) {
  // The staff copy is a compact item slip: no amounts, scaled down.
  const minimal = copy === "staff";
  const paid = Number(sale.amount_paid ?? 0);
  const balance = Number(sale.balance ?? sale.total);
  const dashed = "border-t border-dashed border-slate-300";
  return (
    <div style={minimal ? { zoom: 0.8 } : undefined}>
      {reprinted && (
        <p className="pb-2 text-center text-sm font-bold tracking-[0.3em]">
          *** REPRINTED ***
        </p>
      )}
      {label && (
        <p className="pb-2 text-center text-xs font-bold tracking-[0.3em]">
          — {label} —
        </p>
      )}
      {sale.is_cancelled && (
        <p className="pb-2 text-center text-sm font-bold tracking-[0.3em] text-rose-600">
          *** CANCELLED ***
        </p>
      )}
      <div className="text-center">
        <p className="text-base font-bold uppercase tracking-wide">
          {branch?.name ?? "Branch"}
        </p>
        {branch?.location && rc.show_location && (
          <p className="text-xs uppercase">{branch.location}</p>
        )}
        {branch?.contact && rc.show_contact && (
          <p className="text-xs">{branch.contact}</p>
        )}
        {branch?.email && rc.show_email && (
          <p className="text-xs">{branch.email}</p>
        )}
      </div>
      <div className={`my-3 ${dashed}`} />
      <p className="text-center text-sm font-bold tracking-[0.2em]">
        {KIND_TITLES[sale.kind] ?? "RECEIPT"}
      </p>
      <div className={`my-3 ${dashed}`} />
      <div className="space-y-0.5 text-xs">
        <p>
          <span className="text-slate-500">No:</span>{" "}
          <span className="font-bold">{sale.receipt_no}</span>
        </p>
        <p>
          <span className="text-slate-500">Date:</span>{" "}
          {new Date(sale.created_at).toLocaleString()}
        </p>
        {sale.client_name && (
          <p>
            <span className="text-slate-500">Client:</span>{" "}
            {sale.client_name}
          </p>
        )}
        {sale.client_phone && (
          <p>
            <span className="text-slate-500">Phone:</span>{" "}
            {sale.client_phone}
          </p>
        )}
        {sale.is_cancelled && (
          <>
            <p>
              <span className="text-slate-500">Cancelled:</span>{" "}
              <span className="font-bold text-rose-600">
                {new Date(sale.cancelled_at).toLocaleString()}
              </span>
            </p>
            <p>
              <span className="text-slate-500">Cancelled by:</span>{" "}
              <span className="font-bold text-rose-600">
                {sale.cancelled_by_name ?? "—"}
              </span>
            </p>
          </>
        )}
        {sale.is_confirmed && (
          <p>
            <span className="text-slate-500">Confirmed:</span>{" "}
            <span className="font-bold text-emerald-600">
              {new Date(sale.confirmed_at).toLocaleString()}
              {sale.confirmed_by_name
                ? ` · ${sale.confirmed_by_name}`
                : ""}
            </span>
          </p>
        )}
      </div>
      <div className={`my-3 ${dashed}`} />
      <table className="w-full text-xs">
        <thead>
          <tr className="text-left uppercase text-slate-500">
            <th className="pb-1 font-semibold">Item</th>
            <th className="pb-1 text-right font-semibold">Qty</th>
            {!minimal && (
              <th className="pb-1 text-right font-semibold">Total</th>
            )}
          </tr>
        </thead>
        <tbody>
          {sale.lines.map((l) => (
            <tr key={l.id} className="align-top">
              <td className="py-1 pr-2">
                <p className="font-semibold">{l.item_name}</p>
                {!minimal && (
                  <p className="text-slate-500">
                    {fmtNum(l.qty)} {l.unit_of_measure} x{" "}
                    {fmtMoney(l.unit_price)}
                  </p>
                )}
                {l.serials?.length > 0 && (
                  <p className="text-slate-500">
                    S/N: {l.serials.join(", ")}
                  </p>
                )}
              </td>
              <td className="py-1 text-right tabular-nums">
                {fmtNum(l.qty)} {minimal ? l.unit_of_measure : ""}
              </td>
              {!minimal && (
                <td className="py-1 text-right font-semibold tabular-nums">
                  {fmtMoney(l.line_total)}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      <div className={`my-3 ${dashed}`} />
      {!minimal && (
        <>
          <div className="flex items-baseline justify-between">
            <span className="text-sm font-bold">TOTAL</span>
            <span className="text-base font-bold tabular-nums">
              {fmtMoney(sale.total)}
            </span>
          </div>
          {paid > 0 && (
            <div className="mt-1 space-y-0.5 text-xs">
              <div className="flex items-baseline justify-between">
                <span className="font-semibold text-slate-500">PAID</span>
                <span className="font-bold tabular-nums">
                  {fmtMoney(sale.amount_paid)}
                </span>
              </div>
              <div className="flex items-baseline justify-between">
                <span className="font-semibold text-slate-500">BALANCE</span>
                <span className="font-bold tabular-nums">
                  {fmtMoney(sale.balance)}
                </span>
              </div>
            </div>
          )}
          <div className={`my-3 ${dashed}`} />
        </>
      )}
      <div className="space-y-0.5 text-center text-xs">
        {sale.served_by_name && rc.show_served_by && (
          <p>Served by: {sale.served_by_name}</p>
        )}
        {sale.kind === "QUOTATION" && (
          <p className="font-semibold">
            * This is a quotation, not an invoice *
          </p>
        )}
        {!minimal &&
          sale.kind === "CREDIT" &&
          !sale.is_cancelled &&
          (balance > 0 ? (
            <p className="font-semibold">
              * Goods taken on credit — payment pending *
            </p>
          ) : (
            <p className="font-semibold">* Credit paid in full *</p>
          ))}
        {!minimal &&
          balance > 0 &&
          !sale.is_cancelled &&
          payThrough.length > 0 && (
            <div className="pt-1">
              <p className="font-semibold">Pay through:</p>
              {payThrough.map((line) => (
                <p key={line}>{line}</p>
              ))}
            </div>
          )}
        {!minimal && rc.qr_enabled && rc.website && (
          <div className="pt-2">
            <QRCodeSVG
              value={rc.website}
              size={72}
              className="mx-auto block"
            />
            <p className="mt-1 break-all text-[10px] text-slate-500">
              {rc.website}
            </p>
          </div>
        )}
        {rc.barcode_enabled && sale.verification_code && (
          <div className="pt-2">
            <Barcode value={sale.verification_code} height={36} />
            <p className="mt-1 text-[10px] font-bold tracking-[0.2em] text-slate-500">
              SCAN TO CONFIRM · {sale.receipt_no}
            </p>
          </div>
        )}
        {rc.footer && <p className="pt-1 font-semibold">{rc.footer}</p>}
      </div>
    </div>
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
  settings,
  onPrint = null,
  payThrough = [],
  paper = "80",
}) {
  const [confirmCancel, setConfirmCancel] = useState(false);
  const rc = { ...DEFAULT_POS_SETTINGS.receipt, ...(settings ?? {}) };
  const doPrint = onPrint ?? (() => window.print());

  useEffect(() => {
    if (!sale || !autoPrint) return;
    const t = setTimeout(() => doPrint(), 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sale, autoPrint]);

  useEffect(() => {
    setConfirmCancel(false);
  }, [sale?.id]);

  if (!sale) return null;

  const copies = receiptCopiesOf(rc);
  const paid = Number(sale.amount_paid ?? 0);

  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-4">
      <div
        className="absolute inset-0 bg-slate-950/60 backdrop-blur-sm"
        onClick={onClose}
      />
      <div className="relative w-full max-w-sm animate-menu-pop">
        <div
          id="pos-receipt"
          className={`scroll-slim max-h-[80vh] overflow-y-auto rounded-lg bg-white px-6 py-6 font-mono text-[13px] leading-relaxed text-slate-800 shadow-2xl ${
            paper === "58" ? "receipt-58" : ""
          }`}
        >
          {copies.map((copy, i) => (
            <div key={copy}>
              {i > 0 && (
                <div className="my-4 border-t-2 border-dashed border-slate-300" />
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
        </div>
        <div className="mt-3 space-y-2.5">
          <div className="flex gap-2.5">
            <Button className="flex-1" onClick={doPrint}>
              <Printer className="h-4 w-4" />
              {printLabel}
            </Button>
            <Button variant="secondary" className="flex-1" onClick={onClose}>
              {closeLabel}
            </Button>
          </div>
          {onCancelled && !sale.is_cancelled && (
            <button
              type="button"
              onClick={() => setConfirmCancel(true)}
              className="mx-auto flex items-center gap-1.5 text-xs font-semibold text-slate-400 transition-colors hover:text-rose-500"
            >
              <Ban className="h-3.5 w-3.5" />
              Cancel receipt
            </button>
          )}
        </div>
      </div>
      <CodePromptModal
        open={confirmCancel}
        title="Cancel receipt"
        hint={`This cancels ${sale.receipt_no} without deleting it — stock moved by it is restored${
          paid > 0
            ? ` and ${fmtNum(paid)} already collected is recorded as a return`
            : ""
        }. Enter your 6-digit code to authorise.`}
        endpoint={`/branches/${sale.branch}/sales/${sale.id}/cancel/`}
        token={cancelToken}
        submitLabel="Confirm cancellation"
        onClose={() => setConfirmCancel(false)}
        onDone={(updated) => {
          setConfirmCancel(false);
          onCancelled?.(updated);
        }}
      />
    </div>,
    document.body
  );
}
