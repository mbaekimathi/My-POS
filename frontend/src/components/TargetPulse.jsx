import { X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../lib/api";
import { Card } from "./ui";

const fmtNum = (v) =>
  Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 });

// Mood → emoji + encouragement line + accent colours. The emoji stays
// tiny (the widget is ~64px) and pulses so it reads as "live".
const MOODS = {
  smashed: {
    emoji: "🏆",
    headline: "Target smashed!",
    line: "Incredible work — the whole branch is over target.",
    tone: "text-emerald-600 dark:text-emerald-400",
    ring: "ring-emerald-400/50 dark:ring-emerald-400/30",
    bar: "from-emerald-500 to-emerald-400",
  },
  on_track: {
    emoji: "🔥",
    headline: "On the right track",
    line: "You're ahead of pace — keep the momentum going!",
    tone: "text-indigo-600 dark:text-indigo-400",
    ring: "ring-indigo-400/50 dark:ring-indigo-400/30",
    bar: "from-indigo-500 to-violet-500",
  },
  steady: {
    emoji: "💪",
    headline: "Getting there",
    line: "Just below pace — one more push and you're on track!",
    tone: "text-amber-600 dark:text-amber-400",
    ring: "ring-amber-400/50 dark:ring-amber-400/30",
    bar: "from-amber-500 to-orange-400",
  },
  behind: {
    emoji: "⏰",
    headline: "Behind pace",
    line: "Plenty of day left — let's pick it up, you've got this!",
    tone: "text-rose-600 dark:text-rose-400",
    ring: "ring-rose-400/50 dark:ring-rose-400/30",
    bar: "from-rose-500 to-pink-500",
  },
};

const POLL_MS = 30000;
const WIDGET_W = 68;
const WIDGET_H = 84;

// Keep the pill fully inside the viewport — a position saved on a large
// monitor must not strand it off-screen on a phone (and vice versa).
// It also stays below the sticky header and above the mobile cart bar,
// so it can never cover page controls.
const TOP_SAFE = 72;
const bottomSafe = () => (window.innerWidth >= 1024 ? 4 : 96);

const clampPos = (p) => ({
  x: Math.min(
    Math.max(p.x, 4),
    Math.max(4, window.innerWidth - WIDGET_W - 4)
  ),
  y: Math.min(
    Math.max(p.y, TOP_SAFE),
    Math.max(TOP_SAFE, window.innerHeight - WIDGET_H - bottomSafe())
  ),
});

