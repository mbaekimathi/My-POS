import {
  CheckCircle2,
  KeyRound,
  LockKeyhole,
  ShieldCheck,
  Store,
  TrendingUp,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import Logo from "../components/Logo";
import ThemeToggle from "../components/ThemeToggle";
import { Button, Input } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { api, destinationFor } from "../lib/api";

const MODES = [
  { id: "employee", label: "Employee", icon: KeyRound },
  { id: "branch", label: "Branch", icon: Store },
];

const selectCls =
  "w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-medium text-slate-900 shadow-sm transition-all hover:border-slate-300 focus:border-indigo-500 focus:outline-none focus:ring-4 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:hover:border-white/20 dark:focus:border-indigo-400";

export default function Login() {
  const { login } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const [mode, setMode] = useState("employee");
  const [form, setForm] = useState({ login_code: "", password: "" });
  const [branch, setBranch] = useState({ id: "", password: "" });
  const [branches, setBranches] = useState(null);
  const [branchesError, setBranchesError] = useState(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (mode !== "branch" || branches !== null) return;
    let cancelled = false;
    api("/branches/login/", { auth: false })
      .then((list) => !cancelled && setBranches(list))
      .catch((err) => !cancelled && setBranchesError(err.message));
    return () => {
      cancelled = true;
    };
  }, [mode, branches]);

  const set = (k) => (e) =>
    setForm((f) => ({ ...f, [k]: e.target.value.replace(/\D/g, "").slice(0, 6) }));

  const setBranchField = (k) => (e) =>
    setBranch((f) => ({ ...f, [k]: e.target.value }));

  const submit = async (e) => {
    e.preventDefault();
    setLoading(true);
    try {
      const user = await login(form.login_code, form.password);
      const dest = location.state?.from?.pathname ?? destinationFor(user);
      navigate(dest, { replace: true });
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  };

  const submitBranch = async (e) => {
    e.preventDefault();
    setLoading(true);
    try {
      const data = await api("/branches/login/", {
        method: "POST",
        body: { branch: branch.id, password: branch.password },
        auth: false,
      });
      sessionStorage.setItem(`ma_branch_token_${data.branch.id}`, data.token);
      sessionStorage.setItem(
        `ma_branch_info_${data.branch.id}`,
        JSON.stringify(data.branch)
      );
      navigate(`/branch/${data.branch.id}`, { replace: true });
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen">
      {/* Brand panel — desktop */}
      <div className="relative hidden w-1/2 flex-col justify-between overflow-hidden bg-slate-950 p-12 text-white lg:flex">
        <div className="pointer-events-none absolute inset-0">
          <div className="absolute inset-0 bg-gradient-to-br from-indigo-950/80 via-slate-950 to-violet-950/80" />
          <div className="absolute inset-0 bg-dots opacity-25" />
          <div className="absolute -right-24 -top-24 h-96 w-96 animate-drift rounded-full bg-indigo-500/25 blur-3xl" />
          <div className="absolute -bottom-32 -left-16 h-96 w-96 animate-drift-slow rounded-full bg-fuchsia-500/20 blur-3xl" />
        </div>

        <Logo dark />

        <div className="relative">
          <h2 className="max-w-md font-display text-3xl font-bold leading-tight xl:text-4xl">
            Your books, balanced and{" "}
            <span className="text-gradient">always within reach</span>.
          </h2>
          <ul className="mt-8 space-y-4 text-slate-300">
            {[
              "Secure 6-digit code sign-in",
              "Role-based dashboards for your team",
              "Real-time ledger & reports",
            ].map((t) => (
              <li key={t} className="flex items-center gap-3 text-sm">
                <ShieldCheck className="h-5 w-5 shrink-0 text-emerald-400" />
                {t}
              </li>
            ))}
          </ul>

          {/* Floating glass stat chips */}
          <div className="mt-12 flex flex-wrap gap-3">
            <div className="flex animate-float items-center gap-2.5 rounded-2xl border border-white/10 bg-white/5 px-4 py-3 backdrop-blur-md">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-emerald-500 to-teal-600">
                <TrendingUp className="h-4 w-4" />
              </span>
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">This month</p>
                <p className="font-display text-sm font-bold text-emerald-400">+18.2% net</p>
              </div>
            </div>
            <div className="flex animate-float-slow items-center gap-2.5 rounded-2xl border border-white/10 bg-white/5 px-4 py-3 backdrop-blur-md">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-indigo-500 to-violet-600">
                <CheckCircle2 className="h-4 w-4" />
              </span>
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Ledger</p>
                <p className="font-display text-sm font-bold">Fully synced</p>
              </div>
            </div>
          </div>
        </div>

        <p className="relative text-sm text-slate-500">
          © {new Date().getFullYear()} My Accountant
        </p>
      </div>

      {/* Form */}
      <div className="relative flex flex-1 flex-col px-4 py-6 sm:px-10">
        <div className="pointer-events-none absolute inset-0 -z-10 bg-grid opacity-60 [mask-image:radial-gradient(ellipse_70%_60%_at_50%_0%,black,transparent)] lg:hidden" />
        <div className="flex items-center justify-between">
          <span className="lg:hidden"><Logo /></span>
          <span className="hidden lg:block" />
          <ThemeToggle />
        </div>

        <div className="mx-auto flex w-full max-w-md flex-1 animate-fade-up flex-col justify-center py-10">
          <div className="mb-8">
            <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-500 to-violet-600 text-white shadow-lg shadow-indigo-600/30">
              {mode === "employee" ? (
                <LockKeyhole className="h-6 w-6" />
              ) : (
                <Store className="h-6 w-6" />
              )}
            </div>
            <h1 className="font-display text-2xl font-bold tracking-tight sm:text-3xl">
              Welcome back
            </h1>
            <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
              {mode === "employee"
                ? "Sign in with your 6-digit code and password."
                : "Sign in to a branch point of sale."}
            </p>
          </div>

          {/* Mode tabs */}
          <div className="mb-6 flex rounded-xl bg-slate-100 p-1 dark:bg-white/5">
            {MODES.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => setMode(id)}
                className={`flex flex-1 items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold transition-all ${
                  mode === id
                    ? "bg-white text-slate-900 shadow-sm dark:bg-white/10 dark:text-white"
                    : "text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200"
                }`}
              >
                <Icon className="h-4 w-4" />
                {label}
              </button>
            ))}
          </div>

          {mode === "employee" ? (
            <form onSubmit={submit} className="space-y-5">
              <Input
                label="6-digit login code"
                name="login_code"
                placeholder="e.g. 123456"
                inputMode="numeric"
                autoComplete="username"
                maxLength={6}
                required
                value={form.login_code}
                onChange={set("login_code")}
                className="tracking-[0.3em] font-mono"
              />
              <Input
                label="6-digit password"
                name="password"
                type="password"
                placeholder="••••••"
                inputMode="numeric"
                autoComplete="current-password"
                maxLength={6}
                required
                value={form.password}
                onChange={set("password")}
                className="tracking-[0.3em] font-mono"
              />
              <Button type="submit" size="lg" loading={loading} className="w-full">
                Sign in
              </Button>
            </form>
          ) : (
            <form onSubmit={submitBranch} className="space-y-5">
              <div className="space-y-1.5">
                <label
                  htmlFor="branch_id"
                  className="block text-sm font-semibold text-slate-700 dark:text-slate-300"
                >
                  Branch
                </label>
                <select
                  id="branch_id"
                  name="branch_id"
                  required
                  value={branch.id}
                  onChange={setBranchField("id")}
                  disabled={branches === null}
                  className={selectCls}
                >
                  <option value="" disabled>
                    {branches === null
                      ? branchesError ?? "Loading branches…"
                      : branches.length === 0
                        ? "No branches registered"
                        : "Select a branch"}
                  </option>
                  {(branches ?? []).map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name} — {b.location}
                    </option>
                  ))}
                </select>
              </div>
              <Input
                label="Branch password"
                name="branch_password"
                type="password"
                placeholder="••••••"
                autoComplete="current-password"
                required
                value={branch.password}
                onChange={setBranchField("password")}
              />
              <Button type="submit" size="lg" loading={loading} className="w-full">
                <Store className="h-4 w-4" />
                Open branch POS
              </Button>
            </form>
          )}

          {mode === "employee" && (
            <p className="mt-8 text-center text-sm text-slate-500 dark:text-slate-400">
              Don&apos;t have an account?{" "}
              <Link to="/signup" className="font-semibold text-indigo-600 hover:underline dark:text-indigo-400">
                Sign up
              </Link>
            </p>
          )}
          <p className="mt-3 text-center text-sm">
            <Link to="/" className="text-slate-400 transition-colors hover:text-slate-600 dark:hover:text-slate-300">
              ← Back to home
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
