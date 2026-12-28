import { Fragment, useEffect, useState } from "react";
import { ChevronDown, ChevronUp, Table2, UsersRound } from "lucide-react";
import {
  AnalyticsShell,
  CLS_COLLECTED,
  fmtNum,
  Panel,
} from "../components/analytics";
import { Spinner } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { api } from "../lib/api";
import { SALE_KINDS } from "../lib/posSettings";

const EMP_SUB =
  "Sales, credits, pending receipts and gifts per employee — tap a row for their till sessions";

const thCls = "px-4 py-3 text-left";
const thRight = "px-4 py-3 text-right";
const theadCls =
  "border-b border-slate-200/80 bg-slate-50/60 text-[10px] font-bold uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]";
const tbodyCls = "divide-y divide-slate-100 dark:divide-white/5";
const numCls = "px-4 py-3 text-right font-semibold tabular-nums";

const COLS = 9;

const fmtDT = (v) =>
  new Date(v).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });

const toggleSet = (set, key) => {
  const next = new Set(set);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  return next;
};

// item id -> recipe components, from the payload's combos list — used
// to flag combination rows in the employee drilldown.
function comboMap(combos) {
  return Object.fromEntries(
    (combos ?? []).map((c) => [c.item, c.components ?? []])
  );
}

const pctCls = (pct) =>
  Number(pct) >= 100
    ? "text-emerald-600 dark:text-emerald-400"
    : Number(pct) >= 50
      ? "text-amber-600 dark:text-amber-400"
      : "text-rose-600 dark:text-rose-400";

/** Kind breakdown cell — the value done plus its receipt count. */
function KindCell({ value, count, cls }) {
  return (
    <td className={numCls}>
      <span className={cls}>{fmtNum(value)}</span>
      <span className="block text-[10px] font-normal text-slate-400 dark:text-slate-500">
        {fmtNum(count)} {Number(count) === 1 ? "receipt" : "receipts"}
      </span>
    </td>
  );
}

/** Pending receipts cell — count of unpaid receipts + what they owe. */
function PendingCell({ r }) {
  return (
    <td
      className={numCls}
      title={
        Number(r.owed) > 0
          ? `${fmtNum(r.owed)} still owed on partly-paid receipts`
          : undefined
      }
    >
      <span
        className={
          r.pending_count
            ? "text-rose-600 dark:text-rose-400"
            : "text-slate-400 dark:text-slate-500"
        }
      >
        {fmtNum(r.pending_count)}
      </span>
      <span className="block text-[10px] font-normal text-slate-400 dark:text-slate-500">
        {fmtNum(r.pending_value)} owed
      </span>
    </td>
  );
}

function TargetCell({ r, visual }) {
  if (r.target_pct == null) {
    return (
      <td className={`${numCls} font-normal text-slate-300 dark:text-slate-600`}>
        —
      </td>
    );
  }
  return (
    <td className={numCls}>
      <span className={pctCls(r.target_pct)}>{r.target_pct}%</span>
      <span className="block text-[10px] font-normal text-slate-400 dark:text-slate-500">
        of {fmtNum(r.target_share)} target
      </span>
      {visual && (
        <div className="ml-auto mt-1 h-1.5 w-24 overflow-hidden rounded-full bg-slate-100 dark:bg-white/5">
          <div
            className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-violet-500"
            style={{ width: `${Math.min(Number(r.target_pct), 100)}%` }}
          />
        </div>
      )}
    </td>
  );
}

/** Lazy per-employee till-session breakdown — fetched when the row
 *  opens, with the page's active range/branch/status filters. */
