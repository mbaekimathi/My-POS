import { FileDiff, Plus, Vault } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import DashboardLayout from "../components/DashboardLayout";
import DateFilter from "../components/DateFilter";
import { useDateRange, withRange } from "../lib/dateRange";
import ReportsList from "../components/ReportsList";
import TillEditsModal from "../components/TillEditsModal";
import TillOpenModal from "../components/TillOpenModal";
import { Badge, Button, Card, ErrorState, Spinner } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { accountsNav } from "../lib/accountsNav";
import { api, roleBase } from "../lib/api";
import { useBranchPick } from "../lib/branchPick";

const fmtNum = (v) =>
  Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 });

const fmtDT = (v) =>
  new Date(v).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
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

function VarianceCell({ value }) {
  if (value == null) {
    return (
      <span className="text-slate-300 dark:text-slate-600">—</span>
    );
  }
  const n = Number(value);
  return n === 0 ? (
    <span className="text-slate-500 dark:text-slate-400">0.00</span>
  ) : (
    <span
      className={
        n > 0
          ? "text-emerald-600 dark:text-emerald-400"
          : "text-rose-600 dark:text-rose-400"
      }
    >
      {n > 0 ? "+" : ""}
      {fmtNum(n)}
    </span>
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

  return (
    <DashboardLayout nav={nav} title="Till/Reports">
      <div className="mx-auto max-w-6xl">
        <div className="mb-6 flex flex-wrap items-start gap-3.5">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-600 to-violet-600 text-white shadow-md shadow-indigo-600/25">
            <Vault className="h-5.5 w-5.5" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="font-display text-xl font-bold sm:text-2xl">
              Till/Reports
            </h2>
            <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
              Till sessions and daily reports — click a row to open it.
            </p>
          </div>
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
        </div>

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
          <Card className="overflow-hidden p-0">
            {sessions.length === 0 ? (
              <p className="px-5 py-10 text-center text-sm text-slate-400 dark:text-slate-500">
                No till sessions recorded yet.
              </p>
            ) : (
              <>
                {/* Mobile: compact cards — fits the screen, no sideways scroll */}
                <ul className="divide-y divide-slate-100 sm:hidden dark:divide-white/5">
                  {sessions.map((s) => (
                    <li
                      key={s.id}
                      onClick={() =>
                        navigate(`${base}/accounts/till/${s.id}`, {
                          state: { opened: s.opened_at },
                        })
                      }
                      className="cursor-pointer px-4 py-3.5 transition-colors hover:bg-indigo-50/60 dark:hover:bg-indigo-500/5"
                    >
                      <div className="flex items-center gap-2">
                        <p className="min-w-0 flex-1 truncate text-sm font-semibold">
                          {s.branch_name ?? "GENERAL"}
                        </p>
                        {s.variance != null && (
                          <span
                            className={`text-sm font-semibold tabular-nums ${
                              Number(s.variance) === 0
                                ? "text-slate-500 dark:text-slate-400"
                                : Number(s.variance) > 0
                                  ? "text-emerald-600 dark:text-emerald-400"
                                  : "text-rose-600 dark:text-rose-400"
                            }`}
                          >
                            {Number(s.variance) > 0 ? "+" : ""}
                            {fmtNum(s.variance)}
                          </span>
                        )}
                        <Badge tone={s.is_open ? "emerald" : "slate"}>
                          {s.is_open ? "OPEN" : "CLOSED"}
                        </Badge>
                        {s.edits?.length > 0 && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setEditsFor(s);
                            }}
                            className={editedBadgeCls}
                            title="See what was edited"
                          >
                            <FileDiff className="h-3 w-3" />
                            EDITED
                          </button>
                        )}
                      </div>
                      <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-slate-400">
                        <span>opened {fmtDT(s.opened_at)}</span>
                        <span>
                          closed {s.closed_at ? fmtDT(s.closed_at) : "—"}
                        </span>
                        <span>by {s.opened_by_name ?? "—"}</span>
                        {s.target != null && (
                          <span>target {fmtNum(s.target)}</span>
                        )}
                        {s.opening_variance != null && (
                          <span>
                            open var{" "}
                            <span
                              className={`font-semibold ${
                                Number(s.opening_variance) > 0
                                  ? "text-emerald-600 dark:text-emerald-400"
                                  : Number(s.opening_variance) < 0
                                    ? "text-rose-600 dark:text-rose-400"
                                    : ""
                              }`}
                            >
                              {Number(s.opening_variance) > 0 ? "+" : ""}
                              {fmtNum(s.opening_variance)}
                            </span>
                          </span>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>

                {/* Tablet / desktop: table */}
                <div className="hidden overflow-x-auto scroll-slim sm:block">
                  <table className="w-full min-w-[44rem] text-sm">
                    <thead>
                      <tr className="border-b border-slate-200/80 bg-slate-50/60 text-[10px] font-bold uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                        <th className={`${thCls} pl-5`}>Branch</th>
                        <th className={thCls}>Opened</th>
                        <th className={thCls}>Closed</th>
                        <th className={thCls}>Employee</th>
                        <th className={thRight}>Target</th>
                        <th className={thRight}>Opening var.</th>
                        <th className={thRight}>Variance</th>
                        <th className={`${thCls} pr-5`}>Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                      {sessions.map((s) => (
                        <tr
                          key={s.id}
                          onClick={() =>
                            navigate(`${base}/accounts/till/${s.id}`, {
                              state: { opened: s.opened_at },
                            })
                          }
                          className="cursor-pointer transition-colors hover:bg-indigo-50/60 dark:hover:bg-indigo-500/5"
                        >
                          <td className="px-4 py-3 pl-5 font-semibold">
                            {s.branch_name ?? "GENERAL"}
                          </td>
                          <td className="px-4 py-3 tabular-nums text-slate-500 dark:text-slate-400">
                            {fmtDT(s.opened_at)}
                          </td>
                          <td className="px-4 py-3 tabular-nums text-slate-500 dark:text-slate-400">
                            {s.closed_at ? fmtDT(s.closed_at) : "—"}
                          </td>
                          <td className="px-4 py-3 text-slate-500 dark:text-slate-400">
                            {s.opened_by_name ?? "—"}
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
                          <td className="px-4 py-3 text-right font-semibold tabular-nums">
                            <VarianceCell value={s.opening_variance} />
                          </td>
                          <td className="px-4 py-3 text-right font-semibold tabular-nums">
                            <VarianceCell value={s.variance} />
                          </td>
                          <td className="px-4 py-3 pr-5">
                            <span className="inline-flex items-center gap-1.5">
                              <Badge
                                tone={s.is_open ? "emerald" : "slate"}
                              >
                                {s.is_open ? "OPEN" : "CLOSED"}
                              </Badge>
                              {s.edits?.length > 0 && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setEditsFor(s);
                                  }}
                                  className={editedBadgeCls}
                                  title="See what was edited"
                                >
                                  <FileDiff className="h-3 w-3" />
                                  EDITED
                                </button>
                              )}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </Card>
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
