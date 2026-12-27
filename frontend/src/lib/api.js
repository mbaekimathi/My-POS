// The same bundle is unzipped into more than one cPanel docroot, each
// with its own API subdomain — resolve the API by the serving host so
// neither deployment calls the other's backend. VITE_API_URL is the
// fallback for unmapped hosts; last resort assumes the API is on the
// same host that served the app — a till opened via the LAN address
// (http://192.168.x.x:5173) then reaches the right backend instead of
// its own localhost.
const HOST_APIS = {
  "raya-hotel.baunilawgroup.com": "https://raya-api.baunilawgroup.com/api",
  "raya-hotel.gngrestaurant.com": "https://api.raya-hotel.gngrestaurant.com/api",
};

const pageHost =
  typeof window === "undefined" ? "" : window.location.hostname;
const BASE =
  HOST_APIS[pageHost] ??
  import.meta.env.VITE_API_URL ??
  (import.meta.env.DEV
    ? `http://${pageHost || "127.0.0.1"}:8000/api`
    : `${window.location.origin}/api`);

// The resolved API origin — the data-settings page shows it in the
// automation cron URL.
export const API_BASE = BASE;

// A hung connection can take minutes for fetch() to reject on its own —
// a timeout turns it into a fast network error so cache/queue
// fallbacks kick in instead of the UI freezing.
const DEFAULT_TIMEOUT_MS = 20000;

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);

export const tokens = {
  get access() {
    return localStorage.getItem("ma_access");
  },
  get refresh() {
    return localStorage.getItem("ma_refresh");
  },
  set({ access, refresh }) {
    if (access) localStorage.setItem("ma_access", access);
    if (refresh) localStorage.setItem("ma_refresh", refresh);
  },
  clear() {
    localStorage.removeItem("ma_access");
    localStorage.removeItem("ma_refresh");
    localStorage.removeItem("ma_user");
  },
};

async function doFetch(path, options) {
  try {
    const res = await fetch(`${BASE}${path}`, options);
    // Any successful response proves connectivity — the offline module
    // listens for this (kept decoupled to avoid an import cycle).
    window.dispatchEvent(new Event("ma:net-ok"));
    return res;
  } catch (cause) {
    let message = `Cannot reach the server at ${BASE} — check that the backend is running and your connection is up.`;
    // Classic till misconfig: the app is opened on another device (LAN
    // IP) while the API address still points at localhost — fetch can
    // never reach it, the error is not a dropped connection.
    if (typeof window !== "undefined") {
      const apiHost = new URL(BASE).hostname;
      const pageHost = window.location.hostname;
      if (LOCAL_HOSTS.has(apiHost) && !LOCAL_HOSTS.has(pageHost)) {
        message =
          `Cannot reach the API — the app is open on "${pageHost}" but ` +
          `the API address (${BASE}) points back at this device itself. ` +
          `Set VITE_API_URL to the server's address (e.g. ` +
          `"http://${pageHost}:8000/api") and rebuild.`;
      }
    }
    const err = new Error(message);
    err.status = 0;
    err.network = true;
    err.cause = cause;
    throw err;
  }
}

async function raw(path, { method = "GET", body, auth = true, token, signal, timeoutMs } = {}) {
  const headers = {};
  const bearer = token ?? tokens.access;
  if (auth && bearer) headers.Authorization = `Bearer ${bearer}`;
  let payload = body;
  if (body && !(body instanceof FormData)) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }
  // Caller signal + a deadline — whichever fires first aborts.
  const timeout =
    AbortSignal.timeout?.(timeoutMs ?? DEFAULT_TIMEOUT_MS) ?? null;
  const signals = [signal, timeout].filter(Boolean);
  const merged =
    signals.length > 1 && AbortSignal.any
      ? AbortSignal.any(signals)
      : signals[0];
  const res = await doFetch(path, { method, headers, body: payload, signal: merged });
  const data = res.status === 204 ? null : await res.json().catch(() => null);
  return { res, data };
}

function firstError(data, status) {
  const fallback = `Request failed — server returned HTTP ${status ?? "?"}.`;
  if (!data) return fallback;
  if (typeof data.detail === "string") return data.detail;
  if (Array.isArray(data.non_field_errors)) return data.non_field_errors[0];
  const key = Object.keys(data)[0];
  if (!key) return fallback;
  const v = data[key];
  return `${key.replaceAll("_", " ")}: ${Array.isArray(v) ? v[0] : v}`;
}

