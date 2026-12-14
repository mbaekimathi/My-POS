import { Vault, X } from "lucide-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../lib/api";
import {
  modalBranch,
  PAYMENT_MODES,
  paymentMethodsOf,
} from "./DrawingModal";
import { Button, Card, Input } from "./ui";

const inputCls =
  "w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 shadow-sm transition-all hover:border-slate-300 focus:border-indigo-500 focus:outline-none focus:ring-4 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:hover:border-white/20 dark:focus:border-indigo-400";

const fmtNum = (v) =>
  Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 });

export default function TillOpenModal({ open, onClose, onSaved }) {
  const [branches, setBranches] = useState([]);
  const [branch, setBranch] = useState("");
  const [floats, setFloats] = useState({});
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!open) return;
    setBranch("");
    setFloats({});
    setNote("");
    setError(null);
    setSaving(false);
    api("/branches/")
      .then(setBranches)
      .catch(() => setBranches([]));
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const methods = paymentMethodsOf(modalBranch(branches, null, branch));
  const channels = PAYMENT_MODES.filter(([m]) => methods.includes(m));

  const total = Object.values(floats).reduce(
    (s, v) => s + (Number(v) > 0 ? Number(v) : 0),
    0
  );

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    const filled = Object.fromEntries(
      Object.entries(floats).filter(
        ([m, v]) => methods.includes(m) && Number(v) > 0
      )
    );
    if (Object.keys(filled).length === 0) {
      setError({
        message: "Enter a float amount for at least one channel.",
      });
      return;
    }
    setSaving(true);
    try {
      const res = await api("/till/sessions/", {
        method: "POST",
        body: { branch: branch || null, floats: filled, note },
      });
      onSaved(res);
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
              <h3 className="font-display font-semibold">Open a till</h3>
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
            <div className="space-y-1.5">
              <label
                htmlFor="till-branch"
                className="block text-sm font-semibold text-slate-700 dark:text-slate-300"
              >
                Branch
              </label>
              <select
                id="till-branch"
                value={branch}
                onChange={(e) => {
                  setBranch(e.target.value);
                  setFloats({});
                }}
                className={inputCls}
              >
                <option value="">General (no branch)</option>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} — {b.location}
                  </option>
                ))}
              </select>
            </div>
            <Input
              label="Note"
              name="till_note"
              value={note}
              onChange={(e) => setNote(e.target.value.toUpperCase())}
              placeholder="OPTIONAL NOTE"
            />
            <div>
              <p className="mb-1.5 text-sm font-semibold text-slate-700 dark:text-slate-300">
                Starting float{" "}
                <span className="font-normal text-slate-400">
                  — leave blank where 0
                </span>
              </p>
              <div className="grid grid-cols-2 gap-3">
                {channels.map(([m, label]) => (
                  <Input
                    key={m}
                    label={label}
                    name={`float-${m}`}
                    type="number"
                    min="0"
                    step="0.01"
                    inputMode="decimal"
                    value={floats[m] ?? ""}
                    onChange={(e) =>
                      setFloats((f) => ({ ...f, [m]: e.target.value }))
                    }
                    placeholder="0.00"
                  />
                ))}
              </div>
            </div>
            {error?.message && (
              <p className="text-sm text-rose-500">{error.message}</p>
            )}
            <div className="flex items-center justify-between gap-3 pt-1">
              <p className="text-sm text-slate-500 dark:text-slate-400">
                Total{" "}
                <span className="font-display font-bold tabular-nums text-slate-900 dark:text-slate-100">
                  {fmtNum(total)}
                </span>
              </p>
              <Button type="submit" loading={saving}>
                Open till
              </Button>
            </div>
          </form>
        </Card>
      </div>
    </div>,
    document.body
  );
}
