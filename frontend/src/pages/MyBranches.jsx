import {
  ChevronRight,
  KeyRound,
  LogIn,
  Store,
  X,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import DashboardLayout from "../components/DashboardLayout";
import {
  Badge,
  Button,
  Card,
  ErrorState,
  Input,
  Spinner,
} from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { api, BRANCH_ROLES, roleBase } from "../lib/api";
import { mainNav } from "../lib/mainNav";

const fmtD = (v) =>
  new Date(v).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

const EMPTY_FORM = {
  name: "",
  location: "",
  email: "",
  contact: "",
  password: "",
};

function BranchLoginModal({ branch, onClose, onDone }) {
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    if (!password) {
      setError("Enter the branch password.");
      return;
    }
    setSubmitting(true);
    try {
      const data = await api(`/branches/${branch.id}/login/`, {
        method: "POST",
        body: { password },
      });
      onDone(data);
    } catch (err) {
      setError(err.data?.password?.[0] ?? err.message);
    } finally {
      setSubmitting(false);
    }
  };

  return createPortal(
    <div className="fixed inset-x-0 top-0 z-[60] flex h-dvh items-center justify-center p-4">
      <div
        className="absolute inset-0 bg-slate-950/50 backdrop-blur-sm"
        onClick={onClose}
      />
      <div className="relative w-full max-w-sm animate-menu-pop">
        <Card>
          <div className="flex items-center justify-between border-b border-slate-200/80 px-5 py-4 dark:border-white/5">
            <div className="flex items-center gap-2.5">
              <KeyRound className="h-4.5 w-4.5 text-indigo-600 dark:text-indigo-400" />
              <h3 className="font-display font-semibold">Branch login</h3>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-white/10"
              aria-label="Close"
            >
              <X className="h-4.5 w-4.5" />
            </button>
          </div>
          <form onSubmit={submit} className="space-y-4 p-5">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Enter the login password for{" "}
              <span className="font-semibold text-slate-700 dark:text-slate-200">
                {branch.name}
              </span>{" "}
              to open its dashboard.
            </p>
            <Input
              label="Branch password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="off"
              autoFocus
              error={error}
            />
            <Button type="submit" loading={submitting} className="w-full">
              <LogIn className="h-4 w-4" />
              Open branch dashboard
            </Button>
          </form>
        </Card>
      </div>
    </div>,
    document.body
  );
}

