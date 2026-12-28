import { Pencil, ShieldCheck, X } from "lucide-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../lib/api";
import { ModeSelect, PAYMENT_MODES } from "./DrawingModal";
import { Button, Card, Input } from "./ui";

const fmtNum = (v) =>
  Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 });

const fmtDT = (v) =>
  new Date(v).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });

const selectCls =
  "w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 shadow-sm transition-all hover:border-slate-300 focus:border-indigo-500 focus:outline-none focus:ring-4 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:hover:border-white/20 dark:focus:border-indigo-400";

function fieldError(err, field) {
  const v = err?.data?.[field];
  if (!v) return null;
  return Array.isArray(v) ? v[0] : String(v);
}

const EMPTY_ROWS = [];

const asStrings = (obj) =>
  Object.fromEntries(
    Object.entries(obj ?? {}).map(([m, v]) => [m, String(v)])
  );

const positiveOnly = (obj) =>
  Object.fromEntries(
    Object.entries(obj).filter(([, v]) => Number(v) > 0)
  );

// Channel→amount maps compared numerically — "345627.00" and "345627"
// must count as unchanged or every open of the modal would look dirty.
const normMap = (o) =>
  JSON.stringify(
    Object.entries(o ?? {})
      .map(([k, v]) => [k, Number(v)])
      .filter(([, v]) => v > 0)
      .sort(([a], [b]) => a.localeCompare(b))
  );

// The raw channel spread of a drawing — `splits` is empty on older
// single-channel rows where everything left through `mode`.
const origSplits = (d) =>
  d.splits && Object.keys(d.splits).length
    ? d.splits
    : { [d.mode]: d.amount };

const drawingForms = (rows) =>
  Object.fromEntries(
    (rows ?? [])
      .map((r) => r?.drawing)
      .filter((d) => d?.id)
      .map((d) => [
        d.id,
        {
          kind: d.kind,
          splits: asStrings(origSplits(d)),
          cost:
            Number(d.transaction_cost) > 0
              ? String(d.transaction_cost)
              : "",
          costMode: d.cost_mode || "",
          receivedBy: d.received_by ?? "",
          note: d.note ?? "",
        },
      ])
  );

const drawingChanged = (d, f) => {
  const cost = Number(f.cost) || 0;
  const costMode =
    cost > 0 ? f.costMode || Object.keys(positiveOnly(f.splits))[0] || "" : "";
  const origCost = Number(d.transaction_cost) || 0;
  const origCostMode =
    origCost > 0
      ? d.cost_mode || Object.keys(origSplits(d))[0] || ""
      : "";
  return (
    f.kind !== d.kind ||
    normMap(f.splits) !== normMap(origSplits(d)) ||
    cost !== origCost ||
    costMode !== origCostMode ||
    f.receivedBy !== (d.received_by ?? "") ||
    f.note !== (d.note ?? "")
  );
};

