import {
  ArrowLeft,
  ArrowUpLeft,
  Download,
  KeyRound,
  LayoutDashboard,
  Lock,
  LogOut,
  Menu,
  MousePointerClick,
  RefreshCw,
  Store,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { useStoreRequests } from "../context/StoreRequestsContext";
import {
  canAccessSection,
  destinationFor,
  MANAGER_ROLES,
  roleBase,
  ROLE_LABELS,
  ROLE_TONES,
} from "../lib/api";
import {
  isInstalled,
  onInstallStateChange,
  requestInstallBanner,
} from "../lib/pwa";
import {
  featureEnabled,
  featureKeyForPath,
  useFeatureSections,
} from "../lib/sections";
import AdminPulse from "./AdminPulse";
import Logo from "./Logo";
import ProfileMenu from "./ProfileMenu";
import StoreRequestBell from "./StoreRequestBell";
import ThemeToggle from "./ThemeToggle";
import { Avatar, Badge } from "./ui";

const navItemCls = (active, danger, manager) =>
  `flex w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium transition-all duration-200 ${
    danger
      ? "text-rose-500 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-500/10 dark:hover:text-rose-400"
      : active
        ? `bg-gradient-to-r from-indigo-600 to-violet-600 text-white shadow-md shadow-indigo-600/25${
            manager ? " dark:from-blue-600 dark:to-blue-800 dark:shadow-blue-900/40" : ""
          }`
        : "text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/5 dark:hover:text-slate-200"
  }`;

function NavEntries({ nav, onNavigate, manager }) {
  const ctx = useStoreRequests();
  const pendingRequests = ctx?.pending?.length ?? 0;
  const pendingReturns = ctx?.pendingReturns?.length ?? 0;
  return nav.map(
    ({ to, icon: Icon, label, end, active, danger, onClick, locked }) => {
      const badgeCount = to?.endsWith("/store-management/requests")
        ? pendingRequests
        : to?.endsWith("/store-management/returns")
          ? pendingReturns
          : to?.endsWith("/store-management")
            ? pendingRequests + pendingReturns
            : 0;
      const badge = badgeCount > 0 && (
        <span className="ml-auto flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-rose-600 px-1.5 font-display text-[10px] font-bold leading-none text-white shadow-sm">
          {badgeCount > 99 ? "99+" : badgeCount}
        </span>
      );
      return to ? (
        <NavLink
          key={label}
          to={to}
          end={end}
          onClick={onNavigate}
          className={({ isActive }) => navItemCls(isActive, false, manager)}
        >
          <Icon className="h-4.5 w-4.5 shrink-0" />
          {label}
          {badge}
        </NavLink>
      ) : (
        <button
          key={label}
          disabled={locked}
          title={locked ? "Till is closed" : undefined}
          onClick={() => {
            onClick?.();
            onNavigate?.();
          }}
          className={`${navItemCls(active, danger, manager)}${
            locked ? " cursor-not-allowed opacity-45 hover:bg-transparent" : ""
          }`}
        >
          <Icon className="h-4.5 w-4.5 shrink-0" />
          {label}
          {locked && <Lock className="ml-auto h-3.5 w-3.5" />}
        </button>
      );
    }
  );
}

function NavItems({ nav, onNavigate, manager }) {
  return (
    <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4 scroll-slim">
      <NavEntries nav={nav} onNavigate={onNavigate} manager={manager} />
    </nav>
  );
}

// Empty-state nudge shown on mobile when a page renders no body content
// (e.g. the role dashboards) — points first-time users at the menu button.
function MenuHint() {
  const { user } = useAuth();
  const manager = MANAGER_ROLES.has(user?.role);
  return (
    <div className="relative flex min-h-[62dvh] flex-col items-center justify-center overflow-hidden px-6 text-center lg:hidden">
      <div className="pointer-events-none absolute inset-0 bg-dots opacity-60 [mask-image:radial-gradient(ellipse_at_center,black,transparent_70%)]" />
      <ArrowUpLeft
        aria-hidden
        className={`absolute left-2 top-1 h-8 w-8 animate-hint-arrow text-indigo-500 dark:text-indigo-400${
          manager ? " dark:text-blue-400" : ""
        }`}
      />
      <div className="relative">
        <span
          aria-hidden
          className={`absolute -inset-4 animate-pulse-ring rounded-[2.2rem] bg-indigo-500/20${
            manager ? " dark:bg-blue-500/20" : ""
          }`}
        />
        <span
          aria-hidden
          className={`absolute -inset-4 animate-pulse-ring rounded-[2.2rem] bg-violet-500/15 [animation-delay:1.2s]${
            manager ? " dark:bg-sky-500/15" : ""
          }`}
        />
        <div
          className={`relative flex h-20 w-20 items-center justify-center rounded-[1.75rem] bg-gradient-to-br from-indigo-600 via-violet-600 to-fuchsia-500 text-white shadow-xl shadow-indigo-600/30${
            manager
              ? " dark:from-blue-600 dark:via-blue-700 dark:to-sky-800 dark:shadow-blue-900/40"
              : ""
          }`}
        >
          <Menu className="h-9 w-9" />
        </div>
        <MousePointerClick
          aria-hidden
          className="absolute -bottom-1.5 -right-3 h-7 w-7 animate-tap-click text-slate-600 dark:text-slate-300"
        />
      </div>
      <h2 className="mt-8 font-display text-xl font-bold tracking-tight">
        Start from the menu
      </h2>
      <p className="mt-2 max-w-64 text-sm leading-relaxed text-slate-500 dark:text-slate-400">
        Tap the{" "}
        <span className="inline-flex h-5 w-5 translate-y-1 items-center justify-center rounded-md bg-slate-900 text-white dark:bg-white dark:text-slate-900">
          <Menu className="h-3.5 w-3.5" />
        </span>{" "}
        button at the top-left to open your dashboard menu.
      </p>
    </div>
  );
}

export default function DashboardLayout({ nav, footerNav, title, header, headerActions, homeActive, onHome, children }) {
  const { user, logout } = useAuth();
  const feats = useFeatureSections();
  const navigate = useNavigate();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const [installed, setInstalled] = useState(isInstalled);
  const showMenuHint = children === undefined || children === null;
  // Managers get a subdued corporate-blue dark theme instead of the
  // default indigo/violet/fuchsia accents — light mode is unchanged.
  const manager = MANAGER_ROLES.has(user?.role);

  // Sublink switches — drop nav entries pointing at a disabled page.
  const allowed = ({ to }) =>
    !to || featureEnabled(feats, featureKeyForPath(to));
  const pageNav = (nav ?? []).filter(allowed);
  const footNav = (footerNav ?? []).filter(allowed);

  useEffect(
    () => onInstallStateChange(() => setInstalled(isInstalled())),
    []
  );

  const handleLogout = () => {
    logout();
    navigate("/");
  };

  const sharedTop = [
    onHome
      ? { icon: LayoutDashboard, label: "Dashboard", active: homeActive, onClick: onHome }
      : user
        ? { icon: LayoutDashboard, label: "Dashboard", to: destinationFor(user) }
        : { icon: LayoutDashboard, label: "Sign in", to: "/login" },
  ];

  const sharedBottom = [
    ...(installed
      ? []
      : [
          {
            icon: Download,
            label: "Install App",
            onClick: requestInstallBanner,
          },
        ]),
    // The opposite login for the current context: staff get a shortcut to
    // unlock a branch POS; a signed-in branch device gets a shortcut to the
    // employee login.
    ...(user
      ? canAccessSection(user, "my-branches") &&
        featureEnabled(feats, "my_branches")
        ? [
            {
              icon: Store,
              label: "Branch Login",
              to: `${roleBase(user)}/my-branches`,
            },
          ]
        : []
      : [
          {
            icon: KeyRound,
            label: "Employee Login",
            // From a signed-in till, carry the branch so employees
            // allocated to it can switch in without their password.
            to: (() => {
              const m = location.pathname.match(/^\/branch\/(\d+)/);
              if (
                m &&
                sessionStorage.getItem(`ma_branch_token_${m[1]}`)
              ) {
                return `/login?from_branch=${m[1]}`;
              }
              return "/login";
            })(),
          },
        ]),
    { icon: LogOut, label: "Sign Out", danger: true, onClick: handleLogout },
  ];

  const sidebar = (
    <div
      className={`relative flex h-full flex-col overflow-hidden border-r border-slate-200/80 bg-white dark:border-white/5 ${
        manager ? "dark:bg-[#0b1424]" : "dark:bg-[#0a0f1e]"
      }`}
    >
      <div
        className={`pointer-events-none absolute -top-24 left-0 h-56 w-full bg-gradient-to-b from-indigo-500/10 via-violet-500/5 to-transparent${
          manager ? " dark:from-blue-500/10 dark:via-blue-500/5" : ""
        }`}
      />
      <div className="relative flex items-center justify-between px-5 py-5">
        <Logo />
        <button
          className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 lg:hidden dark:hover:bg-white/10"
          onClick={() => setOpen(false)}
          aria-label="Close menu"
        >
          <X className="h-5 w-5" />
        </button>
      </div>
      <NavItems
        nav={[...sharedTop, ...pageNav]}
        onNavigate={() => setOpen(false)}
        manager={manager}
      />
      <div className="relative border-t border-slate-200/80 px-3 py-3 dark:border-white/5">
        {user && (
          <div className="flex items-center gap-2">
            <Link
              to={`${roleBase(user)}/profile`}
              onClick={() => setOpen(false)}
              className="-m-1.5 flex min-w-0 flex-1 items-center gap-3 rounded-xl p-1.5 transition-colors hover:bg-slate-100 dark:hover:bg-white/5"
            >
              <Avatar user={user} size="sm" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold">{user?.full_name}</p>
                <Badge tone={ROLE_TONES[user?.role] ?? "slate"}>
                  {ROLE_LABELS[user?.role] ?? user?.role}
                </Badge>
              </div>
            </Link>
          </div>
        )}
        <div className={`${user ? "mt-2" : ""} space-y-1`}>
          {footNav.length > 0 && (
            <NavEntries
              nav={footNav}
              onNavigate={() => setOpen(false)}
              manager={manager}
            />
          )}
          <NavEntries
            nav={sharedBottom}
            onNavigate={() => setOpen(false)}
            manager={manager}
          />
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen">
      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 lg:block">{sidebar}</aside>

      {/* Mobile sidebar overlay */}
      {open && (
        <div className="fixed inset-x-0 top-0 z-40 h-dvh lg:hidden">
          <div
            className="absolute inset-0 bg-slate-950/50 backdrop-blur-sm"
            onClick={() => setOpen(false)}
          />
          <aside className="absolute inset-y-0 left-0 w-72 max-w-[85vw] shadow-xl">{sidebar}</aside>
        </div>
      )}

      {/* Main */}
      <div className="flex min-w-0 flex-1 flex-col overflow-x-clip lg:pl-64">
        <header
          className={`sticky top-0 z-20 border-b border-slate-200/80 bg-white/70 backdrop-blur-xl dark:border-white/5 ${
            manager ? "dark:bg-[#081020]/70" : "dark:bg-[#060a14]/70"
          }`}
        >
          <div
            className={`absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-indigo-500 via-violet-500 to-fuchsia-500${
              manager
                ? " dark:from-blue-600 dark:via-sky-600 dark:to-blue-800"
                : ""
            }`}
          />
          <div className="flex min-h-16 items-center gap-2 px-4 py-2 sm:gap-3 sm:px-6">
            <button
              className="relative rounded-lg p-2 text-slate-500 hover:bg-slate-100 lg:hidden dark:text-slate-400 dark:hover:bg-white/10"
              onClick={() => setOpen(true)}
              aria-label="Open menu"
            >
              {showMenuHint && (
                <span aria-hidden className="absolute -right-0.5 -top-0.5 flex h-2.5 w-2.5">
                  <span
                    className={`absolute inline-flex h-full w-full animate-ping rounded-full bg-indigo-500 opacity-75${
                      manager ? " dark:bg-blue-500" : ""
                    }`}
                  />
                  <span
                    className={`relative inline-flex h-2.5 w-2.5 rounded-full bg-indigo-500${
                      manager ? " dark:bg-blue-500" : ""
                    }`}
                  />
                </span>
              )}
              <Menu className="h-5 w-5" />
            </button>
            <button
              onClick={() => navigate(-1)}
              aria-label="Back"
              className={`flex shrink-0 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-sm font-semibold text-slate-600 shadow-sm transition-colors hover:border-indigo-300 hover:text-indigo-600 sm:px-3 dark:border-white/10 dark:bg-white/5 dark:text-slate-300 ${
                manager
                  ? "dark:hover:border-blue-500/40 dark:hover:text-blue-300"
                  : "dark:hover:border-indigo-500/40 dark:hover:text-indigo-300"
              }`}
            >
              <ArrowLeft className="h-4.5 w-4.5" />
              <span className="hidden sm:inline">Back</span>
            </button>
            <div className="min-w-0 flex-1">
              {header ?? (
                <>
                  <p
                    className={`hidden truncate text-[10px] font-bold uppercase tracking-[0.2em] text-indigo-600 sm:block dark:text-indigo-400${
                      manager ? " dark:text-blue-400" : ""
                    }`}
                  >
                    {new Date().toLocaleDateString("en-US", {
                      weekday: "long",
                      month: "long",
                      day: "numeric",
                    })}
                  </p>
                  <h1 className="truncate font-display text-base font-bold leading-tight sm:text-lg">
                    {title ? (
                      <>
                        <span className="lg:hidden">{title}</span>
                        <span className="hidden lg:inline">
                          {user ? `Welcome back, ${user.first_name}` : title}
                        </span>
                      </>
                    ) : user ? (
                      <>Welcome back, {user.first_name}</>
                    ) : (
                      "Welcome"
                    )}
                  </h1>
                </>
              )}
            </div>
            <div className="ml-auto flex shrink-0 items-center gap-2 sm:gap-3">
              <button
                onClick={() => window.location.reload()}
                aria-label="Refresh"
                title="Refresh"
                className="hidden rounded-lg p-2 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 sm:block dark:text-slate-400 dark:hover:bg-white/10 dark:hover:text-slate-200"
              >
                <RefreshCw className="h-4.5 w-4.5" />
              </button>
              {headerActions}
              {title && !header && (
                <Badge
                  tone={manager ? "blue" : "indigo"}
                  className="hidden lg:inline-flex"
                >
                  {title}
                </Badge>
              )}
              <StoreRequestBell />
              <ThemeToggle />
              <span className="hidden h-6 w-px bg-slate-200 sm:block dark:bg-white/10" />
              <ProfileMenu />
            </div>
          </div>
        </header>
        <main className="flex-1 animate-fade-up p-4 sm:p-6 lg:p-8">
          {showMenuHint ? <MenuHint /> : children}
        </main>
      </div>
      {/* Admin command centre — the floating Pulse button + overlay.
          ADMIN/IT_SUPPORT only; other roles never render it. */}
      {(user?.role === "ADMIN" || user?.role === "IT_SUPPORT") && (
        <AdminPulse />
      )}
    </div>
  );
}
