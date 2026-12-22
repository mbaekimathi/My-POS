import { Building2, Store } from "lucide-react";
import { useEffect, useState } from "react";
import { useAuth } from "../context/AuthContext";
import { api, BRANCH_ROLES } from "../lib/api";
import { stockBranchToken, useStockBranch } from "../lib/stockBranch";

// Catalog-scope picker for store & production pages — "Main store" is
// the company catalog, each branch keeps its own. Branch roles can
// only see their allocated branches (the list endpoint already scopes
// it), so the control collapses to a label when there's one choice.
export default function StockBranchPicker({
  branch,
  onChange,
  className = "",
}) {
  const { user } = useAuth();
  const isBranchRole = BRANCH_ROLES.has(user?.role);
  const [branches, setBranches] = useState(null);

  useEffect(() => {
    let live = true;
    api("/branches/")
      .then((rows) => live && setBranches(rows))
      .catch(() => live && setBranches([]));
    return () => {
      live = false;
    };
  }, []);

  if (branches === null) return null;

  // Single fixed scope — show it as a label, not a picker.
  if (isBranchRole && branches.length <= 1) {
    return (
      <span
        className={`inline-flex items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-600 dark:border-indigo-500/25 dark:bg-indigo-500/10 dark:text-indigo-300 ${className}`}
      >
        <Store className="h-3.5 w-3.5" />
        {branches[0]?.name ?? "Your branch"}
      </span>
    );
  }

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white py-1.5 pl-2.5 pr-2 shadow-sm dark:border-white/10 dark:bg-white/5 ${className}`}
    >
      {branch ? (
        <Store className="h-3.5 w-3.5 shrink-0 text-indigo-500" />
      ) : (
        <Building2 className="h-3.5 w-3.5 shrink-0 text-indigo-500" />
      )}
      <select
        value={branch}
        onChange={(e) => onChange(e.target.value)}
        className="appearance-none bg-transparent pr-4 text-xs font-semibold text-slate-600 focus:outline-none dark:text-slate-300"
        aria-label="Stock catalog"
      >
        {!isBranchRole && <option value="">Main store</option>}
        {branches.map((b) => (
          <option key={b.id} value={b.id}>
            {b.name}
          </option>
        ))}
      </select>
    </span>
  );
}

// Convenience wrapper — own the scope state when a page just needs
// "the picker + a token to append to API calls".
export function StockBranchScope({ children }) {
  const { user } = useAuth();
  const [branch, setBranch] = useStockBranch(user);
  return children({ branch, setBranch });
}

export { stockBranchToken, useStockBranch };
