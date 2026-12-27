import {
  BadgeCheck,
  Banknote,
  ChevronRight,
  CloudOff,
  CreditCard,
  FileText,
  Gift,
  KeyRound,
  Loader2,
  Lock,
  Printer,
  ReceiptText,
  RefreshCw,
  Search,
  ShoppingBag,
  Store,
  Truck,
  Wallet,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import BranchHeader from "../components/BranchHeader";
import DashboardLayout from "../components/DashboardLayout";
import DateFilter from "../components/DateFilter";
import {
  SessionCoverageNote,
  TillSessionSelect,
  useTillSessionRange,
} from "../components/TillSessionFilter";
import { iso, useDateRange, withRange } from "../lib/dateRange";
import ReceiptModal from "../components/ReceiptModal";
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
import {
  cachedGet,
  cacheRead,
  isNetworkErr,
  queuedReceipts,
  retrySale,
  syncedReceipts,
} from "../lib/offline";
import {
  payThroughLines,
  posSettingsOf,
} from "../lib/posSettings";
import {
  autoConnectPrinters,
  printReceipt,
  printSaleTicket,
} from "../lib/printer";
import { warmReceiptPdfLibs } from "../lib/receiptPdf";
import {
  DeliveryBadge,
  KIND_TONES,
  PaymentStatusBadge,
} from "../components/receiptMeta";

const PAGE = 100;

const fmtMoney = (v) =>
  Number(v).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const fmtDT = (v) =>
  new Date(v).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

const inputCls =
  "w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 shadow-sm transition-all placeholder:text-slate-400 hover:border-slate-300 focus:border-indigo-500 focus:outline-none focus:ring-4 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:placeholder:text-slate-500 dark:hover:border-white/20 dark:focus:border-indigo-400";

const KIND_META = {
  SALE: { label: "Sale", icon: ShoppingBag },
  CREDIT: { label: "Credit", icon: CreditCard },
  QUOTATION: { label: "Quotation", icon: FileText },
  GIFT: { label: "Gift", icon: Gift },
};

const KIND_ICON_CLS = {
  SALE: "bg-indigo-50 text-indigo-500 dark:bg-indigo-500/10 dark:text-indigo-400",
  CREDIT:
    "bg-amber-50 text-amber-600 dark:bg-amber-500/10 dark:text-amber-400",
  QUOTATION:
    "bg-slate-100 text-slate-500 dark:bg-white/5 dark:text-slate-400",
  GIFT: "bg-violet-50 text-violet-500 dark:bg-violet-500/10 dark:text-violet-400",
};

// One summary cell in the strip over the list — icon + label + figure.
function StatCell({ icon: Icon, label, value, accent = "" }) {
  return (
    <div className="flex min-w-[7.5rem] flex-1 flex-col justify-center gap-0.5 px-4 py-3">
      <span className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide text-slate-400 dark:text-slate-500">
        <Icon className="h-3 w-3" />
        {label}
      </span>
      <span
        className={`font-display text-base font-bold tabular-nums ${
          accent || "text-slate-900 dark:text-slate-100"
        }`}
      >
        {value}
      </span>
    </div>
  );
}

// Range bounds are either YYYY-MM-DD dates (the DateFilter — whole-day
// semantics) or ISO datetimes (a till session's coverage window —
// sub-day precision); compare each bound at its own granularity.
const inRange = (createdAt, range) => {
  const day = createdAt.slice(0, 10);
  const { from = "", to = "" } = range ?? {};
  if (
    from &&
    (from.length === 10
      ? day < from
      : +new Date(createdAt) < +new Date(from))
  )
    return false;
  if (
    to &&
    (to.length === 10
      ? day > to
      : +new Date(createdAt) > +new Date(to))
  )
    return false;
  return true;
};

export default function BranchReceipts() {
  const { branchId } = useParams();
  const { user, loading: authLoading } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const base = roleBase(user);

  const tokenKey = `ma_branch_token_${branchId}`;
  const infoKey = `ma_branch_info_${branchId}`;
  const posTo = user
    ? `${base}/my-branches/${branchId}`
    : `/branch/${branchId}`;

  const nav = [
    ...(user && canAccessSection(user, "my-branches")
      ? [{ icon: Store, label: "My Branches", to: `${base}/my-branches` }]
      : []),
    { icon: ShoppingBag, label: "Point of Sale", to: posTo },
    { icon: ReceiptText, label: "Receipts", to: `${posTo}/receipts` },
  ];

  const [branch, setBranch] = useState(() => {
    try {
      return JSON.parse(sessionStorage.getItem(infoKey) ?? "null");
    } catch {
      return null;
    }
  });
  const [token, setToken] = useState(() =>
    sessionStorage.getItem(tokenKey)
  );
  // Offline mode mirrors the POS — read cached receipts and queued
  // sales without a branch session.
  const [offlineMode, setOfflineMode] = useState(false);
  const [canOffline, setCanOffline] = useState(false);
  const session = token ?? (offlineMode ? "offline" : null);

  const bcfg = posSettingsOf(branch);
  const payThrough = payThroughLines(bcfg);

  const [sales, setSales] = useState(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState(null);
  const [viewing, setViewing] = useState(null);
  const [openingId, setOpeningId] = useState(null);

  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  const [kind, setKind] = useState("");
  const today = iso(new Date());
  const { range, onRange } = useDateRange({ from: today, to: today });
  // Same till-session filter as the accounts receipts page — a pick
  // scopes the list to the session's coverage window, pre-picked to
  // this branch's freshest till (live when open). The sessions
  // endpoint needs the staff JWT (accounts/production sections), so
  // branch-token-only sessions keep the calendar — `enabled = false`
  // skips the fetch entirely, like the KRA pages.
  const sessionFilter =
    !!user &&
    (canAccessSection(user, "accounts") ||
      canAccessSection(user, "production-management"));
  const {
    sessions,
    session: till,
    sessionId,
    pickSession,
    ready: sessionsReady,
  } = useTillSessionRange(onRange, sessionFilter, true, branchId);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(search), 350);
    return () => clearTimeout(t);
  }, [search]);

  // Branch details for the header (staff-authenticated lookup; branch-only
  // sessions already have them cached from the sign-in response).
  useEffect(() => {
    if (branch || authLoading || !user) return;
    api(`/branches/${branchId}/`)
      .then((b) => {
        setBranch(b);
        sessionStorage.setItem(infoKey, JSON.stringify(b));
      })
      .catch(() => {});
  }, [branch, branchId, infoKey, user, authLoading]);

  // Reconnect the saved default printer — reprints go straight to it.
  // Preload the PDF-print libraries too so a reprint fallback doesn't
  // stall on the lazy chunk.
  useEffect(() => {
    const p = posSettingsOf(branch).printer;
    if (p.enabled && p.auto_connect) autoConnectPrinters(p);
    warmReceiptPdfLibs();
  }, [branch]);

  const printTicket = (sale) => {
    const c = posSettingsOf(branch);
    return printSaleTicket(
      c.printer,
      sale,
      branch,
      c.receipt,
      payThrough
    ).then(
      // Await the fallback print — callers keep #pos-receipt mounted
      // until this resolves (rasterizing a detached node fails).
      (sent) => sent || printReceipt()
    );
  };

  // Queued offline sales merge into the list as QUEUED/SYNC FAILED rows.
  const queuedRows = useCallback(async () => {
    const entries = await queuedReceipts(branchId);
    const q = debounced.trim();
    const queued = entries
      .filter((e) => !kind || e.receipt.kind === kind)
      .filter((e) => {
        if (!q) return true;
        const r = e.receipt;
        return (
          r.receipt_no.includes(q) ||
          (r.client_name ?? "").includes(q) ||
          (r.client_phone ?? "").includes(q)
        );
      })
      .filter((e) => inRange(e.receipt.created_at, range))
      .map((e) => ({
        ...e.receipt,
        id: e.client_ref,
        __queued: true,
        sync_status: e.status,
        sync_error: e.last_error,
      }));

    // A search for a printed OFF-… slip also resolves the cached full
    // receipt (server-side search matches the kept number too — the
    // local copy just adds offline availability and detail payload).
    if (!q) return queued;
    const synced = await syncedReceipts(branchId);
    const extra = synced
      .filter(
        ({ off_no, sale }) =>
          (!kind || sale.kind === kind) &&
          (off_no?.includes(q) ||
            sale.receipt_no?.includes(q) ||
            (sale.client_name ?? "").includes(q) ||
            (sale.client_phone ?? "").includes(q)) &&
          inRange(sale.created_at, range)
      )
      .map(({ off_no, sale }) => ({
        ...sale,
        __local: true,
        // Older syncs were renumbered server-side — tag the printed
        // number only when it differs from the receipt's.
        __synced_from: off_no !== sale.receipt_no ? off_no : null,
      }));
    return [...extra, ...queued];
  }, [branchId, kind, debounced, range]);

  const loadSales = useCallback(
    async (tok, offset = 0) => {
      const params = withRange(range);
      if (kind) params.set("kind", kind);
      if (debounced.trim()) params.set("q", debounced.trim());
      if (offset) params.set("offset", String(offset));
      const qs = params.toString();
      const queued = offset ? [] : await queuedRows();
      // An offline-mode session has no token — read the cached snapshot
      // and queued sales without touching the network.
      if (tok === "offline") {
        const cached = await cacheRead(`receipts:${branchId}:${qs}`);
        setSales(
          [...(cached ?? []), ...queued].sort(
            (a, b) =>
              new Date(b.created_at) - new Date(a.created_at) ||
              (typeof b.id === "number" && typeof a.id === "number"
                ? b.id - a.id
                : String(b.id).localeCompare(String(a.id)))
          )
        );
        setHasMore(false);
        setLoadError(null);
        return;
      }
      try {
        // cachedGet keeps the list readable offline — it returns the
        // last good snapshot for this exact filter when the network
        // is down.
        const page = await cachedGet(
          `receipts:${branchId}:${qs}`,
          `/branches/${branchId}/sales/${qs ? `?${qs}` : ""}`,
          { token: tok === "offline" ? undefined : tok }
        );
        // Latest receipts first — re-sort after each page merge so the
        // list stays descending regardless of API order. Queued rows
        // carry client_ref ids — sort those by created_at only.
        setSales((prev) => {
          const rows = offset ? [...(prev ?? []), ...page] : page;
          const kept = offset
            ? (prev ?? []).filter((s) => s.__queued)
            : queued;
          return [
            ...rows.filter((s) => !s.__queued),
            ...kept,
          ].sort(
            (a, b) =>
              new Date(b.created_at) - new Date(a.created_at) ||
              (typeof b.id === "number" && typeof a.id === "number"
                ? b.id - a.id
                : String(b.id).localeCompare(String(a.id)))
          );
        });
        setHasMore(page.length === PAGE);
        setLoadError(null);
      } catch (err) {
        if (err.status === 401 || err.status === 403) {
          sessionStorage.removeItem(tokenKey);
          setToken(null);
          setOfflineMode(false);
          setSales(null);
        } else {
          setLoadError(isNetworkErr(err) ? null : err.message);
          // Offline with no cache yet — still show the queued sales.
          if (!offset) setSales(queued);
        }
      }
    },
    [branchId, tokenKey, kind, range, debounced, queuedRows]
  );

  useEffect(() => {
    if (session) loadSales(session);
  }, [session, loadSales]);

  // Queue mutations (sale queued / synced / retried) reload the list.
  useEffect(() => {
    const handler = () => {
      if (session) loadSales(session);
    };
    window.addEventListener("ma:outbox", handler);
    return () => window.removeEventListener("ma:outbox", handler);
  }, [session, loadSales]);

  // With no session, offer offline mode when there's cached/queued data.
  useEffect(() => {
    if (token) return;
    (async () => {
      const qs = withRange(range).toString();
      const [cached, queued] = await Promise.all([
        cacheRead(`receipts:${branchId}:${qs}`),
        queuedReceipts(branchId),
      ]);
      setCanOffline(Boolean(cached) || queued.length > 0);
    })();
  }, [token, branchId, range]);

  const loadMore = async () => {
    setLoadingMore(true);
    // Offset counts server rows only — queued offline sales aren't
    // part of the server's pagination.
    const serverRows = (sales ?? []).filter((s) => !s.__queued).length;
    await loadSales(session, serverRows);
    setLoadingMore(false);
  };

  // Summary strip over the list — face value of the loaded rows, the
  // money actually collected on them and what's still owed. Cancelled
  // receipts count apart; payable kinds alone carry a balance.
  const stats = useMemo(() => {
    if (!sales) return null;
    const s = {
      count: sales.length,
      total: 0,
      collected: 0,
      outstanding: 0,
      confirmed: 0,
      queued: 0,
      cancelled: 0,
    };
    for (const sale of sales) {
      if (sale.is_cancelled) {
        s.cancelled += 1;
        continue;
      }
      s.total += Number(sale.total || 0);
      s.collected += Number(sale.amount_paid || 0);
      if (sale.kind === "SALE" || sale.kind === "CREDIT")
        s.outstanding += Math.max(Number(sale.balance ?? 0), 0);
      if (sale.is_confirmed || sale.payment_status === "CONFIRMED")
        s.confirmed += 1;
      if (sale.__queued) s.queued += 1;
    }
    return s;
  }, [sales]);

  // Rows are slim summaries — the full receipt (lines, payments,
  // verification code) is fetched when a row is opened. Queued offline
  // sales already carry their provisional receipt — open it directly.
  const openSale = async (s) => {
    if (s.__queued || s.__local) {
      // Queued sales carry the provisional receipt; synced-lookup rows
      // carry the full server receipt cached at flush time.
      setViewing(s);
      return;
    }
    if (session === "offline") {
      // The full receipt isn't in the list cache — only queued sales
      // carry their receipt locally.
      toast.error("Receipt details need a connection — sign in first.");
      return;
    }
    setOpeningId(s.id);
    try {
      const full = await api(`/branches/${branchId}/sales/${s.id}/`, {
        token: session,
      });
      setViewing(full);
    } catch (err) {
      if (err.status === 401 || err.status === 403) {
        sessionStorage.removeItem(tokenKey);
        setToken(null);
        setOfflineMode(false);
        setSales(null);
      } else {
        toast.error(err.message);
      }
    } finally {
      setOpeningId(null);
    }
  };

  const applyCancelled = useCallback(
    (updated) => {
      setSales((prev) =>
        (prev ?? []).map((s) => (s.id === updated.id ? updated : s))
      );
      setViewing(updated);
      toast.success(
        Number(updated.amount_paid) > 0
          ? `${updated.receipt_no} cancelled — ${fmtMoney(updated.amount_paid)} returned.`
          : `${updated.receipt_no} cancelled.`
      );
    },
    [toast]
  );

  const applyPaid = useCallback(
    (updated) => {
      setSales((prev) =>
        (prev ?? []).map((s) => (s.id === updated.id ? updated : s))
      );
      setViewing(updated);
      toast.success(
        updated.payment_status === "CONFIRMED"
          ? "Payment confirmed — receipt fully paid."
          : "Partial payment recorded."
      );
    },
    [toast]
  );

  /* ---------- locked state ---------- */

  if (!session) {
    return (
      <DashboardLayout nav={nav} title="Receipts">
        <div className="mx-auto max-w-md">
          <Card className="overflow-hidden">
            <div className="flex items-center gap-4 bg-gradient-to-r from-indigo-600 to-violet-600 px-6 py-5 text-white">
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-white/15 ring-1 ring-white/25">
                <Lock className="h-6 w-6" />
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
                tone="indigo"
                className="bg-white/15 text-white ring-white/25"
              >
                LOCKED
              </Badge>
            </div>
            <div className="space-y-4 p-6">
              <p className="text-sm text-slate-500 dark:text-slate-400">
                Log in to this branch to view and reprint its receipts.
              </p>
              <Button className="w-full" onClick={() => navigate(posTo)}>
                <KeyRound className="h-4 w-4" />
                Log in to branch
              </Button>
              {canOffline && (
                <Button
                  variant="secondary"
                  className="w-full"
                  onClick={() => setOfflineMode(true)}
                >
                  <CloudOff className="h-4 w-4" />
                  Work offline — queued receipts available
                </Button>
              )}
            </div>
          </Card>
        </div>
      </DashboardLayout>
    );
  }

  /* ---------- receipts list ---------- */

  return (
    <DashboardLayout
      nav={nav}
      title={`${branch?.name ?? "Branch"} · Receipts`}
      header={
        <BranchHeader branch={branch} badge="RECEIPTS" icon={ReceiptText} />
      }
    >
      <div className="space-y-5">
        {/* filters */}
        <Card className="space-y-3 p-4">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value.toUpperCase())}
              placeholder="SEARCH RECEIPT NO, CLIENT NAME OR PHONE"
              autoComplete="off"
              className={`${inputCls} pl-10 uppercase`}
            />
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2.5 border-t border-slate-100 pt-3 dark:border-white/5">
            {sessionFilter && (!sessionsReady || sessions.length > 0) ? (
              <TillSessionSelect
                sessions={sessions}
                value={sessionId}
                onChange={pickSession}
              />
            ) : (
              <DateFilter onChange={onRange} defaultMode="day" />
            )}
            <div className="flex flex-wrap gap-1.5 sm:ml-auto">
              {["", ...Object.keys(KIND_META)].map((k) => {
                const meta = KIND_META[k];
                const active = kind === k;
                return (
                  <button
                    key={k || "ALL"}
                    type="button"
                    onClick={() => setKind(k)}
                    className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-bold transition-all ${
                      active
                        ? "bg-gradient-to-b from-indigo-600 to-violet-600 text-white shadow-md shadow-indigo-600/25"
                        : "bg-slate-100 text-slate-500 hover:bg-slate-200 dark:bg-white/5 dark:text-slate-400 dark:hover:bg-white/10"
                    }`}
                  >
                    {meta ? <meta.icon className="h-3.5 w-3.5" /> : null}
                    {meta?.label ?? "All"}
                  </button>
                );
              })}
            </div>
          </div>
          <SessionCoverageNote session={till} flat />
        </Card>

        {/* summary strip */}
        {stats && stats.count > 0 && (
          <Card className="overflow-hidden p-0">
            <div className="flex items-stretch overflow-x-auto scroll-slim">
              <div className="flex shrink-0 flex-col justify-center gap-0.5 bg-gradient-to-br from-indigo-600 to-violet-600 px-5 py-3.5 text-white">
                <span className="text-[10px] font-bold uppercase tracking-widest text-indigo-200">
                  Receipts
                </span>
                <span className="font-display text-xl font-bold leading-tight tabular-nums">
                  {fmtMoney(stats.total)}
                </span>
                <span className="mt-0.5 max-w-44 text-[10px] font-medium leading-snug text-indigo-100">
                  {stats.count} in this window
                  {stats.cancelled > 0
                    ? ` · ${stats.cancelled} cancelled`
                    : ""}
                </span>
              </div>
              <div className="flex flex-1 items-stretch divide-x divide-slate-100 dark:divide-white/5">
                <StatCell
                  icon={Banknote}
                  label="Collected"
                  value={fmtMoney(stats.collected)}
                  accent="text-emerald-600 dark:text-emerald-400"
                />
                <StatCell
                  icon={Wallet}
                  label="Outstanding"
                  value={fmtMoney(stats.outstanding)}
                  accent={
                    stats.outstanding > 0
                      ? "text-amber-600 dark:text-amber-400"
                      : ""
                  }
                />
                <StatCell
                  icon={BadgeCheck}
                  label="Confirmed"
                  value={String(stats.confirmed)}
                />
                {stats.queued > 0 && (
                  <StatCell
                    icon={CloudOff}
                    label="Queued offline"
                    value={String(stats.queued)}
                    accent="text-amber-600 dark:text-amber-400"
                  />
                )}
              </div>
            </div>
          </Card>
        )}

        {/* list */}
        {sales === null ? (
          loadError ? (
            <Card>
              <ErrorState
                message={loadError}
                onRetry={() => loadSales(session)}
              />
            </Card>
          ) : (
            <div className="flex justify-center py-16">
              <Spinner />
            </div>
          )
        ) : sales.length === 0 ? (
          <Card>
            <div className="flex flex-col items-center gap-2 px-6 py-16 text-center">
              <ReceiptText className="h-10 w-10 text-slate-300 dark:text-slate-600" />
              <p className="text-sm font-medium text-slate-500 dark:text-slate-400">
                No receipts found.
              </p>
              <p className="text-xs text-slate-400 dark:text-slate-500">
                Completed sales, credits, quotations and gifts appear here
                for viewing and reprinting.
              </p>
            </div>
          </Card>
        ) : (
          <Card className="overflow-hidden p-0">
            {/* Mobile: compact cards — fits the screen, no sideways scroll */}
            <ul className="divide-y divide-slate-100 sm:hidden dark:divide-white/5">
              {sales.map((s) => {
                const meta = KIND_META[s.kind] ?? KIND_META.SALE;
                const balance = Number(s.balance ?? 0);
                return (
                  <li
                    key={s.id}
                    onClick={() => openSale(s)}
                    className={`cursor-pointer px-4 py-3.5 transition-colors ${
                      s.is_cancelled
                        ? "bg-rose-50/40 hover:bg-rose-50/70 dark:bg-rose-500/[0.04] dark:hover:bg-rose-500/[0.07]"
                        : "hover:bg-indigo-50/60 dark:hover:bg-indigo-500/5"
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <p className="font-display text-sm font-bold">
                        {s.receipt_no}
                      </p>
                      <Badge tone={KIND_TONES[s.kind] ?? "slate"}>
                        {meta.label}
                      </Badge>
                      <span className="ml-auto font-semibold tabular-nums">
                        {fmtMoney(s.total)}
                      </span>
                      {s.sync_status === "failed" ? (
                        <button
                          type="button"
                          title={`Retry sync — ${s.sync_error ?? ""}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            retrySale(s.client_ref);
                          }}
                          className="rounded-lg p-1 text-rose-500 transition-colors hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-500/10"
                        >
                          <RefreshCw className="h-4 w-4" />
                        </button>
                      ) : openingId === s.id ? (
                        <Loader2 className="h-4 w-4 animate-spin text-indigo-400" />
                      ) : (
                        <ChevronRight className="h-4 w-4 shrink-0 text-slate-300 dark:text-slate-600" />
                      )}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-slate-400">
                      <span>{fmtDT(s.created_at)}</span>
                      {s.client_name && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="truncate">{s.client_name}</span>
                        </>
                      )}
                      {s.served_by_name && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="truncate">
                            {s.served_by_name}
                          </span>
                        </>
                      )}
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      {s.__queued ? (
                        <span
                          className="inline-block"
                          title={s.sync_error ?? undefined}
                        >
                          <Badge
                            tone={
                              s.sync_status === "failed" ? "rose" : "amber"
                            }
                          >
                            {s.sync_status === "failed"
                              ? "Sync failed"
                              : "Queued"}
                          </Badge>
                        </span>
                      ) : (
                        <PaymentStatusBadge
                          kind={s.kind}
                          status={s.payment_status}
                          cancelled={s.is_cancelled}
                        />
                      )}
                      {balance > 0 && !s.is_cancelled && (
                        <span className="text-[11px] font-semibold tabular-nums text-amber-500">
                          Bal {fmtMoney(balance)}
                        </span>
                      )}
                      {s.__synced_from && (
                        <span className="text-[11px] font-semibold text-amber-600 dark:text-amber-400">
                          was {s.__synced_from}
                        </span>
                      )}
                      <DeliveryBadge delivery={s.delivery} />
                    </div>
                    {s.delivery?.status === "DELIVERED" && (
                      <div className="mt-1 flex items-center gap-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                        <Truck className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">
                          Delivered
                          {s.delivery.delivered_at
                            ? ` ${fmtDT(s.delivery.delivered_at)}`
                            : ""}
                          {s.delivery.rider_name
                            ? ` · ${s.delivery.rider_name}`
                            : ""}
                        </span>
                      </div>
                    )}
                    {s.is_confirmed && (
                      <div className="mt-1 flex items-center gap-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                        <BadgeCheck className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">
                          Confirmed {fmtDT(s.confirmed_at)}
                          {s.confirmed_by_name
                            ? ` · ${s.confirmed_by_name}`
                            : ""}
                        </span>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>

            {/* Tablet / desktop: table */}
            <div className="hidden overflow-x-auto scroll-slim sm:block">
              <table className="w-full min-w-[64rem] text-sm">
                <thead>
                  <tr className="border-b border-slate-200/80 bg-slate-50/60 text-left text-[10px] font-bold uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                    <th className="px-5 py-3">Receipt</th>
                    <th className="px-4 py-3">Client</th>
                    <th className="px-4 py-3">Items</th>
                    <th className="px-4 py-3">Served by</th>
                    <th className="px-4 py-3 text-right">Amount</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Confirmed by</th>
                    <th className="w-10 px-3 py-3" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                  {sales.map((s) => {
                    const meta = KIND_META[s.kind] ?? KIND_META.SALE;
                    const Icon = meta.icon;
                    const balance = Number(s.balance ?? 0);
                    return (
                      <tr
                        key={s.id}
                        onClick={() => openSale(s)}
                        className={`cursor-pointer transition-colors ${
                          s.is_cancelled
                            ? "bg-rose-50/40 hover:bg-rose-50/70 dark:bg-rose-500/[0.04] dark:hover:bg-rose-500/[0.07]"
                            : "hover:bg-indigo-50/60 dark:hover:bg-indigo-500/5"
                        }`}
                      >
                        <td className="px-5 py-3.5">
                          <div className="flex items-center gap-3">
                            <span
                              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                                KIND_ICON_CLS[s.kind] ?? KIND_ICON_CLS.SALE
                              }`}
                            >
                              <Icon className="h-4 w-4" />
                            </span>
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="font-display font-bold">
                                  {s.receipt_no}
                                </span>
                                <Badge
                                  tone={KIND_TONES[s.kind] ?? "slate"}
                                >
                                  {meta.label}
                                </Badge>
                              </div>
                              <p className="mt-0.5 whitespace-nowrap text-xs text-slate-400 dark:text-slate-500">
                                {fmtDT(s.created_at)}
                                {s.__synced_from && (
                                  <span className="font-semibold text-amber-600 dark:text-amber-400">
                                    {" "}
                                    · was {s.__synced_from}
                                  </span>
                                )}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3.5">
                          {s.client_name ? (
                            <div className="min-w-0">
                              <p className="truncate font-medium">
                                {s.client_name}
                              </p>
                              {s.client_phone && (
                                <p className="truncate text-xs text-slate-400">
                                  {s.client_phone}
                                </p>
                              )}
                            </div>
                          ) : (
                            <span className="text-slate-300 dark:text-slate-600">
                              Walk-in
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3.5 tabular-nums text-slate-500 dark:text-slate-400">
                          {s.lines?.length ?? s.line_count ?? 0}
                        </td>
                        <td className="px-4 py-3.5 text-slate-500 dark:text-slate-400">
                          {s.served_by_name ?? (
                            <span className="text-slate-300 dark:text-slate-600">
                              —
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3.5 text-right">
                          <p className="font-semibold tabular-nums">
                            {fmtMoney(s.total)}
                          </p>
                          {balance > 0 && !s.is_cancelled && (
                            <p className="text-xs font-medium tabular-nums text-amber-500">
                              Bal {fmtMoney(balance)}
                            </p>
                          )}
                        </td>
                        <td className="px-4 py-3.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {s.__queued ? (
                              <span
                                className="inline-block"
                                title={s.sync_error ?? undefined}
                              >
                                <Badge
                                  tone={
                                    s.sync_status === "failed"
                                      ? "rose"
                                      : "amber"
                                  }
                                >
                                  {s.sync_status === "failed"
                                    ? "Sync failed"
                                    : "Queued"}
                                </Badge>
                              </span>
                            ) : (
                              <PaymentStatusBadge
                                kind={s.kind}
                                status={s.payment_status}
                                cancelled={s.is_cancelled}
                              />
                            )}
                            <DeliveryBadge delivery={s.delivery} />
                          </div>
                          {s.delivery?.status === "DELIVERED" && (
                            <p className="mt-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                              {s.delivery.delivered_at
                                ? fmtDT(s.delivery.delivered_at)
                                : ""}
                              {s.delivery.rider_name
                                ? ` · ${s.delivery.rider_name}`
                                : ""}
                            </p>
                          )}
                        </td>
                        <td className="px-4 py-3.5">
                          {s.is_confirmed ? (
                            <div className="flex items-start gap-1.5">
                              <BadgeCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
                              <div className="min-w-0">
                                <p className="truncate font-medium text-slate-700 dark:text-slate-200">
                                  {s.confirmed_by_name ?? "Confirmed"}
                                </p>
                                <p className="whitespace-nowrap text-[11px] text-slate-400 dark:text-slate-500">
                                  {fmtDT(s.confirmed_at)}
                                </p>
                              </div>
                            </div>
                          ) : (
                            <span className="text-slate-300 dark:text-slate-600">
                              —
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-3.5 text-slate-300 dark:text-slate-600">
                          {s.sync_status === "failed" ? (
                            <button
                              type="button"
                              title={`Retry sync — ${s.sync_error ?? ""}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                retrySale(s.client_ref);
                              }}
                              className="rounded-lg p-1 text-rose-500 transition-colors hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-500/10"
                            >
                              <RefreshCw className="h-4 w-4" />
                            </button>
                          ) : openingId === s.id ? (
                            <Loader2 className="h-4 w-4 animate-spin text-indigo-400" />
                          ) : (
                            <Printer className="h-4 w-4" />
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 px-5 py-3 dark:border-white/5">
              <p className="text-xs text-slate-400 dark:text-slate-500">
                {sales.length} receipt{sales.length === 1 ? "" : "s"}
                {hasMore ? " loaded" : ""} · Total{" "}
                <span className="font-semibold text-slate-600 tabular-nums dark:text-slate-300">
                  {fmtMoney(
                    sales
                      .filter((s) => !s.is_cancelled)
                      .reduce((a, s) => a + Number(s.total || 0), 0)
                  )}
                </span>
              </p>
              {hasMore && (
                <Button
                  variant="secondary"
                  loading={loadingMore}
                  onClick={loadMore}
                >
                  Load older receipts
                </Button>
              )}
            </div>
          </Card>
        )}
      </div>

      {viewing && (
        <ReceiptModal
          sale={viewing}
          branch={branch}
          onClose={() => setViewing(null)}
          reprinted
          autoPrint={false}
          onPrint={() => printTicket(viewing)}
          printEndpoint={
            viewing.__queued ||
            viewing.__local ||
            viewing.pending_sync ||
            session === "offline"
              ? undefined
              : `/branches/${branchId}/sales/${viewing.id}/reprint/`
          }
          printToken={session === "offline" ? undefined : session}
          printLabel="Reprint"
          closeLabel="Close"
          onCancelled={
            viewing.pending_sync ? undefined : applyCancelled
          }
          cancelToken={
            viewing.pending_sync || session === "offline"
              ? undefined
              : session
          }
          onPaid={
            viewing.pending_sync || viewing.__queued
              ? undefined
              : applyPaid
          }
          payToken={
            viewing.pending_sync || session === "offline"
              ? undefined
              : session
          }
          onRefresh={
            viewing.pending_sync || viewing.__queued || viewing.__local
              ? undefined
              : () => openSale(viewing)
          }
          settings={bcfg.receipt}
          payThrough={payThrough}
          paper={bcfg.printer.paper}
        />
      )}
    </DashboardLayout>
  );
}
