import {
  ArrowLeft,
  ArrowLeftRight,
  Barcode,
  Boxes,
  ChevronDown,
  Loader2,
  PackageMinus,
  PackagePlus,
  Plus,
  RotateCcw,
  Search,
  Share2,
  Truck,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../lib/api";
import { normalizePhone, phoneDraft } from "../lib/phone";
import {
  PAYMENT_METHOD_MODES,
  posSettingsOf,
} from "../lib/posSettings";
import { printReceipt, printSupplierTicket } from "../lib/printer";
import {
  featureEnabled,
  useFeatureSections,
} from "../lib/sections";
import CodeInput from "./CodeInput";
import LiveSuggestInput from "./LiveSuggestInput";
import SupplierReceiptModal, {
  buildSupplierDoc,
} from "./SupplierReceiptModal";
import { Button, Card, Input, PhoneInput } from "./ui";

const inputCls =
  "w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 shadow-sm transition-all hover:border-slate-300 focus:border-indigo-500 focus:outline-none focus:ring-4 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:hover:border-white/20 dark:focus:border-indigo-400";

// Tighter variant for item rows + paired detail fields — same border/
// ring language at a smaller footprint so more fits on screen.
const compactCls =
  "w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm text-slate-900 shadow-sm transition-all hover:border-slate-300 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:hover:border-white/20 dark:focus:border-indigo-400";

const ACTIONS = {
  STOCK_IN: {
    label: "Stock In",
    submit: "Stock in",
    icon: PackagePlus,
    blurb: "Receive stock from a supplier.",
    tile: "hover:border-emerald-300 hover:bg-emerald-50/60 dark:hover:border-emerald-500/40 dark:hover:bg-emerald-500/10",
    chip: "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
    iconCls: "text-emerald-600 dark:text-emerald-400",
  },
  STOCK_OUT: {
    label: "Stock Out",
    submit: "Stock out",
    icon: PackageMinus,
    blurb: "Take stock out — damaged, returned or written-off.",
    tile: "hover:border-rose-300 hover:bg-rose-50/60 dark:hover:border-rose-500/40 dark:hover:bg-rose-500/10",
    chip: "bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300",
    iconCls: "text-rose-600 dark:text-rose-400",
  },
  TRADE: {
    label: "Trade",
    submit: "Trade out",
    icon: ArrowLeftRight,
    blurb: "Trade stock out for production or to another party.",
    tile: "hover:border-amber-300 hover:bg-amber-50/60 dark:hover:border-amber-500/40 dark:hover:bg-amber-500/10",
    chip: "bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300",
    iconCls: "text-amber-600 dark:text-amber-400",
  },
  TRANSFER: {
    label: "Transfer",
    submit: "Dispatch transfer",
    icon: Truck,
    blurb: "Move stock to another branch.",
    tile: "hover:border-indigo-300 hover:bg-indigo-50/60 dark:hover:border-indigo-500/40 dark:hover:bg-indigo-500/10",
    chip: "bg-indigo-100 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300",
    iconCls: "text-indigo-600 dark:text-indigo-400",
  },
};

// Fallback until the context fetch lands — mirrors
// STOCK_SETTINGS_DEFAULTS backend-side.
const DEFAULT_CONFIG = {
  supplier: "REQUIRED",
  buying_price: "REQUIRED",
  stock_out_reason: "REQUIRED",
  trade_party: "OPTIONAL",
};

const fmtNum = (v) =>
  Number(v).toLocaleString(undefined, { maximumFractionDigits: 6 });

function fieldError(err, field) {
  const v = err?.data?.[field];
  if (!v) return null;
  return Array.isArray(v) ? v[0] : String(v);
}

const firstErr = (d) => {
  if (!d) return null;
  if (typeof d === "string") return d;
  if (Array.isArray(d)) return firstErr(d[0]);
  if (typeof d === "object") return firstErr(Object.values(d)[0]);
  return String(d);
};

function stockLabel(item) {
  if (item.track_serials) {
    const n = (item.available_serials ?? []).length;
    return `${n} serial${n === 1 ? "" : "s"}`;
  }
  if (!item.track_stock) return "∞";
  const q = Number(item.stock_qty ?? 0);
  return `${fmtNum(q)} in stock`;
}

/* Serial chip picker — stock-in accepts typed/scanned serials (they
   register as new); the out-kinds pick from the item's available
   serials, with typing for a barcode-scan add. */
function SerialPicker({ item, isIn, serials, setSerials, input, setInput }) {
  const available = item.available_serials ?? [];
  const toggle = (s) =>
    setSerials((p) =>
      p.includes(s) ? p.filter((x) => x !== s) : [...p, s]
    );
  const add = (s) => {
    const v = s.trim().toUpperCase();
    if (v && !serials.includes(v)) setSerials((p) => [...p, v]);
    setInput("");
  };
  const onKey = (e) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    add(input);
  };
  return (
    <div className="space-y-2">
      <input
        value={input}
        onChange={(e) => setInput(e.target.value.toUpperCase())}
        onKeyDown={onKey}
        placeholder={
          isIn ? "TYPE OR SCAN A SERIAL NUMBER" : "SCAN A SERIAL TO PICK"
        }
        autoComplete="off"
        className={`${inputCls} uppercase`}
      />
      {serials.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {serials.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => toggle(s)}
              className="inline-flex items-center gap-1 rounded-full bg-indigo-600 px-2.5 py-1 text-xs font-bold text-white"
            >
              {s}
              <X className="h-3 w-3" />
            </button>
          ))}
        </div>
      )}
      {!isIn && available.length > 0 && (
        <div className="scroll-slim max-h-36 overflow-y-auto rounded-xl border border-slate-200 dark:border-white/10">
          <ul className="divide-y divide-slate-100 dark:divide-white/5">
            {available.map((s) => {
              const on = serials.includes(s);
              return (
                <li key={s}>
                  <button
                    type="button"
                    onClick={() => toggle(s)}
                    className={`flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-sm font-semibold transition-colors ${
                      on
                        ? "bg-indigo-50 text-indigo-700 dark:bg-indigo-500/10 dark:text-indigo-300"
                        : "hover:bg-slate-50 dark:hover:bg-white/5"
                    }`}
                  >
                    <Barcode className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                    <span className="flex-1 truncate">{s}</span>
                    {on && <span className="text-[10px] font-bold">PICKED</span>}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}

/* Collapsible supplier details — hidden until the user taps the icon
   row; required configs keep the asterisk on the label so it can't be
   forgotten. */
function SupplierDetails({
  open,
  onToggle,
  required,
  supplier,
  setSupplier,
  paid,
  setPaid,
  paymentMode,
  setPaymentMode,
  fromTill,
  setFromTill,
  payAmount,
  setPayAmount,
  methods,
  linesTotal,
  onShare,
  endpoint,
  token,
  error,
}) {
  return (
    <div className="space-y-3">
      <button
        type="button"
        onClick={onToggle}
        className="flex w-full items-center gap-2.5 rounded-xl border border-dashed border-slate-300 px-3.5 py-2.5 text-left text-sm font-semibold text-slate-600 transition-colors hover:border-indigo-300 hover:text-indigo-600 dark:border-white/15 dark:text-slate-300 dark:hover:border-indigo-400/50 dark:hover:text-indigo-300"
      >
        <Truck className="h-4 w-4 shrink-0" />
        <span className="flex-1">
          Supplier details
          {required && <span className="text-rose-500"> *</span>}
        </span>
        {supplier.name.trim() && !open && (
          <span className="max-w-40 truncate text-xs font-bold text-indigo-600 dark:text-indigo-400">
            {supplier.name}
          </span>
        )}
        <ChevronDown
          className={`h-4 w-4 shrink-0 transition-transform ${open ? "rotate-180" : ""}`}
        />
      </button>
      {open && (
        <div className="space-y-2.5">
          <div className="grid grid-cols-2 gap-2.5">
            <LiveSuggestInput
              id="stock-supplier"
              label="Supplier"
              required={required}
              value={supplier.name}
              onChange={(v) =>
                setSupplier({ id: null, name: v, contact: supplier.contact })
              }
              onPick={(s) =>
                setSupplier({
                  id: s.id,
                  name: s.name,
                  contact: phoneDraft(s.contact || ""),
                })
              }
              endpoint={endpoint}
              token={token}
              placeholder="SUPPLIER NAME"
              inputCls={`${inputCls} uppercase`}
              error={error}
            />
            <PhoneInput
              label="Supplier contact"
              name="supplier_contact"
              value={supplier.contact}
              onChange={(e) =>
                setSupplier({ ...supplier, contact: e.target.value })
              }
            />
          </div>
          {setPaid && (
            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <FieldLabel small required={required}>
                  Supplier paid?
                </FieldLabel>
                <select
                  value={paid}
                  onChange={(e) => setPaid(e.target.value)}
                  className={compactCls}
                >
                  <option value="">Select…</option>
                  <option value="YES">Paid</option>
                  <option value="NO">On credit</option>
                </select>
              </div>
              {paid === "YES" && setPaymentMode ? (
                <div className="space-y-1">
                  <FieldLabel small required>
                    Paid from the till?
                  </FieldLabel>
                  <select
                    value={fromTill}
                    onChange={(e) => setFromTill(e.target.value)}
                    className={compactCls}
                  >
                    <option value="">Select…</option>
                    <option value="YES">Yes — from the till</option>
                    <option value="NO">No — paid another way</option>
                  </select>
                </div>
              ) : (
                <div />
              )}
            </div>
          )}
          {paid === "YES" && fromTill === "YES" && (
            <p className="text-[11px] leading-snug text-amber-600 dark:text-amber-400">
              Recorded as an expense — it leaves the open till's expected
              balance.
            </p>
          )}
          {paid === "YES" && setPaymentMode && fromTill === "YES" && (
            <>
              <div className="grid grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <FieldLabel small required>
                    Paid via
                  </FieldLabel>
                  <select
                    value={paymentMode}
                    onChange={(e) => setPaymentMode(e.target.value)}
                    className={compactCls}
                  >
                    <option value="">Select…</option>
                    {PAYMENT_METHOD_MODES.filter(([m]) =>
                      (methods ?? []).includes(m)
                    ).map(([v, label]) => (
                      <option key={v} value={v}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <FieldLabel small required={!(linesTotal > 0)}>
                    Amount paid
                  </FieldLabel>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    inputMode="decimal"
                    value={payAmount}
                    onChange={(e) => setPayAmount(e.target.value)}
                    placeholder={fmtNum(linesTotal)}
                    className={compactCls}
                  />
                </div>
              </div>
              <p className="text-[11px] leading-snug text-slate-400">
                Amount paid defaults to the stock-in value.
              </p>
            </>
          )}
          {paid === "YES" && fromTill === "NO" && onShare && (
            <>
              <button
                type="button"
                onClick={onShare}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#25d366] px-3.5 py-2.5 text-sm font-bold text-white shadow-sm transition-colors hover:bg-[#1fb959] focus:outline-none focus:ring-4 focus:ring-[#25d366]/30"
              >
                <Share2 className="h-4 w-4 shrink-0" />
                Share via WhatsApp
              </button>
              <p className="text-[11px] leading-snug text-slate-400">
                Sends the stock-in details and items to a WhatsApp
                contact of your choice.
              </p>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/* Till-side stock activity — the branch-token version of the Stock
   pages. Pick an activity, live-search the branch's counter catalog and
   stack up as many item lines as needed, then fill the activity's
   shared details; every batch is signed with an employee's 6-digit code
   (created_by / sent_by server-side). The modal stays mounted so an
   accidental close keeps the draft — Clear wipes it manually. */
export default function BranchStockModal({
  open,
  onClose,
  onSaved,
  branch,
  token,
}) {
  const [action, setAction] = useState(null);
  const [ctx, setCtx] = useState(null);
  const [itemSearch, setItemSearch] = useState("");
  const [searchFocused, setSearchFocused] = useState(false);
  const [results, setResults] = useState(null);
  const [searching, setSearching] = useState(false);
  const searchBoxRef = useRef(null);
  const [searchRect, setSearchRect] = useState(null);
  const [lines, setLines] = useState([]);

  const [supplier, setSupplier] = useState({
    id: null,
    name: "",
    contact: "",
  });
  const [supplierOpen, setSupplierOpen] = useState(false);
  const [paid, setPaid] = useState("");
  const [paymentMode, setPaymentMode] = useState("");
  const [fromTill, setFromTill] = useState("");
  const [payAmount, setPayAmount] = useState("");
  const [receiptDoc, setReceiptDoc] = useState(null);
  const [reason, setReason] = useState("");
  const [returned, setReturned] = useState("");
  const [returnedAmount, setReturnedAmount] = useState("");
  const [tradeReason, setTradeReason] = useState("");
  const [party, setParty] = useState({ id: null, name: "", contact: "" });
  const [targetBranch, setTargetBranch] = useState("");
  const [note, setNote] = useState("");
  const [code, setCode] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState(null);

  const posCfg = posSettingsOf(branch);
  const feats = useFeatureSections();
  const productionOn = featureEnabled(feats, "production_management");
  // The branch's activated payment channels — the "Paid via" list and
  // the till channels a till-paid stock-in can leave through.
  const payMethods = posCfg.payment_methods ?? [];

  // Fresh context (transfer targets + field config) on each open —
  // serial availability and branch list can change between opens.
  useEffect(() => {
    if (!open || !branch?.id) return;
    api(`/branches/${branch.id}/stock/`, { token })
      .then(setCtx)
      .catch(() => setCtx(null));
  }, [open, branch?.id, token]);

  // Switching the activity resets the per-activity fields — lines don't
  // carry between kinds.
  useEffect(() => {
    if (!action) return;
    setLines([]);
    setItemSearch("");
    setResults(null);
    setSupplier({ id: null, name: "", contact: "" });
    setSupplierOpen(false);
    setPaid("");
    setPaymentMode("");
    setFromTill("");
    setPayAmount("");
    setReason("");
    setReturned("");
    setReturnedAmount("");
    setTradeReason(productionOn ? "PRODUCTION" : "OTHER");
    setParty({ id: null, name: "", contact: "" });
    setTargetBranch("");
    setNote("");
    setFormError(null);
  }, [action, productionOn]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  // Live item search — the branch's counter catalog, debounced. The
  // suggestions only surface while a query is typed (floating dropdown,
  // not an in-flow list).
  useEffect(() => {
    if (!open || !branch?.id || !action || !itemSearch.trim()) {
      setResults(null);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const t = setTimeout(async () => {
      try {
        const data = await api(
          `/branches/${branch.id}/stock/items/?q=${encodeURIComponent(
            itemSearch.trim()
          )}`,
          { token }
        );
        if (!cancelled) setResults(data);
      } catch {
        if (!cancelled) setResults([]);
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [itemSearch, action, open, branch?.id, token]);

  // Track the search box's viewport position — the suggestion list is
  // portalled to <body> so it floats past the modal's scroll container
  // instead of being clipped by it.
  useEffect(() => {
    if (!searchFocused || !itemSearch.trim()) return;
    const update = () => {
      const el = searchBoxRef.current;
      if (el) setSearchRect(el.getBoundingClientRect());
    };
    update();
    window.addEventListener("scroll", update, true);
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update, true);
      window.removeEventListener("resize", update);
    };
  }, [searchFocused, itemSearch]);

  const cfg = ctx?.config ?? DEFAULT_CONFIG;
  const a = action ? ACTIONS[action] : null;
  const isIn = action === "STOCK_IN";
  const isOut =
    action === "STOCK_OUT" || action === "TRADE" || action === "TRANSFER";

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

  const pickItem = (it) => {
    setLines((p) =>
      p.some((l) => l.item.id === it.id)
        ? p
        : [
            ...p,
            {
              item: it,
              qty: "",
              serials: [],
              serialInput: "",
              price:
                it.last_buying_price != null
                  ? String(it.last_buying_price)
                  : "",
            },
          ]
    );
    setFormError(null);
  };

  const updateLine = (id, patch) =>
    setLines((p) =>
      p.map((l) => (l.item.id === id ? { ...l, ...patch } : l))
    );

  const removeLine = (id) =>
    setLines((p) => p.filter((l) => l.item.id !== id));

  const resetDraft = () => {
    setAction(null);
    setItemSearch("");
    setResults(null);
    setLines([]);
    setSupplier({ id: null, name: "", contact: "" });
    setSupplierOpen(false);
    setPaid("");
    setPaymentMode("");
    setFromTill("");
    setPayAmount("");
    setReason("");
    setReturned("");
    setReturnedAmount("");
    setTradeReason(productionOn ? "PRODUCTION" : "OTHER");
    setParty({ id: null, name: "", contact: "" });
    setTargetBranch("");
    setNote("");
    setCode("");
    setFormError(null);
  };

  const lineFor = (l) =>
    l.item.track_serials
      ? { item: l.item.id, serials: l.serials }
      : { item: l.item.id, qty: Number(l.qty) };

  const addedIds = new Set(lines.map((l) => l.item.id));
  const suggestions = (results ?? []).filter(
    (it) => !addedIds.has(it.id)
  );

  // The stock-in's purchase value — the default "Amount paid" for a
  // paid delivery (serial-tracked lines count their picked serials).
  const linesTotal = lines.reduce(
    (s, l) =>
      s +
      (l.item.track_serials ? l.serials.length : Number(l.qty || 0)) *
        (l.price !== "" && l.price != null ? Number(l.price) : 0),
    0
  );

  // Opens WhatsApp's share sheet with the stock-in laid out as a
  // message — the sender picks the contact inside WhatsApp (supplier,
  // manager, …). Offered when the supplier was paid outside the till,
  // where no payment channel/amount is recorded.
  const shareStockIn = () => {
    const stamp = new Date().toLocaleString(undefined, {
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
    const itemLines = lines.map((l, i) => {
      const qty = l.item.track_serials
        ? l.serials.length
        : Number(l.qty || 0);
      const price =
        l.price !== "" && l.price != null ? Number(l.price) : null;
      let s = `${i + 1}. ${l.item.name} — ${fmtNum(qty)} ${
        l.item.unit_of_measure ?? ""
      }`.trimEnd();
      if (price != null)
        s += ` @ ${fmtNum(price)} = ${fmtNum(qty * price)}`;
      if (l.item.track_serials && l.serials.length)
        s += `\n   Serials: ${l.serials.join(", ")}`;
      return s;
    });
    const msg = [
      `*STOCK IN — ${branch.name ?? "BRANCH"}*`,
      stamp,
      "",
      supplier.name.trim() && `*Supplier:* ${supplier.name.trim()}`,
      supplier.contact.trim() &&
        `*Contact:* ${supplier.contact.trim()}`,
      "*Paid:* Yes — paid another way",
      "",
      `*Items (${lines.length}):*`,
      ...itemLines,
      "",
      `*Total: ${fmtNum(linesTotal)}*`,
    ]
      .filter((x) => x !== false && x != null)
      .join("\n");
    window.open(
      `https://wa.me/?text=${encodeURIComponent(msg)}`,
      "_blank",
      "noopener,noreferrer"
    );
  };

  const submit = async (e) => {
    e.preventDefault();
    setFormError(null);
    if (lines.length === 0) {
      setFormError("Add at least one item.");
      return;
    }
    for (const l of lines) {
      if (l.item.track_serials) {
        if (l.serials.length === 0) {
          setFormError(
            `Scan or pick the serial numbers for "${l.item.name}".`
          );
          return;
        }
      } else {
        if (!(Number(l.qty) > 0)) {
          setFormError(`Enter a quantity for "${l.item.name}".`);
          return;
        }
        if (
          isOut &&
          l.item.track_stock &&
          Number(l.qty) > Number(l.item.stock_qty ?? 0)
        ) {
          setFormError(
            `Not enough "${l.item.name}" — only ${fmtNum(
              l.item.stock_qty ?? 0
            )} available.`
          );
          return;
        }
      }
      if (
        isIn &&
        priceRequired &&
        (l.price === "" || !(Number(l.price) >= 0))
      ) {
        setFormError(`Enter the buying price for "${l.item.name}".`);
        return;
      }
    }
    if (code.length !== 6) {
      setFormError("Enter your 6-digit code to sign the entry.");
      return;
    }

    let body = { code, lines: lines.map(lineFor) };
    let url = `/branches/${branch.id}/stock-movements/`;
    if (action === "STOCK_IN") {
      if (supplierRequired && !supplier.name.trim()) {
        setSupplierOpen(true);
        setFormError("Open supplier details and enter the supplier's name.");
        return;
      }
      if (supplierRequired && !paid) {
        setSupplierOpen(true);
        setFormError("Select whether the supplier was paid.");
        return;
      }
      body = { ...body, kind: "STOCK_IN" };
      if (showPrice) {
        body.lines = lines.map((l) => {
          const line = lineFor(l);
          if (l.price !== "") line.buying_price = Number(l.price);
          return line;
        });
      }
      if (showSupplier && supplier.name.trim()) {
        if (supplier.contact.trim() && !normalizePhone(supplier.contact)) {
          setSupplierOpen(true);
          setFormError(
            "Enter a valid supplier phone, e.g. +254712345678."
          );
          return;
        }
        body.supplier = supplier.id
          ? { id: supplier.id, contact: supplier.contact }
          : { name: supplier.name, contact: supplier.contact };
        if (paid) body.paid = paid === "YES";
        if (paid === "YES") {
          if (!fromTill) {
            setSupplierOpen(true);
            setFormError(
              "Select whether the payment came from the till."
            );
            return;
          }
          body.paid_from_till = fromTill === "YES";
          if (fromTill === "YES") {
            if (!paymentMode) {
              setSupplierOpen(true);
              setFormError(
                "Select the payment method the supplier was paid through."
              );
              return;
            }
            const amount =
              payAmount !== "" ? Number(payAmount) : linesTotal;
            if (!(amount > 0)) {
              setSupplierOpen(true);
              setFormError("Enter the amount paid to the supplier.");
              return;
            }
            body.payment_mode = paymentMode;
            body.payment_amount = amount;
          }
        }
      }
    } else if (action === "STOCK_OUT") {
      if (reasonRequired && !reason.trim()) {
        setFormError("Enter the reason for the stock out.");
        return;
      }
      if (!returned) {
        setFormError("Select whether the money was returned.");
        return;
      }
      if (returned === "YES" && !(Number(returnedAmount) > 0)) {
        setFormError("Enter the amount that was returned.");
        return;
      }
      body = {
        ...body,
        kind: "STOCK_OUT",
        reason,
        money_returned: returned === "YES",
        returned_amount:
          returned === "YES" ? Number(returnedAmount) : null,
      };
    } else if (action === "TRADE") {
      if (!tradeReason) {
        setFormError("Select the reason for the trade.");
        return;
      }
      if (partyRequired && !party.name.trim()) {
        setFormError(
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
        setFormError(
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
        setFormError(
          "Enter a valid phone number, e.g. +254712345678."
        );
        return;
      }
      body = {
        ...body,
        kind: "TRADE_OUT",
        trade_reason: tradeReason,
        trade_party:
          showParty && party.name.trim()
            ? party.id
              ? { id: party.id, contact: party.contact }
              : { name: party.name, contact: party.contact }
            : null,
      };
    } else {
      if (!targetBranch) {
        setFormError("Pick the destination branch.");
        return;
      }
      url = `/branches/${branch.id}/stock-transfers/`;
      body = {
        code,
        target_branch: Number(targetBranch),
        note,
        lines: lines.map(lineFor),
      };
    }

    setSubmitting(true);
    try {
      const created = await api(url, { method: "POST", token, body });
      onSaved?.();
      if (action === "STOCK_IN" && body.supplier && created?.length) {
        // Keep the modal open behind the supplier's receipt — paid
        // deliveries print a payment receipt, credit ones a pending
        // goods-received note; Done then closes both.
        setReceiptDoc(
          buildSupplierDoc(created, {
            header: {
              name: branch.name,
              lines: [branch.location, branch.contact, branch.email].filter(
                Boolean
              ),
            },
            store: branch.name,
          })
        );
      } else {
        resetDraft();
        onClose();
      }
    } catch (err) {
      setFormError(firstErr(err.data) ?? err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const printDoc = async () => {
    if (!receiptDoc) return;
    const sent = await printSupplierTicket(
      posCfg.printer,
      receiptDoc
    ).catch(() => false);
    if (!sent) await printReceipt();
  };

  const closeReceipt = () => {
    setReceiptDoc(null);
    resetDraft();
    onClose();
  };

  if (!open || !branch?.id) return null;

  const suggestionsEl =
    searchFocused && itemSearch.trim() !== "" && searchRect
      ? createPortal(
          <ul
            className="scroll-slim fixed z-[60] divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-xl shadow-slate-900/10 dark:divide-white/5 dark:border-white/10 dark:bg-slate-900 dark:shadow-black/40"
            style={{
              top: searchRect.bottom + 6,
              left: searchRect.left,
              width: searchRect.width,
              maxHeight: Math.min(
                384,
                window.innerHeight - searchRect.bottom - 12
              ),
            }}
          >
            {results === null ? (
              <li className="px-4 py-4 text-center text-xs text-slate-400">
                Searching…
              </li>
            ) : suggestions.length === 0 ? (
              <li className="px-4 py-4 text-center text-xs text-slate-400">
                {results.length > 0
                  ? "All matches are already added."
                  : "No items match."}
              </li>
            ) : (
              suggestions.map((it) => (
                <li key={it.id}>
                  <button
                    type="button"
                    onClick={() => pickItem(it)}
                    className="flex w-full items-center gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-slate-50 dark:hover:bg-white/5"
                  >
                    <Plus className="h-4 w-4 shrink-0 text-slate-300" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold">
                        {it.name}
                      </p>
                      <p className="truncate text-[11px] text-slate-400">
                        {it.category?.name ?? "Other"} ·{" "}
                        {it.unit_of_measure}
                        {it.track_serials && " · SERIAL"}
                      </p>
                    </div>
                    <span className="shrink-0 text-[11px] font-bold text-slate-500 dark:text-slate-400">
                      {stockLabel(it)}
                    </span>
                  </button>
                </li>
              ))
            )}
          </ul>,
          document.body
        )
      : null;

  return (
    <>
      {createPortal(
        <div className="fixed inset-x-0 top-0 z-50 flex h-dvh items-center justify-center p-4">
      <div
        className="absolute inset-0 bg-slate-950/50 backdrop-blur-sm"
        onClick={onClose}
      />
      <div className="relative w-full max-w-xl animate-menu-pop">
        <Card className="flex max-h-[92dvh] flex-col overflow-hidden">
          <div className="flex shrink-0 items-center justify-between border-b border-slate-200/80 px-5 py-3 dark:border-white/5">
            <div className="flex items-center gap-2.5">
              {a ? (
                <a.icon className={`h-4.5 w-4.5 ${a.iconCls}`} />
              ) : (
                <Boxes className="h-4.5 w-4.5 text-indigo-600 dark:text-indigo-400" />
              )}
              <h3 className="font-display font-semibold">
                {a ? a.label : "Stock"}
              </h3>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={resetDraft}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-white/10"
                aria-label="Clear draft"
                title="Clear draft"
              >
                <RotateCcw className="h-4.5 w-4.5" />
              </button>
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-white/10"
                aria-label="Close"
              >
                <X className="h-4.5 w-4.5" />
              </button>
            </div>
          </div>

          {!action ? (
            <div className="scroll-slim min-h-0 flex-1 space-y-3 overflow-y-auto p-5">
              <p className="text-xs font-bold uppercase tracking-wide text-slate-400">
                What are you doing?
              </p>
              <div className="grid grid-cols-2 gap-2.5">
                {Object.entries(ACTIONS).map(([key, act]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setAction(key)}
                    className={`flex flex-col items-start gap-2 rounded-xl border border-slate-200 p-3.5 text-left transition-colors dark:border-white/10 ${act.tile}`}
                  >
                    <act.icon className={`h-5 w-5 ${act.iconCls}`} />
                    <span className="text-sm font-bold">{act.label}</span>
                    <span className="text-[11px] leading-snug text-slate-400">
                      {key === "TRADE" && !productionOn
                        ? "Trade stock out to another party."
                        : act.blurb}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <>
            <form
              id="stock-activity-form"
              onSubmit={submit}
              className="scroll-slim flex min-h-0 flex-1 flex-col overflow-y-auto"
            >
              <div className="shrink-0 space-y-3 px-5 pt-4">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setAction(null)}
                    className="inline-flex items-center gap-1 text-xs font-bold text-slate-400 transition-colors hover:text-slate-600 dark:hover:text-slate-300"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    Activities
                  </button>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide ${a.chip}`}
                  >
                    {a.label}
                  </span>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="stock-item-search"
                    className="block text-sm font-semibold text-slate-700 dark:text-slate-300"
                  >
                    Add items <span className="text-rose-500">*</span>
                  </label>
                  <div className="relative" ref={searchBoxRef}>
                    <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      id="stock-item-search"
                      value={itemSearch}
                      onChange={(e) =>
                        setItemSearch(e.target.value.toUpperCase())
                      }
                      onFocus={() => setSearchFocused(true)}
                      onBlur={() =>
                        setTimeout(() => setSearchFocused(false), 150)
                      }
                      placeholder="SEARCH ITEMS"
                      autoComplete="off"
                      autoFocus
                      className={`${inputCls} pl-10 uppercase`}
                    />
                    {searching && (
                      <Loader2 className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-slate-400" />
                    )}
                  </div>
                </div>
              </div>

              {/* The picked items keep their own scroll region — it
                  claims the leftover height so a long batch stays
                  manageable and the details below can't push it away. */}
              {lines.length > 0 && (
                <div className="scroll-slim mx-5 mt-3 min-h-[5.5rem] flex-1 space-y-1.5 overflow-y-auto">
                  <p className="text-xs font-bold uppercase tracking-wide text-slate-400">
                    Items ({lines.length})
                  </p>
                  {lines.map((l) => (
                    <div
                      key={l.item.id}
                      className="rounded-lg border border-slate-200 px-3 py-2 dark:border-white/10"
                    >
                      <div className="flex items-center gap-2">
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[13px] font-semibold leading-tight">
                            {l.item.name}
                          </p>
                          <p className="truncate text-[11px] leading-tight text-slate-400">
                            {l.item.category?.name ?? "Other"} ·{" "}
                            {l.item.unit_of_measure} · {stockLabel(l.item)}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => removeLine(l.item.id)}
                          className="shrink-0 rounded-lg p-1 text-slate-300 transition-colors hover:bg-rose-50 hover:text-rose-500 dark:hover:bg-rose-500/10"
                          aria-label={`Remove ${l.item.name}`}
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </div>

                      {l.item.track_serials ? (
                        <div className="mt-1.5">
                          <SerialPicker
                            item={l.item}
                            isIn={isIn}
                            serials={l.serials}
                            setSerials={(fn) =>
                              updateLine(l.item.id, {
                                serials:
                                  typeof fn === "function"
                                    ? fn(l.serials)
                                    : fn,
                              })
                            }
                            input={l.serialInput}
                            setInput={(v) =>
                              updateLine(l.item.id, { serialInput: v })
                            }
                          />
                        </div>
                      ) : (
                        <div
                          className={`mt-1.5 grid gap-2 ${
                            isIn && showPrice
                              ? "grid-cols-2"
                              : "grid-cols-1"
                          }`}
                        >
                          <div className="space-y-0.5">
                            <FieldLabel small required>
                              {isIn
                                ? "Quantity in"
                                : action === "TRANSFER"
                                  ? "Qty to send"
                                  : "Quantity"}
                            </FieldLabel>
                            <input
                              type="number"
                              min="0.000001"
                              step="any"
                              inputMode="decimal"
                              value={l.qty}
                              onChange={(e) =>
                                updateLine(l.item.id, {
                                  qty: e.target.value,
                                })
                              }
                              placeholder="0"
                              className={compactCls}
                            />
                          </div>
                          {isIn && showPrice && (
                            <div className="space-y-0.5">
                              <FieldLabel small required={priceRequired}>
                                Buying price
                              </FieldLabel>
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                inputMode="decimal"
                                value={l.price}
                                onChange={(e) =>
                                  updateLine(l.item.id, {
                                    price: e.target.value,
                                  })
                                }
                                placeholder="0.00"
                                className={compactCls}
                              />
                            </div>
                          )}
                        </div>
                      )}
                      {l.item.track_serials && isIn && showPrice && (
                        <div className="mt-1.5 space-y-0.5">
                          <FieldLabel small required={priceRequired}>
                            Buying price (each)
                          </FieldLabel>
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            inputMode="decimal"
                            value={l.price}
                            onChange={(e) =>
                              updateLine(l.item.id, {
                                price: e.target.value,
                              })
                            }
                            placeholder="0.00"
                            className={compactCls}
                          />
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {/* Details sit in a capped region that scrolls on its
                  own — with items picked it can grow (supplier paid-by
                  fields) without taking over the modal. */}
              <div
                className={
                  lines.length > 0
                    ? "scroll-slim mt-3 max-h-[42dvh] min-h-14 shrink space-y-3 overflow-y-auto px-5 pb-4"
                    : "scroll-slim mt-3 min-h-0 flex-1 space-y-3 overflow-y-auto px-5 pb-4"
                }
              >
              {action === "STOCK_IN" && showSupplier && (
                <SupplierDetails
                  open={supplierOpen}
                  onToggle={() => setSupplierOpen((v) => !v)}
                  required={supplierRequired}
                  supplier={supplier}
                  setSupplier={setSupplier}
                  paid={paid}
                  setPaid={setPaid}
                  paymentMode={paymentMode}
                  setPaymentMode={setPaymentMode}
                  fromTill={fromTill}
                  setFromTill={setFromTill}
                  payAmount={payAmount}
                  setPayAmount={setPayAmount}
                  methods={payMethods}
                  linesTotal={linesTotal}
                  onShare={shareStockIn}
                  endpoint={`/branches/${branch.id}/suppliers/`}
                  token={token}
                  error={fieldError(formError, "supplier")}
                />
              )}

              {action === "STOCK_OUT" && (
                <>
                  {showReason && (
                    <Input
                      label="Reason"
                      name="reason"
                      value={reason}
                      onChange={(e) =>
                        setReason(e.target.value.toUpperCase())
                      }
                      placeholder="WHY IS THE STOCK LEAVING?"
                      required={reasonRequired}
                    />
                  )}
                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="space-y-1">
                      <FieldLabel small required>
                        Money returned?
                      </FieldLabel>
                      <select
                        value={returned}
                        onChange={(e) => setReturned(e.target.value)}
                        className={compactCls}
                      >
                        <option value="">Select…</option>
                        <option value="YES">Yes — money came back</option>
                        <option value="NO">No</option>
                      </select>
                    </div>
                    {returned === "YES" ? (
                      <Input
                        label="Amount returned"
                        name="returned_amount"
                        type="number"
                        min="0.01"
                        step="0.01"
                        inputMode="decimal"
                        value={returnedAmount}
                        onChange={(e) =>
                          setReturnedAmount(e.target.value)
                        }
                        placeholder="0.00"
                        required
                      />
                    ) : (
                      <div />
                    )}
                  </div>
                </>
              )}

              {action === "TRADE" && (
                <>
                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="space-y-1">
                      <FieldLabel small required>
                        Trade reason
                      </FieldLabel>
                      <select
                        value={tradeReason}
                        onChange={(e) => setTradeReason(e.target.value)}
                        className={compactCls}
                      >
                        {productionOn && (
                          <option value="PRODUCTION">Production</option>
                        )}
                        <option value="OTHER">Other</option>
                      </select>
                    </div>
                    {showParty ? (
                      <PhoneInput
                        label="Phone"
                        name="party_contact"
                        value={party.contact}
                        onChange={(e) =>
                          setParty({
                            ...party,
                            contact: e.target.value,
                          })
                        }
                        required={tradeReason === "OTHER"}
                      />
                    ) : (
                      <div />
                    )}
                  </div>
                  {showParty && (
                    <LiveSuggestInput
                      id="stock-party"
                      label={
                        tradeReason === "PRODUCTION"
                          ? "Picked by"
                          : "Trader"
                      }
                      required={partyRequired}
                      value={party.name}
                      onChange={(v) =>
                        setParty({
                          id: null,
                          name: v,
                          contact: party.contact,
                        })
                      }
                      onPick={(s) =>
                        setParty({
                          id: s.id,
                          name: s.name,
                          contact: phoneDraft(s.contact || ""),
                        })
                      }
                      endpoint={`/branches/${branch.id}/trade-parties/`}
                      token={token}
                      placeholder={
                        tradeReason === "PRODUCTION"
                          ? "WHO PICKED THE ITEMS?"
                          : "TRADER NAME"
                      }
                      inputCls={`${inputCls} uppercase`}
                    />
                  )}
                </>
              )}

              {action === "TRANSFER" && (
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <FieldLabel small required>
                      To branch
                    </FieldLabel>
                    <select
                      value={targetBranch}
                      onChange={(e) =>
                        setTargetBranch(e.target.value)
                      }
                      className={compactCls}
                    >
                      <option value="">Select…</option>
                      {(ctx?.branches ?? []).map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name}
                          {b.location ? ` — ${b.location}` : ""}
                        </option>
                      ))}
                    </select>
                  </div>
                  <Input
                    label="Note"
                    name="note"
                    value={note}
                    onChange={(e) =>
                      setNote(e.target.value.toUpperCase())
                    }
                    placeholder="OPTIONAL DISPATCH NOTE"
                  />
                </div>
              )}
              </div>
            </form>

            {/* Signature + submit sit outside the scrolling form —
                pinned to the modal's foot no matter how tall the items
                or details grow. */}
            <div className="shrink-0 border-t border-slate-200/80 px-5 py-3 dark:border-white/5">
              {formError && (
                <p className="mb-2 text-sm text-rose-500">
                  {typeof formError === "string"
                    ? formError
                    : (firstErr(formError?.data) ?? formError.message)}
                </p>
              )}
              <div className="flex items-end gap-3">
                <div className="min-w-0 flex-1">
                  <CodeInput
                    label="Your 6-digit code (signature)"
                    masked
                    value={code}
                    onChange={setCode}
                    autoComplete="off"
                    required
                  />
                </div>
                <Button
                  type="submit"
                  form="stock-activity-form"
                  loading={submitting}
                  className="shrink-0 whitespace-nowrap"
                  disabled={lines.length === 0}
                >
                  {a.submit}
                  {lines.length > 1 ? ` ${lines.length} items` : ""}
                </Button>
              </div>
            </div>
            </>
          )}
            </Card>
          </div>
        </div>,
        document.body
      )}
      {suggestionsEl}
      <SupplierReceiptModal
        doc={receiptDoc}
        paper={posCfg.printer?.paper}
        onPrint={printDoc}
        onClose={closeReceipt}
      />
    </>
  );
}

function FieldLabel({ children, required, small }) {
  return (
    <span
      className={`block font-semibold text-slate-700 dark:text-slate-300 ${
        small ? "text-[11px] uppercase tracking-wide" : "text-sm"
      }`}
    >
      {children}
      {required && <span className="text-rose-500"> *</span>}
    </span>
  );
}
