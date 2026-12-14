import { ScanBarcode, X } from "lucide-react";
import { useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../lib/api";
import { Button, Card } from "./ui";

const inputCls =
  "w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 shadow-sm transition-all placeholder:text-slate-400 hover:border-slate-300 focus:border-indigo-500 focus:outline-none focus:ring-4 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:placeholder:text-slate-500 dark:hover:border-white/20 dark:focus:border-indigo-400";

// Confirm a receipt by scanning the verification barcode printed on it.
// A scanner behaves like a keyboard — it types the code and hits Enter.
export default function ScanConfirmModal({ onClose, onConfirmed }) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const submit = async (e) => {
    e?.preventDefault();
    if (!code.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api("/receipts/scan-confirm/", {
        method: "POST",
        body: { code: code.trim() },
      });
      onConfirmed?.(r);
    } catch (err) {
      setError(err.data?.detail ?? err.message);
      setBusy(false);
    }
  };

  return createPortal(
    <div className="fixed inset-x-0 top-0 z-[70] flex h-dvh items-center justify-center p-4">
      <div
        className="absolute inset-0 bg-slate-950/60 backdrop-blur-sm"
        onClick={onClose}
      />
      <div className="relative w-full max-w-sm animate-menu-pop">
        <Card>
          <div className="flex items-center justify-between border-b border-slate-200/80 px-5 py-4 dark:border-white/5">
            <div className="flex min-w-0 items-center gap-2.5">
              <ScanBarcode className="h-4.5 w-4.5 shrink-0 text-indigo-600 dark:text-indigo-400" />
              <div className="min-w-0">
                <h3 className="truncate font-display font-semibold">
                  Confirm receipt
                </h3>
                <p className="truncate text-xs text-slate-400">
                  Scan the barcode printed on the receipt
                </p>
              </div>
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
          <form onSubmit={submit} className="space-y-3 p-5">
            <p className="text-xs text-slate-400">
              Only codes this system printed can be decrypted — a valid
              scan confirms the receipt and opens it here.
            </p>
            <input
              autoFocus
              value={code}
              onChange={(e) => setCode(e.target.value)}
              className={`${inputCls} font-mono tracking-wider`}
              placeholder="Scan or paste the code"
              autoComplete="off"
            />
            {error && (
              <p className="text-xs font-semibold text-rose-500">{error}</p>
            )}
            <Button type="submit" className="w-full" loading={busy}>
              {busy ? "Confirming…" : "Confirm receipt"}
            </Button>
          </form>
        </Card>
      </div>
    </div>,
    document.body
  );
}
