import {
  CloudOff,
  Loader2,
  RefreshCw,
  TriangleAlert,
  Wifi,
} from "lucide-react";
import { useEffect, useRef } from "react";
import { useToast } from "../context/ToastContext";
import { flushOutbox, useSyncStatus } from "../lib/offline";

// Connectivity/outbox indicator. The status icon is always visible —
// green = online & synced, amber = offline, spinning = syncing — and
// grows into an actionable pill when there are queued or failed sales.
export default function SyncStatus() {
  const s = useSyncStatus();
  const toast = useToast();
  const seenSync = useRef(null);

  useEffect(() => {
    if (s.syncedAt && s.syncedAt !== seenSync.current) {
      seenSync.current = s.syncedAt;
      toast.success(
        s.syncedCount > 1
          ? `${s.syncedCount} offline receipts synced to the server.`
          : "Offline receipt synced to the server."
      );
    }
  }, [s.syncedAt, s.syncedCount, toast]);

  return (
    <div className="fixed bottom-[calc(5.5rem+env(safe-area-inset-bottom))] left-4 z-40 flex flex-col items-start gap-1.5 lg:bottom-4">
      {s.failed > 0 && (
        <button
          type="button"
          onClick={() => flushOutbox()}
          title="Retry syncing now"
          className="flex items-center gap-2 rounded-full bg-rose-600 px-3.5 py-2 text-xs font-bold text-white shadow-lg shadow-rose-900/30 transition-colors hover:bg-rose-500"
        >
          <TriangleAlert className="h-4 w-4" />
          {s.failed} receipt{s.failed === 1 ? "" : "s"} failed to sync —
          retry
        </button>
      )}
      {!s.online ? (
        <span
          title="No connection — sales made now are queued and upload later"
          className="flex items-center gap-2 rounded-full bg-amber-500 px-3.5 py-2 text-xs font-bold text-white shadow-lg shadow-amber-900/30"
        >
          <CloudOff className="h-4 w-4" />
          Offline
          {s.pending > 0 &&
            ` — ${s.pending} sale${s.pending === 1 ? "" : "s"} queued`}
        </span>
      ) : s.syncing ? (
        <span
          title="Uploading queued receipts"
          className="flex items-center gap-2 rounded-full bg-indigo-600 px-3.5 py-2 text-xs font-bold text-white shadow-lg shadow-indigo-900/30"
        >
          <Loader2 className="h-4 w-4 animate-spin" />
          Syncing receipts…
        </span>
      ) : s.pending > 0 ? (
        <button
          type="button"
          onClick={() => flushOutbox()}
          title="Upload queued receipts now"
          className="flex items-center gap-2 rounded-full bg-indigo-600 px-3.5 py-2 text-xs font-bold text-white shadow-lg shadow-indigo-900/30 transition-colors hover:bg-indigo-500"
        >
          <RefreshCw className="h-4 w-4" />
          {s.pending} queued — sync now
        </button>
      ) : (
        // Online & nothing queued — quiet icon badge only.
        <span
          title="Online — all receipts synced"
          className="flex h-7 w-7 items-center justify-center rounded-full border border-slate-200 bg-white text-emerald-500 shadow-sm dark:border-slate-700 dark:bg-slate-800"
        >
          <Wifi className="h-3.5 w-3.5" />
        </span>
      )}
    </div>
  );
}
