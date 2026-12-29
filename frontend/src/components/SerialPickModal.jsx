import { ScanBarcode, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Badge, Button, Card } from "./ui";

const inputCls =
  "w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 shadow-sm transition-all hover:border-slate-300 focus:border-indigo-500 focus:outline-none focus:ring-4 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:hover:border-white/20 dark:focus:border-indigo-400 uppercase";

/* Lists the serial numbers scanned for the activity being recorded —
   the picked list is the movement's quantity and belongs to the
   caller; this modal only edits that list (no stock writes). */
export default function SerialPickModal({
  item,
  open,
  mode = "in", // "in" registers new serials; "out" picks existing ones
  title,
  serials,
  onChange,
  onClose,
  zClass = "z-50",
  poolLabel = "In stock — tap to add",
  invalidSerialMsg = null,
}) {
  const [serialInput, setSerialInput] = useState("");
  const [formError, setFormError] = useState(null);
  const inputRef = useRef(null);
  const listRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    setSerialInput("");
    setFormError(null);
  }, [open, item]);

  // Keep the newest scanned serial visible as the list grows.
  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [serials?.length]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open || !item) return null;

  const available = item.available_serials ?? item.serials ?? [];
  const rest = available.filter((s) => !serials.includes(s));

  const addSerials = () => {
    const parts = serialInput
      .split(/[\n,]/)
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);
    if (!parts.length) return;
    /* After every add the input clears AND takes focus back — scanners
       fire continuously, so the next serial lands without a click. */
    const fail = (msg) => {
      setFormError(msg);
      inputRef.current?.focus();
    };
    const dupeIn = parts.find((s, i) => parts.indexOf(s) !== i);
    if (dupeIn) {
      fail(`"${dupeIn}" was entered twice.`);
      return;
    }
    if (mode === "in") {
      const dupe = parts.find(
        (s) => serials.includes(s) || (item.serials ?? []).includes(s)
      );
      if (dupe) {
        fail(
          serials.includes(dupe)
            ? `"${dupe}" is already in the list.`
            : `"${dupe}" is already in stock on ${item.name}.`
        );
        return;
      }
      onChange([...serials, ...parts]);
    } else {
      const bad = parts.find((s) => !available.includes(s));
      if (bad) {
        fail(
          invalidSerialMsg?.(bad) ??
            `"${bad}" is not available on ${item.name}.`
        );
        return;
      }
      const next = [...serials];
      for (const s of parts) {
        const i = next.indexOf(s);
        if (i >= 0) next.splice(i, 1);
        else next.push(s);
      }
      onChange(next);
    }
    setFormError(null);
    setSerialInput("");
    inputRef.current?.focus();
  };

  const removeSerial = (s) =>
    onChange(serials.filter((x) => x !== s));

  return createPortal(
    <div
      className={`fixed inset-x-0 top-0 ${zClass} flex h-dvh items-center justify-center p-4`}
    >
      <div
        className="absolute inset-0 bg-slate-950/50 backdrop-blur-sm"
        onClick={onClose}
      />
      <div className="scroll-slim relative max-h-[90dvh] w-full max-w-lg animate-menu-pop overflow-y-auto">
        <Card>
          <div className="flex items-center justify-between border-b border-slate-200/80 px-5 py-4 dark:border-white/5">
            <div className="flex items-center gap-2.5">
              <ScanBarcode className="h-4.5 w-4.5 text-indigo-600 dark:text-indigo-400" />
              <h3 className="font-display font-semibold">Serial numbers</h3>
              <Badge tone="indigo" className="uppercase">
                {title ?? item.section}
              </Badge>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-white/10"
              aria-label="Close"
            >
              <X className="h-4.5 w-4.5" />
            </button>
          </div>

          <div className="space-y-4 p-5">
            <div>
              <p className="truncate text-sm font-semibold">{item.name}</p>
              <p className="text-xs text-slate-400">
                {item.category?.name ?? "UNCATEGORIZED"} ·{" "}
                {item.unit_of_measure}
              </p>
            </div>

            <div className="space-y-1.5">
              <div className="flex gap-2">
                <input
                  ref={inputRef}
                  value={serialInput}
                  onChange={(e) =>
                    setSerialInput(e.target.value.toUpperCase())
                  }
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addSerials();
                    }
                  }}
                  placeholder="SCAN OR TYPE A SERIAL NUMBER"
                  autoComplete="off"
                  autoFocus
                  className={inputCls}
                />
                <Button
                  type="button"
                  variant="secondary"
                  className="shrink-0"
                  onClick={addSerials}
                >
                  Add
                </Button>
              </div>
              {formError ? (
                <p className="text-xs text-rose-500">{formError}</p>
              ) : (
                <p className="text-xs text-slate-400 dark:text-slate-500">
                  Separate multiple serials with commas.
                </p>
              )}
            </div>

            {serials.length > 0 && (
              <>
                <div
                  ref={listRef}
                  className="scroll-slim max-h-44 space-y-1 overflow-y-auto rounded-xl border border-slate-200 p-2 dark:border-white/10"
                >
                  {serials.map((s, i) => (
                    <div
                      key={s}
                      className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-1.5 dark:bg-white/5"
                    >
                      <span className="truncate font-mono text-xs font-semibold tracking-wide">
                        {i + 1}. {s}
                      </span>
                      <button
                        type="button"
                        onClick={() => removeSerial(s)}
                        aria-label={`Remove ${s}`}
                        className="rounded-md p-1 text-slate-400 hover:bg-slate-200 hover:text-slate-600 dark:hover:bg-white/10"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => onChange([])}
                    className="text-[11px] font-semibold text-rose-500 hover:underline"
                  >
                    Clear the list
                  </button>
                </div>
              </>
            )}

            {mode !== "in" && rest.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-[11px] font-bold uppercase tracking-wide text-slate-400">
                  {poolLabel}
                </p>
                <div className="scroll-slim flex max-h-28 flex-wrap gap-1.5 overflow-y-auto">
                  {rest.map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => onChange([...serials, s])}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 font-mono text-[11px] font-semibold text-slate-400 transition-colors hover:border-indigo-300 hover:text-indigo-600 dark:border-white/10 dark:hover:border-indigo-400/40"
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <p className="text-xs font-medium text-amber-600 dark:text-amber-400">
              Quantity: {serials.length}
            </p>

            <Button type="button" className="w-full" onClick={onClose}>
              Done
            </Button>
          </div>
        </Card>
      </div>
    </div>,
    document.body
  );
}
