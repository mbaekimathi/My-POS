import { CalendarDays } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { EMPTY_RANGE, iso } from "../lib/dateRange";

const MODES = [
  { key: "day", label: "Day" },
  { key: "period", label: "Period" },
  { key: "month", label: "Month" },
  { key: "year", label: "Year" },
  { key: "all", label: "All time" },
];

const CURRENT_YEAR = new Date().getFullYear();
const YEARS = Array.from(
  { length: CURRENT_YEAR - 1999 },
  (_, i) => CURRENT_YEAR - i
);

const inputCls =
  "rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-4 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-200";

const btnCls = (active) =>
  `rounded-lg px-3 py-1.5 text-xs font-bold transition-all ${
    active
      ? "bg-white text-indigo-600 shadow-sm dark:bg-white/10 dark:text-indigo-300"
      : "text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200"
  }`;

export default function DateFilter({
  onChange,
  className = "",
  defaultMode = "all",
  defaultDay = null,
  defaultFrom = null,
  defaultTo = null,
  persistKey = null,
}) {
  const [searchParams] = useSearchParams();
  const [today] = useState(() => iso(new Date()));
  const [stored] = useState(() => {
    // URL params seed the selection — drill-down links (analytics day
    // columns → receipts/reports) land here as ?day= or ?from=&to= and
    // take precedence over any persisted selection.
    const urlDay = searchParams.get("day");
    if (urlDay && /^\d{4}-\d{2}-\d{2}$/.test(urlDay)) {
      return { mode: "day", day: urlDay };
    }
    const urlFrom = searchParams.get("from") || "";
    const urlTo = searchParams.get("to") || "";
    if (urlFrom || urlTo) {
      return { mode: "period", from: urlFrom, to: urlTo };
    }
    if (!persistKey) return null;
    try {
      const s = JSON.parse(localStorage.getItem(persistKey));
      if (s && MODES.some((m) => m.key === s.mode)) return s;
    } catch {
      /* unreadable/missing — use defaults */
    }
    return null;
  });
  const initial = stored?.day || defaultDay || today;
  const [mode, setMode] = useState(stored?.mode ?? defaultMode);
  const [day, setDay] = useState(initial);
  const [from, setFrom] = useState(stored?.from ?? (defaultFrom || initial));
  const [to, setTo] = useState(stored?.to ?? (defaultTo || initial));
  const [month, setMonth] = useState(
    stored?.month ?? initial.slice(0, 7)
  );
  const [year, setYear] = useState(stored?.year ?? initial.slice(0, 4));

  const range = useMemo(() => {
    switch (mode) {
      case "day":
        return day ? { from: day, to: day } : EMPTY_RANGE;
      case "period":
        if (!from && !to) return EMPTY_RANGE;
        return from && to && from > to
          ? { from: to, to: from }
          : { from, to };
      case "month": {
        if (!month) return EMPTY_RANGE;
        const [y, m] = month.split("-").map(Number);
        return { from: `${month}-01`, to: iso(new Date(y, m, 0)) };
      }
      case "year":
        return { from: `${year}-01-01`, to: `${year}-12-31` };
      default:
        return EMPTY_RANGE;
    }
  }, [mode, day, from, to, month, year]);

  const cb = useRef(onChange);
  useEffect(() => {
    cb.current = onChange;
  });
  useEffect(() => {
    cb.current?.(range);
  }, [range]);

  useEffect(() => {
    if (!persistKey) return;
    try {
      localStorage.setItem(
        persistKey,
        JSON.stringify({ mode, day, from, to, month, year })
      );
    } catch {
      /* storage unavailable — the filter still works per page */
    }
  }, [persistKey, mode, day, from, to, month, year]);

  return (
    <div className={`flex flex-wrap items-center gap-3 ${className}`}>
      <CalendarDays className="h-4 w-4 shrink-0 text-slate-400" />
      <div className="flex flex-wrap rounded-xl bg-slate-100 p-1 dark:bg-white/5">
        {MODES.map((m) => (
          <button
            key={m.key}
            type="button"
            onClick={() => setMode(m.key)}
            className={btnCls(mode === m.key)}
          >
            {m.label}
          </button>
        ))}
      </div>
      {mode === "day" && (
        <input
          type="date"
          value={day}
          onChange={(e) => setDay(e.target.value)}
          className={inputCls}
          aria-label="Pick a day"
        />
      )}
      {mode === "period" && (
        <div className="flex items-center gap-2">
          <input
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            className={inputCls}
            aria-label="From date"
          />
          <span className="text-xs font-semibold text-slate-400">to</span>
          <input
            type="date"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            className={inputCls}
            aria-label="To date"
          />
        </div>
      )}
      {mode === "month" && (
        <input
          type="month"
          value={month}
          onChange={(e) => setMonth(e.target.value)}
          className={inputCls}
          aria-label="Pick a month"
        />
      )}
      {mode === "year" && (
        <select
          value={year}
          onChange={(e) => setYear(e.target.value)}
          className={inputCls}
          aria-label="Pick a year"
        >
          {YEARS.map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}
