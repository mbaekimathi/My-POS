import {
  CalendarClock,
  FileDiff,
  MoveRight,
  UserRound,
  Vault,
} from "lucide-react";
import { PAYMENT_METHOD_MODES, SALE_KINDS } from "../lib/posSettings";
import {
  featureEnabled,
  useFeatureSections,
} from "../lib/sections";
import { TILL_SECTION_KINDS } from "./TillReportOptions";
import { Badge, Card } from "./ui";

export const fmtNum = (v) =>
  Number(v).toLocaleString(undefined, { maximumFractionDigits: 6 });

export const fmtDT = (v) =>
  new Date(v).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

export const fmtD = (v) =>
  new Date(v).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

const MODE_LABELS = Object.fromEntries(PAYMENT_METHOD_MODES);

export const fmtFloats = (f) => {
  const parts = Object.entries(f ?? {})
    .filter(([, v]) => Number(v))
    .map(([m, v]) => `${MODE_LABELS[m] ?? m} ${fmtNum(v)}`);
  return parts.length ? parts.join(" · ") : "—";
};

// Money actually received through the till in the window.
const MONEY_IN = [
  ["sales", "This till's receipts", 1],
  ["pending_collected", "Pending receipts paid", 1],
  ["credits_collected", "Credit receipts paid", 1],
  ["credits", "Credit payments", 1],
  ["prepayments", "Prepayments", 1],
  ["trade_payments", "Trade payments", 1],
];

// Revenue costs — banking is NOT one: moving cash to the bank/owner
// is still company money, so it sits between Revenue and Expected.
// Stock purchases are the stock-ins paid from the till — split out of
// expenses so the deduction shows per payment method.
const MONEY_OUT = [
  ["returns", "Returns paid", -1],
  ["expenses", "Expenses paid", -1],
  ["stock_purchases", "Stock purchases", -1],
];

// Paper side — this window's issued receipts split by status:
// Confirmed + Pending + Credits + Gifts = Total sold. [info key,
// label, paid_by_mode key, still-owed/gifts info keys] — the paid
// part of each receipt set piles into its channel column, the unpaid
// part into the amber still-to-collect columns and the gift value
// into the violet one, so every row adds up to its total.
const PAPER_ROWS = [
  ["confirmed_win", "Confirmed receipts", "confirmed_win", {}],
  [
    "pending_win_total",
    "Pending receipts",
    "pending_win_paid",
    { unpaid: "pending_win" },
  ],
  [
    "credits_sold",
    "Credit receipts",
    "credits_win",
    { credit: "credits_owed_win" },
  ],
  ["gifts", "Gifts", null, { gifts: "gifts" }],
];

const PAPER_TOTAL = [
  "sales_all",
  "Total sold",
  "sold_win",
  { unpaid: "pending_win", credit: "credits_owed_win", gifts: "gifts" },
];

// Which transaction kind each paper/money row and still-to-collect
// column belongs to — a kind the branch switched off (`cart.kinds` POS
// setting, carried on the payload as `kinds`) drops the row/column
// instead of showing zeros.
const PAPER_ROW_KIND = {
  confirmed_win: "SALE",
  pending_win_total: "SALE",
  credits_sold: "CREDIT",
  gifts: "GIFT",
};
const MONEY_IN_KIND = {
  sales: "SALE",
  pending_collected: "SALE",
  credits_collected: "CREDIT",
  credits: "CREDIT",
};
const CARRIED_COL_KIND = {
  unpaid: "SALE",
  credit: "CREDIT",
  gifts: "GIFT",
};

// The unpaid / gift slices of a paper row — they fill the amber and
// violet matrix columns so each row reconciles with its total.
const INFO_CARRIED = [
  ["unpaid", "Unpaid", "text-amber-600 dark:text-amber-400"],
  ["credit", "On credit", "text-amber-600 dark:text-amber-400"],
  ["gifts", "Gifts", "text-violet-600 dark:text-violet-400"],
];

const editedBadgeCls =
  "inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-700 ring-1 ring-inset ring-amber-600/20 transition-colors hover:bg-amber-200 dark:bg-amber-500/15 dark:text-amber-400 dark:ring-amber-400/20 dark:hover:bg-amber-500/25";

export function SectionCard({ title, count, action, children }) {
  return (
    <Card className="overflow-hidden p-0">
      <div className="flex items-center justify-between gap-3 border-b border-slate-200/80 px-5 py-4 dark:border-white/5">
        <h3 className="font-display font-bold">{title}</h3>
        {action ?? (count != null && <Badge tone="slate">{count}</Badge>)}
      </div>
      {children}
    </Card>
  );
}

function MoneyCell({ value, sign }) {
  return Number(value) ? (
    <span
      className={`tabular-nums ${
        sign < 0
          ? "text-rose-600 dark:text-rose-400"
          : "text-emerald-600 dark:text-emerald-400"
      }`}
    >
      {sign < 0 ? "−" : ""}
      {fmtNum(value)}
    </span>
  ) : (
    <span className="text-slate-300 dark:text-slate-600">—</span>
  );
}

const FLOW_IN_BG = "bg-emerald-50/50 dark:bg-emerald-500/[0.04]";
const FLOW_OUT_BG = "bg-rose-50/50 dark:bg-rose-500/[0.03]";
const INFO_ROW_BG = "bg-slate-50/70 dark:bg-white/[0.03]";
const COUNTED_ROW_BG = "bg-sky-50/70 dark:bg-sky-500/[0.06]";

const dash = <span className="text-slate-300 dark:text-slate-600">—</span>;

