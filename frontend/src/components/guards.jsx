import { Navigate, Outlet, useLocation, useParams } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import {
  canAccessSection,
  destinationFor,
  ITEMS_ONLY_ANALYTICS,
  ROLE_SLUGS,
  ROLE_SLUG_SET,
} from "../lib/api";
import { featureRedirect, useFeatureSections } from "../lib/sections";
import { FullPageLoader } from "./ui";

export function RequireAuth({ children }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <FullPageLoader />;
  if (!user) return <Navigate to="/login" state={{ from: location }} replace />;
  return children;
}

export function RoleSection() {
  const { user, loading } = useAuth();
  const { role } = useParams();
  const location = useLocation();
  const feats = useFeatureSections();
  if (loading) return <FullPageLoader />;
  if (!user) return <Navigate to="/login" state={{ from: location }} replace />;
  const slug = ROLE_SLUGS[user.role];
  if (user.status !== "APPROVED" || !slug) {
    return <Navigate to="/pending" replace />;
  }
  if (role !== slug) {
    const rest = ROLE_SLUG_SET.has(role)
      ? location.pathname.replace(/^\/[^/]+/, "")
      : location.pathname;
    return <Navigate to={`/${slug}${rest}${location.search}`} replace />;
  }
  // Branch roles may only open the sections their role allows.
  const section = location.pathname
    .replace(/^\/[^/]+\/?/, "")
    .split("/")[0];
  if (section && !canAccessSection(user, section)) {
    return <Navigate to={`/${slug}/dashboard`} replace />;
  }
  // Items-only analytics roles — every analytics URL lands on the
  // items page.
  const sub = location.pathname.replace(/^\/[^/]+\/?/, "").split("/")[1];
  if (
    section === "analytics" &&
    ITEMS_ONLY_ANALYTICS.has(user.role) &&
    sub !== "items"
  ) {
    return <Navigate to={`/${slug}/analytics/items`} replace />;
  }
  // Company-level switches — a disabled section or sublink bounces to
  // the nearest enabled parent page (or the dashboard).
  const to = featureRedirect(location.pathname, feats, `/${slug}`);
  if (to) return <Navigate to={to} replace />;
  return <Outlet />;
}

export function GuestOnly({ children }) {
  const { user, loading } = useAuth();
  if (loading) return <FullPageLoader />;
  if (user) return <Navigate to={destinationFor(user)} replace />;
  return children;
}
