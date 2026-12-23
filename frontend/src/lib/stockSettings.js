// Per-section stock-form settings — which optional details the Stock In /
// Stock Out / Trade forms collect. Mirrors STOCK_SETTINGS_DEFAULTS +
// STOCK_FIELD_MODES in backend/inventory/models.py.

export const STOCK_FIELD_MODES = ["REQUIRED", "OPTIONAL", "OFF"];

export const STOCK_SETTINGS_DEFAULTS = {
  supplier: "REQUIRED",
  buying_price: "REQUIRED",
  stock_out_reason: "REQUIRED",
  trade_party: "OPTIONAL",
};

export const STOCK_SETTING_FIELDS = [
  {
    key: "supplier",
    label: "Supplier details",
    blurb:
      "Ask for the supplier's name, contact and whether they were paid when stocking in.",
  },
  {
    key: "buying_price",
    label: "Buying price",
    blurb:
      "Collect a buying price per item when stocking in (updates each item's last buying price).",
  },
  {
    key: "stock_out_reason",
    label: "Stock out reason",
    blurb: "Ask why stock is leaving the store on Stock Out.",
  },
  {
    key: "trade_party",
    label: "Referred by (trade)",
    blurb:
      "Collect who picked or received traded items. Trades marked “Other” still ask for it unless Off.",
  },
];

export const STOCK_MODE_LABELS = {
  REQUIRED: "Required",
  OPTIONAL: "Optional",
  OFF: "Off",
};

// Who may PATCH /stock-settings/ — company staff and branch managers;
// every other branch role sees the settings read-only. Mirrors the
// role check in StockSettingsView.patch.
export function canEditStockSettings(user) {
  return (
    !user?.role?.startsWith("BRANCH_") || user?.role === "BRANCH_MANAGER"
  );
}

export function stockSettingsOf(data, section) {
  const saved = data?.[section];
  const out = { ...STOCK_SETTINGS_DEFAULTS };
  if (saved && typeof saved === "object") {
    for (const key of Object.keys(out)) {
      if (STOCK_FIELD_MODES.includes(saved[key])) out[key] = saved[key];
    }
  }
  return out;
}
