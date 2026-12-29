import {
  ExternalLink,
  FileDown,
  FileText,
  Printer,
  Share2,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useToast } from "../context/ToastContext";
import { downloadPdf, openPdf, printPdf, sharePdf } from "../lib/pdf";
import ModalShell from "./ModalShell";
import { Button } from "./ui";

// Sections offered on the books-of-account report — keep in sync with
// KRA_REPORT_SECTIONS in backend/inventory/pdf.py.
export const KRA_REPORT_SECTIONS = [
  ["accounts", "Accounts — debit & credit"],
  ["ledger", "General ledger"],
  ["sales", "Sales book"],
  ["collections", "Collections book"],
  ["expenses", "Payments book — money out"],
  ["cashbook", "Cashbook — till & banking"],
  ["debtors", "Debtors ledger"],
  ["payroll", "Payroll & statutory"],
  ["vat", "VAT ledger"],
  ["stock", "Stock book"],
  ["audit_trail", "Audit trail"],
  ["filings", "Statutory filings"],
  ["checks", "Compliance checklist"],
];

// The picker's default ticks — the rest start unchecked.
export const KRA_REPORT_DEFAULT = ["accounts", "sales", "expenses"];

// Sections the generated-data report can fill — filings, the
// compliance checklist and the audit trail need live data, so the
// picker hides them when the page's Generated data toggle is on.
export const KRA_REPORT_SAMPLE_SECTIONS = new Set([
  "accounts",
  "ledger",
  "sales",
  "collections",
  "expenses",
  "cashbook",
  "debtors",
  "payroll",
  "vat",
  "stock",
]);

/** Checkbox picker + Open/Share/Download/Print for the books-of-account
 *  PDF. `pathFor(sections)` returns the endpoint URL for the checked
 *  keys (in list order); `filename` names the downloaded file (or is a
 *  function returning it, evaluated when the action runs). */
export default function KraReportModal({
  open,
  generated = false,
  pathFor,
  filename,
  onClose,
}) {
  const toast = useToast();
  const sections_offered = generated
    ? KRA_REPORT_SECTIONS.filter(([k]) =>
        KRA_REPORT_SAMPLE_SECTIONS.has(k)
      )
    : KRA_REPORT_SECTIONS;
  const keys = sections_offered.map(([k]) => k);
  const [checked, setChecked] = useState(() => new Set(KRA_REPORT_DEFAULT));
  const [busy, setBusy] = useState(null);

  useEffect(() => {
    if (open) setChecked(new Set(KRA_REPORT_DEFAULT));
  }, [open]);

  if (!open) return null;

  const sections = keys.filter((k) => checked.has(k));
  const toggle = (k) =>
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });

  const run = (key, fn, messages = {}) => async () => {
    setBusy(key);
    try {
      const name =
        typeof filename === "function" ? filename() : filename;
      const code = await fn(pathFor(sections), name);
      const msg = messages[code];
      if (msg) toast.success(msg);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <ModalShell
      icon={FileText}
      iconCls="bg-gradient-to-br from-red-700 to-rose-700 shadow-rose-700/25"
      title="Books of account report"
      sub={
        generated
          ? "Pick the sections to include — built from generated data"
          : "Pick the sections to include — audit-ready PDF"
      }
      onClose={onClose}
      wide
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
            {sections_offered.map(([k, label]) => (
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

        {checked.size === 0 && (
          <p className="text-xs text-amber-600 dark:text-amber-400">
            Tick at least one section.
          </p>
        )}

        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Button
            size="sm"
            loading={busy === "open"}
            disabled={checked.size === 0}
            onClick={run("open", openPdf, {
              downloaded:
                "Couldn't open a preview tab — the report was downloaded instead.",
            })}
          >
            <ExternalLink className="h-3.5 w-3.5" />
            Open
          </Button>
          <Button
            variant="secondary"
            size="sm"
            loading={busy === "share"}
            disabled={checked.size === 0}
            onClick={run(
              "share",
              (path, name) =>
                sharePdf(path, name, { title: "Books of account" }),
              {
                copied: "Report details copied to clipboard.",
                downloaded:
                  "Sharing isn't available on this browser — the PDF was downloaded instead.",
              }
            )}
          >
            <Share2 className="h-3.5 w-3.5" />
            Share
          </Button>
          <Button
            variant="secondary"
            size="sm"
            loading={busy === "download"}
            disabled={checked.size === 0}
            onClick={run("download", downloadPdf, {
              downloaded: "Report downloaded.",
            })}
          >
            <FileDown className="h-3.5 w-3.5" />
            Download
          </Button>
          <Button
            variant="secondary"
            size="sm"
            loading={busy === "print"}
            disabled={checked.size === 0}
            onClick={run("print", printPdf, {
              printed: "Report sent to the printer.",
              shared: "Use the share sheet to print or save the report.",
              downloaded:
                "Printing isn't available on this browser — the PDF was downloaded instead.",
            })}
          >
            <Printer className="h-3.5 w-3.5" />
            Print
          </Button>
        </div>
        <p className="text-center text-xs text-slate-400 dark:text-slate-500">
          {generated
            ? "Generated data — the report is marked as a sample."
            : "The report covers the period and branch picked on the page."}
        </p>
      </div>
    </ModalShell>
  );
}
