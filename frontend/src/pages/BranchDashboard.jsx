import {
  BadgeCheck,
  Banknote,
  Barcode,
  Bike,
  Bluetooth,
  Boxes,
  ChevronDown,
  ChevronRight,
  Clock,
  CloudOff,
  Columns2,
  CreditCard,
  FileText,
  GalleryHorizontal,
  Gift,
  KeyRound,
  LayoutGrid,
  List,
  Loader2,
  Lock,
  LogIn,
  LogOut,
  Minus,
  Plus,
  Printer,
  ReceiptText,
  Search,
  Settings2,
  ShieldAlert,
  ShoppingBag,
  ShoppingBasket,
  Smartphone,
  Store,
  Trash2,
  Usb,
  Wallet,
  Wifi,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import BranchExpenseModal from "../components/BranchExpenseModal";
import BranchHeader from "../components/BranchHeader";
import BranchStockModal from "../components/BranchStockModal";
import CodeInput from "../components/CodeInput";
import DashboardLayout from "../components/DashboardLayout";
import { MOBILE_MODES } from "../components/DrawingModal";
import LiveSuggestInput from "../components/LiveSuggestInput";
import PlaceSuggestInput from "../components/PlaceSuggestInput";
import PosSettingsModal from "../components/PosSettingsModal";
import TargetPulse from "../components/TargetPulse";
import ReceiptModal, { ReceiptCopies } from "../components/ReceiptModal";
import {
  Badge,
  Button,
  Card,
  ErrorState,
  Spinner,
} from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { api, canAccessSection, roleBase } from "../lib/api";
import { cleanQty } from "../lib/num";
import {
  applySaleToItems,
  buildOfflineReceipt,
  cachedGet,
  cacheRead,
  cacheReadMeta,
  cacheWrite,
  enqueueSale,
  isNetworkErr,
  lookupClients,
  lookupCode,
  markOffline,
  rememberClients,
  rememberCode,
} from "../lib/offline";
import {
  deliveryEnabled,
  formatBranchTime,
  POS_THEMES,
  paymentDetailText,
  payThroughLines,
  posSettingsOf,
  posThemeOf,
  receiptPaperClass,
  writeDevicePrinter,
} from "../lib/posSettings";
import {
  autoConnectPrinters,
  onPrinterDrop,
  onPrinterPlug,
  pickBluetoothPrinter,
  pickUsbPrinter,
  printReceipt,
  printSaleTicket,
  probePrinter,
  savedPrinterAvailable,
} from "../lib/printer";
import { warmReceiptPdfLibs } from "../lib/receiptPdf";
import {
  currentPosition,
  estimateRoute,
  fmtDuration,
  mapsKey,
} from "../lib/gmaps";
import {
  normalizePhone,
  phoneDraft,
  PHONE_PLACEHOLDER,
} from "../lib/phone";

const fmtMoney = (v) =>
  Number(v).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const fmtNum = (v) =>
  Number(v).toLocaleString(undefined, { maximumFractionDigits: 6 });

const inputCls =
  "w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 shadow-sm transition-all placeholder:text-slate-400 hover:border-slate-300 focus:border-indigo-500 focus:outline-none focus:ring-4 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:placeholder:text-slate-500 dark:hover:border-white/20 dark:focus:border-indigo-400";

const KINDS = [
  { id: "SALE", label: "Sale", icon: ShoppingBag },
  { id: "CREDIT", label: "Credit", icon: CreditCard },
  { id: "QUOTATION", label: "Quotation", icon: FileText },
  { id: "GIFT", label: "Gift", icon: Gift },
];

// Transaction kind → the verified code's permission flag and the verb
// used in blocked messages. QUOTATION moves no stock — ungated.
const KIND_PERM = {
  SALE: { flag: "can_sell", verb: "make sales" },
  CREDIT: { flag: "can_credit", verb: "give credit" },
  GIFT: { flag: "can_gift", verb: "give gifts" },
};

const PAY_METHODS = [
  { id: "CASH", label: "Cash" },
  { id: "MPESA", label: "M-Pesa" },
  { id: "MPESA_TILL", label: "M-Pesa Till" },
  { id: "MPESA_PAYBILL", label: "M-Pesa Paybill" },
  { id: "MPESA_POCHI", label: "Pochi la Biashara" },
  { id: "MPESA_PHONE", label: "Phone Number" },
  { id: "VISA", label: "Visa" },
];

const PAY_LABELS = Object.fromEntries(
  PAY_METHODS.map((m) => [m.id, m.label])
);

// Item picker layouts — two top-level groups: cards (a block grid or
// horizontal scroll rows) and list (one column or split into two).
// `view` holds the concrete style; CARD_VIEWS maps it to its group.
const POS_ITEM_VIEWS = ["cards", "horizontal", "list", "split"];
const CARD_VIEWS = ["cards", "horizontal"];

const MPESA_MODES = MOBILE_MODES;

const stockOf = (item) =>
  item.track_stock
    ? item.track_serials
      ? (item.serials?.length ?? 0)
      : Number(item.stock_qty ?? 0)
    : null;

const priceOf = (item) => Number(item.min_selling_price ?? 0);

/* ---------- branch clock ---------- */

// Ticks every second, so it owns its own state: one small span re-render
// a second instead of re-rendering the whole POS grid and cart.
function PosClock({ time, className, iconClass }) {
  const format = time?.format;
  const offset = time?.utc_offset;
  const [clock, setClock] = useState(() => formatBranchTime(time));
  useEffect(() => {
    const tick = () =>
      setClock(formatBranchTime({ format, utc_offset: offset }));
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [format, offset]);
  return (
    <span className={className}>
      <Clock className={iconClass} />
      {clock}
    </span>
  );
}

/* ---------- serial picker ---------- */

function SerialPickerModal({ item, taken, onClose, onAdd, t = POS_THEMES.indigo }) {
  const [picked, setPicked] = useState([]);
  const [filter, setFilter] = useState("");

  const available = (item.serials ?? []).filter(
    (s) => !taken.includes(s) && s.includes(filter.trim().toUpperCase())
  );

  const toggle = (s) =>
    setPicked((p) =>
      p.includes(s) ? p.filter((x) => x !== s) : [...p, s]
    );

  const onKey = (e) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    const exact = (item.serials ?? []).find(
      (s) => s === filter.trim().toUpperCase() && !taken.includes(s)
    );
    if (exact) {
      toggle(exact);
      setFilter("");
    }
  };

  return createPortal(
    <div className="fixed inset-x-0 top-0 z-50 flex h-dvh items-center justify-center p-4">
      <div
        className="absolute inset-0 bg-slate-950/50 backdrop-blur-sm"
        onClick={onClose}
      />
      <div className="relative w-full max-w-md animate-menu-pop">
        <Card>
          <div className="flex items-center justify-between border-b border-slate-200/80 px-5 py-4 dark:border-white/5">
            <div className="flex min-w-0 items-center gap-2.5">
              <Barcode className={`h-4.5 w-4.5 shrink-0 ${t.text}`} />
              <div className="min-w-0">
                <h3 className="truncate font-display font-semibold">
                  {item.name}
                </h3>
                <p className="text-xs text-slate-400">
                  Select the serial number(s) being sold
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
          <div className="space-y-3 p-5">
            <input
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              onKeyDown={onKey}
              placeholder="TYPE OR SCAN A SERIAL NUMBER"
              autoComplete="off"
              autoFocus
              className={`${inputCls} uppercase`}
            />
            {picked.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {picked.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => toggle(s)}
                    className={`inline-flex items-center gap-1 rounded-full ${t.badge} px-2.5 py-1 text-xs font-bold text-white`}
                  >
                    {s}
                    <X className="h-3 w-3" />
                  </button>
                ))}
              </div>
            )}
            <div className="scroll-slim max-h-56 overflow-y-auto rounded-xl border border-slate-200 dark:border-white/10">
              {available.length === 0 ? (
                <p className="px-4 py-8 text-center text-xs text-slate-400">
                  {filter
                    ? "No serial matches — check the number and try again."
                    : "No serials available for this item."}
                </p>
              ) : (
                <ul className="divide-y divide-slate-100 dark:divide-white/5">
                  {available.map((s) => {
                    const on = picked.includes(s);
                    return (
                      <li key={s}>
                        <button
                          type="button"
                          onClick={() => toggle(s)}
                          className={`flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm font-semibold transition-colors ${
                            on
                              ? t.subtle
                              : "hover:bg-slate-50 dark:hover:bg-white/5"
                          }`}
                        >
                          <Barcode className="h-4 w-4 shrink-0 text-slate-400" />
                          <span className="flex-1 truncate">{s}</span>
                          {on && (
                            <BadgeCheck className={`h-4 w-4 shrink-0 ${t.plus}`} />
                          )}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
            <Button
              type="button"
              className="w-full"
              disabled={picked.length === 0}
              onClick={() => onAdd(picked)}
            >
              <Plus className="h-4 w-4" />
              Add {picked.length || ""} to cart
            </Button>
          </div>
        </Card>
      </div>
    </div>,
    document.body
  );
}

/* ---------- main page ---------- */

export default function BranchDashboard() {
  const { branchId } = useParams();
  const { user, loading: authLoading } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const base = roleBase(user);

  const tokenKey = `ma_branch_token_${branchId}`;
  const infoKey = `ma_branch_info_${branchId}`;

  const [branch, setBranch] = useState(() => {
    try {
      return JSON.parse(sessionStorage.getItem(infoKey) ?? "null");
    } catch {
      return null;
    }
  });
  const [token, setToken] = useState(() => sessionStorage.getItem(tokenKey));
  // Offline mode: no branch token (e.g. the tab was closed mid-outage)
  // but cached items exist — the till keeps selling, sales queue in the
  // outbox and sync after the branch signs in properly.
  const [offlineMode, setOfflineMode] = useState(
    () => location.state?.offline === true
  );
  const [canOffline, setCanOffline] = useState(false);
  const session = token ?? (offlineMode ? "offline" : null);
  const [items, setItems] = useState(null);
  const [itemsAt, setItemsAt] = useState(null);
  const [loadError, setLoadError] = useState(null);

  const [password, setPassword] = useState("");
  const [unlocking, setUnlocking] = useState(false);
  const [unlockError, setUnlockError] = useState(null);

  /* POS state */
  // The cart survives a page refresh — a mid-sale reload keeps the
  // lines (sessionStorage is per-tab, so a fresh tab starts empty).
  const cartKey = `ma_cart_${branchId}`;
  const [cart, setCart] = useState(() => {
    try {
      return JSON.parse(sessionStorage.getItem(cartKey) ?? "[]");
    } catch {
      return [];
    }
  });
  useEffect(() => {
    sessionStorage.setItem(cartKey, JSON.stringify(cart));
  }, [cart, cartKey]);
  const [search, setSearch] = useState("");
  const [view, setView] = useState(() => {
    const v =
      localStorage.getItem("ma_pos_view") ??
      posSettingsOf(branch).pos.default_view;
    return POS_ITEM_VIEWS.includes(v) ? v : "cards";
  });
  const viewGroup = CARD_VIEWS.includes(view) ? "cards" : "list";
  // Last style picked per group — switching groups restores it.
  const [layouts, setLayouts] = useState(() => ({
    cards: "cards",
    list: "list",
    [viewGroup]: view,
  }));
  const pickView = (v) => {
    setView(v);
    setLayouts((l) => ({
      ...l,
      [CARD_VIEWS.includes(v) ? "cards" : "list"]: v,
    }));
    localStorage.setItem("ma_pos_view", v);
  };
  const pickGroup = (g) => pickView(layouts[g]);
  const [kind, setKind] = useState(() => {
    const s = posSettingsOf(branch);
    return s.cart.kinds.includes(s.pos.default_kind)
      ? s.pos.default_kind
      : s.cart.kinds[0];
  });
  const [client, setClient] = useState({ id: null, name: "", phone: "" });
  const pickedPhone = useRef("");
  const [code, setCode] = useState("");
  const [codeState, setCodeState] = useState({ status: "idle" });
  const [payOpen, setPayOpen] = useState(false);
  const [payRows, setPayRows] = useState([
    { mode: "CASH", amount: "", code: "" },
  ]);
  const [serialItem, setSerialItem] = useState(null);
  const [completing, setCompleting] = useState(false);
  const [checkoutError, setCheckoutError] = useState(null);
  const [receipt, setReceipt] = useState(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [expenseOpen, setExpenseOpen] = useState(false);
  const [stockOpen, setStockOpen] = useState(false);
  const [cartOpen, setCartOpen] = useState(false);
  /* delivery dispatch */
  const [deliver, setDeliver] = useState(false);
  const [destText, setDestText] = useState("");
  const [dest, setDest] = useState(null);
  // Last Places query outcome — null until a query lands, then
  // "ok" (pickable suggestions), "empty" (answered, nothing to pick)
  // or "down" (Places can't answer — key without the product, blocked
  // script). A pin is only required while a pick can exist.
  const [placesStatus, setPlacesStatus] = useState(null);
  const [riderId, setRiderId] = useState("");
  const [riders, setRiders] = useState([]);
  // Route estimate priced in the background once the destination pin
  // lands — sent with the sale so the delivery carries its expected
  // time/distance without depending on the rider's phone.
  const [routeEst, setRouteEst] = useState(null);
  const [routeBusy, setRouteBusy] = useState(false);
  const routeJob = useRef(null);
  // Printer gate — "idle" until the first probe resolves, then
  // "ok" / "blocked" (reason) / "off" (printer printing disabled).
  const [printerState, setPrinterState] = useState({ status: "idle" });
  const [printerTick, setPrinterTick] = useState(0);
  const [printerScanning, setPrinterScanning] = useState(false);
  // A manual Retry asks for a reconnect even when the auto-connect
  // setting is off — the next probe honours the flag once.
  const forcePrinterConnect = useRef(false);
  // Last resolved printer status — drives the connect/disconnect
  // toasts (only on transitions, not every probe tick).
  const lastPrinterStatus = useRef("idle");
  const setPrinterStatus = useCallback((s) => {
    lastPrinterStatus.current = s.status;
    setPrinterState(s);
  }, []);

  const cfg = posSettingsOf(branch);
  const t = posThemeOf(branch);
  const mapsApiKey = mapsKey(cfg);
  // Delivery off in POS settings hides the whole dispatch feature.
  const deliveryOn = deliveryEnabled(cfg);
  // While "Connect to printer" is on, the signature code stays locked
  // until the configured default printer is actually reachable.
  const printerBlocked =
    cfg.printer.enabled && printerState.status !== "ok";

  const signOutBranch = useCallback(() => {
    sessionStorage.removeItem(tokenKey);
    sessionStorage.removeItem(infoKey);
    navigate(user ? `${base}/my-branches` : "/login");
  }, [tokenKey, infoKey, navigate, base, user]);

  // Auth failures drop whatever session was active — real or offline.
  const dropSession = useCallback(() => {
    sessionStorage.removeItem(tokenKey);
    setToken(null);
    setOfflineMode(false);
    setItems(null);
  }, [tokenKey]);

  // Branch details for the header (staff-authenticated lookup; branch-only
  // sessions get the details back from the sign-in response instead).
  useEffect(() => {
    if (branch || authLoading || !user) return;
    api(`/branches/${branchId}/`)
      .then((b) => {
        setBranch(b);
        sessionStorage.setItem(infoKey, JSON.stringify(b));
      })
      .catch((err) => setLoadError(err.message));
  }, [branch, branchId, infoKey, user, authLoading]);

  // Allocated members skip the branch password — the locked screen
  // opens itself for them (same rule as the My Branches tile).
  const autoUnlockBranch = useRef(null);
  useEffect(() => {
    if (session || !user || !branch?.is_member) return;
    if (autoUnlockBranch.current === branchId) return;
    autoUnlockBranch.current = branchId;
    api(`/branches/${branchId}/login/`, { method: "POST", body: {} })
      .then((data) => {
        sessionStorage.setItem(tokenKey, data.token);
        sessionStorage.setItem(infoKey, JSON.stringify(data.branch));
        setBranch(data.branch);
        setToken(data.token);
      })
      .catch(() => {});
  }, [session, user, branch, branchId, tokenKey, infoKey]);

  // Persist branch details so the login page can offer this till's
  // "Work offline" entry even after sessionStorage is gone.
  useEffect(() => {
    if (branch?.id) cacheWrite(`pos-branch:${branch.id}`, branch);
  }, [branch]);

  // In offline mode sessionStorage info may be gone — restore branch
  // details (settings/theme/payment methods) from the persistent copy.
  useEffect(() => {
    if (branch || !offlineMode) return;
    cacheRead(`pos-branch:${branchId}`).then(
      (b) => b && setBranch(b)
    );
  }, [branch, offlineMode, branchId]);

  const itemsCacheKey = `pos-items:${branchId}`;

  // Items grid: live fetch, falling back to the last good snapshot when
  // the network is down so the POS keeps working offline. An
  // offline-mode session reads the cache straight away — it has no real
  // token and a request would only 401.
  const loadItems = useCallback(
    async (tok) => {
      if (tok === "offline") {
        const hit = await cacheReadMeta(itemsCacheKey);
        setItems(hit?.data ?? []);
        setItemsAt(hit?.at ?? null);
        setLoadError(null);
        return;
      }
      try {
        setItemsAt(null);
        setItems(
          await cachedGet(itemsCacheKey, `/branches/${branchId}/items/`, {
            token: tok,
            onFallback: setItemsAt,
          })
        );
        setLoadError(null);
      } catch (err) {
        if (err.status === 401 || err.status === 403) {
          dropSession();
        } else {
          setLoadError(err.message);
          setItems([]);
        }
      }
    },
    [branchId, itemsCacheKey, dropSession]
  );

  useEffect(() => {
    if (session) loadItems(session);
  }, [session, loadItems]);

  // Riders allocated to this branch — the delivery picker's options.
  // Branch-token only, so offline mode keeps an empty list (the open
  // ticket path needs nobody picked anyway); a branch with delivery
  // switched off never asks.
  useEffect(() => {
    if (!session || session === "offline" || !deliveryOn) {
      setRiders([]);
      return;
    }
    let cancelled = false;
    api(`/branches/${branchId}/riders/`, { token: session })
      .then((list) => !cancelled && setRiders(list))
      .catch(() => !cancelled && setRiders([]));
    return () => {
      cancelled = true;
    };
  }, [session, branchId, deliveryOn]);

  // With no session, offer offline mode when the till has cached items.
  useEffect(() => {
    if (token) return;
    cacheRead(itemsCacheKey).then((d) => setCanOffline(Boolean(d)));
  }, [token, itemsCacheKey]);

  // Live stock — poll the counter items so stock-ins, production runs
  // and sales at other tills show up without refreshing the page.
  // Non-auth failures are swallowed so a transient error never blanks
  // the grid; 401/403 still signs the branch session out.
  useEffect(() => {
    if (!session || session === "offline") return;
    // Skip a poll while the previous one is still in flight — under load
    // a slow response would otherwise stack overlapping requests.
    let inFlight = false;
    const refresh = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const fresh = await api(`/branches/${branchId}/items/`, {
          token: session,
        });
        // Skip the re-render (and the cart-merge effect it triggers) when
        // nothing changed — re-rendering the whole grid on every poll was
        // a visible scroll hitch on low-end till hardware.
        setItems((prev) =>
          JSON.stringify(prev) === JSON.stringify(fresh) ? prev : fresh
        );
        setItemsAt(null);
        cacheWrite(`pos-items:${branchId}`, fresh);
      } catch (err) {
        if (err.status === 401 || err.status === 403) {
          dropSession();
        }
      } finally {
        inFlight = false;
      }
    };
    const tick = () => {
      if (!document.hidden) refresh();
    };
    const id = setInterval(tick, 10000);
    document.addEventListener("visibilitychange", tick);
    window.addEventListener("focus", tick);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
      window.removeEventListener("focus", tick);
    };
  }, [session, branchId, dropSession]);

  // Merge freshly polled items into the cart lines so stock limits and
  // serial availability stay accurate against live data.
  useEffect(() => {
    if (!items) return;
    const byId = Object.fromEntries(items.map((i) => [i.id, i]));
    setCart((prev) => {
      if (prev.length === 0) return prev;
      let changed = false;
      const next = prev.map((l) => {
        const fresh = byId[l.item.id];
        if (!fresh || fresh === l.item) return l;
        changed = true;
        return { ...l, item: fresh };
      });
      return changed ? next : prev;
    });
    setSerialItem((s) => (s ? (byId[s.id] ?? s) : s));
  }, [items]);

  // Reconnect the saved default printer (USB / Bluetooth) when the POS
  // opens or the printer settings change, then keep probing it: while
  // "Connect to printer" is on, an unreachable printer locks the sale
  // signature code. Re-probed every 10s and on window focus so a
  // mid-session disconnect relocks and a reconnected printer unlocks
  // itself.
  useEffect(() => {
    const p = posSettingsOf(branch).printer;
    if (!p.enabled) {
      setPrinterStatus({ status: "off" });
      return;
    }
    let cancelled = false;
    let inFlight = false;
    const probe = async (force = false) => {
      if (inFlight || cancelled) return;
      inFlight = true;
      // A user-initiated connect (pair/scan, "Connect to printer", a
      // device plugging in) — confirms with a toast once it lands.
      const manual = force || forcePrinterConnect.current;
      try {
        if (manual || p.auto_connect) {
          forcePrinterConnect.current = false;
          await autoConnectPrinters(p);
        }
        const r = await probePrinter(p);
        if (!cancelled) {
          const next = r.ok
            ? { status: "ok", name: r.name ?? null }
            : { status: "blocked", reason: r.reason };
          const prev = lastPrinterStatus.current;
          setPrinterStatus(next);
          if (
            next.status === "ok" &&
            prev !== "ok" &&
            (manual || prev === "blocked")
          ) {
            toast.success(
              `Connected to ${next.name ?? "the printer"} — you can keep selling.`
            );
          }
        }
      } finally {
        inFlight = false;
      }
    };
    probe();
    const id = setInterval(() => probe(), 10000);
    const onFocus = () => probe();
    // The transport dropping mid-session (BLE out of range, USB
    // unplugged) relocks the signature code at once, then the probe —
    // which doubles as the reconnect attempt — runs immediately
    // instead of up to 10s later.
    const offDrop = onPrinterDrop(() => {
      if (cancelled) return;
      setPrinterStatus({ status: "idle" });
      toast.error("Printer disconnected — trying to reconnect…");
      probe(true);
    });
    // A USB device plugging in may be the saved printer coming back —
    // probe (forced attach) so selling unlocks without the tick wait.
    const offPlug = onPrinterPlug(() => {
      if (cancelled) return;
      probe(true);
    });
    window.addEventListener("focus", onFocus);
    return () => {
      cancelled = true;
      clearInterval(id);
      window.removeEventListener("focus", onFocus);
      offDrop();
      offPlug();
    };
  }, [branch, printerTick, toast, setPrinterStatus]);

  // The cart is a slide-over drawer below the lg breakpoint — dismiss it
  // on Escape.
  useEffect(() => {
    if (!cartOpen) return;
    const onKey = (e) => {
      if (e.key === "Escape") setCartOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [cartOpen]);

  // Print through the configured printer when "Connect to printer" is
  // on and the device answers (raw ESC/POS bytes — no dialog at all);
  // otherwise go through the PDF print path — its exact-height page
  // box is authoritative, so the slip ends where the receipt ends
  // (the @page-size fallback gets dropped to a full driver sheet
  // whenever the dialog's margins/paper aren't on the defaults).
  const printTicket = (sale) =>
    printSaleTicket(
      cfg.printer,
      sale,
      branch,
      cfg.receipt,
      payThrough
    // Keep the promise shape — the auto-print effect clears `receipt`
    // (unmounting the hidden #pos-receipt) once this settles; the
    // rasterize + iframe print both need it mounted through the call.
    ).then((sent) => sent || printReceipt());

  // Preload the PDF-print chunk + font-embed CSS while the POS idles so
  // a dialog print rasterizes without a ~400KB lazy-import stall.
  useEffect(() => {
    warmReceiptPdfLibs();
  }, []);

  const openSettings = async () => {
    if (session === "offline") {
      if (branch?.settings) {
        setSettingsOpen(true);
      } else {
        toast.error("Settings need a connection — sign in first.");
      }
      return;
    }
    try {
      const fresh = await api(`/branches/${branchId}/settings/`, {
        token: session,
      });
      setBranch(fresh);
      sessionStorage.setItem(infoKey, JSON.stringify(fresh));
      setSettingsOpen(true);
    } catch (err) {
      if (branch?.settings) {
        setSettingsOpen(true);
      } else {
        toast.error(err.message);
      }
    }
  };

  const applySavedSettings = (updated) => {
    const prev = posSettingsOf(branch);
    const c = posSettingsOf(updated);
    setBranch(updated);
    sessionStorage.setItem(infoKey, JSON.stringify(updated));
    if (c.pos.default_view !== prev.pos.default_view) {
      pickView(
        POS_ITEM_VIEWS.includes(c.pos.default_view)
          ? c.pos.default_view
          : "cards"
      );
    }
    if (
      c.pos.default_kind !== prev.pos.default_kind &&
      c.cart.kinds.includes(c.pos.default_kind)
    ) {
      setKind(c.pos.default_kind);
    }
    // A fresh printer pick (or any printer config change) probes and
    // attaches straight away — selling unlocks as soon as it answers.
    if (JSON.stringify(c.printer) !== JSON.stringify(prev.printer)) {
      forcePrinterConnect.current = true;
      setPrinterStatus({ status: c.printer.enabled ? "idle" : "off" });
    }
    setSettingsOpen(false);
    toast.success("Point of sale settings saved.");
  };

  // "Scan" on the locked banner — the browser's own device picker is the
  // scan (WebUSB lists the attached USB devices, Web Bluetooth scans the
  // BLE printers nearby). A picked device becomes THIS device's printer
  // for THIS branch — kept in local storage, never in shared settings,
  // so another till or branch can't inherit it. Works offline too (no
  // settings PATCH needed). The forced probe then attaches the device
  // so selling unlocks straight away.
  const scanForPrinter = async (conn) => {
    setPrinterScanning(true);
    try {
      const picked =
        conn === "usb"
          ? await pickUsbPrinter()
          : await pickBluetoothPrinter();
      if (!picked) return; // picker cancelled
      writeDevicePrinter(branch?.id ?? branchId, conn, picked);
      // Flip to "checking" and force the next probe to attach — the
      // lock lifts the moment the freshly paired device answers.
      forcePrinterConnect.current = true;
      setPrinterStatus({ status: "idle" });
      setPrinterTick((n) => n + 1);
      toast.success(`${picked.name} set as this device's printer.`);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setPrinterScanning(false);
    }
  };

  // Banner "Connect to <saved name>" — reattaches the saved default
  // silently when it's still paired on this browser; when it isn't
  // (never picked here, permission revoked) the browser picker opens
  // for the saved connection type — that picker IS the scan.
  const connectSavedPrinter = async () => {
    const conn = cfg.printer.connection;
    if (conn === "wifi") {
      setPrinterTick((n) => n + 1);
      return;
    }
    try {
      if (await savedPrinterAvailable(cfg.printer)) {
        forcePrinterConnect.current = true;
        setPrinterStatus({ status: "idle" });
        setPrinterTick((n) => n + 1);
        return;
      }
    } catch {
      /* fall through to the picker */
    }
    scanForPrinter(conn);
  };

  const unlockingRef = useRef(false);
  const attemptUnlock = async (pw) => {
    if (unlockingRef.current) return;
    unlockingRef.current = true;
    setUnlockError(null);
    setUnlocking(true);
    try {
      const data = user
        ? await api(`/branches/${branchId}/login/`, {
            method: "POST",
            body: { password: pw },
          })
        : await api("/branches/login/", {
            method: "POST",
            body: { branch: branchId, password: pw },
            auth: false,
          });
      sessionStorage.setItem(tokenKey, data.token);
      sessionStorage.setItem(infoKey, JSON.stringify(data.branch));
      setBranch(data.branch);
      setToken(data.token);
      setPassword("");
    } catch (err) {
      const pwErr = err.data?.password;
      setUnlockError(
        (Array.isArray(pwErr) ? pwErr[0] : pwErr) ?? err.message
      );
      // A wrong password wipes the boxes for a fresh try; other
      // failures keep the digits so the button can retry them.
      if (pwErr) setPassword("");
    } finally {
      unlockingRef.current = false;
      setUnlocking(false);
    }
  };

  const unlock = (e) => {
    e.preventDefault();
    if (!password) {
      setUnlockError("Enter the branch password.");
      return;
    }
    attemptUnlock(password);
  };

  /* ---------- cart ---------- */

  const cartLine = (itemId) => cart.find((l) => l.item.id === itemId);

  const remainingStock = (item) => {
    const stock = stockOf(item);
    if (stock === null) return null;
    const line = cartLine(item.id);
    const inCart = item.track_serials
      ? (line?.serials.length ?? 0)
      : Number(line?.qty || 0);
    return Math.max(0, stock - inCart);
  };

  const addItem = (item) => {
    if (item.track_serials) {
      setSerialItem(item);
      return;
    }
    if (remainingStock(item) === 0) return;
    setCart((prev) => {
      const ex = prev.find((l) => l.item.id === item.id);
      if (ex) {
        return prev.map((l) =>
          l.item.id === item.id
            ? { ...l, qty: String(Number(l.qty || 0) + 1) }
            : l
        );
      }
      return [...prev, { item, qty: "1", serials: [] }];
    });
  };

  const addSerials = (item, serials) => {
    setCart((prev) => {
      const ex = prev.find((l) => l.item.id === item.id);
      if (ex) {
        return prev.map((l) =>
          l.item.id === item.id
            ? { ...l, serials: [...l.serials, ...serials] }
            : l
        );
      }
      return [...prev, { item, qty: String(serials.length), serials }];
    });
    setSerialItem(null);
  };

  const bumpQty = (line, delta) =>
    setCart((prev) =>
      prev.flatMap((l) => {
        if (l !== line) return [l];
        const stock = stockOf(l.item);
        const max = stock === null ? Infinity : stock;
        const next = Math.min(Number(l.qty || 0) + delta, max);
        // Minus at zero (or below) removes the line instead of
        // pinning the quantity at the floor.
        return next <= 0 ? [] : [{ ...l, qty: String(next) }];
      })
    );

  const setQty = (line, value) =>
    setCart((prev) =>
      prev.map((l) => {
        if (l !== line) return l;
        const stock = stockOf(l.item);
        const n = Number(value);
        // Keep the typed string when it parses in range so a trailing
        // "." or "0" survives mid-entry ("1.", "1.50"); only clamp
        // when the value actually exceeds stock.
        const within =
          Number.isFinite(n) && n >= 0 && (stock === null || n <= stock);
        const next =
          value === ""
            ? ""
            : within
              ? value
              : String(Math.min(Math.max(0, n), stock ?? n));
        return { ...l, qty: next };
      })
    );

  const removeSerial = (line, serial) =>
    setCart((prev) =>
      prev
        .map((l) =>
          l === line
            ? { ...l, serials: l.serials.filter((s) => s !== serial) }
            : l
        )
        .filter((l) => l.serials.length > 0 || !l.item.track_serials)
    );

  const removeLine = (line) =>
    setCart((prev) => prev.filter((l) => l !== line));

  // A line's effective unit price — the discount override when the
  // branch allows price edits, else the item's selling price.
  const linePrice = (l) =>
    cfg.pos.discounts && l.price != null && l.price !== ""
      ? Number(l.price)
      : priceOf(l.item);

  // Discounts only lower the price — clamped between 0 and the item's
  // selling price; an empty box reverts to the list price.
  const setPrice = (line, value) =>
    setCart((prev) =>
      prev.map((l) => {
        if (l !== line) return l;
        if (value === "") return { ...l, price: "" };
        const n = Number(value);
        return {
          ...l,
          price: String(
            Number.isFinite(n)
              ? Math.min(Math.max(0, n), priceOf(l.item))
              : 0
          ),
        };
      })
    );

  const subTotal = cart.reduce(
    (sum, l) =>
      sum +
      (l.item.track_serials ? l.serials.length : Number(l.qty || 0)) *
        linePrice(l),
    0
  );
  const taxRate = cfg.tax?.enabled ? Number(cfg.tax.rate) || 0 : 0;
  const taxAmt = (subTotal * taxRate) / 100;
  const total = subTotal + taxAmt;

  /* ---------- live code verification ---------- */

  useEffect(() => {
    if (code.length !== 6) {
      setCodeState({ status: "idle" });
      return;
    }
    let cancelled = false;
    setCodeState({ status: "checking" });
    if (session === "offline") {
      lookupCode(code).then((hit) => {
        if (cancelled) return;
        setCodeState(
          hit
            ? {
                status: "ok",
                name: hit.name,
                accountant: hit.accountant,
                can_sell: hit.can_sell ?? true,
                can_credit: hit.can_credit ?? true,
                can_gift: hit.can_gift ?? true,
                offline: true,
              }
            : { status: "unverified" }
        );
      });
      return () => {
        cancelled = true;
      };
    }
    api(`/branches/${branchId}/verify-code/`, {
      method: "POST",
      body: { code },
      token: session,
    })
      .then((d) => {
        rememberCode(code, d);
        if (!cancelled) {
          setCodeState({
            status: "ok",
            name: d.name,
            accountant: d.can_record_payments ?? d.accountant,
            can_sell: d.can_make_sales ?? true,
            can_credit: d.can_give_credit ?? true,
            can_gift: d.can_give_gifts ?? true,
          });
        }
      })
      .catch((err) => {
        if (cancelled) return;
        if (err.status === 401 || err.status === 403) {
          signOutBranch();
          return;
        }
        if (isNetworkErr(err) || err.status === 429) {
          // Offline or rate-limited: resolve the code from the local
          // cache; an unknown code is accepted optimistically and
          // verified at sync — the sale endpoint checks it anyway, so
          // a throttle 429 must never block a checkout.
          if (isNetworkErr(err)) markOffline();
          lookupCode(code).then((hit) => {
            if (cancelled) return;
            setCodeState(
              hit
                ? {
                    status: "ok",
                    name: hit.name,
                    accountant: hit.accountant,
                    can_sell: hit.can_sell ?? true,
                    can_credit: hit.can_credit ?? true,
                    can_gift: hit.can_gift ?? true,
                    offline: true,
                  }
                : { status: "unverified" }
            );
          });
          return;
        }
        setCodeState({ status: "bad" });
      });
    return () => {
      cancelled = true;
    };
  }, [code, branchId, session, signOutBranch]);

  /* ---------- checkout ---------- */

  const needsClient = kind !== "SALE";
  // An unfinished number blocks checkout — it must complete to the
  // 9 local digits (or be cleared) before the sale can go through.
  const phoneOk =
    client.phone.trim() === "" || normalizePhone(client.phone) !== "";
  const clientFilled =
    client.name.trim() !== "" && client.phone.trim() !== "";
  // For kinds that need a client, both fields must be filled; a plain
  // sale takes either field on its own — a lone number doubles as the
  // account name, a lone name registers a numberless account.
  const clientReady = phoneOk && (!needsClient || clientFilled);
  const cartValid =
    cart.length > 0 &&
    cart.every((l) =>
      l.item.track_serials ? l.serials.length > 0 : Number(l.qty) > 0
    );

  // Checkout sections from POS settings — the client block still shows
  // whenever the selected transaction type requires it.
  const kindChoices = KINDS.filter((k) => cfg.cart.kinds.includes(k.id));
  const showClient = cfg.cart.show_client || needsClient;

  /* payment — confirmed before the signature code; only a Sale can
     take a payment at the till (credits are settled from Receipts) */
  const payable = kind === "SALE" && cfg.cart.show_payment;
  const payModes = PAY_METHODS.filter((m) =>
    cfg.payment_methods.includes(m.id)
  );
  const payThrough = payThroughLines(cfg);
  const paySum = payRows.reduce(
    (s, r) => s + (Number(r.amount) || 0),
    0
  );
  const payRowsValid =
    payRows.length > 0 &&
    payRows.every(
      (r) =>
        Number(r.amount) > 0 &&
        (!MPESA_MODES.has(r.mode) || r.code.trim() !== "")
    );
  // Payment is optional: leaving the box unticked completes with no
  // payment (a pending receipt); ticking it supports splitting across
  // methods — valid rows confirm automatically, code completes it.
  const payments =
    payable && payOpen && payRowsValid && paySum <= total
      ? payRows.map((r) => ({
          mode: r.mode,
          amount: Number(r.amount),
          mpesa_code: MPESA_MODES.has(r.mode)
            ? r.code.trim().toUpperCase()
            : "",
        }))
      : null;
  const paymentReady = !payable || !payOpen || payments !== null;

  // Only an authorised employee's code may record a payment — a
  // verified non-authorised user must untick "Add payment" before the
  // sale completes. Offline-unverified codes can't prove it either.
  const payBlocked =
    payable &&
    payOpen &&
    (codeState.status === "unverified" ||
      (codeState.status === "ok" && !codeState.accountant));

  // Each kind has its own permission flag — a verified code completes
  // only the kinds its user is allowed. Offline-unknown codes queue
  // optimistically; the server re-checks the flag at sync.
  const kindPerm = KIND_PERM[kind];
  const saleBlocked =
    codeState.status === "ok" &&
    kindPerm &&
    codeState[kindPerm.flag] === false;

  const setPayRow = (i, patch) =>
    setPayRows((rs) =>
      rs.map((r, j) => (j === i ? { ...r, ...patch } : r))
    );
  const addPayRow = () => {
    const used = new Set(payRows.map((r) => r.mode));
    const next = payModes.find((m) => !used.has(m.id)) ?? payModes[0];
    const remaining = Math.max(0, total - paySum);
    setPayRows((rs) => [
      ...rs,
      {
        mode: next?.id ?? "CASH",
        amount: remaining > 0 ? remaining.toFixed(2) : "",
        code: "",
      },
    ]);
  };
  const removePayRow = (i) =>
    setPayRows((rs) => rs.filter((_, j) => j !== i));

  // Keep a single payment row synced to the cart total.
  useEffect(() => {
    setPayRows([
      {
        mode: payModes[0]?.id ?? "CASH",
        amount: total.toFixed(2),
        code: "",
      },
    ]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [total]);

  // Switching transaction type clears the payment details — and a
  // quotation can't be a delivery, nor can a branch with delivery off.
  useEffect(() => {
    setPayOpen(false);
    if (kind === "QUOTATION" || !deliveryOn) setDeliver(false);
  }, [kind, deliveryOn]);

  // Keep the selected transaction type within the enabled set.
  useEffect(() => {
    if (!kindChoices.some((k) => k.id === kind)) {
      setKind(kindChoices[0].id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, cfg.cart.kinds]);

  // Price the trip in the background — once the destination is pinned,
  // estimate the ride from the shop's pinned location (device GPS is
  // only the fallback for an unpinned branch) so the delivery starts
  // with an expected time/distance before a rider even sees the ticket.
  useEffect(() => {
    if (!deliver || !mapsApiKey || dest?.lat == null) {
      routeJob.current = null;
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
    const job = {
      pin: `${lat},${lng}`,
      promise: (async () => {
        const pos = shop ?? (await currentPosition());
        if (!pos) return null;
        return estimateRoute(mapsApiKey, pos, { lat, lng });
      })(),
    };
    routeJob.current = job;
    job.promise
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
  }, [deliver, dest, mapsApiKey, branch?.lat, branch?.lng]);

  // Delivery needs a destination — a pinned Maps pick when a key is
  // configured (the coordinates are what the background route estimate
  // and the rider's navigate link work from); free text only when
  // there's no key to pin with.
  const deliveryReady =
    !deliver ||
    (mapsApiKey
      ? placesStatus === "empty" || placesStatus === "down"
        ? destText.trim() !== ""
        : dest?.lat != null
      : destText.trim() !== "");

  const checkoutReady =
    cartValid &&
    clientReady &&
    paymentReady &&
    deliveryReady &&
    !payBlocked &&
    !saleBlocked &&
    !printerBlocked &&
    !completing;

  // Why checkout can't complete yet, in words — shown under the code
  // input so a blocked sale never looks like a dead signature field.
  const checkoutBlock = !cartValid
    ? cart.length === 0
      ? "the cart is empty"
      : "a cart line needs a quantity or serial numbers"
    : !clientReady
      ? !phoneOk
        ? "the client phone is unfinished — +254 plus 9 digits"
        : `${
            KINDS.find((k) => k.id === kind)?.label
          } needs the client's name and phone number`
      : !paymentReady
        ? "the payment isn't confirmed — fix it or untick Add payment"
        : !deliveryReady
          ? destText.trim() !== ""
            ? "pick a map suggestion for the delivery destination"
            : "delivery is ticked but has no destination"
          : null;

  const complete = async () => {
    if (printerBlocked) return;
    setCheckoutError(null);
    setCompleting(true);
    const clientRef =
      crypto.randomUUID?.() ??
      `off-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const hasClient =
      client.name.trim() || normalizePhone(client.phone);
    // The background route estimate usually resolved while the code
    // was typed — if it's still in flight give it a beat so the
    // delivery starts with its expected time/distance.
    let route = null;
    if (
      deliver &&
      dest?.lat != null &&
      routeJob.current?.pin === `${Number(dest.lat)},${Number(dest.lng)}`
    ) {
      route = await Promise.race([
        routeJob.current.promise.catch(() => null),
        new Promise((resolve) => setTimeout(() => resolve(null), 4000)),
      ]);
    }
    const body = {
      kind,
      code,
      client: hasClient
        ? {
            ...(client.id ? { id: client.id } : {}),
            name: client.name.trim(),
            phone: client.phone.trim(),
          }
        : null,
      lines: cart.map((l) => ({
        item: l.item.id,
        qty: l.item.track_serials ? l.serials.length : Number(l.qty),
        serials: l.serials,
        ...(cfg.pos.discounts && l.price != null && l.price !== ""
          ? { price: Number(l.price) }
          : {}),
      })),
      payments: payable && payments ? payments : [],
      // Sent on the live call too — if this request times out and the
      // queued replay lands, the server's idempotency key dedupes them.
      client_ref: clientRef,
      ...(deliver && destText.trim()
        ? {
            delivery: {
              address: (dest?.address ?? destText).trim(),
              lat: dest?.lat ?? null,
              lng: dest?.lng ?? null,
              place_id: dest?.placeId ?? "",
              rider: riderId ? Number(riderId) : null,
              eta_seconds: route?.seconds ?? null,
              distance_meters: route?.meters ?? null,
            },
          }
        : {}),
    };
    // The delivery slip that prints after the receipt — the server
    // response carries it on `delivery`; offline-queued sales get the
    // same block from the local dispatch form.
    const deliveryInfo =
      deliver && destText.trim()
        ? {
            status: "EN_ROUTE",
            address: (dest?.address ?? destText).trim(),
            note: "",
            rider_name: riderId
              ? (riders.find((r) => String(r.id) === String(riderId))
                  ?.name ?? null)
              : null,
          }
        : null;
    const finish = (sale, offline) => {
      setReceipt(
        deliveryInfo && !sale.delivery
          ? { ...sale, delivery: deliveryInfo }
          : sale
      );
      setCartOpen(false);
      setCart([]);
      setSearch("");
      setClient({ id: null, name: "", phone: "" });
      pickedPhone.current = "";
      setCode("");
      codeKeyed.current = false;
      setPayOpen(false);
      setDeliver(false);
      setDestText("");
      setDest(null);
      setPlacesStatus(null);
      setRiderId("");
      routeJob.current = null;
      setRouteEst(null);
      setRouteBusy(false);
      if (!offline) loadItems(session);
      toast.success(
        offline
          ? `${sale.receipt_no} saved offline — syncs when reconnected.`
          : cfg.pos.auto_print
            ? `${sale.receipt_no} completed — printing receipt.`
            : `${sale.receipt_no} completed.`
      );
    };
    const queue = async () => {
      const receipt = await buildOfflineReceipt({
        branch: branch ?? { id: Number(branchId) },
        payload: body,
        cart,
        servedByName: codeState.name ?? null,
        clientRef,
      });
      await enqueueSale(branchId, { ...body, offline: true }, receipt);
      // Decrement the local snapshot so the next offline sale sees
      // the stock and serials this sale consumed.
      setItems((cur) => {
        const next = applySaleToItems(cur ?? [], body.lines);
        cacheWrite(itemsCacheKey, next);
        return next;
      });
      finish(receipt, true);
    };
    try {
      if (session === "offline") {
        // No branch token — a real POST would only 401. Queue it.
        await queue();
        return;
      }
      const sale = await api(`/branches/${branchId}/sales/`, {
        method: "POST",
        token: session,
        body,
        // A dead-but-up interface can hang the fetch — bail to the
        // offline queue instead of blocking the till.
        signal: AbortSignal.timeout?.(15000),
      });
      finish(sale, false);
    } catch (err) {
      if (isNetworkErr(err)) {
        try {
          await queue();
        } catch {
          setCheckoutError(
            "Couldn't save the sale offline — please try again."
          );
        }
      } else if (err.status === 401 || err.status === 403) {
        signOutBranch();
        return;
      } else {
        setCheckoutError(err.message);
      }
    } finally {
      setCompleting(false);
    }
  };

  const completeRef = useRef(complete);
  useEffect(() => {
    completeRef.current = complete;
  });

  // Notify a verified non-authorised user that payments are restricted —
  // once each time the blocked state is entered (tick or code verify).
  const payBlockNotified = useRef(false);
  useEffect(() => {
    if (!payBlocked) {
      payBlockNotified.current = false;
      return;
    }
    if (payBlockNotified.current) return;
    payBlockNotified.current = true;
    toast.error(
      codeState.status === "unverified"
        ? "Offline — the code can't be verified, so payments can't be " +
            "recorded. Untick 'Add payment' to complete the sale."
        : "Not authorised — this employee can't record payments. " +
            "Untick 'Add payment' or enter an authorised code."
    );
  }, [payBlocked, codeState.status, toast]);

  // Same for a verified employee who isn't permitted to make sales —
  // quotations stay open, so steer them rather than just blocking.
  const saleBlockNotified = useRef(false);
  useEffect(() => {
    if (!saleBlocked) {
      saleBlockNotified.current = false;
      return;
    }
    if (saleBlockNotified.current) return;
    saleBlockNotified.current = true;
    toast.error(
      `${codeState.name} is not permitted to ${kindPerm.verb} — ` +
        "pick another transaction type or use an authorised code."
    );
  }, [saleBlocked, codeState.name, kindPerm, toast]);

  // The code doubles as the signature: the sale endpoint verifies it
  // server-side anyway, so fire on the 6th digit without waiting for
  // verify-code — except when a payment is pending (payments need the
  // verified accountant flag) or the code already failed. Offline the
  // code may stay unverified — the sale queues and the server checks
  // it at sync. The code must have been keyed/pasted in this field:
  // password managers autofill the password-type input, and an
  // autofilled code must never complete a sale on its own.
  const autoSubmitted = useRef(false);
  const codeKeyed = useRef(false);
  useEffect(() => {
    if (codeState.status === "checking") autoSubmitted.current = false;
    const ready =
      code.length === 6 &&
      codeKeyed.current &&
      checkoutReady &&
      codeState.status !== "bad" &&
      (codeState.status === "ok" ||
        codeState.status === "unverified" ||
        !(payable && payOpen));
    if (ready && !autoSubmitted.current) {
      autoSubmitted.current = true;
      completeRef.current();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code, codeState.status, checkoutReady, payable, payOpen]);

  // Auto-print: no receipt popup — the completed sale goes straight to
  // the configured printer, or straight to the system print dialog
  // when no printer is connected.
  // The off-screen #pos-receipt rendered below is what window.print()
  // prints; it's unmounted once printing settles. Only clears itself —
  // a newer sale's receipt is left alone.
  useEffect(() => {
    if (!receipt || !cfg.pos.auto_print) return;
    // The hidden receipt is already committed with this render —
    // print immediately, no delay.
    Promise.resolve(printTicket(receipt)).finally(() =>
      setReceipt((cur) => (cur === receipt ? null : cur))
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [receipt]);

  const nav = [
    ...(user && canAccessSection(user, "my-branches") && cfg.nav.my_branches
      ? [{ icon: Store, label: "My Branches", to: `${base}/my-branches` }]
      : []),
    ...(cfg.nav.receipts
      ? [
          {
            icon: ReceiptText,
            label: "Receipts",
            to: user
              ? `${base}/my-branches/${branchId}/receipts`
              : `/branch/${branchId}/receipts`,
          },
        ]
      : []),
    // Expense entry needs a live branch token — hidden on the locked
    // screen and in offline mode.
    ...(cfg.nav.expense && token
      ? [
          {
            icon: Wallet,
            label: "Register Expense",
            onClick: () => setExpenseOpen(true),
          },
        ]
      : []),
    // Same for stock activity — in/out, trades and transfers need a
    // live branch token.
    ...(cfg.nav.stock && token
      ? [
          {
            icon: Boxes,
            label: "Stock",
            onClick: () => setStockOpen(true),
          },
        ]
      : []),
  ];

  const footerNav = [
    {
      icon: Settings2,
      label: "POS Settings",
      onClick: openSettings,
    },
  ];

  /* ---------- locked state ---------- */

  if (!session) {
    return (
      <DashboardLayout nav={nav} title="Branch Login">
        <div className="mx-auto max-w-md">
          <Card className="overflow-hidden">
            <div className="flex items-center gap-4 bg-gradient-to-r from-indigo-600 to-violet-600 px-6 py-5 text-white">
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-white/15 ring-1 ring-white/25">
                <Store className="h-6 w-6" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate font-display text-lg font-bold">
                  {branch?.name ?? "Branch"}
                </p>
                <p className="truncate text-xs text-indigo-100">
                  {branch?.location ?? ""}
                </p>
              </div>
              <Badge
                tone={branch?.is_suspended ? "rose" : "indigo"}
                className="bg-white/15 text-white ring-white/25"
              >
                {branch?.is_suspended ? "SUSPENDED" : "LOCKED"}
              </Badge>
            </div>
            <form onSubmit={unlock} className="space-y-4 p-6">
              {branch?.is_suspended && (
                <p className="rounded-xl bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700 ring-1 ring-inset ring-rose-600/15 dark:bg-rose-500/10 dark:text-rose-300 dark:ring-rose-400/20">
                  This branch is suspended — it can't sign in until a
                  company administrator unsuspends it.
                </p>
              )}
              <p className="text-sm text-slate-500 dark:text-slate-400">
                Enter this branch's login password to open its dashboard.
              </p>
              <CodeInput
                label="6-digit branch password"
                masked
                value={password}
                onChange={(v) => {
                  setPassword(v);
                  setUnlockError(null);
                  // Live check — the 6th digit submits on its own.
                  if (v.length === 6) attemptUnlock(v);
                }}
                autoComplete="off"
                autoFocus
                disabled={unlocking}
                error={unlockError}
              />
              <Button type="submit" loading={unlocking} className="w-full">
                <LogIn className="h-4 w-4" />
                Log in to branch
              </Button>
              {canOffline && (
                <Button
                  type="button"
                  variant="secondary"
                  className="w-full"
                  onClick={() => setOfflineMode(true)}
                >
                  <CloudOff className="h-4 w-4" />
                  Work offline — sales queue & sync later
                </Button>
              )}
            </form>
          </Card>
        </div>
      </DashboardLayout>
    );
  }

  /* ---------- POS ---------- */

  const query = search.trim().toUpperCase();
  const visible = (items ?? []).filter(
    (it) =>
      !query ||
      it.name.includes(query) ||
      (it.category?.name ?? "").includes(query)
  );
  const groups = [];
  for (const it of visible) {
    const cat = it.category?.name ?? "OTHER";
    const g = groups.find(([name]) => name === cat);
    if (g) g[1].push(it);
    else groups.push([cat, [it]]);
  }
  const catSold = (list) =>
    list.reduce((s, it) => s + Number(it.sold_qty || 0), 0);
  groups.sort((a, b) => catSold(b[1]) - catSold(a[1]));

  const listRows = (list) =>
    [...list].reverse().map((it) => {
      const remaining = remainingStock(it);
      const inCart = it.track_serials
        ? (cartLine(it.id)?.serials.length ?? 0)
        : Number(cartLine(it.id)?.qty || 0);
      const out = remaining === 0;
      return (
        <li key={it.id}>
          <button
            type="button"
            onClick={() => addItem(it)}
            disabled={out}
            className="flex w-full items-center gap-2.5 px-3 py-2 text-left transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 dark:hover:bg-white/[0.03]"
          >
            {it.image ? (
              <img
                src={it.image}
                alt={it.name}
                loading="lazy"
                className="h-8 w-8 shrink-0 rounded-lg object-cover ring-1 ring-slate-200 dark:ring-white/10"
              />
            ) : (
              <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${t.subtle}`}>
                {it.track_serials ? (
                  <Barcode className="h-4 w-4" />
                ) : (
                  <ShoppingBasket className="h-4 w-4" />
                )}
              </span>
            )}
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold leading-tight">
                {it.name}
              </p>
              <p className="truncate text-[11px] text-slate-400">
                {it.unit_of_measure}
                {it.track_serials && " · SERIAL"}
              </p>
            </div>
            {inCart > 0 && (
              <span className={`flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full ${t.badge} px-1 text-[10px] font-bold text-white`}>
                {fmtNum(inCart)}
              </span>
            )}
            {out || cfg.cart.show_stock ? (
              <span
                className={`shrink-0 text-[10px] font-bold uppercase ${
                  remaining === null
                    ? "text-slate-400"
                    : out
                      ? "text-rose-500"
                      : "text-emerald-600 dark:text-emerald-400"
                }`}
              >
                {remaining === null
                  ? "∞"
                  : out
                    ? "Out"
                    : `${fmtNum(remaining)} left`}
              </span>
            ) : null}
            <span className="shrink-0 text-sm font-bold tabular-nums">
              {it.min_selling_price != null
                ? fmtMoney(it.min_selling_price)
                : "—"}
            </span>
            <Plus
              className={`h-4 w-4 shrink-0 ${
                out ? "text-slate-300 dark:text-slate-600" : t.plus
              }`}
            />
          </button>
        </li>
      );
    });

  // One item card — shared by the block grid (fills its cell) and the
  // horizontal view (fixed-width tile inside the scroll strip).
  const cardTile = (it, cls = "w-full") => {
    const remaining = remainingStock(it);
    const inCart = it.track_serials
      ? (cartLine(it.id)?.serials.length ?? 0)
      : Number(cartLine(it.id)?.qty || 0);
    const out = remaining === 0;
    return (
      <button
        key={it.id}
        type="button"
        onClick={() => addItem(it)}
        disabled={out}
        className={`group relative flex flex-col overflow-hidden rounded-xl border border-slate-200/80 bg-white text-left shadow-sm transition-all hover:-translate-y-0.5 hover:shadow-md disabled:cursor-not-allowed disabled:opacity-55 disabled:hover:translate-y-0 dark:border-white/10 dark:bg-white/[0.04] ${t.hover} ${cls}`}
      >
        <div className="relative flex aspect-[4/3] items-center justify-center overflow-hidden bg-slate-100 p-1.5 dark:bg-white/5">
          {it.image ? (
            <img
              src={it.image}
              alt={it.name}
              loading="lazy"
              className="h-full w-full object-contain transition-transform duration-300 group-hover:scale-105"
            />
          ) : (
            <ShoppingBasket className="h-5 w-5 text-slate-300 transition-transform duration-300 group-hover:scale-110 dark:text-slate-600" />
          )}
          {it.track_serials && (
            <span className="absolute left-1.5 top-1.5 inline-flex items-center gap-0.5 rounded bg-slate-900/70 px-1 py-0.5 text-[8px] font-bold text-white backdrop-blur">
              <Barcode className="h-2.5 w-2.5" />
              SERIAL
            </span>
          )}
          {inCart > 0 && (
            <span className={`absolute right-1.5 top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full ${t.badge} px-1 text-[10px] font-bold text-white shadow-md`}>
              {fmtNum(inCart)}
            </span>
          )}
        </div>
        <div className="flex flex-1 flex-col gap-0.5 p-2">
          <p className="truncate text-xs font-semibold leading-tight">
            {it.name}
          </p>
          <div className="mt-auto flex items-center justify-between gap-1 pt-0.5">
            <p className={`truncate text-xs font-bold tabular-nums ${t.text}`}>
              {it.min_selling_price != null
                ? fmtMoney(it.min_selling_price)
                : "—"}
            </p>
            {out ? (
              <span className="text-[9px] font-bold uppercase text-rose-500">
                Out
              </span>
            ) : cfg.cart.show_stock ? (
              remaining === null ? (
                <span className="text-[9px] font-semibold uppercase text-slate-400">
                  ∞
                </span>
              ) : (
                <span className="text-[9px] font-bold uppercase text-emerald-600 dark:text-emerald-400">
                  {fmtNum(remaining)}
                </span>
              )
            ) : null}
          </div>
        </div>
      </button>
    );
  };

  return (
    <DashboardLayout
      nav={nav}
      footerNav={footerNav}
      title={branch?.name ?? "Point of Sale"}
      header={<BranchHeader branch={branch} badge="POS" />}
      headerActions={
        <>
          {cfg.time.show_clock && (
            <PosClock
              time={cfg.time}
              className="hidden shrink-0 items-center gap-1.5 rounded-xl border border-slate-200 px-2.5 py-1.5 text-xs font-bold tabular-nums text-slate-600 sm:inline-flex dark:border-white/10 dark:text-slate-300"
              iconClass={`h-3.5 w-3.5 ${t.text}`}
            />
          )}
          <Button
            variant="secondary"
            size="sm"
            onClick={signOutBranch}
            className="shrink-0"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Sign out</span>
          </Button>
        </>
      }
    >
      <div className="space-y-5 pb-[calc(5.5rem_+_env(safe-area-inset-bottom))] lg:pb-0">
        {/* printer gate — selling stays locked until the configured
            default printer is actually reachable */}
        {printerBlocked && (
          <div className="flex items-start gap-3 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3.5 dark:border-amber-500/30 dark:bg-amber-500/10">
            <Printer className="mt-0.5 h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-bold text-amber-800 dark:text-amber-300">
                {printerState.status === "blocked"
                  ? "Receipt printer not connected — selling is locked"
                  : "Checking the receipt printer…"}
              </p>
              <p className="mt-0.5 text-xs font-medium text-amber-700/90 dark:text-amber-300/80">
                {printerState.status === "blocked"
                  ? `${printerState.reason ?? "The default printer is unreachable."} Sales unlock as soon as it's connected.`
                  : "Sales unlock once the default printer is reachable."}
              </p>
            </div>
            {printerState.status === "blocked" ? (
              <Button
                variant="secondary"
                size="sm"
                disabled={printerScanning}
                onClick={connectSavedPrinter}
                className="shrink-0"
              >
                {printerScanning ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : cfg.printer.connection === "bluetooth" ? (
                  <Bluetooth className="h-3.5 w-3.5" />
                ) : cfg.printer.connection === "wifi" ? (
                  <Wifi className="h-3.5 w-3.5" />
                ) : (
                  <Usb className="h-3.5 w-3.5" />
                )}
                Connect to{" "}
                {cfg.printer.printers?.[cfg.printer.connection]?.name ??
                  "printer"}
              </Button>
            ) : (
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-amber-500" />
            )}
          </div>
        )}
        <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(19rem,23rem)]">
          {/* ---------- items ---------- */}
          <div className="min-w-0 space-y-4">
            <div className="flex items-center gap-2">
              <div className="relative min-w-0 flex-1">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value.toUpperCase())}
                  placeholder="SEARCH ITEMS TO ADD TO CART"
                  autoComplete="off"
                  className={`${inputCls} pl-10 uppercase`}
                />
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {/* top level — card view or list view */}
                <div className="flex overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-white/10 dark:bg-white/5">
                  {[
                    ["cards", LayoutGrid, "Cards"],
                    ["list", List, "List"],
                  ].map(([g, Icon, label]) => (
                    <button
                      key={g}
                      type="button"
                      title={`${label} view`}
                      aria-label={`${label} view`}
                      onClick={() => pickGroup(g)}
                      className={`flex items-center gap-1.5 px-2.5 py-2.5 text-xs font-bold transition-colors ${
                        viewGroup === g
                          ? `bg-gradient-to-b ${t.grad} text-white`
                          : "text-slate-400 hover:bg-slate-50 hover:text-slate-600 dark:hover:bg-white/10 dark:hover:text-slate-200"
                      }`}
                    >
                      <Icon className="h-4 w-4" />
                      <span className="hidden sm:inline">{label}</span>
                    </button>
                  ))}
                </div>
                {/* layout inside the selected group */}
                <div className="flex overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-white/10 dark:bg-white/5">
                  {(viewGroup === "cards"
                    ? [
                        ["cards", LayoutGrid, "Block view"],
                        ["horizontal", GalleryHorizontal, "Horizontal view"],
                      ]
                    : [
                        ["list", List, "List view"],
                        ["split", Columns2, "Split view"],
                      ]
                  ).map(([v, Icon, label]) => (
                    <button
                      key={v}
                      type="button"
                      title={label}
                      aria-label={label}
                      onClick={() => pickView(v)}
                      className={`p-2.5 transition-colors ${
                        view === v
                          ? `bg-gradient-to-b ${t.grad} text-white`
                          : "text-slate-400 hover:bg-slate-50 hover:text-slate-600 dark:hover:bg-white/10 dark:hover:text-slate-200"
                      }`}
                    >
                      <Icon className="h-4 w-4" />
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {itemsAt && items?.length > 0 && (
              <div className="flex items-center gap-1.5 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] font-bold text-amber-700 dark:border-amber-500/25 dark:bg-amber-500/10 dark:text-amber-300">
                <CloudOff className="h-3.5 w-3.5" />
                Offline — stock shown as of{" "}
                {new Date(itemsAt).toLocaleTimeString([], {
                  hour: "2-digit",
                  minute: "2-digit",
                })}
                . Sales still queue and sync.
              </div>
            )}

            {items === null ? (
              loadError ? (
                <Card>
                  <ErrorState
                    message={loadError}
                    onRetry={() => loadItems(session)}
                  />
                </Card>
              ) : (
                <div className="flex justify-center py-16">
                  <Spinner />
                </div>
              )
            ) : visible.length === 0 ? (
              <Card>
                <div className="flex flex-col items-center gap-2 px-6 py-16 text-center">
                  <ShoppingBasket className="h-10 w-10 text-slate-300 dark:text-slate-600" />
                  <p className="text-sm font-medium text-slate-500 dark:text-slate-400">
                    {query
                      ? "No items match."
                      : "No counter items on sale yet."}
                  </p>
                  <p className="text-xs text-slate-400 dark:text-slate-500">
                    Items marked "for sale" in Counter Item Management appear
                    here.
                  </p>
                </div>
              </Card>
            ) : view === "split" ? (
              <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-5 sm:grid-cols-2">
                {[0, 1].map((col) => (
                  <div key={col} className="min-w-0 space-y-5">
                    {groups
                      .filter((_, i) => i % 2 === col)
                      .map(([cat, list]) => (
                        <section
                          key={cat}
                          className="[content-visibility:auto] [contain-intrinsic-size:auto_200px]"
                        >
                          <div className="mb-1.5 flex items-baseline gap-2 px-0.5">
                            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                              {cat}
                            </h4>
                            <span className="text-[10px] font-bold text-slate-300 dark:text-slate-600">
                              {list.length}
                            </span>
                          </div>
                          <Card className="overflow-hidden">
                            <ul className="divide-y divide-slate-100 dark:divide-white/5">
                              {listRows(list)}
                            </ul>
                          </Card>
                        </section>
                      ))}
                  </div>
                ))}
              </div>
            ) : view === "horizontal" ? (
              <div className="space-y-5">
                {groups.map(([cat, list]) => (
                  <section
                    key={cat}
                    className="[content-visibility:auto] [contain-intrinsic-size:auto_200px]"
                  >
                    <div className="mb-1.5 flex items-baseline gap-2 px-0.5">
                      <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        {cat}
                      </h4>
                      <span className="text-[10px] font-bold text-slate-300 dark:text-slate-600">
                        {list.length}
                      </span>
                    </div>
                    <div className="scroll-slim flex snap-x gap-2 overflow-x-auto pb-1">
                      {list.map((it) =>
                        cardTile(it, "w-36 shrink-0 snap-start sm:w-40")
                      )}
                    </div>
                  </section>
                ))}
              </div>
            ) : (
              <div className="space-y-5">
                {groups.map(([cat, list]) => (
                  <section
                    key={cat}
                    className="[content-visibility:auto] [contain-intrinsic-size:auto_200px]"
                  >
                    <div className="mb-1.5 flex items-baseline gap-2 px-0.5">
                      <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        {cat}
                      </h4>
                      <span className="text-[10px] font-bold text-slate-300 dark:text-slate-600">
                        {list.length}
                      </span>
                    </div>
                    {view === "cards" ? (
                      <div className="grid grid-cols-[repeat(auto-fill,minmax(7rem,1fr))] gap-2 sm:grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))]">
                        {list.map((it) => cardTile(it))}
                      </div>
                    ) : (
                      <Card className="overflow-hidden">
                        <ul className="divide-y divide-slate-100 dark:divide-white/5">
                          {listRows(list)}
                        </ul>
                      </Card>
                    )}
                  </section>
                ))}
              </div>
            )}
          </div>

          {/* ---------- cart / checkout ---------- */}
          {/* Below lg the cart is a slide-over drawer instead of a column */}
          {cartOpen && (
            <div
              className="fixed inset-0 z-40 bg-slate-950/60 backdrop-blur-sm lg:hidden"
              onClick={() => setCartOpen(false)}
            />
          )}
          <div
            className={`min-w-0 max-lg:fixed max-lg:inset-y-0 max-lg:right-0 max-lg:z-50 max-lg:flex max-lg:w-full max-lg:max-w-md max-lg:flex-col max-lg:bg-slate-100 max-lg:shadow-2xl max-lg:transition-transform max-lg:duration-300 max-lg:ease-out dark:max-lg:bg-[#060a14] lg:sticky lg:top-24 ${
              cartOpen
                ? "max-lg:translate-x-0"
                : "max-lg:pointer-events-none max-lg:invisible max-lg:translate-x-full"
            }`}
          >
            <div className="flex shrink-0 items-center justify-between border-b border-slate-200/80 bg-white px-5 py-3.5 lg:hidden dark:border-white/5 dark:bg-[#0a0f1e]">
              <h3 className="font-display font-semibold">Cart &amp; checkout</h3>
              <button
                type="button"
                onClick={() => setCartOpen(false)}
                aria-label="Close cart"
                className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-white/10 dark:hover:text-slate-200"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="max-lg:min-h-0 max-lg:flex-1 max-lg:overflow-y-auto max-lg:p-3">
          <Card className="overflow-hidden lg:flex lg:max-h-[calc(100dvh-8rem)] lg:flex-col">
            <div className="flex shrink-0 items-center justify-between border-b border-slate-200/80 px-5 py-4 dark:border-white/5">
              <div className="flex items-center gap-2.5">
                <ShoppingBag className={`h-4.5 w-4.5 ${t.text}`} />
                <h3 className="font-display font-semibold">Cart</h3>
              </div>
              <div className="flex items-center gap-2">
                <Badge tone={t.badgeTone}>{cart.length}</Badge>
                {cart.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      if (
                        !cfg.cart.confirm_clear ||
                        window.confirm("Remove all items from the cart?")
                      ) {
                        setCart([]);
                      }
                    }}
                    className="text-xs font-semibold text-slate-400 hover:text-rose-500"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>

            {/* cart lines */}
            <div className="scroll-slim max-h-72 overflow-y-auto">
              {cart.length === 0 ? (
                <p className="px-5 py-8 text-center text-xs text-slate-400">
                  Tap an item to add it to the cart.
                </p>
              ) : (
                <ul className="divide-y divide-slate-100 dark:divide-white/5">
                  {cart.map((l) => (
                    <li key={l.item.id} className="px-5 py-3">
                      <div className="flex items-start gap-3">
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-semibold">
                            {l.item.name}
                          </p>
                          {cfg.pos.discounts ? (
                            <div className="flex items-center gap-1.5 text-xs text-slate-400 tabular-nums">
                              <input
                                type="number"
                                min="0"
                                step="any"
                                value={l.price ?? ""}
                                placeholder={String(priceOf(l.item))}
                                onChange={(e) =>
                                  setPrice(l, e.target.value)
                                }
                                aria-label={`Price for ${l.item.name}`}
                                className="w-16 rounded-md border border-slate-200 px-1.5 py-0.5 text-xs tabular-nums transition-colors focus:border-indigo-400 focus:outline-none dark:border-white/10 dark:bg-transparent dark:focus:border-indigo-400 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                              />
                              <span>· {l.item.unit_of_measure}</span>
                              {l.price != null && l.price !== "" && (
                                <span className="line-through">
                                  {fmtMoney(priceOf(l.item))}
                                </span>
                              )}
                            </div>
                          ) : (
                            <p className="text-xs text-slate-400 tabular-nums">
                              {fmtMoney(priceOf(l.item))} ·{" "}
                              {l.item.unit_of_measure}
                            </p>
                          )}
                          {l.item.track_serials && (
                            <div className="mt-1.5 flex flex-wrap items-center gap-1">
                              {l.serials.map((s) => (
                                <button
                                  key={s}
                                  type="button"
                                  onClick={() => removeSerial(l, s)}
                                  title="Remove serial"
                                  className="inline-flex items-center gap-0.5 rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-600 hover:bg-rose-100 hover:text-rose-600 dark:bg-white/10 dark:text-slate-300 dark:hover:bg-rose-500/20 dark:hover:text-rose-400"
                                >
                                  {s}
                                  <X className="h-2.5 w-2.5" />
                                </button>
                              ))}
                              <button
                                type="button"
                                onClick={() => setSerialItem(l.item)}
                                className={`inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[10px] font-bold ${t.link}`}
                              >
                                <Plus className="h-2.5 w-2.5" />
                                serial
                              </button>
                            </div>
                          )}
                        </div>
                        {l.item.track_serials ? (
                          <span className="shrink-0 rounded-lg bg-slate-100 px-2.5 py-1.5 text-sm font-bold tabular-nums dark:bg-white/10">
                            ×{l.serials.length}
                          </span>
                        ) : (
                          <div className="flex shrink-0 items-center rounded-lg border border-slate-200 dark:border-white/10">
                            <button
                              type="button"
                              onClick={() => bumpQty(l, -1)}
                              className="p-1.5 text-slate-400 hover:text-rose-500"
                              aria-label="Decrease quantity"
                            >
                              <Minus className="h-3.5 w-3.5" />
                            </button>
                            <input
                              type="text"
                              inputMode="decimal"
                              value={l.qty}
                              onChange={(e) =>
                                setQty(l, cleanQty(e.target.value))
                              }
                              className="w-12 border-x border-slate-200 py-1 text-center text-sm font-bold tabular-nums focus:outline-none dark:border-white/10 dark:bg-transparent [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                            />
                            <button
                              type="button"
                              onClick={() => bumpQty(l, 1)}
                              className="p-1.5 text-slate-400 hover:text-indigo-500"
                              aria-label="Increase quantity"
                            >
                              <Plus className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        )}
                        <button
                          type="button"
                          onClick={() => removeLine(l)}
                          className="shrink-0 rounded-lg p-1.5 text-slate-300 hover:bg-rose-50 hover:text-rose-500 dark:text-slate-600 dark:hover:bg-rose-500/10"
                          aria-label={`Remove ${l.item.name}`}
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                      <p className="mt-1 text-right text-sm font-bold tabular-nums">
                        {fmtMoney(
                          (l.item.track_serials
                            ? l.serials.length
                            : Number(l.qty || 0)) * linePrice(l)
                        )}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="scroll-slim space-y-4 border-t border-slate-200/80 p-5 lg:min-h-0 lg:overflow-y-auto dark:border-white/5">
              {/* total */}
              <div className="space-y-1">
                {taxRate > 0 && (
                  <>
                    <div className="flex items-baseline justify-between text-sm">
                      <span className="font-semibold uppercase tracking-wide text-slate-400">
                        Subtotal
                      </span>
                      <span className="font-bold tabular-nums text-slate-600 dark:text-slate-300">
                        {fmtMoney(subTotal)}
                      </span>
                    </div>
                    <div className="flex items-baseline justify-between text-sm">
                      <span className="font-semibold uppercase tracking-wide text-slate-400">
                        VAT {fmtNum(taxRate)}%
                      </span>
                      <span className="font-bold tabular-nums text-slate-600 dark:text-slate-300">
                        {fmtMoney(taxAmt)}
                      </span>
                    </div>
                  </>
                )}
                <div className="flex items-baseline justify-between">
                  <span className="text-sm font-bold uppercase tracking-wide text-slate-500">
                    Total
                  </span>
                  <span className="font-display text-2xl font-bold tabular-nums">
                    {fmtMoney(total)}
                  </span>
                </div>
              </div>

              {/* sale type */}
              <div>
                <p className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-400">
                  1 · Transaction type
                </p>
                <div className="grid auto-cols-fr grid-flow-col gap-1.5">
                  {kindChoices.map(({ id, label, icon: Icon }) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setKind(id)}
                      className={`flex min-w-0 flex-col items-center gap-1 rounded-xl px-1 py-2.5 text-[10px] font-bold transition-all min-[420px]:text-[11px] ${
                        kind === id
                          ? `bg-gradient-to-b ${t.grad} text-white shadow-md ${t.shadow}`
                          : "bg-slate-100 text-slate-500 hover:bg-slate-200 dark:bg-white/5 dark:text-slate-400 dark:hover:bg-white/10"
                      }`}
                    >
                      <Icon className="h-4 w-4 shrink-0" />
                      <span className="w-full truncate">{label}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* payment — optional, tick to record how the client paid */}
              {payable && (
                <div>
                  <label className="flex cursor-pointer select-none items-center gap-2.5">
                    <input
                      type="checkbox"
                      checked={payOpen}
                      onChange={(e) => setPayOpen(e.target.checked)}
                      className="h-4 w-4 shrink-0 rounded border-slate-300 accent-indigo-600"
                    />
                    <span className="min-w-0 flex-1 text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                      Add payment{" "}
                      <span className="font-normal normal-case text-slate-400">
                        (optional)
                      </span>
                    </span>
                    {payments && (
                      <span className="inline-flex shrink-0 items-center gap-1 text-xs font-bold text-emerald-600 dark:text-emerald-400">
                        <BadgeCheck className="h-4 w-4" />
                        {fmtMoney(paySum)} paid
                      </span>
                    )}
                  </label>
                  {payOpen && (
                    <div className="mt-2 space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3 dark:border-white/10 dark:bg-white/[0.03]">
                      {payBlocked && (
                        <p className="flex items-start gap-1.5 rounded-lg bg-rose-50 px-2.5 py-2 text-xs font-semibold text-rose-600 dark:bg-rose-500/10 dark:text-rose-400">
                          <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                          {codeState.status === "unverified"
                            ? "Offline — your code can't be verified, so no payment can be recorded. Untick Add payment to continue."
                            : `${codeState.name} is not authorised to record payments — untick Add payment or use an authorised code.`}
                        </p>
                      )}
                      {payRows.map((r, i) => (
                        <div
                          key={i}
                          className={`space-y-1.5 ${
                            i > 0
                              ? "border-t border-dashed border-slate-200 pt-2.5 dark:border-white/10"
                              : ""
                          }`}
                        >
                          <div className="flex items-center gap-1.5">
                            <div className="relative min-w-0 flex-1">
                              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400">
                                {MPESA_MODES.has(r.mode) ? (
                                  <Smartphone className="h-4 w-4" />
                                ) : r.mode === "VISA" ? (
                                  <CreditCard className="h-4 w-4" />
                                ) : (
                                  <Banknote className="h-4 w-4" />
                                )}
                              </span>
                              <select
                                value={r.mode}
                                onChange={(e) =>
                                  setPayRow(i, {
                                    mode: e.target.value,
                                  })
                                }
                                className={`${inputCls} appearance-none pl-9 pr-9 font-semibold`}
                              >
                                {payModes.map((m) => (
                                  <option key={m.id} value={m.id}>
                                    {m.label}
                                  </option>
                                ))}
                              </select>
                              <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                            </div>
                            <div className="w-24 shrink-0">
                              <input
                                type="number"
                                min="0.01"
                                step="0.01"
                                value={r.amount}
                                onChange={(e) =>
                                  setPayRow(i, {
                                    amount: e.target.value,
                                  })
                                }
                                placeholder="AMOUNT"
                                className={`${inputCls} px-2.5 text-right font-semibold tabular-nums`}
                              />
                            </div>
                            {payRows.length > 1 && (
                              <button
                                type="button"
                                onClick={() => removePayRow(i)}
                                className="shrink-0 rounded-lg p-1.5 text-slate-300 hover:bg-rose-50 hover:text-rose-500 dark:text-slate-600 dark:hover:bg-rose-500/10"
                                aria-label="Remove payment method"
                              >
                                <X className="h-4 w-4" />
                              </button>
                            )}
                          </div>
                          {paymentDetailText(
                            cfg.payment_details,
                            r.mode
                          ) && (
                            <p className="text-[11px] font-semibold text-slate-400">
                              Pay to:{" "}
                              {paymentDetailText(
                                cfg.payment_details,
                                r.mode
                              )}
                            </p>
                          )}
                          {MPESA_MODES.has(r.mode) && (
                            <input
                              value={r.code}
                              onChange={(e) =>
                                setPayRow(i, {
                                  code: e.target.value.toUpperCase(),
                                })
                              }
                              placeholder={
                                r.mode === "MPESA_PHONE"
                                  ? "PHONE NUMBER PAID FROM"
                                  : "M-PESA TRANSACTION CODE"
                              }
                              autoComplete="off"
                              className={`${inputCls} uppercase`}
                            />
                          )}
                        </div>
                      ))}
                      <button
                        type="button"
                        onClick={addPayRow}
                        className={`inline-flex items-center gap-1 text-xs font-bold ${t.link}`}
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Add another method
                      </button>
                      {payments ? (
                        <p className="flex items-center gap-1.5 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                          <BadgeCheck className="h-3.5 w-3.5 shrink-0" />
                          Confirmed —{" "}
                          {payRows
                            .map(
                              (r) =>
                                `${PAY_LABELS[r.mode]} ${fmtMoney(r.amount)}`
                            )
                            .join(" + ")}
                          {paySum < total &&
                            ` · balance ${fmtMoney(total - paySum)}`}
                        </p>
                      ) : paySum > total ? (
                        <p className="text-xs font-semibold text-rose-500">
                          Payments exceed the total by{" "}
                          {fmtMoney(paySum - total)}.
                        </p>
                      ) : payRows.some(
                          (r) =>
                            MPESA_MODES.has(r.mode) &&
                            Number(r.amount) > 0 &&
                            !r.code.trim()
                        ) ? (
                        <p className="text-xs font-semibold text-amber-600 dark:text-amber-400">
                          Enter the transaction code / phone number for
                          each M-Pesa method.
                        </p>
                      ) : payRows.some((r) => !(Number(r.amount) > 0)) ? (
                        <p className="text-xs font-semibold text-amber-600 dark:text-amber-400">
                          Enter an amount for each method.
                        </p>
                      ) : (
                        <p className="text-xs text-slate-400">
                          Remaining — {fmtMoney(total - paySum)} ·
                          confirms automatically.
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* client */}
              {showClient && (
              <div>
                <p className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-400">
                  2 · Client{" "}
                  {needsClient ? (
                    <span className="text-rose-500">* required</span>
                  ) : (
                    <span className="font-normal normal-case text-slate-400">
                      (optional)
                    </span>
                  )}
                </p>
                <div className="space-y-2.5">
                  <LiveSuggestInput
                    endpoint={`/branches/${branchId}/clients/`}
                    token={token}
                    onResults={(list) => rememberClients(branchId, list)}
                    fallback={(q) => lookupClients(branchId, q)}
                    value={client.phone}
                    onChange={(v) =>
                      setClient((c) => ({
                        id: v === pickedPhone.current ? c.id : null,
                        name: c.name,
                        phone: v,
                      }))
                    }
                    onPick={(s) => {
                      pickedPhone.current = phoneDraft(s.phone);
                      setClient({
                        id: s.id,
                        name: s.name,
                        phone: phoneDraft(s.phone),
                      });
                    }}
                    pickValue={(s) => s.phone}
                    placeholder={PHONE_PLACEHOLDER}
                    inputCls={`${inputCls} uppercase`}
                    phone
                    error={
                      client.phone.trim() !== "" && !phoneOk
                        ? "Unfinished — +254 plus 9 digits"
                        : undefined
                    }
                    hint={
                      needsClient &&
                      client.phone.trim() === "" &&
                      client.name.trim() !== ""
                        ? "Required — this transaction needs a phone number"
                        : undefined
                    }
                  />
                  <LiveSuggestInput
                    endpoint={`/branches/${branchId}/clients/`}
                    token={token}
                    onResults={(list) => rememberClients(branchId, list)}
                    fallback={(q) => lookupClients(branchId, q)}
                    value={client.name}
                    onChange={(v) =>
                      setClient((c) => ({ ...c, name: v }))
                    }
                    onPick={(s) => {
                      pickedPhone.current = phoneDraft(s.phone);
                      setClient({
                        id: s.id,
                        name: s.name,
                        phone: phoneDraft(s.phone),
                      });
                    }}
                    pickValue={(s) => s.name}
                    placeholder="CLIENT NAME"
                    inputCls={`${inputCls} uppercase`}
                    hint={
                      needsClient &&
                      client.name.trim() === "" &&
                      client.phone.trim() !== ""
                        ? "Required — this transaction needs the client name"
                        : undefined
                    }
                  />
                </div>
              </div>
              )}

              {/* delivery dispatch — sends a rider the order */}
              {kind !== "QUOTATION" && deliveryOn && (
                <div>
                  <label className="flex cursor-pointer select-none items-center gap-2.5">
                    <input
                      type="checkbox"
                      checked={deliver}
                      onChange={(e) => setDeliver(e.target.checked)}
                      className="h-4 w-4 shrink-0 rounded border-slate-300 accent-indigo-600"
                    />
                    <span className="min-w-0 flex-1 text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                      Deliver this order{" "}
                      <span className="font-normal normal-case text-slate-400">
                        (optional)
                      </span>
                    </span>
                    <Bike className="h-4 w-4 shrink-0 text-slate-400" />
                  </label>
                  {deliver && (
                    <div className="mt-2 space-y-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-3 dark:border-white/10 dark:bg-white/[0.03]">
                      <PlaceSuggestInput
                        apiKey={mapsApiKey}
                        value={destText}
                        onChange={(v) => {
                          setDestText(v);
                          setDest(null);
                        }}
                        onPick={(p) => {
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
                          No Google Maps key — set one in POS Settings →
                          Delivery for live address search.
                        </p>
                      ) : placesStatus === "down" ? (
                        <p className="text-[11px] font-semibold text-amber-600 dark:text-amber-400">
                          Map suggestions can't load on this key — the
                          typed address is sent as-is (no pin or trip
                          estimate).
                        </p>
                      ) : placesStatus === "empty" ? (
                        <p className="text-[11px] font-semibold text-amber-600 dark:text-amber-400">
                          No map match — the typed address is sent
                          as-is (no pin or trip estimate).
                        </p>
                      ) : (
                        <p className="text-[11px] font-semibold text-amber-600 dark:text-amber-400">
                          Required — pick a suggestion to pin the
                          location so the trip can be priced.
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
                              Estimating distance &amp; time…
                            </>
                          ) : routeEst ? (
                            <>
                              <Clock className="h-3.5 w-3.5 shrink-0" />
                              ≈{" "}
                              {routeEst.seconds != null
                                ? fmtDuration(routeEst.seconds)
                                : "—"}
                              {routeEst.meters != null &&
                                ` · ${(routeEst.meters / 1000).toFixed(1)} km`}
                              {" "}— expected trip, compared with the
                              rider's actual time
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
                          onChange={(e) => setRiderId(e.target.value)}
                          className={`${inputCls} appearance-none pl-9 pr-9 font-semibold`}
                        >
                          <option value="">
                            Any rider — whoever takes it
                          </option>
                          {riders.map((r) => (
                            <option key={r.id} value={r.id}>
                              {r.name}
                            </option>
                          ))}
                        </select>
                        <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                      </div>
                      <p className="text-[11px] text-slate-400">
                        The run starts with the sale — pick nobody and
                        every rider on this branch sees it; the first
                        to take it carries the order.
                      </p>
                    </div>
                  )}
                </div>
              )}

              {checkoutError && (
                <p className="rounded-xl bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-600 dark:bg-rose-500/10 dark:text-rose-400">
                  {checkoutError} Fix the issue, then re-enter your code to
                  retry.
                </p>
              )}

              {/* signature code — verifying it completes & prints */}
              <div>
                <p className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-400">
                  {showClient ? "3" : "2"} · Your code{" "}
                  <span className="font-normal normal-case text-slate-400">
                    (signature)
                  </span>
                </p>
                <div className="relative">
                  <KeyRound className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    type="password"
                    inputMode="numeric"
                    maxLength={6}
                    name="pos_signature"
                    value={code}
                    onChange={(e) =>
                      setCode(
                        e.target.value.replace(/\D/g, "").slice(0, 6)
                      )
                    }
                    onKeyDown={() => {
                      codeKeyed.current = true;
                    }}
                    onPaste={() => {
                      codeKeyed.current = true;
                    }}
                    onFocus={() => {
                      // Drop a code the user never typed (autofill) so
                      // the field is fresh for real entry.
                      if (!codeKeyed.current) setCode("");
                    }}
                    placeholder="••••••"
                    autoComplete="new-password"
                    data-1p-ignore="true"
                    data-lpignore="true"
                    data-bwignore="true"
                    data-form-type="other"
                    disabled={printerBlocked}
                    className={`${inputCls} pl-10 text-center text-lg font-bold tracking-[0.4em] disabled:cursor-not-allowed disabled:opacity-60 ${
                      codeState.status === "ok" && !saleBlocked
                        ? "border-emerald-400 focus:border-emerald-500 focus:ring-emerald-500/15 dark:border-emerald-500"
                        : codeState.status === "bad" || saleBlocked
                          ? "border-rose-400 focus:border-rose-500 focus:ring-rose-500/15 dark:border-rose-500"
                          : ""
                    }`}
                  />
                  {printerBlocked ? (
                    <Lock className="absolute right-3.5 top-1/2 h-4.5 w-4.5 -translate-y-1/2 text-amber-500" />
                  ) : (
                    <>
                      {codeState.status === "checking" && (
                        <Loader2 className="absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-slate-400" />
                      )}
                      {codeState.status === "ok" &&
                        (saleBlocked ? (
                          <ShieldAlert className="absolute right-3.5 top-1/2 h-4.5 w-4.5 -translate-y-1/2 text-rose-500" />
                        ) : (
                          <BadgeCheck className="absolute right-3.5 top-1/2 h-4.5 w-4.5 -translate-y-1/2 text-emerald-500" />
                        ))}
                    </>
                  )}
                </div>
                <div className="mt-1.5 text-xs font-semibold">
                  {printerBlocked ? (
                    <span className="flex items-center gap-1.5 text-amber-600 dark:text-amber-400">
                      <Lock className="h-3.5 w-3.5 shrink-0" />
                      {printerState.status === "blocked"
                        ? (printerState.reason ??
                            "Connect the receipt printer to unlock selling.")
                        : "Checking the receipt printer…"}
                    </span>
                  ) : completing ? (
                    <span className="flex items-center gap-1.5 text-slate-400">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      {cfg.pos.auto_print
                        ? "Completing & printing…"
                        : "Completing…"}
                    </span>
                  ) : saleBlocked ? (
                    <span className="text-rose-500">
                      {codeState.name} is not permitted to{" "}
                      {kindPerm.verb} — pick another transaction type or
                      use an authorised code.
                    </span>
                  ) : payBlocked ? (
                    <span className="text-rose-500">
                      Not authorised to record a payment — untick Add
                      payment above or use an authorised code.
                    </span>
                  ) : code.length === 6 && !codeKeyed.current ? (
                    <span className="text-amber-600 dark:text-amber-400">
                      The code wasn't typed in this field — clear it and
                      type it to sign the sale.
                    </span>
                  ) : codeState.status === "bad" ? (
                    <span className="text-rose-500">
                      Invalid code. Enter your 6-digit code.
                    </span>
                  ) : checkoutBlock ? (
                    <span className="text-amber-600 dark:text-amber-400">
                      {codeState.status === "ok"
                        ? `Verified — ${codeState.name}${
                            codeState.offline ? " (offline)" : ""
                          }. Still needed: `
                        : "Still needed: "}
                      {checkoutBlock}.
                    </span>
                  ) : codeState.status === "ok" ? (
                    <span className="text-emerald-600 dark:text-emerald-400">
                      Verified — {codeState.name}
                      {codeState.offline ? " (offline)" : ""}
                    </span>
                  ) : codeState.status === "unverified" ? (
                    <span className="text-amber-600 dark:text-amber-400">
                      Offline — code verified when the sale syncs
                    </span>
                  ) : (
                    <span className="text-slate-400">
                      {cfg.pos.auto_print
                        ? "Enter your code to complete & print"
                        : "Enter your code to complete"}
                    </span>
                  )}
                </div>
              </div>
            </div>
          </Card>
            </div>
          </div>
        </div>

        {/* floating cart bar — opens the drawer on small screens */}
        <div className="fixed inset-x-0 bottom-0 z-30 px-4 pb-[max(1rem,env(safe-area-inset-bottom))] lg:hidden">
          <button
            type="button"
            onClick={() => setCartOpen(true)}
            className={`flex w-full items-center gap-3 rounded-2xl bg-gradient-to-r ${t.grad} px-4 py-3 text-left text-white shadow-lg ${t.shadow}`}
          >
            <ShoppingBag className="h-5 w-5 shrink-0" />
            <span className="min-w-0 flex-1 leading-tight">
              <span className="block text-sm font-bold">
                {cart.length === 0
                  ? "Cart & checkout"
                  : `${cart.length} item${cart.length === 1 ? "" : "s"} · ${fmtMoney(total)}`}
              </span>
              <span className={`block text-[11px] font-semibold ${t.subtitle}`}>
                {KINDS.find((k) => k.id === kind)?.label} · tap to open
              </span>
            </span>
            <ChevronRight className="h-5 w-5 shrink-0" />
          </button>
        </div>
      </div>

      {/* floating live % to today's target — draggable, tap for the
          employee performance split */}
      <TargetPulse branchId={branchId} token={session} />

      {serialItem && (
        <SerialPickerModal
          item={serialItem}
          taken={cartLine(serialItem.id)?.serials ?? []}
          onClose={() => setSerialItem(null)}
          onAdd={(serials) => addSerials(serialItem, serials)}
          t={t}
        />
      )}

      {/* Stay mounted while closed so an accidental close keeps the
          in-progress draft — the modals clear manually via Clear. */}
      <BranchExpenseModal
        open={expenseOpen}
        onClose={() => setExpenseOpen(false)}
        onSaved={() => toast.success("Expense recorded.")}
        branch={branch}
        token={token}
      />

      <BranchStockModal
        open={stockOpen}
        onClose={() => setStockOpen(false)}
        onSaved={() => {
          toast.success("Stock updated.");
          loadItems(session);
        }}
        branch={branch}
        token={token}
      />

      {settingsOpen && (
        <PosSettingsModal
          branch={branch}
          token={session === "offline" ? null : session}
          onClose={() => setSettingsOpen(false)}
          onSaved={applySavedSettings}
        />
      )}

      {receipt && !cfg.pos.auto_print && (
        <ReceiptModal
          sale={receipt}
          branch={branch}
          settings={cfg.receipt}
          autoPrint={false}
          onPrint={() => printTicket(receipt)}
          onClose={() => setReceipt(null)}
          payThrough={payThrough}
          paper={cfg.printer.paper}
        />
      )}

      {/* hidden receipt — the DOM that window.print() prints when
          auto-print skips the modal */}
      {receipt && cfg.pos.auto_print && (
        <div className="h-0 overflow-hidden" aria-hidden="true">
          <div
            id="pos-receipt"
            className={`bg-white px-5 py-5 font-sans text-[13px] leading-snug text-slate-900 ${receiptPaperClass(
              cfg.printer.paper
            )}`}
            style={{
              width:
                cfg.printer.paper === "58"
                  ? "58mm"
                  : cfg.printer.paper === "a4"
                    ? "170mm"
                    : "80mm",
            }}
          >
            <ReceiptCopies
              sale={receipt}
              branch={branch}
              rc={cfg.receipt}
              payThrough={payThrough}
            />
          </div>
        </div>
      )}
    </DashboardLayout>
  );
}
