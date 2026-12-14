import {
  ChartColumn,
  Factory,
  Landmark,
  Store,
  UsersRound,
  Warehouse,
} from "lucide-react";
import { canAccessSection, roleBase } from "./api";

const SECTION_LINKS = [
  { section: "my-branches", icon: Store, label: "My Branches" },
  { section: "hr-management", icon: UsersRound, label: "HR Management" },
  { section: "store-management", icon: Warehouse, label: "Store Management" },
  {
    section: "production-management",
    icon: Factory,
    label: "Production Management",
  },
  { section: "accounts", icon: Landmark, label: "Accounts" },
  { section: "analytics", icon: ChartColumn, label: "Analytics" },
];

/** Top-level section links the user's role may open. */
export function mainNav(user) {
  const base = roleBase(user);
  return SECTION_LINKS.filter(({ section }) =>
    canAccessSection(user, section)
  ).map(({ section, icon, label }) => ({
    icon,
    label,
    to: `${base}/${section}`,
  }));
}
