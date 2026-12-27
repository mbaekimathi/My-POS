import {
  ChevronDown,
  LayoutDashboard,
  LogOut,
  UserRound,
  UserRoundPlus,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { destinationFor, MANAGER_ROLES, roleBase, ROLE_LABELS, ROLE_TONES, STATUS_TONES } from "../lib/api";
import { Avatar, Badge } from "./ui";

const itemCls =
  "flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-white/5 dark:hover:text-white";

export default function ProfileMenu() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e) => {
      if (!ref.current?.contains(e.target)) setOpen(false);
    };
    const onKey = (e) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const handleLogout = () => {
    setOpen(false);
    logout();
    navigate("/");
  };

  if (!user) return null;

  const manager = MANAGER_ROLES.has(user.role);

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label="Profile menu"
        className="flex items-center gap-2.5 rounded-xl px-1.5 py-1.5 transition-colors hover:bg-slate-100 dark:hover:bg-white/5"
      >
        <Avatar user={user} size="sm" />
        <span className="hidden text-left sm:block">
          <span className="block max-w-[9rem] truncate text-sm font-semibold leading-tight">
            {user.full_name}
          </span>
          <span className="block text-xs leading-tight text-slate-400">
            {ROLE_LABELS[user.role] ?? user.role}
          </span>
        </span>
        <ChevronDown
          className={`h-4 w-4 text-slate-400 transition-transform duration-200 ${
            open ? "rotate-180" : ""
          }`}
        />
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 top-full z-50 mt-2 w-64 origin-top-right animate-menu-pop overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-xl shadow-slate-900/10 dark:border-white/10 dark:bg-[#0d1424] dark:shadow-black/50"
        >
          <div
            className={`border-b border-slate-200/80 bg-gradient-to-br from-indigo-500/[0.06] to-violet-500/[0.08] p-4 dark:border-white/5 ${
              manager
                ? "dark:from-blue-500/10 dark:to-blue-600/10"
                : "dark:from-indigo-500/10 dark:to-violet-500/10"
            }`}
          >
            <div className="flex items-center gap-3">
              <Avatar user={user} size="md" />
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold">{user.full_name}</p>
                <p className="truncate text-xs text-slate-400">{user.email}</p>
              </div>
            </div>
            <div className="mt-3 flex flex-wrap gap-1.5">
              <Badge tone={ROLE_TONES[user.role] ?? "slate"}>
                {ROLE_LABELS[user.role] ?? user.role}
              </Badge>
              <Badge tone={STATUS_TONES[user.status] ?? "slate"}>
                {user.status}
              </Badge>
            </div>
          </div>

          <div className="p-2">
            <Link to={`${roleBase(user)}/profile`} onClick={() => setOpen(false)} className={itemCls} role="menuitem">
              <UserRound className="h-4 w-4 text-slate-400" />
              My Profile
            </Link>
            <Link
              to={destinationFor(user)}
              onClick={() => setOpen(false)}
              className={itemCls}
              role="menuitem"
            >
              <LayoutDashboard className="h-4 w-4 text-slate-400" />
              Dashboard
            </Link>
            <Link to="/signup" onClick={() => setOpen(false)} className={itemCls} role="menuitem">
              <UserRoundPlus className="h-4 w-4 text-slate-400" />
              Create new account
            </Link>
          </div>

          <div className="border-t border-slate-200/80 p-2 dark:border-white/5">
            <button
              onClick={handleLogout}
              role="menuitem"
              className={`${itemCls} text-rose-500 hover:bg-rose-50 hover:text-rose-600 dark:text-rose-400 dark:hover:bg-rose-500/10 dark:hover:text-rose-300`}
            >
              <LogOut className="h-4 w-4" />
              Log out
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
