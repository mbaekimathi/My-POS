import {
  Bike,
  ChartColumn,
  CheckCircle2,
  Factory,
  Landmark,
  Store,
  UsersRound,
  Warehouse,
} from "lucide-react";
import { canAccessSection, roleBase } from "./api";

const SECTION_LINKS = [
  { section: "my-branches", icon: Store, label: "My Branches" },
  { section: "deliveries", icon: Bike, label: "Deliveries" },
  { section: "hr-management", icon: UsersRound, label: "HR Management" },
  { section: "store-management", icon: Warehouse, label: "Store Management" },
  {
    section: "production-management",
    icon: Factory,
    label: "Production Management",
  },
  { section: "accounts", icon: Landmark, label: "Accounts" },
  { section: "analytics", icon: ChartColumn, label: "Analytics" },
  // `roles` pins a link to specific roles — non-branch roles would
  // otherwise see it too (canAccessSection is unrestricted for them).
  {
    section: "delivered",
    icon: CheckCircle2,
    label: "Delivered",
    roles: ["BRANCH_RIDER"],
  },
];

/** Top-level section links the user's role may open. */
export function mainNav(user) {
  const base = roleBase(user);
  return SECTION_LINKS.filter(
    ({ section, roles }) =>
      (!roles || roles.includes(user?.role)) &&
      canAccessSection(user, section)
  ).map(({ section, icon, label }) => ({
    icon,
    label,
    to: `${base}/${section}`,
  }));
}
