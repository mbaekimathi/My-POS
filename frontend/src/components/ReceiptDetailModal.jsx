import {
  ArrowLeftRight,
  ArrowRight,
  BadgeCheck,
  Ban,
  Bike,
  ChevronDown,
  Clock,
  FileCheck2,
  Loader2,
  Printer,
  ReceiptText,
  ScanBarcode,
  Vault,
  X,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { api, hasPerm, roleBase } from "../lib/api";
import { qtyInput } from "../lib/num";
import { receiptLabel } from "../lib/receiptNo";
import {
  normalizePhone,
  phoneDraft,
  PHONE_PLACEHOLDER,
} from "../lib/phone";
import {
  deliveryEnabled,
  payThroughLines,
  posSettingsOf,
  tillRequired,
} from "../lib/posSettings";
import {
  currentPosition,
  estimateRoute,
  fmtDuration,
  mapsKey,
} from "../lib/gmaps";
import { printReceipt } from "../lib/printer";
import { warmReceiptPdfLibs } from "../lib/receiptPdf";
import { useDefaultPosSettings } from "./DrawingModal";
import { QRCodeSVG } from "qrcode.react";
import Barcode from "./Barcode";
import CodePromptModal from "./CodePromptModal";
import PaymentForm, { MODE_LABELS } from "./PaymentForm";
import LiveSuggestInput from "./LiveSuggestInput";
import PlaceSuggestInput from "./PlaceSuggestInput";
import SerialPickModal from "./SerialPickModal";
import {
  DeliveryBadge,
  KIND_TONES,
  PAYABLE_KINDS,
  STATUS_LABELS,
  STATUS_TONES,
  receiptTitle,
} from "./receiptMeta";
import {
  Badge,
  Button,
  Card,
  ErrorState,
  Spinner,
} from "./ui";

const fmtNum = (v) =>
  Number(v).toLocaleString(undefined, { maximumFractionDigits: 6 });

const fmtMoney = (v) =>
  Number(v).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const fmtDT = (v) =>
  new Date(v).toLocaleString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

const inputCls =
  "w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 shadow-sm transition-all placeholder:text-slate-400 hover:border-slate-300 focus:border-indigo-500 focus:outline-none focus:ring-4 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:placeholder:text-slate-500 dark:hover:border-white/20 dark:focus:border-indigo-400";

const CHANGE_KINDS = [
  { key: "SALE", label: "Sale" },
  { key: "CREDIT", label: "Credit" },
  { key: "GIFT", label: "Gift" },
];

const CHANGE_STATUSES = [
  { key: "CONFIRMED", label: "Confirmed" },
  { key: "PENDING", label: "Pending" },
  { key: "CANCELLED", label: "Cancelled" },
];

const STATUS_BADGE_TONES = { ...STATUS_TONES, CANCELLED: "rose" };
const STATUS_BADGE_LABELS = { ...STATUS_LABELS, CANCELLED: "Cancelled" };

/* ---------- receipt paper decorations ---------- */

function Zigzag({ flip = false }) {
  const points = Array.from(
    { length: 41 },
    (_, i) => `${i * 2.5},${i % 2 === 0 ? 8 : 0}`
  ).join(" ");
  return (
    <svg
      viewBox="0 0 100 8"
      preserveAspectRatio="none"
      aria-hidden
      className={`block h-2 w-full shrink-0 text-white ${flip ? "rotate-180" : ""}`}
    >
      <polygon points={points} fill="currentColor" />
    </svg>
  );
}

/* ---------- modal ---------- */

export default function ReceiptDetailModal({
  saleId,
  onClose,
  onChanged,
  etimsInvoice = false,
  // KRA generated receipts fetch from /kra/generated/<id>/ instead of
  // /receipts/<id>/ — the payload then carries `generated: true` and
  // every mutation control below is hidden.
  detailUrl = null,
  // Synthesized sample receipts (the generated-data "receipts to
  // generate" count) aren't DB rows — the sample payload embeds their
  // full detail, which renders directly without a fetch.
  inlineSale = null,
}) {
  const { user: me } = useAuth();
  const toast = useToast();
  const [sale, setSale] = useState(null);
  const [branch, setBranch] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);

  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [returnSel, setReturnSel] = useState({});
  const [returnQty, setReturnQty] = useState({});
  const [returnSerials, setReturnSerials] = useState({});
  const [serialFor, setSerialFor] = useState(null);
  const [cancelling, setCancelling] = useState(false);
  const [kindOpen, setKindOpen] = useState(false);
  const [targetKind, setTargetKind] = useState(null);
  const [targetStatus, setTargetStatus] = useState(null);
  const [changePrompt, setChangePrompt] = useState(false);
  const [kindClient, setKindClient] = useState({
    id: null,
    name: "",
    phone: "",
  });
  const [etimsSending, setEtimsSending] = useState(false);
  const [etimsError, setEtimsError] = useState(null);
  /* delivery axis of the change card */
  const [deliverOn, setDeliverOn] = useState(false);
  const [destText, setDestText] = useState("");
  const [dest, setDest] = useState(null);
  // Last Places query outcome — "ok" / "empty" / "down", same rule the
  // checkout applies: a pin is only required while a pick can exist.
  const [placesStatus, setPlacesStatus] = useState(null);
  const [riderId, setRiderId] = useState("");
  const [riders, setRiders] = useState([]);
  const [noteDraft, setNoteDraft] = useState("");
  // Route estimate priced in the background once the pin lands.
  const [routeEst, setRouteEst] = useState(null);
  const [routeBusy, setRouteBusy] = useState(false);

  const applySale = useCallback((s) => {
    setSale(s);
    setFormError(null);
    setConfirmCancel(false);
    setReturnSel({});
    setReturnQty({});
    setReturnSerials({});
    setSerialFor(null);
    setKindOpen(false);
    setTargetKind(null);
    setTargetStatus(null);
    setChangePrompt(false);
    setKindClient({ id: null, name: "", phone: "" });
    setEtimsError(null);
    setDeliverOn(false);
    setDestText("");
    setDest(null);
    setPlacesStatus(null);
    setRiderId("");
    setRiders([]);
    setNoteDraft("");
    setRouteEst(null);
    setRouteBusy(false);
  }, []);

  const load = useCallback(async () => {
    if (!saleId) return;
    setLoading(true);
    try {
      applySale(
        inlineSale ?? (await api(detailUrl || `/receipts/${saleId}/`))
      );
      setLoadError(null);
    } catch (err) {
      setLoadError(err.message);
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [saleId, detailUrl, inlineSale, applySale, toast]);

  useEffect(() => {
    setSale(null);
    setBranch(null);
    load();
  }, [load]);

  // Preload the PDF-print libraries so the Print button's dialog opens
  // without a chunk-download delay.
  useEffect(() => {
    if (sale) warmReceiptPdfLibs();
  }, [sale]);

  // branch contact lines for the receipt header
  useEffect(() => {
    if (!sale?.branch) return;
    api(`/branches/${sale.branch}/`)
      .then(setBranch)
      .catch(() => setBranch(null));
  }, [sale?.branch]);

  const payable = sale && PAYABLE_KINDS.has(sale.kind);
  const balance = sale ? Number(sale.balance) : 0;
  const paid = sale ? Number(sale.amount_paid) : 0;
  const changeable =
    sale &&
    !sale.generated &&
    !sale.is_cancelled &&
    sale.kind !== "QUOTATION";
  const needsClient =
    targetKind && targetKind !== "SALE" && sale && !sale.client;
  const kindReady =
    targetKind &&
    (!needsClient ||
      kindClient.id ||
      (kindClient.name.trim() && normalizePhone(kindClient.phone)));
  // Status axis (the backend's `receipt_status`): confirmed once
  // stamped or while it carries money — reverting to pending refunds
  // the payments and clears the stamp.
  const curStatus =
    sale && (sale.is_confirmed || paid > 0) ? "CONFIRMED" : "PENDING";
  const statusHint =
    targetStatus === "PENDING"
      ? paid > 0
        ? `${fmtNum(paid)} collected will be returned to the customer — the receipt goes back to unpaid.`
        : "The confirmation stamp is removed — the receipt goes back to pending."
      : targetStatus === "CANCELLED"
        ? paid > 0
          ? `${fmtNum(paid)} already collected will be recorded as a return and deducted from the till. Stock moved by this receipt is restored.`
          : "No payment was collected, so nothing is deducted. Stock moved by this receipt is restored."
        : targetStatus === "CONFIRMED"
          ? "Stamps the receipt confirmed by the authorising employee."
          : null;

  // Per-branch POS settings: receipt layout + enabled payment methods.
  // A branchless sale follows the global defaults instead.
  const defaultCfg = useDefaultPosSettings();
  const bcfg = branch ? posSettingsOf(branch) : defaultCfg;
  const rc = bcfg.receipt;
  const payThrough = payThroughLines(bcfg);
  // The receipt's delivery ticket — a cancelled one counts as no
  // delivery (the editor re-opens it when the tick comes back). The
  // whole axis only exists while the branch dispatches orders.
  const deliveryAllowed = changeable && deliveryEnabled(bcfg);
  const liveDelivery =
    sale?.delivery && sale.delivery.status !== "CANCELLED"
      ? sale.delivery
      : null;
  // Details are editable only while the ticket is still pending — an
  // en-route run can only be unticked, and a closed one (awaiting
  // confirmation / delivered) is read-only here.
  const deliveryEditable =
    !liveDelivery ||
    ["OPEN", "ASSIGNED"].includes(liveDelivery.status) ||
    // A started run with no carrier yet is still editable — staff can
    // fix the destination or name a rider before anyone takes it.
    (liveDelivery.status === "EN_ROUTE" && liveDelivery.rider == null);
  const deliveryRemovable =
    liveDelivery &&
    ["OPEN", "ASSIGNED", "EN_ROUTE"].includes(liveDelivery.status);
  const deliveryLocked =
    !!liveDelivery && !deliveryEditable && !deliveryRemovable;
  const mapsApiKey = mapsKey(bcfg);

  // The delivery draft starts from the live ticket — seeded when the
  // change card opens and again whenever a kind/status pick takes over
  // (the three axes are exclusive: one authorised call submits one
  // change).
  const seedDelivery = () => {
    const d = liveDelivery;
    setDeliverOn(!!d);
    setDestText(d?.address ?? "");
    setDest(
      d?.lat != null && d?.lng != null
        ? {
            address: d.address,
            lat: Number(d.lat),
            lng: Number(d.lng),
            placeId: d.place_id ?? "",
          }
        : null
    );
    // A stored free-text address (no pin) already counts as picked —
    // pretend Places answered empty so it isn't re-pinned on save.
    setPlacesStatus(d && d.lat == null ? "empty" : null);
    setRiderId(d?.rider != null ? String(d.rider) : "");
    setNoteDraft(d?.note ?? "");
  };
  // Touching the delivery controls drops any kind/status pick.
  const touchDelivery = () => {
    setTargetKind(null);
    setTargetStatus(null);
  };

  // Rider options for the delivery dropdown — fetched only while the
  // change card is open and the branch dispatches orders.
  useEffect(() => {
    if (!kindOpen || !deliveryAllowed || !sale?.branch) return;
    let cancelled = false;
    api(`/deliveries/riders/?branch=${sale.branch}`)
      .then((list) => !cancelled && setRiders(list ?? []))
      .catch(() => !cancelled && setRiders([]));
    return () => {
      cancelled = true;
    };
  }, [kindOpen, deliveryAllowed, sale?.branch]);

  // Price the trip in the background once the destination pin lands —
  // the same estimate the till captures at checkout, so an edited or
  // re-opened ticket keeps its expected time/distance.
  useEffect(() => {
    if (!deliverOn || !mapsApiKey || dest?.lat == null) {
      setRouteEst(null);
      setRouteBusy(false);
      return;
    }
    const lat = Number(dest.lat);
    const lng = Number(dest.lng);
    const shop =
      branch?.lat != null && branch?.lng != null
        ? { lat: Number(branch.lat), lng: Number(branch.lng) }
        : null;
    let cancelled = false;
    setRouteEst(null);
    setRouteBusy(true);
    (async () => {
      const pos = shop ?? (await currentPosition());
      if (!pos) return null;
      return estimateRoute(mapsApiKey, pos, { lat, lng });
    })()
      .catch(() => null)
      .then((r) => {
        if (cancelled) return;
        setRouteEst(
          r && (r.seconds != null || r.meters != null) ? r : null
        );
        setRouteBusy(false);
      });
    return () => {
      cancelled = true;
    };
  }, [deliverOn, dest, mapsApiKey, branch?.lat, branch?.lng]);

  const deliveryPayload = deliverOn
    ? {
        address: (dest?.address ?? destText).trim(),
        lat: dest?.lat ?? null,
        lng: dest?.lng ?? null,
        place_id: dest?.placeId ?? "",
        rider: riderId ? Number(riderId) : null,
        note: noteDraft.trim(),
        ...(routeEst
          ? {
              eta_seconds: routeEst.seconds ?? null,
              distance_meters: routeEst.meters ?? null,
            }
          : {}),
      }
    : null;
  const deliveryChanged =
    deliveryAllowed &&
    (deliverOn !== !!liveDelivery ||
      (deliverOn &&
        !!liveDelivery &&
        deliveryEditable &&
        ((dest?.address ?? destText).trim() !==
          (liveDelivery.address ?? "") ||
          (riderId ? Number(riderId) : null) !==
            (liveDelivery.rider ?? null) ||
          noteDraft.trim() !== (liveDelivery.note ?? ""))));
  const deliveryReady =
    !deliverOn ||
    !deliveryEditable ||
    (mapsApiKey
      ? placesStatus === "empty" || placesStatus === "down"
        ? destText.trim() !== ""
        : dest?.lat != null
      : destText.trim() !== "");
  const deliveryHint = !deliveryChanged
    ? null
    : !deliverOn
      ? liveDelivery?.status === "EN_ROUTE"
        ? liveDelivery.rider != null
          ? "The rider is already on the way — removing cancels the run."
          : "The delivery already started — removing cancels the run."
        : "The delivery ticket is cancelled — it never reaches a rider."
      : liveDelivery
        ? "The destination, rider and note update on the unclaimed run."
        : riderId
          ? "The run starts on the spot with the picked rider."
          : "The run starts on the spot — any rider on the branch can claim it.";
  const changeReady =
    kindReady || !!targetStatus || (deliveryChanged && deliveryReady);
  const recordPayment = async (payments) => {
    setFormError(null);
    setSubmitting(true);
    try {
      const updated = await api(`/receipts/${saleId}/`, {
        method: "POST",
        body: { payments },
      });
      applySale(updated);
      onChanged?.();
      toast.success(
        updated.payment_status === "CONFIRMED"
          ? "Payment confirmed — receipt fully paid."
          : "Partial payment recorded."
      );
    } catch (err) {
      setFormError(err);
    } finally {
      setSubmitting(false);
    }
  };

  // Per-line pick + qty marked for return — every line is ticked at
  // its full qty by default, which keeps the plain "cancel the whole
  // receipt" behaviour; untick a line to keep it sold, or lower the
  // qty to keep part of it. Serial-tracked lines return by scanned
  // serial instead — the scanned count is the qty, and the serials go
  // with the request so the backend can match them against what the
  // receipt sold.
  const hasSerialLines = (sale?.lines ?? []).some(
    (l) => l.serials?.length
  );
  const lineReturnQty = (l) =>
    l.serials?.length
      ? (returnSerials[l.id] ?? []).length
      : Number(returnQty[l.id] ?? l.qty);
  const returnItems = () =>
    (sale?.lines ?? [])
      .filter((l) => returnSel[l.id] ?? true)
      .map((l) => ({
        line: l.id,
        qty: lineReturnQty(l),
        ...(l.serials?.length
          ? { serials: returnSerials[l.id] ?? [] }
          : {}),
      }))
      .filter((i) => i.qty > 0);
  const cancelAll =
    sale &&
    (sale.lines ?? []).every(
      (l) => (returnSel[l.id] ?? true) && lineReturnQty(l) >= Number(l.qty)
    );

  const cancel = async () => {
    const items = returnItems();
    if ((!cancelAll || hasSerialLines) && items.length === 0) {
      toast.error(
        hasSerialLines
          ? "Scan the serial numbers being returned."
          : "Pick at least one item to return."
      );
      return;
    }
    setCancelling(true);
    try {
      const updated = await api(`/receipts/${saleId}/cancel/`, {
        method: "POST",
        // Serial-held receipts always ride the items path — the
        // scanned serials must be verified against the receipt.
        body: cancelAll && !hasSerialLines ? {} : { items },
      });
      const refunded = paid - Number(updated.amount_paid);
      applySale(updated);
      onChanged?.();
      toast.success(
        updated.is_cancelled
          ? Number(updated.amount_paid) > 0
            ? `Receipt cancelled — ${fmtNum(updated.amount_paid)} returned.`
            : "Receipt cancelled."
          : refunded > 0
            ? `Items returned — ${fmtNum(refunded)} refunded.`
            : "Items returned."
      );
    } catch (err) {
      toast.error(err.message);
    } finally {
      setCancelling(false);
      setConfirmCancel(false);
    }
  };

  // KRA receipts page only (`etimsInvoice` prop) — submit the receipt
  // to eTIMS as a sales invoice (OSCU saveTrnsSalesOsdc).
  const invoiceEtims = async () => {
    setEtimsSending(true);
    setEtimsError(null);
    try {
      const data = await api(`/receipts/${saleId}/etims-invoice/`, {
        method: "POST",
      });
      if (data.invoice) {
        setSale((s) => ({ ...s, etims_invoice: data.invoice }));
        toast.success("Receipt invoiced to eTIMS.");
      } else {
        setEtimsError(data.detail || "eTIMS rejected the invoice.");
      }
    } catch (err) {
      setEtimsError(err.data?.detail || err.message);
    } finally {
      setEtimsSending(false);
    }
  };

  if (!saleId) return null;

  const stamp = sale?.is_cancelled
    ? { label: "CANCELLED", cls: "border-rose-500/70 text-rose-600/80" }
    : payable
      ? sale.payment_status === "CONFIRMED"
        ? {
            label: "PAID",
            cls: "border-emerald-500/70 text-emerald-600/80",
          }
        : sale.payment_status === "PARTIAL"
          ? {
              label: "PART PAID",
              cls: "border-amber-500/70 text-amber-600/80",
            }
          : {
              label: "UNPAID",
              cls: "border-slate-400/80 text-slate-500/80",
            }
      : null;

  return createPortal(
    <div className="fixed inset-x-0 top-0 z-[70] flex h-dvh items-center justify-center p-4">
      <div
        className="absolute inset-0 bg-slate-950/60 backdrop-blur-sm"
        onClick={onClose}
      />
      <div className="relative w-full max-w-sm animate-menu-pop">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="absolute -right-1.5 -top-1.5 z-20 flex h-7 w-7 items-center justify-center rounded-full bg-white text-slate-500 shadow-lg ring-1 ring-slate-200 transition-colors hover:text-slate-800"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="scroll-slim flex max-h-[94dvh] flex-col overflow-y-auto">
          {loading && !sale ? (
            <Card className="flex justify-center py-16">
              <Spinner />
            </Card>
          ) : loadError && !sale ? (
            <Card>
              <ErrorState message={loadError} onRetry={load} />
            </Card>
          ) : sale ? (
            <>
              {/* ---------- confirm payment ---------- */}
              {!sale.generated &&
                !sale.is_cancelled &&
                payable &&
                balance > 0 && (
                <Card className="mb-3 shrink-0 p-4">
                  <h3 className="font-display text-sm font-semibold">
                    Confirm payment
                  </h3>
                  {sale.till_open === false && tillRequired(bcfg) ? (
                    <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50/60 px-4 py-3 dark:border-amber-500/20 dark:bg-amber-500/5">
                      <div className="flex items-start gap-2.5">
                        <Vault className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-amber-700 dark:text-amber-300">
                            Till closed
                          </p>
                          <p className="mt-0.5 text-xs text-amber-700/90 dark:text-amber-300/80">
                            The till for this branch is closed — open it
                            before recording a payment.
                          </p>
                          <div className="mt-2.5 flex items-center gap-2">
                            <Link to={`${roleBase(me)}/accounts/till`}>
                              <Button variant="secondary" size="sm">
                                <Vault className="h-3.5 w-3.5" />
                                Open the till
                              </Button>
                            </Link>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={load}
                            >
                              Recheck
                            </Button>
                          </div>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <PaymentForm
                      sale={sale}
                      bcfg={bcfg}
                      submitting={submitting}
                      error={formError}
                      onSubmit={recordPayment}
                    />
                  )}
                </Card>
              )}

              {/* ---------- paper receipt ---------- */}
              <Zigzag />
              <div
                id="pos-receipt"
                className={`scroll-slim relative min-h-0 shrink overflow-y-auto bg-white px-5 py-4 font-sans text-[13px] leading-snug text-slate-900 shadow-2xl ${
                  bcfg.printer.paper === "58" ? "receipt-58" : ""
                }`}
              >
                {stamp && (
                  <div
                    className={`pointer-events-none absolute right-4 top-20 z-10 -rotate-12 rounded border-[3px] px-2.5 py-0.5 text-sm font-black uppercase tracking-[0.2em] ${stamp.cls}`}
                    style={{ borderStyle: "double" }}
                  >
                    {stamp.label}
                  </div>
                )}

                <p className="text-center text-[12px] font-extrabold tracking-[0.35em] text-slate-900">
                  REPRINTED
                </p>
                <div className="mt-1 border-2 border-slate-900 p-2">
                <div className="text-center">
                  <span className="mx-auto mb-1 flex h-8 w-8 items-center justify-center rounded-xl bg-slate-900 text-white">
                    <ReceiptText className="h-4 w-4" />
                  </span>
                  <p className="text-lg font-extrabold uppercase leading-tight tracking-wide">
                    {branch?.name ?? sale.branch_name ?? "Branch"}
                  </p>
                  {[
                    branch?.location && rc.show_location
                      ? branch.location
                      : null,
                    branch?.contact && rc.show_contact
                      ? branch.contact
                      : null,
                    branch?.email && rc.show_email ? branch.email : null,
                  ]
                    .filter(Boolean)
                    .join(" · ") && (
                    <p className="mt-0.5 text-[12px] font-extrabold uppercase leading-snug">
                      {[
                        branch?.location && rc.show_location
                          ? branch.location
                          : null,
                        branch?.contact && rc.show_contact
                          ? branch.contact
                          : null,
                        branch?.email && rc.show_email
                          ? branch.email
                          : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  )}
                </div>
                <p className="mt-2 bg-slate-900 py-1 text-center text-[12px] font-extrabold uppercase tracking-[0.25em] text-white">
                  {receiptTitle(sale)}
                </p>
                {sale.generated && (
                  <p className="mt-1.5 text-center">
                    <Badge tone="violet">Generated sample</Badge>
                  </p>
                )}
                <div className="mt-2 space-y-px text-[12px]">
                  {!sale.verification_code && (
                    <>
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="shrink-0 font-extrabold uppercase text-slate-900">
                          No
                        </span>
                        <span className="font-extrabold">
                          {receiptLabel(sale)}
                        </span>
                      </div>
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="shrink-0 font-extrabold uppercase text-slate-900">
                          Date
                        </span>
                        <span className="font-extrabold">
                          {fmtDT(sale.created_at)}
                        </span>
                      </div>
                    </>
                  )}
                  {sale.client_name && (
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="shrink-0 font-extrabold uppercase text-slate-900">
                        Client
                      </span>
                      <span className="font-extrabold">
                        {sale.client_name}
                      </span>
                    </div>
                  )}
                  {sale.client_phone && (
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="shrink-0 font-extrabold uppercase text-slate-900">
                        Phone
                      </span>
                      <span className="font-extrabold">
                        {sale.client_phone}
                      </span>
                    </div>
                  )}
                  {sale.served_by_name && rc.show_served_by && (
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="shrink-0 font-extrabold uppercase text-slate-900">
                        Served by
                      </span>
                      <span className="font-extrabold">
                        {sale.served_by_name}
                      </span>
                    </div>
                  )}
                  {sale.is_confirmed && (
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="shrink-0 font-extrabold uppercase text-emerald-600">
                        Confirmed
                      </span>
                      <span className="font-extrabold text-emerald-600">
                        {fmtDT(sale.confirmed_at)}
                        {sale.confirmed_by_name
                          ? ` · ${sale.confirmed_by_name}`
                          : ""}
                      </span>
                    </div>
                  )}
                </div>
                <table className="mt-2 w-full text-[12px]">
                  <thead>
                    <tr className="border-b-2 border-slate-900 text-left uppercase">
                      <th className="py-0.5 font-extrabold">Item</th>
                      <th className="py-0.5 text-right font-extrabold">
                        Total
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {sale.lines.map((l) => (
                      <tr
                        key={l.id}
                        className="border-b border-slate-700 align-top"
                      >
                        <td className="py-1 pr-1.5">
                          <p className="font-extrabold leading-tight">
                            {l.item_name}
                          </p>
                          <p className="font-extrabold text-slate-900">
                            {fmtNum(l.qty)} {l.unit_of_measure} x{" "}
                            {fmtMoney(l.unit_price)}
                          </p>
                          {l.serials?.length > 0 && (
                            <p className="font-extrabold text-slate-900">
                              S/N: {l.serials.join(", ")}
                            </p>
                          )}
                        </td>
                        <td className="py-1 text-right font-extrabold tabular-nums">
                          {fmtMoney(l.line_total)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="mt-1.5 border-t-2 border-slate-900 pt-1">
                  <div className="flex items-baseline justify-between">
                    <span className="text-[13px] font-extrabold uppercase tracking-widest">
                      Total
                    </span>
                    <span className="text-lg font-extrabold tabular-nums">
                      {fmtMoney(sale.total)}
                    </span>
                  </div>
                  {sale.tax_applied && Number(sale.tax_rate) > 0 && (
                    <div className="mt-0.5 space-y-px text-[12px]">
                      <div className="flex items-baseline justify-between">
                        <span className="font-extrabold uppercase text-slate-900">
                          Taxable
                        </span>
                        <span className="font-extrabold tabular-nums">
                          {fmtMoney(
                            Number(sale.total) - Number(sale.tax_amount ?? 0)
                          )}
                        </span>
                      </div>
                      <div className="flex items-baseline justify-between">
                        <span className="font-extrabold uppercase text-slate-900">
                          VAT {fmtNum(sale.tax_rate)}%
                        </span>
                        <span className="font-extrabold tabular-nums">
                          {fmtMoney(sale.tax_amount)}
                        </span>
                      </div>
                    </div>
                  )}
                  {payable && (
                    <div className="mt-0.5 space-y-px text-[12px]">
                      <div className="flex items-baseline justify-between">
                        <span className="font-extrabold uppercase text-slate-900">
                          Paid
                        </span>
                        <span className="font-extrabold tabular-nums">
                          {fmtMoney(sale.amount_paid)}
                        </span>
                      </div>
                      <div className="flex items-baseline justify-between">
                        <span className="font-extrabold uppercase text-slate-900">
                          Balance
                        </span>
                        <span className="font-extrabold tabular-nums">
                          {fmtMoney(sale.balance)}
                        </span>
                      </div>
                    </div>
                  )}
                </div>
                {sale.payments?.length > 0 && (
                  <div className="mt-1.5 border-t border-dashed border-slate-700 pt-1.5">
                    <p className="mb-0.5 text-[12px] font-extrabold uppercase tracking-widest text-slate-900">
                      Payments
                    </p>
                    <div className="space-y-0.5 text-[12px]">
                      {sale.payments.map((p) => {
                        const refund = Number(p.amount) < 0;
                        return (
                          <div
                            key={p.id}
                            className="flex items-baseline justify-between gap-2"
                          >
                            <span
                              className={`min-w-0 font-extrabold ${
                                refund ? "text-rose-600" : ""
                              }`}
                            >
                              {refund ? "Refund · " : ""}
                              {MODE_LABELS[p.mode] ?? p.mode}
                              {p.mpesa_code && (
                                <span className="font-extrabold text-slate-900">
                                  {" "}
                                  · {p.mpesa_code}
                                </span>
                              )}
                            </span>
                            <span
                              className={`shrink-0 font-extrabold tabular-nums ${
                                refund ? "text-rose-600" : ""
                              }`}
                            >
                              {fmtMoney(p.amount)}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
                {sale.is_cancelled && (
                  <div className="mt-1.5 border-t border-dashed border-slate-700 pt-1.5">
                    <p className="text-center text-[12px] font-extrabold text-rose-600">
                      * CANCELLED {fmtDT(sale.cancelled_at)}
                      {sale.cancelled_by_name
                        ? ` · ${sale.cancelled_by_name}`
                        : ""}{" "}
                      *
                    </p>
                    <p className="text-center text-[12px] font-extrabold text-slate-900">
                      Stock restored
                      {Number(sale.amount_paid) > 0 &&
                        ` · ${fmtNum(sale.amount_paid)} returned`}
                    </p>
                  </div>
                )}
                {rc.qr_enabled && rc.website && (
                  <div className="pt-1.5">
                    <QRCodeSVG
                      value={rc.website}
                      size={64}
                      className="mx-auto block"
                    />
                    <p className="mt-1 break-all text-center text-[12px] font-extrabold text-slate-900">
                      {rc.website}
                    </p>
                  </div>
                )}
                <div className="mt-2 border-t-2 border-slate-900 pt-1.5">
                  {sale.verification_code ? (
                    <QRCodeSVG
                      value={`${window.location.origin}/verify/${sale.verification_code}`}
                      size={80}
                      className="mx-auto block"
                    />
                  ) : (
                    <Barcode value={sale.receipt_no} height={34} />
                  )}
                </div>
                <div className="mt-1.5 space-y-0.5 text-center text-[12px]">
                  {sale.kind === "QUOTATION" && (
                    <p className="font-extrabold">
                      * This is a quotation, not an invoice *
                    </p>
                  )}
                  {sale.kind === "CREDIT" &&
                    !sale.is_cancelled &&
                    (balance > 0 ? (
                      <p className="font-extrabold">
                        * Goods taken on credit — payment pending *
                      </p>
                    ) : (
                      <p className="font-extrabold">* Credit paid in full *</p>
                    ))}
                  {rc.show_payment_methods !== false &&
                    !sale.is_cancelled &&
                    sale.kind !== "GIFT" &&
                    payThrough.length > 0 && (
                      <div className="pt-1">
                        <p className="font-extrabold">
                          {balance > 0
                            ? "Pay through:"
                            : "Payment methods:"}
                        </p>
                        {payThrough.map((line) => (
                          <p key={line} className="font-extrabold">
                            {line}
                          </p>
                        ))}
                      </div>
                    )}
                  {rc.footer && (
                    <p className="pt-0.5 font-extrabold">{rc.footer}</p>
                  )}
                </div>
                </div>
              </div>
              <Zigzag flip />

              {/* ---------- actions ---------- */}
              <div className="mt-3 shrink-0 space-y-2.5 pb-1">
                <div className="flex gap-2.5">
                  <Button
                    className="flex-1"
                    onClick={printReceipt}
                  >
                    <Printer className="h-4 w-4" />
                    Print
                  </Button>
                  <Button
                    variant="secondary"
                    className="flex-1"
                    onClick={onClose}
                  >
                    Close
                  </Button>
                </div>

                {etimsInvoice &&
                  !sale.generated &&
                  !sale.is_cancelled &&
                  sale.kind !== "QUOTATION" &&
                  (sale.etims_invoice ? (
                    <Card className="space-y-1.5 p-4">
                      <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-emerald-600 dark:text-emerald-400">
                        <FileCheck2 className="h-3.5 w-3.5" />
                        Invoiced to eTIMS
                      </p>
                      {sale.etims_invoice.rcptSign && (
                        <p className="break-all font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          {sale.etims_invoice.rcptSign}
                        </p>
                      )}
                      <p className="text-[11px] text-slate-400">
                        SDC {sale.etims_invoice.sdcDateTime ?? "—"}
                        {sale.etims_invoice.invoiced_by &&
                          ` · by ${sale.etims_invoice.invoiced_by}`}
                      </p>
                    </Card>
                  ) : (
                    <>
                      <Button
                        variant="secondary"
                        className="w-full"
                        disabled={etimsSending}
                        onClick={invoiceEtims}
                      >
                        {etimsSending ? (
                          <Spinner className="h-4 w-4" />
                        ) : (
                          <FileCheck2 className="h-4 w-4" />
                        )}
                        {etimsSending
                          ? "Invoicing to eTIMS…"
                          : "Invoice to eTIMS"}
                      </Button>
                      {etimsError && (
                        <p className="rounded-lg border border-rose-300/60 bg-rose-50/60 px-3 py-2 text-xs text-rose-700 dark:border-rose-400/30 dark:bg-rose-500/10 dark:text-rose-300">
                          {etimsError}
                        </p>
                      )}
                    </>
                  ))}

                {!sale.is_cancelled &&
                  payable &&
                  balance <= 0 &&
                  sale.payments.length > 0 && (
                    <Card className="flex items-center gap-2.5 p-4">
                      <Badge tone="emerald">Fully paid</Badge>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        No balance remaining.
                      </p>
                    </Card>
                  )}

                {sale.kind_changes?.length > 0 && (
                  <Card className="p-4">
                    <p className="text-xs font-bold uppercase tracking-wide text-slate-400">
                      Type changes
                    </p>
                    <ul className="mt-2 space-y-1.5">
                      {sale.kind_changes.map((c) => (
                        <li key={c.id}>
                          <div className="flex items-center gap-1.5">
                            <Badge tone={KIND_TONES[c.from_kind] ?? "slate"}>
                              {c.from_kind}
                            </Badge>
                            <ArrowRight className="h-3 w-3 text-slate-400" />
                            <Badge tone={KIND_TONES[c.to_kind] ?? "slate"}>
                              {c.to_kind}
                            </Badge>
                            <span className="ml-auto text-[11px] text-slate-400">
                              {fmtDT(c.created_at)}
                            </span>
                          </div>
                          <p className="mt-0.5 text-[11px] text-slate-400">
                            Approved by {c.approved_by_name ?? "—"}
                            {c.changed_by_name &&
                            c.changed_by_name !== c.approved_by_name
                              ? ` · changed by ${c.changed_by_name}`
                              : ""}
                          </p>
                        </li>
                      ))}
                    </ul>
                  </Card>
                )}

                {sale.status_changes?.length > 0 && (
                  <Card className="p-4">
                    <p className="text-xs font-bold uppercase tracking-wide text-slate-400">
                      Status changes
                    </p>
                    <ul className="mt-2 space-y-1.5">
                      {sale.status_changes.map((c) => (
                        <li key={c.id}>
                          <div className="flex items-center gap-1.5">
                            <Badge
                              tone={
                                STATUS_BADGE_TONES[c.from_status] ??
                                "slate"
                              }
                            >
                              {STATUS_BADGE_LABELS[c.from_status] ??
                                c.from_status}
                            </Badge>
                            <ArrowRight className="h-3 w-3 text-slate-400" />
                            <Badge
                              tone={
                                STATUS_BADGE_TONES[c.to_status] ??
                                "slate"
                              }
                            >
                              {STATUS_BADGE_LABELS[c.to_status] ??
                                c.to_status}
                            </Badge>
                            <span className="ml-auto text-[11px] text-slate-400">
                              {fmtDT(c.created_at)}
                            </span>
                          </div>
                          <p className="mt-0.5 text-[11px] text-slate-400">
                            Approved by {c.approved_by_name ?? "—"}
                            {c.changed_by_name &&
                            c.changed_by_name !== c.approved_by_name
                              ? ` · changed by ${c.changed_by_name}`
                              : ""}
                          </p>
                        </li>
                      ))}
                    </ul>
                  </Card>
                )}

                {changeable &&
                  (kindOpen ? (
                    <Card className="border-indigo-200 p-4 dark:border-indigo-500/20">
                      <p className="text-sm font-semibold text-indigo-700 dark:text-indigo-300">
                        Change receipt
                      </p>
                      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                        Pick the new type, status or delivery — an
                        authorised employee's 6-digit code approves the
                        change.
                      </p>
                      <p className="mt-3 text-[10px] font-bold uppercase tracking-wide text-slate-400 dark:text-slate-500">
                        Type
                      </p>
                      <div className="mt-1.5 grid grid-cols-2 gap-1.5">
                        {CHANGE_KINDS.filter(
                          (k) => k.key !== sale.kind
                        ).map((k) => {
                          const blocked =
                            k.key === "GIFT" &&
                            Number(sale.amount_paid) > 0;
                          return (
                            <button
                              key={k.key}
                              type="button"
                              disabled={blocked}
                              title={
                                blocked
                                  ? "This receipt has collected payments — cancel it instead."
                                  : undefined
                              }
                              onClick={() => {
                                setTargetKind(k.key);
                                setTargetStatus(null);
                                seedDelivery();
                              }}
                              className={`rounded-xl border px-3 py-2 text-xs font-bold transition-all disabled:cursor-not-allowed disabled:opacity-40 ${
                                targetKind === k.key
                                  ? "border-indigo-500 bg-indigo-50 text-indigo-700 ring-2 ring-indigo-500/20 dark:border-indigo-400 dark:bg-indigo-500/10 dark:text-indigo-300"
                                  : "border-slate-200 text-slate-500 hover:border-slate-300 hover:text-slate-700 dark:border-white/15 dark:bg-white/5 dark:text-slate-300 dark:hover:border-white/25 dark:hover:bg-white/10 dark:hover:text-slate-100"
                              }`}
                            >
                              {k.label}
                            </button>
                          );
                        })}
                      </div>
                      <p className="mt-3 text-[10px] font-bold uppercase tracking-wide text-slate-400 dark:text-slate-500">
                        Status
                      </p>
                      <div className="mt-1.5 grid grid-cols-2 gap-1.5">
                        {CHANGE_STATUSES.filter(
                          // Serial-held receipts cancel through the
                          // cancel card — the serials being returned
                          // must be scanned there.
                          (k) =>
                            k.key !== curStatus &&
                            (k.key !== "CANCELLED" || !hasSerialLines)
                        ).map((k) => (
                          <button
                            key={k.key}
                            type="button"
                            onClick={() => {
                              setTargetStatus(k.key);
                              setTargetKind(null);
                              seedDelivery();
                            }}
                            className={`rounded-xl border px-3 py-2 text-xs font-bold transition-all ${
                              targetStatus === k.key
                                ? k.key === "CANCELLED"
                                  ? "border-rose-500 bg-rose-50 text-rose-700 ring-2 ring-rose-500/20 dark:border-rose-400 dark:bg-rose-500/10 dark:text-rose-300"
                                  : "border-indigo-500 bg-indigo-50 text-indigo-700 ring-2 ring-indigo-500/20 dark:border-indigo-400 dark:bg-indigo-500/10 dark:text-indigo-300"
                                : "border-slate-200 text-slate-500 hover:border-slate-300 hover:text-slate-700 dark:border-white/15 dark:bg-white/5 dark:text-slate-300 dark:hover:border-white/25 dark:hover:bg-white/10 dark:hover:text-slate-100"
                            }`}
                          >
                            {k.label}
                          </button>
                        ))}
                      </div>
                      {targetStatus && statusHint && (
                        <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                          {statusHint}
                        </p>
                      )}
                      {needsClient && (
                        <div className="mt-3 space-y-2.5">
                          <LiveSuggestInput
                            endpoint="/clients/"
                            value={kindClient.phone}
                            onChange={(v) =>
                              setKindClient((c) => ({
                                ...c,
                                id: null,
                                phone: v,
                              }))
                            }
                            onPick={(s) =>
                              setKindClient({
                                id: s.id,
                                name: s.name,
                                phone: phoneDraft(s.phone),
                              })
                            }
                            pickValue={(s) => s.phone}
                            placeholder={PHONE_PLACEHOLDER}
                            inputCls={`${inputCls} uppercase`}
                            phone
                          />
                          <LiveSuggestInput
                            endpoint="/clients/"
                            value={kindClient.name}
                            onChange={(v) =>
                              setKindClient((c) => ({ ...c, name: v }))
                            }
                            onPick={(s) =>
                              setKindClient({
                                id: s.id,
                                name: s.name,
                                phone: phoneDraft(s.phone),
                              })
                            }
                            pickValue={(s) => s.name}
                            placeholder="CLIENT NAME"
                            inputCls={`${inputCls} uppercase`}
                          />
                        </div>
                      )}
                      {deliveryAllowed && (
                        <>
                          <p className="mt-3 text-[10px] font-bold uppercase tracking-wide text-slate-400 dark:text-slate-500">
                            Delivery
                          </p>
                          {deliveryLocked ? (
                            <div className="mt-1.5 flex items-start gap-2.5 rounded-xl border border-slate-200 px-3 py-2.5 dark:border-white/10">
                              <DeliveryBadge delivery={liveDelivery} />
                              <div className="min-w-0 flex-1">
                                <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                                  {liveDelivery.address}
                                </p>
                                <p className="mt-0.5 text-[11px] text-slate-400">
                                  {liveDelivery.status === "PENDING"
                                    ? "Awaiting confirmation of the rider's collection — manage it from the Deliveries board."
                                    : "Already delivered — it stays on the receipt."}
                                </p>
                              </div>
                            </div>
                          ) : (
                            <>
                              <label className="mt-1.5 flex cursor-pointer select-none items-center gap-2.5">
                                <input
                                  type="checkbox"
                                  checked={deliverOn}
                                  onChange={(e) => {
                                    touchDelivery();
                                    setDeliverOn(e.target.checked);
                                  }}
                                  className="h-4 w-4 shrink-0 rounded border-slate-300 accent-indigo-600"
                                />
                                <span className="min-w-0 flex-1 text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                                  Deliver this order
                                </span>
                                <Bike className="h-4 w-4 shrink-0 text-slate-400" />
                              </label>
                              {deliverOn &&
                                (deliveryEditable ? (
                                  <div className="mt-2 space-y-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-3 dark:border-white/10 dark:bg-white/[0.03]">
                                    <PlaceSuggestInput
                                      apiKey={mapsApiKey}
                                      value={destText}
                                      onChange={(v) => {
                                        touchDelivery();
                                        setDestText(v);
                                        setDest(null);
                                      }}
                                      onPick={(p) => {
                                        touchDelivery();
                                        setDestText(p.address);
                                        setDest(p);
                                      }}
                                      onStatus={setPlacesStatus}
                                      placeholder="DELIVERY LOCATION"
                                      inputCls={inputCls}
                                    />
                                    {dest?.lat != null ? (
                                      <p className="flex items-center gap-1.5 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                                        <BadgeCheck className="h-3.5 w-3.5 shrink-0" />
                                        Pin set — {dest.lat.toFixed(5)},{" "}
                                        {dest.lng.toFixed(5)}
                                      </p>
                                    ) : !mapsApiKey ? (
                                      <p className="text-[11px] text-slate-400">
                                        No Google Maps key — the typed
                                        address is saved as-is (no pin).
                                      </p>
                                    ) : placesStatus === "down" ? (
                                      <p className="text-[11px] font-semibold text-amber-600 dark:text-amber-400">
                                        Map suggestions can't load on
                                        this key — the typed address is
                                        saved as-is (no pin or trip
                                        estimate).
                                      </p>
                                    ) : placesStatus === "empty" ? (
                                      <p className="text-[11px] font-semibold text-amber-600 dark:text-amber-400">
                                        No map match — the typed address
                                        is saved as-is (no pin or trip
                                        estimate).
                                      </p>
                                    ) : (
                                      <p className="text-[11px] font-semibold text-amber-600 dark:text-amber-400">
                                        Required — pick a suggestion to
                                        pin the location so the trip can
                                        be priced.
                                      </p>
                                    )}
                                    {mapsApiKey && dest?.lat != null && (
                                      <p
                                        className={`flex items-center gap-1.5 text-[11px] font-semibold ${
                                          routeBusy
                                            ? "text-slate-400"
                                            : routeEst
                                              ? "text-indigo-600 dark:text-indigo-400"
                                              : "text-amber-600 dark:text-amber-400"
                                        }`}
                                      >
                                        {routeBusy ? (
                                          <>
                                            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                                            Estimating distance &amp;
                                            time…
                                          </>
                                        ) : routeEst ? (
                                          <>
                                            <Clock className="h-3.5 w-3.5 shrink-0" />
                                            ≈{" "}
                                            {routeEst.seconds != null
                                              ? fmtDuration(
                                                  routeEst.seconds
                                                )
                                              : "—"}
                                            {routeEst.meters != null &&
                                              ` · ${(
                                                routeEst.meters / 1000
                                              ).toFixed(1)} km`}
                                          </>
                                        ) : (
                                          "Couldn't price the trip — the rider's phone estimates it when they take the run."
                                        )}
                                      </p>
                                    )}
                                    <div className="relative">
                                      <Bike className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                                      <select
                                        value={riderId}
                                        onChange={(e) => {
                                          touchDelivery();
                                          setRiderId(e.target.value);
                                        }}
                                        className={`${inputCls} appearance-none pl-9 pr-9 font-semibold`}
                                      >
                                        <option value="">
                                          Any rider — open ticket
                                        </option>
                                        {riders.map((r) => (
                                          <option
                                            key={r.id}
                                            value={r.id}
                                          >
                                            {r.name}
                                          </option>
                                        ))}
                                      </select>
                                      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                                    </div>
                                    <input
                                      value={noteDraft}
                                      onChange={(e) => {
                                        touchDelivery();
                                        setNoteDraft(e.target.value);
                                      }}
                                      placeholder="DELIVERY NOTE (OPTIONAL)"
                                      className={`${inputCls} uppercase`}
                                    />
                                    <p className="text-[11px] text-slate-400">
                                      Pick nobody and every rider on
                                      this branch sees the run — the
                                      first to take it carries the
                                      order.
                                    </p>
                                  </div>
                                ) : (
                                  <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                                    {liveDelivery.rider_name ?? "A rider"}{" "}
                                    is already on the way to{" "}
                                    {liveDelivery.address} — untick to
                                    cancel the run.
                                  </p>
                                ))}
                            </>
                          )}
                          {deliveryChanged && deliveryHint && (
                            <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                              {deliveryHint}
                            </p>
                          )}
                        </>
                      )}
                      <div className="mt-3 flex gap-2">
                        <Button
                          size="sm"
                          className="flex-1"
                          disabled={!changeReady}
                          onClick={() => setChangePrompt(true)}
                        >
                          Authorise &amp; change
                        </Button>
                        <Button
                          variant="secondary"
                          size="sm"
                          className="flex-1"
                          onClick={() => {
                            setKindOpen(false);
                            setTargetKind(null);
                            setTargetStatus(null);
                            setKindClient({
                              id: null,
                              name: "",
                              phone: "",
                            });
                            seedDelivery();
                          }}
                        >
                          Keep as is
                        </Button>
                      </div>
                    </Card>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        seedDelivery();
                        setKindOpen(true);
                      }}
                      className="mx-auto flex items-center gap-1.5 text-xs font-semibold text-slate-400 transition-colors hover:text-indigo-500"
                    >
                      <ArrowLeftRight className="h-3.5 w-3.5" />
                      {deliveryAllowed
                        ? "Change type, status or delivery"
                        : "Change type or status"}
                    </button>
                  ))}

                {!sale.generated &&
                  !sale.is_cancelled &&
                  hasPerm(me, "can_void_receipts") &&
                  (confirmCancel ? (
                    <Card className="border-rose-200 p-4 dark:border-rose-500/20">
                      <p className="text-sm font-semibold text-rose-700 dark:text-rose-400">
                        {cancelAll
                          ? "Cancel this receipt?"
                          : "Return these items?"}
                      </p>
                      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                        {cancelAll
                          ? Number(sale.amount_paid) > 0
                            ? `${fmtNum(sale.amount_paid)} already collected will be recorded as a return and deducted from the till. `
                            : "No payment was collected, so nothing is deducted. "
                          : "The receipt stays alive with what remains sold — any over-payment is refunded. "}
                        Stock moved by {cancelAll ? "this receipt" : "the picked items"} is restored.
                      </p>
                      {sale.lines?.length > 0 && (
                        <div className="mt-3">
                          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400 dark:text-slate-500">
                            Items to cancel — untick to keep a line,
                            lower a qty to keep part of it
                            {hasSerialLines &&
                              "; scan the serials being returned"}
                          </p>
                          <div className="mt-1.5 space-y-1.5">
                            {sale.lines.map((l) => {
                              const on = returnSel[l.id] ?? true;
                              return (
                                <div
                                  key={l.id}
                                  className="flex items-center gap-2 text-xs"
                                >
                                  <input
                                    type="checkbox"
                                    checked={on}
                                    onChange={(e) =>
                                      setReturnSel((m) => ({
                                        ...m,
                                        [l.id]: e.target.checked,
                                      }))
                                    }
                                    aria-label={`Cancel ${l.item_name}`}
                                    className="h-3.5 w-3.5 shrink-0 accent-rose-500"
                                  />
                                  <span
                                    className={`min-w-0 flex-1 truncate font-semibold ${
                                      on
                                        ? "text-slate-700 dark:text-slate-300"
                                        : "text-slate-400 line-through dark:text-slate-600"
                                    }`}
                                  >
                                    {l.item_name}
                                  </span>
                                  <span className="shrink-0 tabular-nums text-slate-400">
                                    of {fmtNum(l.qty)}
                                  </span>
                                  {l.serials?.length ? (
                                    <button
                                      type="button"
                                      disabled={!on}
                                      title="Scan the serial numbers being returned"
                                      onClick={() =>
                                        setSerialFor({
                                          lineId: l.id,
                                          name: l.item_name,
                                          unit_of_measure:
                                            l.unit_of_measure,
                                          category: {
                                            name: receiptLabel(sale),
                                          },
                                          serials: l.serials,
                                          available_serials: l.serials,
                                          section: "RETURN",
                                        })
                                      }
                                      className="flex w-20 shrink-0 items-center justify-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50/60 px-2 py-1 text-xs font-bold tabular-nums text-indigo-600 transition-colors hover:border-indigo-400 disabled:opacity-40 dark:border-indigo-400/30 dark:bg-indigo-500/10 dark:text-indigo-300 dark:hover:border-indigo-400/60"
                                    >
                                      <ScanBarcode className="h-3.5 w-3.5" />
                                      {(returnSerials[l.id] ?? []).length}/
                                      {l.serials.length}
                                    </button>
                                  ) : (
                                    <input
                                      type="number"
                                      min="0"
                                      max={Number(l.qty)}
                                      step="any"
                                      disabled={!on}
                                      value={
                                        returnQty[l.id] ?? qtyInput(l.qty)
                                      }
                                      onChange={(e) =>
                                        setReturnQty((m) => ({
                                          ...m,
                                          [l.id]: e.target.value,
                                        }))
                                      }
                                      className="w-16 shrink-0 rounded-lg border border-slate-200 bg-white px-2 py-1 text-right text-xs font-bold tabular-nums text-slate-900 focus:border-rose-400 focus:outline-none disabled:opacity-40 dark:border-white/10 dark:bg-white/5 dark:text-slate-100"
                                    />
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}
                      <div className="mt-3 flex gap-2">
                        <Button
                          variant="danger"
                          size="sm"
                          className="flex-1"
                          loading={cancelling}
                          onClick={cancel}
                        >
                          {cancelAll
                            ? "Confirm cancellation"
                            : "Return items"}
                        </Button>
                        <Button
                          variant="secondary"
                          size="sm"
                          className="flex-1"
                          onClick={() => setConfirmCancel(false)}
                        >
                          Keep receipt
                        </Button>
                      </div>
                    </Card>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmCancel(true)}
                      className="mx-auto flex items-center gap-1.5 text-xs font-semibold text-slate-400 transition-colors hover:text-rose-500"
                    >
                      <Ban className="h-3.5 w-3.5" />
                      Cancel receipt
                    </button>
                  ))}
              </div>

              <CodePromptModal
                open={changePrompt}
                title={
                  targetStatus
                    ? "Authorise status change"
                    : targetKind
                      ? "Authorise type change"
                      : "Authorise delivery change"
                }
                hint={
                  targetStatus
                    ? `Change ${receiptLabel(sale)} to ${STATUS_BADGE_LABELS[targetStatus] ?? targetStatus}. Enter the 6-digit code of an employee allowed to ${
                        targetStatus === "CONFIRMED"
                          ? "change receipt types"
                          : "void receipts"
                      }.`
                    : targetKind
                      ? `Change ${receiptLabel(sale)} from ${sale.kind} to ${targetKind}. Enter the 6-digit code of an employee allowed to change receipt types.`
                      : `${
                          deliverOn
                            ? liveDelivery
                              ? `Update the delivery on ${receiptLabel(sale)}`
                              : `Dispatch ${receiptLabel(sale)} for delivery`
                            : `Remove the delivery from ${receiptLabel(sale)}`
                        }. Enter the 6-digit code of an employee allowed to change receipt types.`
                }
                endpoint={
                  targetStatus
                    ? `/receipts/${saleId}/status/`
                    : targetKind
                      ? `/receipts/${saleId}/kind/`
                      : `/receipts/${saleId}/delivery/`
                }
                extraBody={
                  targetStatus
                    ? { status: targetStatus }
                    : targetKind
                      ? {
                          kind: targetKind,
                          ...(needsClient
                            ? {
                                client: kindClient.id
                                  ? { id: kindClient.id }
                                  : {
                                      name: kindClient.name,
                                      phone: kindClient.phone,
                                    },
                              }
                            : {}),
                        }
                      : { delivery: deliveryPayload }
                }
                submitLabel={
                  targetStatus
                    ? "Change status"
                    : targetKind
                      ? "Change type"
                      : "Save delivery"
                }
                onClose={() => setChangePrompt(false)}
                onDone={(updated) => {
                  setChangePrompt(false);
                  const refund = paid > 0;
                  const from = targetStatus
                    ? STATUS_BADGE_LABELS[curStatus]
                    : sale.kind;
                  const deliveryChange = !targetStatus && !targetKind;
                  const hadDelivery = !!liveDelivery;
                  applySale(updated);
                  onChanged?.();
                  if (deliveryChange) {
                    const d = updated.delivery;
                    toast.success(
                      !d || d.status === "CANCELLED"
                        ? "Delivery removed from the receipt."
                        : hadDelivery
                          ? "Delivery updated."
                          : "Delivery added to the receipt."
                    );
                    return;
                  }
                  if (targetStatus === "PENDING") {
                    toast.success(
                      refund
                        ? `Receipt reverted to pending — ${fmtNum(
                            paid
                          )} returned.`
                        : "Receipt reverted to pending."
                    );
                  } else if (targetStatus === "CANCELLED") {
                    toast.success(
                      refund
                        ? `Receipt cancelled — ${fmtNum(paid)} returned.`
                        : "Receipt cancelled."
                    );
                  } else if (targetStatus === "CONFIRMED") {
                    toast.success(
                      `Receipt confirmed by ${
                        updated.confirmed_by_name ?? "an authorised employee"
                      }.`
                    );
                  } else {
                    toast.success(
                      `Receipt changed from ${from} to ${updated.kind}.`
                    );
                  }
                }}
              />
              <SerialPickModal
                open={!!serialFor}
                mode="out"
                title="RETURN"
                item={serialFor}
                serials={
                  serialFor
                    ? returnSerials[serialFor.lineId] ?? []
                    : []
                }
                onChange={(v) =>
                  setReturnSerials((m) => ({
                    ...m,
                    [serialFor.lineId]: v,
                  }))
                }
                onClose={() => setSerialFor(null)}
                zClass="z-[75]"
                poolLabel="Sold on this receipt — tap to return"
                invalidSerialMsg={(s) =>
                  `"${s}" was not sold on this receipt.`
                }
              />
            </>
          ) : null}
        </div>
      </div>
    </div>,
    document.body
  );
}
