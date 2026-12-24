// The payroll portal is gated behind a 6-digit staff code — once
// /payroll/verify-code/ accepts it, the unlock is remembered for the
// rest of the tab session so portal pages don't re-prompt.
const UNLOCK_KEY = "ma_payroll_unlocked";

export const isPayrollUnlocked = () =>
  sessionStorage.getItem(UNLOCK_KEY) === "1";

export const markPayrollUnlocked = () =>
  sessionStorage.setItem(UNLOCK_KEY, "1");
