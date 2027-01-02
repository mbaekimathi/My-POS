// Per-branch point-of-sale settings, stored on the branch's `settings`
// JSON field (Branch.pos_settings in the backend). Read/written through
// GET|PATCH /api/branches/<id>/settings/ with the branch token.
import { DEFAULT_SECTIONS } from "./sections";

// Transaction kinds the point of sale can offer — `cart.kinds` narrows
// which of them a branch shows at checkout.
export const SALE_KINDS = ["SALE", "CREDIT", "QUOTATION", "GIFT"];

// Payment channels the POS can record — `payment_methods` holds the
// subset a branch accepts. Canonical home is here (the receipt
// pay-through lines need the labels); DrawingModal re-exports it as
// PAYMENT_MODES for the rest of the app.
export const PAYMENT_METHOD_MODES = [
  ["CASH", "Cash"],
  ["MPESA", "M-Pesa"],
  ["MPESA_TILL", "M-Pesa Till"],
  ["MPESA_PAYBILL", "M-Pesa Paybill"],
  ["MPESA_POCHI", "Pochi la Biashara"],
  ["MPESA_PHONE", "Phone Number"],
  ["VISA", "Visa Card"],
];

export const DEFAULT_POS_SETTINGS = {
  theme: "indigo",
  time: { show_clock: true, format: "12h", utc_offset: "" },
  payment_methods: [
    "CASH",
    "MPESA",
    "MPESA_TILL",
    "MPESA_PAYBILL",
    "MPESA_POCHI",
    "MPESA_PHONE",
    "VISA",
  ],
  pos: {
    default_view: "cards",
    default_kind: "SALE",
    auto_print: true,
    // Per-line discounts — let staff lower an item's selling price at
    // checkout. The sale endpoint rejects price overrides while off.
    discounts: false,
  },
  receipt: {
    footer: "Thank you!",
    show_location: true,
    show_contact: true,
    show_email: true,
    show_served_by: true,
    copies: { customer: true, cashier: false, staff: false },
    qr_enabled: false,
    website: "",
    barcode_enabled: false,
    show_payment_methods: true,
  },
  nav: { my_branches: true, receipts: true, expense: true, stock: true },
  cart: {
    show_stock: true,
    confirm_clear: false,
    show_payment: true,
    show_client: true,
    kinds: SALE_KINDS,
  },
  payment_details: {},
  // Sales tax — when enabled the receipt shows the VAT split of the
  // (tax-inclusive) total; `rate` is the VAT % charged.
  tax: { enabled: false, rate: 16 },
  // Till sessions — while on, money only moves through an open till:
  // payments, receipt confirmations and expenses wait for one. Off lets
  // the branch sell and confirm receipts without ever opening a till.
  till: { enabled: true },
  // Delivery — while on, the till can dispatch orders to riders (the
  // "Deliver this order" tick at checkout) and the branch's deliveries
  // show on the board and rider portal. Off hides the feature.
  delivery: { enabled: true },
  // Google Maps — powers the checkout delivery picker (Places live
  // search → lat/lng) and the rider portal's journey ETA (Directions).
  maps: { api_key: "" },
  // Third-party API credentials — company-level keys for the external
  // services the app talks to: a communication (SMS) gateway and a
  // payments provider. Edited only from the defaults modal's System
  // group (branches inherit nothing — the block never reaches branch
  // settings); the *_api_key/*_secret/passkey fields are write-only —
  // the pos-defaults endpoint masks them on read and keeps the stored
  // value when the mask or an empty value is saved back.
  apis: {
    // Communication — SMS notifications (Africa's Talking / Twilio / …).
    sms_provider: "",
    sms_username: "",
    sms_api_key: "",
    sms_sender_id: "",
    // Custom gateway endpoint — only used when the provider is "other".
    sms_api_url: "",
    // Payments — Safaricom M-Pesa Daraja-style credentials.
    pay_provider: "",
    pay_environment: "sandbox",
    pay_consumer_key: "",
    pay_consumer_secret: "",
    pay_shortcode: "",
    pay_passkey: "",
    pay_callback_url: "",
  },
  // Company letterhead — printed on PDF reports and documents. Edited
  // from the dashboard-level defaults modal (global, not per-branch).
  company: {
    name: "",
    tagline: "",
    address: "",
    phone: "",
    email: "",
    kra_pin: "",
    website: "",
  },
  printer: {
    enabled: false,
    connection: "usb",
    printers: { usb: null, wifi: null, bluetooth: null },
    auto_connect: true,
    paper: "80",
  },
  // Company-level feature switches — which app sections show their
  // links (see lib/sections.js). Global: edited only from the defaults
  // modal; the branch modal strips it before saving so a branch can't
  // pin a stale copy.
  sections: { ...DEFAULT_SECTIONS },
};

