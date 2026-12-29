// Offline POS support — read cache, write outbox and the sync engine.
//
// Read side: `cachedGet` returns live data when reachable and the last
// good snapshot when not (items grid, receipts list).
//
// Write side: completed POS sales are stored in the `outbox` store with
// a client-generated `client_ref` idempotency key and replayed in order
// when the connection returns. Server rejections (bad code, bad payload)
// are parked as `failed` for manual review — the sale physically
// happened, so entries are never dropped silently.
import { useSyncExternalStore } from "react";
import { api } from "./api";
import { idbAll, idbDel, idbGet, idbPut } from "./offlineDb";

/* ---------------- connectivity + queue state ---------------- */

const state = {
  online: typeof navigator === "undefined" ? true : navigator.onLine,
  pending: 0,
  failed: 0,
  syncing: false,
  tick: 0,
  syncedAt: null,
  syncedCount: 0,
};

const listeners = new Set();
const emit = () => {
  state.tick++;
  for (const fn of listeners) fn();
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("ma:outbox"));
  }
};
const setState = (patch) => {
  Object.assign(state, patch);
  emit();
};

const subscribe = (fn) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

// useSyncExternalStore needs a changing snapshot — subscribe on tick,
// then read the mutable state object.
export function useSyncStatus() {
  useSyncExternalStore(subscribe, () => state.tick);
  return state;
}

export const isNetworkErr = (err) =>
  Boolean(err?.network) || err?.status === 0;

const markOnline = () => {
  if (!state.online) setState({ online: true });
};
export const markOffline = () => {
  if (state.online) setState({ online: false });
};

/* ---------------- read cache ---------------- */

// Live GET with an IndexedDB fallback: success refreshes the snapshot,
// a network failure returns the last good snapshot (or rethrows when
// nothing was ever cached).
export async function cachedGet(cacheKey, path, opts = {}) {
  const { onFallback, ...apiOpts } = opts;
  try {
    const data = await api(path, apiOpts);
    markOnline();
    idbPut("cache", { key: cacheKey, data, at: Date.now() });
    return data;
  } catch (err) {
    if (!isNetworkErr(err)) throw err;
    markOffline();
    const hit = await idbGet("cache", cacheKey);
    if (hit) {
      onFallback?.(hit.at);
      return hit.data;
    }
    throw err;
  }
}

export async function cacheRead(cacheKey) {
  const hit = await idbGet("cache", cacheKey);
  return hit?.data ?? null;
}

// Snapshot + its age — for "stock as of HH:MM" staleness labels.
export async function cacheReadMeta(cacheKey) {
  const hit = await idbGet("cache", cacheKey);
  return hit ? { data: hit.data, at: hit.at } : null;
}

export const cacheWrite = (cacheKey, data) =>
  idbPut("cache", { key: cacheKey, data, at: Date.now() });

/* ---------------- 6-digit code cache ---------------- */

// Successful verify-code calls are remembered so the signature check
// still resolves while offline. Codes never typed on this till stay
// unknown — they are accepted optimistically and verified at sync.
export const rememberCode = (code, info) =>
  idbPut("codes", {
    key: String(code),
    name: info.name,
    // `accountant` now means "authorised to record payments"
    // (can_record_payments); the legacy flag name is kept for cached rows.
    accountant: Boolean(info.can_record_payments ?? info.accountant),
    // Rows cached before these flags existed have no `can_*` keys — the
    // flags default on, so a missing value means permitted.
    can_sell: Boolean(info.can_make_sales ?? info.can_sell ?? true),
    can_credit: Boolean(info.can_give_credit ?? info.can_credit ?? true),
    can_gift: Boolean(info.can_give_gifts ?? info.can_gift ?? true),
  });

export const lookupCode = (code) => idbGet("codes", String(code));

/* ---------------- outbox ---------------- */

async function refreshQueueCounts() {
  const all = await idbAll("outbox");
  setState({
    pending: all.filter((e) => e.status !== "failed").length,
    failed: all.filter((e) => e.status === "failed").length,
  });
}

