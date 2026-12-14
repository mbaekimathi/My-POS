import { CheckCircle2, Info, X, XCircle } from "lucide-react";
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";

const ToastContext = createContext(null);

const EXIT_MS = 220;
const MAX_VISIBLE = 5;
const DEFAULT_DURATION = { success: 4500, info: 5000, error: 7000 };

const TONES = {
  success: {
    icon: CheckCircle2,
    title: "Success",
    iconBox:
      "bg-emerald-500/12 text-emerald-600 ring-1 ring-emerald-500/25 dark:text-emerald-400",
    bar: "bg-emerald-500",
  },
  error: {
    icon: XCircle,
    title: "Something went wrong",
    iconBox:
      "bg-rose-500/12 text-rose-600 ring-1 ring-rose-500/25 dark:text-rose-400",
    bar: "bg-rose-500",
  },
  info: {
    icon: Info,
    title: "Heads up",
    iconBox:
      "bg-indigo-500/12 text-indigo-600 ring-1 ring-indigo-500/25 dark:text-indigo-400",
    bar: "bg-indigo-500",
  },
};

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const nextId = useRef(0);

  const dismiss = useCallback((id) => {
    setToasts((prev) =>
      prev.map((t) => (t.id === id ? { ...t, leaving: true } : t))
    );
    window.setTimeout(
      () => setToasts((prev) => prev.filter((t) => t.id !== id)),
      EXIT_MS
    );
  }, []);

  const push = useCallback(
    (type, message, options = {}) => {
      if (!message) return null;
      const id = ++nextId.current;
      const duration =
        options.duration ?? DEFAULT_DURATION[type] ?? DEFAULT_DURATION.info;
      setToasts((prev) => [
        ...prev.slice(-(MAX_VISIBLE - 1)),
        {
          id,
          type,
          message: String(message),
          title: options.title,
          duration,
        },
      ]);
      window.setTimeout(() => dismiss(id), duration);
      return id;
    },
    [dismiss]
  );

  const toast = useMemo(
    () => ({
      success: (message, options) => push("success", message, options),
      error: (message, options) => push("error", message, options),
      info: (message, options) => push("info", message, options),
      dismiss,
    }),
    [push, dismiss]
  );

  return (
    <ToastContext.Provider value={toast}>
      {children}
      {createPortal(
        <div
          aria-live="polite"
          className="pointer-events-none fixed inset-x-4 top-4 z-[120] flex flex-col items-stretch gap-2.5 sm:inset-x-auto sm:right-5 sm:w-[22rem]"
        >
          {toasts.map((t) => {
            const tone = TONES[t.type] ?? TONES.info;
            const Icon = tone.icon;
            return (
              <div
                key={t.id}
                role="status"
                className={`pointer-events-auto relative overflow-hidden rounded-2xl border border-slate-200/80 bg-white/95 shadow-xl shadow-slate-900/10 backdrop-blur-md dark:border-white/10 dark:bg-[#0d1424]/95 dark:shadow-black/40 ${
                  t.leaving ? "animate-toast-out" : "animate-toast-in"
                }`}
              >
                <div className="flex items-start gap-3 p-3.5">
                  <span
                    className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${tone.iconBox}`}
                  >
                    <Icon className="h-4.5 w-4.5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {t.title ?? tone.title}
                    </p>
                    <p className="mt-0.5 text-[13px] leading-snug break-words text-slate-500 dark:text-slate-400">
                      {t.message}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => dismiss(t.id)}
                    className="shrink-0 rounded-lg p-1 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-white/10"
                    aria-label="Dismiss notification"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <span
                  className={`absolute bottom-0 left-0 h-0.5 w-full origin-left ${tone.bar}`}
                  style={{
                    animation: `toast-progress ${t.duration}ms linear forwards`,
                  }}
                />
              </div>
            );
          })}
        </div>,
        document.body
      )}
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToast must be used inside <ToastProvider>");
  return ctx;
}
