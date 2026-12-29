import { useCallback, useState } from "react";

export const iso = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate()
  ).padStart(2, "0")}`;

export const EMPTY_RANGE = { from: "", to: "" };

/** Today's range — the shared KRA filter's fresh-visit default. */
export function todayRange() {
  const t = iso(new Date());
  return { from: t, to: t };
}

/** localStorage key the KRA pages' DateFilters share — picking a range
 *  on /kra carries the same selection to every kra/* page. (_v2 — the
 *  key was bumped when the fresh-visit default became "today", so
 *  picks stored before that change don't stick.) */
export const KRA_FILTER_KEY = "ma_kra_filter_v2";

/** localStorage key the analytics pages' till-session pick shares —
 *  a session picked on one analytics page stays picked on the others;
 *  a stored "" means the user chose "All sessions". */
export const SESSION_FILTER_KEY = "ma_session_filter";

/** localStorage key the analytics pages' fallback DateFilters share —
 *  for roles the till-session picker doesn't serve (empty/denied
 *  sessions fetch) a range picked on one analytics page follows to
 *  the others. */
export const ANALYTICS_FILTER_KEY = "ma_analytics_filter";

/** localStorage key for the analytics pages' filter mode —
 *  "sessions" (till-session picker) or "dates" (the shared calendar).
 *  A mode picked on one analytics page follows to the others. */
export const ANALYTICS_MODE_KEY = "ma_analytics_filter_mode";

/** localStorage key the supplier pages' DateFilters share — a range
 *  picked on a suppliers list follows to the supplier/item account
 *  views and the other supplier pages. */
export const SUPPLIERS_FILTER_KEY = "ma_suppliers_filter";

/** Writes the active range's ?from/&to= params (YYYY-MM-DD) into a
 *  URLSearchParams. All-time ranges contribute nothing. */
export function withRange(range, params = new URLSearchParams()) {
  if (range?.from) params.set("from", range.from);
  if (range?.to) params.set("to", range.to);
  return params;
}

/** "Tue, 22 Dec 2026" for a YYYY-MM-DD day key — prefixed with
 *  "Today ·"/"Yesterday ·" when it is one of those days. Labels the
 *  day groups on the day-categorised report tables. */
export function dayLabel(key) {
  const label = new Date(`${key}T00:00:00`).toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  const today = iso(new Date());
  if (key === today) return `Today · ${label}`;
  const y = new Date();
  y.setDate(y.getDate() - 1);
  if (key === iso(y)) return `Yesterday · ${label}`;
  return label;
}

/** Page helper: `const { range, onRange } = useDateRange()` — pass
 *  `onRange` to <DateFilter onChange={...}/> and depend on `range` in the
 *  fetch callback. Range objects are de-duplicated so identical
 *  selections don't trigger refetches. */
export function useDateRange(initial = EMPTY_RANGE) {
  const [range, setRange] = useState(initial);
  const onRange = useCallback(
    (r) => setRange((p) => (p.from === r.from && p.to === r.to ? p : r)),
    []
  );
  return { range, onRange };
}
