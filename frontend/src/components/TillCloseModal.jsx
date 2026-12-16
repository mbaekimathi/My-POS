import {
  CheckCircle2,
  ExternalLink,
  FileDown,
  Printer,
  Share2,
  Vault,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../lib/api";
import { iso } from "../lib/dateRange";
import {
  downloadPdf,
  openPdf,
  printPdf,
  sharePdf,
} from "../lib/pdf";
import { PAYMENT_MODES } from "./DrawingModal";
import { Button, Card, Input } from "./ui";

const fmtNum = (v) =>
  Number(v).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

export default function TillCloseModal({
  sessionId,
  expected,
  modes,
  branch,
  onClose,
  onSaved,
}) {
  const [counts, setCounts] = useState({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(null);
  const [note, setNote] = useState(null);
  const [reportDay, setReportDay] = useState(null);
  const [closedVariance, setClosedVariance] = useState(null);

  const channels = modes?.length
    ? PAYMENT_MODES.filter(([m]) => modes.includes(m))
    : PAYMENT_MODES;

  useEffect(() => {
    if (!sessionId) return;
    setCounts(
      Object.fromEntries(
        channels.map(([m]) => [m, String(expected?.[m] ?? "0")])
      )
    );
    setError(null);
    setSaving(false);
  }, [sessionId, expected]);

  // Fresh state each time the modal opens — keyed on sessionId alone so
  // the detail refetch after closing (new `expected` object) doesn't
  // reset the success step back to the form.
  useEffect(() => {
    setDone(false);
    setBusy(null);
    setNote(null);
    setReportDay(null);
    setClosedVariance(null);
  }, [sessionId]);

  useEffect(() => {
    if (!sessionId) return;
    const onKey = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sessionId, onClose]);

  if (!sessionId) return null;

  const expectedTotal = channels.reduce(
    (s, [m]) => s + Number(expected?.[m] ?? 0),
    0
  );
  const countedTotal = Object.values(counts).reduce(
    (s, v) => s + (Number(v) > 0 ? Number(v) : 0),
    0
  );
  const variance = countedTotal - expectedTotal;

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      const closed = await api(`/till/sessions/${sessionId}/close/`, {
        method: "POST",
        body: {
          counts: Object.fromEntries(
            Object.entries(counts).filter(([, v]) => Number(v) > 0)
          ),
        },
      });
      setReportDay(iso(new Date(closed.closed_at)));
      setClosedVariance(
        closed.variance != null ? Number(closed.variance) : null
      );
      onSaved();
      setSaving(false);
      setDone(true);
    } catch (err) {
      setError(err);
      setSaving(false);
    }
  };

  // The daily report covers the day the till was closed — today.
  const reportPath = () => {
    const day = reportDay ?? iso(new Date());
    return {
      path: `/reports/daily/${day}/pdf/${branch ? `?branch=${branch}` : ""}`,
      file: `daily-report-${day}.pdf`,
    };
  };

  const runReport = (key, fn, messages) => async () => {
    setError(null);
    setNote(null);
    setBusy(key);
    try {
      const { path, file } = reportPath();
      const msg = messages[await fn(path, file)];
      if (msg) setNote(msg);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(null);
    }
  };

  const reportActions = [
    {
      key: "open",
      label: "Open report",
      icon: ExternalLink,
      fn: openPdf,
      messages: {
        downloaded:
          "Couldn't open a preview tab — the report was downloaded instead.",
      },
    },
    {
      key: "share",
      label: "Share",
      icon: Share2,
      fn: sharePdf,
      messages: {
        copied: "Report details copied to clipboard.",
        downloaded:
          "Sharing isn't available on this browser — the PDF was downloaded instead.",
      },
    },
    {
      key: "download",
      label: "Download",
      icon: FileDown,
      fn: downloadPdf,
      messages: { downloaded: "Report downloaded." },
    },
    {
      key: "print",
      label: "Print",
      icon: Printer,
      fn: printPdf,
      messages: {
        printed: "Report sent to the printer.",
        shared: "Use the share sheet to print or save the report.",
        downloaded:
          "Printing isn't available on this browser — the PDF was downloaded instead.",
      },
    },
  ];

  return createPortal(
    <div className="fixed inset-x-0 top-0 z-50 flex h-dvh items-center justify-center p-4">
      <div
        className="absolute inset-0 bg-slate-950/50 backdrop-blur-sm"
        onClick={onClose}
      />
      <div className="scroll-slim relative max-h-[90dvh] w-full max-w-md animate-menu-pop overflow-y-auto">
        <Card>
          <div className="flex items-center justify-between border-b border-slate-200/80 px-5 py-4 dark:border-white/5">
            <div className="flex items-center gap-2.5">
              <Vault className="h-4.5 w-4.5 text-indigo-600 dark:text-indigo-400" />
              <h3 className="font-display font-semibold">Close till</h3>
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

          {done ? (
            <div className="space-y-4 p-5">
              <div className="flex flex-col items-center gap-2 py-2 text-center">
                <span className="flex h-11 w-11 items-center justify-center rounded-full bg-emerald-100 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-400">
                  <CheckCircle2 className="h-5.5 w-5.5" />
                </span>
                <p className="font-display font-bold">Till closed</p>
                {closedVariance != null && (
                  <p className="text-sm text-slate-500 dark:text-slate-400">
                    Variance{" "}
                    <span
                      className={`font-display font-bold tabular-nums ${
                        closedVariance > 0
                          ? "text-emerald-600 dark:text-emerald-400"
                          : closedVariance < 0
                            ? "text-rose-600 dark:text-rose-400"
                            : "text-slate-900 dark:text-slate-100"
                      }`}
                    >
                      {closedVariance > 0 ? "+" : ""}
                      {fmtNum(closedVariance)}
                    </span>
                  </p>
                )}
              </div>
              {error?.message && (
                <p className="text-center text-sm text-rose-500">
                  {error.message}
                </p>
              )}
              {note && (
                <p className="text-center text-xs text-slate-400">{note}</p>
              )}
              <div className="rounded-xl border border-slate-200/80 p-3.5 dark:border-white/10">
                <p className="mb-2.5 text-center text-[11px] font-bold uppercase tracking-widest text-slate-400 dark:text-slate-500">
                  Daily report
                </p>
                <div className="grid grid-cols-2 gap-2.5">
                  {reportActions.map(
                    ({ key, label, icon: Icon, fn, messages }) => (
                      <Button
                        key={key}
                        variant={
                          key === "print" ? "primary" : "secondary"
                        }
                        size="sm"
                        loading={busy === key}
                        onClick={runReport(key, fn, messages)}
                      >
                        <Icon className="h-3.5 w-3.5" />
                        {label}
                      </Button>
                    )
                  )}
                </div>
              </div>
              <div className="flex items-center justify-end gap-2.5 pt-1">
                <Button variant="secondary" onClick={onClose}>
                  Done
                </Button>
              </div>
            </div>
          ) : (
            <form onSubmit={submit} className="space-y-4 p-5">
              <div>
                <p className="mb-1.5 text-sm font-semibold text-slate-700 dark:text-slate-300">
                  Counted amounts{" "}
                  <span className="font-normal text-slate-400">
                    — actual money in the till
                  </span>
                </p>
                <div className="grid grid-cols-2 gap-3">
                  {channels.map(([m, label]) => (
                    <Input
                      key={m}
                      label={label}
                      name={`count-${m}`}
                      type="number"
                      min="0"
                      step="0.01"
                      inputMode="decimal"
                      value={counts[m] ?? ""}
                      onChange={(e) =>
                        setCounts((c) => ({ ...c, [m]: e.target.value }))
                      }
                      placeholder="0.00"
                      hint={`Expected ${fmtNum(expected?.[m] ?? 0)}`}
                    />
                  ))}
                </div>
              </div>
              {error?.message && (
                <p className="text-sm text-rose-500">{error.message}</p>
              )}
              <div className="flex items-center justify-between gap-3 pt-1">
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  Variance{" "}
                  <span
                    className={`font-display font-bold tabular-nums ${
                      variance > 0
                        ? "text-emerald-600 dark:text-emerald-400"
                        : variance < 0
                          ? "text-rose-600 dark:text-rose-400"
                          : "text-slate-900 dark:text-slate-100"
                    }`}
                  >
                    {variance > 0 ? "+" : ""}
                    {fmtNum(variance)}
                  </span>
                </p>
                <Button type="submit" variant="danger" loading={saving}>
                  Close till
                </Button>
              </div>
            </form>
          )}
        </Card>
      </div>
    </div>,
    document.body
  );
}
