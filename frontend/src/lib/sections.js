// Company-level feature switches — which app sections show their links.
// Stored in the POS-defaults `sections` group (edited by company staff
// from the dashboard Settings modal → "App sections"); every signed-in
// user reads the same map. Off = links hidden and routes bounce to the
// nearest enabled parent; nothing is deleted server-side.
import { useEffect, useSyncExternalStore } from "react";
import { api } from "./api";

// The feature tree rendered on the Settings "App sections" tab — every
// node is a toggle and `children` render as its expandable sublink
// switches. A parent switched off disables the whole subtree.
export const SECTION_TREE = [
  {
    key: "my_branches",
    label: "My Branches",
    hint: "The branch list, branch login and branch dashboards.",
    children: [
      {
        key: "my_branches_dashboard",
        label: "Branch dashboards",
        hint: "The POS dashboard and receipts opened from a branch card.",
      },
    ],
  },
  {
    key: "deliveries",
    label: "Deliveries",
    hint: "Dispatched orders, riders and journey times.",
  },
  {
    key: "hr_management",
    label: "HR Management",
    hint: "Staff records, permissions and payroll.",
    children: [
      {
        key: "hr_payroll",
        label: "Payroll",
        hint: "Payroll portal, employees, pay items, tax and runs.",
      },
      {
        key: "hr_permissions",
        label: "Permissions",
        hint: "The role and per-user permission pages.",
      },
    ],
  },
  {
    key: "store_management",
    label: "Store Management",
    hint: "Items, stock, requisitions, suppliers and store reports.",
    children: [
      {
        key: "store_counter",
        label: "Counter",
        hint: "Counter items and stock — the section the till sells from.",
        children: [
          {
            key: "counter_items",
            label: "Items",
            hint: "Counter item registration and management.",
          },
          {
            key: "counter_stock",
            label: "Stock",
            hint: "Stock overview, in/out, trade, transfer, stock take and settings.",
          },
          {
            key: "counter_suppliers",
            label: "Suppliers",
            hint: "Suppliers for the counter section.",
          },
          {
            key: "counter_report",
            label: "Stock report",
            hint: "The counter stock report.",
          },
        ],
      },
      {
        key: "store_shelf",
        label: "Shelf",
        hint: "Shelf items and stock — raw materials and the back store.",
        children: [
          {
            key: "shelf_items",
            label: "Items",
            hint: "Shelf item registration and management.",
          },
          {
            key: "shelf_stock",
            label: "Stock",
            hint: "Stock overview, in/out, trade, transfer, stock take and settings.",
          },
          {
            key: "shelf_suppliers",
            label: "Suppliers",
            hint: "Suppliers for the shelf section.",
          },
          {
            key: "shelf_report",
            label: "Stock report",
            hint: "The shelf stock report.",
          },
        ],
      },
      {
        key: "store_requisitions",
        label: "Requisitions",
        hint: "Stock requisitions and their approvals.",
      },
      {
        key: "store_requests",
        label: "Store requests",
        hint: "Incoming production-to-store requests.",
      },
      {
        key: "store_returns",
        label: "Store returns",
        hint: "Returns coming back into the store.",
      },
      {
        key: "store_suppliers",
        label: "Suppliers",
        hint: "The combined supplier list.",
      },
      {
        key: "store_reports",
        label: "Store reports",
        hint: "Requisitions, purchase and stock-movement reports.",
      },
    ],
  },
  {
    key: "production_management",
    label: "Production Management",
    hint: "Production store, batches, links and reports.",
    children: [
      {
        key: "production_store",
        label: "Production store",
        hint: "The production material store.",
      },
      {
        key: "production_requests",
        label: "Store requests",
        hint: "Requesting stock from the store.",
      },
      {
        key: "production_returns",
        label: "Store returns",
        hint: "Returning stock to the store.",
      },
      {
        key: "production_requisitions",
        label: "Requisitions",
        hint: "Production requisitions.",
      },
      {
        key: "production_analytics",
        label: "Analytics",
        hint: "Production analytics and product stock-in.",
      },
      {
        key: "production_report",
        label: "Report & detail",
        hint: "The production report and item detail pages.",
      },
      {
        key: "production_settings",
        label: "Settings",
        hint: "Production settings.",
      },
    ],
  },
  {
    key: "accounts",
    label: "Accounts & KRA",
    hint: "Tills, expenses, receipts, the KRA books and filings.",
    children: [
      {
        key: "accounts_till",
        label: "Till & reports",
        hint: "Till sessions and the daily accounts reports.",
      },
      {
        key: "accounts_receipts",
        label: "Receipts",
        hint: "The receipt list and receipt detail pages.",
      },
      {
        key: "accounts_clients",
        label: "Clients",
        hint: "Client accounts and balances.",
      },
      {
        key: "accounts_suppliers",
        label: "Suppliers",
        hint: "Supplier accounts and payments.",
      },
      {
        key: "accounts_traders",
        label: "Traders",
        hint: "Trade-party accounts.",
      },
      {
        key: "accounts_credits",
        label: "Credits",
        hint: "Credit sales and collections.",
      },
      {
        key: "accounts_expenses",
        label: "Expenses",
        hint: "Expenses, prepayments and drawings.",
      },
      {
        key: "kra",
        label: "KRA",
        hint: "The compliance books, filings and KRA reports.",
        children: [
          { key: "kra_sales", label: "Sales", hint: "KRA sales report." },
          { key: "kra_revenue", label: "Revenue", hint: "Revenue vs cost summary." },
          { key: "kra_receipts", label: "Receipts", hint: "KRA receipts." },
          { key: "kra_expenses", label: "Expenses", hint: "KRA expenses." },
          { key: "kra_employees", label: "Employees", hint: "Payroll summary for KRA." },
          { key: "kra_settings", label: "eTIMS API", hint: "eTIMS credentials and connection." },
          { key: "kra_data_settings", label: "KRA Data Setting", hint: "Tax, sample amounts and filings automation." },
        ],
      },
    ],
  },
  {
    key: "analytics",
    label: "Analytics",
    hint: "Sales and performance analytics.",
    children: [
      { key: "analytics_sales", label: "Sales", hint: "Sales analytics." },
      { key: "analytics_revenue", label: "Revenue", hint: "Revenue analytics." },
      { key: "analytics_credits", label: "Credits", hint: "Credit analytics." },
      { key: "analytics_expenses", label: "Expenses", hint: "Expense analytics." },
      { key: "analytics_items", label: "Items", hint: "Item performance." },
      { key: "analytics_employees", label: "Employees", hint: "Employee performance." },
      { key: "analytics_time", label: "Day & time", hint: "Day and time breakdowns." },
    ],
  },
];

