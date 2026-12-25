import { Bell } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { useStoreRequests } from "../context/StoreRequestsContext";
import { canAccessSection, roleBase } from "../lib/api";
import {
  featureEnabled,
  preferredStoreSection,
  useFeatureSections,
} from "../lib/sections";
import { LAST_STORE_SECTION_KEY } from "../lib/storeNav";

export default function StoreRequestBell() {
  const { user } = useAuth();
  const ctx = useStoreRequests();
  const feats = useFeatureSections();
  const navigate = useNavigate();

  // Hide for roles that can't open the store section — the bell would
  // navigate to a guard redirect and could never show a count.
  if (
    !user ||
    !ctx ||
    !canAccessSection(user, "store-management") ||
    !featureEnabled(feats, "store_management")
  ) {
    return null;
  }

  const { count, ringing, pending, pendingReturns, transfers } = ctx;
  const transferTotal =
    (transfers?.incoming ?? 0) + (transfers?.outcomes ?? 0);
  const section = preferredStoreSection(
    feats,
    sessionStorage.getItem(LAST_STORE_SECTION_KEY)
  ).toLowerCase();
  const target =
    pending.length > 0
      ? "requests"
      : pendingReturns.length > 0
        ? "returns"
        : `${section}-transfer`;

  return (
    <button
      type="button"
      onClick={() =>
        navigate(`${roleBase(user)}/store-management/${target}`)
      }
      aria-label={
        count > 0
          ? `Store requests — ${count} pending`
          : "Store requests — none pending"
      }
      title={
        count > 0
          ? `${count} store request${count === 1 ? "" : "s"} pending` +
            (transferTotal > 0
              ? ` (${transferTotal} transfer${
                  transferTotal === 1 ? "" : "s"
                })`
              : "")
          : "Store requests"
      }
      className="relative rounded-lg p-2 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/10 dark:hover:text-slate-200"
    >
      <Bell
        className={`h-5 w-5 ${
          ringing ? "animate-bell-ring origin-top text-amber-500" : ""
        }`}
      />
      {count > 0 && (
        <>
          <span className="animate-ping absolute -right-0.5 -top-0.5 h-4 min-w-4 rounded-full bg-rose-500/60" />
          <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-600 px-1 font-display text-[10px] font-bold leading-none text-white shadow-sm">
            {count > 99 ? "99+" : count}
          </span>
        </>
      )}
    </button>
  );
}
