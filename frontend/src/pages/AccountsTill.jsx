import {
  ChevronRight,
  FileDiff,
  Plus,
  Scale,
  Timer,
  Vault,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import DashboardLayout from "../components/DashboardLayout";
import DateFilter from "../components/DateFilter";
import { useDateRange, withRange } from "../lib/dateRange";
import PageHero from "../components/PageHero";
import ReportsList from "../components/ReportsList";
import TillEditsModal from "../components/TillEditsModal";
import TillOpenModal from "../components/TillOpenModal";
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
import { accountsNav } from "../lib/accountsNav";
import { api, roleBase } from "../lib/api";
import { useBranchPick } from "../lib/branchPick";
import { PAYMENT_METHOD_MODES } from "../lib/posSettings";

const fmtNum = (v) =>
  Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 });

const fmtD = (v) =>
  new Date(v).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

const fmtT = (v) =>
  new Date(v).toLocaleString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
  });

const selectCls =
  "rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm text-slate-900 shadow-sm transition-all hover:border-slate-300 focus:border-indigo-500 focus:outline-none focus:ring-4 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:hover:border-white/20 dark:focus:border-indigo-400";

const thCls = "px-4 py-3 text-left";
const thRight = "px-4 py-3 text-right";

const editedBadgeCls =
  "inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-700 ring-1 ring-inset ring-amber-600/20 transition-colors hover:bg-amber-200 dark:bg-amber-500/15 dark:text-amber-400 dark:ring-amber-400/20 dark:hover:bg-amber-500/25";

const tabCls = (active) =>
  `rounded-lg px-3 py-1.5 text-xs font-bold transition-all ${
    active
      ? "bg-white text-indigo-600 shadow-sm dark:bg-white/10 dark:text-indigo-300"
      : "text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200"
  }`;

const TABS = [
  ["till", "Till sessions"],
  ["reports", "Daily reports"],
];

const TILE_GRADS = [
  "from-indigo-500 to-violet-600",
  "from-emerald-500 to-teal-600",
  "from-amber-500 to-orange-600",
  "from-sky-500 to-blue-600",
  "from-rose-500 to-pink-600",
];

function branchTileCls(name) {
  const s = name ?? "GENERAL";
  let h = 0;
  for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return TILE_GRADS[h % TILE_GRADS.length];
}

function BranchTile({ name, className = "" }) {
  const s = (name ?? "G").trim();
  const initials = s
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0])
    .join("")
    .toUpperCase();
  return (
    <span
      className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br text-[11px] font-bold text-white shadow-sm ${branchTileCls(
        name
      )} ${className}`}
    >
      {initials}
    </span>
  );
}

const MODE_LABELS = Object.fromEntries(PAYMENT_METHOD_MODES);

// The list's variance mirrors the session report's Difference row —
// counted minus expected recomputed live (`live_variance`), since the
// figure frozen at close (`variance`) can drift on post-close
// corrections. The frozen value survives as a tooltip when it differs.
const liveVariance = (s) => {
  const v = s.live_variance ?? s.variance;
  return v == null ? null : Number(v);
};

function VariancePill({ value, recorded }) {
  if (value == null) {
    return <span className="text-slate-300 dark:text-slate-600">—</span>;
  }
  const n = Number(value);
  const cls =
    n === 0
      ? "bg-slate-100 text-slate-500 ring-slate-500/10 dark:bg-white/5 dark:text-slate-400 dark:ring-white/10"
      : n > 0
        ? "bg-emerald-50 text-emerald-700 ring-emerald-600/20 dark:bg-emerald-500/10 dark:text-emerald-400 dark:ring-emerald-400/20"
        : "bg-rose-50 text-rose-700 ring-rose-600/20 dark:bg-rose-500/10 dark:text-rose-400 dark:ring-rose-400/20";
  return (
    <span
      className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums ring-1 ring-inset ${cls}`}
      title={
        recorded != null && Math.abs(Number(recorded) - n) > 0.005
          ? `Recorded at close: ${
              Number(recorded) > 0 ? "+" : ""
            }${fmtNum(recorded)}`
          : undefined
      }
    >
      {n > 0 ? "+" : ""}
      {fmtNum(n)}
    </span>
  );
}

