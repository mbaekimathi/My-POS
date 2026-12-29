import { Pencil, ScanBarcode, X } from "lucide-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../lib/api";
import { cleanQty, qtyInput } from "../lib/num";
import {
  normalizePhone,
  phoneDraft,
  PHONE_PLACEHOLDER,
} from "../lib/phone";
import {
  featureEnabled,
  useFeatureSections,
} from "../lib/sections";
import { stockSettingsOf } from "../lib/stockSettings";
import { stockBranchToken, withStockBranch } from "../lib/stockBranch";
import { useAuth } from "../context/AuthContext";
import LiveSuggestInput from "./LiveSuggestInput";
import { Badge, Button, Card, Input } from "./ui";

const inputCls =
  "w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 shadow-sm transition-all placeholder:text-slate-400 hover:border-slate-300 focus:border-indigo-500 focus:outline-none focus:ring-4 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:placeholder:text-slate-500 dark:hover:border-white/20 dark:focus:border-indigo-400";

const KIND_META = {
  STOCK_IN: { label: "STOCK IN", tone: "emerald" },
  STOCK_OUT: { label: "STOCK OUT", tone: "rose" },
  TRADE_OUT: { label: "TRADE OUT", tone: "amber" },
  TRANSFER: { label: "TRANSFER", tone: "indigo" },
  PRODUCED: { label: "PRODUCED", tone: "violet" },
};

const fmtDT = (v) =>
  new Date(v).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });

function fieldError(err, field) {
  const v = err?.data?.[field];
  if (!v) return null;
  return Array.isArray(v) ? v[0] : String(v);
}

function FieldLabel({ children, required }) {
  return (
    <span className="block text-sm font-semibold text-slate-700 dark:text-slate-300">
      {children}
      {required && <span className="text-rose-500"> *</span>}
    </span>
  );
}

