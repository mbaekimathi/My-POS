import { Printer } from "lucide-react";
import { useEffect } from "react";
import { createPortal } from "react-dom";
import {
  PAYMENT_METHOD_MODES,
  receiptPaperClass,
} from "../lib/posSettings";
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

// Normalise a trade-in POST's StockMovement rows into the document
// both the on-screen receipt and the print pipeline render. `rows` is
// the endpoint's created list, `header` the company letterhead
// ({name, lines[]}), `balance` the est. stock value still held.
export function buildTradeReturnDoc(
  rows,
  { header, trader, store, balance = null } = {}
) {
  const list = rows ?? [];
  const first = list[0] ?? {};
  return {
    no: `TRN-${String(first.id ?? 0).padStart(5, "0")}`,
    kind: "TRADE_IN",
    createdAt: first.created_at,
    header: header ?? { name: "", lines: [] },
    store,
    trader: {
      name: first.trade_party_name ?? trader?.name ?? "",
      contact: first.trade_party_contact ?? trader?.contact ?? "",
    },
    servedBy: first.created_by_name ?? "",
    reason: first.reason ?? "",
    items: list.map((m) => ({
      name: m.item_name,
      qty: Number(m.qty),
      uom: m.unit_of_measure,
      serials: m.serials ?? [],
    })),
    totalQty: list.reduce((s, m) => s + Number(m.qty), 0),
    balance,
  };
}

// The payment POST's TradePayment — `lines` snapshots what the money
// covers so the receipt itemises it exactly as recorded.
export function buildTradePaymentDoc(
  payment,
  { header, trader, balance = null } = {}
) {
  const p = payment ?? {};
  const items = (p.lines ?? []).map((l) => ({
    name: l.item_name,
    qty: Number(l.qty),
    uom: l.unit_of_measure,
    price: l.unit_price != null ? Number(l.unit_price) : null,
    lineTotal: l.amount != null ? Number(l.amount) : null,
    serials: l.serials ?? [],
  }));
  return {
    // The converted sale's number when it was booked as a receipt —
    // TPY-xxxx only for unconverted general-till payments.
    no: p.receipt_no || `TPY-${String(p.id ?? 0).padStart(5, "0")}`,
    kind: "PAY",
    createdAt: p.created_at,
    header: header ?? { name: "", lines: [] },
    store: p.branch_name ?? "General till",
    trader: {
      name: p.trade_party_name ?? trader?.name ?? "",
      contact: trader?.contact ?? "",
    },
    servedBy: p.created_by_name ?? "",
    note: p.note ?? "",
    items,
    hasPrices: items.some((i) => i.price != null),
    total: Number(p.amount ?? 0),
    modeLabel: MODE_LABELS[p.mode] ?? p.mode,
    mpesaCode: p.mpesa_code ?? "",
    balance,
  };
}

