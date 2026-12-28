import { Printer } from "lucide-react";
import { useEffect } from "react";
import { createPortal } from "react-dom";
import { PAYMENT_METHOD_MODES } from "../lib/posSettings";
import { printReceipt } from "../lib/printer";
import { warmReceiptPdfLibs } from "../lib/receiptPdf";
import { Button } from "./ui";

const fmtMoney = (v) =>
  Number(v).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const fmtNum = (v) =>
  Number(v).toLocaleString(undefined, { maximumFractionDigits: 6 });

const MODE_LABELS = Object.fromEntries(PAYMENT_METHOD_MODES);

// Normalise the stock-movement rows a stock-in POST returns into the
// document both the on-screen receipt and the thermal ticket render.
// `header` is the issuing letterhead ({name, lines[]}), `store` the
// catalog scope label ("Main store" or a branch name).
export function buildSupplierDoc(rows, { header, store } = {}) {
  const list = rows ?? [];
  const first = list[0] ?? {};
  const items = list.map((m) => {
    const price = m.buying_price != null ? Number(m.buying_price) : null;
    return {
      name: m.item_name,
      qty: Number(m.qty),
      uom: m.unit_of_measure,
      price,
      lineTotal: price != null ? Number(m.qty) * price : null,
    };
  });
  const hasPrices = items.some((i) => i.price != null);
  const total = items.reduce((s, i) => s + (i.lineTotal ?? 0), 0);
  const paid = first.paid === true;
  const paidAmt = paid
    ? Number(first.payment_amount ?? total)
    : 0;
  return {
    no: `GRN-${String(first.id ?? 0).padStart(5, "0")}`,
    createdAt: first.created_at,
    header: header ?? { name: "", lines: [] },
    store,
    supplier: {
      name: first.supplier_name ?? "",
      contact: first.supplier_contact ?? "",
    },
    servedBy: first.created_by_name ?? "",
    paid,
    modeLabel: MODE_LABELS[first.payment_mode] ?? null,
    fromTill: first.paid_from_till === true,
    items,
    hasPrices,
    total,
    paidAmt,
    balance: Math.max(total - paidAmt, 0),
  };
}