function SessionsBlock({ emp, query, kinds }) {
  const on = (k) => (kinds ?? SALE_KINDS).includes(k);
  const range = query?.range;
  const branch = query?.branch;
  const status = query?.status;
  const qKey = `${emp.id ?? "none"}|${range?.from ?? ""}|${
    range?.to ?? ""
  }|${branch ?? ""}|${status ?? ""}`;
  const [result, setResult] = useState(null);
  useEffect(() => {
    let alive = true;
    const p = new URLSearchParams({ employee: emp.id ?? "none" });
    if (range?.from) p.set("from", range.from);
    if (range?.to) p.set("to", range.to);
    if (branch) p.set("branch", branch);
    if (status) p.set("status", status);
    api(`/analytics/employee-sessions/?${p}`)
      .then(
        (d) => alive && setResult({ key: qKey, sessions: d.sessions ?? [] })
      )
      .catch((e) => alive && setResult({ key: qKey, error: e.message }));
    return () => {
      alive = false;
    };
  }, [emp.id, qKey, range?.from, range?.to, branch, status]);

  if (!result || result.key !== qKey)
    return (
      <div className="flex justify-center py-4">
        <Spinner />
      </div>
    );
  if (result.error)
    return <p className="py-2 text-xs text-rose-500">{result.error}</p>;
  const sessions = result.sessions ?? [];
  if (!sessions.length)
    return (
      <p className="py-2 text-xs text-slate-400">
        No till sessions in this range.
      </p>
    );
  return (
    <div>
      <p className="mb-2 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
        Till sessions
      </p>
      <table className="w-full text-xs">
        <thead>
          <tr className="text-left text-[10px] font-bold uppercase tracking-wide text-slate-400 dark:text-slate-500">
            <th className="pb-2 pr-3">Session</th>
            <th className="pb-2 pr-3 text-right">Receipts</th>
            <th className="pb-2 pr-3 text-right">Sales</th>
            {on("CREDIT") && (
              <th className="pb-2 pr-3 text-right">Credits</th>
            )}
            {(on("SALE") || on("CREDIT")) && (
              <th className="pb-2 pr-3 text-right">Pending</th>
            )}
            {on("GIFT") && (
              <th className="pb-2 pr-3 text-right">Gifts</th>
            )}
            <th className="pb-2 pr-3 text-right">Collected</th>
            <th className="pb-2 text-right">Target met</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 dark:divide-white/5">
          {sessions.map((s) => (
            <tr key={s.id ?? "float"}>
              <td className="py-2 pr-3">
                <span className="font-medium text-slate-600 dark:text-slate-300">
                  {s.id
                    ? `${s.branch ?? "General"} till · opened ${fmtDT(
                        s.opened_at
                      )}`
                    : "No till session"}
                </span>
                {s.id && s.is_open && (
                  <span className="ml-1.5 rounded bg-emerald-100 px-1 py-px align-middle text-[9px] font-bold uppercase tracking-wide text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-300">
                    open
                  </span>
                )}
                {s.by && (
                  <span className="block text-[10px] font-normal text-slate-400">
                    opened by {s.by}
                  </span>
                )}
              </td>
              <td className="py-2 pr-3 text-right tabular-nums text-slate-500 dark:text-slate-400">
                {fmtNum(s.receipts)}
              </td>
              <td className="py-2 pr-3 text-right font-semibold tabular-nums">
                {fmtNum(s.sales)}
              </td>
              {on("CREDIT") && (
                <td className="py-2 pr-3 text-right tabular-nums text-slate-500 dark:text-slate-400">
                  {fmtNum(s.credits)}
                </td>
              )}
              {(on("SALE") || on("CREDIT")) && (
                <td className="py-2 pr-3 text-right tabular-nums">
                  <span
                    className={
                      s.pending_count
                        ? "font-semibold text-rose-600 dark:text-rose-400"
                        : "text-slate-400"
                    }
                  >
                    {fmtNum(s.pending_count)}
                  </span>
                </td>
              )}
              {on("GIFT") && (
                <td className="py-2 pr-3 text-right tabular-nums text-slate-500 dark:text-slate-400">
                  {fmtNum(s.gifts)}
                </td>
              )}
              <td
                className={`py-2 pr-3 text-right font-semibold tabular-nums ${CLS_COLLECTED}`}
              >
                {fmtNum(s.collected)}
              </td>
              <td className="py-2 text-right font-semibold tabular-nums">
                {s.target_pct != null ? (
                  <>
                    <span className={pctCls(s.target_pct)}>
                      {s.target_pct}%
                    </span>
                    <span className="block text-[10px] font-normal text-slate-400">
                      share {fmtNum(s.target_share)} of{" "}
                      {fmtNum(s.target)}
                    </span>
                  </>
                ) : (
                  <span className="font-normal text-slate-300 dark:text-slate-600">
                    —
                  </span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Items the employee sold in the range — kept under the session
 *  breakdown in the same expansion. */
function ItemsBlock({ items, combos }) {
  const subs = [...(items ?? [])].sort(
    (a, b) => Number(b.amount) - Number(a.amount)
  );
  if (!subs.length) return null;
  return (
    <div className="mt-4">
      <p className="mb-2 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
        Items sold
      </p>
      <table className="w-full text-xs">
        <tbody className="divide-y divide-slate-100 dark:divide-white/5">
          {subs.map((r, j) => {
            const comps = combos[r.item];
            return (
              <tr key={j}>
                <td className="py-2 pr-3 leading-tight">
                  <span className="font-medium text-slate-600 dark:text-slate-300">
                    {r.item_name}
                  </span>
                  {comps !== undefined && (
                    <span className="ml-1.5 rounded bg-indigo-100 px-1 py-px align-middle text-[9px] font-bold uppercase tracking-wide text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-300">
                      combo
                    </span>
                  )}
                  {comps?.length > 0 && (
                    <span className="block text-[10px] font-normal text-slate-400">
                      {comps
                        .map((c) => `${c.name} ×${c.portions}`)
                        .join(", ")}
                    </span>
                  )}
                  {r.category && (
                    <span className="block text-[10px] font-normal uppercase tracking-wide text-slate-400">
                      {r.category}
                    </span>
                  )}
                </td>
                <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums text-slate-500 dark:text-slate-400">
                  {fmtNum(r.sold_qty)} {r.unit_of_measure}
                </td>
                <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums text-slate-400">
                  {fmtNum(r.receipts)}{" "}
                  {Number(r.receipts) === 1 ? "receipt" : "receipts"}
                </td>
                <td className="whitespace-nowrap py-2 text-right font-semibold tabular-nums">
                  {fmtNum(r.amount)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function EmployeesTable({ employees, combos, query, visual, kinds }) {
  const [open, setOpen] = useState(() => new Set());
  const on = (k) => (kinds ?? SALE_KINDS).includes(k);
  const cmb = comboMap(combos);
  const toggle = (key) => setOpen((s) => toggleSet(s, key));
  // Columns bound to a disabled transaction kind drop out — the
  // records are already gone from the figures (the backend leaves
  // them out), so no column carries stale zeros.
  const cols =
    COLS -
    (!on("SALE") ? 1 : 0) -
    (!on("CREDIT") ? 1 : 0) -
    (!on("SALE") && !on("CREDIT") ? 1 : 0) -
    (!on("GIFT") ? 1 : 0);
  if (!employees?.length)
    return (
      <p className="px-5 py-8 text-center text-sm text-slate-400 dark:text-slate-500">
        No employee activity in this range.
      </p>
    );
  return (
    <div className="max-h-[calc(100dvh-7rem)] overflow-auto scroll-slim">
      <table className="w-full text-sm" style={{ minWidth: "64rem" }}>
        <thead>
          <tr className={theadCls}>
            <th className={`${thCls} pl-5`}>#</th>
            <th className={thCls}>Employee</th>
            <th className={thRight}>Receipts</th>
            {on("SALE") && <th className={thRight}>Sales done</th>}
            {on("CREDIT") && <th className={thRight}>Credits done</th>}
            {(on("SALE") || on("CREDIT")) && (
              <th className={thRight}>Pending</th>
            )}
            {on("GIFT") && <th className={thRight}>Gifts done</th>}
            <th className={thRight}>Collected</th>
            <th className={`${thRight} pr-5`}>Target met</th>
          </tr>
        </thead>
        <tbody className={tbodyCls}>
          {employees.map((r, i) => {
            const key = r.id ?? "none";
            const isOpen = open.has(key);
            return (
              <Fragment key={key}>
                <tr>
                  <td className="px-4 py-3 pl-5 text-slate-400 tabular-nums">
                    {i + 1}
                  </td>
                  <td className="px-4 py-3">
                    <button
                      type="button"
                      onClick={() => toggle(key)}
                      aria-expanded={isOpen}
                      className="flex items-center gap-1.5 font-semibold leading-tight hover:text-indigo-600 dark:hover:text-indigo-300"
                    >
                      {isOpen ? (
                        <ChevronUp className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                      )}
                      {r.name}
                    </button>
                  </td>
                  <td className={`${numCls} text-slate-500 dark:text-slate-400`}>
                    {fmtNum(r.receipts)}
                  </td>
                  {on("SALE") && (
                    <KindCell value={r.sales} count={r.sales_count} />
                  )}
                  {on("CREDIT") && (
                    <KindCell
                      value={r.credits}
                      count={r.credits_count}
                      cls="text-orange-600 dark:text-orange-400"
                    />
                  )}
                  {(on("SALE") || on("CREDIT")) && <PendingCell r={r} />}
                  {on("GIFT") && (
                    <KindCell
                      value={r.gifts}
                      count={r.gifts_count}
                      cls="text-violet-600 dark:text-violet-400"
                    />
                  )}
                  <td className={`${numCls} ${CLS_COLLECTED}`}>
                    {fmtNum(r.collected)}
                  </td>
                  <TargetCell r={r} visual={visual} />
                </tr>
                {isOpen && (
                  <tr>
                    <td
                      colSpan={cols}
                      className="border-t border-slate-100 bg-slate-50/60 px-6 py-4 dark:border-white/5 dark:bg-white/[0.03]"
                    >
                      <SessionsBlock emp={r} query={query} kinds={kinds} />
                      <ItemsBlock items={r.items} combos={cmb} />
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export default function AnalyticsEmployees() {
  const { user } = useAuth();
  const selfOnly = user?.role === "BRANCH_EMPLOYEE";
  const panel = (icon) => ({
    icon,
    title: selfOnly ? "Your performance" : "Employee performance",
    sub: EMP_SUB,
    tone: "from-indigo-600 to-violet-600",
  });
  return (
    <AnalyticsShell
      icon={UsersRound}
      title={selfOnly ? "Your Performance" : "Employee Performance"}
      blurb={
        selfOnly
          ? "Sales, credits, pending receipts, gifts and target on sales you've served."
          : "Sales, credits, pending receipts, gifts and target per employee — expand a row for their till sessions."
      }
      visual={(d, drill, query) => (
        <Panel {...panel(UsersRound)}>
          <EmployeesTable
            employees={d.employees ?? []}
            combos={d.items?.combos}
            query={query}
            kinds={d.kinds}
            visual
          />
        </Panel>
      )}
      raw={(d, drill, query) => (
        <Panel {...panel(Table2)}>
          <EmployeesTable
            employees={d.employees ?? []}
            combos={d.items?.combos}
            query={query}
            kinds={d.kinds}
          />
        </Panel>
      )}
    />
  );
}