// Branches whose POS data is cached on this device — powers the
// "Work offline" entries on the login page (branch info is persisted
// as `pos-branch:<id>` by BranchDashboard).
export async function offlineBranches() {
  const all = await idbAll("cache");
  const names = Object.fromEntries(
    all
      .filter(
        (e) => typeof e.key === "string" && e.key.startsWith("pos-branch:")
      )
      .map((e) => [e.key.slice(11), e.data?.name])
  );
  return all
    .filter(
      (e) => typeof e.key === "string" && e.key.startsWith("pos-items:")
    )
    .map((e) => {
      const id = e.key.slice(10);
      return { id, name: names[id] ?? `Branch ${id}` };
    });
}

// client_ref → real receipt pairs for sales that synced — lets a till
// resolve a printed OFF-… slip to its full server receipt while still
// offline (the server keeps the printed number as offline_receipt_no,
// shown in brackets after the sale's number and matched by `?q=`, so
// the slip stays findable from any device once online).
export async function syncedReceipts(branchId) {
  const prefix = `pos-synced:${branchId}:`;
  const all = await idbAll("cache");
  return all
    .filter((e) => typeof e.key === "string" && e.key.startsWith(prefix))
    .map((e) => e.data)
    .filter((d) => d?.sale)
    .sort((a, b) => (a.sale.created_at < b.sale.created_at ? -1 : 1));
}

// Rolling client cache for offline suggestions — the ?q= lookups merge
// their results by id into one capped list per branch.
export async function rememberClients(branchId, list) {
  if (!list?.length) return;
  const key = `pos-clients:${branchId}`;
  const hit = await idbGet("cache", key);
  const byId = new Map((hit?.data ?? []).map((c) => [c.id, c]));
  for (const c of list) if (c?.id != null) byId.set(c.id, c);
  await idbPut("cache", {
    key,
    data: [...byId.values()].slice(-200),
    at: Date.now(),
  });
}

export async function lookupClients(branchId, q) {
  const term = (q ?? "").toLowerCase().trim();
  if (!term) return [];
  const hit = await idbGet("cache", `pos-clients:${branchId}`);
  return (hit?.data ?? []).filter(
    (c) =>
      (c.name ?? "").toLowerCase().includes(term) ||
      (c.phone ?? "").toLowerCase().includes(term)
  );
}

export async function queuedReceipts(branchId) {
  const all = await idbAll("outbox");
  return all
    .filter((e) => String(e.branch_id) === String(branchId))
    .sort((a, b) =>
      a.receipt.created_at < b.receipt.created_at ? -1 : 1
    );
}

export async function enqueueSale(branchId, payload, receipt) {
  await idbPut("outbox", {
    key: payload.client_ref,
    client_ref: payload.client_ref,
    branch_id: String(branchId),
    payload,
    receipt,
    status: "pending",
    attempts: 0,
    last_error: null,
  });
  await refreshQueueCounts();
  scheduleFlush();
}

export async function retrySale(clientRef) {
  const e = await idbGet("outbox", clientRef);
  if (!e) return;
  e.status = "pending";
  e.last_error = null;
  await idbPut("outbox", e);
  await refreshQueueCounts();
  scheduleFlush();
}

export async function discardSale(clientRef) {
  await idbDel("outbox", clientRef);
  await refreshQueueCounts();
}

let flushing = false;
export async function flushOutbox() {
  if (flushing) return;
  flushing = true;
  setState({ syncing: true });
  let synced = 0;
  try {
    const entries = (await idbAll("outbox"))
      .filter((e) => e.status === "pending")
      .sort((a, b) =>
        a.receipt.created_at < b.receipt.created_at ? -1 : 1
      );
    for (const e of entries) {
      const token = sessionStorage.getItem(
        `ma_branch_token_${e.branch_id}`
      );
      // Branch till not signed in on this device — leave queued.
      if (!token) continue;
      try {
        const sale = await api(`/branches/${e.branch_id}/sales/`, {
          method: "POST",
          token,
          body: {
            ...e.payload,
            client_ref: e.client_ref,
            sold_at: e.receipt.created_at,
            // The exact number printed on the customer's slip — the
            // server stores it on the sale and shows it in brackets
            // after the generated number.
            offline_receipt_no: e.receipt?.receipt_no,
          },
        });
        // Cache the full server receipt for this provisional sale —
        // the printed OFF-… number rides on it as offline_receipt_no,
        // so a slip resolves by number alone; this adds the detail
        // payload.
        await idbPut("cache", {
          key: `pos-synced:${e.branch_id}:${e.client_ref}`,
          data: { off_no: e.receipt?.receipt_no, sale },
          at: Date.now(),
        });
        await idbDel("outbox", e.key);
        markOnline();
        synced++;
      } catch (err) {
        if (isNetworkErr(err)) {
          markOffline();
          break;
        }
        if (err.status === 401 || err.status === 403) break;
        // A definitive server rejection — park for review; retrying
        // would fail identically.
        e.status = "failed";
        e.last_error = err.message;
        e.attempts += 1;
        await idbPut("outbox", e);
      }
    }
    // Refresh pending/failed badges — entries were deleted inline.
    await refreshQueueCounts();
    if (state.online) await reportOfflineNumbers();
    if (synced) setState({ syncedAt: Date.now(), syncedCount: synced });
  } finally {
    flushing = false;
    setState({ syncing: false });
  }
}