function TradeCopy({ doc }) {
  const metaLabel = "shrink-0 font-extrabold uppercase text-slate-900";
  const metaRow = "flex items-baseline justify-between gap-2";
  const headerLines = (doc.header?.lines ?? []).filter(Boolean);
  const paying = doc.kind === "PAY";
  return (
    <div className="border-2 border-slate-900 p-2">
      <div className="text-center">
        <p className="text-lg font-extrabold uppercase leading-tight tracking-wide">
          {doc.header?.name || "MY-ACCOUNTANT"}
        </p>
        {headerLines.length > 0 && (
          <p className="mt-0.5 text-[12px] font-extrabold uppercase leading-snug">
            {headerLines.join(" · ")}
          </p>
        )}
      </div>
      <p className="mt-2 py-1 text-center text-[12px] font-extrabold uppercase tracking-[0.25em]">
        {paying ? "Trade payment receipt" : "Trade return receipt"}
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
        {doc.trader.name && (
          <div className={metaRow}>
            <span className={metaLabel}>Trader</span>
            <span className="font-extrabold">{doc.trader.name}</span>
          </div>
        )}
        {doc.trader.contact && (
          <div className={metaRow}>
            <span className={metaLabel}>Phone</span>
            <span className="font-extrabold">{doc.trader.contact}</span>
          </div>
        )}
        {doc.store && (
          <div className={metaRow}>
            <span className={metaLabel}>
              {paying ? "Paid into" : "Store"}
            </span>
            <span className="font-extrabold">{doc.store}</span>
          </div>
        )}
        {doc.servedBy && (
          <div className={metaRow}>
            <span className={metaLabel}>Recorded by</span>
            <span className="font-extrabold">{doc.servedBy}</span>
          </div>
        )}
        {(doc.reason || doc.note) && (
          <div className={metaRow}>
            <span className={metaLabel}>Note</span>
            <span className="font-extrabold">{doc.reason || doc.note}</span>
          </div>
        )}
      </div>
      <table className="mt-2 w-full text-[12px]">
        <thead>
          <tr className="border-b-2 border-slate-900 text-left uppercase">
            <th className="py-0.5 font-extrabold">Item</th>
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
                <p className="font-extrabold text-slate-900">
                  {fmtNum(l.qty)} {l.uom}
                  {doc.hasPrices &&
                    ` x ${l.price != null ? fmtMoney(l.price) : "—"}`}
                </p>
                {l.serials?.length > 0 && (
                  <p className="font-extrabold text-slate-900">
                    SN: {l.serials.join(", ")}
                  </p>
                )}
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
        {paying ? (
          <>
            <div className="flex items-baseline justify-between">
              <span className="text-[13px] font-extrabold uppercase tracking-widest">
                Total received
              </span>
              <span className="text-lg font-extrabold tabular-nums">
                {fmtMoney(doc.total)}
              </span>
            </div>
            <div className="mt-0.5 space-y-px text-[12px]">
              <div className="flex items-baseline justify-between">
                <span className="font-extrabold uppercase text-emerald-700">
                  Paid{doc.modeLabel ? ` — ${doc.modeLabel}` : ""}
                </span>
                <span className="font-extrabold tabular-nums text-emerald-700">
                  {fmtMoney(doc.total)}
                </span>
              </div>
              {doc.mpesaCode && (
                <p className="font-extrabold text-slate-900">
                  Ref: {doc.mpesaCode}
                </p>
              )}
              {doc.balance != null && doc.balance > 0 && (
                <div className="flex items-baseline justify-between">
                  <span className="font-extrabold uppercase text-amber-700">
                    Stock still held (est.)
                  </span>
                  <span className="font-extrabold tabular-nums text-amber-700">
                    {fmtMoney(doc.balance)}
                  </span>
                </div>
              )}
            </div>
          </>
        ) : (
          <>
            <div className="flex items-baseline justify-between">
              <span className="text-[13px] font-extrabold uppercase tracking-widest">
                Units returned
              </span>
              <span className="text-lg font-extrabold tabular-nums">
                {fmtNum(doc.totalQty)}
              </span>
            </div>
            {doc.balance != null && doc.balance > 0 && (
              <div className="mt-0.5 flex items-baseline justify-between text-[12px]">
                <span className="font-extrabold uppercase text-amber-700">
                  Stock still held (est.)
                </span>
                <span className="font-extrabold tabular-nums text-amber-700">
                  {fmtMoney(doc.balance)}
                </span>
              </div>
            )}
          </>
        )}
      </div>
      <div className="mt-3 space-y-2 text-[12px] font-extrabold">
        <p>
          {paying ? "Paid by" : "Returned by"}: ______________ Sign:
          ____________
        </p>
        <p>Received by: ______________ Sign: ____________</p>
      </div>
      <p className="mt-2 text-center text-[12px] font-extrabold">
        {paying
          ? "* Payment received into the till *"
          : "* Stock received back into store *"}
      </p>
    </div>
  );
}

export default function TradeReceiptModal({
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
            className={`scroll-slim min-h-0 shrink overflow-y-auto rounded-lg bg-white px-5 py-5 font-sans text-[13px] leading-snug text-slate-900 shadow-2xl ${receiptPaperClass(
              paper
            )}`}
          >
            <div className="receipt-copy">
              <TradeCopy doc={doc} />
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
