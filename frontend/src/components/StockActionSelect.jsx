import {
  ArrowLeftRight,
  Check,
  ChevronDown,
  PackageMinus,
  PackagePlus,
  Truck,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { roleBase } from "../lib/api";

const ACTIONS = [
  { slug: "stock-in", label: "Stock In", icon: PackagePlus, tone: "emerald" },
  { slug: "stock-out", label: "Stock Out", icon: PackageMinus, tone: "rose" },
  { slug: "trade", label: "Trade", icon: ArrowLeftRight, tone: "amber" },
  { slug: "transfer", label: "Transfer", icon: Truck, tone: "indigo" },
];

const BUTTON_TONE = {
  emerald:
    "bg-emerald-50 text-emerald-700 ring-emerald-600/20 hover:bg-emerald-100 dark:bg-emerald-500/10 dark:text-emerald-300 dark:ring-emerald-400/25 dark:hover:bg-emerald-500/15",
  rose: "bg-rose-50 text-rose-700 ring-rose-600/20 hover:bg-rose-100 dark:bg-rose-500/10 dark:text-rose-300 dark:ring-rose-400/25 dark:hover:bg-rose-500/15",
  amber:
    "bg-amber-50 text-amber-700 ring-amber-600/20 hover:bg-amber-100 dark:bg-amber-500/10 dark:text-amber-300 dark:ring-amber-400/25 dark:hover:bg-amber-500/15",
  indigo:
    "bg-indigo-50 text-indigo-700 ring-indigo-600/20 hover:bg-indigo-100 dark:bg-indigo-500/10 dark:text-indigo-300 dark:ring-indigo-400/25 dark:hover:bg-indigo-500/15",
  slate:
    "bg-slate-50 text-slate-700 ring-slate-400/20 hover:bg-slate-100 dark:bg-white/5 dark:text-slate-200 dark:ring-white/15 dark:hover:bg-white/10",
};

const ICON_TONE = {
  emerald: "text-emerald-600 dark:text-emerald-400",
  rose: "text-rose-600 dark:text-rose-400",
  amber: "text-amber-600 dark:text-amber-400",
  indigo: "text-indigo-600 dark:text-indigo-400",
};

const ACTIVE_TONE = {
  emerald: "bg-emerald-50 dark:bg-emerald-500/10",
  rose: "bg-rose-50 dark:bg-rose-500/10",
  amber: "bg-amber-50 dark:bg-amber-500/10",
  indigo: "bg-indigo-50 dark:bg-indigo-500/10",
};

// In-page replacement for the stock action sidebar links — a compact
// colour-coded menu listing only the current section's
// stock-in/out/trade/transfer pages. `placeholder` ({icon, label, tone})
// lets pages outside those four (e.g. stock take) show themselves as the
// current value. `actions` overrides the menu entirely — each entry is
// {slug, label, icon, tone, to} and is navigated to verbatim (labels are
// not section-prefixed), for action menus outside store-management.
export default function StockActionSelect({
  value,
  placeholder,
  section = "COUNTER",
  actions,
}) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const base = roleBase(user);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState(null);
  const btnRef = useRef(null);

  const sectionSlug = section === "SHELF" ? "shelf" : "counter";
  const sectionName = section === "SHELF" ? "Shelf" : "Counter";

  const options =
    actions ??
    ACTIONS.map((a) => ({
      ...a,
      slug: `${sectionSlug}-${a.slug}`,
      to: `${base}/store-management/${sectionSlug}-${a.slug}`,
    }));

  const current = options.find((o) => o.slug === value) ?? placeholder;
  const CurrentIcon = current?.icon;
  const tone = current?.tone ?? "slate";
  const currentLabel = current?.slug
    ? actions
      ? current.label
      : `${sectionName} ${current.label}`
    : current?.label;

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    const onKey = (e) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [open]);

  const toggle = () => {
    if (!open && btnRef.current) {
      const r = btnRef.current.getBoundingClientRect();
      setPos({
        top: r.bottom + 6,
        left: Math.min(r.left, Math.max(8, window.innerWidth - 200)),
      });
    }
    setOpen((o) => !o);
  };

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        onClick={toggle}
        className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs font-semibold shadow-sm ring-1 ring-inset transition-colors ${BUTTON_TONE[tone]}`}
      >
        {CurrentIcon && <CurrentIcon className="h-3.5 w-3.5" />}
        {currentLabel ?? "Select"}
        <ChevronDown
          className={`h-3.5 w-3.5 opacity-60 transition-transform ${open ? "rotate-180" : ""}`}
        />
      </button>

      {open &&
        pos &&
        createPortal(
          <>
            <div
              className="fixed inset-0 z-40"
              onClick={() => setOpen(false)}
            />
            <div
              className="fixed z-50 w-44 overflow-hidden rounded-xl border border-slate-200 bg-white py-1 shadow-xl dark:border-white/10 dark:bg-[#0a0f1e]"
              style={{ top: pos.top, left: pos.left }}
            >
              {options.map((a) => {
                const Icon = a.icon;
                const active = a.slug === value;
                return (
                  <button
                    key={a.slug}
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      navigate(a.to);
                    }}
                    className={`flex w-full items-center gap-2.5 px-3 py-1.5 text-left text-xs font-semibold transition-colors ${
                      active
                        ? `${ACTIVE_TONE[a.tone]} ${ICON_TONE[a.tone]}`
                        : "text-slate-600 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-white/5"
                    }`}
                  >
                    <Icon className={`h-3.5 w-3.5 ${ICON_TONE[a.tone]}`} />
                    {a.label}
                    {active && <Check className="ml-auto h-3.5 w-3.5" />}
                  </button>
                );
              })}
            </div>
          </>,
          document.body
        )}
    </>
  );
}