// Parent lookup + the default all-on flag map, both walked off the tree.
const PARENT_OF = {};
export const DEFAULT_SECTIONS = {};
(function walk(nodes, parent) {
  for (const n of nodes) {
    PARENT_OF[n.key] = parent;
    DEFAULT_SECTIONS[n.key] = true;
    if (n.children) walk(n.children, n.key);
  }
})(SECTION_TREE, undefined);

let _flags = null; // resolved map once loaded (null = not fetched yet)
let _inflight = null;
// The company-wide `till.enabled` switch — read off the same
// pos-defaults payload (null until one lands).
let _tillOn = null;
const _listeners = new Set();
const _notify = () => _listeners.forEach((l) => l());

export function featureSections() {
  return _flags ?? DEFAULT_SECTIONS;
}

// Apply a pos-defaults settings payload (e.g. fresh from a save).
// Payloads without a `sections` group are ignored so a branch-settings
// save can't wipe the loaded company flags.
export function applyFeatureSections(settings) {
  const src = settings?.sections;
  if (!src || typeof src !== "object" || Array.isArray(src)) return;
  // The `till` group rides the same payload — only trust it here,
  // where the company-level `sections` group is present (a
  // branch-settings payload carries a branch-scoped `till`).
  _tillOn = settings.till?.enabled !== false;
  _flags = Object.fromEntries(
    Object.keys(DEFAULT_SECTIONS).map((k) => [k, src[k] !== false])
  );
  // Payloads saved before the store umbrella existed only carried the
  // two halves — both off meant "no store section".
  if (
    src.store_management === undefined &&
    src.store_counter === false &&
    src.store_shelf === false
  ) {
    _flags.store_management = false;
  }
  _notify();
}

export function loadFeatureSections(force = false) {
  if (!force && (_flags || _inflight)) return _inflight ?? Promise.resolve();
  _flags = null;
  _inflight = api("/branches/pos-defaults/")
    .then((d) => {
      applyFeatureSections(d?.settings);
      // A defaults payload without a `sections` group never lands via
      // applyFeatureSections — still resolve all-on (and till-on) so
      // consumers waiting on either flag don't hang.
      if (_flags === null) {
        _flags = { ...DEFAULT_SECTIONS };
        _tillOn = true;
        _notify();
      }
    })
    .catch(() => {
      // Till devices carry no staff JWT — treat as all-on and move on.
      _flags = { ...DEFAULT_SECTIONS };
      _tillOn = true;
      _notify();
    })
    .finally(() => {
      _inflight = null;
    });
  return _inflight;
}

const _subscribe = (cb) => {
  _listeners.add(cb);
  return () => _listeners.delete(cb);
};

export function useFeatureSections() {
  const flags = useSyncExternalStore(_subscribe, () => _flags);
  useEffect(() => {
    if (flags === null) loadFeatureSections();
  }, [flags]);
  return flags ?? DEFAULT_SECTIONS;
}

/** Whether the company runs till sessions (pos-defaults `till.enabled`)
 *  — null until the first pos-defaults payload lands. Shares the
 *  feature-sections fetch; the analytics shell swaps its till-session
 *  picker for a calendar defaulting to today when this resolves
 *  false. */
export function useTillSessionsEnabled() {
  const tillOn = useSyncExternalStore(_subscribe, () => _tillOn);
  useEffect(() => {
    if (tillOn === null) loadFeatureSections();
  }, [tillOn]);
  return tillOn;
}

