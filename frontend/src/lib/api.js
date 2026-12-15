const BASE = import.meta.env.VITE_API_URL ?? "http://127.0.0.1:8000/api";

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
  },
};

async function doFetch(path, options) {
  try {
    return await fetch(`${BASE}${path}`, options);
  } catch (cause) {
    const err = new Error(
      `Cannot reach the server at ${BASE} — check that the backend is running and your connection is up.`
    );
    err.status = 0;
    err.network = true;
    err.cause = cause;
    throw err;
  }
}

async function raw(path, { method = "GET", body, auth = true, token } = {}) {
  const headers = {};
  const bearer = token ?? tokens.access;
  if (auth && bearer) headers.Authorization = `Bearer ${bearer}`;
  let payload = body;
  if (body && !(body instanceof FormData)) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }
  const res = await doFetch(path, { method, headers, body: payload });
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

export async function api(path, opts = {}) {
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
};

export const BRANCH_ROLES = new Set([
  "BRANCH_MANAGER",
  "BRANCH_ACCOUNTANT",
  "BRANCH_STORE_MANAGER",
  "BRANCH_EMPLOYEE",
  "BRANCH_PRODUCTION",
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
];

export const ROLE_TONES = {
  ADMIN: "indigo",
  IT_SUPPORT: "slate",
  COMPANY_MANAGER: "violet",
  COMPANY_STORE_MANAGER: "amber",
  COMPANY_ACCOUNTANT: "emerald",
  BRANCH_MANAGER: "violet",
  BRANCH_ACCOUNTANT: "emerald",
  BRANCH_STORE_MANAGER: "amber",
  BRANCH_EMPLOYEE: "slate",
  BRANCH_PRODUCTION: "amber",
  PENDING: "slate",
};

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
  ],
  BRANCH_STORE_MANAGER: ["store-management", "production-management"],
  BRANCH_ACCOUNTANT: ["accounts", "analytics"],
  BRANCH_EMPLOYEE: ["analytics"],
  BRANCH_PRODUCTION: ["production-management"],
};

// Path prefixes that don't map 1:1 onto a section key.
const SECTION_ALIASES = { kra: "accounts" };
const OPEN_SECTIONS = new Set(["dashboard", "profile"]);

export function canAccessSection(user, section) {
  const key = SECTION_ALIASES[section] ?? section;
  if (OPEN_SECTIONS.has(key)) return true;
  if (!BRANCH_ROLES.has(user?.role)) return true;
  return (BRANCH_ROLE_SECTIONS[user.role] ?? []).includes(key);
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
