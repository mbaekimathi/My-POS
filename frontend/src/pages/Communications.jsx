import {
  CheckCircle2,
  Clock,
  MessagesSquare,
  MinusCircle,
  RefreshCw,
  RotateCw,
  Search,
  Send,
  Wallet,
  XCircle,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useLocation, useNavigate } from "react-router-dom";
import ComposeMessageModal from "../components/ComposeMessageModal";
import DashboardLayout from "../components/DashboardLayout";
import ModalShell from "../components/ModalShell";
import PageHero from "../components/PageHero";
import {
  Badge,
  Button,
  Card,
  ErrorState,
  Spinner,
  StatCard,
} from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { api, roleBase } from "../lib/api";
import { commsNav } from "../lib/commsNav";

const TRIGGER_META = {
  CHECKOUT: { label: "Checkout", tone: "indigo" },
  DELIVERY: { label: "Delivery", tone: "sky" },
  STOCK: { label: "Stock", tone: "amber" },
  REPORT: { label: "Report", tone: "violet" },
  MANUAL: { label: "Manual", tone: "fuchsia" },
};

const STATUS_META = {
  SENT: { label: "Sent", tone: "emerald", icon: CheckCircle2 },
  FAILED: { label: "Failed", tone: "rose", icon: XCircle },
  SKIPPED: { label: "Skipped", tone: "slate", icon: MinusCircle },
  QUEUED: { label: "Queued", tone: "sky", icon: Clock },
  SENDING: { label: "Sending", tone: "sky", icon: Send },
};

// Still in flight — the live poll keeps ticking while a batch has
// rows in either state.
const IN_FLIGHT = new Set(["QUEUED", "SENDING"]);

// The gateways /communications/balance/ can report credit for.
const SMS_PROVIDER_LABELS = {
  africastalking: "Africa's Talking",
  twilio: "Twilio",
  blessedtexts: "BlessedTexts",
};

const EVENT_LABELS = {
  DISPATCHED: "Delivery booked",
  EN_ROUTE: "On the way",
  DELIVERED: "Delivered",
  CANCELLED: "Cancelled",
  IN: "Stock received",
  OUT: "Stock issued",
  TRADE: "Trade out",
  LOW: "Low stock",
  TILL_CLOSE: "Till closed",
  TEST: "Test send",
  SALE: "Sale",
  CREDIT: "Credit sale",
  QUOTATION: "Quotation",
  GIFT: "Gift",
};

