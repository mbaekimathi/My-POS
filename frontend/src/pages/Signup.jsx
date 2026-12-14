import { CheckCircle2, Clock, ImagePlus, UserRoundPlus, X } from "lucide-react";
import { useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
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

  const set = (k, digits = false) => (e) =>
    setForm((f) => ({
      ...f,
      [k]: digits ? e.target.value.replace(/\D/g, "").slice(0, 6) : e.target.value,
    }));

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
        toast.error(
          err.status >= 500
            ? "Server error. Please try again."
            : err.message
        );
      }
    } finally {
      setLoading(false);
    }
  };

  const err = (k) => (errors[k] ? (Array.isArray(errors[k]) ? errors[k][0] : errors[k]) : "");

  if (done) {
    return (
      <div className="flex min-h-screen items-center justify-center px-4 py-10">
        <Card className="w-full max-w-md animate-fade-up p-8 text-center sm:p-10">
          <div className="relative mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-emerald-100 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-400">
            <span className="absolute inset-0 animate-pulse-ring rounded-full bg-emerald-400/50" />
            <CheckCircle2 className="relative h-8 w-8" />
          </div>
          <h1 className="mt-5 text-2xl font-bold">Account created</h1>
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
            <Button variant="secondary" className="flex-1" onClick={() => navigate("/")}>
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
    <div className="relative min-h-screen px-4 py-6 sm:px-6">
      <div className="pointer-events-none absolute inset-0 -z-10">
        <div className="absolute inset-0 bg-grid opacity-50 [mask-image:radial-gradient(ellipse_60%_50%_at_50%_0%,black,transparent)]" />
        <div className="absolute -top-24 left-1/2 h-64 w-[36rem] -translate-x-1/2 rounded-full bg-indigo-400/20 blur-3xl dark:bg-indigo-500/10" />
      </div>
      <div className="mx-auto flex max-w-2xl items-center justify-between">
        <Logo />
        <ThemeToggle />
      </div>

      <Card className="mx-auto mt-8 w-full max-w-2xl animate-fade-up p-6 shadow-xl shadow-slate-900/[0.04] sm:p-10">
        <div className="mb-8">
          <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-500 to-violet-600 text-white shadow-lg shadow-indigo-600/30">
            <UserRoundPlus className="h-6 w-6" />
          </div>
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
            Create your account
          </h1>
          <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
            New accounts start as <span className="font-medium">pending approval</span> until
            an admin allocates your role.
          </p>
        </div>

        <form onSubmit={submit} className="space-y-6">
          {/* Photo */}
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="group relative flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-full border-2 border-dashed border-slate-300 bg-slate-50 text-slate-400 transition-colors hover:border-indigo-400 hover:text-indigo-500 dark:border-slate-700 dark:bg-slate-900"
            >
              {preview ? (
                <img src={preview} alt="Profile preview" className="h-full w-full object-cover" />
              ) : (
                <ImagePlus className="h-6 w-6" />
              )}
            </button>
            <div>
              <p className="text-sm font-medium">Profile photo <span className="text-slate-400">(optional)</span></p>
              <p className="text-xs text-slate-400">PNG or JPG, square works best</p>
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
            <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={pickPhoto} />
          </div>

          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
            <Input label="First name" name="first_name" required value={form.first_name} onChange={set("first_name")} error={err("first_name")} />
            <Input label="Last name" name="last_name" required value={form.last_name} onChange={set("last_name")} error={err("last_name")} />
          </div>
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
            <Input label="Email" name="email" type="email" required autoComplete="email" value={form.email} onChange={set("email")} error={err("email")} />
            <Input label="Phone number" name="phone" type="tel" autoComplete="tel" value={form.phone} onChange={set("phone")} error={err("phone")} />
          </div>

          <Input
            label="6-digit login code"
            name="login_code"
            placeholder="Choose a code you'll use to sign in"
            inputMode="numeric"
            required
            maxLength={6}
            value={form.login_code}
            onChange={set("login_code", true)}
            error={err("login_code")}
            hint="Exactly 6 digits — this is your username."
            className="tracking-[0.3em] font-mono"
          />

          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
            <Input
              label="6-digit password"
              name="password"
              type="password"
              inputMode="numeric"
              autoComplete="new-password"
              required
              maxLength={6}
              value={form.password}
              onChange={set("password", true)}
              error={err("password")}
              className="tracking-[0.3em] font-mono"
            />
            <Input
              label="Confirm password"
              name="confirm_password"
              type="password"
              inputMode="numeric"
              autoComplete="new-password"
              required
              maxLength={6}
              value={form.confirm_password}
              onChange={set("confirm_password", true)}
              error={err("confirm_password")}
              className="tracking-[0.3em] font-mono"
            />
          </div>

          <Button type="submit" size="lg" loading={loading} className="w-full">
            Create account
          </Button>
        </form>

        <p className="mt-6 text-center text-sm text-slate-500 dark:text-slate-400">
          Already have an account?{" "}
          <Link to="/login" className="font-semibold text-indigo-600 hover:underline dark:text-indigo-400">
            Log in
          </Link>
        </p>
      </Card>
    </div>
  );
}
