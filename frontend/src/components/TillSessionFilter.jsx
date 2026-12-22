import { useCallback, useEffect, useState } from "react";
import { api } from "../lib/api";
import { EMPTY_RANGE } from "../lib/dateRange";

export const sessionSelectCls =
  "max-w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm text-slate-900 shadow-sm transition-all hover:border-slate-300 focus:border-emerald-500 focus:outline-none focus:ring-4 focus:ring-emerald-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:hover:border-white/20 dark:focus:border-emerald-400";

export const fmtSessionDT = (v) =>
  new Date(v).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });

export const sessionLabel = (s) =>
  `${s.branch_name ?? "Till"} · ${fmtSessionDT(s.opened_at)} → ${
    s.closed_at ? fmtSessionDT(s.closed_at) : "OPEN"
  }`;

// Where the session's coverage begins: the previous same-branch till's
// close — null for the branch's FIRST till means coverage is unbounded
// (receipts sold while no till was open are absorbed). Falls back to
// opened_at when the field is absent (older API payloads).
export const sessionCoverageFrom = (s) =>
  "coverage_start" in s ? (s.coverage_start ?? "") : (s.opened_at ?? "");

/** Till-session pick linked to a page's date range — use next to
 *  useDateRange. Picking a session scopes the range to its coverage
 *  window (the previous same-branch till's close → this till's close,
 *  so receipts sold while no till was open are included, matching the
 *  session report's items tally) and exposes `branch` so sales calls
 *  can be restricted to that branch's till. Once the list loads the
 *  pick defaults to the live (open) session — the API lists newest
 *  first, so the first open row is the freshest live till — applying
 *  the same scoping as a manual pick; with no open till the "All
 *  sessions" pick (and the page's initial range) stays. The "All
 *  sessions" pick resets the range to all-time. */
export function useTillSessionRange(onRange) {
  const [sessions, setSessions] = useState([]);
  const [sessionId, setSessionId] = useState("");

  useEffect(() => {
    api("/till/sessions/")
      .then((d) => {
        const list = Array.isArray(d) ? d : [];
        setSessions(list);
        const live = list.find((s) => s.is_open);
        if (live) {
          setSessionId(String(live.id));
          onRange({ from: sessionCoverageFrom(live), to: "" });
        }
      })
      .catch(() => {});
  }, [onRange]);

  const session =
    sessions.find((s) => String(s.id) === sessionId) ?? null;
  const branch = session?.branch ?? "";

  const pickSession = useCallback(
    (id) => {
      setSessionId(id);
      const s = sessions.find((x) => String(x.id) === id);
      // "All sessions" (empty pick) resets the range to all-time.
      onRange(
        s
          ? {
              from: sessionCoverageFrom(s),
              to: s.closed_at || "",
            }
          : EMPTY_RANGE
      );
    },
    [sessions, onRange]
  );

  const clearSession = useCallback(() => setSessionId(""), []);

  return {
    sessions,
    session,
    sessionId,
    branch,
    pickSession,
    clearSession,
  };
}

export function TillSessionSelect({ sessions, value, onChange }) {
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={sessionSelectCls}
      aria-label="Filter by till session"
    >
      <option value="">All sessions</option>
      {sessions.map((s) => (
        <option key={s.id} value={String(s.id)}>
          {sessionLabel(s)}
        </option>
      ))}
    </select>
  );
}

/** One-line coverage note shown under the filter bar while a session
 *  is picked — makes the window + branch scope explicit. `flat`
 *  drops the card border for bare filter rows. */
export function SessionCoverageNote({ session, flat = false }) {
  if (!session) return null;
  const from = sessionCoverageFrom(session);
  return (
    <p
      className={`text-xs text-slate-400 ${
        flat
          ? "-mt-3 mb-4"
          : "border-t border-slate-200/80 px-4 py-2 sm:px-5 dark:border-white/5"
      }`}
    >
      Session coverage{" "}
      <span className="font-semibold text-slate-500 dark:text-slate-300">
        {from ? fmtSessionDT(from) : "the start"} →{" "}
        {session.closed_at ? fmtSessionDT(session.closed_at) : "OPEN"}
      </span>{" "}
      · sales counted for{" "}
      <span className="font-semibold text-slate-500 dark:text-slate-300">
        {session.branch_name ?? "all branches"}
      </span>{" "}
      only
    </p>
  );
}