export const fmtTime = (iso) =>
  iso
    ? new Date(iso).toLocaleString("en-GB", {
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "—";

const inputCls =
  "rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-4 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-200";

// One trigger batch (till report to every admin, a broadcast…) logs a
// row per recipient under a shared dedupe_key — the list folds those
// into a single message row with an aggregate status.
const groupLogs = (logs) => {
  const order = [];
  const map = new Map();
  for (const log of logs) {
    const key = log.dedupe_key || `log:${log.id}`;
    let g = map.get(key);
    if (!g) {
      g = { key, rows: [] };
      map.set(key, g);
      order.push(g);
    }
    g.rows.push(log);
  }
  return order;
};

const groupStatus = (rows, batch) => {
  const counts =
    batch ??
    rows.reduce(
      (m, r) => ({ ...m, [r.status]: (m[r.status] ?? 0) + 1 }),
      {}
    );
  const present = ["SENT", "FAILED", "SKIPPED", "QUEUED", "SENDING"].filter(
    (s) => counts[s]
  );
  if (present.length === 1) {
    return STATUS_META[present[0]] ?? STATUS_META.SKIPPED;
  }
  const total = batch?.total ?? rows.length;
  const sent = counts.SENT ?? 0;
  const failed = counts.FAILED ?? 0;
  // Sends still in flight — the batch badge reads as progress.
  if (counts.QUEUED || counts.SENDING) {
    return {
      label: `Sending ${sent}/${total}`,
      tone: "sky",
      icon: Send,
    };
  }
  // Settled batch — report delivered vs failed counts plainly.
  const parts = [`${sent}/${total} sent`];
  if (failed) parts.push(`${failed} failed`);
  if (counts.SKIPPED) parts.push(`${counts.SKIPPED} skipped`);
  return {
    label: parts.join(" · "),
    tone: failed ? "rose" : "amber",
    icon: Send,
  };
};

// A short reason for the Status column — the raw detail carries
// gateway noise (`HTTP 422: {"status_code":…,"status_desc":"…"}`),
// so unwrap the provider's own message where there is one. RESEND /
// TEST prefixes and the HTTP status line come off first.
const statusReason = (detail) => {
  let d = (detail || "").trim();
  if (!d) return "";
  d = d.replace(/^(?:RESEND|TEST)\s+—\s*/, "").replace(/^HTTP\s+\d+:\s*/i, "");
  const m = d.match(/\{.*\}/s);
  if (m) {
    try {
      const j = JSON.parse(m[0]);
      const r = Array.isArray(j) ? j[0] : j;
      const msg =
        r?.status_desc ??
        r?.status_message ??
        r?.statusMessage ??
        r?.Message ??
        r?.message ??
        r?.error;
      d = msg ? String(msg) : d.replace(m[0], "").trim();
    } catch {
      /* not JSON — keep the text as-is */
    }
  }
  return d;
};

// The reason a group's badge should carry under it — the first failed
// row's detail (skipped rows get theirs too; sent/queued have none).
const groupReason = (rows) => {
  const r =
    rows.find((x) => x.status === "FAILED") ??
    rows.find((x) => x.status === "SKIPPED");
  return r ? statusReason(r.detail) : "";
};

const recipientLine = (rows, total) => {
  if (total === 1) {
    const r = rows[0];
    return (
      [r.recipient_name, r.recipient].filter(Boolean).join(" · ") ||
      "No recipient"
    );
  }
  const names = rows
    .map((r) => r.recipient_name || r.recipient)
    .filter(Boolean);
  const preview = names.slice(0, 2).join(" · ");
  const extra =
    total > Math.min(2, names.length)
      ? ` +${total - Math.min(2, names.length)} more`
      : "";
  return `${total} recipients${names.length ? ` — ${preview}${extra}` : ""}`;
};

export function TriggerBadge({ trigger, event }) {
  const meta = TRIGGER_META[trigger] ?? { label: trigger, tone: "slate" };
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <Badge tone={meta.tone}>{meta.label}</Badge>
      {event && (
        <span className="text-[11px] font-medium text-slate-400">
          {EVENT_LABELS[event] ?? event}
        </span>
      )}
    </span>
  );
}

function LogDetailModal({ log, onClose, onResend, resending, batchTick }) {
  const meta = STATUS_META[log.status] ?? STATUS_META.SKIPPED;
  const StatusIcon = meta.icon;
  const [batch, setBatch] = useState(null);

  // A batch send (till report to every admin, a broadcast…) stamps its
  // rows with one dedupe_key — pull the siblings so the popup can name
  // everyone the message went to and how each send fared. While the
  // batch still has queued sends, keep ticking the lightweight ?poll=
  // endpoint (row status/detail only) so the badges flip live without
  // re-running the full fetch.
  useEffect(() => {
    let live = true;
    let inFlight = true;
    if (!log.dedupe_key) return undefined;
    const key = encodeURIComponent(log.dedupe_key);
    api(`/communications/?dedupe=${key}`)
      .then((d) => {
        if (!live) return;
        const rows = d?.logs ?? [];
        inFlight = rows.some((s) => IN_FLIGHT.has(s.status));
        setBatch(rows);
      })
      .catch(() => {
        if (live) setBatch([]);
      });
    const t = setInterval(() => {
      if (!inFlight) return;
      api(`/communications/?poll=${key}`)
        .then((d) => {
          if (!live) return;
          const rows = d?.rows ?? [];
          inFlight = rows.some((r) => IN_FLIGHT.has(r.status));
          const byId = new Map(rows.map((r) => [r.id, r]));
          setBatch((prev) =>
            (prev ?? []).map((s) =>
              byId.has(s.id) ? { ...s, ...byId.get(s.id) } : s
            )
          );
        })
        .catch(() => {});
    }, 2500);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [log.id, log.dedupe_key, batchTick]);

  const batchRows = (batch ?? []).filter(
    (s) => s.dedupe_key === log.dedupe_key
  );
  const batchDelivered = batchRows.filter(
    (s) => s.status === "SENT"
  ).length;
  // Failed sends pin to the top of the list — the rows that need a
  // resend — then still-queued sends, then the delivered/skipped.
  const rank = { FAILED: 0, SENDING: 1, QUEUED: 2 };
  const orderedRows = [...batchRows].sort(
    (a, b) => (rank[a.status] ?? 2) - (rank[b.status] ?? 2)
  );
  const failedIds = (batchRows.length ? batchRows : [log])
    .filter((s) => s.status === "FAILED" && s.recipient)
    .map((s) => s.id);

  return (
    <ModalShell
      icon={MessagesSquare}
      title={`${TRIGGER_META[log.trigger]?.label ?? log.trigger} message`}
      sub={`${log.template_name || "Message"} · ${fmtTime(log.created_at)}`}
      onClose={onClose}
      actions={
        failedIds.length ? (
          <Button
            variant="secondary"
            size="sm"
            onClick={() =>
              onResend(
                log.dedupe_key
                  ? { dedupe: log.dedupe_key }
                  : { ids: failedIds }
              )
            }
            disabled={resending}
          >
            <RotateCw
              className={`h-4 w-4 ${resending ? "animate-spin" : ""}`}
            />
            {failedIds.length > 1
              ? `Resend ${failedIds.length} failed`
              : "Resend"}
          </Button>
        ) : null
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <TriggerBadge trigger={log.trigger} event={log.event} />
          <Badge tone={meta.tone}>
            <StatusIcon className="h-3.5 w-3.5" />
            {meta.label}
          </Badge>
        </div>
        <div className="rounded-xl bg-slate-50 p-4 text-sm leading-relaxed text-slate-700 dark:bg-white/5 dark:text-slate-200">
          {log.message}
        </div>
        <dl className="grid gap-x-6 gap-y-2.5 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Recipient
            </dt>
            <dd className="font-medium">
              {log.recipient_name || log.recipient || "—"}
              {log.recipient_name && (
                <span className="block text-xs font-normal text-slate-400">
                  {[log.recipient, log.recipient_kind]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              )}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Branch
            </dt>
            <dd className="font-medium">{log.branch_name || "—"}</dd>
          </div>
          <div>
            <dt className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Receipt
            </dt>
            <dd className="font-medium">{log.receipt_no || "—"}</dd>
          </div>
          <div>
            <dt className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Sent at
            </dt>
            <dd className="font-medium">{fmtTime(log.created_at)}</dd>
          </div>
        </dl>
        {batchRows.length > 1 && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Sent to
              </h4>
              <span className="text-[11px] font-medium text-slate-400">
                {batchDelivered} of {batchRows.length} delivered
              </span>
            </div>
            <ul className="divide-y divide-slate-100 rounded-xl border border-slate-100 dark:divide-white/5 dark:border-white/10">
              {orderedRows.map((s) => {
                const sm = STATUS_META[s.status] ?? STATUS_META.SKIPPED;
                const SIcon = sm.icon;
                const reason =
                  (s.status === "FAILED" || s.status === "SKIPPED") &&
                  statusReason(s.detail);
                return (
                  <li
                    key={s.id}
                    className="flex items-center justify-between gap-3 px-3.5 py-2"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">
                        {s.recipient_name || s.recipient || "No recipient"}
                      </p>
                      <p className="truncate text-[11px] text-slate-400">
                        {[
                          s.recipient_name ? s.recipient : "",
                          s.recipient_kind,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                      {reason && (
                        <p
                          className="truncate text-[11px] font-medium text-rose-500 dark:text-rose-400"
                          title={reason}
                        >
                          {reason}
                        </p>
                      )}
                    </div>
                    <Badge tone={sm.tone}>
                      <SIcon className="h-3.5 w-3.5" />
                      {sm.label}
                    </Badge>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
        {log.detail && (
          <p
            className={`rounded-xl px-3.5 py-2.5 text-xs font-medium ${
              log.status === "SENT"
                ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300"
                : log.status === "FAILED"
                  ? "bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-300"
                  : "bg-slate-100 text-slate-600 dark:bg-white/5 dark:text-slate-300"
            }`}
          >
            {log.detail}
          </p>
        )}
      </div>
    </ModalShell>
  );
}

export default function Communications({ openCompose = false }) {
  const { user } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const [logs, setLogs] = useState([]);
  const [stats, setStats] = useState(null);
  const [balance, setBalance] = useState();
  const [batches, setBatches] = useState({});
  const [hasMore, setHasMore] = useState(false);
  const [nextOffset, setNextOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState(null);
  const [detail, setDetail] = useState(null);
  const [compose, setCompose] = useState(false);
  // Bumps on each resend — an open batch popup refetches so the
  // retried rows' fresh QUEUED state restarts its live ticking.
  const [batchTick, setBatchTick] = useState(0);
  const [resending, setResending] = useState(() => new Set());
  // A stat-card click opens the page filtered in a new tab — the
  // ?status=/&trigger= params land here as the initial filters.
  const [trigger, setTrigger] = useState(() => {
    const v = new URLSearchParams(location.search).get("trigger") ?? "";
    return v in TRIGGER_META ? v : "";
  });
  const [statusF, setStatusF] = useState(() => {
    const v = new URLSearchParams(location.search).get("status") ?? "";
    return v in STATUS_META ? v : "";
  });
  const [q, setQ] = useState("");
  const debouncedQ = useRef(q);

  const load = useCallback(
    async (offset = 0, append = false) => {
      const params = new URLSearchParams();
      if (trigger) params.set("trigger", trigger);
      if (statusF) params.set("status", statusF);
      if (debouncedQ.current) params.set("q", debouncedQ.current);
      if (offset) params.set("offset", String(offset));
      const data = await api(`/communications/?${params}`);
      setStats(data?.stats ?? null);
      setNextOffset(data?.next_offset ?? 0);
      setBatches((prev) =>
        append ? { ...prev, ...(data?.batches ?? {}) } : (data?.batches ?? {})
      );
      setHasMore(Boolean(data?.has_more));
      setLogs((prev) =>
        append ? [...prev, ...(data?.logs ?? [])] : (data?.logs ?? [])
      );
    },
    [trigger, statusF]
  );

  // The gateway's remaining SMS credit — its own card, refreshed with
  // the list and re-checkable on click.
  const loadBalance = useCallback(() => {
    api("/communications/balance/")
      .then((d) => setBalance(d))
      .catch(() =>
        setBalance({ ok: false, detail: "Balance check failed" })
      );
  }, []);

  useEffect(() => {
    loadBalance();
  }, [loadBalance]);

  useEffect(() => {
    if (openCompose) setCompose(true);
  }, [openCompose]);

  const closeCompose = () => {
    setCompose(false);
    if (openCompose) {
      navigate(`${roleBase(user)}/communications`, { replace: true });
    }
  };

  useEffect(() => {
    debouncedQ.current = q;
    setLoading(true);
    setError(null);
    const t = setTimeout(() => {
      load()
        .catch((err) => {
          setError(err.message);
          setLogs([]);
        })
        .finally(() => setLoading(false));
    }, 250);
    return () => clearTimeout(t);
  }, [load, q]);

  const refresh = () => {
    setLoading(true);
    loadBalance();
    load()
      .catch((err) => toast.error(err.message))
      .finally(() => setLoading(false));
  };

  // A broadcast fills in off-thread — while any loaded batch still has
  // queued sends, tick the lightweight ?poll= endpoint (per-key tallies
  // + row status/detail only — the full group-paged list is far
  // heavier) so badges count up live without the page spinner. When
  // nothing is left queued, one final full load resyncs the stat
  // cards. Stuck QUEUED rows are swept to FAILED after 5 min
  // server-side, so this always settles.
  useEffect(() => {
    const keys = Object.keys(batches).filter(
      (k) =>
        (batches[k]?.QUEUED ?? 0) + (batches[k]?.SENDING ?? 0) > 0
    );
    if (!keys.length) return;
    const t = setTimeout(() => {
      const qs = keys.map(encodeURIComponent).join(",");
      api(`/communications/?poll=${qs}`)
        .then((d) => {
          setBatches((prev) => ({ ...prev, ...(d?.batches ?? {}) }));
          const byId = new Map((d?.rows ?? []).map((r) => [r.id, r]));
          if (byId.size) {
            setLogs((prev) =>
              prev.map((l) =>
                byId.has(l.id) ? { ...l, ...byId.get(l.id) } : l
              )
            );
          }
          if (
            !keys.some(
              (k) =>
                (d?.batches?.[k]?.QUEUED ?? 0) +
                  (d?.batches?.[k]?.SENDING ?? 0) >
                0
            )
          ) {
            load().catch(() => {});
          }
        })
        .catch(() => {});
    }, 2500);
    return () => clearTimeout(t);
  }, [batches, load]);

  const loadMore = async () => {
    setLoadingMore(true);
    try {
      await load(nextOffset, true);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoadingMore(false);
    }
  };

  // Failed rows resend off-thread — they flip back to QUEUED the
  // moment the call lands, so refresh right away and let the live
  // poll carry the retries as they go out. `batchTick` refetches an
  // open detail popup's recipient list.
  const resend = async ({ ids = [], dedupe }) => {
    const keys = dedupe ? [].concat(dedupe) : [];
    const tokens = [...keys, ...ids];
    setResending((s) => new Set([...s, ...tokens]));
    try {
      const data = await api("/communications/resend/", {
        method: "POST",
        body: {
          ...(keys.length
            ? { dedupe: keys.length === 1 ? keys[0] : keys }
            : {}),
          ...(ids.length ? { ids } : {}),
        },
      });
      if (data?.queued) {
        toast.success(
          `Resending ${data.queued} message${data.queued === 1 ? "" : "s"} — the list updates as they go out.`
        );
      } else {
        toast.error(
          "Nothing to resend — only failed messages with a recipient can be retried."
        );
      }
      setBatchTick((t) => t + 1);
      refresh();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setResending((s) => {
        const next = new Set(s);
        tokens.forEach((i) => next.delete(i));
        return next;
      });
    }
  };

  // Rows of one send batch share a dedupe_key — fold them into a
  // single message row (recipients + aggregate status).
  const groups = useMemo(() => groupLogs(logs), [logs]);

  // A batch's failed rows outnumber the slice the list ships — send
  // the dedupe keys (the server retries the whole batch) plus the
  // failed singleton ids; mixed groups are covered by both.
  const resendAllFailed = () => {
    const keys = [];
    const ids = [];
    for (const g of groups) {
      const failed =
        (batches[g.key]?.FAILED ??
          g.rows.filter((r) => r.status === "FAILED").length) > 0;
      if (!failed) continue;
      if (g.key.startsWith("log:")) {
        ids.push(
          ...g.rows
            .filter((r) => r.status === "FAILED" && r.recipient)
            .map((r) => r.id)
        );
      } else {
        keys.push(g.key);
      }
    }
    resend({ dedupe: keys, ids });
  };

  const anyResendable = groups.some((g) => {
    if ((batches[g.key]?.FAILED ?? 0) > 0) return true;
    return g.rows.some((r) => r.status === "FAILED" && r.recipient);
  });

  return (
    <DashboardLayout nav={commsNav(user)} title="Communications">
      <div className="mx-auto max-w-6xl space-y-6">
        <PageHero
          icon={MessagesSquare}
          title="Communications"
          sub="SMS messages sent to clients and staff — with their delivery status."
          actions={
            <>
              {anyResendable && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={resendAllFailed}
                  disabled={resending.size > 0}
                >
                  <RotateCw
                    className={`h-4 w-4 ${resending.size ? "animate-spin" : ""}`}
                  />
                  Resend failed
                </Button>
              )}
              <Button
                variant="secondary"
                size="sm"
                onClick={refresh}
                disabled={loading}
              >
                <RefreshCw
                  className={`h-4 w-4 ${loading ? "animate-spin" : ""}`}
                />
                Refresh
              </Button>
            </>
          }
        />

        {/* Stat cards — each opens its slice of the log in a new tab;
            the balance card re-checks the gateway's credit on click */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-5">
          <StatCard
            icon={Send}
            label="Total messages"
            value={
              stats
                ? (stats.SENT ?? 0) +
                  (stats.FAILED ?? 0) +
                  (stats.SKIPPED ?? 0) +
                  (stats.QUEUED ?? 0)
                : "—"
            }
            tone="indigo"
            hint="Open all messages in a new tab"
            onClick={() =>
              window.open(`${roleBase(user)}/communications`, "_blank")
            }
          />
          <StatCard
            icon={CheckCircle2}
            label="Sent"
            value={stats ? (stats.SENT ?? 0) : "—"}
            tone="emerald"
            hint="Open sent messages in a new tab"
            onClick={() =>
              window.open(
                `${roleBase(user)}/communications?status=SENT`,
                "_blank"
              )
            }
          />
          <StatCard
            icon={XCircle}
            label="Failed"
            value={stats ? (stats.FAILED ?? 0) : "—"}
            tone="rose"
            hint="Open failed messages in a new tab"
            onClick={() =>
              window.open(
                `${roleBase(user)}/communications?status=FAILED`,
                "_blank"
              )
            }
          />
          <StatCard
            icon={MinusCircle}
            label="Skipped"
            value={stats ? (stats.SKIPPED ?? 0) : "—"}
            tone="amber"
            hint="Open skipped messages in a new tab"
            onClick={() =>
              window.open(
                `${roleBase(user)}/communications?status=SKIPPED`,
                "_blank"
              )
            }
          />
          <StatCard
            icon={Wallet}
            label="SMS balance"
            value={balance?.ok ? balance.balance : "—"}
            tone="violet"
            sub={
              balance === undefined
                ? "Checking credit…"
                : balance?.ok
                  ? (SMS_PROVIDER_LABELS[balance.provider] ?? "SMS gateway")
                  : balance?.detail || "Balance unavailable"
            }
            hint="Check the SMS credit balance again"
            onClick={loadBalance}
          />
        </div>

        {/* Filters */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search message or phone…"
              className={`${inputCls} w-56 pl-8`}
            />
          </div>
          <select
            value={trigger}
            onChange={(e) => setTrigger(e.target.value)}
            className={inputCls}
          >
            <option value="">All triggers</option>
            {Object.entries(TRIGGER_META).map(([v, m]) => (
              <option key={v} value={v}>
                {m.label}
              </option>
            ))}
          </select>
          <select
            value={statusF}
            onChange={(e) => setStatusF(e.target.value)}
            className={inputCls}
          >
            <option value="">All statuses</option>
            {Object.entries(STATUS_META).map(([v, m]) => (
              <option key={v} value={v}>
                {m.label}
              </option>
            ))}
          </select>
        </div>

        <Card className="overflow-hidden">
          {loading ? (
            <div className="flex justify-center py-16">
              <Spinner className="h-8 w-8" />
            </div>
          ) : error ? (
            <ErrorState message={error} onRetry={refresh} />
          ) : !logs.length ? (
            <div className="flex flex-col items-center gap-2 px-6 py-16 text-center">
              <MessagesSquare className="h-10 w-10 text-slate-300 dark:text-slate-600" />
              <p className="text-sm font-medium text-slate-500 dark:text-slate-400">
                No messages yet — activate a message template under Comm.
                Settings and it sends when its trigger fires.
              </p>
            </div>
          ) : (
            <>
              {/* Mobile cards */}
              <div className="divide-y divide-slate-100 md:hidden dark:divide-white/5">
                {groups.map((g) => {
                  const log = g.rows[0];
                  const batch = batches[g.key];
                  const total = batch?.total ?? g.rows.length;
                  const meta = groupStatus(g.rows, batch);
                  const StatusIcon = meta.icon;
                  const failedInGroup = g.rows.filter(
                    (r) => r.status === "FAILED" && r.recipient
                  );
                  const canResend =
                    failedInGroup.length > 0 || (batch?.FAILED ?? 0) > 0;
                  const resendBusy =
                    resending.has(g.key) ||
                    failedInGroup.some((r) => resending.has(r.id));
                  return (
                    <div
                      key={g.key}
                      onClick={() => setDetail(log)}
                      className="block w-full cursor-pointer space-y-1.5 px-4 py-3 text-left transition-colors hover:bg-slate-50 dark:hover:bg-white/5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <TriggerBadge trigger={log.trigger} event={log.event} />
                        <span className="inline-flex flex-col items-end gap-1">
                          <span className="inline-flex items-center gap-1.5">
                            {canResend && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  resend(
                                    log.dedupe_key
                                      ? { dedupe: log.dedupe_key }
                                      : { ids: failedInGroup.map((r) => r.id) }
                                  );
                                }}
                                disabled={resendBusy}
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-0.5 text-[11px] font-semibold text-slate-600 transition-colors hover:bg-white disabled:opacity-50 dark:border-white/10 dark:text-slate-300 dark:hover:bg-white/10"
                              >
                                <RotateCw
                                  className={`h-3 w-3 ${resendBusy ? "animate-spin" : ""}`}
                                />
                                Resend
                              </button>
                            )}
                            <Badge tone={meta.tone}>
                              <StatusIcon className="h-3.5 w-3.5" />
                              {meta.label}
                            </Badge>
                          </span>
                          {groupReason(g.rows) && (
                            <span
                              className={`line-clamp-2 max-w-[12rem] text-right text-[11px] font-medium leading-snug ${
                                g.rows.some((r) => r.status === "FAILED")
                                  ? "text-rose-500 dark:text-rose-400"
                                  : "text-slate-400"
                              }`}
                            >
                              {groupReason(g.rows)}
                            </span>
                          )}
                        </span>
                      </div>
                      <p className="line-clamp-2 text-xs text-slate-600 dark:text-slate-300">
                        {log.message}
                      </p>
                      <p className="text-[11px] text-slate-400">
                        {recipientLine(g.rows, total)} · {fmtTime(log.created_at)}
                        {log.branch_name ? ` · ${log.branch_name}` : ""}
                      </p>
                    </div>
                  );
                })}
              </div>
              {/* Desktop table */}
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-slate-100 text-left text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:border-white/5">
                      <th className="px-4 py-3">When</th>
                      <th className="px-4 py-3">Trigger</th>
                      <th className="px-4 py-3">Message</th>
                      <th className="px-4 py-3">Recipient</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3">
                        <span className="sr-only">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-50 dark:divide-white/5">
                    {groups.map((g) => {
                      const log = g.rows[0];
                      const batch = batches[g.key];
                      const total = batch?.total ?? g.rows.length;
                      const meta = groupStatus(g.rows, batch);
                      const StatusIcon = meta.icon;
                      const failedInGroup = g.rows.filter(
                        (r) => r.status === "FAILED" && r.recipient
                      );
                      const canResend =
                        failedInGroup.length > 0 ||
                        (batch?.FAILED ?? 0) > 0;
                      const resendBusy =
                        resending.has(g.key) ||
                        failedInGroup.some((r) => resending.has(r.id));
                      const names = g.rows
                        .map((r) => r.recipient_name || r.recipient)
                        .filter(Boolean);
                      const namesPreview =
                        names.slice(0, 3).join(" · ") +
                        (total > 3 ? ` +${total - 3} more` : "");
                      return (
                        <tr
                          key={g.key}
                          onClick={() => setDetail(log)}
                          className="cursor-pointer transition-colors hover:bg-slate-50/70 dark:hover:bg-white/5"
                        >
                          <td className="whitespace-nowrap px-4 py-3 text-xs text-slate-500">
                            {fmtTime(log.created_at)}
                          </td>
                          <td className="px-4 py-3">
                            <TriggerBadge
                              trigger={log.trigger}
                              event={log.event}
                            />
                          </td>
                          <td className="max-w-md px-4 py-3">
                            <p className="line-clamp-2 text-xs text-slate-600 dark:text-slate-300">
                              {log.message}
                            </p>
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-xs font-medium">
                            {total > 1 ? (
                              <>
                                {total} recipients
                                {(namesPreview || log.branch_name) && (
                                  <span className="block text-[11px] font-normal text-slate-400">
                                    {[namesPreview, log.branch_name]
                                      .filter(Boolean)
                                      .join(" · ")}
                                  </span>
                                )}
                              </>
                            ) : (
                              <>
                                {log.recipient_name ||
                                  log.recipient ||
                                  "—"}
                                {(log.recipient_name ||
                                  log.branch_name) && (
                                  <span className="block text-[11px] font-normal text-slate-400">
                                    {[
                                      log.recipient_name
                                        ? log.recipient
                                        : "",
                                      log.branch_name,
                                    ]
                                      .filter(Boolean)
                                      .join(" · ")}
                                  </span>
                                )}
                              </>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            <Badge tone={meta.tone}>
                              <StatusIcon className="h-3.5 w-3.5" />
                              {meta.label}
                            </Badge>
                            {groupReason(g.rows) && (
                              <p
                                className={`mt-1 line-clamp-2 max-w-[12rem] text-[11px] font-medium leading-snug ${
                                  g.rows.some((r) => r.status === "FAILED")
                                    ? "text-rose-500 dark:text-rose-400"
                                    : "text-slate-400"
                                }`}
                              >
                                {groupReason(g.rows)}
                              </p>
                            )}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3">
                            {canResend && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  resend(
                                    log.dedupe_key
                                      ? { dedupe: log.dedupe_key }
                                      : {
                                          ids: failedInGroup.map(
                                            (r) => r.id
                                          ),
                                        }
                                  );
                                }}
                                disabled={resendBusy}
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-0.5 text-[11px] font-semibold text-slate-600 transition-colors hover:bg-white disabled:opacity-50 dark:border-white/10 dark:text-slate-300 dark:hover:bg-white/10"
                              >
                                <RotateCw
                                  className={`h-3 w-3 ${resendBusy ? "animate-spin" : ""}`}
                                />
                                Resend
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {hasMore && (
                <div className="flex justify-center border-t border-slate-100 px-4 py-3 dark:border-white/5">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={loadMore}
                    loading={loadingMore}
                  >
                    Load more
                  </Button>
                </div>
              )}
            </>
          )}
        </Card>
      </div>
      {detail && (
        <LogDetailModal
          log={detail}
          onClose={() => setDetail(null)}
          onResend={resend}
          batchTick={batchTick}
          resending={
            resending.has(detail.id) ||
            (detail.dedupe_key && resending.has(detail.dedupe_key))
          }
        />
      )}
      {compose && (
        <ComposeMessageModal
          onClose={closeCompose}
          onSent={refresh}
          initialDraft={location.state?.openDraft}
        />
      )}
    </DashboardLayout>
  );
}