// Per-channel variance chips — only channels whose difference isn't
// zero arrive in `variance_modes` (an uncounted channel reads as 0).
function VarianceModes({ modes, className = "" }) {
  const parts = Object.entries(modes ?? {});
  if (!parts.length) return null;
  return (
    <span
      className={`flex flex-wrap items-center gap-x-2 gap-y-0.5 ${className}`}
    >
      {parts.map(([m, v]) => {
        const n = Number(v);
        return (
          <span
            key={m}
            className={`text-[10px] font-semibold tabular-nums ${
              n > 0
                ? "text-emerald-600 dark:text-emerald-400"
                : "text-rose-600 dark:text-rose-400"
            }`}
          >
            {MODE_LABELS[m] ?? m} {n > 0 ? "+" : ""}
            {fmtNum(n)}
          </span>
        );
      })}
    </span>
  );
}

function StatusBadge({ session: s }) {
  return (
    <Badge tone={s.is_open ? "emerald" : "slate"}>
      <span
        className={`h-1.5 w-1.5 rounded-full ${
          s.is_open ? "animate-pulse bg-emerald-500" : "bg-slate-400"
        }`}
      />
      {s.is_open ? "OPEN" : "CLOSED"}
    </Badge>
  );
}

function EditedButton({ session: s, onClick }) {
  if (!s.edits?.length) return null;
  return (
    <button
      type="button"
      onClick={onClick}
      className={editedBadgeCls}
      title="See what was edited"
    >
      <FileDiff className="h-3 w-3" />
      EDITED
    </button>
  );
}

