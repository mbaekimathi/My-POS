import { FileText } from "lucide-react";
import { useEffect, useState } from "react";
import { SALE_KINDS } from "../lib/posSettings";
import ModalShell from "./ModalShell";
import { Button } from "./ui";

// The till-session report's selectable blocks — the same sections the
// session page / print view / server-side PDF render, in page order.
// Keep in sync with TILL_REPORT_SECTIONS in backend/inventory/pdf.py.
export const TILL_REPORT_SECTIONS = [
  ["target", "Daily target"],
  ["flow", "Money flow"],
  ["pending", "Pending receipts (this till's)"],
  ["credits", "Credit receipts (this till's)"],
  ["gifts", "Gifts"],
  ["cancelled", "Cancelled receipts (returned)"],
  ["banking", "Banking"],
  ["stock_purchases", "Stock purchases — paid from the till"],
  ["items", "Items sold"],
  [
    "collected_credits",
    "Collected here for other tills (credit receipts)",
  ],
  [
    "collected_pending",
    "Collected here for other tills (pending receipts)",
  ],
  ["paid_later", "Paid later — this till's receipts"],
  ["store", "Store report — shelf"],
];

// Report sections bound to a transaction kind — hidden when every kind
// behind them is switched off in the till's POS settings (cart.kinds).
// Keep in sync with _TILL_SECTION_KINDS in backend/inventory/pdf.py.
export const TILL_SECTION_KINDS = {
  pending: ["SALE"],
  credits: ["CREDIT"],
  gifts: ["GIFT"],
  collected_credits: ["CREDIT"],
  collected_pending: ["SALE"],
  paid_later: ["SALE", "CREDIT"],
};

/** Section keys visible under a set of enabled transaction kinds —
 *  shared by the picker and the report page's ?sections= handling. */
export function visibleTillSections(kinds) {
  const on = kinds ?? SALE_KINDS;
  return TILL_REPORT_SECTIONS.map(([k]) => k).filter(
    (k) =>
      !TILL_SECTION_KINDS[k] ||
      TILL_SECTION_KINDS[k].some((kind) => on.includes(kind))
  );
}

// Print-only paper choices — "a4" is the default page; 80/58 switch the
// report to the mobile layout on a continuous roll-width slip.
export const TILL_REPORT_PAPERS = [
  ["a4", "A4", "Full page"],
  ["80", "80mm", "Thermal roll"],
  ["58", "58mm", "Thermal roll"],
];

const ACTIONS = {
  open: ["Open report", "Open", "Opens the printable report in a new tab"],
  share: ["Share report", "Share", "Shares the generated PDF"],
  pdf: ["Download report", "Download", "Downloads the generated PDF"],
  print: ["Print report", "Print", "Sends the report to a printer"],
  view: ["Report sections", "Apply", "Updates the report preview"],
};

/** Checkbox picker shown before every till-session report action —
 *  which sections to include (all checked by default) plus, for print /
 *  preview, the paper size. `onConfirm({sections, paper})` gets the
 *  checked keys in page order and "a4" | "80" | "58". */
export default function TillReportOptions({
  open,
  action = "open",
  showStore = true,
  kinds = null,
  initialSections = null,
  initialPaper = "a4",
  onClose,
  onConfirm,
}) {
  const keys = visibleTillSections(kinds).filter(
    (k) => showStore || k !== "store"
  );
  const [checked, setChecked] = useState(() => new Set(keys));
  const [paper, setPaper] = useState("a4");

  useEffect(() => {
    if (!open) return;
    setChecked(
      initialSections
        ? new Set(initialSections.filter((k) => keys.includes(k)))
        : new Set(keys)
    );
    setPaper(initialPaper || "a4");
    // Reset once per open — key/initial changes while open must not
    // wipe the user's ticking.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;

  const [title, confirmLabel, hint] = ACTIONS[action] ?? ACTIONS.open;
  const askPaper = action === "print" || action === "view";
  const toggle = (k) =>
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });

  return (
    <ModalShell
      icon={FileText}
      title={title}
      sub="Pick the sections to include"
      onClose={onClose}
    >
      <div className="space-y-4">
        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <p className="text-xs font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
              Sections
            </p>
            <div className="flex gap-3 text-xs font-semibold">
              <button
                type="button"
                onClick={() => setChecked(new Set(keys))}
                className="text-indigo-600 hover:underline dark:text-indigo-400"
              >
                All
              </button>
              <button
                type="button"
                onClick={() => setChecked(new Set())}
                className="text-slate-400 hover:underline"
              >
                None
              </button>
            </div>
          </div>
          <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 dark:divide-white/5 dark:border-white/10">
            {TILL_REPORT_SECTIONS.filter(
              ([k]) => keys.includes(k)
            ).map(([k, label]) => (
              <li key={k}>
                <label className="flex cursor-pointer items-center gap-3 px-4 py-2.5 text-sm font-medium transition-colors hover:bg-slate-50 dark:hover:bg-white/5">
                  <input
                    type="checkbox"
                    checked={checked.has(k)}
                    onChange={() => toggle(k)}
                    className="h-4 w-4 shrink-0 rounded border-slate-300 accent-indigo-600"
                  />
                  <span className="min-w-0 flex-1">{label}</span>
                </label>
              </li>
            ))}
          </ul>
        </div>

        {askPaper && (
          <div>
            <p className="mb-1.5 text-xs font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
              Paper size
            </p>
            <div className="grid grid-cols-3 gap-2">
              {TILL_REPORT_PAPERS.map(([v, label, sub]) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setPaper(v)}
                  className={`rounded-xl border px-3 py-2.5 text-center transition-all ${
                    paper === v
                      ? "border-indigo-500 bg-indigo-50 text-indigo-700 ring-1 ring-indigo-500/30 dark:border-indigo-400 dark:bg-indigo-500/10 dark:text-indigo-300"
                      : "border-slate-200 text-slate-500 hover:border-slate-300 hover:bg-slate-50 dark:border-white/10 dark:text-slate-400 dark:hover:bg-white/5"
                  }`}
                >
                  <p className="text-sm font-bold">{label}</p>
                  <p className="mt-0.5 text-[10px] font-medium opacity-80">
                    {sub}
                  </p>
                </button>
              ))}
            </div>
            <p className="mt-1.5 text-xs text-slate-400 dark:text-slate-500">
              {action === "print"
                ? "On a roll the report prints as one continuous slip in the narrow layout."
                : "Roll widths preview the narrow print layout."}
            </p>
          </div>
        )}

        {checked.size === 0 && (
          <p className="text-xs text-amber-600 dark:text-amber-400">
            Tick at least one section.
          </p>
        )}
        <Button
          className="w-full"
          disabled={checked.size === 0}
          onClick={() =>
            onConfirm({
              sections: keys.filter((k) => checked.has(k)),
              paper: askPaper ? paper : "a4",
            })
          }
        >
          {confirmLabel}
        </Button>
        <p className="text-center text-xs text-slate-400 dark:text-slate-500">
          {hint}
        </p>
      </div>
    </ModalShell>
  );
}