// Second-segment → flag lookups for sections whose children map
// one-to-one onto routes.
const STORE_SUB = {
  requisitions: "store_requisitions",
  requests: "store_requests",
  returns: "store_returns",
  suppliers: "store_suppliers",
  "requisitions-report": "store_reports",
  "purchase-report": "store_reports",
  "stock-movement-report": "store_reports",
};

const PRODUCTION_SUB = {
  store: "production_store",
  requests: "production_requests",
  returns: "production_returns",
  requisitions: "production_requisitions",
  analytics: "production_analytics",
  "product-stock-in": "production_analytics",
  report: "production_report",
  shelf: "production_report",
  counter: "production_report",
  settings: "production_settings",
};

const ACCOUNTS_SUB = {
  till: "accounts_till",
  reports: "accounts_till",
  receipts: "accounts_receipts",
  clients: "accounts_clients",
  suppliers: "accounts_suppliers",
  traders: "accounts_traders",
  credits: "accounts_credits",
  expenses: "accounts_expenses",
};

const KRA_SUB = {
  sales: "kra_sales",
  revenue: "kra_revenue",
  receipts: "kra_receipts",
  expenses: "kra_expenses",
  employees: "kra_employees",
  settings: "kra_settings",
  "data-settings": "kra_data_settings",
};

const ANALYTICS_SUB = {
  sales: "analytics_sales",
  revenue: "analytics_revenue",
  credits: "analytics_credits",
  expenses: "analytics_expenses",
  items: "analytics_items",
  employees: "analytics_employees",
  time: "analytics_time",
};

// Flag key for a (role-prefixed) path — the leaf-most node it maps to,
// or null when the path isn't feature-gated.
export function featureKeyForPath(pathname) {
  const segs = pathname.replace(/^\/[^/]+\/?/, "").split("/");
  const first = segs[0] ?? "";
  const second = segs[1] ?? "";
  switch (first) {
    case "my-branches":
      return second ? "my_branches_dashboard" : "my_branches";
    case "deliveries":
      return "deliveries";
    case "hr-management":
      if (second === "payroll") return "hr_payroll";
      if (second === "permissions") return "hr_permissions";
      return "hr_management";
    case "store-management": {
      if (!second || second === "stock") return "store_management";
      for (const half of ["counter", "shelf"]) {
        if (!second.startsWith(half)) continue;
        const sub = second.slice(half.length + 1);
        if (sub === "items") return `${half}_items`;
        if (sub === "suppliers") return `${half}_suppliers`;
        if (sub === "stock-report") return `${half}_report`;
        return `${half}_stock`;
      }
      return STORE_SUB[second] ?? "store_management";
    }
    case "production-management":
      return second
        ? (PRODUCTION_SUB[second] ?? "production_management")
        : "production_management";
    case "accounts":
      return second ? (ACCOUNTS_SUB[second] ?? "accounts") : "accounts";
    case "kra":
      return second ? (KRA_SUB[second] ?? "kra") : "kra";
    case "analytics":
      return second ? (ANALYTICS_SUB[second] ?? "analytics") : "analytics";
    default:
      return null;
  }
}

// Nodes that also depend on a sibling section — store requests and
// returns are raised exclusively by the production pages, so they're
// dead while production management is switched off even though they
// live under the store tree.
const EXTRA_PARENT = {
  store_requests: "production_management",
  store_returns: "production_management",
};

// A node is off when itself or any ancestor is switched off.
export function featureEnabled(feats, key) {
  if (feats?.[EXTRA_PARENT[key]] === false) return false;
  for (let k = key; k; k = PARENT_OF[k]) {
    if (feats?.[k] === false) return false;
  }
  return true;
}

// Landing path (under the role prefix) for each node a redirect can
// climb to — sublink groups land on their section's home.
const SECTION_HOME = {
  my_branches: "my-branches",
  deliveries: "deliveries",
  hr_management: "hr-management",
  store_counter: "store-management",
  store_shelf: "store-management",
  store_management: "store-management",
  production_management: "production-management",
  accounts: "accounts",
  kra: "kra",
  analytics: "analytics",
};

// Where a disabled page bounces to — the nearest enabled ancestor's
// landing page, falling back to the dashboard. Null when allowed.
export function featureRedirect(pathname, feats, base) {
  let key = featureKeyForPath(pathname);
  if (!key || featureEnabled(feats, key)) return null;
  while (key && !featureEnabled(feats, key)) key = PARENT_OF[key];
  return `${base}/${SECTION_HOME[key] ?? "dashboard"}`;
}

// The store section to open — the preferred one when enabled, else the
// other enabled one.
export function preferredStoreSection(feats, pref) {
  const want = pref === "SHELF" ? "SHELF" : "COUNTER";
  if (
    featureEnabled(feats, want === "SHELF" ? "store_shelf" : "store_counter")
  ) {
    return want;
  }
  if (featureEnabled(feats, "store_counter")) return "COUNTER";
  if (featureEnabled(feats, "store_shelf")) return "SHELF";
  return want;
}
