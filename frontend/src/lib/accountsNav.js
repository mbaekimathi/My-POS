import {
  ArrowLeftRight,
  CalendarDays,
  CreditCard,
  HandCoins,
  PiggyBank,
  Receipt,
  ReceiptText,
  Truck,
  Users,
  Vault,
  Wallet,
} from "lucide-react";

export function accountsNav(base) {
  return [
    { icon: Vault, label: "Till", to: `${base}/accounts/till` },
    {
      icon: CalendarDays,
      label: "Reports",
      to: `${base}/accounts/reports`,
    },
    {
      icon: ReceiptText,
      label: "Receipts",
      to: `${base}/accounts/receipts`,
    },
    { icon: Users, label: "Clients", to: `${base}/accounts/clients` },
    { icon: Truck, label: "Suppliers", to: `${base}/accounts/suppliers` },
    {
      icon: ArrowLeftRight,
      label: "Traders",
      to: `${base}/accounts/traders`,
    },
    { icon: CreditCard, label: "Credits", to: `${base}/accounts/credits` },
    { icon: Wallet, label: "Expenses", to: `${base}/accounts/expenses` },
    { icon: Receipt, label: "KRA", to: `${base}/kra` },
  ];
}

export function tillActionsNav({
  onExpense,
  onPrepayment,
  onDrawing,
  locked = false,
}) {
  return [
    {
      icon: Wallet,
      label: "Record Expense",
      onClick: onExpense,
      locked,
    },
    {
      icon: HandCoins,
      label: "Record Prepayment",
      onClick: onPrepayment,
      locked,
    },
    {
      icon: PiggyBank,
      label: "Register Drawing",
      onClick: onDrawing,
      locked,
    },
  ];
}
