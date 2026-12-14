import { Mail, MapPin, Phone, Store } from "lucide-react";
import { posThemeOf } from "../lib/posSettings";
import { Badge } from "./ui";

// Branch identity block for DashboardLayout's `header` slot — replaces the
// old gradient banner card on the branch POS pages (dashboard, receipts).
export default function BranchHeader({
  branch,
  badge = "POS",
  icon: Icon = Store,
}) {
  const t = posThemeOf(branch);
  return (
    <div className="flex min-w-0 items-center gap-3">
      <span
        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br ${t.grad} text-white shadow-md ${t.shadow}`}
      >
        <Icon className="h-5 w-5" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2">
          <h1 className="truncate font-display text-base font-bold leading-tight sm:text-lg">
            {branch?.name ?? "Branch"}
          </h1>
          {badge && (
            <Badge tone={t.badgeTone} className="shrink-0">
              {badge}
            </Badge>
          )}
        </div>
        <div className="mt-0.5 hidden min-w-0 items-center gap-x-3 overflow-hidden text-[11px] text-slate-500 sm:flex dark:text-slate-400">
          <span
            className={`shrink-0 text-[10px] font-bold uppercase tracking-[0.15em] ${t.text}`}
          >
            {new Date().toLocaleDateString("en-US", {
              weekday: "long",
              month: "long",
              day: "numeric",
            })}
          </span>
          {branch?.location && (
            <span className="inline-flex min-w-0 items-center gap-1">
              <MapPin className="h-3 w-3 shrink-0" />
              <span className="truncate">{branch.location}</span>
            </span>
          )}
          {branch?.email && (
            <span className="inline-flex min-w-0 items-center gap-1">
              <Mail className="h-3 w-3 shrink-0" />
              <span className="truncate">{branch.email}</span>
            </span>
          )}
          {branch?.contact && (
            <span className="inline-flex min-w-0 items-center gap-1">
              <Phone className="h-3 w-3 shrink-0" />
              <span className="truncate">{branch.contact}</span>
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
