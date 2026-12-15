import { useCallback, useState } from "react";

// Branch pre-selection for users with allocated branches: one
// allocated branch is always pre-selected; with several, the branch
// they picked last (persisted per user) is pre-selected and they can
// still switch. Users without allocated branches keep the empty
// "All branches"/"General (no branch)" default.

const storageKey = (userId) => `ma_view_branch_${userId}`;

export function initialBranchPick(user) {
  const allocated = user?.branches ?? [];
  if (allocated.length === 0) return "";
  if (allocated.length === 1) return String(allocated[0].id);
  const stored = localStorage.getItem(storageKey(user.id));
  if (stored && allocated.some((b) => String(b.id) === stored)) {
    return stored;
  }
  return String(allocated[0].id);
}

export function rememberBranchPick(user, branchId) {
  if (!branchId || (user?.branches ?? []).length < 2) return;
  localStorage.setItem(storageKey(user.id), String(branchId));
}

// `const [branch, setBranch] = useBranchPick(user)` — drop-in
// replacement for `useState("")` on a branch <select>; branch picks
// are remembered for the next page/modal.
export function useBranchPick(user) {
  const [branch, setBranchState] = useState(() => initialBranchPick(user));
  const setBranch = useCallback(
    (v) => {
      rememberBranchPick(user, v);
      setBranchState(v);
    },
    [user]
  );
  return [branch, setBranch];
}
