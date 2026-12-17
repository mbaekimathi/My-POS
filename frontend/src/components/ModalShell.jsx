import { X } from "lucide-react";
import { useEffect } from "react";
import { createPortal } from "react-dom";
import { Card } from "./ui";

export default function ModalShell({
  icon: Icon,
  iconCls = "bg-gradient-to-br from-indigo-600 to-violet-600 shadow-indigo-600/25",
  title,
  sub,
  onClose,
  wide = false,
  xl = false,
  flush = false,
  actions,
  children,
}) {
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return createPortal(
    <div className="fixed inset-x-0 top-0 z-50 flex h-dvh items-center justify-center p-4">
      <div
        className="absolute inset-0 bg-slate-950/50 backdrop-blur-sm"
        onClick={onClose}
      />
      <div
        className={`scroll-slim relative max-h-[90dvh] w-full animate-menu-pop overflow-y-auto ${
          xl ? "max-w-3xl" : wide ? "max-w-2xl" : "max-w-md"
        }`}
      >
        <Card className="overflow-hidden shadow-2xl shadow-slate-900/20">
          <div className="flex items-center justify-between gap-3 border-b border-slate-200/80 bg-gradient-to-r from-indigo-500/[0.07] via-violet-500/[0.05] to-transparent px-5 py-4 dark:border-white/5 dark:from-indigo-500/15 dark:via-violet-500/10 dark:to-transparent">
            <div className="flex min-w-0 items-center gap-3">
              <span
                className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-white shadow-md ${iconCls}`}
              >
                <Icon className="h-5 w-5" />
              </span>
              <div className="min-w-0">
                <h3 className="truncate font-display font-semibold">
                  {title}
                </h3>
                {sub && (
                  <p className="truncate text-xs text-slate-400">{sub}</p>
                )}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {actions}
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-white hover:text-slate-600 dark:hover:bg-white/10"
                aria-label="Close"
              >
                <X className="h-4.5 w-4.5" />
              </button>
            </div>
          </div>
          <div className={flush ? "" : "p-5"}>{children}</div>
        </Card>
      </div>
    </div>,
    document.body
  );
}
