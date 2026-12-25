import { BellRing, Truck, X } from "lucide-react";
import { useEffect } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { reqNo, rtnNo } from "../context/StoreRequestsContext";
import { roleBase } from "../lib/api";
import {
  preferredStoreSection,
  useFeatureSections,
} from "../lib/sections";
import { LAST_STORE_SECTION_KEY } from "../lib/storeNav";
import { Badge, Button } from "./ui";

const fmtNum = (v) =>
  Number(v).toLocaleString(undefined, { maximumFractionDigits: 6 });

const fmtDT = (v) =>
  new Date(v).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });

export default function StoreRequestPopup({
  open,
  requests,
  returns = [],
  transfers = { incoming: 0 },
  onClose,
}) {
  const { user } = useAuth();
  const feats = useFeatureSections();
  const navigate = useNavigate();

  useEffect(() => {
    if (!open) return;
    const onKey = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const total =
    requests.length + returns.length + (transfers.incoming ?? 0);

  const review = (path) => {
    onClose();
    navigate(`${roleBase(user)}/store-management/${path}`);
  };

  const title =
    requests.length > 0 && returns.length > 0
      ? "Store requests & returns waiting"
      : returns.length > 0
        ? `Store return${returns.length === 1 ? "" : "s"} waiting`
        : `Store request${requests.length === 1 ? "" : "s"} waiting`;

  const sub =
    returns.length > 0 && requests.length === 0
      ? "Production sent items back — receive them to stock them in."
      : requests.length > 0 && returns.length > 0
        ? "Production is waiting for stock to be traded out and returns to be received."
        : "Production is waiting for the store to trade these items out.";

  const entry = (r, no, actor, byLabel) => {
    const totalQty = r.lines.reduce((s, l) => s + Number(l.qty), 0);
    const names = r.lines.map((l) => l.item_name);
    return (
      <li
        key={`${no}-${r.id}`}
        className="rounded-xl border border-slate-200/80 px-4 py-3 dark:border-white/10"
      >
        <div className="flex items-center gap-2">
          <p className="font-display text-sm font-bold">{no(r.id)}</p>
          <span className="ml-auto text-[11px] tabular-nums text-slate-400">
            {fmtDT(r.created_at)}
          </span>
        </div>
        <p className="mt-1 truncate text-xs text-slate-500 dark:text-slate-400">
          {names.slice(0, 3).join(", ")}
          {names.length > 3 ? ` +${names.length - 3} more` : ""} ·{" "}
          {fmtNum(totalQty)} qty total
        </p>
        <p className="mt-0.5 text-[11px] text-slate-400 dark:text-slate-500">
          {byLabel}{" "}
          <span className="font-semibold text-slate-500 dark:text-slate-300">
            {actor ?? "—"}
          </span>
        </p>
      </li>
    );
  };

  return createPortal(
    <div className="fixed inset-x-0 top-0 z-50 flex h-dvh items-center justify-center p-4">
      <div
        className="absolute inset-0 bg-slate-950/50 backdrop-blur-sm"
        onClick={onClose}
      />
      <div className="animate-menu-pop relative w-full max-w-md overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-2xl dark:border-white/10 dark:bg-[#0d1424]">
        <div className="flex items-start gap-3.5 border-b border-slate-200/80 px-5 py-4 dark:border-white/5">
          <span className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-amber-500 to-orange-600 text-white shadow-md shadow-amber-600/25">
            <BellRing className="h-5.5 w-5.5" />
            <span className="animate-pulse-ring absolute inset-0 rounded-xl ring-2 ring-amber-500/60" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="font-display text-lg font-bold leading-tight">
              {title}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {sub}
            </p>
          </div>
          <Badge tone="amber">{total} pending</Badge>
          <button
            type="button"
            onClick={onClose}
            aria-label="Dismiss"
            className="shrink-0 rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-white/10"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        <ul className="scroll-slim max-h-72 space-y-2.5 overflow-y-auto px-5 py-4">
          {requests.map((r) =>
            entry(r, reqNo, r.requested_by_name, "requested by")
          )}
          {returns.map((r) =>
            entry(r, rtnNo, r.returned_by_name, "returned by")
          )}
          {transfers.incoming > 0 && (
            <li className="flex items-center gap-3 rounded-xl border border-indigo-200/80 bg-indigo-50/50 px-4 py-3 dark:border-indigo-500/20 dark:bg-indigo-500/[0.07]">
              <Truck className="h-4 w-4 shrink-0 text-indigo-500" />
              <p className="text-xs font-semibold text-indigo-700 dark:text-indigo-300">
                {transfers.incoming} stock transfer
                {transfers.incoming === 1 ? "" : "s"} on the way to this
                store — confirm on the Transfer page.
              </p>
            </li>
          )}
        </ul>

        <div className="flex items-center justify-end gap-2 border-t border-slate-200/80 bg-slate-50/60 px-5 py-3.5 dark:border-white/5 dark:bg-white/[0.02]">
          <Button variant="ghost" size="sm" onClick={onClose}>
            Later
          </Button>
          {transfers.incoming > 0 && (
            <Button
              size="sm"
              onClick={() =>
                review(
                  `${preferredStoreSection(
                    feats,
                    sessionStorage.getItem(LAST_STORE_SECTION_KEY)
                  ).toLowerCase()}-transfer`
                )
              }
            >
              Review transfers
            </Button>
          )}
          {returns.length > 0 && (
            <Button size="sm" onClick={() => review("returns")}>
              Review returns
            </Button>
          )}
          {requests.length > 0 && (
            <Button size="sm" onClick={() => review("requests")}>
              Review requests
            </Button>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
