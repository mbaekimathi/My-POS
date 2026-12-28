import {
  CalendarDays,
  ChartColumn,
  CreditCard,
  Gift,
  HandCoins,
  PackageOpen,
  ShoppingCart,
  UsersRound,
  Wallet,
} from "lucide-react";
import { ITEMS_ONLY_ANALYTICS } from "./api";

export function analyticsNav(base, user) {
  // Items-only roles get the single page — their whole analytics
  // section is item analytics.
  if (ITEMS_ONLY_ANALYTICS.has(user?.role)) {
    return [
      { icon: PackageOpen, label: "Items", to: `${base}/analytics/items` },
    ];
  }
  return [
    {
      icon: ChartColumn,
      label: "Analytics",
      to: `${base}/analytics`,
      end: true,
    },
    { icon: ShoppingCart, label: "Sales", to: `${base}/analytics/sales` },
    { icon: HandCoins, label: "Revenue", to: `${base}/analytics/revenue` },
    { icon: CreditCard, label: "Credits", to: `${base}/analytics/credits` },
    { icon: Gift, label: "Gifts", to: `${base}/analytics/gifts` },
    // Branch employees have no expense visibility — the backend books
    // an empty set for them, so the link stays off their sidebar.
    ...(user?.role === "BRANCH_EMPLOYEE"
      ? []
      : [
          {
            icon: Wallet,
            label: "Expenses",
            to: `${base}/analytics/expenses`,
          },
        ]),
    { icon: PackageOpen, label: "Items", to: `${base}/analytics/items` },
    {
      icon: UsersRound,
      label: "Employees",
      to: `${base}/analytics/employees`,
    },
    {
      icon: CalendarDays,
      label: "Day & Time",
      to: `${base}/analytics/time`,
    },
  ];
}