// Sales synced before the server kept the printed number recorded a
// generated receipt_no — but each till's pos-synced map still knows the
// OFF-… number on the slip it printed. Report the mismatches so the
// server stamps them; adopted entries get their cached receipt patched
// so they are never reported again.
async function reportOfflineNumbers() {
  const all = await idbAll("cache");
  const byBranch = new Map();
  for (const e of all) {
    const m = /^pos-synced:(\d+):(.+)$/.exec(e.key ?? "");
    if (!m || !e.data?.off_no || !e.data?.sale) continue;
    // Already stamped — the cached payload carries offline_receipt_no
    // (new syncs) or kept the OFF-… number as receipt_no (old ones).
    if (
      e.data.sale.offline_receipt_no === e.data.off_no ||
      e.data.sale.receipt_no === e.data.off_no
    )
      continue;
    const [, branchId, clientRef] = m;
    if (!byBranch.has(branchId)) byBranch.set(branchId, []);
    byBranch.get(branchId).push({
      client_ref: clientRef,
      receipt_no: e.data.off_no,
      entry: e,
    });
  }
  for (const [branchId, rows] of byBranch) {
    const token = sessionStorage.getItem(`ma_branch_token_${branchId}`);
    if (!token) continue;
    try {
      const res = await api(
        `/branches/${branchId}/sales/offline-numbers/`,
        {
          method: "POST",
          token,
          body: {
            mappings: rows.map(({ client_ref, receipt_no }) => ({
              client_ref,
              receipt_no,
            })),
          },
        }
      );
      const done = new Set(
        (res?.updated ?? []).map((r) => String(r).toLowerCase())
      );
      for (const { client_ref, receipt_no, entry } of rows) {
        if (!done.has(client_ref.toLowerCase())) continue;
        entry.data.sale.offline_receipt_no = receipt_no;
        await idbPut("cache", entry);
      }
    } catch (err) {
      // Network → retry next flush; server rejections (401/403) stay
      // queued the same way.
      if (isNetworkErr(err)) markOffline();
    }
  }
}

/* ---------------- flush triggers ---------------- */

let flushTimer = null;
function scheduleFlush() {
  if (flushTimer || flushing) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    if (state.online) flushOutbox();
  }, 1200);
}

if (typeof window !== "undefined") {
  window.addEventListener("online", () => {
    setState({ online: true });
    flushOutbox();
  });
  window.addEventListener("offline", () => setState({ online: false }));
  // api.js fires this on every successful fetch — proof of connectivity.
  window.addEventListener("ma:net-ok", markOnline);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && state.pending && navigator.onLine !== false) {
      flushOutbox();
    }
  });
  // navigator.onLine lies on captive portals — the interval keeps
  // retrying as long as the OS reports a connection. While marked
  // offline, probe a cheap public endpoint instead: `online` events
  // don't fire reliably on VPN/captive-portal reconnects, and a real
  // HTTP response (even an error) proves connectivity.
  setInterval(async () => {
    if (!state.online) {
      try {
        await api("/branches/login/", { auth: false, timeoutMs: 6000 });
        markOnline();
        flushOutbox();
      } catch (err) {
        if (!isNetworkErr(err)) {
          markOnline();
          flushOutbox();
        }
      }
      return;
    }
    if (state.pending) flushOutbox();
  }, 20000);
  // Ask the browser not to evict IndexedDB under storage pressure —
  // the outbox is the only copy of unsynced sales.
  navigator.storage?.persist?.().catch(() => {});
  refreshQueueCounts();
}