export default function MyBranches() {
  const { user } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const base = roleBase(user);
  const nav = mainNav(user);
  const canRegister = !BRANCH_ROLES.has(user?.role);

  const [branches, setBranches] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);

  const [form, setForm] = useState(EMPTY_FORM);
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);

  const [unlocking, setUnlocking] = useState(null); // branch being unlocked

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setBranches(await api("/branches/"));
      setLoadError(null);
    } catch (err) {
      setLoadError(err.message);
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    load();
  }, [load]);

  const setField = (key) => (e) => {
    setForm((f) => ({ ...f, [key]: e.target.value }));
    setErrors((errs) => ({ ...errs, [key]: undefined }));
  };

  const register = async (e) => {
    e.preventDefault();
    setErrors({});
    setSaving(true);
    try {
      const branch = await api("/branches/", {
        method: "POST",
        body: form,
      });
      setBranches((prev) => [...prev, branch]);
      setForm(EMPTY_FORM);
      toast.success(`Branch "${branch.name}" registered.`);
    } catch (err) {
      if (err.data && typeof err.data === "object") {
        const flat = Object.fromEntries(
          Object.entries(err.data).map(([k, v]) => [
            k,
            Array.isArray(v) ? v[0] : String(v),
          ])
        );
        setErrors(flat);
      }
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  const onLoggedIn = (branch, data) => {
    sessionStorage.setItem(`ma_branch_token_${branch.id}`, data.token);
    sessionStorage.setItem(
      `ma_branch_info_${branch.id}`,
      JSON.stringify(data.branch)
    );
    setUnlocking(null);
    navigate(`${base}/my-branches/${branch.id}`);
  };

  return (
    <DashboardLayout nav={nav} title="My Branches">
      <div className="mx-auto max-w-4xl space-y-6">
        <div className="flex items-start gap-3.5">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-600 to-violet-600 text-white shadow-md shadow-indigo-600/25">
            <Store className="h-5.5 w-5.5" />
          </span>
          <div>
            <h2 className="font-display text-xl font-bold sm:text-2xl">
              My Branches
            </h2>
            <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
              {canRegister
                ? "Register branches and open a branch dashboard to see the counter items on sale."
                : "Branches you're allocated to — open one to start selling."}
            </p>
          </div>
        </div>

        {canRegister && (
        <Card>
          <div className="border-b border-slate-200/80 px-5 py-4 dark:border-white/5">
            <h3 className="font-display font-semibold">Register a branch</h3>
          </div>
          <form
            onSubmit={register}
            className="grid grid-cols-1 gap-4 p-5 sm:grid-cols-2"
          >
            <Input
              label="Branch name"
              name="name"
              value={form.name}
              onChange={setField("name")}
              placeholder="e.g. Westlands Branch"
              error={errors.name}
              required
            />
            <Input
              label="Branch location"
              name="location"
              value={form.location}
              onChange={setField("location")}
              placeholder="e.g. Westlands, Nairobi"
              error={errors.location}
              required
            />
            <Input
              label="Branch email"
              name="email"
              type="email"
              value={form.email}
              onChange={setField("email")}
              placeholder="e.g. westlands@company.com"
              error={errors.email}
              required
            />
            <Input
              label="Branch contact"
              name="contact"
              value={form.contact}
              onChange={setField("contact")}
              placeholder="e.g. +254 700 000 000"
              error={errors.contact}
            />
            <Input
              label="Branch login password"
              name="password"
              type="password"
              value={form.password}
              onChange={setField("password")}
              placeholder="Password used to open this branch"
              hint="Required to log in to the branch dashboard."
              error={errors.password}
              autoComplete="new-password"
              required
            />
            <div className="flex items-end">
              <Button type="submit" loading={saving} className="w-full sm:w-auto">
                Register branch
              </Button>
            </div>
          </form>
        </Card>
        )}

        <Card className="overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-200/80 px-5 py-4 dark:border-white/5">
            <h3 className="font-display font-semibold">Registered branches</h3>
            <Badge tone="indigo">{branches.length}</Badge>
          </div>
          {loading ? (
            <div className="flex justify-center py-16">
              <Spinner />
            </div>
          ) : loadError ? (
            <ErrorState message={loadError} onRetry={load} />
          ) : branches.length === 0 ? (
            <div className="flex flex-col items-center gap-2 px-6 py-16 text-center">
              <Store className="h-10 w-10 text-slate-300 dark:text-slate-600" />
              <p className="text-sm font-medium text-slate-500 dark:text-slate-400">
                No branches registered yet.
              </p>
              <p className="text-xs text-slate-400 dark:text-slate-500">
                {canRegister
                  ? "Use the form above to register your first branch."
                  : "Ask an administrator to allocate you to a branch."}
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto scroll-slim">
              <table className="w-full min-w-[40rem] text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200/80 bg-slate-50/60 text-xs uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                    <th className="px-5 py-3.5 font-semibold">Branch</th>
                    <th className="px-4 py-3.5 font-semibold">Email</th>
                    <th className="px-4 py-3.5 font-semibold">Contact</th>
                    <th className="px-4 py-3.5 font-semibold">Registered</th>
                    <th className="w-8 px-3 py-3.5" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                  {branches.map((b) => (
                    <tr
                      key={b.id}
                      onClick={() => setUnlocking(b)}
                      className="cursor-pointer transition-colors hover:bg-indigo-50/60 dark:hover:bg-indigo-500/5"
                    >
                      <td className="px-5 py-3.5">
                        <p className="max-w-56 truncate font-semibold">
                          {b.name}
                        </p>
                        <p className="max-w-56 truncate text-xs text-slate-400">
                          {b.location}
                        </p>
                      </td>
                      <td className="max-w-48 truncate px-4 py-3.5 text-slate-500 dark:text-slate-400">
                        {b.email}
                      </td>
                      <td className="max-w-40 truncate px-4 py-3.5 text-slate-500 dark:text-slate-400">
                        {b.contact || "—"}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3.5 tabular-nums text-slate-500 dark:text-slate-400">
                        {fmtD(b.created_at)}
                      </td>
                      <td className="px-3 py-3.5 text-slate-300 dark:text-slate-600">
                        <ChevronRight className="h-4 w-4" />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>

      {unlocking && (
        <BranchLoginModal
          branch={unlocking}
          onClose={() => setUnlocking(null)}
          onDone={(data) => onLoggedIn(unlocking, data)}
        />
      )}
    </DashboardLayout>
  );
}
