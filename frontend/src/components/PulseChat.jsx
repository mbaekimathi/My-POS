import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Loader2,
  SendHorizonal,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { sessionLabel } from "./TillSessionFilter";

const fmtTime = (d) =>
  d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });

const todayStr = () => new Date().toLocaleDateString("en-CA"); // YYYY-MM-DD

const STEP_CHIPS = [
  "1 · How did we do?",
  "2 · What have we collected?",
  "3 · What's not collected?",
  "4 · Branch ranking",
  "Menu",
];

const ymd = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate()
  ).padStart(2, "0")}`;
const parseYmd = (s) => {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
};
const dayLabel = (s, withYear = false) => {
  const d = parseYmd(s);
  return (
    `${d.getDate()} ${d.toLocaleString("en", { month: "short" })}` +
    (withYear ? ` ${d.getFullYear()}` : "")
  );
};

const WEEKDAYS = ["S", "M", "T", "W", "T", "F", "S"];

// One calendar for the pinned period — tap a day, then the last day;
// the same day twice selects a single day. A hover preview shades the
// span while choosing.
function RangePicker({ range, onPick, buttonRef }) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState(() => parseYmd(range.to || todayStr()));
  const [anchor, setAnchor] = useState(null);
  const [hover, setHover] = useState(null);

  const y = view.getFullYear();
  const mo = view.getMonth();
  const dim = new Date(y, mo + 1, 0).getDate();
  const offset = new Date(y, mo, 1).getDay();
  const todayS = todayStr();

  // The span being previewed — anchored range while picking, else the
  // committed range.
  const span = anchor
    ? [anchor, hover || anchor].sort((a, b) => a - b).map(ymd)
    : [range.from, range.to];
  const [lo, hi] = span;

  const cells = [];
  for (let i = 0; i < offset; i++) cells.push(null);
  for (let d = 1; d <= dim; d++) cells.push(new Date(y, mo, d));

  const pickDay = (d) => {
    if (!anchor) {
      setAnchor(d);
      setHover(d);
      return;
    }
    const [a, b] = d < anchor ? [d, anchor] : [anchor, d];
    setAnchor(null);
    setOpen(false);
    onPick(ymd(a), ymd(b));
  };

  const label =
    range.from === range.to
      ? dayLabel(range.from, true)
      : `${dayLabel(range.from)} – ${dayLabel(range.to, true)}`;

  return (
    <div className="relative">
      <button
        type="button"
        ref={buttonRef}
        onClick={() => {
          setView(parseYmd(range.to || todayS));
          setAnchor(null);
          setOpen((o) => !o);
        }}
        className="sr-only"
      >
        <CalendarDays className="h-3.5 w-3.5" />
        {label}
      </button>
      {open && (
        <>
          <div
            className="fixed inset-0 z-30"
            onClick={() => {
              setOpen(false);
              setAnchor(null);
            }}
          />
          <div className="absolute bottom-0 left-0 z-40 mb-2 w-64 rounded-2xl border border-slate-200 bg-white p-3 shadow-xl dark:border-white/10 dark:bg-[#0f1629]">
            <div className="flex items-center justify-between px-0.5 pb-2">
              <button
                type="button"
                onClick={() => setView(new Date(y, mo - 1, 1))}
                className="rounded-full p-1 hover:bg-slate-100 dark:hover:bg-white/10"
                aria-label="Previous month"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <span className="text-xs font-bold">
                {view.toLocaleString("en", {
                  month: "long",
                  year: "numeric",
                })}
              </span>
              <button
                type="button"
                onClick={() => setView(new Date(y, mo + 1, 1))}
                className="rounded-full p-1 hover:bg-slate-100 dark:hover:bg-white/10"
                aria-label="Next month"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
            <div className="grid grid-cols-7 text-center text-[10px] font-semibold text-slate-400">
              {WEEKDAYS.map((w, i) => (
                <span key={i}>{w}</span>
              ))}
            </div>
            <div
              className="mt-1 grid grid-cols-7 gap-y-0.5"
              onMouseLeave={() => setHover(anchor)}
            >
              {cells.map((d, i) => {
                if (!d) return <span key={i} />;
                const s = ymd(d);
                const edge = s === lo || s === hi;
                const inside = s > lo && s < hi;
                return (
                  <button
                    key={i}
                    type="button"
                    onMouseEnter={() => anchor && setHover(d)}
                    onClick={() => pickDay(d)}
                    className={`h-7 w-full rounded-full text-[11px] transition-colors ${
                      edge
                        ? "bg-indigo-600 font-bold text-white"
                        : inside
                          ? "bg-indigo-500/15 font-semibold text-indigo-700 dark:text-indigo-300"
                          : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-white/10"
                    } ${s === todayS && !edge ? "ring-1 ring-indigo-400" : ""}`}
                  >
                    {d.getDate()}
                  </button>
                );
              })}
            </div>
            <div className="mt-2 flex items-center justify-between border-t border-slate-100 pt-2 dark:border-white/5">
              <p className="text-[10px] text-slate-400">
                {anchor
                  ? "Tap the last day — same day = one day"
                  : "Tap a day, then the last day"}
              </p>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  setAnchor(null);
                  onPick(todayS, todayS);
                }}
                className="text-[11px] font-semibold text-indigo-500 hover:text-indigo-400"
              >
                Today
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

const MONTHS = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

const popover =
  "absolute bottom-0 left-0 z-40 mb-2 rounded-2xl border border-slate-200 bg-white p-3 shadow-xl dark:border-white/10 dark:bg-[#0f1629]";

// Whole-month pin — year arrows, tap a month. Future months disabled.
function MonthPicker({ range, onPick, buttonRef }) {
  const [open, setOpen] = useState(false);
  const [y, setY] = useState(
    () => parseYmd(range.to || todayStr()).getFullYear()
  );
  const [now] = useState(() => new Date());
  const curY = now.getFullYear();
  const curM = now.getMonth();

  return (
    <div className="relative">
      <button
        type="button"
        ref={buttonRef}
        onClick={() => {
          setY(parseYmd(range.to || todayStr()).getFullYear());
          setOpen((o) => !o);
        }}
        className="sr-only"
      >
        Month
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setOpen(false)} />
          <div className={`${popover} w-56`}>
            <div className="flex items-center justify-between px-0.5 pb-2">
              <button
                type="button"
                onClick={() => setY(y - 1)}
                className="rounded-full p-1 hover:bg-slate-100 dark:hover:bg-white/10"
                aria-label="Previous year"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <span className="text-xs font-bold">{y}</span>
              <button
                type="button"
                onClick={() => setY(y + 1)}
                disabled={y >= curY}
                className="rounded-full p-1 hover:bg-slate-100 disabled:opacity-30 dark:hover:bg-white/10"
                aria-label="Next year"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
            <div className="grid grid-cols-4 gap-1">
              {MONTHS.map((m, i) => {
                const future = y > curY || (y === curY && i > curM);
                const sel =
                  parseYmd(range.from).getFullYear() === y &&
                  parseYmd(range.from).getMonth() === i &&
                  parseYmd(range.from).getDate() === 1;
                return (
                  <button
                    key={m}
                    type="button"
                    disabled={future}
                    onClick={() => {
                      setOpen(false);
                      onPick(
                        ymd(new Date(y, i, 1)),
                        ymd(new Date(y, i + 1, 0))
                      );
                    }}
                    className={`rounded-lg py-1.5 text-[11px] font-semibold transition-colors disabled:opacity-30 ${
                      sel
                        ? "bg-indigo-600 text-white"
                        : "text-slate-600 hover:bg-indigo-500/10 hover:text-indigo-600 dark:text-slate-300 dark:hover:bg-indigo-500/15 dark:hover:text-indigo-300"
                    }`}
                  >
                    {m}
                  </button>
                );
              })}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

// Whole-year pin — tap a year, ‹ › page six back/forward.
function YearPicker({ range, onPick, buttonRef }) {
  const [now] = useState(() => new Date());
  const curY = now.getFullYear();
  const [open, setOpen] = useState(false);
  const [top, setTop] = useState(curY);

  return (
    <div className="relative">
      <button
        type="button"
        ref={buttonRef}
        onClick={() => {
          setTop(curY);
          setOpen((o) => !o);
        }}
        className="sr-only"
      >
        Year
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setOpen(false)} />
          <div className={`${popover} w-48`}>
            <div className="flex items-center justify-between px-0.5 pb-2">
              <button
                type="button"
                onClick={() => setTop(top - 6)}
                className="rounded-full p-1 hover:bg-slate-100 dark:hover:bg-white/10"
                aria-label="Older years"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <span className="text-xs font-bold">
                {top - 5} – {top}
              </span>
              <button
                type="button"
                onClick={() => setTop(Math.min(curY, top + 6))}
                disabled={top >= curY}
                className="rounded-full p-1 hover:bg-slate-100 disabled:opacity-30 dark:hover:bg-white/10"
                aria-label="Newer years"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
            <div className="grid grid-cols-3 gap-1">
              {Array.from({ length: 6 }, (_, i) => top - i).map((yr) => (
                <button
                  key={yr}
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onPick(`${yr}-01-01`, `${yr}-12-31`);
                  }}
                  className={`rounded-lg py-1.5 text-[11px] font-semibold transition-colors ${
                    range.from === `${yr}-01-01`
                      ? "bg-indigo-600 text-white"
                      : "text-slate-600 hover:bg-indigo-500/10 hover:text-indigo-600 dark:text-slate-300 dark:hover:bg-indigo-500/15 dark:hover:text-indigo-300"
                  }`}
                >
                  {yr}
                </button>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

// Till-session pin — the filter when the company runs tills. Lists
// the branch's sessions (all of them under an All-shops scope); a
// pick scopes every answer to that till's coverage window and branch.
function TillPicker({ scope, onPick, buttonRef }) {
  const [open, setOpen] = useState(false);
  const [sessions, setSessions] = useState(null);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setSessions(null);
    api(
      `/till/sessions/${
        scope && scope !== "all" ? `?branch=${scope}` : ""
      }`
    )
      .then((d) => alive && setSessions(Array.isArray(d) ? d : []))
      .catch(() => alive && setSessions([]));
    return () => {
      alive = false;
    };
  }, [open, scope]);

  return (
    <div className="relative">
      <button
        type="button"
        ref={buttonRef}
        onClick={() => setOpen((o) => !o)}
        className="sr-only"
      >
        Till
      </button>
      {open && (
        <>
          <div
            className="fixed inset-0 z-30"
            onClick={() => setOpen(false)}
          />
          <div className={`${popover} w-72 p-2`}>
            <p className="px-2 pb-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
              Pick a till session
            </p>
            <div className="scroll-slim max-h-64 overflow-y-auto">
              {sessions === null ? (
                <p className="px-2 py-3 text-xs text-slate-400">
                  Loading…
                </p>
              ) : sessions.length === 0 ? (
                <p className="px-2 py-3 text-xs text-slate-400">
                  No till sessions yet.
                </p>
              ) : (
                sessions.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      onPick(s);
                    }}
                    className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-2 text-left text-[11px] font-semibold text-slate-600 transition-colors hover:bg-indigo-500/10 hover:text-indigo-600 dark:text-slate-300 dark:hover:bg-indigo-500/15 dark:hover:text-indigo-300"
                  >
                    <span className="truncate">{sessionLabel(s)}</span>
                    {s.is_open && (
                      <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-emerald-500" />
                    )}
                  </button>
                ))
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function Bubble({ msg, onAction }) {
  const mine = msg.from === "user";
  return (
    <div className={`flex ${mine ? "justify-end" : "justify-start"}`}>
      <div
        className={`max-w-[92%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed shadow-sm ${
          mine
            ? "rounded-br-md bg-gradient-to-br from-indigo-600 to-violet-600 text-white"
            : "rounded-bl-md border border-slate-200/80 bg-white text-slate-700 dark:border-white/10 dark:bg-white/[0.06] dark:text-slate-200"
        }`}
      >
        <p className="whitespace-pre-line">{msg.text}</p>
        {msg.tables?.map((t, ti) => (
          <div key={ti} className="mt-3">
            {t.title && (
              <p className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-indigo-500/90 dark:text-indigo-300/80">
                {t.title}
              </p>
            )}
            <div className="scroll-slim overflow-x-auto rounded-xl border border-slate-200/80 shadow-sm dark:border-white/10">
              <table className="w-full min-w-max border-collapse text-[11px]">
                <thead>
                  <tr className="bg-slate-50 dark:bg-white/[0.06]">
                    {t.columns.map((c, ci) => (
                      <th
                        key={ci}
                        className={`whitespace-nowrap px-3 py-2 font-semibold text-slate-500 first:pl-3 last:pr-3 dark:text-slate-400 ${
                          ci === 0
                            ? "sticky left-0 z-10 border-r border-slate-200 bg-slate-50 text-left dark:border-white/10 dark:bg-[#1a2340]"
                            : "text-right"
                        }`}
                      >
                        {c}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {t.rows.map((r, ri) => {
                    const cells = Array.isArray(r) ? r : r.cells;
                    const rowSend = Array.isArray(r) ? null : r.send;
                    return (
                      <tr
                        key={ri}
                        onClick={
                          rowSend ? () => onAction?.(rowSend) : undefined
                        }
                        className={`odd:bg-white even:bg-slate-50/70 dark:odd:bg-transparent dark:even:bg-white/[0.03] ${
                          rowSend
                            ? "cursor-pointer hover:bg-indigo-500/10 dark:hover:bg-indigo-500/15"
                            : ""
                        }`}
                      >
                        {cells.map((cell, ci) => (
                          <td
                            key={ci}
                            className={`whitespace-nowrap px-3 py-1.5 first:pl-3 last:pr-3 ${
                              ci === 0
                                ? `sticky left-0 z-10 border-r border-slate-200 text-left font-semibold dark:border-white/10 ${
                                    ri % 2
                                      ? "bg-slate-50 dark:bg-[#1a2340]"
                                      : "bg-white dark:bg-[#141a2e]"
                                  } ${rowSend ? "text-indigo-600 dark:text-indigo-300" : ""}`
                                : "text-right tabular-nums text-slate-600 dark:text-slate-300"
                            }`}
                          >
                            {cell}
                          </td>
                        ))}
                      </tr>
                    );
                  })}
                </tbody>
                {t.footer && (
                  <tfoot>
                    <tr className="border-t-2 border-slate-300/70 bg-slate-100/80 dark:border-white/20 dark:bg-white/[0.08]">
                      {t.footer.map((cell, ci) => (
                        <td
                          key={ci}
                          className={`whitespace-nowrap px-3 py-2 font-bold first:pl-3 last:pr-3 ${
                            ci === 0
                              ? "sticky left-0 z-10 border-r border-slate-300/70 bg-slate-100 text-left uppercase tracking-wide dark:border-white/20 dark:bg-[#232d4d]"
                              : "text-right tabular-nums"
                          }`}
                        >
                          {cell}
                        </td>
                      ))}
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
            {t.action && (
              <button
                type="button"
                onClick={() => onAction?.(t.action.send)}
                className="mt-1.5 text-[11px] font-bold text-indigo-500 transition-colors hover:text-indigo-600 dark:text-indigo-300 dark:hover:text-indigo-200"
              >
                {t.action.label}
              </button>
            )}
          </div>
        ))}
        <p
          className={`mt-1 text-right text-[10px] ${
            mine
              ? "text-white/60"
              : "text-slate-400 dark:text-slate-500"
          }`}
        >
          {fmtTime(msg.at)}
        </p>
      </div>
    </div>
  );
}

// The Pulse conversation — shared by the standalone chat.html app and
// the in-app Pulse drawer (AdminPulse.jsx). Talks to
// POST /api/pulse/chat/ — {message} → {reply, chips}.
export default function PulseChat() {
  const [messages, setMessages] = useState([
    {
      from: "bot",
      text: "Hi — I'm Pulse, your step-by-step look at the business.",
      at: new Date(),
    },
  ]);
  const [chips, setChips] = useState([]);
  const [draft, setDraft] = useState("");
  const [thinking, setThinking] = useState(false);
  // Pinned scope — null = pick one first, "all" = general, a branch
  // id = that shop until "menu" re-opens the picker. The API echoes
  // the effective scope on every reply.
  const [scope, setScope] = useState(null);
  // Pinned period — one day when from === to. Sent with every
  // message; a period word in a reply re-pins it via the `range` echo.
  const [range, setRange] = useState({ from: todayStr(), to: todayStr() });
  // The filter mode the server reports: "till" (the company runs till
  // sessions — the filter is a session pick) or "dates" (calendar
  // pins). `till` is the picked session id; "" sent = current till.
  const [filter, setFilter] = useState("dates");
  const [till, setTill] = useState(null);
  const scrollRef = useRef(null);
  const inputRef = useRef(null);
  const calBtnRef = useRef(null);
  const monthBtnRef = useRef(null);
  const yearBtnRef = useRef(null);
  const tillBtnRef = useRef(null);
  const booted = useRef(false);

  // Quick-period chips are resolved client-side into date pins — they
  // never reach the server as messages.
  const quickPeriod = (label) => {
    const back = (n) => {
      const d = new Date();
      d.setDate(d.getDate() - n);
      return ymd(d);
    };
    if (label === "Today") return [back(0), back(0)];
    if (label === "Yesterday") return [back(1), back(1)];
    if (label === "This week") return [back(6), back(0)];
    if (label === "This month") {
      const t = new Date();
      return [ymd(new Date(t.getFullYear(), t.getMonth(), 1)), back(0)];
    }
    return null;
  };

  // Till pick — the session pins the window (and its branch) server-
  // side; "Current till" clears the pin so the freshest applies.
  const pickTill = (s) => {
    setTill(s ? s.id : null);
    setMessages((m) => [
      ...m,
      {
        from: "bot",
        text: s
          ? `Period set: ${sessionLabel(s)}. Pick a step or ask.`
          : "Period set: the current till. Pick a step or ask.",
        at: new Date(),
      },
    ]);
    setChips(STEP_CHIPS);
  };

  // Chip routing: the pickers open their popovers, a quick period
  // pins dates, the till chips pin a session, anything else is a
  // normal message.
  const tapChip = (c) => {
    if (c.includes("Pick dates")) {
      calBtnRef.current?.click();
      return;
    }
    if (c.includes("Pick till")) {
      tillBtnRef.current?.click();
      return;
    }
    if (c === "Current till") {
      pickTill(null);
      return;
    }
    if (c === "Month") {
      monthBtnRef.current?.click();
      return;
    }
    if (c === "Year") {
      yearBtnRef.current?.click();
      return;
    }
    const qp = quickPeriod(c);
    if (qp) {
      pickRange(qp[0], qp[1]);
      return;
    }
    send(c);
  };

  // Keep the newest message pinned to the bottom.
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, thinking]);

  const send = useCallback(
    async (text, { silent = false } = {}) => {
      const msg = (text ?? draft).trim();
      if (!msg || thinking) return;
      setDraft("");
      if (!silent) {
        setMessages((m) => [
          ...m,
          { from: "user", text: msg, at: new Date() },
        ]);
      }
      setThinking(true);
      try {
        const d = await api("/pulse/chat/", {
          method: "POST",
          // Till mode sends the session pin ("" = current till); dates
          // mode sends the calendar pins.
          body:
            filter === "till"
              ? { message: msg, scope, till: till ?? "" }
              : { message: msg, scope, ...range },
        });
        setMessages((m) => [
          ...m,
          {
            from: "bot",
            text: d.reply,
            tables: d.tables?.length ? d.tables : undefined,
            at: new Date(),
          },
        ]);
        if (Array.isArray(d.chips)) setChips(d.chips);
        if ("scope" in d) setScope(d.scope ?? null);
        if (d.range) setRange(d.range);
        if (d.filter) setFilter(d.filter);
        if ("till" in d) setTill(d.till ?? null);
      } catch (err) {
        setMessages((m) => [
          ...m,
          {
            from: "bot",
            text: `Couldn't get that — ${err.message}`,
            at: new Date(),
          },
        ]);
      } finally {
        setThinking(false);
        inputRef.current?.focus();
      }
    },
    [draft, thinking, scope, range, filter, till]
  );

  // Calendar pick — one day when both match, a multi-day span
  // otherwise. Confirms locally and re-offers the steps; the next
  // question rides the new pin.
  const pickRange = (from, to) => {
    const r = {
      from: from || todayStr(),
      to: to || from || todayStr(),
    };
    if (r.to < r.from) r.to = r.from;
    setRange(r);
    const label =
      r.from === r.to
        ? dayLabel(r.from, true)
        : `${dayLabel(r.from, true)} → ${dayLabel(r.to, true)}`;
    setMessages((m) => [
      ...m,
      {
        from: "bot",
        text: `Period set: ${label}. Pick a step or ask.`,
        at: new Date(),
      },
    ]);
    setChips(STEP_CHIPS);
  };

  // Boot: silently fetch the scope picker (branch names live on the
  // server) so the very first tap already has real choices.
  useEffect(() => {
    if (booted.current) return;
    booted.current = true;
    send("menu", { silent: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={scrollRef}
        className="scroll-slim flex-1 space-y-3 overflow-y-auto px-4 py-4"
      >
        {messages.map((m, i) => (
          <Bubble key={i} msg={m} onAction={tapChip} />
        ))}
        {thinking && (
          <div className="flex justify-start">
            <div className="rounded-2xl rounded-bl-md border border-slate-200/80 bg-white px-4 py-3 dark:border-white/10 dark:bg-white/[0.06]">
              <span className="flex gap-1">
                {[0, 1, 2].map((i) => (
                  <span
                    key={i}
                    className="h-1.5 w-1.5 animate-pulse rounded-full bg-slate-400"
                    style={{ animationDelay: `${i * 150}ms` }}
                  />
                ))}
              </span>
            </div>
          </div>
        )}
      </div>

      {/* Invisible picker anchors — the 📅/Month/Year chips click
          these hidden triggers via their refs; the popovers float up
          from just above the input. */}
      <div className="absolute inset-x-0 bottom-14 h-0 px-4">
        <RangePicker
          range={range}
          onPick={pickRange}
          buttonRef={calBtnRef}
        />
        <MonthPicker
          range={range}
          onPick={pickRange}
          buttonRef={monthBtnRef}
        />
        <YearPicker
          range={range}
          onPick={pickRange}
          buttonRef={yearBtnRef}
        />
        <TillPicker
          scope={scope}
          onPick={pickTill}
          buttonRef={tillBtnRef}
        />
      </div>

      {/* Tap-to-send follow-ups — wrap into rows, no scrolling */}
      {chips.length > 0 && (
        <div className="flex flex-wrap gap-2 px-4 pb-2">
          {chips.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => tapChip(c)}
              className={`rounded-xl border border-indigo-500/30 bg-indigo-500/10 px-3.5 py-2 text-xs font-semibold text-indigo-600 transition-colors hover:bg-indigo-500/20 dark:text-indigo-300 ${
                /^\d+\s*·/.test(c) ? "w-full text-left" : "rounded-full"
              }`}
            >
              {c}
            </button>
          ))}
        </div>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
        className="flex items-center gap-2 border-t border-slate-200/80 bg-white/95 px-3 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] dark:border-white/10 dark:bg-[#0a0f1e]/95"
      >
        <input
          ref={inputRef}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Pick a step or ask…"
          className="min-w-0 flex-1 rounded-full border border-slate-200 bg-white px-4 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-400 focus:outline-none dark:border-white/10 dark:bg-white/5 dark:text-white dark:placeholder:text-slate-500"
          enterKeyHint="send"
        />
        <button
          type="submit"
          disabled={!draft.trim() || thinking}
          aria-label="Send"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-indigo-600 to-violet-600 text-white shadow-md shadow-indigo-600/30 transition-transform active:scale-95 disabled:opacity-40"
        >
          {thinking ? (
            <Loader2 className="h-4.5 w-4.5 animate-spin" />
          ) : (
            <SendHorizonal className="h-4.5 w-4.5" />
          )}
        </button>
      </form>
    </div>
  );
}