/* ---------------- provisional receipts + local stock ---------------- */

const newRef = () =>
  crypto.randomUUID?.() ??
  `off-${Date.now()}-${Math.random().toString(36).slice(2)}`;

// Provisional receipt numbers are OFF-<till>-<seq>: a per-device till
// tag plus a device-global counter — unique across tills and branches,
// friendly on a printed slip, and carried on the synced sale as
// offline_receipt_no so the slip a customer holds stays findable.
async function offlineTillTag() {
  const hit = await idbGet("cache", "offtill");
  if (hit?.data?.tag) return hit.data.tag;
  const tag = Math.random()
    .toString(36)
    .slice(2, 6)
    .toUpperCase()
    .padEnd(4, "0");
  await idbPut("cache", { key: "offtill", data: { tag }, at: Date.now() });
  return tag;
}

async function nextOfflineSeq() {
  const hit = await idbGet("cache", "offseq");
  const seq = (hit?.data?.seq ?? 0) + 1;
  await idbPut("cache", { key: "offseq", data: { seq }, at: Date.now() });
  return seq;
}

// Build a SaleSerializer-shaped receipt from the cart so the normal
// receipt modal / printer paths work unchanged for offline sales.
export async function buildOfflineReceipt({
  branch,
  payload,
  cart,
  servedByName,
  clientRef,
}) {
  const client_ref = clientRef ?? newRef();
  const tag = await offlineTillTag();
  const seq = await nextOfflineSeq();
  const now = new Date().toISOString();
  const lines = cart.map((l, i) => {
    const qty = l.item.track_serials ? l.serials.length : Number(l.qty);
    const unit_price =
      payload.lines?.[i]?.price != null
        ? Number(payload.lines[i].price)
        : Number(l.item.min_selling_price ?? 0);
    return {
      id: `off-${i}`,
      item: l.item.id,
      item_name: l.item.name,
      unit_of_measure: l.item.unit_of_measure,
      qty,
      unit_price,
      serials: l.serials ?? [],
      line_total: qty * unit_price,
    };
  });
  const total = lines.reduce((s, l) => s + l.line_total, 0);
  const payments = (payload.payments ?? []).map((p, i) => ({
    id: `offp-${i}`,
    mode: p.mode,
    amount: p.amount,
    mpesa_code: p.mpesa_code,
    created_by_name: servedByName,
    created_at: now,
  }));
  const paid = payments.reduce((s, p) => s + Number(p.amount), 0);
  return {
    id: null,
    client_ref,
    branch: branch.id,
    branch_name: branch.name,
    kind: payload.kind,
    receipt_no: `OFF-${tag}-${String(seq).padStart(4, "0")}`,
    client: payload.client?.id ?? null,
    client_name: payload.client?.name ?? null,
    client_phone: payload.client?.phone ?? null,
    served_by: null,
    served_by_name: servedByName,
    total,
    amount_paid: paid,
    balance: Math.max(total - paid, 0),
    payment_status:
      paid >= total && total > 0
        ? "CONFIRMED"
        : paid > 0
          ? "PARTIAL"
          : "PENDING",
    is_cancelled: false,
    is_confirmed: false,
    verification_code: null,
    stock_conflict: false,
    lines,
    payments,
    created_at: now,
    pending_sync: true,
  };
}

// Reflect a queued sale on the cached item snapshot so later offline
// sales see decremented stock and picked serials disappear.
export function applySaleToItems(items, saleLines) {
  const next = items.map((it) => ({ ...it }));
  const byId = Object.fromEntries(next.map((i) => [i.id, i]));
  for (const l of saleLines) {
    const it = byId[l.item];
    if (!it) continue;
    if (it.track_serials) {
      const sold = new Set(l.serials ?? []);
      it.serials = (it.serials ?? []).filter((s) => !sold.has(s));
      it.stock_qty = it.serials.length;
    } else {
      it.stock_qty = Number(it.stock_qty ?? 0) - Number(l.qty);
    }
    for (const comp of it.components ?? []) {
      const c = byId[comp.item];
      if (c && !c.track_serials) {
        c.stock_qty =
          Number(c.stock_qty ?? 0) - Number(l.qty) * Number(comp.portions);
      }
    }
  }
  return next;
}
