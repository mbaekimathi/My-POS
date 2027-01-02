import {
  ChartColumn,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  HandCoins,
  Table2,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { analyticsNav } from "../lib/analyticsNav";
import { api, canAccessSection, roleBase } from "../lib/api";
import { useTillSessionsEnabled } from "../lib/sections";
import { useBranchPick } from "../lib/branchPick";
import DashboardLayout from "./DashboardLayout";
import DateFilter from "./DateFilter";
import KraViewToggle from "./KraViewToggle";
import PdfActions from "./PdfActions";
import SampleReport from "./SampleReport";
import {
  SessionCoverageNote,
  TillSessionSelect,
  useTillSessionRange,
} from "./TillSessionFilter";
import {
  ANALYTICS_FILTER_KEY,
  ANALYTICS_MODE_KEY,
  EMPTY_RANGE,
  iso,
  SESSION_FILTER_KEY,
  todayRange,
  useDateRange,
} from "../lib/dateRange";
import { useKraSample, useKraView } from "../lib/kraView";
import { SALE_KINDS } from "../lib/posSettings";
import { useRequestGate } from "../lib/requestGate";
import { PAYMENT_MODES } from "./DrawingModal";
import { Card, ErrorState, Spinner } from "./ui";

export const fmtNum = (v) =>
  Number(v).toLocaleString(undefined, { maximumFractionDigits: 6 });

export const fmtDay = (d) =>
  new Date(`${d}T00:00:00`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
  });

// Collection-status tones for money columns: green = money collected,
// orange = partially collected, red = nothing collected / money out.
export const CLS_COLLECTED = "text-emerald-600 dark:text-emerald-400";
export const CLS_PARTIAL = "text-orange-600 dark:text-orange-400";
export const CLS_UNPAID = "text-rose-600 dark:text-rose-400";

export const MODE_LABELS = Object.fromEntries(PAYMENT_MODES);
export const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
export const KIND_LABELS = {
  SALE: "Sales",
  CREDIT: "Credits",
  QUOTATION: "Quotations",
  GIFT: "Gifts",
};

const TABS = [
  { key: "raw", label: "Raw data", icon: Table2 },
  { key: "visual", label: "Visual", icon: ChartColumn },
];

const thCls = "px-4 py-3 text-left";
const thRight = "px-4 py-3 text-right";
const theadCls =
  "border-b border-slate-200/80 bg-slate-50/60 text-[10px] font-bold uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]";
const tbodyCls = "divide-y divide-slate-100 dark:divide-white/5";
const numCls = "px-4 py-3 text-right font-semibold tabular-nums";

export function GroupTitle({ children }) {
  return (
    <h3 className="font-display text-xs font-bold uppercase tracking-[0.2em] text-slate-400 dark:text-slate-500">
      {children}
    </h3>
  );
}

export function Panel({ icon: Icon, title, sub, tone, right, children }) {
  return (
    <Card className="overflow-hidden p-0">
      <div className="flex items-center justify-between gap-3 border-b border-slate-200/80 px-5 py-4 dark:border-white/5">
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br text-white shadow-sm ${tone}`}
          >
            <Icon className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <h3 className="truncate font-display font-bold leading-tight">
              {title}
            </h3>
            {sub && (
              <p className="truncate text-xs text-slate-400 dark:text-slate-500">
                {sub}
              </p>
            )}
          </div>
        </div>
        {right}
      </div>
      {children}
    </Card>
  );
}

export function Empty({ text }) {
  return (
    <p className="px-5 py-8 text-center text-sm text-slate-400 dark:text-slate-500">
      {text}
    </p>
  );
}

/** Daily column chart. A datum's `to` makes the whole column a link —
 *  analytics day columns drill into the page their total derives from
 *  (receipts issued → the receipts list, money received → the daily
 *  report). */
export function ColChart({
  data,
  format = fmtNum,
  tone = "from-indigo-500 to-violet-500",
}) {
  const max = Math.max(...data.map((d) => Number(d.value)), 0);
  const step = Math.max(1, Math.ceil(data.length / 12));
  return (
    <div className="overflow-x-auto scroll-slim px-5 pb-5 pt-4">
      <div className="flex h-44 items-stretch gap-[3px]">
        {data.map((d, i) => {
          const v = Number(d.value);
          const pct = max > 0 && v > 0 ? Math.max((v / max) * 100, 3) : 0;
          const title = `${d.title ?? d.label}: ${format(v)}`;
          const cls = "flex min-w-[14px] flex-1 flex-col";
          const body = (
            <>
              <div className="flex flex-1 items-end">
                <div
                  className={`w-full rounded-t-md bg-gradient-to-t ${tone}`}
                  style={{ height: `${pct}%` }}
                />
              </div>
              <span className="mt-1.5 truncate text-center text-[9px] font-semibold text-slate-400 dark:text-slate-500">
                {data.length <= 15 || i % step === 0 ? d.label : ""}
              </span>
            </>
          );
          return d.to ? (
            <Link
              key={i}
              to={d.to}
              className={`${cls} rounded-md transition-colors hover:bg-indigo-50/70 dark:hover:bg-white/5`}
              title={`${title} — click to see the records`}
            >
              {body}
            </Link>
          ) : (
            <div key={i} className={cls} title={title}>
              {body}
            </div>
          );
        })}
      </div>
    </div>
  );
}

const AXIS_FMT = new Intl.NumberFormat("en", {
  notation: "compact",
  maximumFractionDigits: 1,
});

/** Round a raw maximum up to a 1/2/2.5/5/10 step so the y-axis ticks
 *  land on clean, readable numbers. */
function niceCeil(v) {
  if (!(v > 0)) return 1;
  const exp = Math.floor(Math.log10(v));
  const f = v / 10 ** exp;
  const nf = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
  return nf * 10 ** exp;
}

/** Catmull-Rom → cubic bézier: a smooth curve through every point. */
function smoothPath(pts) {
  if (!pts.length) return "";
  if (pts.length < 3)
    return pts
      .map(([px, py], i) => `${i ? "L" : "M"}${px.toFixed(1)} ${py.toFixed(1)}`)
      .join(" ");
  let d = `M${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(i - 1, 0)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(i + 2, pts.length - 1)];
    const c1x = p1[0] + (p2[0] - p0[0]) / 6;
    const c1y = p1[1] + (p2[1] - p0[1]) / 6;
    const c2x = p2[0] - (p3[0] - p1[0]) / 6;
    const c2y = p2[1] - (p3[1] - p1[1]) / 6;
    d += ` C${c1x.toFixed(1)} ${c1y.toFixed(1)} ${c2x.toFixed(1)} ${c2y.toFixed(1)} ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`;
  }
  return d;
}

