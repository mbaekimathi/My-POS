import { Clock } from "lucide-react";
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
 *  pick defaults to the freshest session — the live (open) till when
 *  one is open, else the most recent (the API lists newest first) —
 *  applying the same scoping as a manual pick, so pages always open
 *  on a till window rather than a bare calendar span. The "All
 *  sessions" pick resets the range to all-time. `enabled = false`
 *  skips the fetch entirely (pages that keep a different filter);
 *  `autoPick = false` still loads the list but leaves the pick on
 *  "All sessions" — for pages whose initial range came from a
 *  drill-down URL, which a session default must not override.
 *  `ready` flips once the fetch settles — false forever while
 *  disabled — so callers can tell an empty list from a still-loading
 *  or denied one (roles without till access get a 403 → ready, []).
 *  `branchId` scopes the list server-side (`?branch=`) — for pages
 *  that only ever show one branch's receipts. `persistKey` stores the
 *  pick in localStorage so one selection runs across every page that
 *  shares the key: a stored session id is restored over the freshest
 *  default, a stored "" keeps "All sessions" (all-time), and a stored
 *  id missing from the list self-cleans and falls back to the
 *  freshest. */
export function useTillSessionRange(
  onRange,
  enabled = true,
  autoPick = true,
  branchId = "",
  persistKey = ""
) {
  const [sessions, setSessions] = useState([]);
  const [sessionId, setSessionId] = useState("");
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    api(`/till/sessions/${branchId ? `?branch=${branchId}` : ""}`)
      .then((d) => {
        if (!alive) return;
        const list = Array.isArray(d) ? d : [];
        setSessions(list);
        if (autoPick) {
          // The last explicit pick shared via persistKey — "" = "All
          // sessions", null = nothing stored. Read here rather than at
          // mount so a hook parked on `enabled = false` still applies
          // the stored pick once the fetch is allowed to run.
          const stored = persistKey
            ? localStorage.getItem(persistKey)
            : null;
          if (stored === "") {
            // Persisted "All sessions" — same as a manual empty pick.
            onRange(EMPTY_RANGE);
          } else {
            // A persisted pick wins while it's still listed; a stale
            // one clears and falls back to the freshest coverage
            // window (live till when open, else the most recent —
            // the list comes back newest-first either way).
            const kept =
              stored && list.find((s) => String(s.id) === stored);
            if (persistKey && stored && !kept) {
              try {
                localStorage.removeItem(persistKey);
              } catch {
                /* storage unavailable */
              }
            }
            const def = kept ?? list.find((s) => s.is_open) ?? list[0];
            if (def) {
              setSessionId(String(def.id));
              onRange({
                from: sessionCoverageFrom(def),
                to: def.closed_at || "",
              });
            }
          }
        }
        setReady(true);
      })
      .catch(() => {
        if (alive) setReady(true);
      });
    return () => {
      alive = false;
    };
  }, [onRange, enabled, autoPick, branchId, persistKey]);

  const session =
    sessions.find((s) => String(s.id) === sessionId) ?? null;
  const branch = session?.branch ?? "";

  const remember = useCallback(
    (id) => {
      if (!persistKey) return;
      try {
        localStorage.setItem(persistKey, id);
      } catch {
        /* storage unavailable — the pick still works per page */
      }
    },
    [persistKey]
  );

  const pickSession = useCallback(
    (id) => {
      setSessionId(id);
      remember(id);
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
    [sessions, onRange, remember]
  );

  const clearSession = useCallback(() => {
    setSessionId("");
    remember("");
  }, [remember]);

  return {
    sessions,
    session,
    sessionId,
    branch,
    pickSession,
    clearSession,
    ready,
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
 *  drops the card border for bare filter rows. `children` append to
 *  the same line (e.g. a contextual hint) and render even without a
 *  picked session. */
export function SessionCoverageNote({ session, flat = false, children }) {
  if (!session && !children) return null;
  const from = session ? sessionCoverageFrom(session) : "";
  const open = session ? !session.closed_at : false;
  return (
    <div
      className={
        flat
          ? "-mt-2 mb-4"
          : "border-t border-slate-200/80 px-4 py-2.5 sm:px-5 dark:border-white/5"
      }
    >
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-400 dark:text-slate-500">
        {session && (
          <>
            <Clock className="h-3.5 w-3.5 shrink-0 text-indigo-400" />
            <span className="text-[10px] font-bold uppercase tracking-wide">
              Session coverage
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-lg bg-slate-100 px-2 py-0.5 font-semibold tabular-nums text-slate-600 ring-1 ring-slate-200/70 dark:bg-white/5 dark:text-slate-300 dark:ring-white/10">
              {from ? fmtSessionDT(from) : "the start"}
              <span
                aria-hidden="true"
                className="text-slate-300 dark:text-slate-600"
              >
                →
              </span>
              {open ? (
                <span className="inline-flex items-center gap-1 font-bold uppercase tracking-wide text-emerald-600 dark:text-emerald-400">
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" />
                  Open
                </span>
              ) : (
                fmtSessionDT(session.closed_at)
              )}
            </span>
            <span
              aria-hidden="true"
              className="text-slate-300 dark:text-slate-600"
            >
              ·
            </span>
            <span>
              sales counted for{" "}
              <span className="font-semibold text-slate-600 dark:text-slate-300">
                {session.branch_name ?? "all branches"}
              </span>{" "}
              only
            </span>
          </>
        )}
        {children}
      </p>
    </div>
  );
}