function ListSection({ title, cols, rows, empty, mob, footer }) {
  return (
    <SectionCard title={title} count={rows.length}>
      {rows.length === 0 ? (
        <p className="px-5 py-6 text-center text-sm text-slate-400 dark:text-slate-500">
          {empty}
        </p>
      ) : (
        <>
          {/* Mobile: compact rows — fits the screen, no sideways scroll */}
          <ul className="divide-y divide-slate-100 sm:hidden dark:divide-white/5">
            {rows.map((r, i) => {
              const m = mob(r);
              return (
                <li key={r.id ?? i} className="px-4 py-3">
                  <div className="flex items-baseline justify-between gap-3">
                    <p className="min-w-0 flex-1 truncate text-sm font-medium">
                      {m.title}
                    </p>
                    <p className="font-semibold tabular-nums">
                      {m.amount}
                    </p>
                  </div>
                  {m.meta && (
                    <p className="mt-0.5 truncate text-xs text-slate-400">
                      {m.meta}
                    </p>
                  )}
                  {m.sub?.map((line, j) => (
                    <p
                      key={j}
                      className="mt-0.5 truncate text-[11px] text-slate-400 dark:text-slate-500"
                    >
                      {line}
                    </p>
                  ))}
                </li>
              );
            })}
          </ul>
          {/* Tablet / desktop: table */}
          <div className="hidden overflow-x-auto scroll-slim sm:block">
            <table className="w-full min-w-[36rem] text-sm">
              <thead>
                <tr className="border-b border-slate-200/80 bg-slate-50/60 text-left text-[10px] font-bold uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                  {cols.map((c) => (
                    <th
                      key={c.label}
                      className={`px-4 py-2.5 ${
                        c.right ? "text-right" : ""
                      }`}
                    >
                      {c.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                {rows.map((r, i) => (
                  <tr key={r.id ?? i}>
                    {cols.map((c) => (
                      <td
                        key={c.label}
                        className={`px-4 py-2.5 ${
                          c.right
                            ? "text-right font-semibold tabular-nums"
                            : ""
                        }`}
                      >
                        {c.render(r)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {footer}
    </SectionCard>
  );
}

/** Session header — icon, branch name, status/edited badges, then one
 *  compact meta line: the till owner in bold, its open→close window with
 *  a duration chip, and labelled bits for the float, coverage window and
 *  opening variance. `onEdits` makes the EDITED badge a button; without
 *  it the badge renders as a static label. */
const fmtDur = (a, b) => {
  const mins = Math.max(0, Math.round((new Date(b) - new Date(a)) / 60000));
  const d = Math.floor(mins / 1440);
  const h = Math.floor((mins % 1440) / 60);
  const m = mins % 60;
  if (d) return h ? `${d}d ${h}h` : `${d}d`;
  if (h) return m ? `${h}h ${m}m` : `${h}h`;
  return `${m}m`;
};

function Stat({ label, children }) {
  return (
    <div className="bg-white px-4 py-3 dark:bg-slate-900">
      <dt className="text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
        {label}
      </dt>
      <dd className="mt-0.5 text-sm font-semibold text-slate-700 dark:text-slate-200">
        {children}
      </dd>
    </div>
  );
}

/** Session header — a hero card: gradient accent strip over the icon
 *  tile, branch name + status/edited pills, the owner and open→close
 *  window (with a duration chip), then a hairline stat strip for the
 *  float, coverage window, opening variance and who closed it. The
 *  grid reflows to two columns on small screens. `actions` renders
 *  top-right on the session page (the printable report passes none);
 *  `onEdits` makes the EDITED badge a button. */
export function TillSessionTitle({ session, data, onEdits, actions }) {
  const closed = session?.closed_at;
  const owner = session?.opened_by_name;
  const closedByOther =
    session?.closed_by_name && session.closed_by_name !== owner;
  const variance =
    data?.opening_variance != null ? Number(data.opening_variance) : null;

  const stats = session
    ? [
        { label: "Float", value: fmtFloats(session.floats) },
        {
          label: "Covers",
          value: data?.window_start
            ? `since ${fmtDT(data.window_start)}`
            : "all earlier activity",
        },
        ...(variance != null
          ? [
              {
                label: "Variance",
                value: (
                  <span
                    className={`tabular-nums ${
                      variance > 0
                        ? "text-emerald-600 dark:text-emerald-400"
                        : variance < 0
                          ? "text-rose-600 dark:text-rose-400"
                          : ""
                    }`}
                  >
                    {variance > 0 ? "+" : ""}
                    {fmtNum(variance)}
                    {session.variance_reason
                      ? ` (${session.variance_reason})`
                      : ""}
                  </span>
                ),
              },
            ]
          : []),
        ...(closedByOther
          ? [{ label: "Closed by", value: session.closed_by_name }]
          : []),
      ]
    : [];
  const statCols =
    { 2: "sm:grid-cols-2", 3: "sm:grid-cols-3", 4: "sm:grid-cols-4" }[
      stats.length
    ] ?? "sm:grid-cols-4";

  return (
    <Card className="w-full overflow-hidden">
      {/* Gradient accent strip — a slim brand line across the card top */}
      <div className="h-1 bg-gradient-to-r from-indigo-600 via-violet-500 to-fuchsia-500" />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 px-4 py-4 sm:px-5">
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-600 to-violet-600 text-white shadow-lg shadow-indigo-600/25 ring-4 ring-indigo-600/10 dark:ring-indigo-400/10">
          <Vault className="h-6 w-6" />
        </span>
        <div className="min-w-0 flex-1 basis-52">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="font-display text-xl font-extrabold tracking-tight sm:text-2xl">
              {session ? (session.branch_name ?? "GENERAL") : "Till"}
            </h2>
            {session && (
              <Badge tone={session.is_open ? "emerald" : "slate"}>
                <span className="relative flex h-1.5 w-1.5">
                  {session.is_open && (
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                  )}
                  <span
                    className={`relative inline-flex h-1.5 w-1.5 rounded-full ${
                      session.is_open ? "bg-emerald-500" : "bg-slate-400"
                    }`}
                  />
                </span>
                {session.is_open ? "OPEN" : "CLOSED"}
              </Badge>
            )}
            {session?.edits?.length > 0 &&
              (onEdits ? (
                <button
                  type="button"
                  onClick={onEdits}
                  className={editedBadgeCls}
                  title="See what was edited"
                >
                  <FileDiff className="h-3 w-3" />
                  EDITED
                </button>
              ) : (
                <span className={editedBadgeCls}>
                  <FileDiff className="h-3 w-3" />
                  EDITED
                </span>
              ))}
          </div>
          {session && (
            <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
              {/* Till owner */}
              <span className="inline-flex items-center gap-1.5 font-bold text-slate-800 dark:text-slate-100">
                <UserRound className="h-3.5 w-3.5 shrink-0 text-indigo-500" />
                {owner ?? "Unknown user"}
                {owner && (
                  <span className="font-medium text-slate-400 dark:text-slate-500">
                    &rsquo;s till
                  </span>
                )}
              </span>
              {/* From → to window + duration */}
              <span className="inline-flex items-center gap-1.5 font-bold tabular-nums text-slate-800 dark:text-slate-100">
                <CalendarClock className="h-3.5 w-3.5 shrink-0 text-indigo-500" />
                {fmtDT(session.opened_at)}
                <MoveRight className="h-3.5 w-3.5 shrink-0 text-slate-300 dark:text-slate-600" />
                {closed ? (
                  fmtDT(closed)
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400">
                    <span className="relative flex h-2 w-2">
                      <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                      <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
                    </span>
                    running
                  </span>
                )}
                <span className="rounded-md bg-indigo-50 px-1.5 py-px text-[10px] font-extrabold uppercase tracking-wide text-indigo-600 ring-1 ring-inset ring-indigo-200/70 dark:bg-indigo-500/10 dark:text-indigo-300 dark:ring-indigo-400/20">
                  {fmtDur(session.opened_at, closed ?? Date.now())}
                </span>
              </span>
            </div>
          )}
        </div>
        {actions && (
          <div className="flex flex-wrap items-center justify-end gap-2">
            {actions}
          </div>
        )}
      </div>
      {stats.length > 0 && (
        <dl
          className={`grid grid-cols-2 gap-px border-t border-slate-200/80 bg-slate-200/70 dark:border-white/10 dark:bg-white/10 ${statCols}`}
        >
          {stats.map((s) => (
            <Stat key={s.label} label={s.label}>
              {s.value}
            </Stat>
          ))}
        </dl>
      )}
    </Card>
  );
}

/** The whole body of the till-session view: daily target card, the
 *  money-flow matrix and every itemized list section — identical on
 *  the session page and the printable report.
 *
 *  Props:
 *    sessionId   — the till's id (till-provenance comparisons)
 *    data        — GET /till/sessions/<id>/ payload
 *    storeReport — GET /stock-report/ rows pre-filtered to SHELF, or
 *                  null when the viewer can't see the store section
 *    flowView    — "expected" | "actual" (defaults to "expected")
 *    onFlowView  — when set, the "Collected + expected / Collected
 *                  only" toggle renders (hidden in print)
 *    targetAction — optional node for the Daily target card header
 *    sections    — optional Set of section keys (TILL_REPORT_SECTIONS)
 *                  limiting which blocks render; null shows everything
 *                  (the report page's checkbox picker)
 */
export function TillSessionBody({
  sessionId,
  data,
  storeReport = null,
  flowView = "expected",
  onFlowView = null,
  targetAction = null,
  sections = null,
}) {
  const feats = useFeatureSections();
  // The items table's production columns only exist while the company
  // uses the production section — they drop out entirely when it's off.
  const productionOn = featureEnabled(feats, "production_management");
  const kinds = data?.kinds ?? SALE_KINDS;
  const hasKind = (k) => kinds.includes(k);
  const show = (k) =>
    (!sections || sections.has(k)) &&
    (!TILL_SECTION_KINDS[k] || TILL_SECTION_KINDS[k].some(hasKind));
  // Rows / columns / sections bound to a disabled kind drop out
  // entirely — the backend already leaves the records out of every
  // figure, so nothing here carries their values.
  const carriedCols = INFO_CARRIED.filter(([k]) =>
    hasKind(CARRIED_COL_KIND[k])
  );
  const amberCols = carriedCols.filter(([k]) => k !== "gifts");
  const paperRows = PAPER_ROWS.filter(([key]) =>
    hasKind(PAPER_ROW_KIND[key])
  );
  const moneyIn = MONEY_IN.filter(
    ([key]) => !MONEY_IN_KIND[key] || hasKind(MONEY_IN_KIND[key])
  );
  const paperSum = paperRows
    .map(([, label]) => label.replace(" receipts", ""))
    .join(" + ");
  const session = data?.session;
  const hasCounts =
    session?.closing_counts &&
    Object.keys(session.closing_counts).length > 0;
  const modes = data?.modes ?? [];
  const rows = data?.rows ?? {};
  const info = data?.info ?? {};
  const lists = data?.lists ?? {};
  const rowTotal = (key) =>
    modes.reduce((s, m) => s + Number(rows[key]?.[m] ?? 0), 0);
  // Difference = counted − expected, computed live so the row stays
  // consistent with the matrix above it — `session.variance` is the
  // figure frozen at close, which post-close corrections (a drawing
  // edit re-freezing expected_amounts, a backdated sync) can move
  // off the live recompute.
  const countedTotal = Object.values(session?.closing_counts ?? {}).reduce(
    (s, v) => s + Number(v),
    0
  );
  const liveVariance = countedTotal - rowTotal("expected");
  // When the date filter narrows the window the Difference row shows
  // the windowed figure — `coverage_variance` still carries the
  // whole-session number (the counted money can't be split by a
  // filter), so the page never silently disagrees with the till list.
  const coverageVariance =
    data?.coverage_variance != null
      ? Number(data.coverage_variance)
      : null;
  const coverageDiffers =
    coverageVariance != null &&
    Math.abs(coverageVariance - liveVariance) > 0.005;
  const differenceTitle =
    [
      session?.variance != null &&
      Math.abs(Number(session.variance) - liveVariance) > 0.005
        ? `Recorded at close: ${fmtNum(session.variance)}`
        : null,
      coverageDiffers
        ? `Whole session: ${
            coverageVariance > 0 ? "+" : ""
          }${fmtNum(coverageVariance)}`
        : null,
    ]
      .filter(Boolean)
      .join(" · ") || undefined;
  const coverageHint = coverageDiffers ? (
    <span className="text-[10px] font-normal text-slate-400 dark:text-slate-500">
      whole session {coverageVariance > 0 ? "+" : ""}
      {fmtNum(coverageVariance)}
    </span>
  ) : null;

  const groupRow = (label) => (
    <tr key={`group-${label}`}>
      <td
        colSpan={modes.length + 2 + carriedCols.length}
        className="px-4 pb-1 pl-5 pt-4 text-[10px] font-bold uppercase tracking-widest text-slate-400 dark:text-slate-500"
      >
        {label}
      </td>
    </tr>
  );

  // The still-to-collect and gifts columns only carry figures on the
  // paper rows — a still-owed balance isn't money that moved, so no
  // flow row fills them (the filtered window's unpaid slices already
  // show on the Pending/Credit receipts rows above).
  const noCarried = (
    <>
      {carriedCols.map(([k]) => (
        <td key={k} className="px-4 py-2 text-right">
          {dash}
        </td>
      ))}
    </>
  );

  const moneyRow = ([key, label, sign]) => (
    <tr key={key} className={sign < 0 ? FLOW_OUT_BG : FLOW_IN_BG}>
      <td className="px-4 py-2 pl-5 font-medium">{label}</td>
      {modes.map((m) => (
        <td key={m} className="px-4 py-2 text-right">
          <MoneyCell value={rows[key]?.[m]} sign={sign} />
        </td>
      ))}
      {noCarried}
      <td className="px-4 py-2 pr-5 text-right font-semibold tabular-nums">
        <span
          className={
            sign < 0 && rowTotal(key)
              ? "text-rose-600 dark:text-rose-400"
              : "text-emerald-600 dark:text-emerald-400"
          }
        >
          {sign < 0 && rowTotal(key) ? "−" : ""}
          {fmtNum(rowTotal(key))}
        </span>
      </td>
    </tr>
  );

  // Bold running-total row for the derived figures the backend ships
  // (Total collected / Revenue) — same channel + total cells, no sign.
  const sumRow = (key, label, tint = "bg-slate-50/60 dark:bg-white/[0.03]") => (
    <tr
      key={key}
      className={`border-t border-slate-200 dark:border-white/10 ${tint}`}
    >
      <td className="px-4 py-2 pl-5 font-display font-bold">{label}</td>
      {modes.map((m) => (
        <td
          key={m}
          className="px-4 py-2 text-right font-display font-bold tabular-nums"
        >
          {fmtNum(rows[key]?.[m] ?? 0)}
        </td>
      ))}
      {noCarried}
      <td className="px-4 py-2 pr-5 text-right font-display font-bold tabular-nums">
        {fmtNum(rowTotal(key))}
      </td>
    </tr>
  );

  // Paper-side row — paid part per channel, still-owed in the amber
  // columns, gifts in the violet one, receipt-set value in Total.
  const paperRow = (key, label, paidKey, carried, strong = false) => (
    <tr
      key={key}
      className={`${INFO_ROW_BG} ${
        strong ? "border-t border-slate-200 dark:border-white/10" : ""
      }`}
    >
      <td
        className={`px-4 py-2 pl-5 font-medium ${
          strong
            ? "font-display font-bold text-slate-900 dark:text-slate-100"
            : "text-slate-600 dark:text-slate-300"
        }`}
      >
        {label}
      </td>
      {modes.map((m) => (
        <td key={m} className="px-4 py-2 text-right">
          {paidKey ? (
            paidCell(paidKey, m)
          ) : (
            <span className="text-slate-300 dark:text-slate-600">—</span>
          )}
        </td>
      ))}
      {carriedCols.map(([k, , cls]) => (
        <td key={k} className="px-4 py-2 text-right">
          {carried[k] && Number(info[carried[k]]) ? (
            <span className={`font-semibold tabular-nums ${cls}`}>
              {fmtNum(info[carried[k]])}
            </span>
          ) : (
            dash
          )}
        </td>
      ))}
      <td
        className={`px-4 py-2 pr-5 text-right font-semibold tabular-nums ${
          strong
            ? "font-display font-bold text-slate-900 dark:text-slate-100"
            : "text-slate-500 dark:text-slate-400"
        }`}
      >
        {fmtNum(info[key] ?? 0)}
      </td>
    </tr>
  );

  const mGroup = (label) => (
    <li
      key={`m-${label}`}
      className="bg-slate-50/60 px-5 pb-1.5 pt-3 text-[10px] font-bold uppercase tracking-widest text-slate-400 dark:bg-white/[0.02] dark:text-slate-500"
    >
      {label}
    </li>
  );

  const mFlowRow = ([key, label, sign]) => {
    const parts = modes
      .map((m) => [m, Number(rows[key]?.[m] ?? 0)])
      .filter(([, v]) => v);
    const total = rowTotal(key);
    return (
      <li
        key={key}
        className={`px-5 py-3 ${sign < 0 ? FLOW_OUT_BG : FLOW_IN_BG}`}
      >
        <div className="flex items-baseline justify-between gap-3">
          <p className="text-sm font-medium">{label}</p>
          <p
            className={`font-semibold tabular-nums ${
              sign < 0 && total
                ? "text-rose-600 dark:text-rose-400"
                : "text-emerald-600 dark:text-emerald-400"
            }`}
          >
            {sign < 0 && total ? "−" : ""}
            {fmtNum(total)}
          </p>
        </div>
        {parts.length > 0 && (
          <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-slate-400">
            {parts.map(([m, v]) => (
              <span key={m}>
                {MODE_LABELS[m] ?? m}{" "}
                <span
                  className={
                    sign < 0
                      ? "text-rose-500 dark:text-rose-400"
                      : "font-medium text-emerald-600/80 dark:text-emerald-400/80"
                  }
                >
                  {sign < 0 ? "−" : ""}
                  {fmtNum(v)}
                </span>
              </span>
            ))}
          </p>
        )}
      </li>
    );
  };

  // Bold running-total row (Total collected / Revenue) — mobile twin
  // of the desktop `sumRow`.
  const mSumRow = (key, label) => {
    const parts = modes
      .map((m) => [m, Number(rows[key]?.[m] ?? 0)])
      .filter(([, v]) => v);
    return (
      <li
        key={key}
        className="border-t border-slate-200 bg-slate-50/60 px-5 py-3 dark:border-white/10 dark:bg-white/[0.03]"
      >
        <div className="flex items-baseline justify-between gap-3">
          <p className="font-display font-bold">{label}</p>
          <p className="font-display font-bold tabular-nums">
            {fmtNum(rowTotal(key))}
          </p>
        </div>
        {parts.length > 0 && (
          <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-slate-400">
            {parts.map(([m, v]) => (
              <span key={m}>
                {MODE_LABELS[m] ?? m}{" "}
                <span className="font-semibold text-slate-600 dark:text-slate-300">
                  {fmtNum(v)}
                </span>
              </span>
            ))}
          </p>
        )}
      </li>
    );
  };

  // Per-channel cell for info rows — the paid part of a receipt set
  // piling up under the channel it came in through.
  const paidCell = (paidKey, m) => {
    const v = Number(info.paid_by_mode?.[paidKey]?.[m] ?? 0);
    return v ? (
      <span className="tabular-nums text-slate-500 dark:text-slate-400">
        {fmtNum(v)}
      </span>
    ) : (
      <span className="text-slate-300 dark:text-slate-600">—</span>
    );
  };

  const mInfoRow = (
    key,
    label,
    valueClass = "",
    paidKey = null,
    carried = null,
    strong = false
  ) => {
    const paidMap = paidKey ? (info.paid_by_mode?.[paidKey] ?? {}) : null;
    const parts = paidMap
      ? modes.map((m) => [m, Number(paidMap[m] ?? 0)]).filter(([, v]) => v)
      : [];
    const owedParts = carried
      ? carriedCols
          .map(([k, lbl, cls]) => [
            lbl,
            Number(info[carried[k]] ?? 0),
            cls,
          ])
          .filter(([, v]) => v)
      : [];
    return (
      <li
        key={key}
        className={`px-5 py-3 ${INFO_ROW_BG} ${
          strong
            ? "border-t border-slate-200 dark:border-white/10"
            : ""
        }`}
      >
        <div className="flex items-baseline justify-between gap-3">
          <p
            className={
              strong
                ? "font-display font-bold"
                : "text-sm font-medium text-slate-600 dark:text-slate-300"
            }
          >
            {label}
          </p>
          <p
            className={`font-semibold tabular-nums ${
              strong ? "font-display font-bold" : ""
            } ${valueClass}`}
          >
            {fmtNum(info[key] ?? 0)}
          </p>
        </div>
        {(parts.length > 0 || owedParts.length > 0) && (
          <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-slate-400">
            {parts.map(([m, v]) => (
              <span key={m}>
                {MODE_LABELS[m] ?? m}{" "}
                <span className="font-medium text-slate-500 dark:text-slate-300">
                  {fmtNum(v)}
                </span>
              </span>
            ))}
            {owedParts.map(([lbl, v, cls]) => (
              <span key={lbl}>
                {lbl}{" "}
                <span className={`font-medium ${cls}`}>{fmtNum(v)}</span>
              </span>
            ))}
          </p>
        )}
      </li>
    );
  };

  // ---- Analysis list columns ----------------------------------------
  const refCell = (r) => (
    <span className="font-medium">
      {r.ref}
      {r.carried && (
        <Badge tone="amber" className="ml-1.5">
          carried
        </Badge>
      )}
    </span>
  );
  const clientCell = (r) => r.client || dash;
  const dtCell = (key) => (r) => (
    <span className="tabular-nums text-slate-500 dark:text-slate-400">
      {fmtDT(r[key])}
    </span>
  );
  const numCell = (key) => (r) => fmtNum(r[key]);

  // A till is identified by the employee who opened it (+ when).
  const tillCell = (key) => (r) =>
    r[key] ? (
      <span
        title={`Till #${r[key].id} · opened ${fmtDT(r[key].at)}`}
        className="whitespace-nowrap"
      >
        {r[key].by || dash}
      </span>
    ) : (
      dash
    );
  const collectionsCell = (r) =>
    r.collections?.length ? (
      <ul className="space-y-0.5">
        {r.collections.map((p, i) => {
          const otherTill = !p.till || p.till.id !== Number(sessionId);
          return (
            <li key={i} className="whitespace-nowrap text-xs">
              <span className="font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                {fmtNum(p.amount)}
              </span>{" "}
              <span
                className={
                  otherTill
                    ? "text-amber-600 dark:text-amber-400"
                    : "text-slate-500 dark:text-slate-400"
                }
              >
                {MODE_LABELS[p.mode] ?? p.mode} · {p.by || "—"} ·{" "}
                {p.till
                  ? otherTill
                    ? `${p.till.by}'s till`
                    : "this till"
                  : "no till"}
              </span>
            </li>
          );
        })}
      </ul>
    ) : (
      dash
    );

  // "Money" column — marks each collection as money into this till
  // vs money that went to another till (none here).
  const moneyDirCell = (r) => {
    const inn = (r.collections ?? [])
      .filter((p) => p.till && p.till.id === Number(sessionId))
      .reduce((t, p) => t + Number(p.amount), 0);
    const out = (r.collections ?? [])
      .filter((p) => !p.till || p.till.id !== Number(sessionId))
      .reduce((t, p) => t + Number(p.amount), 0);
    return inn || out ? (
      <ul className="space-y-1 whitespace-nowrap text-xs">
        {inn > 0 && (
          <li className="flex items-center gap-1.5">
            <Badge tone="emerald">Money in</Badge>
            <span className="font-semibold tabular-nums">
              {fmtNum(inn)}
            </span>
          </li>
        )}
        {out > 0 && (
          <li className="flex items-center gap-1.5">
            <Badge tone="amber">To another till</Badge>
            <span className="font-semibold tabular-nums">
              {fmtNum(out)}
            </span>
          </li>
        )}
      </ul>
    ) : (
      dash
    );
  };
  const clearedHereCell = (r) =>
    !r.cleared_till || r.cleared_till.id !== Number(sessionId) ? (
      <Badge tone="amber">To another till</Badge>
    ) : (
      <Badge tone="emerald">Money in</Badge>
    );

  const dueCols = [
    { label: "Receipt", render: refCell },
    { label: "Client", render: clientCell },
    { label: "Issued", render: dtCell("created_at") },
    { label: "Sold by", render: (r) => r.sold_by || dash },
    { label: "Total", right: true, render: numCell("total") },
    { label: "Paid", right: true, render: numCell("paid") },
    {
      label: "Balance",
      right: true,
      render: (r) => (
        <span className="text-amber-600 dark:text-amber-400">
          {fmtNum(r.balance)}
        </span>
      ),
    },
    { label: "Money", render: moneyDirCell },
    { label: "Collections", render: collectionsCell },
  ];
  const giftCols = [
    { label: "Receipt", render: refCell },
    { label: "Client", render: clientCell },
    { label: "Issued", render: dtCell("created_at") },
    { label: "Value", right: true, render: numCell("total") },
  ];
  const cancelledCols = [
    { label: "Receipt", render: refCell },
    {
      label: "Kind",
      render: (r) => <Badge tone="rose">{r.kind}</Badge>,
    },
    { label: "Client", render: clientCell },
    { label: "Issued", render: dtCell("created_at") },
    { label: "Cancelled", render: dtCell("cancelled_at") },
    { label: "Cancelled by", render: (r) => r.by || dash },
    { label: "Total", right: true, render: numCell("total") },
  ];
  const bankingCols = [
    { label: "Time", render: dtCell("created_at") },
    { label: "Type", render: (r) => r.kind },
    { label: "Channels", render: (r) => fmtFloats(r.channels) },
    { label: "Received by", render: (r) => r.received_by || dash },
    { label: "Note", render: (r) => r.note || dash },
    { label: "By", render: (r) => r.by || dash },
    { label: "Amount", right: true, render: numCell("amount") },
  ];
  const stockItemsCell = (r) => (
    <ul className="space-y-0.5">
      {(r.items ?? []).map((it, i) => (
        <li key={i} className="whitespace-nowrap text-xs">
          <span className="font-medium">{it.name}</span>{" "}
          <span className="text-slate-500 dark:text-slate-400">
            ×{fmtNum(it.qty)}
            {it.unit ? ` ${it.unit}` : ""}
            {it.price != null ? ` @ ${fmtNum(it.price)}` : ""}
          </span>
        </li>
      ))}
    </ul>
  );
  const stockPurchaseCols = [
    { label: "Time", render: dtCell("created_at") },
    { label: "Supplier", render: (r) => r.supplier || dash },
    { label: "Items", render: stockItemsCell },
    { label: "Paid via", render: (r) => MODE_LABELS[r.mode] ?? r.mode },
    { label: "By", render: (r) => r.by || dash },
    { label: "Amount", right: true, render: numCell("amount") },
  ];
  const itemCols = [
    {
      label: "Item",
      render: (r) => <span className="font-medium">{r.item}</span>,
    },
    {
      label: "Unit",
      render: (r) =>
        r.unit ? (
          <span className="text-slate-500 dark:text-slate-400">
            {r.unit}
          </span>
        ) : (
          dash
        ),
    },
    { label: "Opening", right: true, render: numCell("opening") },
    ...(productionOn
      ? [
          {
            label: "Production",
            right: true,
            render: numCell("stock_in"),
          },
          {
            // Stock on hand for the window — opening balance + produced in.
            label: "Total production",
            right: true,
            render: (r) =>
              fmtNum(Number(r.opening ?? 0) + Number(r.stock_in ?? 0)),
          },
        ]
      : []),
    {
      label: "Sold",
      right: true,
      render: (r) => (
        <>
          {fmtNum(r.qty)}
          {Number(r.returned) ? (
            <span className="ml-1 text-xs font-normal text-rose-600 dark:text-rose-400">
              −{fmtNum(r.returned)}
            </span>
          ) : null}
        </>
      ),
    },
    { label: "Closing balance", right: true, render: numCell("closing") },
    { label: "Value", right: true, render: numCell("total") },
  ];
  // Shelf stock ledger — Used bundles both out-movements (trade +
  // stock out).
  const usedQty = (r) =>
    Number(r.traded_out ?? 0) + Number(r.stocked_out ?? 0);
  const storeCols = [
    {
      label: "Item",
      render: (r) => (
        <>
          <p className="font-medium">{r.name}</p>
          <p className="text-xs font-normal text-slate-400 dark:text-slate-500">
            {r.category ?? "UNCATEGORIZED"} · {r.unit_of_measure}
          </p>
        </>
      ),
    },
    { label: "Opening", right: true, render: numCell("opening") },
    { label: "Requested", right: true, render: numCell("requested") },
    { label: "Purchases", right: true, render: numCell("stocked_in") },
    {
      label: "Used",
      right: true,
      render: (r) => fmtNum(usedQty(r)),
    },
    { label: "Closing", right: true, render: numCell("closing") },
  ];
  const collectedCols = [
    { label: "Receipt", render: refCell },
    { label: "Client", render: clientCell },
    { label: "Issued", render: dtCell("sale_created_at") },
    { label: "Sold by", render: (r) => r.sold_by || dash },
    { label: "Sold under", render: tillCell("sold_till") },
    { label: "Mode", render: (r) => MODE_LABELS[r.mode] ?? r.mode },
    { label: "Collected", render: dtCell("created_at") },
    { label: "Cleared by", render: (r) => r.cleared_by || dash },
    { label: "Cleared under", render: tillCell("cleared_till") },
    { label: "Money", render: clearedHereCell },
    { label: "Amount", right: true, render: numCell("amount") },
  ];

  const dueMob = (r) => ({
    title: r.ref,
    amount: fmtNum(r.balance),
    meta: `${r.client || "No client"} · paid ${fmtNum(r.paid)} of ${fmtNum(
      r.total
    )} · ${fmtDT(r.created_at)}`,
    sub: (r.collections ?? []).map((p) =>
      p.till && p.till.id === Number(sessionId)
        ? `money in ${fmtNum(p.amount)} ${
            MODE_LABELS[p.mode] ?? p.mode
          } · ${p.by || "—"}`
        : `to ${p.till ? `${p.till.by}'s till` : "no till"} ${fmtNum(
            p.amount
          )} ${MODE_LABELS[p.mode] ?? p.mode} · ${p.by || "—"}`
    ),
  });
  const giftMob = (r) => ({
    title: r.ref,
    amount: fmtNum(r.total),
    meta: `${r.client || "No client"} · ${fmtDT(r.created_at)}`,
  });
  const cancelledMob = (r) => ({
    title: r.ref,
    amount: fmtNum(r.total),
    meta: `${r.kind} · ${r.client || "No client"} · cancelled ${fmtDT(
      r.cancelled_at
    )}`,
  });
  const bankingMob = (r) => ({
    title: r.kind,
    amount: fmtNum(r.amount),
    meta: `${fmtFloats(r.channels)} · ${fmtDT(r.created_at)}${
      r.received_by ? ` · to ${r.received_by}` : ""
    }`,
  });
  const stockPurchaseMob = (r) => ({
    title: r.supplier || "Stock purchase",
    amount: fmtNum(r.amount),
    meta: `${MODE_LABELS[r.mode] ?? r.mode} · ${fmtDT(r.created_at)}${
      r.by ? ` · ${r.by}` : ""
    }`,
    sub: (r.items ?? []).map(
      (it) =>
        `${it.name} ×${fmtNum(it.qty)}${it.unit ? ` ${it.unit}` : ""}${
          it.price != null ? ` @ ${fmtNum(it.price)}` : ""
        }`
    ),
  });
  const itemMob = (r) => ({
    title: r.item,
    amount: fmtNum(r.total),
    meta: `sold ${fmtNum(r.qty)}${r.unit ? ` ${r.unit}` : ""}${
      Number(r.returned) ? ` (−${fmtNum(r.returned)})` : ""
    } · bal ${fmtNum(r.closing)}`,
    sub: productionOn
      ? [
          `opening ${fmtNum(r.opening)} + production ${fmtNum(
            r.stock_in
          )} = ${fmtNum(Number(r.opening ?? 0) + Number(r.stock_in ?? 0))}`,
        ]
      : [],
  });
  const storeMob = (r) => ({
    title: r.name,
    amount: fmtNum(r.closing),
    meta: `${r.category ?? "Uncategorized"} · opening ${fmtNum(
      r.opening
    )} · requested ${fmtNum(r.requested)} · purchases ${fmtNum(
      r.stocked_in
    )} · used ${fmtNum(usedQty(r))}`,
  });
  const collectedMob = (r) => ({
    title: r.ref,
    amount: fmtNum(r.amount),
    meta: `${
      !r.cleared_till || r.cleared_till.id !== Number(sessionId)
        ? `to ${r.cleared_till ? `${r.cleared_till.by}'s till` : "no till"}`
        : "money in"
    } · ${r.client || "No client"} · ${
      MODE_LABELS[r.mode] ?? r.mode
    } · ${fmtDT(r.created_at)}`,
    sub: [
      `sold by ${r.sold_by || "—"}${
        r.sold_till ? ` · under ${r.sold_till.by}'s till` : ""
      }${r.sale_created_at ? ` · ${fmtD(r.sale_created_at)}` : ""}`,
      `cleared by ${r.cleared_by || "—"}${
        r.cleared_till ? ` · under ${r.cleared_till.by}'s till` : ""
      }`,
    ],
  });

  // Totals for the two collection directions — money this till's
  // receipts brought in vs money taken under other tills.
  const sumRows = (rows, f) => rows.reduce((t, r) => t + f(r), 0);
  const collSplit = (r, other) =>
    sumRows(r.collections ?? [], (p) =>
      (!p.till || p.till.id !== Number(sessionId)) === other
        ? Number(p.amount)
        : 0
    );
  const footStat = (label, value, tone) => (
    <span className="text-slate-500 dark:text-slate-400">
      {label}{" "}
      <b className={`tabular-nums ${tone}`}>{fmtNum(value)}</b>
    </span>
  );
  const dueFooter = (rows) =>
    rows.length > 0 && (
      <div className="flex flex-wrap gap-x-6 gap-y-1 border-t border-slate-200/80 px-5 py-3 text-xs dark:border-white/10">
        {footStat(
          "Collected under this till:",
          sumRows(rows, (r) => collSplit(r, false)),
          "text-emerald-600 dark:text-emerald-400"
        )}
        {footStat(
          "Collected under other tills:",
          sumRows(rows, (r) => collSplit(r, true)),
          "text-amber-600 dark:text-amber-400"
        )}
        {footStat(
          "Still owed:",
          sumRows(rows, (r) => Number(r.balance)),
          "text-rose-600 dark:text-rose-400"
        )}
      </div>
    );
  const collectedFooter = (rows) =>
    rows.length > 0 && (
      <div className="border-t border-slate-200/80 px-5 py-3 text-xs dark:border-white/10">
        {footStat(
          "Money in — collected under this till:",
          sumRows(rows, (r) => Number(r.amount)),
          "text-emerald-600 dark:text-emerald-400"
        )}
      </div>
    );
  const paidLaterFooter = (rows) =>
    rows.length > 0 && (
      <div className="border-t border-slate-200/80 px-5 py-3 text-xs dark:border-white/10">
        {footStat(
          "Settled after this window — money this till never held:",
          sumRows(rows, (r) => Number(r.amount)),
          "text-amber-600 dark:text-amber-400"
        )}
      </div>
    );
  const stockPurchasesFooter = (rows) => {
    if (!rows.length) return null;
    const byMode = {};
    rows.forEach((r) => {
      const m = r.mode;
      byMode[m] = (byMode[m] ?? 0) + Number(r.amount);
    });
    return (
      <div className="flex flex-wrap gap-x-6 gap-y-1 border-t border-slate-200/80 px-5 py-3 text-xs dark:border-white/10">
        {footStat(
          "Paid from the till:",
          sumRows(rows, (r) => Number(r.amount)),
          "text-rose-600 dark:text-rose-400"
        )}
        {Object.entries(byMode).map(([m, v]) =>
          footStat(`${MODE_LABELS[m] ?? m}:`, v, "")
        )}
      </div>
    );
  };
  const storeFooter = (rows) =>
    rows.length > 0 && (
      <div className="flex flex-wrap gap-x-6 gap-y-1 border-t border-slate-200/80 px-5 py-3 text-xs dark:border-white/10">
        {footStat(
          "Opening:",
          sumRows(rows, (r) => Number(r.opening)),
          ""
        )}
        {footStat(
          "Requested:",
          sumRows(rows, (r) => Number(r.requested)),
          ""
        )}
        {footStat(
          "Purchases:",
          sumRows(rows, (r) => Number(r.stocked_in)),
          ""
        )}
        {footStat("Used:", sumRows(rows, usedQty), "")}
        {footStat(
          "Closing:",
          sumRows(rows, (r) => Number(r.closing)),
          ""
        )}
        <span className="text-slate-400 dark:text-slate-500">
          Used = trade out + stock out
        </span>
      </div>
    );

  // Daily target — attainment is measured on total sold (issued
  // SALE + CREDIT + GIFT receipts), which follow the date filter too.
  const target =
    Number(session?.target) > 0 ? Number(session.target) : null;
  const targetBase = Number(info.sales_all ?? 0);
  const targetPct = target ? (targetBase / target) * 100 : null;
  // Everything collected to date on sale/credit receipts, plus what is
  // still owed — balanced against everything ever sold on those kinds.
  const issued = Number(
    info.sold_to_date ?? Number(info.sales_all ?? 0) - Number(info.gifts ?? 0)
  );
  const collectedToDate = Object.values(info.paid_by_mode?.sold ?? {}).reduce(
    (s, v) => s + Number(v),
    0
  );
  const owedToDate =
    Number(info.pending_receipts ?? 0) +
    Number(info.credits_balance ?? 0);
  const checkDiff = issued - collectedToDate - owedToDate;

  const checkCell =
    Math.abs(checkDiff) < 0.005 ? (
      <span className="font-semibold text-emerald-600 dark:text-emerald-400">
        ✓ adds up
      </span>
    ) : checkDiff > 0 ? (
      <span className="font-semibold text-amber-600 dark:text-amber-400">
        +{fmtNum(checkDiff)} paid after close
      </span>
    ) : (
      <span className="font-semibold text-rose-600 dark:text-rose-400">
        {fmtNum(checkDiff)} missing
      </span>
    );

  return (
    <div className="space-y-5">
      {show("target") && (
      <SectionCard title="Daily target" action={targetAction}>
        {target == null ? (
          <p className="px-5 py-6 text-center text-sm text-slate-400 dark:text-slate-500">
            No daily target set on this till.
          </p>
        ) : (
          <div className="px-5 py-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="text-sm text-slate-500 dark:text-slate-400">
                Total sold{" "}
                <b className="font-display text-base text-slate-900 dark:text-slate-100">
                  {fmtNum(targetBase)}
                </b>{" "}
                of{" "}
                <b className="font-display text-base text-slate-900 dark:text-slate-100">
                  {fmtNum(target)}
                </b>
              </p>
              <p
                className={`font-display text-lg font-bold tabular-nums ${
                  targetPct >= 100
                    ? "text-emerald-600 dark:text-emerald-400"
                    : "text-indigo-600 dark:text-indigo-400"
                }`}
              >
                {targetPct.toFixed(1)}%
              </p>
            </div>
            <div className="mt-2.5 h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-white/5">
              <div
                className={`h-full rounded-full ${
                  targetPct >= 100
                    ? "bg-gradient-to-r from-emerald-500 to-emerald-400"
                    : "bg-gradient-to-r from-indigo-500 to-violet-500"
                }`}
                style={{
                  width: `${Math.min(targetPct, 100)}%`,
                }}
              />
            </div>
            <p className="mt-1.5 text-xs text-slate-400 dark:text-slate-500">
              {targetPct >= 100
                ? `Target exceeded by ${fmtNum(
                    targetBase - target
                  )}`
                : `${fmtNum(target - targetBase)} short of target`}
            </p>
          </div>
        )}
        {(lists.employees ?? []).length > 0 && (
          <div className="border-t border-slate-200/80 dark:border-white/5">
            <p className="px-5 pb-1 pt-3.5 text-[10px] font-bold uppercase tracking-widest text-slate-400 dark:text-slate-500">
              Employee performance
            </p>
            <ul className="divide-y divide-slate-100 dark:divide-white/5">
              {lists.employees.map((e) => (
                <li
                  key={e.id ?? e.name}
                  className="flex items-center justify-between gap-3 px-5 py-2.5"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold">
                      {e.name}
                    </p>
                    <p className="text-xs text-slate-400 dark:text-slate-500">
                      {e.receipts} receipts · issued{" "}
                      {fmtNum(e.sales_total)}
                      {e.target_share != null &&
                        ` · share ${fmtNum(e.target_share)}`}
                    </p>
                  </div>
                  {(e.target_pct != null ||
                    e.target_pct_total != null) && (
                    <div className="flex shrink-0 items-start gap-4 text-right">
                      {e.target_pct != null && (
                        <div>
                          <p
                            className={`font-display text-sm font-bold tabular-nums ${
                              e.target_pct >= 100
                                ? "text-emerald-600 dark:text-emerald-400"
                                : e.target_pct >= 50
                                  ? "text-amber-600 dark:text-amber-400"
                                  : "text-rose-600 dark:text-rose-400"
                            }`}
                          >
                            {e.target_pct}%
                          </p>
                          <p className="text-[9px] font-bold uppercase tracking-wide text-slate-400 dark:text-slate-500">
                            of share
                          </p>
                        </div>
                      )}
                      {e.target_pct_total != null && (
                        <div>
                          <p className="font-display text-sm font-bold tabular-nums text-indigo-600 dark:text-indigo-400">
                            {e.target_pct_total}%
                          </p>
                          <p className="text-[9px] font-bold uppercase tracking-wide text-slate-400 dark:text-slate-500">
                            of target
                          </p>
                        </div>
                      )}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
      </SectionCard>
      )}

      {show("flow") && (
      <SectionCard
        title="Money flow"
        action={
          onFlowView && (
            <div className="flex rounded-xl bg-slate-100 p-0.5 text-xs font-semibold print:hidden dark:bg-white/5">
              {[
                ["expected", "Collected + expected"],
                ["actual", "Collected only"],
              ].map(([v, label]) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => onFlowView(v)}
                  className={`rounded-lg px-3 py-1.5 transition-all ${
                    flowView === v
                      ? "bg-white text-indigo-600 shadow-sm dark:bg-white/10 dark:text-indigo-300"
                      : "text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          )
        }
      >
        {/* Mobile: stacked flow rows — no sideways scroll. Expected
            (paper) figures first, then the actual money movement. */}
        <ul className="divide-y divide-slate-100 sm:hidden dark:divide-white/5">
          {flowView === "expected" && (
            <>
              {mGroup("Expected — receipts issued this window")}
              {paperRows.map(([key, label, paidKey, carried]) =>
                mInfoRow(key, label, "", paidKey, carried)
              )}
              {mInfoRow(
                PAPER_TOTAL[0],
                PAPER_TOTAL[1],
                "",
                PAPER_TOTAL[2],
                PAPER_TOTAL[3],
                true
              )}
              {Number(info.cancelled_value) > 0 &&
                mInfoRow(
                  "cancelled_value",
                  "Voided receipts",
                  "",
                  "cancelled_win",
                  null
                )}
              {Number(info.paid_later_total) > 0 &&
                mInfoRow(
                  "paid_later_total",
                  "Paid later (other days)",
                  "",
                  "paid_later",
                  null
                )}
              <li
                className={`flex items-baseline justify-between gap-3 px-5 py-3 ${INFO_ROW_BG}`}
              >
                <p className="text-sm font-medium text-slate-600 dark:text-slate-300">
                  Check — sold = collected + owed
                </p>
                <p className="tabular-nums">{checkCell}</p>
              </li>
            </>
          )}
          {mFlowRow(["opening_float", "Opening float", 1])}
          {mGroup("Money in")}
          {moneyIn.map(mFlowRow)}
          {mSumRow("collected", "Total collected")}
          {mGroup("Money out")}
          {MONEY_OUT.map(mFlowRow)}
          {mSumRow("revenue", "Revenue")}
          {mFlowRow(["banking", "Banking / owner drawing", -1])}
          <li className="border-t-2 border-slate-200 bg-slate-50/60 px-5 py-3 dark:border-white/10 dark:bg-white/[0.03]">
            <div className="flex items-baseline justify-between gap-3">
              <p className="font-display font-bold">Expected in till</p>
              <p className="font-display font-bold tabular-nums">
                {fmtNum(rowTotal("expected"))}
              </p>
            </div>
            <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-slate-400">
              {modes.map((m) => (
                <span key={m}>
                  {MODE_LABELS[m] ?? m}{" "}
                  <span className="font-semibold text-slate-600 dark:text-slate-300">
                    {fmtNum(rows.expected?.[m] ?? 0)}
                  </span>
                </span>
              ))}
            </p>
          </li>
          {hasCounts && (
            <>
              <li className={`px-5 py-3 ${COUNTED_ROW_BG}`}>
                <div className="flex items-baseline justify-between gap-3">
                  <p className="text-sm font-semibold text-sky-700 dark:text-sky-300">
                    Money counted at close
                  </p>
                  <p className="font-semibold tabular-nums">
                    {fmtNum(
                      Object.values(session.closing_counts).reduce(
                        (s, v) => s + Number(v),
                        0
                      )
                    )}
                  </p>
                </div>
                <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-slate-400">
                  {modes.map(
                    (m) =>
                      session.closing_counts[m] != null && (
                        <span key={m}>
                          {MODE_LABELS[m] ?? m}{" "}
                          {fmtNum(session.closing_counts[m])}
                        </span>
                      )
                  )}
                </p>
              </li>
              <li className={`px-5 py-3 ${INFO_ROW_BG}`}>
                <div className="flex items-baseline justify-between gap-3">
                  <p className="text-sm font-medium text-slate-600 dark:text-slate-300">
                    Difference
                  </p>
                  <p
                    className={`font-display font-bold tabular-nums ${
                      liveVariance > 0
                        ? "text-emerald-600 dark:text-emerald-400"
                        : liveVariance < 0
                          ? "text-rose-600 dark:text-rose-400"
                          : ""
                    }`}
                    title={differenceTitle}
                  >
                    {liveVariance > 0 ? "+" : ""}
                    {fmtNum(liveVariance)}
                  </p>
                </div>
                <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-slate-400">
                  {modes.map((m) => {
                    const uncounted = session.closing_counts[m] == null;
                    const v =
                      Number(session.closing_counts[m] ?? 0) -
                      Number(rows.expected?.[m] ?? 0);
                    if (uncounted && v === 0) return null;
                    return (
                      <span
                        key={m}
                        title={
                          uncounted
                            ? "Not counted at close — treated as 0"
                            : undefined
                        }
                        className={
                          v > 0
                            ? "text-emerald-600 dark:text-emerald-400"
                            : v < 0
                              ? "text-rose-600 dark:text-rose-400"
                              : ""
                        }
                      >
                        {MODE_LABELS[m] ?? m} {v > 0 ? "+" : ""}
                        {fmtNum(v)}
                      </span>
                    );
                  })}
                  {coverageHint}
                </p>
              </li>
            </>
          )}
        </ul>

        {/* Tablet / desktop: matrix table */}
        <div className="hidden overflow-x-auto scroll-slim sm:block">
          <table className="w-full min-w-[40rem] text-sm">
            <thead>
              <tr className="border-b border-slate-200/80 bg-slate-50/60 text-left text-[10px] font-bold uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                <th className="px-4 pt-2.5 pl-5" rowSpan={2}>
                  Flow
                </th>
                {modes.map((m) => (
                  <th
                    key={m}
                    className="px-4 pt-2.5 text-right"
                    rowSpan={2}
                  >
                    {MODE_LABELS[m] ?? m}
                  </th>
                ))}
                {amberCols.length > 0 && (
                  <th
                    colSpan={amberCols.length}
                    className="px-4 pt-2.5 text-right text-[9px] font-normal uppercase tracking-widest text-amber-500/80 dark:text-amber-400/70"
                  >
                    still to collect
                  </th>
                )}
                {hasKind("GIFT") && (
                  <th
                    className="px-4 pt-2.5 text-right text-violet-500 dark:text-violet-400"
                    rowSpan={2}
                  >
                    Gifts
                  </th>
                )}
                <th
                  className="px-4 pt-2.5 pr-5 text-right"
                  rowSpan={2}
                >
                  Total
                </th>
              </tr>
              {amberCols.length > 0 && (
                <tr className="border-b border-slate-200/80 bg-slate-50/60 dark:border-white/5 dark:bg-white/[0.02]">
                  {amberCols.map(([k]) => (
                    <th
                      key={k}
                      className="px-4 pb-2.5 text-right text-amber-500 dark:text-amber-400"
                    >
                      {k === "unpaid" ? "Unpaid sales" : "On credit"}
                    </th>
                  ))}
                </tr>
              )}
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-white/5">
              {flowView === "expected" && (
                <>
                  {groupRow("Expected — receipts issued this window")}
                  {paperRows.map(([key, label, paidKey, carried]) =>
                    paperRow(key, label, paidKey, carried)
                  )}
                  {paperRow(
                    PAPER_TOTAL[0],
                    PAPER_TOTAL[1],
                    PAPER_TOTAL[2],
                    PAPER_TOTAL[3],
                    true
                  )}
                  {/* Receipts voided in-window never made the paper
                      side, but money collected on them did — it sits
                      in the money-in rows and comes back out under
                      Returns paid. The channel cells show what had
                      been collected on them. */}
                  {Number(info.cancelled_value) > 0 &&
                    paperRow(
                      "cancelled_value",
                      "Voided receipts",
                      "cancelled_win",
                      {}
                    )}
                  {/* This till's receipts whose money only arrived on
                      later days / under other tills — never touched
                      this drawer, so it's a memo, not a flow row. */}
                  {Number(info.paid_later_total) > 0 &&
                    paperRow(
                      "paid_later_total",
                      "Paid later (other days)",
                      "paid_later",
                      {}
                    )}
                  <tr className={INFO_ROW_BG}>
                    <td className="px-4 py-2.5 pl-5 font-medium text-slate-600 dark:text-slate-300">
                      Check — sold = collected + owed
                    </td>
                    {modes.map((m) => (
                      <td
                        key={m}
                        className="px-4 py-2.5 text-right text-slate-300 dark:text-slate-600"
                      >
                        —
                      </td>
                    ))}
                    {carriedCols.map(([k]) => (
                      <td
                        key={k}
                        className="px-4 py-2.5 text-right text-slate-300 dark:text-slate-600"
                      >
                        —
                      </td>
                    ))}
                    <td className="px-4 py-2.5 pr-5 text-right tabular-nums">
                      {checkCell}
                    </td>
                  </tr>
                </>
              )}
              <tr>
                <td className="px-4 py-2 pl-5 font-medium">
                  Opening float
                </td>
                {modes.map((m) => (
                  <td key={m} className="px-4 py-2 text-right">
                    <MoneyCell
                      value={rows.opening_float?.[m]}
                      sign={1}
                    />
                  </td>
                ))}
                {noCarried}
                <td className="px-4 py-2 pr-5 text-right font-semibold tabular-nums">
                  {fmtNum(rowTotal("opening_float"))}
                </td>
              </tr>
              {groupRow("Money in")}
              {moneyIn.map(moneyRow)}
              {sumRow("collected", "Total collected")}
              {groupRow("Money out")}
              {MONEY_OUT.map(moneyRow)}
              {sumRow(
                "revenue",
                "Revenue",
                "bg-emerald-50/60 dark:bg-emerald-500/10"
              )}
              {moneyRow(["banking", "Banking / owner drawing", -1])}
              <tr className="border-t-2 border-slate-200 bg-slate-50/60 dark:border-white/10 dark:bg-white/[0.03]">
                <td className="px-4 py-2.5 pl-5 font-display font-bold">
                  Expected in till
                </td>
                {modes.map((m) => (
                  <td
                    key={m}
                    className="px-4 py-2.5 text-right font-display font-bold tabular-nums"
                  >
                    {fmtNum(rows.expected?.[m] ?? 0)}
                  </td>
                ))}
                {noCarried}
                <td className="px-4 py-2.5 pr-5 text-right font-display font-bold tabular-nums">
                  {fmtNum(rowTotal("expected"))}
                </td>
              </tr>
              {hasCounts && (
                <>
                  <tr className={COUNTED_ROW_BG}>
                    <td className="px-4 py-2 pl-5 font-semibold text-sky-700 dark:text-sky-300">
                      Money counted at close
                    </td>
                    {modes.map((m) => (
                      <td
                        key={m}
                        className="px-4 py-2 text-right font-medium tabular-nums text-sky-800 dark:text-sky-200"
                      >
                        {session.closing_counts[m] != null ? (
                          fmtNum(session.closing_counts[m])
                        ) : (
                          <span className="text-slate-300 dark:text-slate-600">
                            —
                          </span>
                        )}
                      </td>
                    ))}
                    {carriedCols.map(([k]) => (
                      <td
                        key={k}
                        className="px-4 py-2 text-right text-slate-300 dark:text-slate-600"
                      >
                        —
                      </td>
                    ))}
                    <td className="px-4 py-2 pr-5 text-right font-semibold tabular-nums text-sky-800 dark:text-sky-200">
                      {fmtNum(
                        Object.values(session.closing_counts).reduce(
                          (s, v) => s + Number(v),
                          0
                        )
                      )}
                    </td>
                  </tr>
                  <tr className={INFO_ROW_BG}>
                    <td className="px-4 py-2 pl-5 font-medium text-slate-600 dark:text-slate-300">
                      Difference
                    </td>
                    {modes.map((m) => {
                      const uncounted =
                        session.closing_counts[m] == null;
                      const v =
                        Number(session.closing_counts[m] ?? 0) -
                        Number(rows.expected?.[m] ?? 0);
                      const blank = uncounted && v === 0;
                      return (
                        <td
                          key={m}
                          title={
                            uncounted && !blank
                              ? "Not counted at close — treated as 0"
                              : undefined
                          }
                          className={`px-4 py-2 text-right font-semibold tabular-nums ${
                            blank
                              ? ""
                              : v > 0
                                ? "text-emerald-600 dark:text-emerald-400"
                                : v < 0
                                  ? "text-rose-600 dark:text-rose-400"
                                  : "text-slate-500 dark:text-slate-400"
                          }`}
                        >
                          {blank ? (
                            <span className="text-slate-300 dark:text-slate-600">
                              —
                            </span>
                          ) : (
                            <>
                              {v > 0 ? "+" : ""}
                              {fmtNum(v)}
                            </>
                          )}
                        </td>
                      );
                    })}
                    {carriedCols.map(([k]) => (
                      <td
                        key={k}
                        className="px-4 py-2 text-right text-slate-300 dark:text-slate-600"
                      >
                        —
                      </td>
                    ))}
                    <td
                      className={`px-4 py-2 pr-5 text-right font-display font-bold tabular-nums ${
                        liveVariance > 0
                          ? "text-emerald-600 dark:text-emerald-400"
                          : liveVariance < 0
                            ? "text-rose-600 dark:text-rose-400"
                            : ""
                      }`}
                      title={differenceTitle}
                    >
                      {liveVariance > 0 ? "+" : ""}
                      {fmtNum(liveVariance)}
                      {coverageHint && (
                        <p className="mt-0.5">{coverageHint}</p>
                      )}
                    </td>
                  </tr>
                </>
              )}
            </tbody>
          </table>
        </div>
        <p className="hidden border-t border-slate-100 px-5 py-3 text-xs text-slate-400 md:block dark:border-white/5 dark:text-slate-500">
          The paper side sits on top — {paperSum} = Total sold for
          every receipt issued this window. Voided receipts never
          billed anything, so they sit outside the total — but money
          collected on them did come in, which is why it shows under
          Money in and back out under Returns paid. Money in adds up
          to Total collected; Revenue = collected − returns − expenses
          − stock purchases (banking isn't a cost — it's money moved
          to the bank, still yours). Expected in till = float +
          revenue − banked.
          Difference is counted minus expected — a channel left
          uncounted at close is treated as zero.
          {amberCols.length > 0 &&
            " The amber columns show money still to collect — each paper row's unpaid slice for this window."}
        </p>
      </SectionCard>
      )}

      {show("pending") && (
      <ListSection
        title="Pending receipts (this till's)"
        cols={dueCols}
        rows={lists.pending ?? []}
        mob={dueMob}
        footer={dueFooter(lists.pending ?? [])}
        empty="No pending receipts in this window."
      />
      )}
      {show("credits") && (
      <ListSection
        title="Credit receipts (this till's)"
        cols={dueCols}
        rows={lists.credits ?? []}
        mob={dueMob}
        footer={dueFooter(lists.credits ?? [])}
        empty="No credit receipts issued in this window."
      />
      )}
      {show("gifts") && (
      <ListSection
        title="Gifts"
        cols={giftCols}
        rows={lists.gifts ?? []}
        mob={giftMob}
        empty="No gifts issued in this window."
      />
      )}
      {show("cancelled") && (
      <ListSection
        title="Cancelled receipts (returned)"
        cols={cancelledCols}
        rows={lists.cancelled ?? []}
        mob={cancelledMob}
        empty="No receipts cancelled in this window."
      />
      )}
      {show("banking") && (
      <ListSection
        title="Banking"
        cols={bankingCols}
        rows={lists.banking ?? []}
        mob={bankingMob}
        empty="No banking or drawings in this window."
      />
      )}
      {show("stock_purchases") && (
      <ListSection
        title="Stock purchases — paid from the till"
        cols={stockPurchaseCols}
        rows={lists.stock_purchases ?? []}
        mob={stockPurchaseMob}
        footer={stockPurchasesFooter(lists.stock_purchases ?? [])}
        empty="No stock was bought with till money in this window."
      />
      )}
      {show("collected_credits") && (
      <ListSection
        title="Collected here for other tills (credit receipts)"
        cols={collectedCols}
        rows={lists.collected_credits ?? []}
        mob={collectedMob}
        footer={collectedFooter(lists.collected_credits ?? [])}
        empty="No other tills' credit receipts collected."
      />
      )}
      {show("collected_pending") && (
      <ListSection
        title="Collected here for other tills (pending receipts)"
        cols={collectedCols}
        rows={lists.collected_pending ?? []}
        mob={collectedMob}
        footer={collectedFooter(lists.collected_pending ?? [])}
        empty="No other tills' receipts collected."
      />
      )}
      {show("paid_later") && (
      <ListSection
        title="Paid later — this till's receipts settled on other days"
        cols={collectedCols}
        rows={lists.paid_later ?? []}
        mob={collectedMob}
        footer={paidLaterFooter(lists.paid_later ?? [])}
        empty="None of this till's receipts were settled after the window."
      />
      )}
      {show("items") && (
      <ListSection
        title="Items sold"
        cols={itemCols}
        rows={lists.items ?? []}
        mob={itemMob}
        empty="No items sold in this window."
        footer={
          (lists.combos ?? []).length > 0 && (
            <div className="border-t border-slate-200/80 px-5 py-4 dark:border-white/10">
              <p className="mb-2.5 text-[10px] font-bold uppercase tracking-widest text-slate-400 dark:text-slate-500">
                Combinations sold
              </p>
              <ul className="space-y-1.5">
                {lists.combos.map((c) => (
                  <li
                    key={c.id}
                    className="flex items-baseline justify-between gap-3 text-sm"
                  >
                    <span className="min-w-0 truncate font-medium">
                      {c.item}
                    </span>
                    <span className="shrink-0 font-semibold tabular-nums">
                      {fmtNum(c.total)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )
        }
      />
      )}
      {storeReport != null && show("store") && (
        <ListSection
          title="Store report — shelf"
          cols={storeCols}
          rows={storeReport}
          mob={storeMob}
          footer={storeFooter(storeReport)}
          empty="No shelf items."
        />
      )}
    </div>
  );
}
