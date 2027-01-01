import { Loader2, RefreshCw, XCircle } from "lucide-react";
import { forwardRef, useEffect, useRef, useState } from "react";
import { phoneDraft, PHONE_PLACEHOLDER } from "../lib/phone";

const cx = (...cls) => cls.filter(Boolean).join(" ");

export function Reveal({ children, className, delay = 0, as: Tag = "div" }) {
  const ref = useRef(null);
  const [shown, setShown] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setShown(true);
          io.disconnect();
        }
      },
      { threshold: 0.15 }
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  return (
    <Tag
      ref={ref}
      style={{ transitionDelay: `${delay}ms` }}
      className={cx(
        "transition-all duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] will-change-transform",
        shown ? "translate-y-0 opacity-100" : "translate-y-7 opacity-0",
        className
      )}
    >
      {children}
    </Tag>
  );
}

export function Button({
  variant = "primary",
  size = "md",
  loading = false,
  className,
  children,
  disabled,
  ...props
}) {
  const base =
    "inline-flex items-center justify-center gap-2 font-semibold rounded-xl transition-all duration-200 active:scale-[0.98] focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-[#060a14] disabled:opacity-60 disabled:cursor-not-allowed disabled:active:scale-100";
  const variants = {
    primary:
      "bg-gradient-to-r from-indigo-600 to-violet-600 text-white shadow-md shadow-indigo-600/30 hover:from-indigo-500 hover:to-violet-500 hover:shadow-lg hover:shadow-indigo-600/40 hover:-translate-y-0.5",
    secondary:
      "bg-white text-slate-700 border border-slate-200 shadow-sm hover:bg-slate-50 hover:border-slate-300 dark:bg-white/5 dark:text-slate-200 dark:border-white/10 dark:hover:bg-white/10 dark:hover:border-white/20",
    ghost:
      "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-white/10",
    danger: "bg-rose-600 text-white hover:bg-rose-500 shadow-md shadow-rose-600/25",
    success:
      "bg-gradient-to-r from-emerald-600 to-teal-600 text-white shadow-md shadow-emerald-600/25 hover:from-emerald-500 hover:to-teal-500",
  };
  const sizes = {
    sm: "px-3 py-1.5 text-sm",
    md: "px-4 py-2.5 text-sm",
    lg: "px-6 py-3 text-base",
  };
  return (
    <button
      className={cx(base, variants[variant], sizes[size], className)}
      disabled={disabled || loading}
      {...props}
    >
      {loading && <Loader2 className="h-4 w-4 animate-spin" />}
      {children}
    </button>
  );
}

export const Input = forwardRef(function Input(
  { label, error, hint, className, id, ...props },
  ref
) {
  const inputId = id ?? props.name;
  return (
    <div className="space-y-1.5">
      {label && (
        <label
          htmlFor={inputId}
          className="block text-sm font-semibold text-slate-700 dark:text-slate-300"
        >
          {label}
        </label>
      )}
      <input
        ref={ref}
        id={inputId}
        className={cx(
          "w-full rounded-xl border bg-white px-3.5 py-2.5 text-sm text-slate-900 shadow-sm placeholder:text-slate-400 transition-all",
          "focus:outline-none focus:ring-4 focus:ring-indigo-500/15 focus:border-indigo-500",
          "dark:bg-white/5 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:border-indigo-400",
          error
            ? "border-rose-400 dark:border-rose-500"
            : "border-slate-200 hover:border-slate-300 dark:border-white/10 dark:hover:border-white/20",
          className
        )}
        {...props}
      />
      {error ? (
        <p className="text-xs text-rose-500">{error}</p>
      ) : hint ? (
        <p className="text-xs text-slate-400 dark:text-slate-500">{hint}</p>
      ) : null}
    </div>
  );
});

// A phone field — the value always carries the +254 country code and
// caps at the 9 local digits (07… / 254… / +254… typing all snap to
// the "+254…" form). Same onChange(event) contract as Input.
export const PhoneInput = forwardRef(function PhoneInput(
  { onChange, placeholder, autoComplete, ...props },
  ref
) {
  return (
    <Input
      ref={ref}
      autoComplete={autoComplete ?? "off"}
      {...props}
      type="tel"
      inputMode="tel"
      placeholder={placeholder ?? PHONE_PLACEHOLDER}
      onChange={(e) => {
        e.target.value = phoneDraft(e.target.value);
        onChange?.(e);
      }}
    />
  );
});

export function Card({ className, children, ...props }) {
  return (
    <div
      className={cx(
        "rounded-2xl border border-slate-200/80 bg-white shadow-sm shadow-slate-900/[0.03] dark:border-white/10 dark:bg-white/[0.04] dark:shadow-none",
        className
      )}
      {...props}
    >
      {children}
    </div>
  );
}