const GROUP_KEYS = [
  "time",
  "pos",
  "receipt",
  "nav",
  "cart",
  "printer",
  "tax",
  "maps",
  "delivery",
  "till",
  "sections",
  "apis",
];

export const PRINTER_CONNECTIONS = ["usb", "wifi", "bluetooth"];

// Paper the till's receipts are laid out for — "58"/"80" are thermal
// roll widths, "a4" is a sheet printer through the system print dialog
// (never a direct ESC/POS transport — printer.js falls back for it).
export const RECEIPT_PAPERS = [
  ["80", "80 mm"],
  ["58", "58 mm"],
  ["a4", "A4 (210 mm)"],
];

// The #pos-receipt class that picks the print layout for a paper —
// "" is the 80mm default (see the @media print rules in index.css).
export const receiptPaperClass = (paper) =>
  paper === "58" ? "receipt-58" : paper === "a4" ? "receipt-a4" : "";

/* ---------- device-local printer pairing ---------- */

// A paired receipt printer belongs to the till + branch that paired
// it — kept in localStorage keyed by branch id, never written into
// shared branch/defaults settings, so another device or branch can't
// inherit (and try to attach) a printer it can't see.
const devicePrinterKey = (branchId) => `ma_pos_printer_${branchId}`;

// This device's printer block for the branch: {connection, printers}
// — `connection` the last-picked transport, `printers` the identity
// saved per connection type. null when nothing was paired here.
export function readDevicePrinter(branchId) {
  if (branchId == null) return null;
  try {
    const d = JSON.parse(
      localStorage.getItem(devicePrinterKey(branchId)) ?? "null"
    );
    return d && typeof d === "object" && !Array.isArray(d) ? d : null;
  } catch {
    return null;
  }
}

const writeDevicePrinterBlock = (branchId, connection, printers) => {
  try {
    localStorage.setItem(
      devicePrinterKey(branchId),
      JSON.stringify({ connection, printers })
    );
  } catch {
    /* storage blocked — the pick just won't persist */
  }
};

// Save one pick for a connection type (null clears it).
export function writeDevicePrinter(branchId, conn, printer) {
  if (branchId == null) return;
  const d = readDevicePrinter(branchId) ?? {};
  const printers = { ...(d.printers ?? {}) };
  if (printer?.name) printers[conn] = printer;
  else delete printers[conn];
  writeDevicePrinterBlock(branchId, conn, printers);
}

// Save the whole block — the settings modal persists its edited
// {connection, printers} in one go (null/empty entries are dropped).
export function saveDevicePrinter(branchId, printerCfg) {
  if (branchId == null) return;
  const printers = {};
  for (const [k, v] of Object.entries(printerCfg?.printers ?? {})) {
    if (v?.name) printers[k] = v;
  }
  writeDevicePrinterBlock(
    branchId,
    PRINTER_CONNECTIONS.includes(printerCfg?.connection)
      ? printerCfg.connection
      : null,
    printers
  );
}

// Receipt copies that can be toggled on for printing — the staff copy
// prints as a compact item slip: the total once the bill is titled, no
// amounts while it's still an unpaid INVOICE TO PAY.
export const RECEIPT_COPIES = [
  ["customer", "CUSTOMER COPY"],
  ["cashier", "CASHIER COPY"],
  ["staff", "STAFF COPY"],
];

// Which copies to print for a receipt (never empty — at least the
// customer copy is always produced).
export function receiptCopiesOf(rc) {
  const c = { ...DEFAULT_POS_SETTINGS.receipt.copies, ...(rc?.copies ?? {}) };
  const on = RECEIPT_COPIES.map(([key]) => key).filter((k) => c[k]);
  return on.length ? on : ["customer"];
}

// Pay-through details a branch can save per payment mode (till/paybill/
// phone numbers) — edited on the Payment methods tab, shown to staff when
// recording a payment so they can tell the customer where to pay.
export const PAYMENT_DETAIL_FIELDS = {
  MPESA: [
    { key: "phone", label: "M-Pesa number", short: "No." },
  ],
  MPESA_TILL: [
    { key: "till", label: "Till number", short: "Till" },
  ],
  MPESA_PAYBILL: [
    { key: "paybill", label: "Paybill number", short: "Paybill" },
    { key: "account", label: "Account number", short: "Acc" },
  ],
  MPESA_POCHI: [
    { key: "phone", label: "Pochi number", short: "No." },
  ],
  MPESA_PHONE: [
    { key: "phone", label: "Phone number", short: "No." },
  ],
  VISA: [
    { key: "account", label: "Card account / merchant ref", short: "Acc" },
  ],
};

