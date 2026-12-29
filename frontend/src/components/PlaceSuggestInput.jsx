import { Loader2, MapPin } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { placeDetails, placePredictions } from "../lib/gmaps";

// Google Places live-search input — same interaction pattern as
// LiveSuggestInput (debounced dropdown, click-away close). Picking a
// prediction resolves its details and reports {address, lat, lng,
// placeId} upward; typed-but-unpicked text stays usable as a free-text
// address. With no API key it's a plain input. `onStatus(status)`
// reports each query's outcome — "ok" (pickable suggestions), "empty"
// (answered, nothing to pick), "down" (Places can't answer at all) —
// so the caller only hard-requires a pinned pick when one can exist.
export default function PlaceSuggestInput({
  apiKey,
  value,
  onChange,
  onPick,
  onStatus,
  placeholder,
  inputCls,
  disabled,
  id,
  required,
}) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState([]);
  const wrapRef = useRef(null);
  const typed = useRef("");

  useEffect(() => {
    const q = value.trim();
    if (!apiKey || !q || disabled || q !== typed.current.trim()) {
      setResults([]);
      setOpen(false);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    const t = setTimeout(async () => {
      try {
        const { status, list } = await placePredictions(apiKey, q);
        if (!cancelled) {
          onStatus?.(status);
          setResults(list);
          setOpen(list.length > 0);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, apiKey, disabled]);

  useEffect(() => {
    const onDoc = (e) => {
      if (!wrapRef.current?.contains(e.target)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);

  const pick = async (p) => {
    setOpen(false);
    setLoading(true);
    try {
      const details = await placeDetails(apiKey, p);
      onPick(
        details ?? {
          placeId: p.place_id,
          address: p.description,
          lat: null,
          lng: null,
        }
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div ref={wrapRef} className="relative">
      <MapPin className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
      <input
        value={value}
        onChange={(e) => {
          typed.current = e.target.value.toUpperCase();
          onChange(e.target.value.toUpperCase());
        }}
        onFocus={() => results.length > 0 && setOpen(true)}
        onKeyDown={(e) => e.key === "Escape" && setOpen(false)}
        placeholder={placeholder}
        autoComplete="off"
        disabled={disabled}
        id={id}
        required={required}
        className={`${inputCls} pl-9`}
      />
      {loading && (
        <Loader2 className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-slate-400" />
      )}
      {open && (
        <ul className="absolute inset-x-0 top-full z-30 mt-1.5 max-h-56 overflow-y-auto rounded-xl border border-slate-200 bg-white py-1 shadow-lg shadow-slate-900/10 scroll-slim dark:border-white/10 dark:bg-[#0d1526]">
          {results.map((p) => (
            <li key={p.place_id}>
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  pick(p);
                }}
                className="flex w-full items-center gap-3 px-3.5 py-2 text-left transition-colors hover:bg-slate-50 dark:hover:bg-white/5"
              >
                <MapPin className="h-4 w-4 shrink-0 text-slate-400" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold">{p.main}</p>
                  {p.secondary && (
                    <p className="truncate text-xs text-slate-400">
                      {p.secondary}
                    </p>
                  )}
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