export default function AccountsTill() {
  const { user } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const base = roleBase(user);

  const [searchParams, setSearchParams] = useSearchParams();
  const tab =
    searchParams.get("tab") === "reports" ? "reports" : "till";

  const [modal, setModal] = useState(null);
  const [editsFor, setEditsFor] = useState(null);
  const nav = accountsNav(base);

  const { range, onRange } = useDateRange();
  const [branches, setBranches] = useState([]);
  const [branch, setBranch] = useBranchPick(user);
  const [sessions, setSessions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);

  useEffect(() => {
    api("/branches/")
      .then(setBranches)
      .catch(() => setBranches([]));
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = withRange(range);
      params.set("live_variance", "1");
      if (branch) params.set("branch", branch);
      const qs = params.toString();
      setSessions(await api(`/till/sessions/${qs ? `?${qs}` : ""}`));
      setLoadError(null);
    } catch (err) {
      setLoadError(err.message);
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [branch, range, toast]);

  useEffect(() => {
    load();
  }, [load]);

  const stats = useMemo(() => {
    const open = sessions.filter((s) => s.is_open);
    let over = 0;
    let short = 0;
    let edited = 0;
    for (const s of sessions) {
      if (s.edits?.length) edited += 1;
      if (s.is_open) continue;
      const n = liveVariance(s);
      if (n == null) continue;
      if (n > 0) over += n;
      else short += n;
    }
    return { open, over, short, net: over + short, edited };
  }, [sessions]);

  const openSession = (s) =>
    navigate(`${base}/accounts/till/${s.id}`, {
      state: { opened: s.opened_at },
    });

  return (
    <DashboardLayout nav={nav} title="Till/Reports">
      <div className="mx-auto max-w-6xl">
        <PageHero
          icon={Vault}
          title="Till/Reports"
          sub="Live till sessions, cash variances and daily reports."
        >
          {tab === "till" && (
            <>
              <select
                value={branch}
                onChange={(e) => setBranch(e.target.value)}
                className={`${selectCls} w-full sm:w-auto`}
                aria-label="Filter by branch"
              >
                <option value="">All branches</option>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} — {b.location}
                  </option>
                ))}
              </select>
              <Button
                size="sm"
                className="w-full sm:w-auto"
                onClick={() => setModal("till")}
              >
                <Plus className="h-4 w-4" />
                Open new till
              </Button>
            </>
          )}
        </PageHero>

        <div className="mb-6 inline-flex flex-wrap rounded-xl bg-slate-100 p-1 dark:bg-white/5">
          {TABS.map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() =>
                setSearchParams(
                  key === "till" ? {} : { tab: key },
                  { replace: true }
                )
              }
              className={tabCls(tab === key)}
            >
              {label}
            </button>
          ))}
        </div>

        {tab === "reports" ? (
          <ReportsList bare />
        ) : (
          <>
            <DateFilter onChange={onRange} className="mb-6" />

            {loading && sessions.length === 0 ? (
              <div className="flex justify-center py-16">
                <Spinner />
              </div>
            ) : loadError && sessions.length === 0 ? (
              <Card>
                <ErrorState message={loadError} onRetry={load} />
              </Card>
            ) : (
              <>
                <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <StatCard
                    icon={Vault}
                    label="Sessions"
                    value={sessions.length}
                    sub={`${sessions.length - stats.open.length} closed · ${stats.open.length} open`}
                    tone="indigo"
                  />
                  <StatCard
                    icon={Timer}
                    label="Open now"
                    value={stats.open.length}
                    sub={
                      stats.open.length
                        ? stats.open
                            .map((s) => s.branch_name ?? "GENERAL")
                            .slice(0, 2)
                            .join(", ") +
                          (stats.open.length > 2
                            ? ` +${stats.open.length - 2} more`
                            : "")
                        : "no active tills"
                    }
                    tone="emerald"
                  />
                  <StatCard
                    icon={Scale}
                    label="Net variance"
                    value={`${stats.net > 0 ? "+" : ""}${fmtNum(stats.net)}`}
                    sub={`over ${fmtNum(stats.over)} · short ${fmtNum(stats.short)}`}
                    tone={stats.net < 0 ? "rose" : "emerald"}
                  />
                  <StatCard
                    icon={FileDiff}
                    label="Edited sessions"
                    value={stats.edited}
                    sub="sessions with audit edits"
                    tone="amber"
                  />
                </div>

                <Card className="overflow-hidden p-0">
                  {sessions.length === 0 ? (
                    <div className="flex flex-col items-center gap-2.5 px-6 py-16 text-center">
                      <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-400 dark:bg-white/5 dark:text-slate-500">
                        <Vault className="h-6 w-6" />
                      </span>
                      <p className="text-sm font-semibold text-slate-600 dark:text-slate-300">
                        No till sessions in this period
                      </p>
                      <p className="text-xs text-slate-400 dark:text-slate-500">
                        Open a till to start tracking the day&rsquo;s cash.
                      </p>
                      <Button
                        size="sm"
                        className="mt-2"
                        onClick={() => setModal("till")}
                      >
                        <Plus className="h-4 w-4" />
                        Open new till
                      </Button>
                    </div>
                  ) : (
                    <>
                      {/* Mobile: compact cards — fits the screen, no sideways scroll */}
                      <ul className="divide-y divide-slate-100 sm:hidden dark:divide-white/5">
                        {sessions.map((s) => (
                          <li
                            key={s.id}
                            onClick={() => openSession(s)}
                            className="group cursor-pointer px-4 py-3.5 transition-colors hover:bg-indigo-50/60 dark:hover:bg-indigo-500/5"
                          >
                            <div className="flex items-center gap-3">
                              <BranchTile name={s.branch_name} />
                              <div className="min-w-0 flex-1">
                                <p className="truncate text-sm font-semibold">
                                  {s.branch_name ?? "GENERAL"}
                                </p>
                                <p className="truncate text-[11px] text-slate-400">
                                  {s.opened_by_name ?? "—"} · opened{" "}
                                  {fmtD(s.opened_at)} {fmtT(s.opened_at)}
                                </p>
                              </div>
                              <VariancePill
                                value={liveVariance(s)}
                                recorded={s.variance}
                              />
                              <ChevronRight className="h-4 w-4 shrink-0 text-slate-300 transition-transform group-hover:translate-x-0.5 group-hover:text-indigo-400 dark:text-slate-600" />
                            </div>
                            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 pl-11 text-[11px] text-slate-400">
                              <StatusBadge session={s} />
                              <EditedButton
                                session={s}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setEditsFor(s);
                                }}
                              />
                              <span>
                                closed{" "}
                                {s.closed_at
                                  ? `${fmtD(s.closed_at)} ${fmtT(s.closed_at)}`
                                  : "—"}
                              </span>
                              {s.target != null && (
                                <span>target {fmtNum(s.target)}</span>
                              )}
                              {s.opening_variance != null && (
                                <span className="inline-flex items-center gap-1">
                                  open var <VariancePill value={s.opening_variance} />
                                </span>
                              )}
                              <VarianceModes modes={s.variance_modes} />
                            </div>
                          </li>
                        ))}
                      </ul>

                      {/* Tablet / desktop: table */}
                      <div className="hidden overflow-x-auto scroll-slim sm:block">
                        <table className="w-full min-w-[46rem] text-sm">
                          <thead>
                            <tr className="border-b border-slate-200/80 bg-slate-50/60 text-[10px] font-bold uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                              <th className={`${thCls} pl-5`}>Branch</th>
                              <th className={thCls}>Opened</th>
                              <th className={thCls}>Closed</th>
                              <th className={thCls}>Employee</th>
                              <th className={thRight}>Target</th>
                              <th className={thRight}>Opening var.</th>
                              <th className={thRight}>Variance</th>
                              <th className={thCls}>Status</th>
                              <th className="w-10 pr-4" />
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                            {sessions.map((s) => (
                              <tr
                                key={s.id}
                                onClick={() => openSession(s)}
                                className="group cursor-pointer transition-colors hover:bg-indigo-50/60 dark:hover:bg-indigo-500/5"
                              >
                                <td className="px-4 py-3 pl-5">
                                  <div className="flex items-center gap-2.5">
                                    <BranchTile name={s.branch_name} />
                                    <span className="font-semibold">
                                      {s.branch_name ?? "GENERAL"}
                                    </span>
                                  </div>
                                </td>
                                <td className="px-4 py-3">
                                  <p className="font-medium tabular-nums text-slate-600 dark:text-slate-300">
                                    {fmtD(s.opened_at)}
                                  </p>
                                  <p className="text-[11px] tabular-nums text-slate-400 dark:text-slate-500">
                                    {fmtT(s.opened_at)}
                                  </p>
                                </td>
                                <td className="px-4 py-3">
                                  {s.closed_at ? (
                                    <>
                                      <p className="font-medium tabular-nums text-slate-600 dark:text-slate-300">
                                        {fmtD(s.closed_at)}
                                      </p>
                                      <p className="text-[11px] tabular-nums text-slate-400 dark:text-slate-500">
                                        {fmtT(s.closed_at)}
                                      </p>
                                    </>
                                  ) : (
                                    <span className="text-slate-300 dark:text-slate-600">
                                      —
                                    </span>
                                  )}
                                </td>
                                <td className="px-4 py-3">
                                  <p className="font-medium text-slate-600 dark:text-slate-300">
                                    {s.opened_by_name ?? "—"}
                                  </p>
                                  {s.closed_by_name && (
                                    <p className="text-[11px] text-slate-400 dark:text-slate-500">
                                      closed by {s.closed_by_name}
                                    </p>
                                  )}
                                </td>
                                <td className="px-4 py-3 text-right font-semibold tabular-nums">
                                  {s.target != null ? (
                                    fmtNum(s.target)
                                  ) : (
                                    <span className="font-normal text-slate-300 dark:text-slate-600">
                                      —
                                    </span>
                                  )}
                                </td>
                                <td className="px-4 py-3 text-right">
                                  <VariancePill value={s.opening_variance} />
                                </td>
                                <td className="px-4 py-3 text-right">
                                  <VariancePill
                                    value={liveVariance(s)}
                                    recorded={s.variance}
                                  />
                                  <VarianceModes
                                    modes={s.variance_modes}
                                    className="mt-1 justify-end"
                                  />
                                </td>
                                <td className="px-4 py-3">
                                  <span className="inline-flex items-center gap-1.5">
                                    <StatusBadge session={s} />
                                    <EditedButton
                                      session={s}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setEditsFor(s);
                                      }}
                                    />
                                  </span>
                                </td>
                                <td className="w-10 pr-4 text-right">
                                  <ChevronRight className="ml-auto h-4 w-4 text-slate-300 opacity-0 transition-all group-hover:translate-x-0.5 group-hover:opacity-100 group-hover:text-indigo-500 dark:text-slate-600" />
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>

                      <div className="flex items-center justify-between gap-3 border-t border-slate-100 px-5 py-3 text-[11px] text-slate-400 dark:border-white/5 dark:text-slate-500">
                        <span>
                          {sessions.length} session
                          {sessions.length === 1 ? "" : "s"}
                          {sessions.length >= 100 &&
                            " — showing the 100 most recent; narrow the date filter for more"}
                        </span>
                        <span className="hidden sm:inline">
                          Click a row to open the session
                        </span>
                      </div>
                    </>
                  )}
                </Card>
              </>
            )}
          </>
        )}
      </div>

      <TillEditsModal
        open={!!editsFor}
        session={editsFor}
        onClose={() => setEditsFor(null)}
      />
      <TillOpenModal
        open={modal === "till"}
        onClose={() => setModal(null)}
        onSaved={(res) => {
          const n = res?.carried_receipts ?? 0;
          toast.success(
            n > 0
              ? `Till opened — ${n} floating receipt${
                  n === 1 ? "" : "s"
                } allocated to it.`
              : "Till opened."
          );
          load();
        }}
      />
    </DashboardLayout>
  );
}
