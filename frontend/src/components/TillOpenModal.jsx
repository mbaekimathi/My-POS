import { AlertTriangle, Vault, X } from "lucide-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useAuth } from "../context/AuthContext";
import { api, BRANCH_ROLES } from "../lib/api";
import { initialBranchPick, useBranchPick } from "../lib/branchPick";
import {
  modalBranch,
  PAYMENT_MODES,
  usePaymentMethods,
} from "./DrawingModal";
import { Button, Card, Input } from "./ui";

const inputCls =
  "w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 shadow-sm transition-all hover:border-slate-300 focus:border-indigo-500 focus:outline-none focus:ring-4 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:hover:border-white/20 dark:focus:border-indigo-400";

const fmtNum = (v) =>
  Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 });

const fmtDT = (v) =>
  new Date(v).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });

export default function TillOpenModal({ open, onClose, onSaved }) {
  const { user } = useAuth();
  const [branches, setBranches] = useState([]);
  const [branch, setBranch] = useBranchPick(user);
  const [floats, setFloats] = useState({});
  const [target, setTarget] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [prev, setPrev] = useState(null);
  const [confirming, setConfirming] = useState(false);
  const [reason, setReason] = useState("");
  const [openTills, setOpenTills] = useState([]);

  useEffect(() => {
    if (!open) return;
    setBranch(initialBranchPick(user));
    setFloats({});
    setTarget("");
    setNote("");
    setError(null);
    setSaving(false);
    setPrev(null);
    setConfirming(false);
    setReason("");
    setOpenTills([]);
    api("/branches/")
      .then(setBranches)
      .catch(() => setBranches([]));
    // Tills already open — a branch with one can't be re-opened.
    api("/till/sessions/?open=1")
      .then(setOpenTills)
      .catch(() => setOpenTills([]));
  }, [open, setBranch, user]);

  // The last closed till for the chosen branch — the reference the
  // starting variance is measured against.
  useEffect(() => {
    if (!open) return;
    setPrev(null);
    setConfirming(false);
    let live = true;
    api(`/till/last/${branch ? `?branch=${branch}` : ""}`)
      .then((res) => {
        if (!live) return;
        setPrev(res.found ? res : null);
        setTarget(
          res.found && Number(res.target) > 0 ? String(res.target) : ""
        );
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [open, branch]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const methods = usePaymentMethods(
    modalBranch(branches, null, branch)
  );

  if (!open) return null;

  const channels = PAYMENT_MODES.filter(([m]) => methods.includes(m));

  // A till is already open for the picked branch (null branch = the
  // general till) — opening a second one is blocked.
  const branchTill = openTills.find(
    (s) => (s.branch ?? null) === (branch ? Number(branch) : null)
  );

  const filledFloats = () =>
    Object.fromEntries(
      Object.entries(floats).filter(
        ([m, v]) => methods.includes(m) && Number(v) > 0
      )
    );

  const total = Object.values(floats).reduce(
    (s, v) => s + (Number(v) > 0 ? Number(v) : 0),
    0
  );

  const lastClose = prev ? Number(prev.closing_balance) : null;
  const startVariance = lastClose != null ? total - lastClose : null;

  const openTill = async () => {
    setSaving(true);
    try {
      const res = await api("/till/sessions/", {
        method: "POST",
        body: {
          branch: branch || null,
          floats: filledFloats(),
          note,
          variance_reason: reason,
          ...(Number(target) > 0 ? { target: Number(target) } : {}),
        },
      });
      onSaved(res);
      onClose();
    } catch (err) {
      setError(err);
      setSaving(false);
    }
  };

  const submit = (e) => {
    e.preventDefault();
    setError(null);
    if (Object.keys(filledFloats()).length === 0) {
      setError({
        message: "Enter a float amount for at least one channel.",
      });
      return;
    }
    // With a previous close to compare against, the opener confirms the
    // starting variance (and may note a reason) before the till opens.
    if (prev && !confirming) {
      setConfirming(true);
      return;
    }
    openTill();
  };

  const varTone =
    startVariance == null || startVariance === 0
      ? "text-slate-900 dark:text-slate-100"
      : startVariance > 0
        ? "text-emerald-600 dark:text-emerald-400"
        : "text-rose-600 dark:text-rose-400";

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

          {confirming ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setError(null);
                openTill();
              }}
              className="space-y-4 p-5"
            >
              <div className="rounded-xl border border-amber-200 bg-amber-50/60 px-4 py-3 dark:border-amber-500/20 dark:bg-amber-500/5">
                <div className="flex items-center gap-2">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                  <p className="text-sm font-semibold text-amber-700 dark:text-amber-300">
                    Starting variance
                  </p>
                </div>
                <dl className="mt-2 space-y-1.5 text-sm">
                  <div className="flex items-baseline justify-between gap-3">
                    <dt className="text-slate-500 dark:text-slate-400">
                      Last closing balance
                      {prev.closed_at && (
                        <span className="text-xs text-slate-400">
                          {" "}
                          · {fmtDT(prev.closed_at)}
                        </span>
                      )}
                    </dt>
                    <dd className="font-semibold tabular-nums">
                      {fmtNum(lastClose)}
                    </dd>
                  </div>
                  <div className="flex items-baseline justify-between gap-3">
                    <dt className="text-slate-500 dark:text-slate-400">
                      Opening float
                    </dt>
                    <dd className="font-semibold tabular-nums">
                      {fmtNum(total)}
                    </dd>
                  </div>
                  <div className="flex items-baseline justify-between gap-3 border-t border-amber-200/70 pt-1.5 dark:border-amber-500/15">
                    <dt className="font-display font-bold">
                      {startVariance === 0
                        ? "Matches last close"
                        : "Variance"}
                    </dt>
                    <dd
                      className={`font-display font-bold tabular-nums ${varTone}`}
                    >
                      {startVariance > 0 ? "+" : ""}
                      {fmtNum(startVariance)}
                    </dd>
                  </div>
                </dl>
              </div>
              <Input
                label="Reason for variance — optional"
                name="variance_reason"
                value={reason}
                onChange={(e) =>
                  setReason(e.target.value.toUpperCase())
                }
                placeholder="AUDIT NOTE"
              />
              {error?.message && (
                <p className="text-sm text-rose-500">{error.message}</p>
              )}
              <div className="flex items-center justify-end gap-2.5 pt-1">
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => setConfirming(false)}
                >
                  Go back
                </Button>
                <Button type="submit" loading={saving}>
                  Open till
                </Button>
              </div>
            </form>
          ) : (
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
                  {!BRANCH_ROLES.has(user?.role) && (
                    <option value="">General (no branch)</option>
                  )}
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name} — {b.location}
                    </option>
                  ))}
                </select>
              </div>
              {branchTill ? (
                <div className="rounded-xl border border-amber-200 bg-amber-50/60 px-4 py-3 dark:border-amber-500/20 dark:bg-amber-500/5">
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                    <p className="text-sm font-semibold text-amber-700 dark:text-amber-300">
                      A till is already open for{" "}
                      {branchTill.branch_name ?? "the general till"}
                    </p>
                  </div>
                  <p className="mt-1.5 text-xs text-amber-700/80 dark:text-amber-300/70">
                    Opened {fmtDT(branchTill.opened_at)}
                    {branchTill.opened_by_name
                      ? ` by ${branchTill.opened_by_name}`
                      : ""}{" "}
                    — close it before opening a new one.
                  </p>
                </div>
              ) : (
                <>
                  <Input
                    label="Note"
                    name="till_note"
                    value={note}
                    onChange={(e) =>
                      setNote(e.target.value.toUpperCase())
                    }
                    placeholder="OPTIONAL NOTE"
                  />
                  <Input
                    label="Daily sales target — optional"
                    name="till_target"
                    type="number"
                    min="0"
                    step="0.01"
                    inputMode="decimal"
                    value={target}
                    onChange={(e) => setTarget(e.target.value)}
                    placeholder="0.00"
                    hint="Changing it later needs an authorised employee's code."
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
                            setFloats((f) => ({
                              ...f,
                              [m]: e.target.value,
                            }))
                          }
                          placeholder="0.00"
                        />
                      ))}
                    </div>
                  </div>
                  {lastClose != null && (
                    <p className="text-xs text-slate-400">
                      Last close {fmtNum(lastClose)}
                      {prev.closed_at
                        ? ` · ${fmtDT(prev.closed_at)}`
                        : ""}
                      {" · "}start variance{" "}
                      <span className={`font-semibold ${varTone}`}>
                        {startVariance > 0 ? "+" : ""}
                        {fmtNum(startVariance)}
                      </span>
                    </p>
                  )}
                  {error?.message && (
                    <p className="text-sm text-rose-500">
                      {error.message}
                    </p>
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
                </>
              )}
            </form>
          )}
        </Card>
      </div>
    </div>,
    document.body
  );
}