// Shared token-refresh — when a page fires several requests at once and
// the access token is expired, every request would otherwise POST its
// own refresh. One in-flight refresh serves them all.
let refreshPromise = null;
function refreshAccess() {
  if (!refreshPromise) {
    refreshPromise = raw("/auth/token/refresh/", {
      method: "POST",
      body: { refresh: tokens.refresh },
      auth: false,
    })
      .then((r) => {
        if (!r.res.ok) {
          tokens.clear();
          return false;
        }
        tokens.set({ access: r.data.access });
        return true;
      })
      .finally(() => {
        refreshPromise = null;
      });
  }
  return refreshPromise;
}

export async function apiBlob(path) {
  const fetchWithAuth = async () => {
    const res = await doFetch(path, {
      headers: tokens.access ? { Authorization: `Bearer ${tokens.access}` } : {},
      signal: AbortSignal.timeout?.(DEFAULT_TIMEOUT_MS),
    });
    if (res.status === 401 && tokens.refresh) {
      if (await refreshAccess()) return fetchWithAuth();
    }
    return res;
  };
  const res = await fetchWithAuth();
  if (!res.ok) throw new Error(`Download failed (${res.status})`);
  return res.blob();
}

async function request(path, opts = {}) {
  let { res, data } = await raw(path, opts);
  if (res.status === 401 && opts.auth !== false && tokens.refresh) {
    if (await refreshAccess()) {
      ({ res, data } = await raw(path, opts));
    }
  }
  if (!res.ok) {
    const err = new Error(firstError(data, res.status));
    err.data = data;
    err.status = res.status;
    throw err;
  }
  return data;
}

export async function api(path, opts = {}) {
  const method = (opts.method ?? "GET").toUpperCase();
  // One retry for safe (GET) requests absorbs transient drops, dev
  // server reloads and lock hiccups — mutations are never retried
  // blindly (non-idempotent; the POS sale path queues instead).
  const maxAttempts = method === "GET" ? 2 : 1;
  let lastErr;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await request(path, opts);
    } catch (err) {
      lastErr = err;
      if (!err.network || attempt === maxAttempts) throw err;
      await new Promise((r) => setTimeout(r, 400));
    }
  }
  throw lastErr;
}

export const ROLE_SLUGS = {
  ADMIN: "admin",
  IT_SUPPORT: "it-support",
  COMPANY_MANAGER: "company-manager",
  COMPANY_STORE_MANAGER: "company-store-manager",
  COMPANY_ACCOUNTANT: "company-accountant",
  BRANCH_MANAGER: "branch-manager",
  BRANCH_ACCOUNTANT: "branch-accountant",
  BRANCH_STORE_MANAGER: "branch-store-manager",
  BRANCH_EMPLOYEE: "branch-employee",
  BRANCH_PRODUCTION: "branch-production",
  BRANCH_RIDER: "branch-rider",
};

export const ROLE_SLUG_SET = new Set(Object.values(ROLE_SLUGS));

export const ROLE_PATHS = Object.fromEntries(
  Object.entries(ROLE_SLUGS).map(([role, slug]) => [role, `/${slug}/dashboard`])
);

export function roleBase(user) {
  const slug = ROLE_SLUGS[user?.role];
  return slug ? `/${slug}` : "";
}

export const ROLE_LABELS = {
  PENDING: "Pending Allocation",
  ADMIN: "Admin",
  IT_SUPPORT: "IT Support",
  COMPANY_MANAGER: "Company Manager",
  COMPANY_STORE_MANAGER: "Company Store Manager",
  COMPANY_ACCOUNTANT: "Company Accountant",
  BRANCH_MANAGER: "Branch Manager",
  BRANCH_ACCOUNTANT: "Branch Accountant",
  BRANCH_STORE_MANAGER: "Branch Store Manager",
  BRANCH_EMPLOYEE: "Employee",
  BRANCH_PRODUCTION: "Branch Production Team",
  BRANCH_RIDER: "Rider",
};

export const BRANCH_ROLES = new Set([
  "BRANCH_MANAGER",
  "BRANCH_ACCOUNTANT",
  "BRANCH_STORE_MANAGER",
  "BRANCH_EMPLOYEE",
  "BRANCH_PRODUCTION",
  "BRANCH_RIDER",
]);

