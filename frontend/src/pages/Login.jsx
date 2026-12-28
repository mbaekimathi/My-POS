import {
  ArrowRight,
  ChevronDown,
  CloudOff,
  KeyRound,
  ShieldCheck,
  Store,
  UserRound,
  UserRoundPlus,
} from "lucide-react";
import { useEffect, useState } from "react";
import authBrand from "../assets/auth-brand.webp";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import AuthBrandPanel from "../components/AuthBrandPanel";
import CodeInput from "../components/CodeInput";
import Logo from "../components/Logo";
import ThemeToggle from "../components/ThemeToggle";
import { Button, Card } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { api, destinationFor, ROLE_LABELS } from "../lib/api";
import { offlineBranches } from "../lib/offline";

const MODES = [
  { id: "employee", label: "Employee", icon: KeyRound },
  { id: "branch", label: "Branch", icon: Store },
];

const MODE_META = {
  employee: {
    title: "Welcome back",
    sub: "Sign in with your 6-digit code and password.",
  },
  branch: {
    title: "Branch sign in",
    sub: "Sign in to a branch point of sale.",
  },
};

const LAST_BRANCH_KEY = "ma_last_branch";

const selectCls =
  "w-full appearance-none rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 pr-10 text-sm font-medium text-slate-900 shadow-sm transition-all hover:border-slate-300 focus:border-indigo-500 focus:outline-none focus:ring-4 focus:ring-indigo-500/15 disabled:opacity-60 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:hover:border-white/20 dark:focus:border-indigo-400";

function SheenButton({ loading, children, ...props }) {
  return (
    <Button
      type="submit"
      size="lg"
      loading={loading}
      className="group relative w-full overflow-hidden"
      {...props}
    >
      <span className="pointer-events-none absolute inset-y-0 left-0 w-1/3 animate-sheen bg-gradient-to-r from-transparent via-white/30 to-transparent" />
      {children}
      <ArrowRight className="h-4 w-4 transition-transform duration-300 group-hover:translate-x-1" />
    </Button>
  );
}