/** Multi-series line chart over a shared label axis — each series is
 *  `{key, label, color, values[]}` where `values` aligns to `labels`.
 *  Measured pure SVG (a ResizeObserver gives real pixels, so text and
 *  dots stay crisp at any width): smoothed strokes over per-series
 *  gradient fills, a compact-value y-axis on a nice-rounded scale, a
 *  hover crosshair with a sorted per-series tooltip, and x labels
 *  pinned under their actual data points. */
export function TrendChart({
  labels,
  series,
  format = fmtNum,
  height = "h-44",
}) {
  const gid = useId().replace(/:/g, "");
  const wrapRef = useRef(null);
  const [{ w, h }, setSize] = useState({ w: 0, h: 0 });
  const [hover, setHover] = useState(null);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return undefined;
    const ro = new ResizeObserver(([entry]) =>
      setSize({
        w: entry.contentRect.width,
        h: entry.contentRect.height,
      })
    );
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const pad = { l: 42, r: 10, t: 12, b: 8 };
  const n = Math.max(labels.length, 1);
  const innerW = Math.max(w - pad.l - pad.r, 1);
  const innerH = Math.max(h - pad.t - pad.b, 1);
  const max = niceCeil(
    Math.max(
      0,
      ...series.flatMap((s) => s.values.map((v) => Number(v) || 0))
    )
  );
  const x = (i) =>
    n <= 1 ? pad.l + innerW / 2 : pad.l + (i / (n - 1)) * innerW;
  const y = (v) =>
    pad.t +
    (1 - Math.min(Math.max(Number(v) || 0, 0), max) / max) * innerH;
  const yTicks = [0, 1, 2, 3, 4].map((i) => (max * i) / 4);
  const step = Math.max(1, Math.ceil(n / 7));
  const xTicks = [];
  for (let i = 0; i < n - 1; i += step) xTicks.push(i);
  if (n > 1) xTicks.push(n - 1);
  if (!xTicks.length) xTicks.push(0);

  const onMove = (e) => {
    const rect = wrapRef.current?.getBoundingClientRect();
    if (!rect?.width) return;
    const px = e.clientX - rect.left - pad.l;
    setHover(
      n <= 1
        ? 0
        : Math.min(
            Math.max(Math.round((px / innerW) * (n - 1)), 0),
            n - 1
          )
    );
  };

  const tipX =
    hover == null ? 0 : Math.min(Math.max(x(hover), 84), w - 84);
  const hoverRows =
    hover == null
      ? []
      : series
          .map((s) => ({ s, v: Number(s.values[hover]) || 0 }))
          .sort((a, b) => b.v - a.v);
  const hoverTotal = hoverRows.reduce((t, r) => t + r.v, 0);

  return (
    <div className="px-3 pb-2 pt-2">
      <div
        ref={wrapRef}
        className={`relative ${height}`}
        onPointerMove={onMove}
        onPointerLeave={() => setHover(null)}
      >
        {w > 0 && h > 0 && (
          <svg
            width={w}
            height={h}
            viewBox={`0 0 ${w} ${h}`}
            role="img"
            className="block"
          >
            {yTicks.map((v) => (
              <g key={v}>
                <line
                  x1={pad.l}
                  x2={w - pad.r}
                  y1={y(v)}
                  y2={y(v)}
                  className={
                    v === 0
                      ? "stroke-slate-300 dark:stroke-white/10"
                      : "stroke-slate-200/70 dark:stroke-white/5"
                  }
                  strokeWidth="1"
                  strokeDasharray={v === 0 ? undefined : "4 4"}
                />
                <text
                  x={pad.l - 6}
                  y={y(v)}
                  textAnchor="end"
                  dominantBaseline="middle"
                  fontSize="9"
                  fontWeight="600"
                  className="fill-slate-400 dark:fill-slate-500"
                >
                  {AXIS_FMT.format(v)}
                </text>
              </g>
            ))}
            {series.map((s, si) => {
              const pts = s.values.map((v, i) => [x(i), y(v)]);
              if (!pts.length) return null;
              const line = smoothPath(pts);
              const g = `${gid}${si}`;
              return (
                <g key={s.key}>
                  <defs>
                    <linearGradient
                      id={g}
                      x1="0"
                      y1="0"
                      x2="0"
                      y2="1"
                    >
                      <stop
                        offset="0%"
                        stopColor={s.color}
                        stopOpacity="0.28"
                      />
                      <stop
                        offset="100%"
                        stopColor={s.color}
                        stopOpacity="0.02"
                      />
                    </linearGradient>
                  </defs>
                  {pts.length > 1 && (
                    <path
                      d={`${line} L ${x(n - 1).toFixed(1)} ${y(0).toFixed(
                        1
                      )} L ${x(0).toFixed(1)} ${y(0).toFixed(1)} Z`}
                      fill={`url(#${g})`}
                    />
                  )}
                  <path
                    d={line}
                    fill="none"
                    stroke={s.color}
                    strokeWidth="2.25"
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                  {pts.length === 1 && (
                    <circle
                      cx={pts[0][0]}
                      cy={pts[0][1]}
                      r="3.5"
                      fill={s.color}
                    />
                  )}
                </g>
              );
            })}
            {hover != null && (
              <g className="pointer-events-none">
                <line
                  x1={x(hover)}
                  x2={x(hover)}
                  y1={pad.t}
                  y2={h - pad.b}
                  className="stroke-slate-300 dark:stroke-white/15"
                  strokeWidth="1"
                  strokeDasharray="3 3"
                />
                {series.map((s) => (
                  <circle
                    key={s.key}
                    cx={x(hover)}
                    cy={y(s.values[hover])}
                    r="4"
                    fill={s.color}
                    strokeWidth="1.5"
                    className="stroke-white dark:stroke-[#0a0f1e]"
                  />
                ))}
              </g>
            )}
          </svg>
        )}
        {hover != null && w > 0 && (
          <div
            className="pointer-events-none absolute top-1 z-10 min-w-[9rem] -translate-x-1/2 rounded-xl border border-slate-200/80 bg-white/95 px-3 py-2 shadow-lg shadow-slate-900/5 backdrop-blur-sm dark:border-white/10 dark:bg-[#0a0f1e]/95"
            style={{ left: tipX }}
          >
            <p className="mb-1 text-[10px] font-bold uppercase tracking-wide text-slate-400 dark:text-slate-500">
              {labels[hover]}
            </p>
            {hoverRows.map(({ s, v }) => (
              <div
                key={s.key}
                className="flex items-center gap-1.5 py-0.5 text-[11px]"
              >
                <span
                  className="h-2 w-2 shrink-0 rounded-full"
                  style={{ backgroundColor: s.color }}
                />
                <span className="min-w-0 flex-1 truncate font-medium text-slate-500 dark:text-slate-400">
                  {s.label}
                </span>
                <span className="font-bold tabular-nums">{format(v)}</span>
              </div>
            ))}
            {series.length > 1 && (
              <div className="mt-1 flex items-center justify-between gap-3 border-t border-slate-100 pt-1 text-[11px] dark:border-white/5">
                <span className="font-semibold text-slate-400 dark:text-slate-500">
                  Total
                </span>
                <span className="font-bold tabular-nums">
                  {format(hoverTotal)}
                </span>
              </div>
            )}
          </div>
        )}
      </div>
      <div className="relative mt-1 h-3.5 text-[9px] font-semibold text-slate-400 dark:text-slate-500">
        {w > 0 &&
          xTicks.map((i) => (
            <span
              key={i}
              className="absolute top-0 whitespace-nowrap"
              style={{
                left: `${(x(i) / w) * 100}%`,
                transform:
                  i === 0
                    ? "none"
                    : i === n - 1
                      ? "translateX(-100%)"
                      : "translateX(-50%)",
              }}
            >
              {labels[i]}
            </span>
          ))}
      </div>
    </div>
  );
}

