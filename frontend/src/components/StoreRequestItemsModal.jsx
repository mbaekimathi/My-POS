import { PackageCheck, X } from "lucide-react";
import { useEffect } from "react";
import { createPortal } from "react-dom";
import { Badge } from "./ui";

const fmtNum = (v) =>
  Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 });

const fmtDT = (v) =>
  new Date(v).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });

const reqNo = (id) => `STR-${String(id).padStart(4, "0")}`;

const STATUS_TONES = {
  PENDING: "amber",
  APPROVED: "emerald",
  RECEIVED: "emerald",
  REJECTED: "rose",
};

const STATUS_VERBS = {
  APPROVED: "Approved",
  RECEIVED: "Received",
};

export default function StoreRequestItemsModal({
  request,
  onClose,
  refNo = reqNo,
  byLabel = "requested by",
  byName = null,
  highlightOver = true,
}) {
  useEffect(() => {
    if (!request) return;
    const onKey = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [request, onClose]);

  if (!request) return null;

  return createPortal(
    <div className="fixed inset-x-0 top-0 z-50 flex h-dvh items-center justify-center p-4">
      <div
        className="absolute inset-0 bg-slate-950/50 backdrop-blur-sm"
        onClick={onClose}
      />
      <div className="animate-menu-pop relative w-full max-w-md overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-2xl dark:border-white/10 dark:bg-[#0d1424]">
        <div className="flex items-start gap-3.5 border-b border-slate-200/80 px-5 py-4 dark:border-white/5">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-600 to-violet-600 text-white shadow-md shadow-indigo-600/25">
            <PackageCheck className="h-5.5 w-5.5" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <h2 className="font-display text-lg font-bold leading-tight">
                {refNo(request.id)}
              </h2>
              <Badge tone={STATUS_TONES[request.status] ?? "slate"}>
                {request.status}
              </Badge>
            </div>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {fmtDT(request.created_at)} · {byLabel}{" "}
              <span className="font-semibold text-slate-600 dark:text-slate-300">
                {byName ?? request.requested_by_name ?? "—"}
              </span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="shrink-0 rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-white/10"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        <ul className="scroll-slim max-h-72 divide-y divide-slate-100 overflow-y-auto dark:divide-white/5">
          {request.lines.map((l) => {
            const over =
              highlightOver &&
              l.in_stock != null &&
              Number(l.qty) > Number(l.in_stock);
            return (
              <li key={l.id} className="flex items-center gap-4 px-5 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold">
                    {l.item_name}
                  </p>
                  <p className="text-xs text-slate-400">
                    {l.section} ·{" "}
                    {l.in_stock == null
                      ? "stock not tracked"
                      : `${fmtNum(l.in_stock)} in stock`}
                  </p>
                </div>
                <p
                  className={`font-display text-sm font-bold tabular-nums ${
                    over && request.status === "PENDING"
                      ? "text-rose-500"
                      : "text-slate-700 dark:text-slate-200"
                  }`}
                >
                  {fmtNum(l.qty)} {l.unit_of_measure}
                </p>
              </li>
            );
          })}
        </ul>

        {request.notes && (
          <p className="border-t border-slate-200/80 px-5 py-2.5 text-xs text-slate-500 dark:border-white/5 dark:text-slate-400">
            Note: {request.notes}
          </p>
        )}

        {request.decided_at && (
          <div className="border-t border-slate-200/80 bg-slate-50/60 px-5 py-3 text-xs text-slate-500 dark:border-white/5 dark:bg-white/[0.02] dark:text-slate-400">
            {STATUS_VERBS[request.status] ?? "Decided"}{" "}
            {fmtDT(request.decided_at)}
            {request.decided_by_name ? ` · ${request.decided_by_name}` : ""}
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}
