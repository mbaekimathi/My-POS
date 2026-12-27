import { Loader2, Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { phoneDigits, phoneDraft } from "../lib/phone";

export default function LiveSuggestInput({
  id,
  label,
  hint,
  error,
  value,
  onChange,
  onPick,
  endpoint,
  placeholder,
  inputCls,
  disabled,
  required,
  token,
  pickValue,
  onResults,
  fallback,
  phone,
}) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState([]);
  const wrapRef = useRef(null);
  const pickedName = useRef(null);
  const typed = useRef("");

  // The suggestion query — phone fields match on the local digits so
  // 0712… and +254712… find the same accounts.
  const termOf = (v) => (phone ? phoneDigits(v) : v.trim());

  useEffect(() => {
    const q = value.trim();
    const term = termOf(value);
    if (
      !term ||
      disabled ||
      term === pickedName.current ||
      q !== typed.current.trim()
    ) {
      setResults([]);
      setOpen(false);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    const t = setTimeout(async () => {
      try {
        const data = await api(
          `${endpoint}?q=${encodeURIComponent(term)}`,
          {
            token,
          }
        );
        onResults?.(data);
        if (!cancelled) {
          setResults(data.slice(0, 8));
          setOpen(true);
        }
      } catch {
        // Offline — fall back to the caller's cached suggestions.
        const fb = await fallback?.(term).catch(() => null);
        if (!cancelled) {
          if (fb?.length) {
            setResults(fb.slice(0, 8));
            setOpen(true);
          } else {
            setResults([]);
          }
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, endpoint, disabled, phone]);

  useEffect(() => {
    const onDoc = (e) => {
      if (!wrapRef.current?.contains(e.target)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);

  const pick = (s) => {
    pickedName.current = termOf(pickValue ? pickValue(s) : s.name);
    onPick(s);
    setOpen(false);
  };

  const acceptTyped = () => {
    pickedName.current = termOf(value);
    setOpen(false);
  };

  return (
    <div className="space-y-1.5">
      {label && (
        <label
          htmlFor={id}
          className="block text-sm font-semibold text-slate-700 dark:text-slate-300"
        >
          {label}
          {required && <span className="text-rose-500"> *</span>}
        </label>
      )}
      <div ref={wrapRef} className="relative">
        <input
          id={id}
          type={phone ? "tel" : undefined}
          inputMode={phone ? "tel" : undefined}
          value={value}
          onChange={(e) => {
            pickedName.current = null;
            const v = phone
              ? phoneDraft(e.target.value)
              : e.target.value.toUpperCase();
            typed.current = v;
            onChange(v);
          }}
          onFocus={() => results.length > 0 && setOpen(true)}
          onKeyDown={(e) => e.key === "Escape" && setOpen(false)}
          placeholder={placeholder}
          autoComplete="off"
          disabled={disabled}
          className={inputCls}
        />
        {loading && (
          <Loader2 className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-slate-400" />
        )}
        {open && (
          <ul className="absolute inset-x-0 top-full z-30 mt-1.5 max-h-56 overflow-y-auto rounded-xl border border-slate-200 bg-white py-1 shadow-lg shadow-slate-900/10 scroll-slim dark:border-white/10 dark:bg-[#0d1526]">
            {results.map((s) => (
              <li key={s.id}>
                <button
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    pick(s);
                  }}
                  className="flex w-full items-center gap-3 px-3.5 py-2 text-left transition-colors hover:bg-slate-50 dark:hover:bg-white/5"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold">{s.name}</p>
                    {(s.contact ?? s.phone) && (
                      <p className="truncate text-xs text-slate-400">
                        {s.contact ?? s.phone}
                      </p>
                    )}
                  </div>
                </button>
              </li>
            ))}
            {value.trim() && (
              <li className="border-t border-slate-100 dark:border-white/5">
                <button
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    acceptTyped();
                  }}
                  className="flex w-full items-center gap-2 px-3.5 py-2 text-left text-xs font-semibold text-indigo-600 transition-colors hover:bg-indigo-50 dark:text-indigo-400 dark:hover:bg-indigo-500/10"
                >
                  <Plus className="h-3.5 w-3.5 shrink-0" />
                  Use “{value.trim()}” — a new account will be created
                </button>
              </li>
            )}
          </ul>
        )}
      </div>
      {error ? (
        <p className="text-xs text-rose-500">{error}</p>
      ) : hint ? (
        <p className="text-xs text-slate-400 dark:text-slate-500">{hint}</p>
      ) : null}
    </div>
  );
}
