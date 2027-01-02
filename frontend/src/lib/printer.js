// Direct thermal-printer support for the POS. When a printer is set up
// in POS settings ("Connect to printer"), receipts are sent as ESC/POS
// bytes over WebUSB or Web Bluetooth instead of opening the system
// print dialog. Wi-Fi printers can't be reached from a browser, so they
// always fall back to the system dialog — the saved name is only a
// reminder of which printer to pick there.
//
// Saved printer identities persist in the branch's pos_settings; the
// live device handles below last for the page session. USB/Bluetooth
// permissions granted via the pickers are remembered by the browser,
// which is what makes auto-connect possible.

import { RECEIPT_COPIES, receiptCopiesOf } from "./posSettings";
import { receiptLabel } from "./receiptNo";
import { printReceiptPdf } from "./receiptPdf";
import { receiptTitle } from "../components/receiptMeta";

const COPY_LABELS = Object.fromEntries(RECEIPT_COPIES);

// BLE services the common thermal printers expose a writable serial
// channel on. Web Bluetooth only lets us touch services declared in
// the picker's optionalServices, so the list errs wide — the connect
// path tries each one, then falls back to enumerating everything.
const BT_SERVICE_UUIDS = [
  "000018f0-0000-1000-8000-00805f9b34fb",
  "0000ff00-0000-1000-8000-00805f9b34fb",
  "0000ffe0-0000-1000-8000-00805f9b34fb",
  "0000ffe5-0000-1000-8000-00805f9b34fb",
  "0000fff0-0000-1000-8000-00805f9b34fb",
  "0000fee7-0000-1000-8000-00805f9b34fb",
  "49535343-fe7d-4ae5-8fa9-9fafd205e455",
  "e7810a71-73ae-499d-8c15-faa9aef0c3f2",
  // Nordic UART Service — some BLE printer/serial bridges use it.
  "6e400001-b5a3-f393-e0a9-e50e24dcca9e",
];

const COLS = { 58: 32, 80: 48 };

const live = { usb: null, usbEp: null, ble: null, bleChar: null };

// BluetoothDevice handles handed over by requestDevice() this session.
// Desktop Chrome re-lists granted devices via getDevices(), but Android
// Chrome lacks that API — there the picked handle is the only way back
// to a printer chosen through the picker, so keep them for the lookups
// below to fall back on.
const pickedBle = new Set();

// Subscribers pinged the moment a live transport drops mid-session
// (BLE link loss, USB unplug) — the POS relocks and reconnects on the
// ping instead of waiting for the next probe tick.
const dropSubs = new Set();
export const onPrinterDrop = (cb) => {
  dropSubs.add(cb);
  return () => dropSubs.delete(cb);
};
const notifyDrop = () => {
  for (const cb of dropSubs) {
    try {
      cb();
    } catch {
      /* a broken listener can't break the drop notice */
    }
  }
};

// Subscribers pinged when a USB device is plugged in — if it's the
// saved default the POS attaches and unlocks straight away instead of
// waiting for the next probe tick. (Bluetooth has no equivalent
// system event; a BLE printer coming back in range is picked up by
// the probe tick / re-pair.)
const plugSubs = new Set();
export const onPrinterPlug = (cb) => {
  plugSubs.add(cb);
  return () => plugSubs.delete(cb);
};
const notifyPlug = () => {
  for (const cb of plugSubs) {
    try {
      cb();
    } catch {
      /* a broken listener can't break the plug notice */
    }
  }
};

// Watch the BLE link once per device — on drop the cached
// characteristic is stale, so clear it and ping subscribers.
const hookedBleDevs = new WeakSet();
const hookBleDrop = (dev) => {
  if (hookedBleDevs.has(dev)) return;
  hookedBleDevs.add(dev);
  dev.addEventListener("gattserverdisconnected", () => {
    live.bleChar = null;
    notifyDrop();
  });
};

export const usbSupported = () => Boolean(navigator.usb);
export const bluetoothSupported = () => Boolean(navigator.bluetooth);

if (usbSupported()) {
  navigator.usb.addEventListener("disconnect", (e) => {
    if (live.usb && e.device === live.usb) {
      live.usbEp = null;
      notifyDrop();
    }
  });
  navigator.usb.addEventListener("connect", () => notifyPlug());
}

const hex = (n) => Number(n).toString(16).padStart(4, "0");

/* ---------- device pickers (must be called from a user gesture) ---------- */

// Returns {name, vendorId, productId, serialNumber} or null if the
// picker was cancelled.
export async function pickUsbPrinter() {
  if (!usbSupported()) {
    throw new Error("USB printer selection needs a Chrome-based browser.");
  }
  try {
    const d = await navigator.usb.requestDevice({
      // printer class + vendor-specific class (many thermal printers
      // don't declare themselves as printer-class devices)
      filters: [{ classCode: 7 }, { classCode: 255 }],
    });
    return {
      name: d.productName || `USB printer ${hex(d.vendorId)}:${hex(d.productId)}`,
      vendorId: d.vendorId,
      productId: d.productId,
      serialNumber: d.serialNumber || null,
    };
  } catch (err) {
    if (err.name === "NotFoundError") return null; // picker cancelled
    throw new Error("Could not open the USB device picker.");
  }
}