export const ASSIGNABLE_ROLES = [
  "ADMIN",
  "IT_SUPPORT",
  "COMPANY_MANAGER",
  "COMPANY_STORE_MANAGER",
  "COMPANY_ACCOUNTANT",
  "BRANCH_MANAGER",
  "BRANCH_ACCOUNTANT",
  "BRANCH_STORE_MANAGER",
  "BRANCH_EMPLOYEE",
  "BRANCH_PRODUCTION",
  "BRANCH_RIDER",
];

export const ROLE_TONES = {
  ADMIN: "indigo",
  IT_SUPPORT: "slate",
  COMPANY_MANAGER: "blue",
  COMPANY_STORE_MANAGER: "amber",
  COMPANY_ACCOUNTANT: "emerald",
  BRANCH_MANAGER: "blue",
  BRANCH_ACCOUNTANT: "emerald",
  BRANCH_STORE_MANAGER: "amber",
  BRANCH_EMPLOYEE: "slate",
  BRANCH_PRODUCTION: "amber",
  BRANCH_RIDER: "sky",
  PENDING: "slate",
};

// Manager roles get a corporate-blue dark theme — the violet accents read
// too flashy at night. DashboardLayout/ProfileMenu key their chrome off this.
export const MANAGER_ROLES = new Set(["COMPANY_MANAGER", "BRANCH_MANAGER"]);

// App sections each branch role may open — mirrors
// BRANCH_ROLE_SECTIONS in backend/accounts/permissions.py. Non-branch
// roles are unrestricted.
export const BRANCH_ROLE_SECTIONS = {
  BRANCH_MANAGER: [
    "my-branches",
    "hr-management",
    "store-management",
    "production-management",
    "accounts",
    "analytics",
    "deliveries",
  ],
  BRANCH_STORE_MANAGER: ["store-management", "production-management"],
  BRANCH_ACCOUNTANT: ["accounts", "analytics"],
  BRANCH_EMPLOYEE: ["analytics"],
  BRANCH_PRODUCTION: ["production-management"],
  // Riders: dashboard (their portal) + the delivered history page.
  BRANCH_RIDER: ["delivered"],
};

// Company roles with a limited section set — mirrors
// COMPANY_ROLE_SECTIONS in backend/accounts/permissions.py. Company
// roles not listed stay unrestricted.
export const COMPANY_ROLE_SECTIONS = {
  // The company store manager runs the store only: store management,
  // deliveries and analytics.
  COMPANY_STORE_MANAGER: ["store-management", "deliveries", "analytics"],
};

// Roles whose analytics is the items page only — RoleSection bounces
// every other /analytics sub-page to /analytics/items, the analytics
// sidebar collapses to the single link and the backend trims the
// endpoint to the items block (ITEMS_ONLY_ANALYTICS in
// backend/accounts/permissions.py).
export const ITEMS_ONLY_ANALYTICS = new Set(["COMPANY_STORE_MANAGER"]);

// Path prefixes that don't map 1:1 onto a section key.
const SECTION_ALIASES = { kra: "accounts" };
const OPEN_SECTIONS = new Set(["dashboard", "profile"]);

export function canAccessSection(user, section) {
  const key = SECTION_ALIASES[section] ?? section;
  if (OPEN_SECTIONS.has(key)) return true;
  if (BRANCH_ROLES.has(user?.role)) {
    return (BRANCH_ROLE_SECTIONS[user.role] ?? []).includes(key);
  }
  const company = COMPANY_ROLE_SECTIONS[user?.role];
  return company ? company.includes(key) : true;
}

// Effective per-user permission flag (can_make_sales, can_void_receipts,
// ...). A branch manager stays authorised at their allocated branches
// even with the toggle off — mirrored by User.can_authorize backend-side;
// branch scoping already limits what a manager can open to their branches.
export function hasPerm(user, key) {
  if (!user) return false;
  return Boolean(user[key]) || user.role === "BRANCH_MANAGER";
}

export const STATUS_TONES = {
  PENDING: "amber",
  APPROVED: "emerald",
  REJECTED: "rose",
  SUSPENDED: "rose",
};

export function destinationFor(user) {
  if (!user || user.status !== "APPROVED" || user.role === "PENDING") {
    return "/pending";
  }
  return ROLE_PATHS[user.role] ?? "/pending";
}
