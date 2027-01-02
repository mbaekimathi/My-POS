import { ArrowLeftRight, HandCoins, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { useAuth } from "../context/AuthContext";
import { api } from "../lib/api";
import { initialBranchPick, useBranchPick } from "../lib/branchPick";
import { cleanQty, qtyInput } from "../lib/num";
import {
  MOBILE_MODES,
  modalBranch,
  ModeSelect,
  usePaymentMethods,
} from "./DrawingModal";
import { Button, Card, Input } from "./ui";

const inputCls =
  "w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 shadow-sm transition-all hover:border-slate-300 focus:border-indigo-500 focus:outline-none focus:ring-4 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:hover:border-white/20 dark:focus:border-indigo-400";

const cellCls =
  "w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-sm text-right tabular-nums text-slate-900 shadow-sm transition-all placeholder:text-slate-300 focus:outline-none focus:ring-2 focus:ring-amber-500/15 focus:border-amber-500 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:placeholder:text-slate-600 dark:focus:border-amber-400";

const selectCls = inputCls;

const fmtNum = (v) =>
  Number(v).toLocaleString(undefined, { maximumFractionDigits: 6 });

const fmtMoney = (v) =>
  Number(v).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

function fieldError(err, field) {
  const v = err?.data?.[field];
  if (!v) return null;
  return Array.isArray(v) ? v[0] : String(v);
}

/** Settle a trader account — take back stock they still hold (Trade
 *  back in) or receive the money for it (payment books into the
 *  picked branch's till). `outstanding` is the detail payload's
 *  per-item ledger: [{item, item_name, unit_of_measure, section,
 *  branch_name, track_serials, qty, unit_price, value}]. */
export default function TradeSettleModal({
  open,
  mode: initialMode = "PAY",
  onClose,
  onSaved,
  trader,
  outstanding = [],
}) {
  const { user } = useAuth();
  const [mode, setMode] = useState(initialMode);
  const [qty, setQty] = useState({});
  const [price, setPrice] = useState({});
  const [serials, setSerials] = useState({});
  const [payMode, setPayMode] = useState("CASH");
  const [mpesaCode, setMpesaCode] = useState("");
  const [note, setNote] = useState("");
  const [branch, setBranch] = useBranchPick(user);
  const [branches, setBranches] = useState([]);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState(null);

  useEffect(() => {
    if (!open) return;
    setMode(initialMode);
    setQty({});
    setPrice({});
    setSerials({});
    setPayMode("CASH");
    setMpesaCode("");
    setNote("");
    setBranch(initialBranchPick(user));
    setFormError(null);
    setSubmitting(false);
    api("/branches/")
      .then((list) => {
        setBranches(list);
        // One branch till — the only place the money could go.
        if (list?.length === 1) {
          setBranch(String(list[0].id));
        }
      })
      .catch(() => setBranches([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialMode, setBranch, user]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const methods = usePaymentMethods(
    modalBranch(branches, undefined, branch)
  );
  const activeMode = methods.includes(payMode) ? payMode : methods[0];
  const paying = mode === "PAY";

  // Serial-tracked items return by their serial numbers — the scanned
  // list IS the quantity, so no separate qty input for those rows.
  const serialList = (itemId) =>
    (serials[itemId] ?? "")
      .split(/[\n,]+/)
      .map((s) => s.trim())
      .filter(Boolean);
  const takeOf = (o) =>
    o.track_serials && !paying
      ? serialList(o.item).length
      : qty[o.item] === "" || qty[o.item] == null
        ? 0
        : Number(qty[o.item]);

  const lines = useMemo(
    () =>
      outstanding
        .map((o) => ({
          ...o,
          held: Number(o.qty),
          take: takeOf(o),
          each:
            price[o.item] === "" || price[o.item] == null
              ? Number(o.unit_price)
              : Number(price[o.item]),
        }))
        .filter((l) => l.take > 0),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [outstanding, qty, price, serials, mode]
  );
  const totalQty = lines.reduce((s, l) => s + l.take, 0);
  const totalAmount = lines.reduce((s, l) => s + l.take * l.each, 0);
  const overHeld = lines
    .filter((l) => l.take > l.held)
    .map((l) => l.item_name);

  const submit = async (e) => {
    e.preventDefault();
    setFormError(null);
    if (!lines.length) {
      setFormError({
        message: "Enter a quantity for at least one item.",
      });
      return;
    }
    if (overHeld.length) {
      setFormError({
        message: `More than held: ${overHeld.join(", ")}.`,
      });
      return;
    }
    const body =
      mode === "PAY"
        ? {
            lines: lines.map((l) => ({
              item: l.item,
              qty: l.take,
              price: l.each,
            })),
            mode: activeMode,
            mpesa_code: mpesaCode,
            branch: branch || null,
            note,
          }
        : {
            lines: lines.map((l) => ({
              item: l.item,
              qty: l.take,
              ...(l.track_serials
                ? { serials: serialList(l.item) }
                : {}),
            })),
            note,
          };
    if (mode === "PAY" && !(totalAmount > 0)) {
      setFormError({ message: "Enter an amount for the payment." });
      return;
    }
    if (
      mode === "PAY" &&
      MOBILE_MODES.has(activeMode) &&
      !mpesaCode.trim()
    ) {
      setFormError({
        data: { mpesa_code: ["Enter the M-Pesa transaction code."] },
      });
      return;
    }
    setSubmitting(true);
    try {
      const saved = await api(
        `/trade-accounts/${trader.id}/${
          mode === "PAY" ? "pay" : "trade-in"
        }/`,
        { method: "POST", body }
      );
      onSaved?.(saved);
      onClose();
    } catch (err) {
      setFormError(err);
    } finally {
      setSubmitting(false);
    }
  };

  if (!open) return null;

  return createPortal(
    <div className="fixed inset-x-0 top-0 z-50 flex h-dvh items-center justify-center p-4">
      <div
        className="absolute inset-0 bg-slate-950/50 backdrop-blur-sm"
        onClick={onClose}
      />
      <div className="scroll-slim relative max-h-[90dvh] w-full max-w-2xl animate-menu-pop overflow-y-auto">
        <Card>
          <div className="flex items-center justify-between border-b border-slate-200/80 px-5 py-4 dark:border-white/5">
            <div className="flex items-center gap-2.5">
              <ArrowLeftRight className="h-4.5 w-4.5 text-amber-600 dark:text-amber-400" />
              <h3 className="font-display font-semibold">
                Settle — {trader?.name}
              </h3>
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
            <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-100 p-1 dark:bg-white/5">
              {[
                ["TRADE_IN", "Trade back in"],
                ["PAY", "Receive payment"],
              ].map(([v, label]) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setMode(v)}
                  className={`rounded-lg px-3 py-2 text-sm font-semibold transition-all ${
                    mode === v
                      ? v === "PAY"
                        ? "bg-gradient-to-r from-emerald-600 to-teal-600 text-white shadow-md shadow-emerald-600/30"
                        : "bg-gradient-to-r from-amber-500 to-orange-600 text-white shadow-md shadow-amber-600/30"
                      : "text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {paying
                ? "Enter the qty of each item being paid for — the money books into the till."
                : "Enter the qty of each item the trader is returning — it goes back into stock."}
            </p>

            <div className="overflow-hidden rounded-xl border border-slate-200 dark:border-white/10">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200/80 bg-slate-50/60 text-[10px] font-bold uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                    <th className="px-3.5 py-2.5">Item</th>
                    <th className="w-24 px-2 py-2.5 text-right">
                      Held
                    </th>
                    <th className="w-28 px-2 py-2.5 text-right">
                      Qty
                    </th>
                    {paying && (
                      <th className="w-28 px-2 py-2.5 text-right">
                        Price
                      </th>
                    )}
                    {paying && (
                      <th className="w-28 px-3.5 py-2.5 text-right">
                        Amount
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                  {outstanding.map((o) => {
                    const take = takeOf(o);
                    const each =
                      price[o.item] === "" || price[o.item] == null
                        ? Number(o.unit_price)
                        : Number(price[o.item]);
                    return (
                      <tr key={o.item}>
                        <td className="px-3.5 py-2.5">
                          <p className="font-medium">
                            {o.item_name}
                            <span className="ml-1.5 text-xs font-normal text-slate-400">
                              {o.unit_of_measure}
                            </span>
                          </p>
                          <p className="text-[11px] text-slate-400">
                            {o.section === "SHELF" ? "Shelf" : "Counter"}
                            {o.branch_name ? ` · ${o.branch_name}` : ""}
                          </p>
                          {o.track_serials && !paying && (
                            <textarea
                              rows={1}
                              value={serials[o.item] ?? ""}
                              onChange={(e) =>
                                setSerials((s) => ({
                                  ...s,
                                  [o.item]: e.target.value,
                                }))
                              }
                              placeholder="SERIALS — COMMA OR NEW LINES"
                              className={`${cellCls} mt-1.5 text-left font-mono text-xs uppercase`}
                            />
                          )}
                        </td>
                        <td className="px-2 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() =>
                              setQty((q) => ({
                                ...q,
                                [o.item]: qtyInput(o.qty),
                              }))
                            }
                            className="tabular-nums text-slate-500 underline-offset-2 hover:text-amber-600 hover:underline dark:text-slate-400"
                            title="Settle the whole held qty"
                          >
                            {fmtNum(o.qty)}
                          </button>
                        </td>
                        <td className="px-2 py-2.5">
                          {o.track_serials && !paying ? (
                            <p className="py-1.5 text-right font-semibold tabular-nums">
                              {take || "0"}
                            </p>
                          ) : (
                            <input
                              type="text"
                              inputMode="decimal"
                              value={qty[o.item] ?? ""}
                              onChange={(e) =>
                                setQty((q) => ({
                                  ...q,
                                  [o.item]: cleanQty(e.target.value),
                                }))
                              }
                              placeholder="0"
                              className={cellCls}
                            />
                          )}
                        </td>
                        {paying && (
                          <td className="px-2 py-2.5">
                            <input
                              type="text"
                              inputMode="decimal"
                              value={price[o.item] ?? ""}
                              onChange={(e) =>
                                setPrice((p) => ({
                                  ...p,
                                  [o.item]: cleanQty(
                                    e.target.value
                                  ),
                                }))
                              }
                              placeholder={qtyInput(o.unit_price)}
                              className={cellCls}
                            />
                          </td>
                        )}
                        {paying && (
                          <td className="px-3.5 py-2.5 text-right font-semibold tabular-nums">
                            {take > 0 ? fmtMoney(take * each) : "—"}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {paying && (
              <>
                <ModeSelect
                  id="trade-pay-mode"
                  label="Paid via"
                  value={activeMode}
                  onChange={setPayMode}
                  methods={methods}
                />
                {MOBILE_MODES.has(activeMode) && (
                  <Input
                    label="M-Pesa code"
                    name="mpesa_code"
                    value={mpesaCode}
                    onChange={(e) =>
                      setMpesaCode(e.target.value.toUpperCase())
                    }
                    placeholder="E.G. SGH4K2X9LM"
                    error={fieldError(formError, "mpesa_code")}
                    required
                  />
                )}
                {branches.length > 0 && (
                  <div className="space-y-1.5">
                    <label
                      htmlFor="trade-pay-branch"
                      className="block text-sm font-semibold text-slate-700 dark:text-slate-300"
                    >
                      Paid into branch till
                    </label>
                    <select
                      id="trade-pay-branch"
                      value={branch}
                      onChange={(e) => setBranch(e.target.value)}
                      className={selectCls}
                    >
                      <option value="" disabled>
                        Select the branch till…
                      </option>
                      {branches.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name} — {b.location}
                        </option>
                      ))}
                    </select>
                    <p className="text-[11px] text-slate-400">
                      The payment is converted into a sale receipt on
                      that branch.
                    </p>
                  </div>
                )}
              </>
            )}

            <Input
              label="Note"
              name="note"
              value={note}
              onChange={(e) => setNote(e.target.value.toUpperCase())}
              placeholder={
                paying
                  ? "E.G. SETTLES ITEMS TAKEN 12 DEC"
                  : "E.G. RETURNED UNSOLD STOCK"
              }
              error={fieldError(formError, "note")}
            />

            {lines.length > 0 && (
              <div className="flex items-center justify-between rounded-xl bg-slate-50 px-4 py-3 text-sm dark:bg-white/5">
                <span className="font-semibold text-slate-600 dark:text-slate-300">
                  {paying ? "Total to receive" : "Units coming back"}
                </span>
                <span className="font-display font-bold tabular-nums">
                  {paying
                    ? `KES ${fmtMoney(totalAmount)}`
                    : `${fmtNum(totalQty)} units`}
                </span>
              </div>
            )}

            {formError?.message && !formError?.data && (
              <p className="text-sm text-rose-500">{formError.message}</p>
            )}
            {fieldError(formError, "lines") && (
              <p className="text-sm text-rose-500">
                {fieldError(formError, "lines")}
              </p>
            )}
            {fieldError(formError, "detail") && (
              <p className="text-sm text-rose-500">
                {fieldError(formError, "detail")}
              </p>
            )}
            {fieldError(formError, "branch") && (
              <p className="text-sm text-rose-500">
                {fieldError(formError, "branch")}
              </p>
            )}
            {fieldError(formError, "mode") && (
              <p className="text-sm text-rose-500">
                {fieldError(formError, "mode")}
              </p>
            )}

            <Button
              type="submit"
              variant={paying ? "success" : "primary"}
              loading={submitting}
              className={`w-full ${
                paying
                  ? ""
                  : "bg-gradient-to-r from-amber-500 to-orange-600 shadow-amber-600/30 hover:from-amber-400 hover:to-orange-500"
              }`}
            >
              <HandCoins className="h-4 w-4" />
              {paying ? "Receive payment" : "Trade back in"}
            </Button>
          </form>
        </Card>
      </div>
    </div>,
    document.body
  );
}
