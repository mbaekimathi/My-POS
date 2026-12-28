import { Eye, EyeOff } from "lucide-react";
import { useRef, useState } from "react";

const cx = (...cls) => cls.filter(Boolean).join("");

export default function CodeInput({
  label,
  value = "",
  onChange,
  length = 6,
  masked = false,
  name,
  id,
  autoComplete,
  error,
  hint,
  autoFocus,
  disabled,
  required,
}) {
  const inputId = id ?? name;
  const ref = useRef(null);
  const [focused, setFocused] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const active = Math.min(value.length, length - 1);
  const hide = masked && !revealed;

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        {label && (
          <label
            htmlFor={inputId}
            className="block text-sm font-semibold text-slate-700 dark:text-slate-300"
          >
            {label}
          </label>
        )}
        {masked && (
          <button
            type="button"
            tabIndex={-1}
            onClick={() => setRevealed((r) => !r)}
            className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 transition-colors hover:text-indigo-500 dark:text-indigo-400 dark:hover:text-indigo-300"
          >
            {revealed ? (
              <>
                <EyeOff className="h-3.5 w-3.5" /> Hide
              </>
            ) : (
              <>
                <Eye className="h-3.5 w-3.5" /> Show
              </>
            )}
          </button>
        )}
      </div>
      <div className="relative">
        <input
          ref={ref}
          id={inputId}
          name={name}
          type="text"
          value={value}
          onChange={(e) =>
            onChange?.(e.target.value.replace(/\D/g, "").slice(0, length))
          }
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          inputMode="numeric"
          autoComplete={autoComplete}
          data-1p-ignore="true"
          data-lpignore="true"
          autoFocus={autoFocus}
          disabled={disabled}
          required={required}
          maxLength={length}
          aria-label={label}
          className="absolute inset-0 z-10 h-full w-full cursor-text opacity-0"
        />
        <div
          className="pointer-events-none flex gap-1.5 sm:gap-2"
          aria-hidden="true"
        >
          {Array.from({ length }, (_, i) => {
            const filled = i < value.length;
            const isActive = focused && i === active;
            return (
              <span
                key={i}
                className={cx(
                  "flex h-12 flex-1 items-center justify-center rounded-xl border font-mono text-lg font-bold transition-all duration-200",
                  filled
                    ? "border-indigo-400 bg-indigo-50/60 text-indigo-700 shadow-sm shadow-indigo-600/10 dark:border-indigo-400/60 dark:bg-indigo-500/15 dark:text-indigo-300"
                    : "border-slate-200 bg-white text-slate-400 dark:border-white/10 dark:bg-white/5",
                  isActive &&
                    "scale-[1.05] border-indigo-500 ring-4 ring-indigo-500/15 dark:border-indigo-400",
                  error && "border-rose-400 dark:border-rose-500"
                )}
              >
                {filled ? (
                  <span key={hide + value[i]} className="animate-digit-pop">
                    {hide ? "•" : value[i]}
                  </span>
                ) : (
                  isActive && (
                    <span className="h-5 w-0.5 animate-caret-blink rounded-full bg-indigo-500 dark:bg-indigo-400" />
                  )
                )}
              </span>
            );
          })}
        </div>
      </div>
      {error ? (
        <p className="text-xs text-rose-500">{error}</p>
      ) : hint ? (
        <p className="text-xs text-slate-400 dark:text-slate-500">{hint}</p>
      ) : null}
    </div>
  );
}
