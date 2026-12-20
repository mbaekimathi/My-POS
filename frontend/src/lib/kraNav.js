import {
  HandCoins,
  PlugZap,
  Receipt,
  ReceiptText,
  ShoppingCart,
  SlidersHorizontal,
  UsersRound,
  Wallet,
} from "lucide-react";
import { roleBase } from "./api";

// Roles allowed to call GET /api/admin/users/ — mirrors
// IsAdminItSupportOrBranchManager in backend/accounts/permissions.py.
const EMPLOYEE_LIST_ROLES = new Set([
  "ADMIN",
  "IT_SUPPORT",
  "BRANCH_MANAGER",
]);

export function kraNav(user) {
  const base = roleBase(user);
  return [
    { icon: Receipt, label: "KRA", to: `${base}/kra`, end: true },
    { icon: ShoppingCart, label: "Sales", to: `${base}/kra/sales` },
    { icon: HandCoins, label: "Revenue", to: `${base}/kra/revenue` },
    {
      icon: ReceiptText,
      label: "Receipts",
      to: `${base}/kra/receipts`,
    },
    { icon: Wallet, label: "Expenses", to: `${base}/kra/expenses` },
    ...(EMPLOYEE_LIST_ROLES.has(user?.role)
      ? [
          {
            icon: UsersRound,
            label: "Employees",
            to: `${base}/kra/employees`,
          },
        ]
      : []),
    { icon: PlugZap, label: "eTIMS API", to: `${base}/kra/settings` },
    {
      icon: SlidersHorizontal,
      label: "KRA Data Setting",
      to: `${base}/kra/data-settings`,
    },
  ];
}