export function Badge({ tone = "slate", className, children }) {
  const tones = {
    slate:
      "bg-slate-100 text-slate-600 ring-slate-500/10 dark:bg-slate-500/15 dark:text-slate-300 dark:ring-slate-400/20",
    amber:
      "bg-amber-100 text-amber-700 ring-amber-600/20 dark:bg-amber-500/15 dark:text-amber-400 dark:ring-amber-400/20",
    emerald:
      "bg-emerald-100 text-emerald-700 ring-emerald-600/20 dark:bg-emerald-500/15 dark:text-emerald-400 dark:ring-emerald-400/20",
    rose: "bg-rose-100 text-rose-700 ring-rose-600/20 dark:bg-rose-500/15 dark:text-rose-400 dark:ring-rose-400/20",
    sky: "bg-sky-100 text-sky-700 ring-sky-600/20 dark:bg-sky-500/15 dark:text-sky-400 dark:ring-sky-400/20",
    blue: "bg-blue-100 text-blue-700 ring-blue-600/20 dark:bg-blue-500/15 dark:text-blue-400 dark:ring-blue-400/20",
    indigo:
      "bg-indigo-100 text-indigo-700 ring-indigo-600/20 dark:bg-indigo-500/15 dark:text-indigo-400 dark:ring-indigo-400/20",
    violet:
      "bg-violet-100 text-violet-700 ring-violet-600/20 dark:bg-violet-500/15 dark:text-violet-400 dark:ring-violet-400/20",
  };
  return (
    <span
      className={cx(
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset",
        tones[tone] ?? tones.slate,
        className
      )}
    >
      {children}
    </span>
  );
}

export function ErrorState({ message, onRetry, className }) {
  return (
    <div
      className={cx(
        "flex flex-col items-center gap-2.5 px-6 py-16 text-center",
        className
      )}
    >
      <XCircle className="h-10 w-10 text-rose-400" />
      <p className="text-sm font-medium text-slate-500 dark:text-slate-400">
        {message}
      </p>
      {onRetry && (
        <Button
          variant="secondary"
          size="sm"
          onClick={onRetry}
          className="mt-2"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Retry
        </Button>
      )}
    </div>
  );
}

export function Spinner({ className }) {
  return (
    <Loader2 className={cx("h-6 w-6 animate-spin text-indigo-500", className)} />
  );
}

export function FullPageLoader() {
  return (
    <div className="flex min-h-screen items-center justify-center">
      <Spinner className="h-10 w-10" />
    </div>
  );
}

export function Avatar({ user, size = "md" }) {
  const sizes = {
    sm: "h-8 w-8 text-xs",
    md: "h-10 w-10 text-sm",
    lg: "h-16 w-16 text-xl",
  };
  const initials =
    `${user?.first_name?.[0] ?? ""}${user?.last_name?.[0] ?? ""}`.toUpperCase();
  if (user?.profile_photo) {
    return (
      <img
        src={user.profile_photo}
        alt={user.full_name}
        className={cx(
          sizes[size],
          "rounded-full object-cover ring-2 ring-white dark:ring-white/10"
        )}
      />
    );
  }
  return (
    <div
      className={cx(
        sizes[size],
        "flex items-center justify-center rounded-full bg-gradient-to-br from-indigo-500 to-violet-600 font-display font-bold text-white ring-2 ring-white dark:ring-white/10"
      )}
    >
      {initials || "?"}
    </div>
  );
}

const STAT_TONES = {
  indigo: { grad: "from-indigo-500 to-violet-600", shadow: "shadow-indigo-600/30" },
  emerald: { grad: "from-emerald-500 to-teal-600", shadow: "shadow-emerald-600/30" },
  amber: { grad: "from-amber-500 to-orange-600", shadow: "shadow-amber-600/30" },
  rose: { grad: "from-rose-500 to-pink-600", shadow: "shadow-rose-600/30" },
  violet: { grad: "from-violet-500 to-purple-600", shadow: "shadow-violet-600/30" },
};

export function StatCard({ icon: Icon, label, value, sub, tone = "indigo", onClick, hint }) {
  const t = STAT_TONES[tone] ?? STAT_TONES.indigo;
  const len = String(value ?? "").length;
  const sizeCls =
    len > 9
      ? "text-lg sm:text-xl"
      : len > 7
        ? "text-xl sm:text-2xl"
        : "text-2xl sm:text-[1.7rem]";
  return (
    <Card
      onClick={onClick}
      role={onClick ? "button" : undefined}
      tabIndex={onClick ? 0 : undefined}
      onKeyDown={
        onClick
          ? (e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onClick();
              }
            }
          : undefined
      }
      title={hint}
      className={`group relative overflow-hidden p-4 transition-all duration-300 hover:-translate-y-1 hover:shadow-xl hover:shadow-slate-900/[0.07] sm:p-5 dark:hover:bg-white/[0.06] ${
        onClick
          ? "cursor-pointer focus:outline-none focus:ring-4 focus:ring-indigo-500/20"
          : ""
      }`}
    >
      <div
        className={cx(
          "pointer-events-none absolute -right-8 -top-8 h-28 w-28 rounded-full bg-gradient-to-br opacity-[0.08] blur-xl transition-opacity duration-300 group-hover:opacity-[0.18]",
          t.grad
        )}
      />
      {Icon && (
        <div
          className={cx(
            "absolute right-4 top-4 rounded-xl bg-gradient-to-br p-2 text-white shadow-lg transition-transform duration-300 group-hover:scale-110 group-hover:-rotate-3",
            t.grad,
            t.shadow
          )}
        >
          <Icon className="h-4.5 w-4.5" />
        </div>
      )}
      <div>
        <p className="pr-11 text-xs font-semibold uppercase leading-tight tracking-wider text-slate-500 dark:text-slate-400">
          {label}
        </p>
        <p
          title={String(value ?? "")}
          className={cx(
            "mt-1.5 truncate font-display font-bold leading-none tracking-tight tabular-nums",
            sizeCls
          )}
        >
          {value}
        </p>
        {sub && (
          <p className="mt-2 text-xs text-slate-400 dark:text-slate-500">
            {sub}
          </p>
        )}
      </div>
    </Card>
  );
}