export default function TargetPulse({ branchId, token }) {
  const posKey = `ma_target_pos_${branchId}`;
  const [data, setData] = useState(null);
  const [gone, setGone] = useState(false);
  const [open, setOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef(null);
  const [pos, setPos] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(posKey) ?? "null");
      if (saved && Number.isFinite(saved.x) && Number.isFinite(saved.y)) {
        return clampPos(saved);
      }
    } catch {
      /* fall through to the default */
    }
    // Bottom-right corner — lifted above the floating cart bar on
    // small screens so it never covers the "Cart & checkout" button.
    return clampPos({
      x: window.innerWidth - WIDGET_W - 14,
      y:
        window.innerHeight -
        WIDGET_H -
        (window.innerWidth >= 1024 ? 24 : 96),
    });
  });

  // Re-clamp on resize/orientation change so the pill can't end up
  // outside the visible area after the viewport shrinks.
  useEffect(() => {
    const onResize = () => setPos((p) => clampPos(p));
    window.addEventListener("resize", onResize);
    window.addEventListener("orientationchange", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("orientationchange", onResize);
    };
  }, []);

  const load = useCallback(async () => {
    try {
      setData(await api(`/branches/${branchId}/target/`, { token }));
    } catch (err) {
      if (err.status === 401 || err.status === 403) setGone(true);
    }
  }, [branchId, token]);

  // Live count — polled like the item grid (skipped while the tab is
  // hidden, refreshed on focus/visibility return).
  useEffect(() => {
    if (!token || token === "offline") return undefined;
    let inFlight = false;
    const refresh = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        await load();
      } finally {
        inFlight = false;
      }
    };
    refresh();
    const tick = () => {
      if (!document.hidden) refresh();
    };
    const id = setInterval(tick, POLL_MS);
    document.addEventListener("visibilitychange", tick);
    window.addEventListener("focus", tick);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
      window.removeEventListener("focus", tick);
    };
  }, [load, token]);

  const persistPos = () =>
    setPos((p) => {
      localStorage.setItem(posKey, JSON.stringify(p));
      return p;
    });

  const onPointerDown = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    dragRef.current = {
      id: e.pointerId,
      dx: e.clientX - r.left,
      dy: e.clientY - r.top,
      sx: e.clientX,
      sy: e.clientY,
      moved: false,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e) => {
    const d = dragRef.current;
    if (!d || e.pointerId !== d.id) return;
    if (
      !d.moved &&
      Math.hypot(e.clientX - d.sx, e.clientY - d.sy) > 6
    ) {
      d.moved = true;
      setDragging(true);
    }
    if (d.moved) {
      setPos(
        clampPos({ x: e.clientX - d.dx, y: e.clientY - d.dy })
      );
    }
  };

  const onPointerEnd = (e) => {
    const d = dragRef.current;
    dragRef.current = null;
    setDragging(false);
    if (!d || e.pointerId !== d.id) return;
    if (d.moved) {
      persistPos();
    } else {
      load(); // fresh numbers when the popup opens
      setOpen(true);
    }
  };

  if (
    !token ||
    token === "offline" ||
    gone ||
    !data?.has_target ||
    data.pct == null
  ) {
    return null;
  }

  const mood = MOODS[data.mood] ?? MOODS.steady;
  const pct = Math.max(0, Number(data.pct));

  return (
    <>
      {/* Floating, draggable target pill */}
      <button
        type="button"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        style={{
          left: pos.x,
          top: pos.y,
          width: WIDGET_W,
          touchAction: "none",
        }}
        className={`fixed z-40 flex select-none flex-col items-center gap-1 rounded-2xl border border-slate-200/80 bg-white/95 px-1.5 py-2 shadow-xl ring-2 backdrop-blur transition-shadow dark:border-white/10 dark:bg-slate-900/95 ${mood.ring} ${
          dragging ? "cursor-grabbing scale-105" : "cursor-grab"
        }`}
        title={`${mood.headline} — drag to move, tap for the breakdown`}
        aria-label={`Target progress ${pct}% — ${mood.headline}`}
      >
        <span className="text-2xl leading-none motion-safe:animate-pulse">
          {mood.emoji}
        </span>
        <span
          className={`text-[13px] font-extrabold tabular-nums leading-none ${mood.tone}`}
        >
          {pct}%
        </span>
        <span className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-white/10">
          <span
            className={`block h-full rounded-full bg-gradient-to-r transition-[width] duration-700 ${mood.bar}`}
            style={{ width: `${Math.min(pct, 100)}%` }}
          />
        </span>
        <span className="text-[8px] font-bold uppercase tracking-wider text-slate-400">
          target
        </span>
      </button>

      {/* Tap → employee performance popup */}
      {open &&
        createPortal(
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <div
              className="absolute inset-0 bg-slate-950/50 backdrop-blur-sm"
              onClick={() => setOpen(false)}
            />
            <div className="scroll-slim relative max-h-[85dvh] w-full max-w-sm animate-menu-pop overflow-y-auto">
              <Card className="overflow-hidden p-0">
                <div className="flex items-center justify-between border-b border-slate-200/80 px-5 py-4 dark:border-white/5">
                  <h3 className="font-display font-semibold">
                    Today's target
                  </h3>
                  <button
                    type="button"
                    onClick={() => setOpen(false)}
                    className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-white/10"
                    aria-label="Close"
                  >
                    <X className="h-4.5 w-4.5" />
                  </button>
                </div>

                <div className="space-y-4 p-5">
                  <div className="flex items-center gap-3.5">
                    <span className="text-4xl leading-none motion-safe:animate-pulse">
                      {mood.emoji}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p
                        className={`font-display text-lg font-bold ${mood.tone}`}
                      >
                        {pct}%{" "}
                        <span className="text-sm font-semibold text-slate-500 dark:text-slate-400">
                          — {mood.headline}
                        </span>
                      </p>
                      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                        {mood.line}
                      </p>
                    </div>
                  </div>

                  <div>
                    <div className="flex items-baseline justify-between gap-3 text-sm">
                      <p className="text-slate-500 dark:text-slate-400">
                        <b className="font-display text-base text-slate-900 dark:text-slate-100">
                          {fmtNum(data.issued)}
                        </b>{" "}
                        issued of{" "}
                        <b className="font-display text-base text-slate-900 dark:text-slate-100">
                          {fmtNum(data.target)}
                        </b>
                      </p>
                    </div>
                    <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-white/5">
                      <div
                        className={`h-full rounded-full bg-gradient-to-r transition-[width] duration-700 ${mood.bar}`}
                        style={{ width: `${Math.min(pct, 100)}%` }}
                      />
                    </div>
                    <p className="mt-1.5 text-xs text-slate-400 dark:text-slate-500">
                      Pace expected ≈{fmtNum(data.expected_pct)}% by now
                      {data.prev_same_time_pct != null &&
                        ` · last ${data.prev_days} day${
                          data.prev_days === 1 ? "" : "s"
                        } averaged ${data.prev_same_time_pct}% at this time`}
                    </p>
                  </div>

                  <div>
                    <p className="mb-2 text-[10px] font-bold uppercase tracking-widest text-slate-400 dark:text-slate-500">
                      Employee shares — weighted by sales
                    </p>
                    {data.employees?.length ? (
                      <ul className="space-y-2.5">
                        {data.employees.map((e, i) => (
                          <li key={i}>
                            <div className="flex items-baseline justify-between gap-3">
                              <p className="min-w-0 flex-1 truncate text-sm font-semibold">
                                {e.name}
                              </p>
                              <p
                                className={`shrink-0 text-sm font-bold tabular-nums ${
                                  Number(e.pct) >= 100
                                    ? "text-emerald-600 dark:text-emerald-400"
                                    : Number(e.pct) >= 50
                                      ? "text-amber-600 dark:text-amber-400"
                                      : "text-rose-600 dark:text-rose-400"
                                }`}
                              >
                                {e.pct}%
                              </p>
                            </div>
                            <p className="mt-0.5 text-xs text-slate-400">
                              {fmtNum(e.sales_total)} of{" "}
                              {fmtNum(e.share)} · {e.receipts} receipt
                              {e.receipts === 1 ? "" : "s"}
                            </p>
                            <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-white/5">
                              <div
                                className={`h-full rounded-full bg-gradient-to-r ${
                                  Number(e.pct) >= 100
                                    ? "from-emerald-500 to-emerald-400"
                                    : mood.bar
                                }`}
                                style={{
                                  width: `${Math.min(
                                    Math.max(Number(e.pct), 0),
                                    100
                                  )}%`,
                                }}
                              />
                            </div>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="py-3 text-center text-sm text-slate-400 dark:text-slate-500">
                        No sales yet today — first receipt counts!
                      </p>
                    )}
                  </div>
                </div>
              </Card>
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
