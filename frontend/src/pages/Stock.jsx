import {
  ArrowLeftRight,
  ChartColumn,
  ClipboardCheck,
  Loader2,
  PackageCheck,
  PackageMinus,
  PackagePlus,
  ScanBarcode,
  Search,
  Settings2,
  Truck,
  X,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import DashboardLayout from "../components/DashboardLayout";
import { useDefaultPosSettings } from "../components/DrawingModal";
import LiveSuggestInput from "../components/LiveSuggestInput";
import PageHero from "../components/PageHero";
import SerialPickModal from "../components/SerialPickModal";
import StockActionSelect from "../components/StockActionSelect";
import StockSettingsModal from "../components/StockSettingsModal";
import StockTransferPanel from "../components/StockTransferPanel";
import SupplierReceiptModal, {
  buildSupplierDoc,
} from "../components/SupplierReceiptModal";
import { useAuth } from "../context/AuthContext";
import { useStockFeed } from "../context/StockFeedContext";
import { useToast } from "../context/ToastContext";
import { Badge, Card, ErrorState, Spinner } from "../components/ui";
import StockBranchPicker from "../components/StockBranchPicker";
import { api, roleBase } from "../lib/api";
import { cleanQty } from "../lib/num";
import {
  normalizePhone,
  phoneDraft,
  PHONE_PLACEHOLDER,
} from "../lib/phone";
import {
  PAYMENT_METHOD_MODES,
  posSettingsOf,
} from "../lib/posSettings";
import { printReceipt, printSupplierTicket } from "../lib/printer";
import {
  featureEnabled,
  useFeatureSections,
} from "../lib/sections";
import { useStockBranch, withStockBranch } from "../lib/stockBranch";
import {
  canEditStockSettings,
  stockSettingsOf,
} from "../lib/stockSettings";
import { LAST_STORE_SECTION_KEY } from "../lib/storeNav";

const fmtNum = (v) =>
  Number(v).toLocaleString(undefined, { maximumFractionDigits: 6 });

const fmtMoney = (v) =>
  Number(v).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const firstErr = (d) => {
  if (!d) return null;
  if (typeof d === "string") return d;
  if (Array.isArray(d)) return firstErr(d[0]);
  if (typeof d === "object") return firstErr(Object.values(d)[0]);
  return String(d);
};

const THEMES = {
  STOCK_IN: {
    label: "Stock In",
    icon: PackagePlus,
    tone: "emerald",
    blurb: "Receive stock from a supplier — enter quantities and buying prices.",
    iconBox:
      "bg-gradient-to-br from-emerald-600 to-teal-600 shadow-emerald-600/25",
    tabActive:
      "bg-gradient-to-r from-emerald-600 to-teal-600 text-white shadow-md shadow-emerald-600/30",
    heading: "text-emerald-600 dark:text-emerald-400",
    cardBorder: "border-emerald-200 dark:border-emerald-500/25",
    focus:
      "focus:border-emerald-500 focus:ring-emerald-500/15 dark:focus:border-emerald-400",
    button:
      "bg-gradient-to-r from-emerald-600 to-teal-600 text-white shadow-md shadow-emerald-600/30 hover:from-emerald-500 hover:to-teal-500",
  },
  STOCK_OUT: {
    label: "Stock Out",
    icon: PackageMinus,
    tone: "rose",
    blurb: "Take stock out of the store — damaged, returned or written-off items.",
    iconBox: "bg-gradient-to-br from-rose-600 to-pink-600 shadow-rose-600/25",
    tabActive:
      "bg-gradient-to-r from-rose-600 to-pink-600 text-white shadow-md shadow-rose-600/30",
    heading: "text-rose-600 dark:text-rose-400",
    cardBorder: "border-rose-200 dark:border-rose-500/25",
    focus:
      "focus:border-rose-500 focus:ring-rose-500/15 dark:focus:border-rose-400",
    button:
      "bg-gradient-to-r from-rose-600 to-pink-600 text-white shadow-md shadow-rose-600/30 hover:from-rose-500 hover:to-pink-500",
  },
  TRADE: {
    label: "Add Trade",
    icon: ArrowLeftRight,
    tone: "amber",
    blurb: "Trade stock out for production or to another party.",
    iconBox:
      "bg-gradient-to-br from-amber-500 to-orange-600 shadow-amber-600/25",
    tabActive:
      "bg-gradient-to-r from-amber-500 to-orange-600 text-white shadow-md shadow-amber-600/30",
    heading: "text-amber-600 dark:text-amber-400",
    cardBorder: "border-amber-200 dark:border-amber-500/25",
    focus:
      "focus:border-amber-500 focus:ring-amber-500/15 dark:focus:border-amber-400",
    button:
      "bg-gradient-to-r from-amber-500 to-orange-600 text-white shadow-md shadow-amber-600/30 hover:from-amber-400 hover:to-orange-500",
  },
  TRANSFER: {
    label: "Add Transfer",
    icon: Truck,
    tone: "indigo",
    blurb: "Move stock between branches.",
    iconBox:
      "bg-gradient-to-br from-indigo-600 to-violet-600 shadow-indigo-600/25",
    tabActive:
      "bg-gradient-to-r from-indigo-600 to-violet-600 text-white shadow-md shadow-indigo-600/30",
    heading: "text-indigo-600 dark:text-indigo-400",
    cardBorder: "border-indigo-200 dark:border-indigo-500/25",
    focus:
      "focus:border-indigo-500 focus:ring-indigo-500/15 dark:focus:border-indigo-400",
    button:
      "bg-gradient-to-r from-indigo-600 to-violet-600 text-white shadow-md shadow-indigo-600/30",
  },
};

const ROUTE_SLUGS = {
  STOCK_IN: "stock-in",
  STOCK_OUT: "stock-out",
  TRADE: "trade",
  TRANSFER: "transfer",
};

const fieldCls = (theme, extra = "") =>
  `w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 shadow-sm transition-all placeholder:text-slate-400 hover:border-slate-300 focus:outline-none focus:ring-4 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:placeholder:text-slate-500 dark:hover:border-white/20 ${theme.focus} ${extra}`;

const cellCls = (theme, extra = "") =>
  `w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-sm text-right tabular-nums text-slate-900 shadow-sm transition-all placeholder:text-slate-300 focus:outline-none focus:ring-2 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:placeholder:text-slate-600 ${theme.focus} ${extra}`;

// Stock status is conveyed by colouring the in-stock figure — no badge.
function qtyTone(item) {
  if (!item.track_stock) return "text-slate-400 dark:text-slate-500";
  const q = Number(item.stock_qty ?? 0);
  if (q <= 0) return "text-rose-600 dark:text-rose-400";
  const level = item.low_stock_alert
    ? Number(item.low_stock_level ?? 5)
    : 5;
  if (q <= level) return "text-amber-600 dark:text-amber-400";
  return "text-emerald-600 dark:text-emerald-400";
}

function FieldLabel({ children, required }) {
  return (
    <span className="block text-sm font-semibold text-slate-700 dark:text-slate-300">
      {children}
      {required && <span className="text-rose-500"> *</span>}
    </span>
  );
}

export default function Stock({ action = "STOCK_IN", section = "COUNTER" }) {
  const { user } = useAuth();
  const toast = useToast();
  const base = roleBase(user);
  const feats = useFeatureSections();
  const [stockBranch, setStockBranch] = useStockBranch(user);
  const [items, setItems] = useState([]);
  const [settings, setSettings] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const tab = THEMES[action] ? action : "STOCK_IN";
  const sectionName = section === "SHELF" ? "Shelf" : "Counter";
  const [search, setSearch] = useState("");
  const [serialFor, setSerialFor] = useState(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [qty, setQty] = useState({});
  const [price, setPrice] = useState({});
  const [picked, setPicked] = useState({}); // itemId -> [serial]
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState(null);

  const [supplier, setSupplier] = useState({ id: null, name: "", contact: "" });
  const [paid, setPaid] = useState("");
  const [paymentMode, setPaymentMode] = useState("");
  const [fromTill, setFromTill] = useState("");
  const [payAmount, setPayAmount] = useState("");
  const [receiptDoc, setReceiptDoc] = useState(null);
  const [branches, setBranches] = useState([]);

  const [outReason, setOutReason] = useState("");
  const [returned, setReturned] = useState("");
  const [returnedAmount, setReturnedAmount] = useState("");

  const [tradeReason, setTradeReason] = useState("PRODUCTION");
  const [party, setParty] = useState({ id: null, name: "", contact: "" });

  // "Production" is a trade reason only while the company uses the
  // production section — fall back to Other when it's switched off.
  const productionOn = featureEnabled(feats, "production_management");
  useEffect(() => {
    if (!productionOn && tradeReason === "PRODUCTION") {
      setTradeReason("OTHER");
    }
  }, [productionOn, tradeReason]);

  const theme = THEMES[tab];
  const ThemeIcon = theme.icon;

  const load = useCallback(
    async ({ silent = false } = {}) => {
      if (!silent) setLoading(true);
      try {
        const [itemData, settingsData] = await Promise.all([
          api(withStockBranch("/items/", stockBranch)),
          api("/stock-settings/"),
        ]);
        setItems(itemData);
        setSettings(settingsData.settings);
        setLoadError(null);
      } catch (err) {
        setLoadError(err.message);
        if (!silent) toast.error(err.message);
      } finally {
        setLoading(false);
      }
    },
    [toast, stockBranch]
  );

  useEffect(() => {
    load();
  }, [load]);

  // Branch rows carry the merged POS settings — the payment channels +
  // letterhead the paid-from-till pick and the supplier receipt need.
  useEffect(() => {
    api("/branches/")
      .then(setBranches)
      .catch(() => setBranches([]));
  }, []);

  const feed = useStockFeed();
  useEffect(() => {
    if (feed?.version != null) load({ silent: true });
  }, [feed?.version, load]);

  useEffect(() => {
    setQty({});
    setPrice({});
    setFormError(null);
    setDetailsOpen(false);
  }, [tab]);

  /* Picked serials persist per section/branch/activity until the user
     clears them (or the movement submits) — a reload or tab switch
     never loses a scanned list. */
  const pickedKey = `ma_stock_serials_${section}_${stockBranch}_${tab}`;
  const pickedKeyRef = useRef(null);
  useEffect(() => {
    try {
      setPicked(JSON.parse(localStorage.getItem(pickedKey) ?? "{}") ?? {});
    } catch {
      setPicked({});
    }
    pickedKeyRef.current = pickedKey;
  }, [pickedKey]);
  useEffect(() => {
    if (pickedKeyRef.current !== pickedKey) return;
    try {
      localStorage.setItem(pickedKey, JSON.stringify(picked));
    } catch {
      /* storage full/blocked — picking still works in memory */
    }
  }, [picked, pickedKey]);

  useEffect(() => {
    sessionStorage.setItem(LAST_STORE_SECTION_KEY, section);
  }, [section]);

  const query = search.trim().toUpperCase();
  const visible = items
    .filter((i) => i.section === section)
    .filter(
      (i) =>
        !query ||
        i.name.includes(query) ||
        (i.category?.name ?? "").includes(query)
    );

  const canMove = (i) => !i.is_suspended;

  /* Serial-tracked lines: the scanned serials ARE the quantity — a
     stock-in registers each one, out/trade remove existing ones. */
  const serialsOf = (item) => picked[item.id] ?? [];

  // Per-section stock settings — Required collects the detail, Optional
  // shows it without forcing it, Off hides it entirely.
  const cfg = stockSettingsOf(settings, section);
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

  const lines = items
    .filter((i) => canMove(i))
    .map((i) => {
      const v = price[i.id] ?? i.last_buying_price;
      const serials = i.track_serials ? serialsOf(i) : null;
      return {
        item: i,
        qty: serials ? serials.length : Number(qty[i.id]),
        serials,
        buying_price:
          showPrice && v !== "" && v != null ? Number(v) : null,
      };
    })
    .filter((l) => l.qty > 0);

  const lineQtyTotal = lines.reduce((s, l) => s + l.qty, 0);
  const lineValueTotal = lines.reduce(
    (s, l) => s + l.qty * (l.buying_price ?? 0),
    0
  );

  // Payment settings for the picked catalog scope — the branch's own
  // POS settings, the global defaults for the main store.
  const defCfg = useDefaultPosSettings();
  const scopeBranch =
    branches.find((b) => String(b.id) === String(stockBranch)) ?? null;
  const payCfg = scopeBranch ? posSettingsOf(scopeBranch) : defCfg;
  const payMethods = payCfg.payment_methods ?? [];
  const resolvedAmount =
    payAmount !== "" ? Number(payAmount) : lineValueTotal;

  // A branch scope prints on that branch's configured thermal printer;
  // the system-dialog/PDF path stays the fallback (and the only path
  // for the main store).
  const printDoc = async () => {
    if (!receiptDoc) return;
    const sent = await printSupplierTicket(
      payCfg.printer,
      receiptDoc
    ).catch(() => false);
    if (!sent) await printReceipt();
  };

  const overQty = lines
    .filter(
      (l) =>
        !l.serials &&
        tab !== "STOCK_IN" &&
        l.qty > Number(l.item.stock_qty ?? 0)
    )
    .map((l) => l.item.name);

  const submit = async () => {
    setFormError(null);
    if (lines.length === 0) {
      setFormError(
        "Enter a quantity (or scan serials) for at least one item."
      );
      return;
    }
    if (overQty.length) {
      setFormError(`Not enough stock for: ${overQty.join(", ")}.`);
      return;
    }

    let body;
    if (tab === "STOCK_IN") {
      if (supplierRequired && !supplier.name.trim()) {
        setFormError("Enter the supplier's name.");
        return;
      }
      if (supplierRequired && !paid) {
        setFormError("Select whether the supplier was paid.");
        return;
      }
      const missing = priceRequired
        ? lines.filter((l) => l.buying_price === null)
        : [];
      if (missing.length) {
        setFormError(
          `Enter a buying price for: ${missing
            .map((l) => l.item.name)
            .join(", ")}.`
        );
        return;
      }
      body = {
        kind: "STOCK_IN",
        lines: lines.map((l) => ({
          item: l.item.id,
          ...(l.serials ? { serials: l.serials } : { qty: l.qty }),
          buying_price: l.buying_price,
        })),
      };
      if (showSupplier && supplier.name.trim()) {
        if (
          supplier.contact.trim() &&
          !normalizePhone(supplier.contact)
        ) {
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
            setFormError("Select whether the payment came from the till.");
            return;
          }
          body.paid_from_till = fromTill === "YES";
          if (fromTill === "YES") {
            if (!paymentMode) {
              setFormError(
                "Select the payment method the supplier was paid through."
              );
              return;
            }
            if (!(resolvedAmount > 0)) {
              setFormError("Enter the amount paid to the supplier.");
              return;
            }
            body.payment_mode = paymentMode;
            body.payment_amount = resolvedAmount;
          }
        }
      }
    } else if (tab === "STOCK_OUT") {
      if (reasonRequired && !outReason.trim()) {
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
        kind: "STOCK_OUT",
        reason: outReason,
        money_returned: returned === "YES",
        returned_amount:
          returned === "YES" ? Number(returnedAmount) : null,
        lines: lines.map((l) => ({
          item: l.item.id,
          ...(l.serials ? { serials: l.serials } : { qty: l.qty }),
        })),
      };
    } else {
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
        kind: "TRADE_OUT",
        trade_reason: tradeReason,
        trade_party:
          showParty && party.name.trim()
            ? party.id
              ? { id: party.id, contact: party.contact }
              : { name: party.name, contact: party.contact }
            : null,
        lines: lines.map((l) => ({
          item: l.item.id,
          ...(l.serials ? { serials: l.serials } : { qty: l.qty }),
        })),
      };
    }

    setSubmitting(true);
    try {
      const created = await api(
        withStockBranch("/stock-movements/", stockBranch),
        {
          method: "POST",
          body,
        }
      );
      const word =
        tab === "STOCK_IN"
          ? "Stocked in"
          : tab === "STOCK_OUT"
            ? "Stocked out"
            : "Traded";
      toast.success(
        `${word} ${lines.length} item${lines.length === 1 ? "" : "s"} (${fmtNum(lineQtyTotal)} total).`
      );
      if (tab === "STOCK_IN" && body.supplier && created?.length) {
        // The supplier's document — paid deliveries print a payment
        // receipt, credit ones a pending goods-received note.
        const company = payCfg.company ?? {};
        setReceiptDoc(
          buildSupplierDoc(created, {
            header: scopeBranch
              ? {
                  name: scopeBranch.name,
                  lines: [
                    scopeBranch.location,
                    scopeBranch.contact,
                    scopeBranch.email,
                  ].filter(Boolean),
                }
              : {
                  name: company.name || "Main store",
                  lines: [
                    company.address,
                    [company.phone, company.email]
                      .filter(Boolean)
                      .join(" · "),
                  ].filter(Boolean),
                },
            store: scopeBranch?.name ?? "Main store",
          })
        );
      }
      setQty({});
      setPrice({});
      setPicked({});
      if (tab === "STOCK_IN") {
        setSupplier({ id: null, name: "", contact: "" });
        setPaid("");
        setPaymentMode("");
        setFromTill("");
        setPayAmount("");
      } else if (tab === "STOCK_OUT") {
        setOutReason("");
        setReturned("");
        setReturnedAmount("");
      } else {
        setTradeReason(productionOn ? "PRODUCTION" : "OTHER");
        setParty({ id: null, name: "", contact: "" });
      }
      await load();
      feed?.refresh();
    } catch (err) {
      setFormError(firstErr(err.data) ?? err.message);
    } finally {
      setSubmitting(false);
    }
  };

  /* Serial button — opens the SerialPickModal for the item; shared by
     the mobile list and the desktop table so they behave the same. */
  const serialButton = (item, disabled = false) => {
    const count = serialsOf(item).length;
    return (
      <button
        type="button"
        onClick={() => setSerialFor(item)}
        disabled={disabled}
        className={`inline-flex w-32 items-center justify-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed ${
          count > 0
            ? "border-indigo-500 bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300"
            : "border-slate-200 text-slate-500 hover:border-indigo-300 hover:text-indigo-600 dark:border-white/10 dark:text-slate-400"
        }`}
      >
        <ScanBarcode className="h-3.5 w-3.5" />
        {count} serial{count === 1 ? "" : "s"}
      </button>
    );
  };

  const sectionSlug = section === "SHELF" ? "shelf" : "counter";
  const nav = [
    {
      icon: ClipboardCheck,
      label: `${sectionName} Stock Take`,
      to: `${base}/store-management/${sectionSlug}-stock-take`,
    },
    {
      icon: PackageCheck,
      label: "Store Requests",
      to: `${base}/store-management/requests`,
    },
    {
      icon: PackageMinus,
      label: "Store Returns",
      to: `${base}/store-management/returns`,
    },
    {
      icon: Truck,
      label: `${sectionName} Suppliers`,
      to: `${base}/store-management/${sectionSlug}-suppliers`,
    },
    {
      icon: ChartColumn,
      label: `${sectionName}-Stock Report`,
      to: `${base}/store-management/${sectionSlug}-stock-report`,
    },
    {
      icon: Settings2,
      label: `${sectionName} Stock Settings`,
      active: settingsOpen,
      onClick: () => setSettingsOpen(true),
    },
  ];

  return (
    <DashboardLayout nav={nav} title={`${sectionName} ${theme.label}`}>
      <div className="mx-auto max-w-6xl">
        <PageHero
          icon={ThemeIcon}
          tone={theme.iconBox}
          title={`${sectionName} ${theme.label}`}
          sub={
            tab === "TRADE" && !productionOn
              ? "Trade stock out to another party."
              : theme.blurb
          }
          className="mb-5"
        />

        {tab === "TRANSFER" ? (
          <StockTransferPanel
            section={section}
            stockBranch={stockBranch}
            setStockBranch={setStockBranch}
            items={items}
            itemsLoading={loading}
            itemsError={loadError}
            onItemsReload={load}
            feed={feed}
            theme={theme}
          />
        ) : (
          <div className="grid items-start gap-5 lg:grid-cols-[1fr_20rem] xl:grid-cols-[1fr_22rem]">
            <Card className="overflow-hidden">
              <div className="flex flex-wrap items-center gap-3 border-b border-slate-200/80 px-4 py-3.5 sm:px-5 dark:border-white/5">
                <StockActionSelect
                  value={`${sectionSlug}-${ROUTE_SLUGS[tab]}`}
                  section={section}
                />
                <StockBranchPicker
                  branch={stockBranch}
                  onChange={setStockBranch}
                />
                <div className="relative min-w-44 flex-1">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    value={search}
                    onChange={(e) =>
                      setSearch(e.target.value.toUpperCase())
                    }
                    placeholder="SEARCH ITEMS"
                    autoComplete="off"
                    className={`${fieldCls(theme)} py-2 pl-9 uppercase`}
                  />
                </div>
              </div>

              {loading ? (
                <div className="flex justify-center py-16">
                  <Spinner />
                </div>
              ) : loadError && items.length === 0 ? (
                <ErrorState message={loadError} onRetry={load} />
              ) : visible.length === 0 ? (
                <p className="px-6 py-16 text-center text-sm text-slate-400">
                  No items found.
                </p>
              ) : (
                <>
                {/* Mobile: compact list — fits the screen, no sideways scroll */}
                <ul className="divide-y divide-slate-100 sm:hidden dark:divide-white/5">
                  {visible.map((item) => {
                    const movable = canMove(item);
                    const over =
                      movable &&
                      item.track_stock &&
                      tab !== "STOCK_IN" &&
                      Number(qty[item.id]) > Number(item.stock_qty ?? 0);
                    return (
                      <li
                        key={item.id}
                        className={`px-4 py-3 ${
                          item.is_suspended ? "opacity-50" : ""
                        }`}
                      >
                        <div className="flex items-center gap-3">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <p className="truncate text-sm font-semibold">
                                {item.name}
                              </p>
                              {item.is_suspended && (
                                <Badge tone="rose">SUSPENDED</Badge>
                              )}
                            </div>
                            <p
                              className={`mt-0.5 text-[11px] font-semibold tabular-nums ${qtyTone(item)}`}
                            >
                              {`${fmtNum(item.stock_qty)} in stock`}
                            </p>
                          </div>
                          {item.track_serials ? (
                            serialButton(item, !movable)
                          ) : movable ? (
                            <div className="w-20 shrink-0">
                              <input
                                type="text"
                                inputMode="decimal"
                                value={qty[item.id] ?? ""}
                                onChange={(e) =>
                                  setQty((prev) => ({
                                    ...prev,
                                    [item.id]: cleanQty(e.target.value),
                                  }))
                                }
                                placeholder="0"
                                aria-label={`Quantity for ${item.name}`}
                                className={cellCls(
                                  theme,
                                  over
                                    ? "border-rose-400 dark:border-rose-500"
                                    : ""
                                )}
                              />
                            </div>
                          ) : (
                            <span className="w-20 shrink-0 text-center text-xs text-slate-300 dark:text-slate-600">
                              —
                            </span>
                          )}
                        </div>
                        {tab === "STOCK_IN" && showPrice && movable && (
                          <div className="mt-2 flex items-center justify-end gap-2">
                            <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                              Buying price · {item.unit_of_measure}
                            </span>
                            <div className="w-24 shrink-0">
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                inputMode="decimal"
                                value={
                                  price[item.id] ??
                                  item.last_buying_price ??
                                  ""
                                }
                                onChange={(e) =>
                                  setPrice((prev) => ({
                                    ...prev,
                                    [item.id]: e.target.value,
                                  }))
                                }
                                placeholder="0.00"
                                aria-label={`Buying price for ${item.name}`}
                                className={cellCls(theme)}
                              />
                            </div>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>

                {/* Tablet / desktop: table */}
                <div className="hidden overflow-x-auto scroll-slim sm:block">
                  <table className="w-full min-w-[34rem] text-left text-sm">
                    <thead>
                      <tr className="border-b border-slate-200/80 bg-slate-50/60 text-xs uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                        <th className="px-5 py-3 font-semibold">Item</th>
                        <th className="px-3 py-3 text-right font-semibold">
                          In stock
                        </th>
                        <th className="w-28 px-3 py-3 text-right font-semibold">
                          Qty
                        </th>
                        {tab === "STOCK_IN" && (
                          <th className="w-20 px-3 py-3 text-center font-semibold">
                            Unit
                          </th>
                        )}
                        {tab === "STOCK_IN" && showPrice && (
                          <th className="w-32 px-3 py-3 text-right font-semibold">
                            Buying price
                          </th>
                        )}
                        <th className="w-12 px-3 py-3" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                      {visible.map((item) => {
                        const movable = canMove(item);
                        const serialTracked = item.track_serials;
                        const over =
                          movable &&
                          !serialTracked &&
                          item.track_stock &&
                          tab !== "STOCK_IN" &&
                          Number(qty[item.id]) > Number(item.stock_qty ?? 0);
                        const active =
                          serialTracked && serialsOf(item).length > 0;
                        return (
                          <tr
                            key={item.id}
                            className={`transition-colors hover:bg-slate-50/70 dark:hover:bg-white/[0.03] ${
                              item.is_suspended ? "opacity-50" : ""
                            } ${
                              active
                                ? "bg-indigo-50/40 dark:bg-indigo-500/[0.06]"
                                : ""
                            }`}
                          >
                            <td className="px-5 py-2.5">
                              <div className="flex items-center gap-2">
                                <p className="truncate font-semibold">
                                  {item.name}
                                </p>
                                {item.is_suspended && (
                                  <Badge tone="rose">SUSPENDED</Badge>
                                )}
                              </div>
                            </td>
                            <td
                              className={`px-3 py-2.5 text-right font-display font-bold tabular-nums ${qtyTone(item)}`}
                            >
                              {fmtNum(item.stock_qty)}
                            </td>
                            <td className="px-3 py-2.5">
                              {serialTracked ? (
                                <div className="flex justify-end">
                                  {serialButton(item, !movable)}
                                </div>
                              ) : movable ? (
                                <input
                                  type="text"
                                  inputMode="decimal"
                                  value={qty[item.id] ?? ""}
                                  onChange={(e) =>
                                    setQty((prev) => ({
                                      ...prev,
                                      [item.id]: cleanQty(e.target.value),
                                    }))
                                  }
                                  placeholder="0"
                                  aria-label={`Quantity for ${item.name}`}
                                  className={cellCls(
                                    theme,
                                    over
                                      ? "border-rose-400 dark:border-rose-500"
                                      : ""
                                  )}
                                />
                              ) : (
                                <p className="text-center text-xs text-slate-300 dark:text-slate-600">
                                  —
                                </p>
                              )}
                            </td>
                            {tab === "STOCK_IN" && (
                              <td className="px-3 py-2.5 text-center text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                                {item.unit_of_measure}
                              </td>
                            )}
                            {tab === "STOCK_IN" && showPrice && (
                              <td className="px-3 py-2.5">
                                {movable ? (
                                  <input
                                    type="number"
                                    min="0"
                                    step="0.01"
                                    inputMode="decimal"
                                    value={
                                      price[item.id] ??
                                      item.last_buying_price ??
                                      ""
                                    }
                                    onChange={(e) =>
                                      setPrice((prev) => ({
                                        ...prev,
                                        [item.id]: e.target.value,
                                      }))
                                    }
                                    placeholder="0.00"
                                    aria-label={`Buying price for ${item.name}`}
                                    className={cellCls(theme)}
                                  />
                                ) : (
                                  <p className="text-center text-xs text-slate-300 dark:text-slate-600">
                                    —
                                  </p>
                                )}
                              </td>
                            )}
                            <td className="px-3 py-2.5 text-center">
                              {item.track_stock && serialTracked && (
                                <button
                                  type="button"
                                  onClick={() => setSerialFor(item)}
                                  className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-indigo-50 hover:text-indigo-500 dark:hover:bg-indigo-500/10"
                                  aria-label={`Serials for ${item.name}`}
                                  title="Scan serials for this movement"
                                >
                                  <ScanBarcode className="h-4 w-4" />
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                </>
              )}
            </Card>

            <div
              className={`scroll-slim lg:sticky lg:top-24 ${
                detailsOpen
                  ? "max-lg:fixed max-lg:inset-x-4 max-lg:bottom-24 max-lg:z-50 max-lg:mx-auto max-lg:max-h-[75dvh] max-lg:max-w-sm max-lg:overflow-y-auto max-lg:rounded-2xl max-lg:shadow-2xl"
                  : "max-lg:hidden"
              }`}
            >
              <Card className={`p-5 ${theme.cardBorder}`}>
                <div className="mb-4 flex items-center gap-2.5">
                  <span
                    className={`flex h-9 w-9 items-center justify-center rounded-lg text-white shadow ${theme.iconBox}`}
                  >
                    <ThemeIcon className="h-4.5 w-4.5" />
                  </span>
                  <div>
                    <h3 className="font-display text-sm font-bold">
                      {tab === "STOCK_IN"
                        ? "Supplier & payment"
                        : tab === "STOCK_OUT"
                          ? "Stock out details"
                          : "Trade details"}
                    </h3>
                    <p className="text-xs text-slate-400">
                      {lines.length} item{lines.length === 1 ? "" : "s"} ·{" "}
                      {fmtNum(lineQtyTotal)} qty
                    </p>
                  </div>
                </div>

                {lines.length > 0 && (
                  <ul className="mb-4 max-h-48 divide-y divide-slate-100 overflow-y-auto scroll-slim rounded-xl border border-slate-200/80 dark:divide-white/5 dark:border-white/10">
                    {lines.map((l) => (
                      <li
                        key={l.item.id}
                        className="flex items-center justify-between gap-2 px-3 py-2"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-xs font-semibold text-slate-700 dark:text-slate-200">
                            {l.item.name}
                          </p>
                          <p className="text-[11px] tabular-nums text-slate-400">
                            {l.serials
                              ? `${l.serials.length} serial${l.serials.length === 1 ? "" : "s"}`
                              : `${fmtNum(l.qty)} ${l.item.unit_of_measure}`}
                            {tab === "STOCK_IN" &&
                              l.buying_price != null &&
                              ` × ${fmtMoney(l.buying_price)}`}
                          </p>
                        </div>
                        {tab === "STOCK_IN" && showPrice && (
                          <span className="shrink-0 font-display text-xs font-bold tabular-nums text-slate-600 dark:text-slate-300">
                            {fmtMoney(l.qty * (l.buying_price ?? 0))}
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                )}

                {tab === "STOCK_IN" && (
                  <div className="space-y-3.5">
                    {showSupplier && (
                      <>
                        <LiveSuggestInput
                          id="supplier-name"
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
                          inputCls={`${fieldCls(theme)} uppercase`}
                          hint={
                            supplier.id
                              ? "Existing supplier account selected."
                              : supplier.name.trim()
                                ? "A new supplier account will be created."
                                : "Pick a suggestion or type a new supplier."
                          }
                        />
                        <LiveSuggestInput
                          id="supplier-contact"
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
                          inputCls={`${fieldCls(theme)} uppercase`}
                          phone
                          hint={
                            supplier.id
                              ? "Existing supplier account selected."
                              : "Suggestions match name or contact."
                          }
                        />
                        <div className="space-y-1.5">
                          <FieldLabel required={supplierRequired}>
                            Paid?
                          </FieldLabel>
                          <select
                            value={paid}
                            onChange={(e) => setPaid(e.target.value)}
                            className={fieldCls(theme)}
                          >
                            <option value="">Select…</option>
                            <option value="YES">Paid</option>
                            <option value="NO">Not paid — on credit</option>
                          </select>
                        </div>
                        {paid === "YES" && (
                          <>
                            <div className="space-y-1.5">
                              <FieldLabel required>
                                Paid from the till?
                              </FieldLabel>
                              <select
                                value={fromTill}
                                onChange={(e) =>
                                  setFromTill(e.target.value)
                                }
                                className={fieldCls(theme)}
                              >
                                <option value="">Select…</option>
                                <option value="YES">
                                  Yes — deduct from the till
                                </option>
                                <option value="NO">
                                  No — paid another way
                                </option>
                              </select>
                              {fromTill === "YES" && (
                                <p className="text-xs text-amber-600 dark:text-amber-400">
                                  Recorded as an expense — it leaves the
                                  open till's expected balance.
                                </p>
                              )}
                            </div>
                            {fromTill === "YES" && (
                              <>
                                <div className="space-y-1.5">
                                  <FieldLabel required>
                                    Paid via
                                  </FieldLabel>
                                  <select
                                    value={paymentMode}
                                    onChange={(e) =>
                                      setPaymentMode(e.target.value)
                                    }
                                    className={fieldCls(theme)}
                                  >
                                    <option value="">Select…</option>
                                    {PAYMENT_METHOD_MODES.filter(([m]) =>
                                      payMethods.includes(m)
                                    ).map(([v, label]) => (
                                      <option key={v} value={v}>
                                        {label}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                                <div className="space-y-1.5">
                                  <FieldLabel
                                    required={lineValueTotal <= 0}
                                  >
                                    Amount paid
                                  </FieldLabel>
                                  <input
                                    type="number"
                                    min="0"
                                    step="0.01"
                                    inputMode="decimal"
                                    value={payAmount}
                                    onChange={(e) =>
                                      setPayAmount(e.target.value)
                                    }
                                    placeholder={fmtMoney(lineValueTotal)}
                                    className={fieldCls(theme)}
                                  />
                                  <p className="text-xs text-slate-400">
                                    Defaults to the stock-in value.
                                  </p>
                                </div>
                              </>
                            )}
                          </>
                        )}
                      </>
                    )}
                    {showPrice && (
                      <div className="flex items-center justify-between rounded-xl bg-slate-50 px-3.5 py-2.5 text-xs font-semibold text-slate-500 dark:bg-white/5 dark:text-slate-400">
                        <span>Stock-in value</span>
                        <span className="font-display text-sm font-bold tabular-nums text-slate-700 dark:text-slate-200">
                          {fmtMoney(lineValueTotal)}
                        </span>
                      </div>
                    )}
                  </div>
                )}

                {tab === "STOCK_OUT" && (
                  <div className="space-y-3.5">
                    {showReason && (
                      <div className="space-y-1.5">
                        <FieldLabel required={reasonRequired}>
                          Reason for stock out
                        </FieldLabel>
                        <input
                          value={outReason}
                          onChange={(e) =>
                            setOutReason(e.target.value.toUpperCase())
                          }
                          placeholder="E.G. DAMAGED, EXPIRED, RETURNED"
                          autoComplete="off"
                          className={`${fieldCls(theme)} uppercase`}
                        />
                      </div>
                    )}
                    <div className="space-y-1.5">
                      <FieldLabel required>Money returned?</FieldLabel>
                      <select
                        value={returned}
                        onChange={(e) => setReturned(e.target.value)}
                        className={fieldCls(theme)}
                      >
                        <option value="">Select…</option>
                        <option value="NO">No</option>
                        <option value="YES">Yes</option>
                      </select>
                    </div>
                    {returned === "YES" && (
                      <div className="space-y-1.5">
                        <FieldLabel required>Amount returned</FieldLabel>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          inputMode="decimal"
                          value={returnedAmount}
                          onChange={(e) =>
                            setReturnedAmount(e.target.value)
                          }
                          placeholder="0.00"
                          className={fieldCls(theme)}
                        />
                      </div>
                    )}
                  </div>
                )}

                {tab === "TRADE" && (
                  <div className="space-y-3.5">
                    <div className="space-y-1.5">
                      <FieldLabel required>Reason for trade</FieldLabel>
                      <select
                        value={tradeReason}
                        onChange={(e) => setTradeReason(e.target.value)}
                        className={fieldCls(theme)}
                      >
                        <option value="">Select…</option>
                        {productionOn && (
                          <option value="PRODUCTION">Production</option>
                        )}
                        <option value="OTHER">Other</option>
                      </select>
                      {tradeReason === "PRODUCTION" && (
                        <p className="text-xs text-amber-600 dark:text-amber-400">
                          Will appear in Production Management.
                        </p>
                      )}
                      {tradeReason === "OTHER" && showParty && (
                        <p className="text-xs text-amber-600 dark:text-amber-400">
                          Creates or reuses a trader account — tracked
                          under Accounts → Traders.
                        </p>
                      )}
                    </div>
                    {tradeReason === "PRODUCTION" && showParty && (
                      <>
                        <LiveSuggestInput
                          id="party-name"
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
                          inputCls={`${fieldCls(theme)} uppercase`}
                          hint={
                            party.id
                              ? "Existing account selected."
                              : party.name.trim()
                                ? "A new trade out account will be created."
                                : partyRequired
                                  ? "Required — creates a trade out account."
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
                            className={`${fieldCls(theme)} uppercase`}
                          />
                        </div>
                      </>
                    )}
                    {tradeReason === "OTHER" && showParty && (
                      <>
                        <LiveSuggestInput
                          id="party-name"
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
                          inputCls={`${fieldCls(theme)} uppercase`}
                          hint={
                            party.id
                              ? "Existing trader account selected."
                              : party.name.trim()
                                ? "A new trader account will be created."
                                : "Pick a suggestion or type a new trader."
                          }
                        />
                        <LiveSuggestInput
                          id="party-contact"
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
                          inputCls={`${fieldCls(theme)} uppercase`}
                          hint={
                            party.id
                              ? "Existing trader account selected — edits update its contact."
                              : "Suggestions match name or phone number."
                          }
                        />
                      </>
                    )}
                  </div>
                )}

                {formError && (
                  <p className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-600 dark:border-rose-500/20 dark:bg-rose-500/10 dark:text-rose-400">
                    {formError}
                  </p>
                )}

                <button
                  type="button"
                  onClick={submit}
                  disabled={submitting || loading}
                  className={`mt-4 inline-flex w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition-all active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60 ${theme.button}`}
                >
                  {submitting && (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  )}
                  {tab === "STOCK_IN"
                    ? "Stock in"
                    : tab === "STOCK_OUT"
                      ? "Stock out"
                      : "Record trade"}
                </button>
              </Card>
            </div>
          </div>
        )}

        {tab !== "TRANSFER" && (
          <>
            {detailsOpen && (
              <div
                className="fixed inset-0 z-40 bg-slate-950/40 backdrop-blur-sm lg:hidden"
                onClick={() => setDetailsOpen(false)}
              />
            )}
            <button
              type="button"
              onClick={() => setDetailsOpen((v) => !v)}
              aria-expanded={detailsOpen}
              aria-label={`${theme.label} details — ${lines.length} item${lines.length === 1 ? "" : "s"}`}
              className={`fixed bottom-5 right-5 z-50 flex h-14 w-14 items-center justify-center rounded-full text-white shadow-xl transition-transform active:scale-95 lg:hidden ${theme.iconBox}`}
            >
              {detailsOpen ? (
                <X className="h-6 w-6" />
              ) : (
                <ThemeIcon className="h-6 w-6" />
              )}
              {lines.length > 0 && (
                <span className="absolute -right-1 -top-1 flex h-6 min-w-6 items-center justify-center rounded-full bg-rose-600 px-1.5 font-display text-[11px] font-bold leading-none text-white shadow-md">
                  {lines.length > 99 ? "99+" : lines.length}
                </span>
              )}
            </button>
          </>
        )}
      </div>

      <StockSettingsModal
        section={section}
        open={settingsOpen}
        readOnly={!canEditStockSettings(user)}
        onClose={() => setSettingsOpen(false)}
      />
      <SerialPickModal
        item={serialFor}
        open={serialFor !== null}
        mode={tab === "STOCK_IN" ? "in" : "out"}
        title={theme.label}
        serials={serialFor ? serialsOf(serialFor) : []}
        onChange={(next) =>
          serialFor &&
          setPicked((p) => ({ ...p, [serialFor.id]: next }))
        }
        onClose={() => setSerialFor(null)}
      />
      <SupplierReceiptModal
        doc={receiptDoc}
        paper={payCfg.printer?.paper}
        onPrint={printDoc}
        onClose={() => setReceiptDoc(null)}
      />
    </DashboardLayout>
  );
}
