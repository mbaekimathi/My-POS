import {
  CheckCircle2,
  Megaphone,
  MessageSquareText,
  MessagesSquare,
  MinusCircle,
  RefreshCw,
  RotateCw,
  Search,
  Send,
  XCircle,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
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

const fmtTime = (iso) =>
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

function TriggerBadge({ trigger, event }) {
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

function LogDetailModal({ log, onClose, onResend, resending }) {
  const meta = STATUS_META[log.status] ?? STATUS_META.SKIPPED;
  const StatusIcon = meta.icon;
  return (
    <ModalShell
      icon={MessagesSquare}
      title={`${TRIGGER_META[log.trigger]?.label ?? log.trigger} message`}
      sub={`${log.template_name || "Message"} · ${fmtTime(log.created_at)}`}
      onClose={onClose}
      actions={
        log.status === "FAILED" && log.recipient ? (
          <Button
            variant="secondary"
            size="sm"
            onClick={onResend}
            disabled={resending}
          >
            <RotateCw
              className={`h-4 w-4 ${resending ? "animate-spin" : ""}`}
            />
            Resend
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
            <dd className="font-medium">{log.recipient || "—"}</dd>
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

export default function Communications() {
  const { user } = useAuth();
  const toast = useToast();
  const [logs, setLogs] = useState([]);
  const [stats, setStats] = useState(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState(null);
  const [detail, setDetail] = useState(null);
  const [compose, setCompose] = useState(false);
  const [resending, setResending] = useState(() => new Set());
  const [trigger, setTrigger] = useState("");
  const [statusF, setStatusF] = useState("");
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
      setHasMore(Boolean(data?.has_more));
      setLogs((prev) =>
        append ? [...prev, ...(data?.logs ?? [])] : (data?.logs ?? [])
      );
    },
    [trigger, statusF]
  );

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
    load()
      .catch((err) => toast.error(err.message))
      .finally(() => setLoading(false));
  };

  const loadMore = async () => {
    setLoadingMore(true);
    try {
      await load(logs.length, true);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoadingMore(false);
    }
  };

  // Failed rows resend off-thread — each retry lands as a fresh log
  // row, so pull the list a few times as the texts go out.
  const resend = async (ids) => {
    setResending((s) => new Set([...s, ...ids]));
    try {
      const data = await api("/communications/resend/", {
        method: "POST",
        body: { ids },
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
      setTimeout(refresh, 3000);
      setTimeout(refresh, 12000);
      setTimeout(refresh, 30000);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setResending((s) => {
        const next = new Set(s);
        ids.forEach((i) => next.delete(i));
        return next;
      });
    }
  };

  const resendAllFailed = () =>
    resend(logs.filter((l) => l.status === "FAILED" && l.recipient).map((l) => l.id));

  return (
    <DashboardLayout nav={commsNav(user)} title="Communications">
      <div className="mx-auto max-w-6xl space-y-6">
        <PageHero
          icon={MessagesSquare}
          title="Communications"
          sub="SMS messages sent to clients and staff — with their delivery status."
          actions={
            <>
              {logs.some((l) => l.status === "FAILED" && l.recipient) && (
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
                onClick={() => setCompose(true)}
              >
                <Megaphone className="h-4 w-4" />
                Compose
              </Button>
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
              <Link to={`${roleBase(user)}/communication-settings`}>
                <Button size="sm">
                  <MessageSquareText className="h-4 w-4" />
                  Settings
                </Button>
              </Link>
            </>
          }
        />

        {/* Stat cards */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 sm:gap-4">
          <StatCard
            icon={Send}
            label="Total messages"
            value={
              stats
                ? (stats.SENT ?? 0) + (stats.FAILED ?? 0) + (stats.SKIPPED ?? 0)
                : "—"
            }
            tone="indigo"
          />
          <StatCard
            icon={CheckCircle2}
            label="Sent"
            value={stats ? (stats.SENT ?? 0) : "—"}
            tone="emerald"
          />
          <StatCard
            icon={XCircle}
            label="Failed"
            value={stats ? (stats.FAILED ?? 0) : "—"}
            tone="rose"
          />
          <StatCard
            icon={MinusCircle}
            label="Skipped"
            value={stats ? (stats.SKIPPED ?? 0) : "—"}
            tone="amber"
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
                {logs.map((log) => {
                  const meta = STATUS_META[log.status] ?? STATUS_META.SKIPPED;
                  const StatusIcon = meta.icon;
                  return (
                    <div
                      key={log.id}
                      onClick={() => setDetail(log)}
                      className="block w-full cursor-pointer space-y-1.5 px-4 py-3 text-left transition-colors hover:bg-slate-50 dark:hover:bg-white/5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <TriggerBadge trigger={log.trigger} event={log.event} />
                        <span className="inline-flex items-center gap-1.5">
                          {log.status === "FAILED" && log.recipient && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                resend([log.id]);
                              }}
                              disabled={resending.has(log.id)}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-0.5 text-[11px] font-semibold text-slate-600 transition-colors hover:bg-white disabled:opacity-50 dark:border-white/10 dark:text-slate-300 dark:hover:bg-white/10"
                            >
                              <RotateCw
                                className={`h-3 w-3 ${resending.has(log.id) ? "animate-spin" : ""}`}
                              />
                              Resend
                            </button>
                          )}
                          <Badge tone={meta.tone}>
                            <StatusIcon className="h-3.5 w-3.5" />
                            {meta.label}
                          </Badge>
                        </span>
                      </div>
                      <p className="line-clamp-2 text-xs text-slate-600 dark:text-slate-300">
                        {log.message}
                      </p>
                      <p className="text-[11px] text-slate-400">
                        {log.recipient || "No recipient"} ·{" "}
                        {fmtTime(log.created_at)}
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
                    {logs.map((log) => {
                      const meta =
                        STATUS_META[log.status] ?? STATUS_META.SKIPPED;
                      const StatusIcon = meta.icon;
                      return (
                        <tr
                          key={log.id}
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
                            {log.detail && (
                              <p className="mt-0.5 truncate text-[11px] text-slate-400">
                                {log.detail}
                              </p>
                            )}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-xs font-medium">
                            {log.recipient || "—"}
                            {log.branch_name && (
                              <span className="block text-[11px] font-normal text-slate-400">
                                {log.branch_name}
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            <Badge tone={meta.tone}>
                              <StatusIcon className="h-3.5 w-3.5" />
                              {meta.label}
                            </Badge>
                          </td>
                          <td className="whitespace-nowrap px-4 py-3">
                            {log.status === "FAILED" && log.recipient && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  resend([log.id]);
                                }}
                                disabled={resending.has(log.id)}
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-0.5 text-[11px] font-semibold text-slate-600 transition-colors hover:bg-white disabled:opacity-50 dark:border-white/10 dark:text-slate-300 dark:hover:bg-white/10"
                              >
                                <RotateCw
                                  className={`h-3 w-3 ${resending.has(log.id) ? "animate-spin" : ""}`}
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
          onResend={() => resend([detail.id])}
          resending={resending.has(detail.id)}
        />
      )}
      {compose && (
        <ComposeMessageModal
          onClose={() => setCompose(false)}
          onSent={refresh}
        />
      )}
    </DashboardLayout>
  );
}
