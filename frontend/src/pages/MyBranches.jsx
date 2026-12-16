import {
  CalendarDays,
  ChevronRight,
  KeyRound,
  LogIn,
  Mail,
  MapPin,
  Phone,
  Plus,
  Store,
  X,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import CodeInput from "../components/CodeInput";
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

const cx = (...cls) => cls.filter(Boolean).join(" ");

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

const TILE_TONES = [
  { grad: "from-indigo-500 to-violet-600", shadow: "shadow-indigo-600/30" },
  { grad: "from-emerald-500 to-teal-600", shadow: "shadow-emerald-600/30" },
  { grad: "from-amber-500 to-orange-600", shadow: "shadow-amber-600/30" },
  { grad: "from-rose-500 to-pink-600", shadow: "shadow-rose-600/30" },
  { grad: "from-violet-500 to-purple-600", shadow: "shadow-violet-600/30" },
];

function useEscape(onClose) {
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
}

function BranchLoginModal({ branch, onClose, onDone }) {
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);

  useEscape(onClose);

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
            <CodeInput
              label="6-digit branch password"
              masked
              value={password}
              onChange={setPassword}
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

function BranchRegisterModal({ onClose, onDone }) {
  const toast = useToast();
  const [form, setForm] = useState(EMPTY_FORM);
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);

  useEscape(onClose);

  const setField = (key) => (e) => {
    setForm((f) => ({ ...f, [key]: e.target.value }));
    setErrors((errs) => ({ ...errs, [key]: undefined }));
  };

  const setFieldValue = (key) => (value) => {
    setForm((f) => ({ ...f, [key]: value }));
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
      onDone(branch);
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

  return createPortal(
    <div className="fixed inset-x-0 top-0 z-[60] flex h-dvh items-center justify-center p-4">
      <div
        className="absolute inset-0 bg-slate-950/50 backdrop-blur-sm"
        onClick={onClose}
      />
      <div className="scroll-slim relative max-h-[90dvh] w-full max-w-lg animate-menu-pop overflow-y-auto">
        <Card>
          <div className="flex items-center justify-between border-b border-slate-200/80 px-5 py-4 dark:border-white/5">
            <div className="flex items-center gap-2.5">
              <Store className="h-4.5 w-4.5 text-indigo-600 dark:text-indigo-400" />
              <h3 className="font-display font-semibold">Register a branch</h3>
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
              autoFocus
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
            <div className="sm:col-span-2">
              <CodeInput
                label="6-digit branch login password"
                name="password"
                masked
                value={form.password}
                onChange={setFieldValue("password")}
                hint="Exactly 6 digits — required to log in to the branch dashboard."
                error={errors.password}
                autoComplete="new-password"
                required
              />
            </div>
            <div className="flex flex-col-reverse gap-2 sm:col-span-2 sm:flex-row sm:justify-end">
              <Button
                type="button"
                variant="secondary"
                onClick={onClose}
                className="w-full sm:w-auto"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                loading={saving}
                className="w-full sm:w-auto"
              >
                <Plus className="h-4 w-4" />
                Register branch
              </Button>
            </div>
          </form>
        </Card>
      </div>
    </div>,
    document.body
  );
}

function BranchTile({ branch: b, index, onOpen }) {
  const t = TILE_TONES[index % TILE_TONES.length];
  return (
    <button
      type="button"
      onClick={onOpen}
      style={{ animationDelay: `${Math.min(index, 10) * 60}ms` }}
      className="group relative animate-fade-up overflow-hidden rounded-2xl border border-slate-200/80 bg-white p-5 text-left shadow-sm shadow-slate-900/[0.03] transition-all duration-300 hover:-translate-y-1 hover:border-indigo-200 hover:shadow-xl hover:shadow-indigo-600/[0.08] focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:border-white/10 dark:bg-white/[0.04] dark:shadow-none dark:hover:border-indigo-400/30 dark:hover:bg-white/[0.07]"
    >
      <div
        className={cx(
          "pointer-events-none absolute -right-10 -top-10 h-32 w-32 rounded-full bg-gradient-to-br opacity-[0.07] blur-2xl transition-opacity duration-300 group-hover:opacity-[0.16]",
          t.grad
        )}
      />
      <div className="relative flex items-start gap-3.5">
        <span
          className={cx(
            "flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br text-white shadow-md transition-transform duration-300 group-hover:-rotate-3 group-hover:scale-110",
            t.grad,
            t.shadow
          )}
        >
          <Store className="h-5 w-5" />
        </span>
        <div className="min-w-0 pt-0.5">
          <p className="truncate font-display font-semibold">{b.name}</p>
          <p className="mt-0.5 flex items-center gap-1 truncate text-xs text-slate-500 dark:text-slate-400">
            <MapPin className="h-3 w-3 shrink-0" />
            <span className="truncate">{b.location}</span>
          </p>
        </div>
      </div>
      <div className="relative mt-4 space-y-2 text-xs text-slate-500 dark:text-slate-400">
        <p className="flex items-center gap-2">
          <Mail className="h-3.5 w-3.5 shrink-0 text-slate-400 dark:text-slate-500" />
          <span className="truncate">{b.email}</span>
        </p>
        <p className="flex items-center gap-2">
          <Phone className="h-3.5 w-3.5 shrink-0 text-slate-400 dark:text-slate-500" />
          <span className="truncate">{b.contact || "—"}</span>
        </p>
        <p className="flex items-center gap-2">
          <CalendarDays className="h-3.5 w-3.5 shrink-0 text-slate-400 dark:text-slate-500" />
          <span className="whitespace-nowrap tabular-nums">
            Registered {fmtD(b.created_at)}
          </span>
        </p>
      </div>
      <div className="relative mt-4 flex items-center justify-end gap-1 border-t border-slate-100 pt-3 text-xs font-semibold text-indigo-600 dark:border-white/5 dark:text-indigo-400">
        Open dashboard
        <ChevronRight className="h-3.5 w-3.5 transition-transform duration-300 group-hover:translate-x-1" />
      </div>
    </button>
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

  const [registering, setRegistering] = useState(false);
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

  const onRegistered = (branch) => {
    setBranches((prev) => [...prev, branch]);
    setRegistering(false);
    toast.success(`Branch "${branch.name}" registered.`);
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
      <div className="mx-auto max-w-6xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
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
            <Button onClick={() => setRegistering(true)}>
              <Plus className="h-4 w-4" />
              Register branch
            </Button>
          )}
        </div>

        <div className="flex items-center justify-between px-1">
          <h3 className="font-display font-semibold">Registered branches</h3>
          <Badge tone="indigo">{branches.length}</Badge>
        </div>

        {loading ? (
          <Card>
            <div className="flex justify-center py-16">
              <Spinner />
            </div>
          </Card>
        ) : loadError ? (
          <Card>
            <ErrorState message={loadError} onRetry={load} />
          </Card>
        ) : branches.length === 0 ? (
          <Card>
            <div className="flex flex-col items-center gap-2 px-6 py-16 text-center">
              <Store className="h-10 w-10 text-slate-300 dark:text-slate-600" />
              <p className="text-sm font-medium text-slate-500 dark:text-slate-400">
                No branches registered yet.
              </p>
              <p className="text-xs text-slate-400 dark:text-slate-500">
                {canRegister
                  ? "Register your first branch to get started."
                  : "Ask an administrator to allocate you to a branch."}
              </p>
              {canRegister && (
                <Button
                  onClick={() => setRegistering(true)}
                  className="mt-3"
                >
                  <Plus className="h-4 w-4" />
                  Register your first branch
                </Button>
              )}
            </div>
          </Card>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {branches.map((b, i) => (
              <BranchTile
                key={b.id}
                branch={b}
                index={i}
                onOpen={() => setUnlocking(b)}
              />
            ))}
          </div>
        )}
      </div>

      {registering && (
        <BranchRegisterModal
          onClose={() => setRegistering(false)}
          onDone={onRegistered}
        />
      )}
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
