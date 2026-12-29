import {
  Bike,
  ChartColumn,
  CheckCircle2,
  Factory,
  Landmark,
  MessagesSquare,
  Store,
  UsersRound,
  Warehouse,
} from "lucide-react";
import {
  canAccessSection,
  ITEMS_ONLY_ANALYTICS,
  roleBase,
} from "./api";
import { featureEnabled } from "./sections";

const SECTION_LINKS = [
  { section: "my-branches", icon: Store, label: "My Branches", feat: "my_branches" },
  { section: "deliveries", icon: Bike, label: "Deliveries", feat: "deliveries" },
  {
    section: "hr-management",
    icon: UsersRound,
    label: "HR Management",
    feat: "hr_management",
  },
  {
    section: "store-management",
    icon: Warehouse,
    label: "Store Management",
    feat: "store_management",
  },
  {
    section: "production-management",
    icon: Factory,
    label: "Production Management",
    feat: "production_management",
  },
  { section: "accounts", icon: Landmark, label: "Accounts", feat: "accounts" },
  {
    section: "analytics",
    icon: ChartColumn,
    label: "Analytics",
    feat: "analytics",
  },
  // Communications (SMS log) — pinned to the roles IsAdminOrItSupport
  // admits backend-side; `roles` keeps the link off every other sidebar.
  // Comm. Settings lives on the section nav (commsNav), not here.
  {
    section: "communications",
    icon: MessagesSquare,
    label: "Communications",
    roles: ["ADMIN", "IT_SUPPORT"],
  },
  // `roles` pins a link to specific roles — non-branch roles would
  // otherwise see it too (canAccessSection is unrestricted for them).
  {
    section: "delivered",
    icon: CheckCircle2,
    label: "Delivered",
    roles: ["BRANCH_RIDER"],
  },
];

/** Top-level section links the user's role may open — `feats` is the
 * company sections map from useFeatureSections() (all-on when omitted). */
export function mainNav(user, feats) {
  const base = roleBase(user);
  return SECTION_LINKS.filter(
    ({ section, roles, feat }) =>
      (!roles || roles.includes(user?.role)) &&
      canAccessSection(user, section) &&
      featureEnabled(feats, feat)
  ).map(({ section, icon, label }) => ({
    icon,
    label,
    // Items-only roles land straight on the items page.
    to:
      section === "analytics" && ITEMS_ONLY_ANALYTICS.has(user?.role)
        ? `${base}/analytics/items`
        : `${base}/${section}`,
  }));
}