export function HBar({
  label,
  value,
  max,
  right,
  tone = "from-indigo-500 to-violet-500",
}) {
  const pct = max > 0 ? (Number(value) / max) * 100 : 0;
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3 text-xs">
        <span className="truncate font-medium text-slate-600 dark:text-slate-300">
          {label}
        </span>
        <span className="shrink-0 font-semibold tabular-nums">
          {right ?? fmtNum(value)}
        </span>
      </div>
      <div className="mt-1 h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-white/5">
        <div
          className={`h-full rounded-full bg-gradient-to-r ${tone}`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

export function Heatmap({ matrix }) {
  const max = Math.max(...matrix.flat().map(Number), 0);
  return (
    <div className="overflow-x-auto scroll-slim px-5 pb-5 pt-4">
      <div
        className="grid min-w-[46rem] gap-[3px]"
        style={{ gridTemplateColumns: "2.6rem repeat(24, minmax(0,1fr))" }}
      >
        <div />
        {Array.from({ length: 24 }, (_, h) => (
          <div
            key={h}
            className="pb-1 text-center text-[9px] font-semibold text-slate-400 dark:text-slate-500"
          >
            {h % 3 === 0 ? String(h).padStart(2, "0") : ""}
          </div>
        ))}
        {matrix.map((row, w) => (
          <HeatmapRow key={w} day={WEEKDAYS[w]} row={row} max={max} />
        ))}
      </div>
    </div>
  );
}

function HeatmapRow({ day, row, max }) {
  return (
    <>
      <div className="flex items-center text-[10px] font-bold uppercase text-slate-400 dark:text-slate-500">
        {day}
      </div>
      {row.map((v, h) => {
        const n = Number(v);
        const alpha = max > 0 && n > 0 ? 0.15 + 0.85 * (n / max) : 0;
        return (
          <div
            key={h}
            className="h-6 rounded-[4px]"
            title={`${day} ${String(h).padStart(2, "0")}:00 — ${fmtNum(n)}`}
            style={{
              backgroundColor:
                alpha > 0
                  ? `rgb(99 102 241 / ${alpha})`
                  : "rgb(148 163 184 / 0.12)",
            }}
          />
        );
      })}
    </>
  );
}

/** Plain data table — used by the "Raw data" tab on analytics pages.
 *  columns: [{key?, label, right?, render?(row, i)}] — `render` wins over
 *  `key`; numbers are right-aligned with `right: true`. The first column
 *  pins on horizontal scroll and a `_key: "total"` last row floats at the
 *  bottom on vertical scroll — the table region scrolls internally
 *  (capped at viewport height, same as the production matrix), so the
 *  header row pins to the top too. */
export function RawTable({
  columns,
  rows,
  minWidth = "26rem",
  empty = "No data in this range.",
}) {
  if (!rows?.length) return <Empty text={empty} />;
  const last = columns.length - 1;
  return (
    <div className="max-h-[calc(100dvh-7rem)] overflow-auto scroll-slim">
      <table className="w-full text-sm" style={{ minWidth }}>
        <thead>
          <tr className={theadCls}>
            {columns.map((c, i) => (
              <th
                key={c.key ?? i}
                className={`${c.right ? thRight : thCls}${i === 0 ? " pl-5" : ""}${
                  i === last ? " pr-5" : ""
                } sticky top-0 z-20 border-b border-slate-200/80 bg-slate-50 dark:border-white/5 dark:bg-[#0a0f1e]${
                  i === 0 ? " left-0 z-30" : ""
                }`}
              >
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className={tbodyCls}>
          {rows.map((r, i) => {
            const isTotal = r._key === "total";
            return (
              <tr key={r._key ?? i}>
                {columns.map((c, j) => {
                  // A column's `to` makes its cells drill into the page
                  // the figure derives from — never on the total row.
                  const dest = !isTotal && c.to ? c.to(r) : null;
                  const content = c.render ? c.render(r, i) : r[c.key];
                  return (
                    <td
                      key={c.key ?? j}
                      className={`${c.right ? numCls : "px-4 py-3"}${
                        j === 0 ? " pl-5 sticky left-0" : ""
                      }${j === last ? " pr-5" : ""}${
                        isTotal
                          ? " sticky bottom-0 z-20 border-t border-slate-200/80 bg-slate-100 dark:border-white/10 dark:bg-[#0a0f1e]"
                          : j === 0
                            ? " z-10 bg-white dark:bg-[#0a0f1e]"
                            : ""
                      }${c.className ? ` ${c.className}` : ""}`}
                    >
                      {dest ? (
                        <Link
                          to={dest}
                          className="underline-offset-2 hover:underline hover:decoration-indigo-400 dark:hover:decoration-indigo-300"
                          title="See the records behind this figure"
                        >
                          {content}
                        </Link>
                      ) : (
                        content
                      )}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const MONEY_MOVEMENT = [
  {
    key: "prepayments",
    label: "Prepayments",
    cls: CLS_COLLECTED,
    // Prepaid balances live on the client accounts pages.
    to: "/accounts/clients",
  },
  {
    key: "trade_payments",
    label: "Trade payments",
    cls: CLS_COLLECTED,
    // Trader ledgers live on the trader accounts pages.
    to: "/accounts/traders",
  },
  {
    key: "expenses",
    label: "Expenses",
    cls: CLS_UNPAID,
    to: "/accounts/expenses",
  },
  {
    key: "returns",
    label: "Returns",
    cls: CLS_UNPAID,
  },
  {
    key: "drawings",
    label: "Banked & drawings",
    cls: "text-slate-500 dark:text-slate-300",
    // The till sessions list is where banking/drawing records live.
    to: "/accounts/till",
  },
];

// Links into the accounts section — hidden for roles that can't open
// it (e.g. BRANCH_EMPLOYEE, whose analytics are self-scoped anyway).
function useMovementLink() {
  const { user } = useAuth();
  const base = roleBase(user);
  const canSee = canAccessSection(user, "accounts");
  return (to) => (canSee && to ? `${base}${to}` : null);
}

/** Drill-down targets for a day column: figures derived from receipts
 *  issued that day link to the receipts list (`?day=` seeds its
 *  DateFilter; `&kind=`/`&branch=` pre-pick those filters); figures
 *  derived from money received/paid link to the day's report. All null
 *  for roles without accounts access — cells stay plain text. */
export function useDayDrill(branch = "") {
  const { user } = useAuth();
  const base = roleBase(user);
  const canSee = canAccessSection(user, "accounts");
  return useMemo(() => {
    const b = branch ? `&branch=${branch}` : "";
    return {
      receipts: (date, extra = "") =>
        canSee ? `${base}/accounts/receipts?day=${date}${extra}${b}` : null,
      report: (date) =>
        canSee
          ? `${base}/accounts/reports/${date}${branch ? `?branch=${branch}` : ""}`
          : null,
    };
  }, [canSee, base, branch]);
}

/** Wrap a (date) => path drill for RawTable column `to` props — the
 *  floating total row never links. */
export const byDay = (fn) => (r) => (r._key === "total" ? null : fn(r._key));

// The payment-channel split of a figure, rendered inside its cell as
// a tidy two-column list when the column's eye is toggled on. A `*`
// marks channels whose amount is an estimate (M-Pesa bankings are
// taken as the day's collections when nothing was recorded).
export const CHAN_SHORT = {
  MPESA: "M-Pesa",
  MPESA_TILL: "M-Pesa Till",
  MPESA_PAYBILL: "Paybill",
  MPESA_POCHI: "Pochi",
  MPESA_PHONE: "Phone no.",
  VISA: "Visa",
  CASH: "Cash",
};
export const CHAN_STYLE = {
  CASH: "text-emerald-600 dark:text-emerald-400",
  MPESA: "text-green-600 dark:text-green-400",
  MPESA_TILL: "text-teal-600 dark:text-teal-400",
  MPESA_PAYBILL: "text-cyan-600 dark:text-cyan-400",
  MPESA_POCHI: "text-sky-600 dark:text-sky-400",
  MPESA_PHONE: "text-lime-600 dark:text-lime-400",
  VISA: "text-blue-600 dark:text-blue-400",
};
export const chan = (r, prefix, modes, est) => {
  const estSet = new Set(est ?? []);
  const parts = modes
    .map((m) => [m, Number(r[`${prefix}_${m}`] ?? 0)])
    .filter(([, v]) => v !== 0);
  if (!parts.length) return null;
  return (
    <div className="mt-1 inline-block min-w-[7.5rem] space-y-0.5 text-[11px] leading-4 tabular-nums">
      {parts.map(([m, v]) => (
        <div
          key={m}
          className={`grid grid-cols-[1fr_auto] gap-x-3 whitespace-nowrap ${
            CHAN_STYLE[m] ?? "text-slate-500 dark:text-slate-300"
          }`}
        >
          <span className={`font-medium ${estSet.has(m) ? "italic" : ""}`}>
            {CHAN_SHORT[m] ?? MODE_LABELS[m] ?? m}
            {estSet.has(m) ? "*" : ""}
          </span>
          <span className="text-right font-semibold">{fmtNum(v)}</span>
        </div>
      ))}
    </div>
  );
};
export const numChan = (key, prefix, modes, on, estKey) => (r) => (
  <>
    <span className={r._key === "total" ? "font-bold" : undefined}>
      {fmtNum(r[key] ?? 0)}
    </span>
    {on && chan(r, prefix, modes, estKey ? r[estKey] : null)}
  </>
);
export const eyeBtn = (label, on, set) => (
  <button
    type="button"
    onClick={() => set((s) => !s)}
    className="inline-flex items-center gap-1.5 hover:text-indigo-500 dark:hover:text-indigo-300"
    title={on ? "Hide the channel split" : "Show the channel split"}
  >
    {on ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
    {label}
  </button>
);

/** "Other money movement" — client prepayments recorded next to expenses
 *  and returns for the same range. The split-card variant is used on the
 *  Visual tabs, the table variant on the Raw data tabs. */
export function MoneyMovementPanel({ revenue }) {
  const link = useMovementLink();
  if (!revenue) return null;
  return (
    <Panel
      icon={HandCoins}
      title="Other money movement"
      sub="Recorded in the same range"
      tone="from-amber-500 to-orange-600"
    >
      <div className="grid grid-cols-2 divide-x divide-slate-100 sm:grid-cols-5 dark:divide-white/5">
        {MONEY_MOVEMENT.map((s) => {
          const to = link(s.to);
          const cell = (
            <>
              <p
                className={`font-display text-base font-bold tabular-nums sm:text-lg ${s.cls}`}
              >
                {fmtNum(revenue[s.key])}
              </p>
              <p className="mt-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                {s.label}
              </p>
            </>
          );
          const cls =
            "min-w-0 px-2 py-4 text-center sm:px-4 sm:py-5 transition-colors";
          return to ? (
            <Link
              key={s.key}
              to={to}
              className={`${cls} hover:bg-slate-50 dark:hover:bg-white/5`}
            >
              {cell}
            </Link>
          ) : (
            <div key={s.key} className={cls}>
              {cell}
            </div>
          );
        })}
      </div>
    </Panel>
  );
}

const fmtDT = (v) =>
  new Date(v).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });

/** Rows that expand to the actual records behind the figure — the
 *  receipts/payments fetched lazily from /analytics/movements/ for the
 *  page's active range (`query` = {range, branch, status}). `kinds` =
 *  the scope's enabled transaction kinds — rows bound to a switched-off
 *  kind drop out entirely. */
export function MoneyMovementTable({ revenue, query, kinds }) {
  const link = useMovementLink();
  const [open, setOpen] = useState(null);
  const [detail, setDetail] = useState({});
  const qKey = `${query?.range?.from}|${query?.range?.to}|${
    query?.branch ?? ""
  }|${query?.status ?? ""}`;
  useEffect(() => {
    setOpen(null);
    setDetail({});
  }, [qKey]);
  if (!revenue) return null;
  const on = (k) => (kinds ?? SALE_KINDS).includes(k);
  // Collection-source totals for the whole filtered period, summed from
  // the per-day rows — they add to `revenue.collected`.
  const daily = revenue.daily ?? [];
  const srcSum = (k) =>
    daily.reduce((a, d) => a + Number(d[k] ?? 0), 0);
  const movement = Object.fromEntries(
    MONEY_MOVEMENT.map((s) => [s.key, s]),
  );
  const rows = [
    ...(on("SALE")
      ? [
          {
            _key: "sales",
            label: "Collected that day",
            amount: srcSum("sales"),
            cls: CLS_COLLECTED,
          },
          {
            _key: "previous",
            label: "Pending receipts paid",
            amount: srcSum("previous"),
            cls: CLS_COLLECTED,
          },
        ]
      : []),
    ...(on("CREDIT")
      ? [
          {
            _key: "credits",
            label: "Credits paid",
            amount: srcSum("credits"),
            cls: CLS_COLLECTED,
          },
        ]
      : []),
    {
      _key: "sub",
      label: "Total collected",
      amount: revenue.collected,
      cls: "font-bold text-slate-700 dark:text-slate-200",
    },
    ...["prepayments", "trade_payments", "returns", "expenses"].map(
      (k) => ({
        _key: k,
        label: `${
          ["prepayments", "trade_payments"].includes(k) ? "+" : "−"
        } ${movement[k].label}`,
        amount: revenue[k],
        cls: movement[k].cls,
        to: link(movement[k].to),
      })
    ),
    {
      _key: "net",
      label:
        "Total revenue — collected + prepayments + trade payments − returns − expenses",
      amount: revenue.revenue,
    },
    {
      _key: "drawings",
      label: movement.drawings.label,
      amount: revenue.drawings,
      cls: movement.drawings.cls,
      to: link(movement.drawings.to),
    },
  ];
  const toggle = async (key) => {
    if (open === key) {
      setOpen(null);
      return;
    }
    setOpen(key);
    if (detail[key]) return;
    setDetail((d) => ({ ...d, [key]: { loading: true } }));
    try {
      const p = new URLSearchParams({ source: key });
      if (query?.range?.from) p.set("from", query.range.from);
      if (query?.range?.to) p.set("to", query.range.to);
      if (query?.branch) p.set("branch", query.branch);
      if (query?.status) p.set("status", query.status);
      const d = await api(`/analytics/movements/?${p}`);
      setDetail((s) => ({
        ...s,
        [key]: { rows: d.rows ?? [], count: d.count ?? 0 },
      }));
    } catch (e) {
      setDetail((s) => ({ ...s, [key]: { error: e.message } }));
    }
  };
  const expandable = (r) =>
    !["sub", "net"].includes(r._key) && Number(r.amount) !== 0;
  return (
    <Panel
      icon={HandCoins}
      title="Other money movement"
      sub="The filtered period's money story — collected split by source, then the movements; tap a row for the actual records. Banked & drawings is money moved to the bank, not a cost, so it sits outside the revenue line"
      tone="from-amber-500 to-orange-600"
    >
      <div className="divide-y divide-slate-100 dark:divide-white/5">
        {rows.map((r) => {
          const canOpen = expandable(r);
          const st = detail[r._key];
          const label = r.to ? (
            <Link
              to={r.to}
              onClick={(e) => e.stopPropagation()}
              className="font-medium text-indigo-600 hover:underline underline-offset-2 dark:text-indigo-400"
            >
              {r.label}
            </Link>
          ) : r._key === "net" || r._key === "sub" ? (
            <span className="font-bold">{r.label}</span>
          ) : (
            r.label
          );
          const inner = (
            <>
              <span className="flex min-w-0 items-center gap-2">
                {canOpen &&
                  (open === r._key ? (
                    <ChevronUp className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                  ))}
                {label}
              </span>
              <span
                className={`shrink-0 font-semibold tabular-nums ${
                  r.cls ?? ""
                }${r._key === "net" ? " font-bold" : ""}`}
              >
                {fmtNum(r.amount)}
              </span>
            </>
          );
          return (
            <div key={r._key}>
              {canOpen ? (
                <button
                  type="button"
                  onClick={() => toggle(r._key)}
                  className="flex w-full items-center justify-between gap-3 px-5 py-3 text-left text-sm transition-colors hover:bg-slate-50 dark:hover:bg-white/5"
                >
                  {inner}
                </button>
              ) : (
                <div className="flex items-center justify-between gap-3 px-5 py-3 text-sm">
                  {inner}
                </div>
              )}
              {canOpen && open === r._key && (
                <div className="border-t border-slate-100 bg-slate-50/60 px-5 py-3 dark:border-white/5 dark:bg-white/[0.03]">
                  {!st || st.loading ? (
                    <div className="flex justify-center py-3">
                      <Spinner />
                    </div>
                  ) : st.error ? (
                    <p className="py-2 text-xs text-rose-500">
                      {st.error}
                    </p>
                  ) : st.rows.length === 0 ? (
                    <p className="py-2 text-xs text-slate-400">
                      No records in this range.
                    </p>
                  ) : (
                    <>
                      <table className="w-full text-xs">
                        <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                          {st.rows.map((x) => (
                            <tr key={x.id}>
                              <td className="whitespace-nowrap py-2 pr-3 text-slate-400">
                                {fmtDT(x.created_at)}
                              </td>
                              <td className="py-2 pr-3">
                                <span className="font-medium text-slate-600 dark:text-slate-300">
                                  {x.label}
                                </span>
                                {x.ref &&
                                  (() => {
                                    const to = x.sale_day
                                      ? link(
                                          `/accounts/receipts?day=${x.sale_day}`,
                                        )
                                      : null;
                                    return (
                                      <>
                                        {" · "}
                                        {to ? (
                                          <Link
                                            to={to}
                                            className="font-medium text-indigo-600 hover:underline underline-offset-2 dark:text-indigo-400"
                                          >
                                            {x.ref}
                                          </Link>
                                        ) : (
                                          <span className="font-medium">
                                            {x.ref}
                                          </span>
                                        )}
                                      </>
                                    );
                                  })()}
                                {x.client && ` · ${x.client}`}
                                {x.detail && (
                                  <span className="text-slate-400">
                                    {" "}
                                    — {x.detail}
                                  </span>
                                )}
                              </td>
                              <td className="whitespace-nowrap py-2 pr-3 text-slate-400">
                                {MODE_LABELS[x.mode] ?? x.mode ?? ""}
                              </td>
                              <td className="py-2 text-right font-semibold tabular-nums">
                                {fmtNum(x.amount)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      {st.count > st.rows.length && (
                        <p className="pt-2 text-[11px] text-slate-400">
                          Showing {st.rows.length} of {st.count} records
                          — narrow the date range for the rest.
                        </p>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </Panel>
  );
}

/** Shared page frame for the analytics sub-pages: sidebar nav, header,
 *  range/branch filters, Visual/Raw tab switch and the fetch lifecycle.
 *  `visual`/`raw` are render props receiving (payload, drill) — `drill`
 *  builds the day-column links (see useDayDrill). Raw data is
 *  the default tab (the switch persists `?tab=visual`); `defaultRangeDays`
 *  seeds the DateFilter with a trailing-N-day period when nothing is
 *  persisted (defaults to the last 30 days; stays fully adjustable) —
 *  KRA pages (`filterPersistKey`) default to today instead.
 *  The range control is the till-session picker — a pick scopes the
 *  range to the session's coverage window (previous same-branch till's
 *  close → this till's close) and locks the branch filter to the
 *  session's branch; the live till is pre-picked when one is open.
 *  The pick persists in `SESSION_FILTER_KEY` so a session selected on
 *  one analytics page applies to them all (a stored "All sessions"
 *  stays all-time; the DateFilter fallback for roles without till
 *  access likewise shares `ANALYTICS_FILTER_KEY`). KRA pages pass
 *  `filterPersistKey` and keep the shared calendar —
 *  as does any role that can't list till sessions (empty/denied fetch
 *  falls back to the DateFilter). When the company switches till
 *  sessions off (pos-defaults `till.enabled`) the picker is skipped
 *  entirely and the calendar defaults to today. While till is on a
 *  "Till sessions | Dates" pill (`ANALYTICS_MODE_KEY` persists the
 *  pick across pages) swaps the picker for the same calendar, so
 *  arbitrary days/periods/months/years are always reachable — dates
 *  is the fresh-visit default, so every analytics page opens on
 *  today; the session list then loads lazily on the first switch to
 *  Till sessions. */
export function AnalyticsShell({
  icon: Icon,
  title,
  blurb,
  tone = "from-indigo-600 to-violet-600 shadow-indigo-600/25",
  visual,
  raw,
  // Custom tab sets: `tabs` ([{key,label,icon}], first = default)
  // replaces the Raw/Visual toggle and `renderTab(tabKey, data, drill,
  // query)` renders the active tab — the gifts page uses this for its
  // Clients/Items portals. `endpoint` swaps the fetch URL (same
  // ?from=&to=&branch= params) and `statusFilter` hides the payment-
  // status select (meaningless on gift receipts).
  tabs = null,
  renderTab = null,
  endpoint = "/analytics/",
  statusFilter = true,
  // Pins ?status= and hides the select — the items page locks to
  // confirmed receipts.
  fixedStatus = null,
  nav: navProp = null,
  filterPersistKey = null,
  sampleView = false,
  sampleKeys = null,
  // Custom generated-mode body: when set, the sample payload renders
  // through this instead of the generic SampleReport tables — the
  // sales page folds generated receipts into its own daily-sales
  // layout.
  renderSample = null,
  // Server-side PDF export — `{endpoint, name}` renders the Open/
  // Share/Download/Print row in the filter card; the current range,
  // branch, status and the Actual|Generated pick all ride the query.
  pdf = null,
  defaultRangeDays = 30,
}) {
  const { user } = useAuth();
  const toast = useToast();
  const nav = navProp ?? analyticsNav(roleBase(user), user);

  const [searchParams, setSearchParams] = useSearchParams();
  const tabDefs = tabs ?? TABS;
  const defaultTab = tabDefs[0].key;
  const tabParam = searchParams.get("tab");
  const tab = tabDefs.some((t) => t.key === tabParam)
    ? tabParam
    : defaultTab;
  const setTab = (t) =>
    setSearchParams(
      (prev) => {
        const p = new URLSearchParams(prev);
        if (t === defaultTab) p.delete("tab");
        else p.set("tab", t);
        return p;
      },
      { replace: true },
    );

  // Till sessions off company-wide (pos-defaults `till.enabled`) —
  // the session picker is pointless, so the calendar takes over and
  // its fresh-visit default becomes today, same as the KRA pages.
  // `tillOn` stays null until the pos-defaults payload lands; the
  // sessions fetch and the first load both wait for it.
  const tillOn = useTillSessionsEnabled();
  const sessionFilter = !filterPersistKey && tillOn !== false;
  const tillOff = !filterPersistKey && tillOn === false;
  const [defaultPeriod] = useState(() => {
    // KRA pages (filterPersistKey) default to today, not a seed period.
    if (filterPersistKey || !defaultRangeDays) return null;
    const to = new Date();
    const from = new Date();
    from.setDate(from.getDate() - (defaultRangeDays - 1));
    return { from: iso(from), to: iso(to) };
  });
  // "sessions" = the till-session picker; "dates" = the shared
  // calendar (Day/Period/Month/Year/All time). The mode pick persists
  // across analytics pages, same as each mode's own selection —
  // dates is the fresh-visit default so pages open on today.
  const [filterMode, setFilterMode] = useState(() => {
    try {
      return localStorage.getItem(ANALYTICS_MODE_KEY) === "sessions"
        ? "sessions"
        : "dates";
    } catch {
      return "dates";
    }
  });
  const pickFilterMode = useCallback((m) => {
    setFilterMode(m);
    try {
      localStorage.setItem(ANALYTICS_MODE_KEY, m);
    } catch {
      /* storage unavailable — the mode still works per page */
    }
  }, []);
  const datesModePick = tillOff || filterMode === "dates";
  const { range, onRange } = useDateRange(
    filterPersistKey || datesModePick
      ? todayRange()
      : (defaultPeriod ?? EMPTY_RANGE)
  );
  // The defaults can resolve after mount — when they report till off,
  // seed today up front so the first fetch is already day-scoped (a
  // stored calendar pick still wins when the DateFilter mounts; a
  // dates-mode user already has their own selection).
  const [seededToday, setSeededToday] = useState(tillOff);
  if (tillOff && !seededToday && filterMode !== "dates") {
    setSeededToday(true);
    onRange(todayRange());
  }
  const { view, selectView } = useKraView();
  const [branch, setBranch] = useBranchPick(user);
  const {
    sessions,
    session: pickedSession,
    sessionId,
    pickSession,
    ready: sessionsReady,
  } = useTillSessionRange(
    onRange,
    // In dates mode the sessions list isn't fetched at all — it loads
    // lazily when the user flips the toggle back to Till sessions.
    sessionFilter && tillOn === true && !datesModePick,
    // In dates mode the calendar owns the range — flipping back to
    // sessions refires the effect and the stored/freshest session
    // applies.
    !datesModePick,
    "",
    // The pick is shared: a session selected on one analytics page
    // stays selected on every other analytics page.
    SESSION_FILTER_KEY
  );
  // Dates mode is forced when till is off, chosen explicitly, or the
  // sessions list comes back empty (roles the endpoint denies).
  const datesMode =
    datesModePick || (sessionsReady && sessions.length === 0);
  // A stale pick is ignored while the calendar drives the range.
  const session = sessionFilter && !datesMode ? pickedSession : null;
  // A session's coverage window belongs to its branch — while one is
  // picked the branch filter follows it (a branch-less "general" till
  // scopes to all branches).
  const effBranch = session ? String(session.branch ?? "") : branch;
  const drill = useDayDrill(effBranch);
  const [status, setStatus] = useState(fixedStatus || "");
  const [branches, setBranches] = useState([]);
  const sampleMode = sampleView && view === "sample";
  const {
    data: sample,
    loading: sampleLoading,
    error: sampleError,
    reload: loadSample,
  } = useKraSample(range, { branch, enabled: sampleMode });

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);

  const gate = useRequestGate();
  const load = useCallback(async () => {
    const seq = gate.begin();
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (range.from) params.set("from", range.from);
      if (range.to) params.set("to", range.to);
      if (effBranch) params.set("branch", effBranch);
      if (status) params.set("status", status);
      const d = await api(`${endpoint}?${params}`);
      // A filter change refires this — only the newest response lands.
      if (!gate.isCurrent(seq)) return;
      setData(d);
      setBranches(d.branches ?? []);
      setLoadError(null);
    } catch (err) {
      if (!gate.isCurrent(seq)) return;
      setLoadError(err.message);
      toast.error(err.message);
    } finally {
      if (gate.isCurrent(seq)) setLoading(false);
    }
  }, [range, effBranch, status, endpoint, toast, gate]);

  useEffect(() => {
    // Wait for the session auto-pick before the first fetch — the
    // unfiltered mount query is pure waste once the window applies.
    // A till-off company never lists sessions; its calendar fires the
    // moment the pos-defaults payload says so.
    if (
      !sampleMode &&
      (!sessionFilter || datesMode || sessionsReady)
    ) {
      load();
    }
  }, [sampleMode, sessionFilter, sessionsReady, datesMode, load]);

  // The export mirrors the page — same period, branch and status
  // filters, and the generated dataset while the sample toggle is on.
  let pdfPath = null;
  if (pdf) {
    const p = new URLSearchParams();
    if (range.from) p.set("from", range.from);
    if (range.to) p.set("to", range.to);
    if (effBranch) p.set("branch", effBranch);
    if (status) p.set("status", status);
    if (sampleMode) p.set("view", "generated");
    const qs = p.toString();
    pdfPath = `${pdf.endpoint}${qs ? `?${qs}` : ""}`;
  }

  const dateCls =
    "rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium shadow-sm focus:outline-none focus:ring-4 focus:ring-indigo-500/15 focus:border-indigo-500 dark:bg-white/5 dark:border-white/10 dark:text-slate-200";

  return (
    <DashboardLayout nav={nav} title={title}>
      <div className="mx-auto max-w-6xl">
        <div className="mb-6 flex items-start gap-3.5">
          <span
            className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br text-white shadow-md ${tone}`}
          >
            <Icon className="h-5.5 w-5.5" />
          </span>
          <div>
            <h2 className="font-display text-xl font-bold sm:text-2xl">
              {title}
            </h2>
            <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
              {blurb}
            </p>
          </div>
        </div>

        <Card className="mb-6 overflow-hidden p-0">
          <div className="flex flex-wrap items-center gap-3 p-4">
            {sessionFilter &&
              (!sessionsReady || sessions.length > 0) && (
                <div className="flex rounded-xl bg-slate-100 p-1 dark:bg-white/5">
                  {[
                    ["sessions", "Till sessions", !datesMode],
                    ["dates", "Dates", datesMode],
                  ].map(([key, label, active]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => pickFilterMode(key)}
                      className={`rounded-lg px-3 py-1.5 text-xs font-bold transition-all ${
                        active
                          ? "bg-white text-indigo-600 shadow-sm dark:bg-white/10 dark:text-indigo-300"
                          : "text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}
            {sessionFilter && !datesMode ? (
              <TillSessionSelect
                sessions={sessions}
                value={sessionId}
                onChange={pickSession}
              />
            ) : (
              <DateFilter
                onChange={onRange}
                persistKey={filterPersistKey || ANALYTICS_FILTER_KEY}
                defaultMode="day"
                defaultFrom={defaultPeriod?.from}
                defaultTo={defaultPeriod?.to}
              />
            )}
            {sampleView && (
              <KraViewToggle view={view} onChange={selectView} />
            )}
            {!sampleMode && (
              <div className="ml-auto flex flex-wrap items-center gap-3">
                <div className="flex rounded-xl bg-slate-100 p-1 dark:bg-white/5">
                  {tabDefs.map((t) => (
                    <button
                      key={t.key}
                      onClick={() => setTab(t.key)}
                      className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition-all ${
                        tab === t.key
                          ? "bg-white text-indigo-600 shadow-sm dark:bg-white/10 dark:text-indigo-300"
                          : "text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200"
                      }`}
                    >
                      <t.icon className="h-3.5 w-3.5" />
                      {t.label}
                    </button>
                  ))}
                </div>
                {statusFilter && !fixedStatus && (
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value)}
                    className={dateCls}
                    aria-label="Filter by receipt status"
                  >
                    <option value="">All statuses</option>
                    <option value="CONFIRMED">Confirmed</option>
                    <option value="PARTIAL">Partial</option>
                    <option value="PENDING">Pending</option>
                  </select>
                )}
                <select
                  value={effBranch}
                  onChange={(e) => setBranch(e.target.value)}
                  disabled={!!session}
                  title={
                    session
                      ? "Branch comes from the picked till session"
                      : undefined
                  }
                  className={`${dateCls} disabled:cursor-not-allowed disabled:opacity-60`}
                >
                  <option value="">All branches</option>
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name} ({b.location})
                    </option>
                  ))}
                </select>
              </div>
            )}
            {sampleMode && (
              <div className="ml-auto flex flex-wrap items-center gap-3">
                <select
                  value={branch}
                  onChange={(e) => setBranch(e.target.value)}
                  className={dateCls}
                >
                  <option value="">All branches</option>
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name} ({b.location})
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
          {pdf && (
            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200/80 px-4 py-3 dark:border-white/5">
              <PdfActions
                path={pdfPath}
                filename={pdf.name}
                title={title}
              />
            </div>
          )}
          <SessionCoverageNote session={session} />
        </Card>

        {sampleMode ? (
          <>
            {sampleLoading && !sample ? (
              <div className="flex justify-center py-20">
                <Spinner />
              </div>
            ) : sampleError && !sample ? (
              <Card>
                <ErrorState message={sampleError} onRetry={loadSample} />
              </Card>
            ) : renderSample ? (
              renderSample(sample)
            ) : (
              <SampleReport data={sample} keys={sampleKeys} />
            )}
          </>
        ) : loading ? (
          <div className="flex justify-center py-20">
            <Spinner />
          </div>
        ) : loadError && !data ? (
          <Card>
            <ErrorState message={loadError} onRetry={load} />
          </Card>
        ) : data ? (
          <div className="space-y-4">
            {tabs
              ? renderTab(tab, data, drill, {
                  range,
                  branch: effBranch,
                  status,
                })
              : tab === "raw"
                ? raw(data, drill, { range, branch: effBranch, status })
                : visual(data, drill, {
                    range,
                    branch: effBranch,
                    status,
                  })}
          </div>
        ) : null}
      </div>
    </DashboardLayout>
  );
}