// Returns {name, id} or null if the picker was cancelled.
export async function pickBluetoothPrinter() {
  if (!bluetoothSupported()) {
    throw new Error(
      "Bluetooth printer selection needs a Chrome-based browser."
    );
  }
  try {
    const d = await navigator.bluetooth.requestDevice({
      acceptAllDevices: true,
      optionalServices: BT_SERVICE_UUIDS,
    });
    pickedBle.add(d);
    return { name: d.name || "Bluetooth printer", id: d.id };
  } catch (err) {
    if (err.name === "NotFoundError") return null; // picker cancelled
    throw new Error("Could not open the Bluetooth device picker.");
  }
}

/* ---------- transports ---------- */

const usbMatch = (d, saved) =>
  d &&
  saved &&
  d.vendorId === saved.vendorId &&
  d.productId === saved.productId &&
  (!saved.serialNumber || d.serialNumber === saved.serialNumber);

const bleMatch = (d, saved) =>
  d && saved && (d.id === saved.id || (saved.name && d.name === saved.name));

// Find a handle for the saved Bluetooth printer: the live device first,
// then handles picked through requestDevice() this session (the only
// source on Android, which has no getDevices()), then the browser's
// remembered list on platforms that have it.
async function findBleDevice(saved) {
  if (bleMatch(live.ble, saved)) return live.ble;
  for (const d of pickedBle) {
    if (bleMatch(d, saved)) return d;
  }
  if (navigator.bluetooth?.getDevices) {
    const dev = (await navigator.bluetooth.getDevices()).find((d) =>
      bleMatch(d, saved)
    );
    if (dev) return dev;
  }
  return null;
}

// Open a USB device and claim the interface that has a bulk-OUT
// endpoint. Returns the endpoint number; the device is cached live.
async function prepareUsb(dev) {
  if (!dev.opened) await dev.open();
  if (!dev.configuration) await dev.selectConfiguration(1);
  for (const iface of dev.configuration.interfaces) {
    for (const alt of iface.alternates) {
      const ep = alt.endpoints.find(
        (e) => e.direction === "out" && e.type === "bulk"
      );
      if (ep) {
        await dev.claimInterface(iface.interfaceNumber);
        return ep.endpointNumber;
      }
    }
  }
  throw new Error("Printer has no output endpoint.");
}

async function sendUsb(saved, bytes) {
  if (!usbSupported()) throw new Error("WebUSB unavailable");
  let dev = usbMatch(live.usb, saved) ? live.usb : null;
  if (!dev) {
    dev = (await navigator.usb.getDevices()).find((d) => usbMatch(d, saved));
  }
  if (!dev) throw new Error("USB printer not found");
  const ep = live.usb === dev && live.usbEp ? live.usbEp : await prepareUsb(dev);
  live.usb = dev;
  live.usbEp = ep;
  await dev.transferOut(ep, bytes);
}

// GATT connect with retries — thermal printers are single-link, so a
// first attempt often fails while the radio still holds (or is
// releasing) a link to another till/phone, and cheap firmware drops
// handshakes transiently. Up to 3 attempts with a short settle pause
// between them covers both cases.
async function bleConnect(dev, attempts = 3) {
  let lastErr;
  for (let i = 0; i < attempts; i++) {
    try {
      return await withTimeout(dev.gatt.connect(), 6000);
    } catch (err) {
      lastErr = err;
      if (i < attempts - 1) {
        await new Promise((r) => setTimeout(r, 800));
      }
    }
  }
  throw new Error(
    `${dev.name || "The printer"} won't accept a connection — it may ` +
      `still be connected to another device or this PC's Bluetooth ` +
      `pairing. Disconnect/unpair it there and retry. ` +
      `(${lastErr?.message ?? "connection failed"})`
  );
}

// First writable characteristic across the BLE printer services —
// known UUIDs first, then every service the device exposes (a
// declaration in optionalServices above is what permits each one).
async function bleWriteChar(dev) {
  if (live.ble === dev && live.bleChar && dev.gatt?.connected) {
    return live.bleChar;
  }
  const server = dev.gatt?.connected ? dev.gatt : await bleConnect(dev);
  hookBleDrop(dev);
  const services = [];
  for (const uuid of BT_SERVICE_UUIDS) {
    try {
      services.push(await server.getPrimaryService(uuid));
    } catch {
      /* service not on this device */
    }
  }
  if (services.length === 0) {
    try {
      services.push(...(await server.getPrimaryServices()));
    } catch {
      /* none of the permitted services exist */
    }
  }
  for (const svc of services) {
    let c;
    try {
      c = (await svc.getCharacteristics()).find(
        (x) => x.properties.write || x.properties.writeWithoutResponse
      );
    } catch {
      continue;
    }
    if (c) {
      live.ble = dev;
      live.bleChar = c;
      return c;
    }
  }
  throw new Error(
    "Printer connected but offers no writable channel — " +
      "it may not be a receipt printer."
  );
}

async function sendBle(saved, bytes) {
  if (!bluetoothSupported()) throw new Error("Web Bluetooth unavailable");
  const dev = await findBleDevice(saved);
  if (!dev) throw new Error("Bluetooth printer not found");
  const c = await bleWriteChar(dev);
  const CHUNK = 160;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const part = bytes.slice(i, i + CHUNK);
    if (c.properties.writeWithoutResponse) {
      await c.writeValueWithoutResponse(part);
    } else {
      await c.writeValue(part);
    }
    await new Promise((r) => setTimeout(r, 15));
  }
}

