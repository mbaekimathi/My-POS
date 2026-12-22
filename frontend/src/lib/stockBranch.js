import { useCallback, useState } from "react";
import { BRANCH_ROLES } from "./api";
import { initialBranchPick, rememberBranchPick } from "./branchPick";

// The stock/catalog scope for store & production pages: "" (or "main")
// is the main-store catalog; a branch id is that branch's own catalog.
// Every branch keeps a fully independent item catalog — the main store
// is the template new branches copy from at registration.
//
// Company roles pick freely (their pick is persisted per user); branch
// roles are confined to allocated branches — the backend enforces the
// same rule, so a stale/foreign pick only ever 403s.

const storageKey = (uid) => `ma_stock_branch_${uid}`;

export function stockBranchToken(user) {
  // The scope this user is currently scoped to — mirrors what
  // useStockBranch state holds, for non-React callers (polled feeds).
  if (!user) return "";
  if (BRANCH_ROLES.has(user.role)) return initialBranchPick(user);
  return localStorage.getItem(storageKey(user.id)) ?? "";
}

export function useStockBranch(user) {
  const isBranchRole = BRANCH_ROLES.has(user?.role);
  const [branch, setBranchState] = useState(() =>
    isBranchRole
      ? initialBranchPick(user)
      : (localStorage.getItem(storageKey(user?.id)) ?? "")
  );
  const setBranch = useCallback(
    (v) => {
      const val = String(v ?? "");
      setBranchState(val);
      if (isBranchRole) rememberBranchPick(user, val);
      else if (user?.id != null) localStorage.setItem(storageKey(user.id), val);
    },
    [user, isBranchRole]
  );
  return [branch, setBranch];
}

// Append ?branch= to an API path. The backend also reads the param on
// writes (POST/PATCH/DELETE), so query-string scoping covers every call.
export function withStockBranch(path, branch) {
  return `${path}${path.includes("?") ? "&" : "?"}branch=${
    branch === "" || branch == null ? "main" : encodeURIComponent(branch)
  }`;
}
