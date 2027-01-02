import {
  Banknote,
  Bike,
  Bluetooth,
  Building2,
  ChevronRight,
  Clock,
  CreditCard,
  KeyRound,
  LayoutGrid,
  MapPin,
  MessageSquare,
  Palette,
  Percent,
  PanelLeft,
  Printer,
  ReceiptText,
  Settings2,
  ShoppingBag,
  Smartphone,
  Store,
  Usb,
  Vault,
  Wallet,
  Wifi,
  X,
} from "lucide-react";
import { useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../lib/api";
import { SECTION_TREE } from "../lib/sections";
import {
  PAYMENT_DETAIL_FIELDS,
  POS_THEMES,
  posSettingsOf,
  RECEIPT_PAPERS,
  saveDevicePrinter,
} from "../lib/posSettings";
import {
  bluetoothSupported,
  pickBluetoothPrinter,
  pickUsbPrinter,
  testPrint,
  usbSupported,
} from "../lib/printer";
import { MOBILE_MODES, PAYMENT_MODES } from "./DrawingModal";
import CodePromptModal from "./CodePromptModal";
import { Button, Card, Input } from "./ui";

const inputCls =
  "w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 shadow-sm transition-all placeholder:text-slate-400 hover:border-slate-300 focus:border-indigo-500 focus:outline-none focus:ring-4 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:placeholder:text-slate-500 dark:hover:border-white/20 dark:focus:border-indigo-400";

const KIND_OPTIONS = [
  ["SALE", "Sale"],
  ["CREDIT", "Credit"],
  ["QUOTATION", "Quotation"],
  ["GIFT", "Gift"],
];

const CONNECTION_TYPES = [
  { id: "usb", label: "USB", icon: Usb, hint: "Default" },
  { id: "wifi", label: "Wi-Fi", icon: Wifi, hint: "Network" },
  { id: "bluetooth", label: "Bluetooth", icon: Bluetooth, hint: "Wireless" },
];

const hexId = (n) => Number(n).toString(16).padStart(4, "0");

const SECTIONS = [
  {
    id: "details",
    label: "Branch details",
    icon: Store,
    group: "Branch",
    description:
      "Identity shown on the point of sale and printed on receipts.",
  },
  {
    id: "company",
    label: "Company details",
    icon: Building2,
    group: "Branch",
    description:
      "Company letterhead printed on reports and documents.",
  },
  {
    id: "theme",
    label: "Theme",
    icon: Palette,
    group: "Branch",
    description:
      "Accent colour used across this branch's point of sale.",
  },
  {
    id: "time",
    label: "Clock & timezone",
    icon: Clock,
    group: "Branch",
    description: "The branch clock displayed on the POS banner.",
  },
  {
    id: "payments",
    label: "Payment methods",
    icon: Wallet,
    group: "Checkout",
    description:
      "Payment channels staff can record — checkout, receipts, till and the entry modals.",
  },
  {
    id: "pos",
    label: "Point of sale",
    icon: ShoppingBag,
    group: "Checkout",
    description:
      "Default items view, transaction type and print behaviour.",
  },
  {
    id: "tax",
    label: "Sales tax",
    icon: Percent,
    group: "Checkout",
    description:
      "Charge VAT on sales — receipts show the tax split of the total.",
  },
  {
    id: "till",
    label: "Till",
    icon: Vault,
    group: "Checkout",
    description:
      "The till session money moves through — or none at all.",
  },
  {
    id: "delivery",
    label: "Delivery",
    icon: Bike,
    group: "Checkout",
    description:
      "Order delivery at the till — a Google Maps key powers the address live search and the rider's journey estimate.",
  },
  {
    id: "printer",
    label: "Printer",
    icon: Printer,
    group: "Checkout",
    description:
      "Thermal printer connection, paper size and a test ticket.",
  },
  {
    id: "receipt",
    label: "Receipt",
    icon: ReceiptText,
    group: "Checkout",
    description:
      "The footer message and branch details printed on every receipt.",
  },
  {
    id: "sidebar",
    label: "Sidebar & cart",
    icon: PanelLeft,
    group: "Layout",
    description: "Sidebar links and cart behaviour on the point of sale.",
  },
  {
    id: "sections",
    label: "App sections",
    icon: LayoutGrid,
    group: "Layout",
    description:
      "Company-wide switches — hide the parts of the app the company doesn't use.",
  },
  {
    id: "apis",
    label: "API keys",
    icon: KeyRound,
    group: "System",
    description:
      "Third-party credentials — the SMS gateway, the payments provider and the Google Maps key. Company-wide; secrets are write-only.",
  },
];

const SECTION_GROUPS = ["Branch", "Checkout", "Layout", "System"];

// Payment/communication API providers offered on the API keys tab.
const SMS_PROVIDERS = [
  ["africastalking", "Africa's Talking"],
  ["twilio", "Twilio"],
  ["blessedtexts", "BlessedTexts"],
  ["other", "Other"],
];

const PAY_PROVIDERS = [
  ["daraja", "M-Pesa (Safaricom Daraja)"],
  ["other", "Other"],
];

// The form fields each API-keys card ships to the live check endpoint.
const API_TEST_FIELDS = {
  sms: [
    "sms_provider",
    "sms_username",
    "sms_api_key",
    "sms_sender_id",
    "sms_api_url",
  ],
  pay: [
    "pay_provider",
    "pay_environment",
    "pay_consumer_key",
    "pay_consumer_secret",
    "pay_shortcode",
    "pay_passkey",
    "pay_callback_url",
  ],
};

// Which connection card a settings key belongs to — used to drop a
// stale check result the moment its card's fields change.
const API_FIELD_CARD = (group, key) =>
  group === "maps"
    ? "maps"
    : key.startsWith("sms_")
      ? "sms"
      : key.startsWith("pay_")
        ? "pay"
        : null;

// The Connect button + inline verdict for one API-keys card.
function ConnectRow({ result, onTest }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <Button
        type="button"
        variant="secondary"
        size="sm"
        onClick={onTest}
        loading={result?.testing}
      >
        {!result?.testing && <Wifi className="h-4 w-4" />}
        Connect
      </Button>
      {result && !result.testing && result.detail && (
        <p
          className={`min-w-0 flex-1 text-xs font-semibold leading-relaxed ${
            result.ok
              ? "text-emerald-600 dark:text-emerald-400"
              : "text-rose-500 dark:text-rose-400"
          }`}
        >
          {result.ok
            ? `Connected — ${result.detail}${
                result.latency_ms != null ? ` (${result.latency_ms} ms)` : ""
              }`
            : `Connection failed${
                result.status ? ` (HTTP ${result.status})` : ""
              } — ${result.detail}`}
        </p>
      )}
    </div>
  );
}

