import { Clock, LogOut } from "lucide-react";
import { useNavigate } from "react-router-dom";
import Logo from "../components/Logo";
import ThemeToggle from "../components/ThemeToggle";
import { Badge, Button, Card } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { ROLE_LABELS } from "../lib/api";

export default function Pending() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  const handleLogout = () => {
    logout();
    navigate("/");
  };

  const rolePending = user?.status === "APPROVED" && user?.role === "PENDING";

  return (
    <div className="flex min-h-screen flex-col px-4 py-6">
      <div className="mx-auto flex w-full max-w-lg items-center justify-between">
        <Logo />
        <ThemeToggle />
      </div>

      <div className="flex flex-1 items-center justify-center py-10">
        <Card className="w-full max-w-lg animate-fade-up p-8 text-center sm:p-10">
          <div className="relative mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-amber-100 text-amber-600 dark:bg-amber-500/15 dark:text-amber-400">
            <span className="absolute inset-0 animate-pulse-ring rounded-full bg-amber-400/50" />
            <Clock className="relative h-8 w-8" />
          </div>
          <h1 className="mt-5 text-2xl font-bold">
            {rolePending ? "Role allocation pending" : "Account pending approval"}
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-slate-500 dark:text-slate-400">
            {rolePending
              ? "Your account is approved, but an administrator hasn't allocated your role yet. Check back soon."
              : "Your account is waiting for an administrator to approve it and allocate your role."}
          </p>

          {user && (
            <div className="mt-6 rounded-xl bg-slate-50 p-4 text-left text-sm dark:bg-slate-800/60">
              <div className="flex justify-between py-1">
                <span className="text-slate-500 dark:text-slate-400">Name</span>
                <span className="font-medium">{user.full_name}</span>
              </div>
              <div className="flex justify-between py-1">
                <span className="text-slate-500 dark:text-slate-400">Login code</span>
                <span className="font-mono font-medium">{user.login_code}</span>
              </div>
              <div className="flex items-center justify-between py-1">
                <span className="text-slate-500 dark:text-slate-400">Status</span>
                <Badge tone={user.status === "APPROVED" ? "emerald" : "amber"}>
                  {user.status === "APPROVED" ? "Approved" : "Pending Approval"}
                </Badge>
              </div>
              <div className="flex items-center justify-between py-1">
                <span className="text-slate-500 dark:text-slate-400">Role</span>
                <Badge tone="slate">{ROLE_LABELS[user.role]}</Badge>
              </div>
            </div>
          )}

          {user && (
            <Button variant="secondary" className="mt-8 w-full" onClick={handleLogout}>
              <LogOut className="h-4 w-4" /> Log out
            </Button>
          )}
        </Card>
      </div>
    </div>
  );
}
