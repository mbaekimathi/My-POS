import { Navigate } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";
import { destinationFor } from "../../lib/api";

export default function DashboardRedirect() {
  const { user } = useAuth();
  return <Navigate to={destinationFor(user)} replace />;
}