function ToggleRow({ label, hint, checked, onChange }) {
  return (
    <label className="group flex cursor-pointer select-none items-center justify-between gap-4 rounded-xl border border-slate-200/80 px-4 py-3 transition-colors hover:border-slate-300 hover:bg-slate-50/70 dark:border-white/10 dark:hover:border-white/20 dark:hover:bg-white/[0.03]">
      <span className="min-w-0">
        <span className="block text-sm font-semibold">{label}</span>
        {hint && (
          <span className="mt-0.5 block text-xs text-slate-400 dark:text-slate-500">
            {hint}
          </span>
        )}
      </span>
      <input
        type="checkbox"
        checked={checked}
        onChange={onChange}
        className="sr-only"
      />
      <span className="inline-flex h-6.5 w-12 shrink-0 items-center rounded-full bg-slate-300 transition-colors duration-200 group-focus-within:ring-2 group-focus-within:ring-indigo-500 group-focus-within:ring-offset-2 group-has-checked:bg-gradient-to-r group-has-checked:from-indigo-600 group-has-checked:to-violet-600 group-has-checked:shadow-md group-has-checked:shadow-indigo-600/25 dark:bg-white/15 dark:group-focus-within:ring-offset-[#060a14]">
        <span className="ml-0.5 h-5.5 w-5.5 rounded-full bg-white shadow ring-1 ring-black/10 transition-transform duration-200 group-has-checked:translate-x-[22px]" />
      </span>
    </label>
  );
}

