import {
  ArrowRight,
  BadgeCheck,
  CheckCircle2,
  Clock,
  ImagePlus,
  KeyRound,
  UserRoundPlus,
  X,
} from "lucide-react";
import { useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import AuthBrandPanel, {
  IconOrb,
  LiveChip,
} from "../components/AuthBrandPanel";
import CodeInput from "../components/CodeInput";
import Logo from "../components/Logo";
import ThemeToggle from "../components/ThemeToggle";
import { Button, Card, Input } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";

const empty = {
  first_name: "",
  last_name: "",
  email: "",
  phone: "",
  login_code: "",
  password: "",
  confirm_password: "",
};

const STEPS = [
  { icon: UserRoundPlus, text: "Create your account in under a minute" },
  { icon: Clock, text: "An admin reviews and approves it" },
  { icon: BadgeCheck, text: "Get your role and sign in with your code" },
];

export default function Signup() {
  const { signup } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const fileRef = useRef(null);
  const [form, setForm] = useState(empty);
  const [photo, setPhoto] = useState(null);
  const [preview, setPreview] = useState(null);
  const [errors, setErrors] = useState({});
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false);

  const set = (k) => (e) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  const setCode = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));

  const pickPhoto = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setPhoto(file);
    setPreview(URL.createObjectURL(file));
  };

  const clearPhoto = () => {
    setPhoto(null);
    setPreview(null);
    if (fileRef.current) fileRef.current.value = "";
  };

  const submit = async (e) => {
    e.preventDefault();
    setErrors({});
    const fd = new FormData();
    Object.entries(form).forEach(([k, v]) => fd.append(k, v));
    if (photo) fd.append("profile_photo", photo);
    setLoading(true);
    try {
      await signup(fd);
      setDone(true);
    } catch (err) {
      if (err.data && typeof err.data === "object") setErrors(err.data);
      if (err.status >= 500 || !err.data) {
        toast.error(err.message);
      }
    } finally {
      setLoading(false);
    }
  };

  const err = (k) =>
    errors[k] ? (Array.isArray(errors[k]) ? errors[k][0] : errors[k]) : "";

  if (done) {
    return (
      <div className="relative flex min-h-screen items-center justify-center px-4 py-10">
        <div className="pointer-events-none absolute inset-0 -z-10">
          <div className="absolute inset-0 bg-grid opacity-50 [mask-image:radial-gradient(ellipse_60%_50%_at_50%_30%,black,transparent)]" />
          <div className="absolute -top-24 left-1/2 h-64 w-[36rem] -translate-x-1/2 rounded-full bg-emerald-400/15 blur-3xl dark:bg-emerald-500/10" />
        </div>
        <Card className="w-full max-w-md animate-fade-up p-8 text-center sm:p-10">
          <div className="relative mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-emerald-100 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-400">
            <span className="absolute inset-0 animate-pulse-ring rounded-full bg-emerald-400/50" />
            <CheckCircle2 className="relative h-8 w-8" />
          </div>
          <h1 className="mt-5 font-display text-2xl font-bold">
            Account created
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-slate-500 dark:text-slate-400">
            Your account is{" "}
            <span className="font-semibold text-amber-600 dark:text-amber-400">
              pending approval
            </span>
            . An administrator will review it and allocate your role shortly.
            You&apos;ll be able to log in with your 6-digit code once approved.
          </p>
          <div className="mt-6 flex items-center justify-center gap-2 text-xs text-slate-400">
            <Clock className="h-4 w-4" /> Approval usually happens the same day
          </div>
          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <Button
              variant="secondary"
              className="flex-1"
              onClick={() => navigate("/")}
            >
              Back to home
            </Button>
            <Button className="flex-1" onClick={() => navigate("/login")}>
              Go to login
            </Button>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen">
      {/* Brand panel — desktop */}
      <AuthBrandPanel>
        <IconOrb
          icon={KeyRound}
          className="right-12 -top-16 h-14 w-14 rotate-6"
          delay={1.1}
        />
        <IconOrb
          icon={UserRoundPlus}
          className="-right-2 top-1/2 h-12 w-12 -rotate-6"
          delay={0.5}
          slow
        />
        <IconOrb
          icon={BadgeCheck}
          className="bottom-24 right-32 h-10 w-10 rotate-3"
          delay={2.1}
        />

        <h2 className="max-w-md animate-fade-up font-display text-3xl font-bold leading-tight [animation-delay:80ms] xl:text-4xl">
          Join the team.{" "}
          <span className="text-gradient">Get your own code</span>.
        </h2>
        <ul className="mt-8 space-y-4 text-slate-300">
          {STEPS.map(({ icon: Icon, text }, i) => (
            <li
              key={text}
              className="flex animate-fade-up items-center gap-3 text-sm"
              style={{ animationDelay: `${160 + i * 90}ms` }}
            >
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-white/5 text-indigo-300">
                <Icon className="h-4 w-4" />
              </span>
              {text}
            </li>
          ))}
        </ul>

        <div className="mt-12 flex flex-wrap items-center gap-3">
          <LiveChip
            icon={Clock}
            tone="amber"
            label="Setup time"
            value="Under a minute"
          />
          <LiveChip
            icon={CheckCircle2}
            tone="emerald"
            label="Approvals"
            value="Same day"
            live
            delay={1.4}
          />
        </div>
      </AuthBrandPanel>

      {/* Form */}
      <div className="relative flex flex-1 flex-col px-4 py-6 sm:px-10">
        <div className="pointer-events-none absolute inset-0 -z-10">
          <div className="absolute inset-0 bg-grid opacity-50 [mask-image:radial-gradient(ellipse_60%_50%_at_50%_0%,black,transparent)] lg:hidden" />
          <div className="absolute -top-20 right-[15%] h-64 w-64 animate-drift rounded-full bg-indigo-400/15 blur-3xl lg:hidden dark:bg-indigo-500/10" />
        </div>
        <div className="flex items-center justify-between">
          <span className="lg:hidden"><Logo /></span>
          <span className="hidden lg:block" />
          <div className="flex items-center gap-3">
            <Link
              to="/login"
              className="text-sm font-semibold text-slate-500 transition-colors hover:text-indigo-600 dark:text-slate-400 dark:hover:text-indigo-400"
            >
              Sign in
            </Link>
            <ThemeToggle />
          </div>
        </div>

        <div className="mx-auto flex w-full max-w-lg flex-1 animate-fade-up flex-col justify-center py-10">
          <Card className="p-6 shadow-xl shadow-slate-900/[0.06] sm:p-8 dark:shadow-none">
          <div className="mb-7">
            <div className="relative mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-500 to-violet-600 text-white shadow-lg shadow-indigo-600/30">
              <span className="absolute inset-0 animate-pulse-ring rounded-2xl bg-violet-500/40" />
              <UserRoundPlus className="relative h-6 w-6 animate-icon-swap" />
            </div>
            <h1 className="font-display text-2xl font-bold tracking-tight sm:text-3xl">
              Employee sign up
            </h1>
            <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
              New accounts start as{" "}
              <span className="font-medium">pending approval</span> until an
              admin allocates your role.
            </p>
          </div>

          <form onSubmit={submit} className="space-y-6">
            {/* Photo */}
            <div className="flex items-center gap-4">
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="group relative flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-full border-2 border-dashed border-slate-300 bg-slate-50 text-slate-400 transition-all hover:scale-105 hover:border-indigo-400 hover:text-indigo-500 dark:border-slate-700 dark:bg-slate-900"
              >
                {preview ? (
                  <img
                    src={preview}
                    alt="Profile preview"
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <ImagePlus className="h-6 w-6 transition-transform duration-300 group-hover:scale-110" />
                )}
              </button>
              <div>
                <p className="text-sm font-medium">
                  Profile photo{" "}
                  <span className="text-slate-400">(optional)</span>
                </p>
                <p className="text-xs text-slate-400">
                  PNG or JPG, square works best
                </p>
                {preview && (
                  <button
                    type="button"
                    onClick={clearPhoto}
                    className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-rose-500 hover:underline"
                  >
                    <X className="h-3.5 w-3.5" /> Remove
                  </button>
                )}
              </div>
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={pickPhoto}
              />
            </div>

            <p className="border-t border-slate-200/80 pt-5 text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:border-white/10 dark:text-slate-500">
              Your details
            </p>

            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
              <Input
                label="First name"
                name="first_name"
                required
                value={form.first_name}
                onChange={set("first_name")}
                error={err("first_name")}
              />
              <Input
                label="Last name"
                name="last_name"
                required
                value={form.last_name}
                onChange={set("last_name")}
                error={err("last_name")}
              />
            </div>
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
              <Input
                label="Email"
                name="email"
                type="email"
                required
                autoComplete="email"
                value={form.email}
                onChange={set("email")}
                error={err("email")}
              />
              <Input
                label="Phone number"
                name="phone"
                type="tel"
                autoComplete="tel"
                value={form.phone}
                onChange={set("phone")}
                error={err("phone")}
              />
            </div>

            <p className="border-t border-slate-200/80 pt-5 text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:border-white/10 dark:text-slate-500">
              Sign-in code
            </p>

            <CodeInput
              label="6-digit login code"
              name="login_code"
              autoComplete="username"
              required
              value={form.login_code}
              onChange={setCode("login_code")}
              error={err("login_code")}
              hint="Exactly 6 digits — this is your username."
            />

            <div className="grid grid-cols-1 gap-5">
              <CodeInput
                label="6-digit password"
                name="password"
                masked
                autoComplete="new-password"
                required
                value={form.password}
                onChange={setCode("password")}
                error={err("password")}
              />
              <CodeInput
                label="Confirm password"
                name="confirm_password"
                masked
                autoComplete="new-password"
                required
                value={form.confirm_password}
                onChange={setCode("confirm_password")}
                error={err("confirm_password")}
                hint={
                  !err("confirm_password") &&
                  form.confirm_password.length === 6 &&
                  form.confirm_password === form.password ? (
                    <span className="inline-flex items-center gap-1 font-medium text-emerald-600 dark:text-emerald-400">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Passwords match
                    </span>
                  ) : undefined
                }
              />
            </div>

            <Button
              type="submit"
              size="lg"
              loading={loading}
              className="group relative w-full overflow-hidden"
            >
              <span className="pointer-events-none absolute inset-y-0 left-0 w-1/3 animate-sheen bg-gradient-to-r from-transparent via-white/30 to-transparent" />
              Create account
              <ArrowRight className="h-4 w-4 transition-transform duration-300 group-hover:translate-x-1" />
            </Button>
          </form>

          <p className="mt-6 text-center text-sm text-slate-500 dark:text-slate-400">
            Already have an account?{" "}
            <Link
              to="/login"
              className="font-semibold text-indigo-600 hover:underline dark:text-indigo-400"
            >
              Log in
            </Link>
          </p>
          </Card>
        </div>
      </div>
    </div>
  );
}
