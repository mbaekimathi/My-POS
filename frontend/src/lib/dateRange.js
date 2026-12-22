import { useCallback, useState } from "react";

export const iso = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate()
  ).padStart(2, "0")}`;

export const EMPTY_RANGE = { from: "", to: "" };

/** localStorage key the KRA pages' DateFilters share — picking a range
 *  on /kra carries the same selection to every kra/* page. */
export const KRA_FILTER_KEY = "ma_kra_filter";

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