// One-line "pay to" hint for a mode, e.g. "Paybill 400200 · Acc 123" —
// null when the mode has no saved details.
export function paymentDetailText(details, mode) {
  const spec = PAYMENT_DETAIL_FIELDS[mode];
  const saved = details?.[mode];
  if (!spec || !saved) return null;
  const parts = spec
    .filter((f) => String(saved[f.key] ?? "").trim() !== "")
    .map((f) => `${f.short} ${String(saved[f.key]).trim()}`);
  return parts.length ? parts.join(" · ") : null;
}

// Receipt "Pay through" lines — every activated payment channel with
// its saved pay-to details when set ("M-Pesa Till: Till 123456"), just
// the channel name otherwise. `cfg` is a posSettingsOf() result.
export function payThroughLines(cfg) {
  const labels = Object.fromEntries(PAYMENT_METHOD_MODES);
  return (cfg?.payment_methods ?? [])
    .map((m) => {
      const label = labels[m];
      if (!label) return null;
      const d = paymentDetailText(cfg?.payment_details, m);
      return d ? `${label}: ${d}` : label;
    })
    .filter(Boolean);
}

// Merge a branch's stored settings over the defaults so every key the UI
// reads is always present.
export function posSettingsOf(branch) {
  const stored = branch?.settings ?? {};
  const merged = { ...DEFAULT_POS_SETTINGS, ...stored };
  for (const key of GROUP_KEYS) {
    merged[key] = { ...DEFAULT_POS_SETTINGS[key], ...(stored[key] ?? {}) };
  }
  merged.printer.printers = {
    ...DEFAULT_POS_SETTINGS.printer.printers,
    ...(stored.printer?.printers ?? {}),
  };
  // Device-local overlay — the printer paired on THIS device for THIS
  // branch wins; any `printers` still stored in shared settings are
  // ignored so a till never inherits a printer paired elsewhere.
  const local = branch?.id ? readDevicePrinter(branch.id) : null;
  merged.printer.printers = { ...(local?.printers ?? {}) };
  if (
    local?.connection &&
    PRINTER_CONNECTIONS.includes(local.connection)
  ) {
    merged.printer.connection = local.connection;
  }
  merged.receipt.copies = {
    ...DEFAULT_POS_SETTINGS.receipt.copies,
    ...(stored.receipt?.copies ?? {}),
  };
  merged.company = {
    ...DEFAULT_POS_SETTINGS.company,
    ...(stored.company ?? {}),
  };
  if (!PRINTER_CONNECTIONS.includes(merged.printer.connection)) {
    merged.printer.connection = "usb";
  }
  if (!RECEIPT_PAPERS.some(([v]) => v === String(merged.printer.paper))) {
    merged.printer.paper = "80";
  }
  if (
    !Array.isArray(merged.payment_methods) ||
    merged.payment_methods.length === 0
  ) {
    merged.payment_methods = [...DEFAULT_POS_SETTINGS.payment_methods];
  }
  merged.cart.kinds = (
    Array.isArray(merged.cart.kinds) ? merged.cart.kinds : []
  ).filter((k) => SALE_KINDS.includes(k));
  if (merged.cart.kinds.length === 0) {
    merged.cart.kinds = [...SALE_KINDS];
  }
  const pd = stored.payment_details;
  merged.payment_details =
    pd && typeof pd === "object" && !Array.isArray(pd) ? { ...pd } : {};
  if (!POS_THEMES[merged.theme]) merged.theme = "indigo";
  return merged;
}