export default function TillEditModal({
  open,
  session,
  modes,
  drawings = EMPTY_ROWS,
  onClose,
  onSaved,
}) {
  const [floats, setFloats] = useState({});
  const [counts, setCounts] = useState({});
  const [drawEdits, setDrawEdits] = useState({});
  const [note, setNote] = useState("");
  const [reason, setReason] = useState("");
  const [code, setCode] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState(null);

  const closed = session ? !session.is_open : false;
  // Aliased so the effect deps below stay readable — the default
  // EMPTY_ROWS ref keeps it stable across renders.
  const drawRows = drawings;

  useEffect(() => {
    if (!open || !session) return;
    setFloats(asStrings(session.floats));
    setCounts(asStrings(session.closing_counts));
    setDrawEdits(drawingForms(drawRows));
    setNote(session.note ?? "");
    setReason(session.variance_reason ?? "");
    setCode("");
    setFormError(null);
    setSubmitting(false);
  }, [open, session, drawRows]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open || !session) return null;

  const channels = modes?.length
    ? PAYMENT_MODES.filter(([m]) => modes.includes(m))
    : PAYMENT_MODES;
  const channelKeys = channels.map(([m]) => m);

  const fail = (field, message) => {
    setFormError({ data: { [field]: [message] } });
    return false;
  };

  const submit = async (e) => {
    e.preventDefault();
    setFormError(null);
    const nextFloats = positiveOnly(floats);
    if (!Object.keys(nextFloats).length) {
      fail(
        "floats",
        "Enter a float amount for at least one channel."
      );
      return;
    }
    const sessionChanged =
      normMap(floats) !== normMap(session.floats) ||
      normMap(counts) !== normMap(session.closing_counts) ||
      note !== (session.note ?? "") ||
      reason !== (session.variance_reason ?? "");
    const drawChanges = drawRows
      .map((r) => r?.drawing)
      .filter(
        (d) =>
          d?.id && drawEdits[d.id] && drawingChanged(d, drawEdits[d.id])
      );
    for (const d of drawChanges) {
      if (!Object.keys(positiveOnly(drawEdits[d.id].splits)).length) {
        fail(
          "splits",
          "Each drawing needs an amount on at least one channel."
        );
        return;
      }
    }
    if (!sessionChanged && !drawChanges.length) {
      fail("detail", "Nothing was changed.");
      return;
    }
    if (closed && !/^\d{6}$/.test(code)) {
      fail("code", "Enter the verifying employee's 6-digit code.");
      return;
    }
    setSubmitting(true);
    try {
      if (sessionChanged) {
        const body = {
          floats: nextFloats,
          note,
          variance_reason: reason,
        };
        if (closed) {
          const nextCounts = positiveOnly(counts);
          if (Object.keys(nextCounts).length) {
            body.closing_counts = nextCounts;
          }
          body.code = code;
        }
        await api(`/till/sessions/${session.id}/edit/`, {
          method: "POST",
          body,
        });
      }
      for (const d of drawChanges) {
        const f = drawEdits[d.id];
        const filled = positiveOnly(f.splits);
        const splitModes = Object.keys(filled);
        const cost = Number(f.cost) || 0;
        await api(`/till/drawings/${d.id}/edit/`, {
          method: "POST",
          body: {
            session: session.id,
            kind: f.kind,
            mode: splitModes[0],
            amount: splitModes
              .reduce((s, m) => s + Number(filled[m]), 0)
              .toFixed(2),
            splits: filled,
            transaction_cost: cost.toFixed(2),
            cost_mode: cost > 0 ? f.costMode || splitModes[0] : "",
            received_by: f.receivedBy,
            note: f.note,
            code: closed ? code : "",
          },
        });
      }
      onSaved?.();
      onClose();
    } catch (err) {
      setFormError(err);
    } finally {
      setSubmitting(false);
    }
  };

  const floatTotal = Object.values(floats).reduce(
    (s, v) => s + (Number(v) > 0 ? Number(v) : 0),
    0
  );
  const countTotal = Object.values(counts).reduce(
    (s, v) => s + (Number(v) > 0 ? Number(v) : 0),
    0
  );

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
              <Pencil className="h-4.5 w-4.5 text-indigo-600 dark:text-indigo-400" />
              <h3 className="font-display font-semibold">Edit till</h3>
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
            {closed ? (
              <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50/60 px-4 py-3 dark:border-amber-500/20 dark:bg-amber-500/5">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                <p className="text-xs text-amber-700 dark:text-amber-300">
                  This till is closed — a{" "}
                  <span className="font-semibold">
                    different employee
                  </span>{" "}
                  must verify this edit with their 6-digit code, and the
                  change is recorded on the till's edit history.
                </p>
              </div>
            ) : (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Only you can edit this till while it is open — the change
                is recorded on the till's edit history.
              </p>
            )}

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
                    name={`edit-float-${m}`}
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
              <p className="mt-1.5 text-xs text-slate-400">
                Total{" "}
                <span className="font-display font-bold tabular-nums text-slate-900 dark:text-slate-100">
                  {fmtNum(floatTotal)}
                </span>
              </p>
              {fieldError(formError, "floats") && (
                <p className="mt-1 text-sm text-rose-500">
                  {fieldError(formError, "floats")}
                </p>
              )}
            </div>

            {closed && (
              <div>
                <p className="mb-1.5 text-sm font-semibold text-slate-700 dark:text-slate-300">
                  Counted at close{" "}
                  <span className="font-normal text-slate-400">
                    — leave blank where 0
                  </span>
                </p>
                <div className="grid grid-cols-2 gap-3">
                  {channels.map(([m, label]) => (
                    <Input
                      key={m}
                      label={label}
                      name={`edit-count-${m}`}
                      type="number"
                      min="0"
                      step="0.01"
                      inputMode="decimal"
                      value={counts[m] ?? ""}
                      onChange={(e) =>
                        setCounts((c) => ({
                          ...c,
                          [m]: e.target.value,
                        }))
                      }
                      placeholder="0.00"
                    />
                  ))}
                </div>
                <p className="mt-1.5 text-xs text-slate-400">
                  Total{" "}
                  <span className="font-display font-bold tabular-nums text-slate-900 dark:text-slate-100">
                    {fmtNum(countTotal)}
                  </span>
                </p>
                {fieldError(formError, "closing_counts") && (
                  <p className="mt-1 text-sm text-rose-500">
                    {fieldError(formError, "closing_counts")}
                  </p>
                )}
              </div>
            )}

            {Object.keys(drawEdits).length > 0 && (
              <div>
                <p className="mb-1.5 text-sm font-semibold text-slate-700 dark:text-slate-300">
                  Banking / drawings{" "}
                  <span className="font-normal text-slate-400">
                    — leave blank where 0
                  </span>
                </p>
                <div className="space-y-3">
                  {drawRows.map((r) => {
                    const d = r?.drawing;
                    const f = d?.id ? drawEdits[d.id] : null;
                    if (!d || !f) return null;
                    const setD = (patch) =>
                      setDrawEdits((s) => ({
                        ...s,
                        [d.id]: { ...s[d.id], ...patch },
                      }));
                    const splitKeys = Object.keys(
                      positiveOnly(f.splits)
                    );
                    const splitTotal = Object.values(
                      f.splits
                    ).reduce(
                      (s, v) => s + (Number(v) > 0 ? Number(v) : 0),
                      0
                    );
                    return (
                      <div
                        key={d.id}
                        className="space-y-3 rounded-xl border border-slate-200/80 p-3.5 dark:border-white/10"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <select
                            value={f.kind}
                            onChange={(e) =>
                              setD({ kind: e.target.value })
                            }
                            className={`${selectCls} w-auto py-1.5 text-xs font-semibold`}
                            aria-label="Drawing type"
                          >
                            <option value="BANKING">Banking</option>
                            <option value="OWNER_DRAWING">
                              Owner drawing
                            </option>
                          </select>
                          <span className="shrink-0 text-xs text-slate-400 dark:text-slate-500">
                            {fmtDT(d.created_at)}
                            {d.created_by_name
                              ? ` · ${d.created_by_name}`
                              : ""}
                          </span>
                        </div>
                        <div className="grid grid-cols-2 gap-3">
                          {channels.map(([m, label]) => (
                            <Input
                              key={m}
                              label={label}
                              name={`draw-${d.id}-${m}`}
                              type="number"
                              min="0"
                              step="0.01"
                              inputMode="decimal"
                              value={f.splits[m] ?? ""}
                              onChange={(e) =>
                                setD({
                                  splits: {
                                    ...f.splits,
                                    [m]: e.target.value,
                                  },
                                })
                              }
                              placeholder="0.00"
                            />
                          ))}
                        </div>
                        <p className="text-xs text-slate-400">
                          Total{" "}
                          <span className="font-display font-bold tabular-nums text-slate-900 dark:text-slate-100">
                            {fmtNum(splitTotal)}
                          </span>
                        </p>
                        <Input
                          label="Transaction cost"
                          name={`draw-cost-${d.id}`}
                          type="number"
                          min="0"
                          step="0.01"
                          inputMode="decimal"
                          value={f.cost}
                          onChange={(e) =>
                            setD({ cost: e.target.value })
                          }
                          placeholder="0.00"
                        />
                        {Number(f.cost) > 0 &&
                          channelKeys.length > 1 && (
                            <ModeSelect
                              id={`draw-cost-mode-${d.id}`}
                              label="Charge fee to"
                              value={
                                f.costMode ||
                                splitKeys[0] ||
                                channelKeys[0]
                              }
                              onChange={(v) =>
                                setD({ costMode: v })
                              }
                              methods={channelKeys}
                            />
                          )}
                        <div className="grid grid-cols-2 gap-3">
                          <Input
                            label="Received by"
                            name={`draw-recv-${d.id}`}
                            value={f.receivedBy}
                            onChange={(e) =>
                              setD({
                                receivedBy:
                                  e.target.value.toUpperCase(),
                              })
                            }
                            placeholder="RECIPIENT NAME"
                            required
                          />
                          <Input
                            label="Note"
                            name={`draw-note-${d.id}`}
                            value={f.note}
                            onChange={(e) =>
                              setD({
                                note: e.target.value.toUpperCase(),
                              })
                            }
                            placeholder="E.G. DEPOSIT SLIP NO."
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
                {["splits", "received_by", "amount"].map((f) =>
                  fieldError(formError, f) ? (
                    <p
                      key={f}
                      className="mt-1 text-sm text-rose-500"
                    >
                      {fieldError(formError, f)}
                    </p>
                  ) : null
                )}
              </div>
            )}

            <Input
              label="Note"
              name="edit_till_note"
              value={note}
              onChange={(e) => setNote(e.target.value.toUpperCase())}
              placeholder="OPTIONAL NOTE"
              error={fieldError(formError, "note")}
            />
            <Input
              label="Variance reason"
              name="edit_variance_reason"
              value={reason}
              onChange={(e) => setReason(e.target.value.toUpperCase())}
              placeholder="OPTIONAL AUDIT NOTE"
              error={fieldError(formError, "variance_reason")}
            />

            {closed && (
              <Input
                label="Verifying employee's 6-digit code"
                name="verify_code"
                type="password"
                inputMode="numeric"
                maxLength={6}
                value={code}
                onChange={(e) =>
                  setCode(e.target.value.replace(/\D/g, ""))
                }
                placeholder="——————"
                hint="Another employee must authorise this edit — enter their code, not your own."
                error={fieldError(formError, "code")}
                required
                autoComplete="one-time-code"
                data-1p-ignore="true"
                data-lpignore="true"
              />
            )}

            {formError?.message && !formError?.data && (
              <p className="text-sm text-rose-500">{formError.message}</p>
            )}
            {fieldError(formError, "detail") && (
              <p className="text-sm text-rose-500">
                {fieldError(formError, "detail")}
              </p>
            )}
            {fieldError(formError, "non_field_errors") && (
              <p className="text-sm text-rose-500">
                {fieldError(formError, "non_field_errors")}
              </p>
            )}

            <Button type="submit" loading={submitting} className="w-full">
              Save changes
            </Button>
          </form>
        </Card>
      </div>
    </div>,
    document.body
  );
}