export default function Login() {
  const { login, user, acceptSession } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const [mode, setMode] = useState("employee");
  const [form, setForm] = useState({ login_code: "", password: "" });
  const [branch, setBranch] = useState({ id: "", password: "" });
  const [branches, setBranches] = useState(null);
  const [branchesError, setBranchesError] = useState(null);
  const [offlineList, setOfflineList] = useState([]);
  const [loading, setLoading] = useState(false);
  const [shake, setShake] = useState(0);

  // Branch → employee switch: the "Employee Login" link on a signed-in
  // till lands here with ?from_branch=<id>. An employee allocated to
  // that branch switches to their dashboard with just their 6-digit
  // code — no password.
  const switchBranch = searchParams.get("from_branch") || "";
  const switchToken = switchBranch
    ? sessionStorage.getItem(`ma_branch_token_${switchBranch}`)
    : null;
  const switchInfo = (() => {
    if (!switchBranch) return null;
    try {
      return JSON.parse(
        sessionStorage.getItem(`ma_branch_info_${switchBranch}`) ??
          "null"
      );
    } catch {
      return null;
    }
  })();
  const switching = Boolean(switchBranch && switchToken);
  const [switchCode, setSwitchCode] = useState("");
  const [switchError, setSwitchError] = useState(null);

  useEffect(() => {
    if (mode !== "branch" || branches !== null) return;
    let cancelled = false;
    api("/branches/login/", { auth: false })
      .then((list) => {
        if (cancelled) return;
        setBranches(list);
        const last = localStorage.getItem(LAST_BRANCH_KEY);
        if (last && list.some((b) => String(b.id) === last))
          setBranch((f) => (f.id ? f : { ...f, id: last }));
      })
      .catch((err) => !cancelled && setBranchesError(err.message));
    return () => {
      cancelled = true;
    };
  }, [mode, branches]);

  // When the branch list can't be fetched (offline), offer the tills
  // whose data is cached on this device — they can run in offline mode.
  useEffect(() => {
    if (!branchesError) return;
    offlineBranches().then(setOfflineList).catch(() => {});
  }, [branchesError]);

  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));

  const setBranchField = (k) => (e) => {
    if (k === "id") localStorage.setItem(LAST_BRANCH_KEY, e.target.value);
    setBranch((f) => ({ ...f, [k]: e.target.value }));
  };

  const submit = async (e) => {
    e.preventDefault();
    setLoading(true);
    try {
      const user = await login(form.login_code, form.password);
      const dest = location.state?.from?.pathname ?? destinationFor(user);
      navigate(dest, { replace: true });
    } catch (err) {
      toast.error(err.message);
      setShake((n) => n + 1);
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
      localStorage.setItem(LAST_BRANCH_KEY, String(data.branch.id));
      sessionStorage.setItem(`ma_branch_token_${data.branch.id}`, data.token);
      sessionStorage.setItem(
        `ma_branch_info_${data.branch.id}`,
        JSON.stringify(data.branch)
      );
      navigate(`/branch/${data.branch.id}`, { replace: true });
    } catch (err) {
      toast.error(err.message);
      setShake((n) => n + 1);
    } finally {
      setLoading(false);
    }
  };

  const submitSwitch = async (e) => {
    e.preventDefault();
    setSwitchError(null);
    setLoading(true);
    try {
      const data = await api(
        `/branches/${switchBranch}/employee-login/`,
        {
          method: "POST",
          body: { login_code: switchCode },
          token: switchToken,
        }
      );
      const u = acceptSession(data);
      navigate(destinationFor(u), { replace: true });
    } catch (err) {
      const msg = err.data?.login_code?.[0] ?? err.message;
      setSwitchError(msg);
      toast.error(msg);
      setShake((n) => n + 1);
    } finally {
      setLoading(false);
    }
  };

  const meta = switching
    ? {
        title: "Employee login",
        sub: "Switch from the branch POS to your dashboard.",
      }
    : MODE_META[mode];

  return (
    <div className="flex min-h-screen">
      {/* Brand panel — desktop */}
      <AuthBrandPanel image={authBrand}>
        <h2 className="max-w-md animate-fade-up font-display text-3xl font-bold leading-tight [animation-delay:80ms] xl:text-4xl">
          Your books, balanced and{" "}
          <span className="text-gradient">always within reach</span>.
        </h2>
        <ul className="mt-8 space-y-4 text-slate-300">
          {[
            "Secure 6-digit code sign-in",
            "Role-based dashboards for your team",
            "Real-time ledger & reports",
          ].map((t, i) => (
            <li
              key={t}
              className="flex animate-fade-up items-center gap-3 text-sm"
              style={{ animationDelay: `${160 + i * 90}ms` }}
            >
              <ShieldCheck className="h-5 w-5 shrink-0 text-emerald-400" />
              {t}
            </li>
          ))}
        </ul>
      </AuthBrandPanel>

      {/* Form */}
      <div className="relative flex flex-1 flex-col px-4 py-6 sm:px-10">
        <div className="pointer-events-none absolute inset-0 -z-10">
          <div className="absolute inset-0 bg-grid opacity-60 [mask-image:radial-gradient(ellipse_70%_60%_at_50%_0%,black,transparent)] lg:hidden" />
          <div className="absolute -top-20 right-[15%] h-64 w-64 animate-drift rounded-full bg-indigo-400/15 blur-3xl lg:hidden dark:bg-indigo-500/10" />
        </div>
        <div className="flex items-center justify-between">
          <span className="lg:hidden"><Logo /></span>
          <span className="hidden lg:block" />
          <ThemeToggle />
        </div>

        <div className="mx-auto flex w-full max-w-md flex-1 animate-fade-up flex-col justify-center py-10">
          <Card className="p-6 shadow-xl shadow-slate-900/[0.06] sm:p-8 dark:shadow-none">
          <div className="mb-8">
            <div className="relative mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-500 to-violet-600 text-white shadow-lg shadow-indigo-600/30">
              <span className="absolute inset-0 animate-pulse-ring rounded-2xl bg-violet-500/40" />
              <span key={mode} className="relative animate-icon-swap">
                {mode === "employee" ? (
                  <KeyRound className="h-6 w-6 animate-icon-sway" />
                ) : (
                  <Store className="h-6 w-6" />
                )}
              </span>
            </div>
            <h1 className="font-display text-2xl font-bold tracking-tight sm:text-3xl">
              {meta.title}
            </h1>
            <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
              {meta.sub}
            </p>
          </div>

          {switching ? (
            <div
              key={`switch-${shake}`}
              className={shake ? "animate-shake" : ""}
            >
              <form onSubmit={submitSwitch} className="space-y-5">
                <p className="rounded-xl bg-indigo-50 px-3.5 py-2.5 text-xs font-medium text-indigo-700 ring-1 ring-inset ring-indigo-600/15 dark:bg-indigo-500/10 dark:text-indigo-300 dark:ring-indigo-400/20">
                  Switching from{" "}
                  <span className="font-bold">
                    {switchInfo?.name ?? "the branch POS"}
                  </span>
                  . Enter your 6-digit code — no password needed if
                  you&apos;re allocated to this branch.
                </p>
                <CodeInput
                  label="6-digit login code"
                  name="switch_code"
                  autoComplete="off"
                  autoFocus
                  required
                  value={switchCode}
                  onChange={setSwitchCode}
                  error={switchError}
                />
                <SheenButton loading={loading}>
                  <UserRound className="h-4 w-4" />
                  Switch to my dashboard
                </SheenButton>
                <button
                  type="button"
                  onClick={() => setSearchParams({})}
                  className="flex w-full items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-semibold text-slate-600 transition-colors hover:border-indigo-300 hover:text-indigo-600 dark:border-white/10 dark:bg-white/5 dark:text-slate-300 dark:hover:border-indigo-400/50 dark:hover:text-indigo-300"
                >
                  <KeyRound className="h-4 w-4" />
                  Sign in with password instead
                </button>
              </form>
            </div>
          ) : (
          <>
          {/* Mode tabs — sliding pill */}
          <div className="relative mb-6 flex rounded-xl bg-slate-100 p-1 dark:bg-white/5">
            <span
              className="absolute inset-y-1 left-1 w-[calc(50%-0.25rem)] rounded-lg bg-white shadow-sm transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] dark:bg-white/10"
              style={{
                transform:
                  mode === "employee" ? "translateX(0)" : "translateX(100%)",
              }}
            />
            {MODES.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => setMode(id)}
                className={`relative z-10 flex flex-1 items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold transition-colors duration-300 ${
                  mode === id
                    ? "text-slate-900 dark:text-white"
                    : "text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200"
                }`}
              >
                <Icon
                  className={`h-4 w-4 transition-transform duration-300 ${
                    mode === id ? "scale-110" : ""
                  }`}
                />
                {label}
              </button>
            ))}
          </div>

          <div key={`${mode}-${shake}`} className={shake ? "animate-shake" : ""}>
            {mode === "employee" ? (
              <form onSubmit={submit} className="space-y-5">
                <CodeInput
                  label="6-digit login code"
                  name="login_code"
                  autoComplete="off"
                  autoFocus
                  required
                  value={form.login_code}
                  onChange={set("login_code")}
                />
                <CodeInput
                  label="6-digit password"
                  name="password"
                  masked
                  autoComplete="off"
                  required
                  value={form.password}
                  onChange={set("password")}
                />
                <SheenButton loading={loading}>Sign in</SheenButton>
                {user && (
                  <button
                    type="button"
                    onClick={() =>
                      navigate(
                        location.state?.from?.pathname ??
                          destinationFor(user),
                        { replace: true }
                      )
                    }
                    className="flex w-full items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-semibold text-slate-600 transition-colors hover:border-indigo-300 hover:text-indigo-600 dark:border-white/10 dark:bg-white/5 dark:text-slate-300 dark:hover:border-indigo-400/50 dark:hover:text-indigo-300"
                  >
                    <UserRound className="h-4 w-4" />
                    Continue as{" "}
                    {user.full_name ??
                      user.first_name ??
                      "your account"}
                    {user.role && (
                      <span className="font-normal text-slate-400 dark:text-slate-500">
                        ({ROLE_LABELS[user.role] ?? user.role})
                      </span>
                    )}
                  </button>
                )}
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
                  <div className="relative">
                    <select
                      id="branch_id"
                      name="branch_id"
                      required
                      value={branch.id}
                      onChange={setBranchField("id")}
                      disabled={branches === null}
                      className={selectCls}
                    >
                      <option value="" disabled hidden>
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
                    <ChevronDown className="pointer-events-none absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  </div>
                </div>
                <CodeInput
                  label="6-digit branch password"
                  name="branch_password"
                  masked
                  autoComplete="off"
                  required
                  value={branch.password}
                  onChange={(v) =>
                    setBranch((f) => ({ ...f, password: v }))
                  }
                />
                <SheenButton loading={loading}>
                  <Store className="h-4 w-4" />
                  Open branch POS
                </SheenButton>
              </form>
            )}

            {mode === "branch" && offlineList.length > 0 && (
              <div className="mt-5">
                <div className="mb-2.5 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-amber-600 dark:text-amber-400">
                  <CloudOff className="h-3.5 w-3.5" />
                  Offline — work on a cached till
                </div>
                <div className="space-y-2">
                  {offlineList.map((b) => (
                    <button
                      key={b.id}
                      type="button"
                      onClick={() =>
                        navigate(`/branch/${b.id}`, {
                          state: { offline: true },
                        })
                      }
                      className="flex w-full items-center gap-2.5 rounded-xl border border-amber-200 bg-amber-50/60 px-4 py-3 text-left text-sm font-semibold text-amber-800 transition-colors hover:border-amber-300 hover:bg-amber-50 dark:border-amber-500/25 dark:bg-amber-500/10 dark:text-amber-200 dark:hover:border-amber-500/40"
                    >
                      <Store className="h-4 w-4 shrink-0" />
                      <span className="flex-1">{b.name}</span>
                      <span className="text-[11px] font-bold uppercase tracking-wide opacity-70">
                        Work offline
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
          </>
          )}

          {/* Employee signup CTA */}
          <div className="mt-8 animate-fade-up [animation-delay:200ms]">
            <div className="flex items-center gap-3">
              <span className="h-px flex-1 bg-slate-200 dark:bg-white/10" />
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                New to the team?
              </span>
              <span className="h-px flex-1 bg-slate-200 dark:bg-white/10" />
            </div>
            <Link
              to="/signup"
              className="group mt-4 flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-indigo-300 bg-indigo-50/50 px-4 py-3 text-sm font-semibold text-indigo-600 transition-all hover:border-indigo-400 hover:bg-indigo-50 hover:shadow-md hover:shadow-indigo-600/10 dark:border-indigo-400/40 dark:bg-indigo-500/10 dark:text-indigo-300 dark:hover:border-indigo-400/70 dark:hover:bg-indigo-500/15"
            >
              <UserRoundPlus className="h-4 w-4 transition-transform duration-300 group-hover:scale-110" />
              Employee sign up
              <ArrowRight className="h-4 w-4 transition-transform duration-300 group-hover:translate-x-1" />
            </Link>
          </div>
          </Card>
          <p className="mt-6 flex items-center justify-center gap-1.5 text-xs text-slate-400 dark:text-slate-500">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
            Secured sign-in for employees and branch tills
          </p>
        </div>
      </div>
    </div>
  );
}