export default function MovementEditModal({
  open,
  movement,
  onClose,
  onSaved,
}) {
  const { user } = useAuth();
  const feats = useFeatureSections();
  // "Production" is a trade reason only while the company uses the
  // production section — a movement already recorded as one keeps the
  // option so its reason survives an edit.
  const productionOn = featureEnabled(feats, "production_management");
  const kind = movement?.kind;
  const meta = KIND_META[kind] ?? { label: kind, tone: "slate" };

  const [qty, setQty] = useState("");
  const [buyingPrice, setBuyingPrice] = useState("");
  const [supplier, setSupplier] = useState({
    id: null,
    name: "",
    contact: "",
  });
  const [paid, setPaid] = useState("");
  const [reason, setReason] = useState("");
  const [returned, setReturned] = useState("");
  const [returnedAmount, setReturnedAmount] = useState("");
  const [tradeReason, setTradeReason] = useState("");
  const [party, setParty] = useState({ id: null, name: "", contact: "" });
  const [code, setCode] = useState("");
  const [settings, setSettings] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState(null);

  useEffect(() => {
    if (!open || !movement) return;
    setQty(qtyInput(movement.qty));
    setBuyingPrice(movement.buying_price ?? "");
    setSupplier({
      id: movement.supplier ?? null,
      name: movement.supplier_name ?? "",
      contact: phoneDraft(movement.supplier_contact ?? ""),
    });
    setPaid(
      movement.paid == null ? "" : movement.paid ? "YES" : "NO"
    );
    setReason(movement.reason ?? "");
    setReturned(
      movement.money_returned == null
        ? ""
        : movement.money_returned
          ? "YES"
          : "NO"
    );
    setReturnedAmount(movement.returned_amount ?? "");
    setTradeReason(movement.trade_reason ?? "");
    setParty({
      id: movement.trade_party ?? null,
      name: movement.trade_party_name ?? "",
      contact: phoneDraft(movement.trade_party_contact ?? ""),
    });
    setCode("");
    setFormError(null);
    setSubmitting(false);
    api("/stock-settings/")
      .then((d) => setSettings(d.settings))
      .catch(() => {});
  }, [open, movement]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const trackSerials = Boolean(movement?.track_serials);
  const serials = movement?.serials ?? [];

  const cfg = stockSettingsOf(settings, movement?.section);
  const showSupplier = cfg.supplier !== "OFF";
  const supplierRequired = cfg.supplier === "REQUIRED";
  const showPrice = cfg.buying_price !== "OFF";
  const priceRequired = cfg.buying_price === "REQUIRED";
  const showReason = cfg.stock_out_reason !== "OFF";
  const reasonRequired = cfg.stock_out_reason === "REQUIRED";
  const showParty = cfg.trade_party !== "OFF";
  const partyRequired =
    cfg.trade_party === "REQUIRED" ||
    (showParty && tradeReason === "OTHER");

  const fail = (field, message) => {
    setFormError({ data: { [field]: [message] } });
    return true;
  };

  const submit = async (e) => {
    e.preventDefault();
    setFormError(null);

    const q = Number(qty);
    if (!(q > 0)) {
      fail("qty", "Enter a quantity greater than zero.");
      return;
    }
    if (!/^\d{6}$/.test(code)) {
      fail("code", "Enter your 6-digit code to save changes.");
      return;
    }

    const body = { code, qty: q };
    if (kind === "STOCK_IN") {
      if (supplierRequired && !supplier.name.trim()) {
        fail("supplier", "Enter the supplier's name.");
        return;
      }
      if (supplierRequired && !paid) {
        fail("paid", "Select whether the supplier was paid.");
        return;
      }
      if (
        priceRequired &&
        (buyingPrice === "" || !(Number(buyingPrice) >= 0))
      ) {
        fail("buying_price", "Enter the buying price.");
        return;
      }
      if (showSupplier && supplier.name.trim()) {
        if (
          supplier.contact.trim() &&
          !normalizePhone(supplier.contact)
        ) {
          fail(
            "supplier",
            "Enter a valid supplier phone, e.g. +254712345678."
          );
          return;
        }
        body.supplier = supplier.id
          ? { id: supplier.id, contact: supplier.contact }
          : { name: supplier.name, contact: supplier.contact };
        if (paid) body.paid = paid === "YES";
      }
      if (showPrice) {
        body.buying_price =
          buyingPrice === "" ? null : Number(buyingPrice);
      }
    } else if (kind === "STOCK_OUT") {
      if (reasonRequired && !reason.trim()) {
        fail("reason", "Enter the reason for the stock out.");
        return;
      }
      if (!returned) {
        fail("money_returned", "Select whether money was returned.");
        return;
      }
      if (returned === "YES" && !(Number(returnedAmount) > 0)) {
        fail("returned_amount", "Enter the amount that was returned.");
        return;
      }
      if (showReason) body.reason = reason;
      body.money_returned = returned === "YES";
      body.returned_amount =
        returned === "YES" ? Number(returnedAmount) : null;
    } else if (kind === "TRADE_OUT") {
      if (!tradeReason) {
        fail("trade_reason", "Select the reason for the trade.");
        return;
      }
      if (partyRequired && !party.name.trim()) {
        fail(
          "trade_party",
          tradeReason === "OTHER"
            ? "Enter the trader's name."
            : "Enter the details of the person who picked the items."
        );
        return;
      }
      if (
        tradeReason === "OTHER" &&
        showParty &&
        !normalizePhone(party.contact)
      ) {
        fail(
          "trade_party",
          "Enter a valid trader's phone number, e.g. +254712345678."
        );
        return;
      }
      if (
        tradeReason === "PRODUCTION" &&
        showParty &&
        party.contact.trim() &&
        !normalizePhone(party.contact)
      ) {
        fail(
          "trade_party",
          "Enter a valid phone number, e.g. +254712345678."
        );
        return;
      }
      body.trade_reason = tradeReason;
      if (showParty) {
        body.trade_party = party.name.trim()
          ? party.id
            ? { id: party.id, contact: party.contact }
            : { name: party.name, contact: party.contact }
          : null;
      }
      body.reason = reason;
    } else {
      body.reason = reason;
    }

    setSubmitting(true);
    try {
      const saved = await api(
        withStockBranch(
          `/stock-movements/${movement.id}/`,
          stockBranchToken(user)
        ),
        { method: "PATCH", body }
      );
      onSaved?.(saved);
    } catch (err) {
      setFormError(err);
    } finally {
      setSubmitting(false);
    }
  };

  if (!open || !movement) return null;

  return createPortal(
    <div className="fixed inset-x-0 top-0 z-50 flex h-dvh items-center justify-center p-4">
      <div
        className="absolute inset-0 bg-slate-950/50 backdrop-blur-sm"
        onClick={onClose}
      />
      <div className="scroll-slim relative max-h-[90dvh] w-full max-w-lg animate-menu-pop overflow-y-auto">
        <Card>
          <div className="flex items-center justify-between border-b border-slate-200/80 px-5 py-4 dark:border-white/5">
            <div className="flex items-center gap-2.5">
              <Pencil className="h-4.5 w-4.5 text-indigo-600 dark:text-indigo-400" />
              <h3 className="font-display font-semibold">Edit Movement</h3>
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
            <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 dark:border-white/10 dark:bg-white/5">
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-slate-800 dark:text-slate-100">
                  {movement.item_name}
                </p>
                <p className="mt-0.5 truncate text-xs text-slate-400">
                  {fmtDT(movement.created_at)} · recorded by{" "}
                  {movement.created_by_name || "—"}
                  {movement.is_edited &&
                    ` · last edited by ${movement.edited_by_name || "—"}`}
                </p>
              </div>
              <Badge tone={meta.tone} className="shrink-0">
                {meta.label}
              </Badge>
            </div>

            <Input
              label={`Quantity (${movement.unit_of_measure})`}
              name="qty"
              type="text"
              inputMode="decimal"
              value={qty}
              onChange={(e) => setQty(cleanQty(e.target.value))}
              placeholder="0"
              hint={
                trackSerials
                  ? "Serial-tracked — the quantity is the number of serials and can't be edited."
                  : "Changing the quantity adjusts the recorded stock by the difference."
              }
              error={fieldError(formError, "qty")}
              disabled={trackSerials}
              className="disabled:cursor-not-allowed disabled:opacity-60"
              required
            />

            {trackSerials && (
              <div className="space-y-1.5">
                <FieldLabel>Serial numbers</FieldLabel>
                {serials.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-slate-200 px-3.5 py-2.5 text-xs text-slate-400 dark:border-white/10 dark:text-slate-500">
                    This movement was recorded before serials were stored
                    on it — see the item's serial tracking page.
                  </p>
                ) : (
                  <ol className="scroll-slim max-h-44 space-y-1 overflow-y-auto">
                    {serials.map((sn) => (
                      <li
                        key={sn}
                        className="flex items-center gap-2 rounded-lg bg-slate-50 px-3 py-1.5 dark:bg-white/5"
                      >
                        <ScanBarcode className="h-3.5 w-3.5 shrink-0 text-indigo-500 dark:text-indigo-400" />
                        <span className="truncate text-xs font-semibold tracking-wide text-slate-700 dark:text-slate-200">
                          {sn}
                        </span>
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            )}

            {kind === "STOCK_IN" && (
              <>
                {showPrice && (
                  <Input
                    label="Buying price"
                    name="buying_price"
                    type="number"
                    min="0"
                    step="0.01"
                    inputMode="decimal"
                    value={buyingPrice}
                    onChange={(e) => setBuyingPrice(e.target.value)}
                    placeholder="0.00"
                    error={fieldError(formError, "buying_price")}
                    required={priceRequired}
                  />
                )}
                {showSupplier && (
                  <>
                    <LiveSuggestInput
                      id="edit-supplier-name"
                      label="Supplier name"
                      required={supplierRequired}
                      value={supplier.name}
                      onChange={(v) =>
                        setSupplier((s) => ({ ...s, id: null, name: v }))
                      }
                      onPick={(s) =>
                        setSupplier({
                          id: s.id,
                          name: s.name,
                          contact: phoneDraft(s.contact ?? ""),
                        })
                      }
                      endpoint="/suppliers/"
                      placeholder="TYPE SUPPLIER NAME"
                      inputCls={`${inputCls} uppercase`}
                      error={fieldError(formError, "supplier")}
                      hint={
                        supplier.id
                          ? "Existing supplier account selected."
                          : supplier.name.trim()
                            ? "A new supplier account will be created."
                            : "Pick a suggestion or type a new supplier."
                      }
                    />
                    <LiveSuggestInput
                      id="edit-supplier-contact"
                      label="Supplier contact"
                      value={supplier.contact}
                      onChange={(v) =>
                        setSupplier((s) => ({ ...s, contact: v }))
                      }
                      onPick={(s) =>
                        setSupplier({
                          id: s.id,
                          name: s.name,
                          contact: phoneDraft(s.contact ?? ""),
                        })
                      }
                      endpoint="/suppliers/"
                      pickValue={(s) => s.contact}
                      placeholder={PHONE_PLACEHOLDER}
                      inputCls={`${inputCls} uppercase`}
                      phone
                      hint={
                        supplier.id
                          ? "Existing supplier account selected — edits update its contact."
                          : "Suggestions match name or contact."
                      }
                    />
                    <div className="space-y-1.5">
                      <FieldLabel required={supplierRequired}>Paid?</FieldLabel>
                      <select
                        value={paid}
                        onChange={(e) => setPaid(e.target.value)}
                        className={inputCls}
                      >
                        <option value="">Select…</option>
                        <option value="YES">Paid</option>
                        <option value="NO">Not paid — on credit</option>
                      </select>
                      {fieldError(formError, "paid") && (
                        <p className="text-xs text-rose-500">
                          {fieldError(formError, "paid")}
                        </p>
                      )}
                    </div>
                  </>
                )}
              </>
            )}

            {kind === "STOCK_OUT" && (
              <>
                {showReason && (
                  <div className="space-y-1.5">
                    <FieldLabel required={reasonRequired}>
                      Reason for stock out
                    </FieldLabel>
                    <input
                      value={reason}
                      onChange={(e) =>
                        setReason(e.target.value.toUpperCase())
                      }
                      placeholder="E.G. DAMAGED, EXPIRED, RETURNED"
                      autoComplete="off"
                      className={`${inputCls} uppercase`}
                    />
                    {fieldError(formError, "reason") && (
                      <p className="text-xs text-rose-500">
                        {fieldError(formError, "reason")}
                      </p>
                    )}
                  </div>
                )}
                <div className="space-y-1.5">
                  <FieldLabel required>Money returned?</FieldLabel>
                  <select
                    value={returned}
                    onChange={(e) => setReturned(e.target.value)}
                    className={inputCls}
                  >
                    <option value="">Select…</option>
                    <option value="NO">No</option>
                    <option value="YES">Yes</option>
                  </select>
                  {fieldError(formError, "money_returned") && (
                    <p className="text-xs text-rose-500">
                      {fieldError(formError, "money_returned")}
                    </p>
                  )}
                </div>
                {returned === "YES" && (
                  <Input
                    label="Amount returned"
                    name="returned_amount"
                    type="number"
                    min="0"
                    step="0.01"
                    inputMode="decimal"
                    value={returnedAmount}
                    onChange={(e) => setReturnedAmount(e.target.value)}
                    placeholder="0.00"
                    error={fieldError(formError, "returned_amount")}
                    required
                  />
                )}
              </>
            )}

            {kind === "TRADE_OUT" && (
              <>
                <div className="space-y-1.5">
                  <FieldLabel required>Reason for trade</FieldLabel>
                  <select
                    value={tradeReason}
                    onChange={(e) => setTradeReason(e.target.value)}
                    className={inputCls}
                  >
                    <option value="">Select…</option>
                    {(productionOn || tradeReason === "PRODUCTION") && (
                      <option value="PRODUCTION">Production</option>
                    )}
                    <option value="OTHER">Other</option>
                  </select>
                  {fieldError(formError, "trade_reason") && (
                    <p className="text-xs text-rose-500">
                      {fieldError(formError, "trade_reason")}
                    </p>
                  )}
                </div>
                {tradeReason === "PRODUCTION" && showParty && (
                  <>
                    <LiveSuggestInput
                      id="edit-party-name"
                      label={
                        partyRequired
                          ? "Picked up by"
                          : "Picked up by (optional)"
                      }
                      required={partyRequired}
                      value={party.name}
                      onChange={(v) =>
                        setParty((p) => ({ ...p, id: null, name: v }))
                      }
                      onPick={(s) =>
                        setParty({
                          id: s.id,
                          name: s.name,
                          contact: phoneDraft(s.contact ?? ""),
                        })
                      }
                      endpoint="/trade-parties/"
                      placeholder="TYPE PERSON'S NAME"
                      inputCls={`${inputCls} uppercase`}
                      error={fieldError(formError, "trade_party")}
                      hint={
                        party.id
                          ? "Existing account selected — edits update its contact."
                          : party.name.trim()
                            ? "A new trade out account will be created."
                            : "Pick a suggestion or type a name."
                      }
                    />
                    <div className="space-y-1.5">
                      <FieldLabel>Person's contact</FieldLabel>
                      <input
                        type="tel"
                        inputMode="tel"
                        value={party.contact}
                        onChange={(e) =>
                          setParty((p) => ({
                            ...p,
                            contact: phoneDraft(e.target.value),
                          }))
                        }
                        placeholder={PHONE_PLACEHOLDER}
                        autoComplete="off"
                        className={`${inputCls} uppercase`}
                      />
                    </div>
                  </>
                )}
                {tradeReason === "OTHER" && showParty && (
                  <>
                    <LiveSuggestInput
                      id="edit-party-name"
                      label="Trader's name"
                      required
                      value={party.name}
                      onChange={(v) =>
                        setParty((p) => ({ ...p, id: null, name: v }))
                      }
                      onPick={(s) =>
                        setParty({
                          id: s.id,
                          name: s.name,
                          contact: phoneDraft(s.contact ?? ""),
                        })
                      }
                      endpoint="/trade-parties/"
                      placeholder="TYPE TRADER'S NAME"
                      inputCls={`${inputCls} uppercase`}
                      error={fieldError(formError, "trade_party")}
                      hint={
                        party.id
                          ? "Existing trader account selected — edits update its contact."
                          : party.name.trim()
                            ? "A new trader account will be created."
                            : "Pick a suggestion or type a new trader."
                      }
                    />
                    <LiveSuggestInput
                      id="edit-party-contact"
                      label="Trader's phone number"
                      required
                      value={party.contact}
                      onChange={(v) =>
                        setParty((p) => ({ ...p, contact: v }))
                      }
                      onPick={(s) =>
                        setParty({
                          id: s.id,
                          name: s.name,
                          contact: phoneDraft(s.contact ?? ""),
                        })
                      }
                      endpoint="/trade-parties/"
                      pickValue={(s) => s.contact}
                      placeholder={PHONE_PLACEHOLDER}
                      phone
                      inputCls={`${inputCls} uppercase`}
                      hint={
                        party.id
                          ? "Existing trader account selected — edits update its contact."
                          : "Suggestions match name or phone number."
                      }
                    />
                  </>
                )}
                <div className="space-y-1.5">
                  <FieldLabel>Note</FieldLabel>
                  <input
                    value={reason}
                    onChange={(e) =>
                      setReason(e.target.value.toUpperCase())
                    }
                    placeholder="OPTIONAL NOTE"
                    autoComplete="off"
                    className={`${inputCls} uppercase`}
                  />
                </div>
              </>
            )}

            {(kind === "TRANSFER" || kind === "PRODUCED") && (
              <div className="space-y-1.5">
                <FieldLabel>Note</FieldLabel>
                <input
                  value={reason}
                  onChange={(e) => setReason(e.target.value.toUpperCase())}
                  placeholder="OPTIONAL NOTE"
                  autoComplete="off"
                  className={`${inputCls} uppercase`}
                />
                {fieldError(formError, "reason") && (
                  <p className="text-xs text-rose-500">
                    {fieldError(formError, "reason")}
                  </p>
                )}
              </div>
            )}

            <Input
              label="Your 6-digit code"
              name="code"
              type="password"
              inputMode="numeric"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
              placeholder="——————"
              hint="Required to save changes — identifies who edited this movement."
              error={fieldError(formError, "code")}
              required
              autoComplete="one-time-code"
              data-1p-ignore="true"
              data-lpignore="true"
            />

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
