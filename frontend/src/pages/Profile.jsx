import {
  CalendarDays,
  KeyRound,
  Mail,
  Phone,
  ShieldCheck,
  UserRound,
} from "lucide-react";
import DashboardLayout from "../components/DashboardLayout";
import { Avatar, Badge, Card } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { ROLE_LABELS, ROLE_TONES, STATUS_TONES } from "../lib/api";

function DetailRow({ icon: Icon, label, children }) {
  return (
    <div className="flex items-center gap-3.5 rounded-xl px-4 py-3.5 transition-colors hover:bg-slate-50 dark:hover:bg-white/[0.03]">
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-indigo-500/10 to-violet-500/10 text-indigo-600 dark:from-indigo-500/15 dark:to-violet-500/15 dark:text-indigo-400">
        <Icon className="h-4 w-4" />
      </span>
      <div className="min-w-0">
        <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">
          {label}
        </p>
        <div className="mt-0.5 truncate text-sm font-medium">{children}</div>
      </div>
    </div>
  );
}

export default function Profile() {
  const { user } = useAuth();

  const nav = [
    { icon: UserRound, label: "My Profile", active: true },
  ];

  const memberSince = user?.date_joined
    ? new Date(user.date_joined).toLocaleDateString("en-US", {
        year: "numeric",
        month: "long",
        day: "numeric",
      })
    : "—";

  return (
    <DashboardLayout nav={nav} title="My Profile">
      <div className="mx-auto max-w-3xl space-y-6">
        {/* Identity banner */}
        <Card className="overflow-hidden">
          <div className="relative h-28 bg-gradient-to-r from-indigo-600 via-violet-600 to-fuchsia-600 sm:h-32">
            <div className="absolute inset-0 bg-dots opacity-25" />
            <div className="absolute -left-10 -top-14 h-44 w-44 animate-drift rounded-full bg-white/15 blur-2xl" />
            <div className="absolute -right-8 -bottom-16 h-44 w-44 animate-drift-slow rounded-full bg-indigo-300/25 blur-2xl" />
          </div>
          <div className="relative flex flex-wrap items-end justify-between gap-4 px-6 pb-6">
            <div className="-mt-10 flex items-end gap-4 sm:-mt-12">
              <div className="rounded-full ring-4 ring-white dark:ring-[#0b1120]">
                <Avatar user={user} size="lg" />
              </div>
              <div className="pb-1">
                <h2 className="font-display text-xl font-bold sm:text-2xl">
                  {user?.full_name}
                </h2>
                <p className="mt-0.5 text-sm text-slate-400">{user?.email}</p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2 pb-1">
              <Badge tone={ROLE_TONES[user?.role] ?? "slate"}>
                {ROLE_LABELS[user?.role] ?? user?.role}
              </Badge>
              <Badge tone={STATUS_TONES[user?.status] ?? "slate"}>
                {user?.status}
              </Badge>
            </div>
          </div>
        </Card>

        {/* Details */}
        <Card>
          <div className="border-b border-slate-200/80 px-5 py-4 dark:border-white/5">
            <h3 className="font-display font-semibold">Account details</h3>
          </div>
          <div className="grid grid-cols-1 gap-1 p-2 sm:grid-cols-2">
            <DetailRow icon={Mail} label="Email">
              {user?.email || "—"}
            </DetailRow>
            <DetailRow icon={Phone} label="Phone">
              {user?.phone || "—"}
            </DetailRow>
            <DetailRow icon={KeyRound} label="Login code">
              <span className="font-mono tracking-widest">{user?.login_code}</span>
            </DetailRow>
            <DetailRow icon={CalendarDays} label="Member since">
              {memberSince}
            </DetailRow>
          </div>
        </Card>

        {/* Security note */}
        <Card className="flex items-start gap-3.5 p-5">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 text-white shadow-md shadow-indigo-600/25">
            <ShieldCheck className="h-5 w-5" />
          </span>
          <div>
            <h3 className="font-display text-sm font-semibold">
              Sign-in & security
            </h3>
            <p className="mt-1 text-sm leading-relaxed text-slate-500 dark:text-slate-400">
              You sign in with your 6-digit code and password. To update your
              details, photo or credentials, contact your administrator — profile
              changes are reviewed for security.
            </p>
          </div>
        </Card>
      </div>
    </DashboardLayout>
  );
}