/* ---------- ESC/POS ticket ---------- */

const ENC = new TextEncoder();
const ascii = (s) => String(s ?? "").replace(/[^\x20-\x7e]/g, " ").trim();

const money = (v) =>
  Number(v).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const num = (v) => Number(v).toLocaleString("en-US", { maximumFractionDigits: 6 });

// Two-column line padded/truncated to `cols` characters.
const row = (l, r, cols) =>
  (l + " ".repeat(Math.max(1, cols - l.length - r.length)) + r).slice(0, cols);

// GS ( k — native ESC/POS QR printing (model 2, ECC level L).
const qrChunks = (data, size = 6) => {
  const d = ENC.encode(data);
  const len = d.length + 3;
  const GS = 0x1d;
  return [
    Uint8Array.from([GS, 0x28, 0x6b, 4, 0, 49, 65, 50, 0]),
    Uint8Array.from([GS, 0x28, 0x6b, 3, 0, 49, 67, size]),
    Uint8Array.from([GS, 0x28, 0x6b, 3, 0, 49, 69, 48]),
    Uint8Array.from([GS, 0x28, 0x6b, len & 0xff, len >> 8, 49, 80, 48]),
    d,
    Uint8Array.from([GS, 0x28, 0x6b, 3, 0, 49, 81, 48]),
  ];
};

