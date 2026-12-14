import { Vault, X } from "lucide-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../lib/api";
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
  onClose,
  onSaved,
}) {
  const [counts, setCounts] = useState({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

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
      await api(`/till/sessions/${sessionId}/close/`, {
        method: "POST",
        body: {
          counts: Object.fromEntries(
            Object.entries(counts).filter(([, v]) => Number(v) > 0)
          ),
        },
      });
      onSaved();
      onClose();
    } catch (err) {
      setError(err);
      setSaving(false);
    }
  };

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
        </Card>
      </div>
    </div>,
    document.body
  );
}
