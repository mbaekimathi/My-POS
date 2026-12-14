import { Link } from "react-router-dom";

export default function Logo({ to = "/", dark = false }) {
  return (
    <Link to={to} className="flex items-center gap-2.5">
      <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 shadow-sm shadow-indigo-600/30">
        <svg viewBox="0 0 24 24" className="h-5 w-5 text-white" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
          <path d="M4 19V10l8-6 8 6v9" />
          <circle cx="12" cy="15" r="2.4" />
        </svg>
      </span>
      <span
        className={`text-lg font-bold tracking-tight ${
          dark ? "text-white" : "text-slate-900 dark:text-white"
        }`}
      >
        My<span className="text-indigo-600 dark:text-indigo-400">Accountant</span>
      </span>
    </Link>
  );
}
