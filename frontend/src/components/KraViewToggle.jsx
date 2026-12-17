const btnCls = (active) =>
  `rounded-lg px-3 py-1.5 text-xs font-bold transition-all ${
    active
      ? "bg-white text-indigo-600 shadow-sm dark:bg-white/10 dark:text-indigo-300"
      : "text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200"
  }`;

/** Actual data | Generated data — the segmented view switch shared by
 *  every KRA page (driven by `useKraView` / `KRA_VIEW_KEY`). */
export default function KraViewToggle({ view, onChange }) {
  return (
    <div className="flex rounded-xl bg-slate-100 p-1 dark:bg-white/5">
      <button
        type="button"
        onClick={() => onChange("actual")}
        className={btnCls(view === "actual")}
      >
        Actual data
      </button>
      <button
        type="button"
        onClick={() => onChange("sample")}
        className={btnCls(view === "sample")}
      >
        Generated data
      </button>
    </div>
  );
}
