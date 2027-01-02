import { Radar, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useAuth } from "../context/AuthContext";
import { api } from "../lib/api";
import PulseChat from "./PulseChat";

const POLL_MS = 90000;

const DOT = {
  ok: "bg-emerald-500",
  amber: "bg-amber-500",
  rose: "bg-rose-500",
};

// The in-app Pulse entry: a floating button whose dot is the company's
// health (amber/red the moment anything needs attention, polled via
// /pulse/?light=1). Clicking opens the chat drawer — the same PulseChat
// the standalone /chat.html app serves.
export default function AdminPulse() {
  const { user } = useAuth();
  const [tone, setTone] = useState("ok");
  const [pending, setPending] = useState(0);
  const [open, setOpen] = useState(false);

  const check = useCallback(async () => {
    try {
      const d = await api("/pulse/?light=1");
      setTone(d.tone ?? "ok");
      setPending(d.attention ?? 0);
    } catch {
      /* a failed poll just keeps the last dot */
    }
  }, []);

  // The button's status dot polls the light feed — skipped while the
  // tab is hidden, refreshed on focus/visibility return.
  useEffect(() => {
    check();
    const tick = () => {
      if (!document.hidden) check();
    };
    const id = setInterval(tick, POLL_MS);
    document.addEventListener("visibilitychange", tick);
    window.addEventListener("focus", tick);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
      window.removeEventListener("focus", tick);
    };
  }, [check]);

  if (!user) return null;

  return (
    <>
      {/* Floating Pulse button */}
      <button
        type="button"
        onClick={() => setOpen(true)}
        title={
          pending
            ? `Pulse — ${pending} thing${pending === 1 ? "" : "s"} need${
                pending === 1 ? "s" : ""
              } attention`
            : "Pulse — ask about your shops"
        }
        aria-label={`Open Pulse — ${pending} attention item${
          pending === 1 ? "" : "s"
        }`}
        className="fixed bottom-24 right-4 z-40 flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-600 via-violet-600 to-fuchsia-500 text-white shadow-xl shadow-indigo-600/30 transition-transform hover:scale-105 active:scale-95 lg:bottom-6 lg:right-6 dark:shadow-indigo-900/40"
      >
        <Radar className="h-6 w-6" />
        {tone !== "ok" && (
          <span className="absolute -right-1 -top-1 flex h-3.5 w-3.5">
            <span
              className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-75 ${DOT[tone]}`}
            />
            <span
              className={`relative inline-flex h-3.5 w-3.5 rounded-full ring-2 ring-white dark:ring-slate-900 ${DOT[tone]}`}
            />
          </span>
        )}
        {pending > 0 && (
          <span className="absolute -bottom-1.5 left-1/2 flex h-5 min-w-5 -translate-x-1/2 items-center justify-center rounded-full bg-slate-900 px-1 font-display text-[10px] font-bold leading-none text-white shadow dark:bg-white dark:text-slate-900">
            {pending > 99 ? "99+" : pending}
          </span>
        )}
      </button>

      {/* Chat drawer */}
      {open &&
        createPortal(
          <div className="fixed inset-0 z-50">
            <div
              className="absolute inset-0 bg-slate-950/50 backdrop-blur-sm"
              onClick={() => setOpen(false)}
            />
            <div className="absolute inset-y-0 right-0 flex w-full flex-col border-l border-slate-200/80 bg-slate-50 shadow-2xl animate-menu-pop sm:max-w-md dark:border-white/10 dark:bg-[#0a0f1e]">
              <div className="flex items-center gap-3 border-b border-slate-200/80 px-4 py-3.5 dark:border-white/5">
                <span className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-600 via-violet-600 to-fuchsia-500 text-white shadow-lg shadow-indigo-600/25">
                  <Radar className="h-5 w-5" />
                  <span
                    className={`absolute -right-0.5 -top-0.5 h-3 w-3 rounded-full ring-2 ring-slate-50 dark:ring-[#0a0f1e] ${DOT[tone]}`}
                  />
                </span>
                <div className="min-w-0 flex-1">
                  <h2 className="font-display font-bold leading-tight">
                    Pulse
                  </h2>
                  <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                    Ask about every shop — or one.
                  </p>
                </div>
                <a
                  href="/chat.html"
                  target="_blank"
                  rel="noreferrer"
                  className="rounded-full border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-500 hover:bg-slate-100 dark:border-white/10 dark:text-slate-300 dark:hover:bg-white/5"
                >
                  Pop out
                </a>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="rounded-lg p-2 text-slate-400 transition-colors hover:bg-slate-200/60 hover:text-slate-600 dark:hover:bg-white/10 dark:hover:text-slate-200"
                  aria-label="Close"
                >
                  <X className="h-4.5 w-4.5" />
                </button>
              </div>
              <PulseChat />
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