// One node of the feature tree — the switch itself plus, when it has
// children, a chevron that drops its sublink switches open.
function FeatureTreeRow({ node, cfg, setGroup }) {
  const [open, setOpen] = useState(false);
  const kids = node.children ?? [];
  const checked = cfg.sections?.[node.key] !== false;
  return (
    <div>
      <div className="flex items-start gap-1.5">
        {kids.length ? (
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            aria-label={`${open ? "Hide" : "Show"} ${node.label} sublinks`}
            aria-expanded={open}
            className="mt-3 flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-white/10 dark:hover:text-slate-300"
          >
            <ChevronRight
              className={`h-4 w-4 transition-transform ${open ? "rotate-90" : ""}`}
            />
          </button>
        ) : (
          <span className="mt-3 h-6 w-6 shrink-0" aria-hidden />
        )}
        <div className="min-w-0 flex-1">
          <ToggleRow
            label={node.label}
            hint={node.hint}
            checked={checked}
            onChange={() => setGroup("sections", node.key, !checked)}
          />
        </div>
      </div>
      {open && kids.length > 0 && (
        <div className="ml-3 mt-2 space-y-2 border-l-2 border-slate-100 pl-3 dark:border-white/10">
          {kids.map((k) => (
            <FeatureTreeRow
              key={k.key}
              node={k}
              cfg={cfg}
              setGroup={setGroup}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export default function PosSettingsModal({ branch, token, onClose, onSaved, defaults }) {
  // `defaults` = the global POS defaults object → the modal edits the
  // dashboard-level defaults every branch inherits until it saves
  // custom settings (no branch identity tab, staff JWT).
  const isDefaults = defaults != null;
  // `details` is per-branch (hidden in defaults mode); `company`,
  // `sections` and `apis` are company-global (hidden in branch mode so
  // a branch save can't pin a stale copy over the shared ones — the
  // API keys never belong on a till anyway).
  const sections = isDefaults
    ? SECTIONS.filter((s) => s.id !== "details")
    : SECTIONS.filter(
        (s) => s.id !== "company" && s.id !== "sections" && s.id !== "apis"
      );
  const [tab, setTab] = useState(isDefaults ? "theme" : "details");
  const [details, setDetails] = useState({
    name: branch?.name ?? "",
    location: branch?.location ?? "",
    email: branch?.email ?? "",
    contact: branch?.contact ?? "",
  });
  const [cfg, setCfg] = useState(() => {
    const c = posSettingsOf(isDefaults ? { settings: defaults } : branch);
    if (!isDefaults) {
      delete c.company;
      delete c.sections;
      delete c.apis;
    }
    return c;
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [pickMsg, setPickMsg] = useState(null);
  const [testing, setTesting] = useState(false);
  // Per-card live-check results on the API keys tab:
  // {sms|pay|maps: {testing?, ok, detail, status?, latency_ms?}}
  const [apiTests, setApiTests] = useState({});
  // The tax and till toggles are gated — flipping either asks for a
  // 6-digit code of an approved user before the change lands in the form.
  const [taxConfirm, setTaxConfirm] = useState(null);
  const [tillConfirm, setTillConfirm] = useState(null);

  const setGroup = (group, key, value) => {
    setCfg((c) => ({ ...c, [group]: { ...c[group], [key]: value } }));
    // Editing an API-keys field invalidates that card's last check.
    const card = API_FIELD_CARD(group, key);
    if (card) setApiTests((s) => ({ ...s, [card]: null }));
  };

  // Live connection check — the backend probes the provider with the
  // form values (masked saved secrets resolve server-side).
  const testConnection = async (kind) => {
    const fields = API_TEST_FIELDS[kind];
    const values = fields
      ? Object.fromEntries(fields.map((k) => [k, cfg.apis?.[k] ?? ""]))
      : { api_key: cfg.maps?.api_key ?? "" };
    setApiTests((s) => ({ ...s, [kind]: { testing: true } }));
    try {
      const data = await api("/branches/pos-defaults/api-test/", {
        method: "POST",
        body: { kind, values },
      });
      setApiTests((s) => ({ ...s, [kind]: data }));
    } catch (err) {
      setApiTests((s) => ({
        ...s,
        [kind]: {
          ok: false,
          detail: err.data?.detail || err.message,
          status: err.data?.status || err.status,
        },
      }));
    }
  };

  const toggleMethod = (m) =>
    setCfg((c) => ({
      ...c,
      payment_methods: c.payment_methods.includes(m)
        ? c.payment_methods.filter((x) => x !== m)
        : [...c.payment_methods, m],
    }));

  const toggleKind = (k) =>
    setCfg((c) => {
      const kinds = c.cart.kinds.includes(k)
        ? c.cart.kinds.filter((x) => x !== k)
        : [...c.cart.kinds, k];
      // A disabled type can't stay the checkout default.
      const pos = kinds.includes(c.pos.default_kind)
        ? c.pos
        : { ...c.pos, default_kind: kinds[0] ?? "SALE" };
      return { ...c, cart: { ...c.cart, kinds }, pos };
    });

  const setPayDetail = (mode, key, value) =>
    setCfg((c) => ({
      ...c,
      payment_details: {
        ...c.payment_details,
        [mode]: { ...c.payment_details?.[mode], [key]: value },
      },
    }));

  const setCopy = (key) =>
    setCfg((c) => ({
      ...c,
      receipt: {
        ...c.receipt,
        copies: {
          ...c.receipt.copies,
          [key]: !c.receipt.copies?.[key],
        },
      },
    }));

  const setPrinter = (conn, p) =>
    setCfg((c) => ({
      ...c,
      printer: {
        ...c.printer,
        printers: { ...c.printer.printers, [conn]: p },
      },
    }));

  const chooseDevice = async (conn) => {
    setPickMsg(null);
    try {
      const p =
        conn === "usb" ? await pickUsbPrinter() : await pickBluetoothPrinter();
      if (p) {
        setPrinter(conn, p);
        setPickMsg({
          ok: true,
          text: `${p.name} selected — save settings to keep it as this device's printer.`,
        });
      }
    } catch (err) {
      setPickMsg({ ok: false, text: err.message });
    }
  };

  const doTestPrint = async () => {
    setTesting(true);
    setPickMsg(null);
    try {
      const ok = await testPrint(cfg.printer, details);
      setPickMsg(
        ok
          ? { ok: true, text: "Test ticket sent to the printer." }
          : cfg.printer.paper === "a4"
            ? {
                ok: true,
                text: "A4 receipts always print through the system print dialog — pick A4 there.",
              }
            : {
                ok: false,
                text: "Printer not reachable — receipts will use the system print dialog.",
              }
      );
    } finally {
      setTesting(false);
    }
  };

  const save = async () => {
    if (!isDefaults && !branch?.id) {
      setError("Branch details are still loading — try again in a moment.");
      return;
    }
    if (cfg.payment_methods.length === 0) {
      setError("Keep at least one payment method enabled.");
      setTab("payments");
      return;
    }
    if (cfg.cart.kinds.length === 0) {
      setError("Keep at least one transaction type enabled.");
      setTab("sidebar");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      // Paired printers are device-local — the edited pick goes to
      // this till's local storage (per branch) and the settings payload
      // carries no device identities, so another till/branch can't
      // inherit it. In defaults mode the shared block is scrubbed too.
      const settingsOut = { ...cfg };
      if (isDefaults) {
        settingsOut.printer = { ...cfg.printer, printers: {} };
      } else {
        saveDevicePrinter(branch.id, cfg.printer);
        const stored = posSettingsOf({
          settings: branch?.settings,
        }).printer;
        settingsOut.printer = {
          ...cfg.printer,
          connection: stored.connection,
          printers: {},
        };
      }
      const updated = isDefaults
        ? await api("/branches/pos-defaults/", {
            method: "PATCH",
            body: { settings: settingsOut },
          })
        : await api(`/branches/${branch.id}/settings/`, {
            method: "PATCH",
            token,
            body: { ...details, settings: settingsOut },
          });
      onSaved?.(updated);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const field = (key, label, opts = {}) => (
    <Input
      label={label}
      value={details[key]}
      onChange={(e) => setDetails((d) => ({ ...d, [key]: e.target.value }))}
      autoComplete="off"
      {...opts}
    />
  );

  const printerPicker = () => {
    const conn = cfg.printer.connection;
    const saved = cfg.printer.printers[conn];
    if (conn === "wifi") {
      return (
        <div className="space-y-3">
          <div className="grid gap-4 sm:grid-cols-2">
            <Input
              label="Printer name"
              value={saved?.name ?? ""}
              onChange={(e) =>
                setPrinter("wifi", {
                  ...saved,
                  name: e.target.value,
                })
              }
              placeholder="e.g. Kitchen printer"
              autoComplete="off"
            />
            <Input
              label="IP address / host"
              value={saved?.address ?? ""}
              onChange={(e) =>
                setPrinter("wifi", {
                  ...saved,
                  name: saved?.name ?? "",
                  address: e.target.value,
                })
              }
              placeholder="e.g. 192.168.1.50"
              autoComplete="off"
            />
          </div>
          <p className="text-xs text-slate-400">
            Browsers can't send jobs to network printers directly — receipts
            print through this device's print dialog, where this printer
            should be chosen.
          </p>
        </div>
      );
    }
    const canPick = conn === "usb" ? usbSupported() : bluetoothSupported();
    if (saved?.name) {
      return (
        <div className="flex items-center gap-3 rounded-xl border border-emerald-200 bg-emerald-50/60 p-3.5 dark:border-emerald-500/30 dark:bg-emerald-500/10">
          <Printer className="h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold">{saved.name}</p>
            <p className="truncate text-xs text-slate-400">
              {conn === "usb"
                ? `USB · ${hexId(saved.vendorId)}:${hexId(saved.productId)}`
                : "Bluetooth · paired on this device"}
            </p>
          </div>
          <Button
            variant="secondary"
            onClick={() => chooseDevice(conn)}
            disabled={!canPick}
          >
            Change
          </Button>
          <button
            type="button"
            onClick={() => setPrinter(conn, null)}
            className="text-xs font-semibold text-slate-400 hover:text-rose-500"
          >
            Clear
          </button>
        </div>
      );
    }
    return (
      <div className="rounded-xl border border-dashed border-slate-300 p-4 text-center dark:border-white/15">
        <p className="text-xs text-slate-400">
          {conn === "usb"
            ? "Pick the USB receipt printer for this device."
            : "Pair and pick the Bluetooth printer for this device."}
        </p>
        <Button
          variant="secondary"
          className="mt-3"
          onClick={() => chooseDevice(conn)}
          disabled={!canPick}
        >
          Select {conn === "usb" ? "USB" : "Bluetooth"} printer
        </Button>
        {!canPick && (
          <p className="mt-2 text-xs font-semibold text-amber-600 dark:text-amber-400">
            {conn === "usb" ? "USB" : "Bluetooth"} printer selection needs a
            Chrome-based browser.
          </p>
        )}
      </div>
    );
  };

  const active = sections.find((s) => s.id === tab);

  return createPortal(
    <div className="fixed inset-x-0 top-0 z-[60] flex h-dvh items-center justify-center p-4">
      <div
        className="absolute inset-0 bg-slate-950/60 backdrop-blur-sm"
        onClick={onClose}
      />
      <div className="relative w-full max-w-5xl animate-menu-pop">
        <Card className="flex h-[92dvh] max-h-[820px] flex-col overflow-hidden">
          {/* header */}
          <div className="flex items-center justify-between border-b border-slate-200/80 px-4 py-4 sm:px-6 dark:border-white/5">
            <div className="flex min-w-0 items-center gap-3.5">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-600 to-violet-600 text-white shadow-md shadow-indigo-600/25">
                <Settings2 className="h-5.5 w-5.5" />
              </span>
              <div className="min-w-0">
                <h3 className="truncate font-display text-lg font-bold">
                  {isDefaults
                    ? "Default POS Settings"
                    : "Point of Sale Settings"}
                </h3>
                <p className="truncate text-xs text-slate-400">
                  {isDefaults
                    ? "Every branch starts with these — until it saves custom settings"
                    : `${branch?.name ?? "Branch"} · saved for everyone using this branch`}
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

          {/* body */}
          <div className="flex min-h-0 flex-1">
            {/* section nav */}
            <nav className="scroll-slim w-14 shrink-0 space-y-5 overflow-y-auto border-r border-slate-200/80 bg-slate-50/60 p-2 sm:w-60 sm:p-3.5 dark:border-white/5 dark:bg-white/[0.02]">
              {SECTION_GROUPS.map((g) => {
                const items = sections.filter((s) => s.group === g);
                if (!items.length) return null;
                return (
                <div key={g}>
                  <p className="hidden px-3 pb-1.5 text-[10px] font-bold uppercase tracking-[0.15em] text-slate-400 sm:block dark:text-slate-500">
                    {g}
                  </p>
                  <div className="space-y-1">
                    {items.map(({ id, label, icon: Icon }) => (
                        <button
                          key={id}
                          type="button"
                          onClick={() => setTab(id)}
                          title={label}
                          className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-sm font-medium transition-colors ${
                            tab === id
                              ? "bg-gradient-to-r from-indigo-600 to-violet-600 text-white shadow-md shadow-indigo-600/25"
                              : "text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/5 dark:hover:text-slate-200"
                          }`}
                        >
                          <Icon className="h-4 w-4 shrink-0" />
                          <span className="hidden truncate sm:inline">
                            {label}
                          </span>
                        </button>
                      )
                    )}
                  </div>
                </div>
                );
              })}
            </nav>

            {/* section body */}
            <div className="scroll-slim min-w-0 flex-1 overflow-y-auto p-4 sm:p-6">
              <div className="mb-5 border-b border-slate-100 pb-4 dark:border-white/5">
                <h4 className="font-display text-base font-bold">
                  {active.label}
                </h4>
                <p className="mt-0.5 text-xs leading-relaxed text-slate-400">
                  {active.description}
                </p>
              </div>
              <div className="space-y-4">
                {tab === "details" && (
                  <div className="grid gap-4 sm:grid-cols-2">
                    {field("name", "Branch name")}
                    {field("location", "Location")}
                    {field("email", "Email", { type: "email" })}
                    {field("contact", "Contact")}
                  </div>
              )}

              {tab === "company" && (
                <>
                  <div className="grid gap-4 sm:grid-cols-2">
                    {[
                      ["name", "Company name"],
                      ["tagline", "Tagline"],
                      ["address", "Address / location"],
                      ["phone", "Phone"],
                      ["email", "Email"],
                      ["kra_pin", "KRA PIN"],
                      ["website", "Website"],
                    ].map(([key, label]) => (
                      <Input
                        key={key}
                        label={label}
                        value={cfg.company?.[key] ?? ""}
                        onChange={(e) =>
                          setCfg((c) => ({
                            ...c,
                            company: {
                              ...c.company,
                              [key]: e.target.value,
                            },
                          }))
                        }
                        autoComplete="off"
                      />
                    ))}
                  </div>
                  <p className="text-xs leading-relaxed text-slate-400">
                    Shown on the letterhead strip of every generated PDF
                    report — leave a field empty to hide it there.
                  </p>
                </>
              )}

              {tab === "theme" && (
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                    {Object.entries(POS_THEMES).map(([key, t]) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setCfg((c) => ({ ...c, theme: key }))}
                        className={`flex items-center gap-3 rounded-xl border p-3 text-left transition-all ${
                          cfg.theme === key
                            ? "border-indigo-500 ring-2 ring-indigo-500/20 dark:border-indigo-400"
                            : "border-slate-200 hover:border-slate-300 dark:border-white/10 dark:hover:border-white/20"
                        }`}
                      >
                        <span
                          className={`h-9 w-9 shrink-0 rounded-lg bg-gradient-to-br ${t.grad}`}
                        />
                        <span className="text-sm font-semibold">
                          {t.label}
                        </span>
                      </button>
                    ))}
                  </div>
              )}

              {tab === "time" && (
                <>
                  <ToggleRow
                    label="Show clock"
                    hint="Display the branch's current time on the point of sale."
                    checked={cfg.time.show_clock}
                    onChange={() =>
                      setGroup("time", "show_clock", !cfg.time.show_clock)
                    }
                  />
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <label className="block text-sm font-semibold text-slate-700 dark:text-slate-300">
                        Clock format
                      </label>
                      <select
                        value={cfg.time.format}
                        onChange={(e) =>
                          setGroup("time", "format", e.target.value)
                        }
                        className={inputCls}
                      >
                        <option value="12h">12-hour (2:30 PM)</option>
                        <option value="24h">24-hour (14:30)</option>
                      </select>
                    </div>
                    <Input
                      label="UTC offset (hours)"
                      type="number"
                      min="-12"
                      max="14"
                      step="0.5"
                      placeholder="e.g. 3"
                      value={cfg.time.utc_offset}
                      onChange={(e) =>
                        setGroup("time", "utc_offset", e.target.value)
                      }
                      hint="Leave empty to use this device's time."
                    />
                  </div>
                </>
              )}

              {tab === "payments" && (
                <>
                  <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                    {PAYMENT_MODES.map(([m, label]) => {
                      const on = cfg.payment_methods.includes(m);
                      const ModeIcon = MOBILE_MODES.has(m)
                        ? Smartphone
                        : m === "VISA"
                          ? CreditCard
                          : Banknote;
                      return (
                        <button
                          key={m}
                          type="button"
                          onClick={() => toggleMethod(m)}
                          className={`flex items-center gap-3 rounded-xl border p-3.5 text-left transition-all ${
                            on
                              ? "border-indigo-500 bg-indigo-50 ring-2 ring-indigo-500/20 dark:border-indigo-400 dark:bg-indigo-500/10"
                              : "border-slate-200 text-slate-500 hover:border-slate-300 dark:border-white/10 dark:hover:border-white/20"
                          }`}
                        >
                          <ModeIcon
                            className={`h-4.5 w-4.5 shrink-0 ${
                              on
                                ? "text-indigo-600 dark:text-indigo-400"
                                : "text-slate-400"
                            }`}
                          />
                          <span
                            className={`text-sm font-semibold ${
                              on ? "" : "text-slate-500 dark:text-slate-400"
                            }`}
                          >
                            {label}
                          </span>
                          <span
                            className={`ml-auto text-xs font-bold uppercase ${
                              on
                                ? "text-indigo-600 dark:text-indigo-400"
                                : "text-slate-400"
                            }`}
                          >
                            {on ? "On" : "Off"}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  {PAYMENT_MODES.some(
                    ([m]) =>
                      cfg.payment_methods.includes(m) &&
                      PAYMENT_DETAIL_FIELDS[m]
                  ) && (
                    <div className="space-y-3 rounded-xl border border-slate-200/80 p-4 dark:border-white/10">
                      <p className="text-xs text-slate-400">
                        Pay-through details — shown to staff when recording a
                        payment so they can tell the customer where to send
                        the money.
                      </p>
                      {PAYMENT_MODES.map(
                        ([m, label]) =>
                          cfg.payment_methods.includes(m) &&
                          PAYMENT_DETAIL_FIELDS[m] && (
                            <div key={m} className="space-y-2">
                              <p className="text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                                {label}
                              </p>
                              <div className="grid gap-3 sm:grid-cols-2">
                                {PAYMENT_DETAIL_FIELDS[m].map((f) => (
                                  <Input
                                    key={f.key}
                                    label={f.label}
                                    value={
                                      cfg.payment_details?.[m]?.[f.key] ??
                                      ""
                                    }
                                    onChange={(e) =>
                                      setPayDetail(
                                        m,
                                        f.key,
                                        e.target.value
                                      )
                                    }
                                    autoComplete="off"
                                  />
                                ))}
                              </div>
                            </div>
                          )
                      )}
                    </div>
                  )}
                </>
              )}

              {tab === "pos" && (
                <>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <label className="block text-sm font-semibold text-slate-700 dark:text-slate-300">
                        Default items view
                      </label>
                      <select
                        value={cfg.pos.default_view}
                        onChange={(e) =>
                          setGroup("pos", "default_view", e.target.value)
                        }
                        className={inputCls}
                      >
                        <option value="cards">Cards — block</option>
                        <option value="horizontal">Cards — horizontal</option>
                        <option value="list">List</option>
                        <option value="split">List — split</option>
                      </select>
                    </div>
                    <div className="space-y-1.5">
                      <label className="block text-sm font-semibold text-slate-700 dark:text-slate-300">
                        Default transaction type
                      </label>
                      <select
                        value={cfg.pos.default_kind}
                        onChange={(e) =>
                          setGroup("pos", "default_kind", e.target.value)
                        }
                        className={inputCls}
                      >
                        {KIND_OPTIONS.filter(([v]) =>
                          cfg.cart.kinds.includes(v)
                        ).map(([v, label]) => (
                          <option key={v} value={v}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <ToggleRow
                    label="Auto-print receipt"
                    hint="Print automatically after each completed transaction."
                    checked={cfg.pos.auto_print}
                    onChange={() =>
                      setGroup("pos", "auto_print", !cfg.pos.auto_print)
                    }
                  />
                  <ToggleRow
                    label="Item discounts"
                    hint="Let staff lower an item's selling price at checkout — the cart price becomes editable."
                    checked={!!cfg.pos.discounts}
                    onChange={() =>
                      setGroup("pos", "discounts", !cfg.pos.discounts)
                    }
                  />
                </>
              )}

              {tab === "tax" && (
                <>
                  <ToggleRow
                    label="Charge tax on sales"
                    hint="Mark receipts as tax-charged — the taxable and VAT amounts are printed under the total."
                    checked={cfg.tax.enabled}
                    onChange={() => setTaxConfirm(!cfg.tax.enabled)}
                  />
                  {cfg.tax.enabled && (
                    <div className="space-y-1.5">
                      <label className="block text-sm font-semibold text-slate-700 dark:text-slate-300">
                        Tax rate (%)
                      </label>
                      <input
                        type="number"
                        min="0"
                        max="100"
                        step="0.01"
                        value={cfg.tax.rate}
                        onChange={(e) =>
                          setGroup(
                            "tax",
                            "rate",
                            Number(e.target.value) || 0
                          )
                        }
                        className={inputCls}
                      />
                      <p className="text-xs text-slate-400 dark:text-slate-500">
                        Prices are tax-inclusive — a {cfg.tax.rate || 0}%
                        rate splits each total into taxable amount + VAT.
                      </p>
                    </div>
                  )}
                </>
              )}

              {tab === "till" && (
                <>
                  <ToggleRow
                    label="Use till sessions"
                    hint="Money only moves while a till is open — payments, receipt confirmations and expenses wait for one. Switch it off to sell and confirm receipts without opening a till."
                    checked={cfg.till.enabled}
                    onChange={() => setTillConfirm(!cfg.till.enabled)}
                  />
                  {!cfg.till.enabled && (
                    <p className="rounded-xl border border-amber-200 bg-amber-50/60 px-4 py-3 text-xs leading-relaxed text-amber-700 dark:border-amber-500/20 dark:bg-amber-500/5 dark:text-amber-300">
                      With till sessions off, money in and out is no longer
                      counted against a till — the accounts till report
                      won't break the day down for this branch.
                    </p>
                  )}
                </>
              )}

              {tab === "delivery" && (
                <>
                  <ToggleRow
                    label="Order delivery"
                    hint="Dispatch orders to riders from the till — the Deliver tick shows at checkout and runs appear on the Deliveries board and rider portal."
                    checked={cfg.delivery.enabled}
                    onChange={() =>
                      setGroup("delivery", "enabled", !cfg.delivery.enabled)
                    }
                  />
                  {cfg.delivery.enabled ? (
                    <div className="space-y-1.5">
                      <label className="block text-sm font-semibold text-slate-700 dark:text-slate-300">
                        Google Maps API key
                      </label>
                      <input
                        value={cfg.maps?.api_key ?? ""}
                        onChange={(e) =>
                          setGroup("maps", "api_key", e.target.value.trim())
                        }
                        placeholder="AIza…"
                        autoComplete="off"
                        className={inputCls}
                      />
                      <p className="text-xs text-slate-400 dark:text-slate-500">
                        Needs Places API + Directions API enabled. The till's
                        Deliver tick live-searches addresses and stores the
                        pin; the rider portal uses it for the journey ETA.
                      </p>
                    </div>
                  ) : (
                    <p className="rounded-xl border border-amber-200 bg-amber-50/60 px-4 py-3 text-xs leading-relaxed text-amber-700 dark:border-amber-500/20 dark:bg-amber-500/5 dark:text-amber-300">
                      With delivery off, the till's Deliver tick is hidden,
                      new deliveries can't be created, and this branch no
                      longer appears on the Deliveries board or in the
                      rider portal.
                    </p>
                  )}
                </>
              )}

              {tab === "printer" && (
                <>
                  {/* Paper width stands alone — it sizes every printed
                      receipt whether it goes to a paired thermal printer
                      or through the system print dialog (incl. A4). */}
                  <div className="grid items-end gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <label className="block text-sm font-semibold text-slate-700 dark:text-slate-300">
                        Paper width
                      </label>
                      <select
                        value={cfg.printer.paper}
                        onChange={(e) =>
                          setGroup("printer", "paper", e.target.value)
                        }
                        className={inputCls}
                      >
                        {RECEIPT_PAPERS.map(([v, label]) => (
                          <option key={v} value={v}>
                            {label}
                          </option>
                        ))}
                      </select>
                      <p className="text-[11px] text-slate-400">
                        {cfg.printer.paper === "a4"
                          ? "Receipts lay out as an A4 document and print through the system dialog."
                          : "Receipt details are laid out to fit this roll width."}
                      </p>
                    </div>
                    <Button
                      variant="secondary"
                      onClick={doTestPrint}
                      loading={testing}
                    >
                      {testing ? "Printing…" : "Print test ticket"}
                    </Button>
                  </div>
                  <ToggleRow
                    label="Connect to printer"
                    hint="Send receipts straight to a thermal printer — anything not reachable falls back to the print dialog."
                    checked={cfg.printer.enabled}
                    onChange={() =>
                      setGroup("printer", "enabled", !cfg.printer.enabled)
                    }
                  />
                  {cfg.printer.enabled && (
                    <>
                      <p className="pt-1 text-xs font-bold uppercase tracking-wide text-slate-400">
                        Connection type
                      </p>
                      <div className="grid gap-2.5 sm:grid-cols-3">
                        {CONNECTION_TYPES.map(({ id, label, icon: Icon, hint }) => {
                          const on = cfg.printer.connection === id;
                          return (
                            <button
                              key={id}
                              type="button"
                              onClick={() =>
                                setGroup("printer", "connection", id)
                              }
                              className={`flex flex-col items-center gap-1 rounded-xl border p-3.5 text-center transition-all ${
                                on
                                  ? "border-indigo-500 bg-indigo-50 ring-2 ring-indigo-500/20 dark:border-indigo-400 dark:bg-indigo-500/10"
                                  : "border-slate-200 text-slate-500 hover:border-slate-300 dark:border-white/10 dark:hover:border-white/20"
                              }`}
                            >
                              <Icon
                                className={`h-5 w-5 ${
                                  on
                                    ? "text-indigo-600 dark:text-indigo-400"
                                    : "text-slate-400"
                                }`}
                              />
                              <span className="text-sm font-semibold">
                                {label}
                              </span>
                              <span className="text-[10px] font-bold uppercase tracking-wide text-slate-400">
                                {hint}
                              </span>
                            </button>
                          );
                        })}
                      </div>

                      <p className="pt-2 text-xs font-bold uppercase tracking-wide text-slate-400">
                        Default printer
                      </p>
                      {isDefaults ? (
                        <p className="rounded-xl border border-dashed border-slate-300 p-4 text-xs text-slate-400 dark:border-white/15">
                          Printers are paired per device on each branch's
                          point of sale — the shared default only sets the
                          connection type, so one till's printer can never
                          appear on another.
                        </p>
                      ) : (
                        <>
                          {printerPicker()}
                          <p className="mt-1.5 text-[11px] text-slate-400">
                            Paired on this device only — other tills and
                            branches pair their own printer.
                          </p>
                        </>
                      )}
                      {pickMsg && (
                        <p
                          className={`text-xs font-semibold ${
                            pickMsg.ok
                              ? "text-emerald-600 dark:text-emerald-400"
                              : "text-amber-600 dark:text-amber-400"
                          }`}
                        >
                          {pickMsg.text}
                        </p>
                      )}

                      <ToggleRow
                        label="Auto-connect"
                        hint="Reconnect the default printer when the point of sale opens."
                        checked={cfg.printer.auto_connect}
                        onChange={() =>
                          setGroup(
                            "printer",
                            "auto_connect",
                            !cfg.printer.auto_connect
                          )
                        }
                      />
                      <ToggleRow
                        label="Auto-print receipts"
                        hint="Print automatically after each completed transaction."
                        checked={cfg.pos.auto_print}
                        onChange={() =>
                          setGroup("pos", "auto_print", !cfg.pos.auto_print)
                        }
                      />
                    </>
                  )}
                </>
              )}

              {tab === "receipt" && (
                <>
                  <Input
                    label="Receipt footer message"
                    value={cfg.receipt.footer}
                    onChange={(e) =>
                      setGroup("receipt", "footer", e.target.value)
                    }
                    placeholder="Thank you!"
                    hint="Printed at the bottom of every receipt."
                  />
                  <div className="space-y-2.5">
                    <ToggleRow
                      label="Show location"
                      checked={cfg.receipt.show_location}
                      onChange={() =>
                        setGroup(
                          "receipt",
                          "show_location",
                          !cfg.receipt.show_location
                        )
                      }
                    />
                    <ToggleRow
                      label="Show contact"
                      checked={cfg.receipt.show_contact}
                      onChange={() =>
                        setGroup(
                          "receipt",
                          "show_contact",
                          !cfg.receipt.show_contact
                        )
                      }
                    />
                    <ToggleRow
                      label="Show email"
                      checked={cfg.receipt.show_email}
                      onChange={() =>
                        setGroup("receipt", "show_email", !cfg.receipt.show_email)
                      }
                    />
                    <ToggleRow
                      label="Show “Served by”"
                      checked={cfg.receipt.show_served_by}
                      onChange={() =>
                        setGroup(
                          "receipt",
                          "show_served_by",
                          !cfg.receipt.show_served_by
                        )
                      }
                    />
                    <ToggleRow
                      label="Show payment methods"
                      hint="Lists the activated payment channels and their pay-to details (till, paybill, phone) so clients know how to pay."
                      checked={cfg.receipt.show_payment_methods !== false}
                      onChange={() =>
                        setGroup(
                          "receipt",
                          "show_payment_methods",
                          cfg.receipt.show_payment_methods === false
                        )
                      }
                    />
                  </div>
                  <p className="pt-2 text-xs font-bold uppercase tracking-wide text-slate-400">
                    Copies to print
                  </p>
                  <div className="space-y-2.5">
                    <ToggleRow
                      label="Customer receipt"
                      hint="The full receipt handed to the customer."
                      checked={cfg.receipt.copies?.customer !== false}
                      onChange={() => setCopy("customer")}
                    />
                    <ToggleRow
                      label="Cashier receipt"
                      hint="An extra full copy kept at the till."
                      checked={Boolean(cfg.receipt.copies?.cashier)}
                      onChange={() => setCopy("cashier")}
                    />
                    <ToggleRow
                      label="Staff receipt"
                      hint="A smaller items-only copy — no amounts."
                      checked={Boolean(cfg.receipt.copies?.staff)}
                      onChange={() => setCopy("staff")}
                    />
                  </div>
                  <p className="pt-2 text-xs font-bold uppercase tracking-wide text-slate-400">
                    QR code
                  </p>
                  <div className="space-y-2.5">
                    <ToggleRow
                      label="Show QR code"
                      hint="Prints a QR code on the receipt that opens your website."
                      checked={Boolean(cfg.receipt.qr_enabled)}
                      onChange={() =>
                        setGroup(
                          "receipt",
                          "qr_enabled",
                          !cfg.receipt.qr_enabled
                        )
                      }
                    />
                  </div>
                  {cfg.receipt.qr_enabled && (
                    <Input
                      label="Website address"
                      value={cfg.receipt.website}
                      onChange={(e) =>
                        setGroup("receipt", "website", e.target.value)
                      }
                      placeholder="https://www.example.com"
                      hint="The page the QR code opens."
                      autoComplete="off"
                    />
                  )}
                  <p className="pt-2 text-xs font-bold uppercase tracking-wide text-slate-400">
                    Verification barcode
                  </p>
                  <div className="space-y-2.5">
                    <ToggleRow
                      label="Verification barcode"
                      hint="Prints an encrypted barcode (receipt no, date & time, served by) — scan it on the Receipts page to confirm the receipt."
                      checked={Boolean(cfg.receipt.barcode_enabled)}
                      onChange={() =>
                        setGroup(
                          "receipt",
                          "barcode_enabled",
                          !cfg.receipt.barcode_enabled
                        )
                      }
                    />
                  </div>
                </>
              )}

              {tab === "sidebar" && (
                <>
                  <p className="text-xs font-bold uppercase tracking-wide text-slate-400">
                    Sidebar links
                  </p>
                  <div className="space-y-2.5">
                    <ToggleRow
                      label="“My Branches” link"
                      hint="Show the link back to the branch list."
                      checked={cfg.nav.my_branches}
                      onChange={() =>
                        setGroup("nav", "my_branches", !cfg.nav.my_branches)
                      }
                    />
                    <ToggleRow
                      label="“Receipts” link"
                      hint="Show the receipts history link."
                      checked={cfg.nav.receipts}
                      onChange={() =>
                        setGroup("nav", "receipts", !cfg.nav.receipts)
                      }
                    />
                    <ToggleRow
                      label="“Register Expense” link"
                      hint="Show the branch expense entry link — each entry is signed with an employee's code."
                      checked={cfg.nav.expense}
                      onChange={() =>
                        setGroup("nav", "expense", !cfg.nav.expense)
                      }
                    />
                    <ToggleRow
                      label="“Stock” link"
                      hint="Show the stock activity link — stock in/out, trades & branch transfers."
                      checked={cfg.nav.stock}
                      onChange={() =>
                        setGroup("nav", "stock", !cfg.nav.stock)
                      }
                    />
                  </div>
                  <p className="pt-2 text-xs font-bold uppercase tracking-wide text-slate-400">
                    Cart
                  </p>
                  <div className="space-y-2.5">
                    <ToggleRow
                      label="Show stock counts"
                      hint="Display remaining stock next to each item."
                      checked={cfg.cart.show_stock}
                      onChange={() =>
                        setGroup("cart", "show_stock", !cfg.cart.show_stock)
                      }
                    />
                    <ToggleRow
                      label="Confirm before clearing cart"
                      hint="Ask before removing all items from the cart."
                      checked={cfg.cart.confirm_clear}
                      onChange={() =>
                        setGroup(
                          "cart",
                          "confirm_clear",
                          !cfg.cart.confirm_clear
                        )
                      }
                    />
                  </div>
                  <p className="pt-2 text-xs font-bold uppercase tracking-wide text-slate-400">
                    Checkout steps
                  </p>
                  <div className="space-y-2.5">
                    <ToggleRow
                      label="“Add payment” option"
                      hint="Let the cashier record how the client paid — an authorised employee's code is still required."
                      checked={cfg.cart.show_payment}
                      onChange={() =>
                        setGroup(
                          "cart",
                          "show_payment",
                          !cfg.cart.show_payment
                        )
                      }
                    />
                    <ToggleRow
                      label="Client details"
                      hint="Ask for the client's name & phone — always shown for Credit, Quotation and Gift."
                      checked={cfg.cart.show_client}
                      onChange={() =>
                        setGroup("cart", "show_client", !cfg.cart.show_client)
                      }
                    />
                  </div>
                  <p className="pt-2 text-xs font-bold uppercase tracking-wide text-slate-400">
                    Transaction types
                  </p>
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                    {KIND_OPTIONS.map(([v, label]) => {
                      const on = cfg.cart.kinds.includes(v);
                      return (
                        <button
                          key={v}
                          type="button"
                          onClick={() => toggleKind(v)}
                          className={`flex flex-col items-center gap-0.5 rounded-xl border p-3 text-center transition-all ${
                            on
                              ? "border-indigo-500 bg-indigo-50 ring-2 ring-indigo-500/20 dark:border-indigo-400 dark:bg-indigo-500/10"
                              : "border-slate-200 text-slate-500 hover:border-slate-300 dark:border-white/10 dark:hover:border-white/20"
                          }`}
                        >
                          <span
                            className={`text-sm font-semibold ${
                              on ? "" : "text-slate-500 dark:text-slate-400"
                            }`}
                          >
                            {label}
                          </span>
                          <span
                            className={`text-[10px] font-bold uppercase ${
                              on
                                ? "text-indigo-600 dark:text-indigo-400"
                                : "text-slate-400"
                            }`}
                          >
                            {on ? "On" : "Off"}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </>
              )}

              {tab === "sections" && (
                <>
                  <p className="text-xs font-bold uppercase tracking-wide text-slate-400">
                    Company features
                  </p>
                  <div className="space-y-2.5">
                    {SECTION_TREE.map((node) => (
                      <FeatureTreeRow
                        key={node.key}
                        node={node}
                        cfg={cfg}
                        setGroup={setGroup}
                      />
                    ))}
                  </div>
                  <p className="text-xs leading-relaxed text-slate-400">
                    A switched-off feature disappears from every role's
                    menu and its pages bounce to the nearest enabled
                    section — expand a row to switch its sublinks off
                    individually. The data is kept and everything comes
                    back when it is switched on again.
                  </p>
                </>
              )}

              {tab === "apis" && (
                <>
                  {/* Communication API */}
                  <div className="space-y-3">
                    <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-slate-400">
                      <MessageSquare className="h-3.5 w-3.5" />
                      Communication API
                    </p>
                    <div className="grid gap-4 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <label className="block text-sm font-semibold text-slate-700 dark:text-slate-300">
                          Provider
                        </label>
                        <select
                          value={cfg.apis?.sms_provider ?? ""}
                          onChange={(e) =>
                            setGroup("apis", "sms_provider", e.target.value)
                          }
                          className={inputCls}
                        >
                          <option value="">Not configured</option>
                          {SMS_PROVIDERS.map(([v, label]) => (
                            <option key={v} value={v}>
                              {label}
                            </option>
                          ))}
                        </select>
                      </div>
                      <Input
                        label="Username / account SID"
                        value={cfg.apis?.sms_username ?? ""}
                        onChange={(e) =>
                          setGroup("apis", "sms_username", e.target.value)
                        }
                        placeholder="e.g. sandbox / AC…"
                        autoComplete="off"
                      />
                      <Input
                        label="API key / auth token"
                        type="password"
                        value={cfg.apis?.sms_api_key ?? ""}
                        onChange={(e) =>
                          setGroup("apis", "sms_api_key", e.target.value)
                        }
                        placeholder="••••••••"
                        autoComplete="new-password"
                        hint="Write-only — a saved key shows masked; type a new one to rotate."
                      />
                      <Input
                        label="Sender ID / from number"
                        value={cfg.apis?.sms_sender_id ?? ""}
                        onChange={(e) =>
                          setGroup("apis", "sms_sender_id", e.target.value)
                        }
                        placeholder="e.g. MYCOMPANY"
                        autoComplete="off"
                      />
                      {(cfg.apis?.sms_provider ?? "") === "other" && (
                        <Input
                          label="Endpoint URL"
                          type="url"
                          value={cfg.apis?.sms_api_url ?? ""}
                          onChange={(e) =>
                            setGroup("apis", "sms_api_url", e.target.value)
                          }
                          placeholder="https://sms.example.com/send"
                          autoComplete="off"
                          hint="POST {to, from, message} with a Bearer key — required for a custom gateway."
                        />
                      )}
                    </div>
                    <p className="text-xs leading-relaxed text-slate-400">
                      The SMS gateway for client and staff notifications —
                      receipts, delivery updates and payment alerts.
                    </p>
                    <ConnectRow
                      result={apiTests.sms}
                      onTest={() => testConnection("sms")}
                    />
                  </div>

                  {/* Payments API */}
                  <div className="space-y-3 border-t border-slate-100 pt-4 dark:border-white/5">
                    <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-slate-400">
                      <CreditCard className="h-3.5 w-3.5" />
                      Payments API
                    </p>
                    <div className="grid gap-4 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <label className="block text-sm font-semibold text-slate-700 dark:text-slate-300">
                          Provider
                        </label>
                        <select
                          value={cfg.apis?.pay_provider ?? ""}
                          onChange={(e) =>
                            setGroup("apis", "pay_provider", e.target.value)
                          }
                          className={inputCls}
                        >
                          <option value="">Not configured</option>
                          {PAY_PROVIDERS.map(([v, label]) => (
                            <option key={v} value={v}>
                              {label}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="space-y-1.5">
                        <label className="block text-sm font-semibold text-slate-700 dark:text-slate-300">
                          Environment
                        </label>
                        <select
                          value={cfg.apis?.pay_environment ?? "sandbox"}
                          onChange={(e) =>
                            setGroup("apis", "pay_environment", e.target.value)
                          }
                          className={inputCls}
                        >
                          <option value="sandbox">Sandbox</option>
                          <option value="production">Production</option>
                        </select>
                      </div>
                      <Input
                        label="Consumer key"
                        value={cfg.apis?.pay_consumer_key ?? ""}
                        onChange={(e) =>
                          setGroup("apis", "pay_consumer_key", e.target.value)
                        }
                        placeholder="From the Daraja app"
                        autoComplete="off"
                      />
                      <Input
                        label="Consumer secret"
                        type="password"
                        value={cfg.apis?.pay_consumer_secret ?? ""}
                        onChange={(e) =>
                          setGroup("apis", "pay_consumer_secret", e.target.value)
                        }
                        placeholder="••••••••"
                        autoComplete="new-password"
                        hint="Write-only — a saved secret shows masked; type a new one to rotate."
                      />
                      <Input
                        label="Business shortcode"
                        value={cfg.apis?.pay_shortcode ?? ""}
                        onChange={(e) =>
                          setGroup("apis", "pay_shortcode", e.target.value)
                        }
                        placeholder="e.g. 174379"
                        autoComplete="off"
                      />
                      <Input
                        label="Passkey"
                        type="password"
                        value={cfg.apis?.pay_passkey ?? ""}
                        onChange={(e) =>
                          setGroup("apis", "pay_passkey", e.target.value)
                        }
                        placeholder="••••••••"
                        autoComplete="new-password"
                        hint="Write-only — the Lipa Na M-Pesa passkey for STK push."
                      />
                      <Input
                        label="Callback URL"
                        value={cfg.apis?.pay_callback_url ?? ""}
                        onChange={(e) =>
                          setGroup("apis", "pay_callback_url", e.target.value)
                        }
                        placeholder="https://…"
                        autoComplete="off"
                        className="sm:col-span-2"
                        hint="Where payment confirmations are posted (STK push / C2B)."
                      />
                    </div>
                    <p className="text-xs leading-relaxed text-slate-400">
                      The payment provider credentials — used for STK push
                      requests and automatic payment confirmations at the
                      till.
                    </p>
                    <ConnectRow
                      result={apiTests.pay}
                      onTest={() => testConnection("pay")}
                    />
                  </div>

                  {/* Google Maps */}
                  <div className="space-y-3 border-t border-slate-100 pt-4 dark:border-white/5">
                    <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-slate-400">
                      <MapPin className="h-3.5 w-3.5" />
                      Google Maps API
                    </p>
                    <Input
                      label="API key"
                      value={cfg.maps?.api_key ?? ""}
                      onChange={(e) =>
                        setGroup("maps", "api_key", e.target.value.trim())
                      }
                      placeholder="AIza…"
                      autoComplete="off"
                      hint="Needs Places API + Directions API — powers the checkout address live search and the rider's journey ETA. Also editable under Checkout → Delivery."
                    />
                    <ConnectRow
                      result={apiTests.maps}
                      onTest={() => testConnection("maps")}
                    />
                  </div>

                  <p className="flex items-center gap-2 rounded-xl border border-slate-200/80 bg-slate-50/60 px-4 py-3 text-xs leading-relaxed text-slate-500 dark:border-white/10 dark:bg-white/[0.03] dark:text-slate-400">
                    <KeyRound className="h-3.5 w-3.5 shrink-0" />
                    Secrets are write-only — saved keys come back masked and
                    are never returned in full. These credentials apply
                    company-wide; they are never sent to branch tills.
                  </p>
                </>
              )}
              </div>
            </div>
          </div>

          {/* footer */}
          <div className="flex items-center gap-3 border-t border-slate-200/80 bg-slate-50/60 px-4 py-4 sm:px-6 dark:border-white/5 dark:bg-white/[0.02]">
            {error && (
              <p className="min-w-0 flex-1 truncate text-xs font-semibold text-rose-500">
                {error}
              </p>
            )}
            <div className="ml-auto flex gap-2.5">
              <Button variant="secondary" onClick={onClose}>
                Cancel
              </Button>
              <Button onClick={save} loading={saving}>
                {saving ? (
                  "Saving…"
                ) : (
                  <>
                    <Settings2 className="h-4 w-4" />
                    {isDefaults ? "Save defaults" : "Save settings"}
                  </>
                )}
              </Button>
            </div>
          </div>
        </Card>
      </div>
      <CodePromptModal
        open={taxConfirm !== null}
        title={taxConfirm ? "Enable sales tax" : "Disable sales tax"}
        hint={
          taxConfirm
            ? `New receipts will charge ${cfg.tax.rate || 0}% VAT on top of the total. Enter the 6-digit code of an approved user to confirm.`
            : "New receipts will stop charging tax. Enter the 6-digit code of an approved user to confirm."
        }
        endpoint={
          isDefaults
            ? "/branches/pos-defaults/verify-code/"
            : `/branches/${branch.id}/verify-code/`
        }
        token={token}
        submitLabel="Confirm"
        onClose={() => setTaxConfirm(null)}
        onDone={() => {
          setGroup("tax", "enabled", taxConfirm);
          setTaxConfirm(null);
        }}
      />
      <CodePromptModal
        open={tillConfirm !== null}
        title={
          tillConfirm ? "Enable till sessions" : "Disable till sessions"
        }
        hint={
          tillConfirm
            ? "Payments, receipt confirmations and expenses will only move while a till is open. Enter the 6-digit code of an approved user to confirm."
            : "The branch will sell and confirm receipts without opening a till — money movements stop waiting for a till session. Enter the 6-digit code of an approved user to confirm."
        }
        endpoint={
          isDefaults
            ? "/branches/pos-defaults/verify-code/"
            : `/branches/${branch.id}/verify-code/`
        }
        token={token}
        submitLabel="Confirm"
        onClose={() => setTillConfirm(null)}
        onDone={() => {
          setGroup("till", "enabled", tillConfirm);
          setTillConfirm(null);
        }}
      />
    </div>,
    document.body
  );
}