// The supplier's document after a stock-in — paid deliveries print a
// SUPPLIER PAYMENT RECEIPT, unpaid ones a GOODS RECEIVED NOTE stamped
// PAYMENT PENDING, so a credit delivery can never pass for a settled
// bill. Rendered inside #pos-receipt so the shared PDF/print pipeline
// (receiptPdf.js → exact-height pages) handles printing.
function SupplierCopy({ doc }) {
  const metaLabel = "shrink-0 font-extrabold uppercase text-slate-900";
  const metaRow = "flex items-baseline justify-between gap-2";
  const headerLines = (doc.header?.lines ?? []).filter(Boolean);
  return (
    <div className="border-2 border-slate-900 p-2">
      {!doc.paid && (
        <p className="pb-1.5 text-center text-xs font-extrabold tracking-[0.3em] text-amber-600">
          *** PAYMENT PENDING ***
        </p>
      )}
      <div className="text-center">
        <p className="text-lg font-extrabold uppercase leading-tight tracking-wide">
          {doc.header?.name || "Main store"}
        </p>
        {headerLines.length > 0 && (
          <p className="mt-0.5 text-[12px] font-extrabold uppercase leading-snug">
            {headerLines.join(" · ")}
          </p>
        )}
      </div>
      <p className="mt-2 bg-slate-900 py-1 text-center text-[12px] font-extrabold uppercase tracking-[0.25em] text-white">
        {doc.paid ? "Supplier payment receipt" : "Goods received note"}
      </p>
      <div className="mt-2 space-y-px text-[12px]">
        <div className={metaRow}>
          <span className={metaLabel}>No</span>
          <span className="font-extrabold">{doc.no}</span>
        </div>
        <div className={metaRow}>
          <span className={metaLabel}>Date</span>
          <span className="font-extrabold">
            {doc.createdAt ? new Date(doc.createdAt).toLocaleString() : "—"}
          </span>
        </div>
        {doc.supplier.name && (
          <div className={metaRow}>
            <span className={metaLabel}>Supplier</span>
            <span className="font-extrabold">{doc.supplier.name}</span>
          </div>
        )}
        {doc.supplier.contact && (
          <div className={metaRow}>
            <span className={metaLabel}>Phone</span>
            <span className="font-extrabold">{doc.supplier.contact}</span>
          </div>
        )}
        {doc.store && (
          <div className={metaRow}>
            <span className={metaLabel}>Store</span>
            <span className="font-extrabold">{doc.store}</span>
          </div>
        )}
        {doc.servedBy && (
          <div className={metaRow}>
            <span className={metaLabel}>Received by</span>
            <span className="font-extrabold">{doc.servedBy}</span>
          </div>
        )}
      </div>
      <table className="mt-2 w-full text-[12px]">
        <thead>
          <tr className="border-b-2 border-slate-900 text-left uppercase">
            <th className="py-0.5 font-extrabold">Item</th>
            <th className="py-0.5 text-right font-extrabold">Qty</th>
            {doc.hasPrices && (
              <th className="py-0.5 text-right font-extrabold">Total</th>
            )}
          </tr>
        </thead>
        <tbody>
          {doc.items.map((l, i) => (
            <tr key={i} className="border-b border-slate-700 align-top">
              <td className="py-1 pr-1.5">
                <p className="font-extrabold leading-tight">{l.name}</p>
                {doc.hasPrices && (
                  <p className="font-extrabold text-slate-900">
                    {fmtNum(l.qty)} {l.uom} x{" "}
                    {l.price != null ? fmtMoney(l.price) : "—"}
                  </p>
                )}
              </td>
              <td className="py-1 text-right font-extrabold tabular-nums">
                {fmtNum(l.qty)} {doc.hasPrices ? "" : l.uom}
              </td>
              {doc.hasPrices && (
                <td className="py-1 text-right font-extrabold tabular-nums">
                  {l.lineTotal != null ? fmtMoney(l.lineTotal) : "—"}
                </td>
              )}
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
            {fmtMoney(doc.total)}
          </span>
        </div>
        {doc.paid ? (
          <div className="mt-0.5 space-y-px text-[12px]">
            <div className="flex items-baseline justify-between">
              <span className="font-extrabold uppercase text-emerald-700">
                Paid{doc.modeLabel ? ` — ${doc.modeLabel}` : ""}
              </span>
              <span className="font-extrabold tabular-nums text-emerald-700">
                {fmtMoney(doc.paidAmt)}
              </span>
            </div>
            {doc.fromTill && (
              <p className="font-extrabold text-slate-900">
                (Deducted from the till)
              </p>
            )}
            {doc.balance > 0 && (
              <div className="flex items-baseline justify-between">
                <span className="font-extrabold uppercase text-amber-700">
                  Balance
                </span>
                <span className="font-extrabold tabular-nums text-amber-700">
                  {fmtMoney(doc.balance)}
                </span>
              </div>
            )}
          </div>
        ) : (
          <div className="mt-0.5 flex items-baseline justify-between text-[12px]">
            <span className="font-extrabold uppercase text-amber-700">
              Balance due
            </span>
            <span className="font-extrabold tabular-nums text-amber-700">
              {fmtMoney(doc.total)}
            </span>
          </div>
        )}
      </div>
      <div className="mt-3 space-y-2 text-[12px] font-extrabold">
        <p>Delivered by: ______________ Sign: ____________</p>
        <p>Received by: ______________ Sign: ____________</p>
      </div>
      <p className="mt-2 text-center text-[12px] font-extrabold">
        {doc.paid
          ? "* Goods received & paid in full *"
          : "* Goods received on credit — payment pending *"}
      </p>
    </div>
  );
}

export default function SupplierReceiptModal({
  doc,
  paper = "80",
  autoPrint = true,
  onPrint = null,
  onClose,
}) {
  const doPrint = onPrint ?? printReceipt;

  useEffect(() => {
    if (doc) warmReceiptPdfLibs();
  }, [doc]);

  useEffect(() => {
    if (!doc || !autoPrint) return;
    const t = setTimeout(() => doPrint(), 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, autoPrint]);

  if (!doc) return null;

  return createPortal(
    <div className="fixed inset-x-0 top-0 z-[70] flex h-dvh items-center justify-center p-4">
      <div
        className="absolute inset-0 bg-slate-950/60 backdrop-blur-sm"
        onClick={onClose}
      />
      <div className="relative w-full max-w-sm animate-menu-pop">
        <div className="scroll-slim flex max-h-[94dvh] flex-col overflow-y-auto">
          <div
            id="pos-receipt"
            className={`scroll-slim min-h-0 shrink overflow-y-auto rounded-lg bg-white px-5 py-5 font-sans text-[13px] leading-snug text-slate-900 shadow-2xl ${
              paper === "58" ? "receipt-58" : ""
            }`}
          >
            <div className="receipt-copy">
              <SupplierCopy doc={doc} />
            </div>
          </div>
          <div className="mt-3 shrink-0">
            <div className="flex gap-2.5">
              <Button className="flex-1" onClick={() => doPrint()}>
                <Printer className="h-4 w-4" />
                Print
              </Button>
              <Button
                variant="secondary"
                className="flex-1"
                onClick={onClose}
              >
                Done
              </Button>
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