// Accent palettes applied to the POS page. `badgeTone` maps onto the
// tones supported by the shared <Badge> component.
export const POS_THEMES = {
  indigo: {
    label: "Indigo",
    banner: "from-indigo-600 to-violet-600",
    grad: "from-indigo-600 to-violet-600",
    shadow: "shadow-indigo-600/25",
    badge: "bg-indigo-600",
    badgeTone: "indigo",
    text: "text-indigo-600 dark:text-indigo-400",
    subtle:
      "bg-indigo-50 text-indigo-500 dark:bg-indigo-500/10 dark:text-indigo-400",
    link: "text-indigo-600 hover:bg-indigo-50 dark:text-indigo-400 dark:hover:bg-indigo-500/10",
    hover:
      "hover:border-indigo-300 hover:shadow-indigo-600/10 dark:hover:border-indigo-500/40",
    plus: "text-indigo-500",
    subtitle: "text-indigo-100",
  },
  violet: {
    label: "Violet",
    banner: "from-violet-600 to-purple-600",
    grad: "from-violet-600 to-purple-600",
    shadow: "shadow-violet-600/25",
    badge: "bg-violet-600",
    badgeTone: "violet",
    text: "text-violet-600 dark:text-violet-400",
    subtle:
      "bg-violet-50 text-violet-500 dark:bg-violet-500/10 dark:text-violet-400",
    link: "text-violet-600 hover:bg-violet-50 dark:text-violet-400 dark:hover:bg-violet-500/10",
    hover:
      "hover:border-violet-300 hover:shadow-violet-600/10 dark:hover:border-violet-500/40",
    plus: "text-violet-500",
    subtitle: "text-violet-100",
  },
  emerald: {
    label: "Emerald",
    banner: "from-emerald-600 to-teal-600",
    grad: "from-emerald-600 to-teal-600",
    shadow: "shadow-emerald-600/25",
    badge: "bg-emerald-600",
    badgeTone: "emerald",
    text: "text-emerald-600 dark:text-emerald-400",
    subtle:
      "bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10 dark:text-emerald-400",
    link: "text-emerald-600 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-500/10",
    hover:
      "hover:border-emerald-300 hover:shadow-emerald-600/10 dark:hover:border-emerald-500/40",
    plus: "text-emerald-500",
    subtitle: "text-emerald-100",
  },
  amber: {
    label: "Amber",
    banner: "from-amber-500 to-orange-600",
    grad: "from-amber-500 to-orange-600",
    shadow: "shadow-amber-600/25",
    badge: "bg-amber-600",
    badgeTone: "amber",
    text: "text-amber-600 dark:text-amber-400",
    subtle:
      "bg-amber-50 text-amber-600 dark:bg-amber-500/10 dark:text-amber-400",
    link: "text-amber-600 hover:bg-amber-50 dark:text-amber-400 dark:hover:bg-amber-500/10",
    hover:
      "hover:border-amber-300 hover:shadow-amber-600/10 dark:hover:border-amber-500/40",
    plus: "text-amber-500",
    subtitle: "text-amber-100",
  },
  rose: {
    label: "Rose",
    banner: "from-rose-600 to-pink-600",
    grad: "from-rose-600 to-pink-600",
    shadow: "shadow-rose-600/25",
    badge: "bg-rose-600",
    badgeTone: "rose",
    text: "text-rose-600 dark:text-rose-400",
    subtle:
      "bg-rose-50 text-rose-500 dark:bg-rose-500/10 dark:text-rose-400",
    link: "text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-500/10",
    hover:
      "hover:border-rose-300 hover:shadow-rose-600/10 dark:hover:border-rose-500/40",
    plus: "text-rose-500",
    subtitle: "text-rose-100",
  },
  slate: {
    label: "Slate",
    banner: "from-slate-700 to-slate-900",
    grad: "from-slate-700 to-slate-900",
    shadow: "shadow-slate-900/25",
    badge: "bg-slate-700",
    badgeTone: "slate",
    text: "text-slate-700 dark:text-slate-300",
    subtle:
      "bg-slate-100 text-slate-600 dark:bg-white/10 dark:text-slate-300",
    link: "text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-white/10",
    hover:
      "hover:border-slate-400 hover:shadow-slate-900/10 dark:hover:border-slate-400/40",
    plus: "text-slate-500",
    subtitle: "text-slate-300",
  },
};

export function posThemeOf(branch) {
  return POS_THEMES[posSettingsOf(branch).theme] ?? POS_THEMES.indigo;
}

// Whether the branch gates money movement on an open till session —
// `cfg` is a posSettingsOf() result. Off means the branch sells and
// confirms receipts without opening a till.
export function tillRequired(cfg) {
  return cfg?.till?.enabled !== false;
}

// Whether the branch dispatches orders for delivery — `cfg` is a
// posSettingsOf() result. Off hides the checkout "Deliver this order"
// tick and drops the branch from the deliveries board and rider
// portal.
export function deliveryEnabled(cfg) {
  return cfg?.delivery?.enabled !== false;
}

// Current time at the branch: device-local unless a fixed UTC offset
// (in hours) is configured.
export function branchNow(timeCfg) {
  const off = Number(timeCfg?.utc_offset);
  const now = new Date();
  if (timeCfg?.utc_offset === "" || !Number.isFinite(off)) return now;
  return new Date(
    now.getTime() + now.getTimezoneOffset() * 60000 + off * 3600000
  );
}

export function formatBranchTime(timeCfg) {
  return branchNow(timeCfg).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: timeCfg?.format === "12h",
  });
}
