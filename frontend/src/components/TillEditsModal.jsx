import { FileDiff, X } from "lucide-react";
import { useEffect } from "react";
import { createPortal } from "react-dom";
import { PAYMENT_MODES } from "./DrawingModal";
import { Card } from "./ui";

const fmtNum = (v) =>
  Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 });

const fmtDT = (v) =>
  new Date(v).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

const MODE_LABELS = Object.fromEntries(PAYMENT_MODES);

const FIELD_LABELS = {
  floats: "Opening float",
  closing_counts: "Counted at close",
  note: "Note",
  variance_reason: "Variance reason",
  target: "Daily target",
  drawing: "Drawing",
  expected: "Expected in till",
};

const changeLabel = (c) => {
  const base = c.label ?? FIELD_LABELS[c.field] ?? c.field;
  return c.channel
    ? `${base} — ${MODE_LABELS[c.channel] ?? c.channel}`
    : base;
};

const changeValue = (c, v) => {
  if (c.channel || c.money || c.field === "target") {
    return v === "" || v == null ? "—" : fmtNum(v);
  }
  return v ? v : "—";
};

export default function TillEditsModal({ open, session, onClose }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open || !session) return null;

  const edits = session.edits ?? [];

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
              <FileDiff className="h-4.5 w-4.5 text-indigo-600 dark:text-indigo-400" />
              <h3 className="font-display font-semibold">Till edits</h3>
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

          <div className="space-y-3 p-5">
            <p className="text-xs text-slate-400 dark:text-slate-500">
              {session.branch_name ?? "GENERAL"} · opened{" "}
              {fmtDT(session.opened_at)}
            </p>
            {edits.length === 0 ? (
              <p className="py-4 text-center text-sm text-slate-400 dark:text-slate-500">
                No edits recorded on this till.
              </p>
            ) : (
              edits.map((e) => (
                <div
                  key={e.id}
                  className="rounded-xl border border-slate-200 bg-slate-50/60 px-4 py-3 dark:border-white/10 dark:bg-white/[0.03]"
                >
                  <p className="text-sm font-semibold">
                    {e.edited_by_name ?? "—"}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-400">
                    {fmtDT(e.created_at)} ·{" "}
                    {e.verified_by_name
                      ? `verified by ${e.verified_by_name}`
                      : "edited while the till was open — no verification"}
                  </p>
                  <ul className="mt-2 space-y-1.5 border-t border-slate-200/70 pt-2 dark:border-white/5">
                    {e.changes.map((c, i) => (
                      <li
                        key={i}
                        className="flex items-baseline justify-between gap-3 text-sm"
                      >
                        <span className="text-slate-500 dark:text-slate-400">
                          {changeLabel(c)}
                        </span>
                        <span className="shrink-0 tabular-nums">
                          <span className="text-rose-600 dark:text-rose-400">
                            {changeValue(c, c.from)}
                          </span>
                          <span className="mx-1.5 text-slate-300 dark:text-slate-600">
                            →
                          </span>
                          <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                            {changeValue(c, c.to)}
                          </span>
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))
            )}
          </div>
        </Card>
      </div>
    </div>,
    document.body
  );
}