// opts: {label: copy banner like "CASHIER COPY", minimal: staff copy —
// items only plus the paid sale's total; an unpaid INVOICE TO PAY
// keeps every amount off}
export function buildTicket(
  sale,
  branch,
  rc = {},
  cols = 48,
  payThrough = [],
  opts = {}
) {
  const { label = null, minimal = false } = opts;
  const chunks = [];
  const cmd = (...b) => chunks.push(Uint8Array.from(b));
  const line = (s = "") => chunks.push(ENC.encode(s + "\n"));
  const ESC = 0x1b,
    GS = 0x1d;
  const center = () => cmd(ESC, 0x61, 1);
  const left = () => cmd(ESC, 0x61, 0);
  const bold = (on) => cmd(ESC, 0x45, on ? 1 : 0);

  // The whole ticket body sits inside a "+"-cornered "| … |" frame so
  // every detail is visibly bounded by the paper edges.
  const iw = cols - 4; // content width inside "| " … " |"
  const padR = (s, w) => {
    const t = String(s);
    return t.length >= w ? t.slice(0, w) : t + " ".repeat(w - t.length);
  };
  const padC = (s, w) => {
    const t = String(s).slice(0, w);
    const lead = Math.floor((w - t.length) / 2);
    return " ".repeat(lead) + t + " ".repeat(w - lead - t.length);
  };
  const rule = () => line("+" + "-".repeat(cols - 2) + "+");
  // Frame lines: fl() left-fits content, fc() centres it; `w` is the
  // line's char capacity (half on double-width text like TOTAL).
  const fl = (s = "", w = iw) => line("| " + padR(s, w) + " |");
  const fc = (s = "", w = iw) => line("| " + padC(s, w) + " |");

  cmd(ESC, 0x40); // init
  // Emphasis on for the whole ticket — default-weight thermal output
  // prints faint, so every line is struck bold for readability.
  bold(true);
  rule();
  center();
  cmd(GS, 0x21, 0x01); // double-height header text
  fc(ascii(branch?.name ?? "BRANCH").toUpperCase());
  cmd(GS, 0x21, 0x00);
  if (branch?.location && rc.show_location !== false)
    fc(ascii(branch.location).toUpperCase());
  if (branch?.contact && rc.show_contact !== false) fc(ascii(branch.contact));
  if (branch?.email && rc.show_email !== false) fc(ascii(branch.email));
  rule();
  cmd(GS, 0x21, 0x01);
  fc(receiptTitle(sale));
  cmd(GS, 0x21, 0x00);
  if (label) fc(`-- ${label} --`);
  rule();
  left();
  if (!(rc.barcode_enabled && sale.verification_code)) {
    fl(row("No:", ascii(receiptLabel(sale)), iw));
    fl(row("Date:", new Date(sale.created_at).toLocaleString(), iw));
  }
  if (sale.client_name) fl(row("Client:", ascii(sale.client_name), iw));
  if (sale.client_phone) fl(row("Phone:", ascii(sale.client_phone), iw));
  if (sale.is_cancelled) {
    fl(row("Cancelled:", new Date(sale.cancelled_at).toLocaleString(), iw));
    fl(row("Cancelled by:", ascii(sale.cancelled_by_name ?? "-"), iw));
  }
  fl(minimal ? "ITEM" : row("ITEM", "TOTAL", iw));
  rule();
  for (const l of sale.lines ?? []) {
    fl(ascii(l.item_name));
    fl(
      minimal
        ? `  ${num(l.qty)} ${ascii(l.unit_of_measure)}`
        : row(
            `  ${num(l.qty)} ${ascii(l.unit_of_measure)} x ${money(l.unit_price)}`,
            money(l.line_total),
            iw
          )
    );
    if (l.serials?.length) fl(`  S/N: ${l.serials.map(ascii).join(", ")}`);
  }
  rule();
  const paid = Number(sale.amount_paid ?? 0);
  // A staff slip stays amounts-free only while the bill is unpaid —
  // a titled receipt (SALES RECEIPT, CREDIT SALE, …) prints its total.
  const showAmount = !minimal || receiptTitle(sale) !== "INVOICE TO PAY";
  if (showAmount) {
    // TOTAL is struck double-size inside tight "|…|" bars — only
    // floor(cols/2) - 2 chars fit, so an amount too long for that
    // falls back to a normal-width frame line instead of truncating.
    const tw = Math.floor(cols / 2) - 2;
    if (`TOTAL ${money(sale.total)}`.length <= tw) {
      cmd(GS, 0x21, 0x11); // double width+height
      line("|" + row("TOTAL", money(sale.total), tw) + "|");
      cmd(GS, 0x21, 0x00);
    } else {
      fl(row("TOTAL", money(sale.total), iw));
    }
    if (paid > 0 && !minimal) {
      fl(row("PAID", money(sale.amount_paid), iw));
      fl(row("BALANCE", money(sale.balance), iw));
    }
    rule();
  }
  center();
  if (sale.served_by_name && rc.show_served_by !== false)
    fc(`Served by: ${ascii(sale.served_by_name)}`);
  if (!minimal) {
    if (sale.pending_sync) fc("* PENDING SYNC - uploads later *");
    if (sale.kind === "QUOTATION") fc("* Quotation, not an invoice *");
    if (sale.kind === "CREDIT" && !sale.is_cancelled)
      fc(
        Number(sale.balance) > 0
          ? "* Goods on credit - payment pending *"
          : "* Credit paid in full *"
      );
    if (
      rc.show_payment_methods !== false &&
      !sale.is_cancelled &&
      sale.kind !== "GIFT"
    ) {
      const lines = payThrough.filter(Boolean);
      if (lines.length) {
        fc(
          Number(sale.balance ?? sale.total) > 0
            ? "Pay through:"
            : "Payment methods:"
        );
        for (const p of lines) fc(ascii(p));
      }
    }
    if (rc.qr_enabled && rc.website) chunks.push(...qrChunks(rc.website, 6));
  }
  if (rc.barcode_enabled && sale.verification_code) {
    // The verification code goes out as a QR carrying the in-app
    // verify URL — scanning opens the receipt for signed-in staff.
    chunks.push(
      ...qrChunks(
        `${window.location.origin}/verify/${sale.verification_code}`,
        6
      )
    );
  }
  if (rc.footer) fc(ascii(rc.footer));
  rule();
  // Cut with almost no blank tail: a small manual feed clears the
  // print head, then GS V 65 feeds to the printer's own cutting
  // position (+3 motion units) and full-cuts — the slip ends right
  // after the last line whatever the head-to-blade distance is.
  // A second cut command is deliberately NOT sent: on printers that
  // feed before every cut it would eject another blank stretch of
  // roll, and on printers that don't know function 65 an immediate
  // GS V 0 would cut the last lines short anyway.
  line("\n");
  cmd(GS, 0x56, 65, 3); // feed to cutting position, full cut

  const total = chunks.reduce((n, c) => n + c.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

// Delivery note — an extra ticket appended after the receipt copies
// when the sale is dispatched: the client's details, destination and
// rider for the road, items without prices, and the balance the rider
// collects on drop-off.
export function buildDeliveryTicket(sale, delivery, branch, cols = 48) {
  const chunks = [];
  const cmd = (...b) => chunks.push(Uint8Array.from(b));
  const line = (s = "") => chunks.push(ENC.encode(s + "\n"));
  const ESC = 0x1b,
    GS = 0x1d;
  const center = () => cmd(ESC, 0x61, 1);
  const left = () => cmd(ESC, 0x61, 0);
  const bold = (on) => cmd(ESC, 0x45, on ? 1 : 0);

  // Same "| … |" frame as the receipt — every detail is visibly
  // bounded by the paper edges.
  const iw = cols - 4;
  const padR = (s, w) => {
    const t = String(s);
    return t.length >= w ? t.slice(0, w) : t + " ".repeat(w - t.length);
  };
  const padC = (s, w) => {
    const t = String(s).slice(0, w);
    const lead = Math.floor((w - t.length) / 2);
    return " ".repeat(lead) + t + " ".repeat(w - lead - t.length);
  };
  const rule = () => line("+" + "-".repeat(cols - 2) + "+");
  const fl = (s = "", w = iw) => line("| " + padR(s, w) + " |");
  const fc = (s = "", w = iw) => line("| " + padC(s, w) + " |");

  cmd(ESC, 0x40); // init
  // Emphasis on for the whole ticket — thermal default weight prints
  // faint, so every line is struck bold for readability.
  bold(true);
  rule();
  center();
  cmd(GS, 0x21, 0x01); // double-height header text
  fc(ascii(branch?.name ?? "BRANCH").toUpperCase());
  cmd(GS, 0x21, 0x00);
  if (branch?.location) fc(ascii(branch.location).toUpperCase());
  if (branch?.contact) fc(ascii(branch.contact));
  rule();
  cmd(GS, 0x21, 0x01);
  fc("DELIVERY NOTE");
  cmd(GS, 0x21, 0x00);
  rule();
  left();
  fl(row("No:", ascii(receiptLabel(sale)), iw));
  fl(row("Date:", new Date(sale.created_at).toLocaleString(), iw));
  if (sale.client_name) fl(row("Client:", ascii(sale.client_name), iw));
  if (sale.client_phone) fl(row("Phone:", ascii(sale.client_phone), iw));
  fl(row("Rider:", ascii(delivery.rider_name ?? "Any rider (open)"), iw));
  fl("Deliver to:");
  fl(ascii(delivery.address));
  if (delivery.note) fl(ascii(delivery.note));
  fl("ITEM");
  rule();
  for (const l of sale.lines ?? []) {
    fl(ascii(l.item_name));
    fl(`  ${num(l.qty)} ${ascii(l.unit_of_measure)}`);
    if (l.serials?.length) fl(`  S/N: ${l.serials.map(ascii).join(", ")}`);
  }
  rule();
  fl(row("TOTAL", money(sale.total), iw));
  const paid = Number(sale.amount_paid ?? 0);
  const balance = Number(sale.balance ?? sale.total);
  if (paid > 0) fl(row("PAID", money(sale.amount_paid), iw));
  if (balance > 0) {
    fl(row("COLLECT:", money(balance), iw));
  }
  rule();
  center();
  fc("");
  fc("Received by: _____________________");
  fc("Sign: ____________ Date: __________");
  rule();
  line("\n");
  cmd(GS, 0x56, 65, 3); // feed to cutting position, full cut

  const total = chunks.reduce((n, c) => n + c.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

// Supplier document — the stock-in GRN/payment receipt for the till's
// printer. `doc` is a buildSupplierDoc() result: a paid delivery
// prints a SUPPLIER PAYMENT RECEIPT with the mode + till flag, an
// unpaid one a GOODS RECEIVED NOTE stamped PAYMENT PENDING.
export function buildSupplierTicket(doc, cols = 48) {
  const chunks = [];
  const cmd = (...b) => chunks.push(Uint8Array.from(b));
  const line = (s = "") => chunks.push(ENC.encode(s + "\n"));
  const ESC = 0x1b,
    GS = 0x1d;
  const center = () => cmd(ESC, 0x61, 1);
  const left = () => cmd(ESC, 0x61, 0);
  const bold = (on) => cmd(ESC, 0x45, on ? 1 : 0);

  const iw = cols - 4;
  const padR = (s, w) => {
    const t = String(s);
    return t.length >= w ? t.slice(0, w) : t + " ".repeat(w - t.length);
  };
  const padC = (s, w) => {
    const t = String(s).slice(0, w);
    const lead = Math.floor((w - t.length) / 2);
    return " ".repeat(lead) + t + " ".repeat(w - lead - t.length);
  };
  const rule = () => line("+" + "-".repeat(cols - 2) + "+");
  const fl = (s = "", w = iw) => line("| " + padR(s, w) + " |");
  const fc = (s = "", w = iw) => line("| " + padC(s, w) + " |");

  cmd(ESC, 0x40);
  bold(true);
  rule();
  center();
  cmd(GS, 0x21, 0x01);
  fc(ascii(doc.header?.name ?? "MAIN STORE").toUpperCase());
  cmd(GS, 0x21, 0x00);
  for (const l of doc.header?.lines ?? []) {
    if (l) fc(ascii(l).toUpperCase());
  }
  rule();
  cmd(GS, 0x21, 0x01);
  fc(doc.paid ? "SUPPLIER PAYMENT RECEIPT" : "GOODS RECEIVED NOTE");
  cmd(GS, 0x21, 0x00);
  if (!doc.paid) fc("** PAYMENT PENDING **");
  rule();
  left();
  fl(row("No:", ascii(doc.no), iw));
  fl(
    row(
      "Date:",
      doc.createdAt ? new Date(doc.createdAt).toLocaleString() : "-",
      iw
    )
  );
  if (doc.supplier?.name) fl(row("Supplier:", ascii(doc.supplier.name), iw));
  if (doc.supplier?.contact)
    fl(row("Phone:", ascii(doc.supplier.contact), iw));
  if (doc.store) fl(row("Store:", ascii(doc.store), iw));
  if (doc.servedBy) fl(row("Received by:", ascii(doc.servedBy), iw));
  fl(doc.hasPrices ? row("ITEM", "TOTAL", iw) : "ITEM");
  rule();
  for (const l of doc.items ?? []) {
    fl(ascii(l.name));
    fl(
      doc.hasPrices
        ? row(
            `  ${num(l.qty)} ${ascii(l.uom)} x ${
              l.price != null ? money(l.price) : "-"
            }`,
            l.lineTotal != null ? money(l.lineTotal) : "-",
            iw
          )
        : `  ${num(l.qty)} ${ascii(l.uom)}`
    );
  }
  rule();
  const tw = Math.floor(cols / 2) - 2;
  if (`TOTAL ${money(doc.total)}`.length <= tw) {
    cmd(GS, 0x21, 0x11);
    line("|" + row("TOTAL", money(doc.total), tw) + "|");
    cmd(GS, 0x21, 0x00);
  } else {
    fl(row("TOTAL", money(doc.total), iw));
  }
  if (doc.paid) {
    fl(row(`PAID${doc.modeLabel ? ` - ${doc.modeLabel}` : ""}`, money(doc.paidAmt), iw));
    if (doc.fromTill) fl("(Deducted from the till)");
    if (doc.balance > 0) fl(row("BALANCE", money(doc.balance), iw));
  } else {
    fl(row("BALANCE DUE", money(doc.total), iw));
  }
  rule();
  center();
  fc("");
  fc("Delivered by: ___________ Sign: ________");
  fc("Received by: ___________ Sign: ________");
  fc("");
  fc(
    doc.paid
      ? "* Goods received & paid in full *"
      : "* Goods received on credit - payment pending *"
  );
  rule();
  line("\n");
  cmd(GS, 0x56, 65, 3);

  const total = chunks.reduce((n, c) => n + c.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

export function buildTestTicket(details = {}, cols = 48) {
  const sale = {
    kind: "SALE",
    receipt_no: "TEST-0001",
    created_at: new Date().toISOString(),
    total: 0,
    amount_paid: 0,
    lines: [],
  };
  return buildTicket(
    sale,
    details,
    { footer: "*** TEST PRINT - PRINTER OK ***" },
    cols
  );
}

// True while a direct USB/Bluetooth transport is actually live — drives
// the "leaving disconnects the printer" exit warning.
export function printerConnected() {
  return Boolean((live.usb && live.usb.opened) || live.ble?.gatt?.connected);
}

// Release the live transports on the way out — the BLE link and the
// claimed USB interface are handed back to the OS/other apps instead
// of lingering until the tab is reaped.
export function disconnectPrinters() {
  // Called on the way out — the disconnect events this raises shouldn't
  // ping subscribers into a reconnect attempt mid-unload.
  dropSubs.clear();
  plugSubs.clear();
  try {
    if (live.ble?.gatt?.connected) live.ble.gatt.disconnect();
  } catch {
    /* closing anyway */
  }
  try {
    if (live.usb?.opened) live.usb.close();
  } catch {
    /* closing anyway */
  }
  live.usb = null;
  live.usbEp = null;
  live.bleChar = null;
}

// Whether the saved default printer is still permitted/known on this
// browser — true means a silent reattach can work, false means the
// user has to re-pick it through the device picker (the "scan").
// Wi-Fi printers aren't browser-reachable; "available" for them is
// just having a name + host configured.
export async function savedPrinterAvailable(printerCfg) {
  const conn = printerCfg?.connection;
  const saved = printerCfg?.printers?.[conn];
  if (!saved?.name) return false;
  try {
    if (conn === "usb") {
      if (!usbSupported()) return false;
      if (usbMatch(live.usb, saved) && live.usb.opened) return true;
      return (await navigator.usb.getDevices()).some((d) =>
        usbMatch(d, saved)
      );
    }
    if (conn === "bluetooth") {
      if (!bluetoothSupported()) return false;
      return Boolean(await findBleDevice(saved));
    }
    if (conn === "wifi") return Boolean(saved.address);
  } catch {
    /* treat as unavailable — the picker/scan path handles it */
  }
  return false;
}

/* ---------- session connect + print ---------- */

// Silently re-attach the saved default printer (browsers keep the
// device permission after the first pick). Best-effort — failures are
// ignored and printing just falls back to the system dialog.
export async function autoConnectPrinters(printerCfg) {
  if (!printerCfg?.enabled || !printerCfg.auto_connect) return;
  const conn = printerCfg.connection;
  const saved = printerCfg.printers?.[conn];
  if (!saved) return;
  try {
    if (conn === "usb" && usbSupported()) {
      const dev = (await navigator.usb.getDevices()).find((d) =>
        usbMatch(d, saved)
      );
      if (dev) {
        const ep = await withTimeout(prepareUsb(dev), 8000);
        live.usb = dev;
        live.usbEp = ep;
      }
    } else if (conn === "bluetooth" && bluetoothSupported()) {
      const dev = await findBleDevice(saved);
      if (dev) await withTimeout(bleWriteChar(dev), 20000);
    }
  } catch {
    /* printer off, busy, or revoked — printing falls back */
  }
}

// Bound a stalled device connect/write so printing falls back to the
// system dialog instead of hanging — callers close the receipt modal
// once the returned promise settles.
const withTimeout = (p, ms = 8000) =>
  Promise.race([
    p,
    new Promise((_, rej) =>
      setTimeout(() => rej(new Error("Printer timed out")), ms)
    ),
  ]);

// Reachability check for the configured default printer — while
// "Connect to printer" is on the POS locks the signature code until
// this resolves ok. Returns {ok, name?, reason?}; USB/Bluetooth also
// attach the live handle so a following printTicket starts warm.
// Wi-Fi printers can't be reached from a browser (jobs go through the
// print dialog anyway), so "connected" for them just means a name +
// host is configured.
export async function probePrinter(printerCfg) {
  if (!printerCfg?.enabled) return { ok: true };
  const conn = printerCfg.connection;
  const saved = printerCfg.printers?.[conn];
  if (conn === "wifi") {
    return saved?.name && saved?.address
      ? { ok: true, name: saved.name }
      : {
          ok: false,
          reason:
            "Set the Wi-Fi printer's name and host in POS Settings.",
        };
  }
  if (!saved?.name) {
    return {
      ok: false,
      reason: "No default printer picked — pair one in POS Settings.",
    };
  }
  try {
    if (conn === "usb") {
      if (!usbSupported()) {
        return {
          ok: false,
          reason: "USB printing needs a Chrome-based browser.",
        };
      }
      if (
        usbMatch(live.usb, saved) &&
        live.usb.opened &&
        live.usbEp != null
      ) {
        return { ok: true, name: saved.name };
      }
      const dev = (await navigator.usb.getDevices()).find((d) =>
        usbMatch(d, saved)
      );
      if (!dev) {
        return {
          ok: false,
          reason: `${saved.name} isn't connected — plug it in and retry.`,
        };
      }
      const ep = await prepareUsb(dev);
      live.usb = dev;
      live.usbEp = ep;
      return { ok: true, name: saved.name };
    }
    if (conn === "bluetooth") {
      if (!bluetoothSupported()) {
        return {
          ok: false,
          reason: "Bluetooth printing needs a Chrome-based browser.",
        };
      }
      const dev = await findBleDevice(saved);
      if (!dev) {
        return {
          ok: false,
          reason: `${saved.name} isn't paired on this device — pick it in POS Settings.`,
        };
      }
      if (dev.gatt?.connected) return { ok: true, name: saved.name };
      await withTimeout(bleWriteChar(dev), 20000);
      return { ok: true, name: saved.name };
    }
  } catch (err) {
    return { ok: false, reason: err?.message || "Printer not reachable." };
  }
  return { ok: false, reason: "Unsupported printer connection." };
}

// Send raw ticket bytes to the configured default printer.
// Returns true when delivered directly; false → caller should
// window.print() (wifi printers, unsupported browsers, offline devices).
export async function printTicket(printerCfg, bytes) {
  // A4 is a sheet size — ESC/POS tickets are roll paper only, so an A4
  // receipt always falls back to the system print dialog even when a
  // thermal printer is paired.
  if (!printerCfg?.enabled || printerCfg?.paper === "a4") return false;
  const conn = printerCfg.connection;
  const saved = printerCfg.printers?.[conn];
  if (!saved?.name && conn !== "wifi") return false;
  try {
    if (conn === "usb") {
      await withTimeout(sendUsb(saved, bytes));
      return true;
    }
    if (conn === "bluetooth") {
      await withTimeout(sendBle(saved, bytes), 15000);
      return true;
    }
  } catch {
    /* fall through to system dialog */
  }
  return false;
}

export async function printSaleTicket(
  printerCfg,
  sale,
  branch,
  rc,
  payThrough
) {
  const cols = COLS[printerCfg?.paper] ?? COLS[80];
  const copies = receiptCopiesOf(rc);
  const multi = copies.length > 1;
  const parts = copies.map((copy) =>
    buildTicket(sale, branch, rc, cols, payThrough, {
      label: multi ? COPY_LABELS[copy] : null,
      minimal: copy === "staff",
    })
  );
  // A dispatched sale gets one extra slip — the delivery note for the
  // rider/customer (client + destination + amount to collect).
  if (sale.delivery?.address) {
    parts.push(buildDeliveryTicket(sale, sale.delivery, branch, cols));
  }
  const bytes = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let off = 0;
  for (const p of parts) {
    bytes.set(p, off);
    off += p.length;
  }
  return printTicket(printerCfg, bytes);
}

// Send a stock-in supplier document to the configured default printer.
// Returns true when delivered directly; false → caller should print the
// rendered #pos-receipt through the system dialog instead.
export async function printSupplierTicket(printerCfg, doc) {
  const bytes = buildSupplierTicket(
    doc,
    COLS[printerCfg?.paper] ?? COLS[80]
  );
  return printTicket(printerCfg, bytes);
}

export async function testPrint(printerCfg, details) {
  const bytes = buildTestTicket(details, COLS[printerCfg?.paper] ?? COLS[80]);
  return printTicket(printerCfg, bytes);
}

/* ---------- browser print (system dialog) ---------- */

// Print the on-screen receipt through the system dialog. Preferred path:
// render it to an exact-height PDF (receiptPdf.js) — a PDF page box can't
// be overridden by print-dialog settings, whereas the @page-size path
// below is ignored by Chrome whenever the dialog's margins aren't
// "Default" (the page then becomes the driver's sheet, e.g. 80x297, with
// the receipt centred on it). The @page rules stay as the fallback when
// PDF generation isn't possible.
//
// Fit the printed page to the receipt's real height so the browser
// doesn't force a full 297mm sheet for a short sale. Injects a @page
// rule sized to #pos-receipt right before printing; the named
// receipt-80/58 pages in index.css stay as the fallback. The element
// is measured at its real print width/padding since it renders wider
// on screen. Multi-copy receipts get one named page per .receipt-copy
// so a receipt-printer driver cuts between copies instead of printing
// them as a single strip.
export async function printReceipt() {
  const el = document.getElementById("pos-receipt");
  if (el) {
    // A4 isn't a roll — the exact-height PDF is a roll-paper trick,
    // while a sheet paginates the DOM receipt natively.
    if (!el.classList.contains("receipt-a4")) {
      try {
        await printReceiptPdf();
        return;
      } catch {
        // PDF path unavailable — fall back to @page sizing + window.print()
      }
    }
  }
  printReceiptHtml();
}

// Print the live #pos-receipt straight through the system dialog — no
// PDF rasterize step, so the dialog opens instantly. Fit the printed
// page to the receipt's real height so the browser doesn't force a
// full 297mm sheet for a short sale. Injects a @page rule sized to
// #pos-receipt right before printing; the named receipt-80/58 pages in
// index.css stay as the fallback. The element is measured at its real
// print width/padding since it renders wider on screen. Multi-copy
// receipts get one named page per .receipt-copy so a receipt-printer
// driver cuts between copies instead of printing them as a single
// strip.
export function printReceiptHtml() {
  const el = document.getElementById("pos-receipt");
  if (el) {
    const a4 = el.classList.contains("receipt-a4");
    const paper = a4 ? "a4" : el.classList.contains("receipt-58") ? 58 : 80;
    let tag = document.getElementById("receipt-page-style");
    const staleCopies = el.querySelectorAll(":scope > .receipt-copy");
    if (a4) {
      // A4 is a fixed sheet — the @page receipt-a4 rule in index.css
      // sizes it and copies break per page, so no measured heights.
      // Clear any rcp-* page names an earlier roll-paper print left
      // behind, plus the injected rules that define them.
      staleCopies.forEach((c) => c.style.removeProperty("page"));
      if (tag) tag.textContent = "";
      window.print();
      return;
    }
    const w = el.style.width;
    const p = el.style.padding;
    const h = el.style.height;
    el.style.width = `${paper}mm`;
    // Must match the @media print padding in index.css so the
    // measured heights match the printed layout — content lands in
    // the 2–68mm / 2–44mm left-anchored safe area of the roll.
    el.style.padding =
      paper === 58 ? "2mm 12mm 2mm 2mm" : "2mm 10mm 2mm 2mm";
    // max-content defeats any flex/grid stretch so scrollHeight is the
    // true content height — the slip ends where the writing ends.
    el.style.height = "max-content";
    // `zoom` isn't applied to print pagination (the staff copy's 0.8
    // shrinks on screen only) — neutralize it while measuring so the
    // page heights match the unzoomed print layout; print CSS forces
    // the same so no copy can overflow onto a clipped extra slip.
    const zoomed = [...el.querySelectorAll("*")].filter(
      (n) => n.style.zoom && n.style.zoom !== "1"
    );
    const zoomVals = zoomed.map((n) => n.style.zoom);
    zoomed.forEach((n) => (n.style.zoom = "1"));
    const copies = el.querySelectorAll(":scope > .receipt-copy");
    // +2mm safety tail; the container's vertical padding (2mm) lands on
    // the first (padding-top) and last (padding-bottom) pages only.
    const pad = 2;
    // Each copy's page is its own measured height (+2mm tail) so the
    // driver cuts where the content ends. The height never drops below
    // the roll width — a `size: 80mm 60mm` page is landscape and the
    // driver renders the copy rotated/horizontal instead of a
    // vertical slip.
    const mm = (px, extra = 0) =>
      Math.max((px * 25.4) / 96 + 2 + extra, paper).toFixed(1);
    if (!tag) {
      tag = document.createElement("style");
      tag.id = "receipt-page-style";
      document.head.appendChild(tag);
    }
    if (copies.length > 1) {
      tag.textContent =
        [...copies]
          .map((c, i) => {
            const extra =
              (i === 0 ? pad : 0) + (i === copies.length - 1 ? pad : 0);
            return `@page rcp-${i} { size: ${paper}mm ${mm(c.scrollHeight, extra)}mm; }`;
          })
          .join("\n") +
        // #pos-receipt itself still declares `page: receipt-80/58` —
        // the 297mm defaults in index.css. Any fragment of its own
        // (its vertical padding) would emit a blank 297mm slip before
        // and after the copies, so pin it to the first copy's page
        // and strip the vertical padding — the +pad extras above
        // carry the clearance instead.
        "\n#pos-receipt { page: rcp-0 !important; padding-top: 0 !important; padding-bottom: 0 !important; }";
      copies.forEach((c, i) => c.style.setProperty("page", `rcp-${i}`));
    } else {
      // Clear `page: rcp-i` names left on the copies by an earlier
      // multi-copy print — with no @page rcp-i defined they'd land on
      // the driver's default sheet (a long blank slip).
      copies.forEach((c) => c.style.removeProperty("page"));
      tag.textContent = `@page receipt-${paper} { size: ${paper}mm ${mm(el.scrollHeight)}mm; }`;
    }
    zoomed.forEach((n, i) => (n.style.zoom = zoomVals[i]));
    el.style.width = w;
    el.style.padding = p;
    el.style.height = h;
    window.print();
  }
  // window.print() lives inside the guard: with no #pos-receipt it
  // would print the whole app page (the print CSS hides nothing).
}

// Leaving or reloading the page drops the live printer link — warn
// while one is connected so the till doesn't lose its printer by
// accident. Browsers render their own generic confirm text (custom
// messages are ignored); pagehide then releases the transports.
window.addEventListener("beforeunload", (e) => {
  if (!printerConnected()) return;
  e.preventDefault();
  e.returnValue = "";
});
window.addEventListener("pagehide", disconnectPrinters);
