import {
  CalendarDays,
  CheckCircle2,
  ImagePlus,
  Lock,
  PencilLine,
  ShieldCheck,
  UserRound,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import CodeInput from "../components/CodeInput";
import DashboardLayout from "../components/DashboardLayout";
import { Avatar, Badge, Button, Card, Input } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { api, ROLE_LABELS, ROLE_TONES, STATUS_TONES } from "../lib/api";

const emptyPw = { current_password: "", password: "", confirm_password: "" };

export default function Profile() {
  const { user, refreshUser } = useAuth();
  const toast = useToast();
  const fileRef = useRef(null);

  const [form, setForm] = useState(null);
  const [photo, setPhoto] = useState(null);
  const [preview, setPreview] = useState(null);
  const [removePhoto, setRemovePhoto] = useState(false);
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);

  const [pwForm, setPwForm] = useState(emptyPw);
  const [pwErrors, setPwErrors] = useState({});
  const [pwSaving, setPwSaving] = useState(false);

  // Seed the form once the session profile lands; keying on the id keeps
  // in-progress edits when refreshUser swaps in a fresh copy.
  useEffect(() => {
    if (!user) return;
    setForm({
      first_name: user.first_name ?? "",
      last_name: user.last_name ?? "",
      email: user.email ?? "",
      phone: user.phone ?? "",
      login_code: user.login_code ?? "",
    });
    setPhoto(null);
    setPreview(null);
    setRemovePhoto(false);
  }, [user?.id]);

  const nav = [{ icon: UserRound, label: "My Profile", active: true }];

  const memberSince = user?.date_joined
    ? new Date(user.date_joined).toLocaleDateString("en-US", {
        year: "numeric",
        month: "long",
        day: "numeric",
      })
    : "—";

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const setCode = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));
  const setPw = (k) => (v) => setPwForm((f) => ({ ...f, [k]: v }));

  const fieldErr = (errs, k) =>
    errs[k] ? (Array.isArray(errs[k]) ? errs[k][0] : errs[k]) : "";
  const err = (k) => fieldErr(errors, k);
  const pwErr = (k) => fieldErr(pwErrors, k);

  const shownPhoto = preview ?? (removePhoto ? null : user?.profile_photo);

  const pickPhoto = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setPhoto(file);
    setPreview(URL.createObjectURL(file));
    setRemovePhoto(false);
  };

  const clearPhoto = () => {
    setPhoto(null);
    setPreview(null);
    setRemovePhoto(Boolean(user?.profile_photo));
    if (fileRef.current) fileRef.current.value = "";
  };

  const valid =
    form &&
    form.first_name.trim() &&
    form.last_name.trim() &&
    form.email.trim() &&
    /^\d{6}$/.test(form.login_code);

  const pwValid =
    pwForm.current_password.length === 6 &&
    pwForm.password.length === 6 &&
    pwForm.confirm_password.length === 6;

  const saveDetails = async (e) => {
    e.preventDefault();
    if (!valid) return;
    setErrors({});
    const fd = new FormData();
    fd.append("first_name", form.first_name.trim());
    fd.append("last_name", form.last_name.trim());
    fd.append("email", form.email.trim());
    fd.append("phone", form.phone.trim());
    fd.append("login_code", form.login_code);
    if (photo) fd.append("profile_photo", photo);
    else if (removePhoto) fd.append("remove_photo", "true");
    setSaving(true);
    try {
      await api("/auth/me/", { method: "PATCH", body: fd });
      await refreshUser();
      setPhoto(null);
      setPreview(null);
      setRemovePhoto(false);
      toast.success("Profile updated.");
    } catch (e2) {
      if (e2.data && typeof e2.data === "object") setErrors(e2.data);
      else toast.error(e2.message);
    } finally {
      setSaving(false);
    }
  };

  const savePassword = async (e) => {
    e.preventDefault();
    if (!pwValid) return;
    setPwErrors({});
    if (pwForm.password !== pwForm.confirm_password) {
      setPwErrors({ confirm_password: ["Passwords do not match."] });
      return;
    }
    setPwSaving(true);
    try {
      await api("/auth/me/", { method: "PATCH", body: pwForm });
      setPwForm(emptyPw);
      toast.success("Password updated.");
    } catch (e2) {
      if (e2.data && typeof e2.data === "object") setPwErrors(e2.data);
      else toast.error(e2.message);
    } finally {
      setPwSaving(false);
    }
  };

  return (
    <DashboardLayout nav={nav} title="My Profile">
      <div className="mx-auto max-w-3xl space-y-6">
        {/* Identity banner */}
        <Card className="overflow-hidden">
          <div className="relative h-28 bg-gradient-to-r from-indigo-600 via-violet-600 to-fuchsia-600 sm:h-32">
            <div className="absolute inset-0 bg-dots opacity-25" />
            <div className="absolute -left-10 -top-14 h-44 w-44 animate-drift rounded-full bg-white/15 blur-2xl" />
            <div className="absolute -right-8 -bottom-16 h-44 w-44 animate-drift-slow rounded-full bg-indigo-300/25 blur-2xl" />
          </div>
          <div className="relative flex flex-wrap items-end justify-between gap-4 px-6 pb-6">
            <div className="-mt-10 flex items-end gap-4 sm:-mt-12">
              <div className="rounded-full ring-4 ring-white dark:ring-[#0b1120]">
                <Avatar
                  user={
                    shownPhoto !== user?.profile_photo
                      ? { ...user, profile_photo: shownPhoto }
                      : user
                  }
                  size="lg"
                />
              </div>
              <div className="pb-1">
                <h2 className="font-display text-xl font-bold sm:text-2xl">
                  {user?.full_name}
                </h2>
                <p className="mt-0.5 text-sm text-slate-400">{user?.email}</p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2 pb-1">
              <Badge tone={ROLE_TONES[user?.role] ?? "slate"}>
                {ROLE_LABELS[user?.role] ?? user?.role}
              </Badge>
              <Badge tone={STATUS_TONES[user?.status] ?? "slate"}>
                {user?.status}
              </Badge>
              <Badge tone="slate">
                <CalendarDays className="h-3.5 w-3.5" />
                Since {memberSince}
              </Badge>
            </div>
          </div>
        </Card>

        {/* Editable details */}
        <Card>
          <div className="flex items-center gap-2.5 border-b border-slate-200/80 px-5 py-4 dark:border-white/5">
            <PencilLine className="h-4.5 w-4.5 text-indigo-600 dark:text-indigo-400" />
            <h3 className="font-display font-semibold">Account details</h3>
          </div>
          {form && (
            <form onSubmit={saveDetails} className="space-y-5 p-5">
              {/* Photo */}
              <div className="flex items-center gap-4">
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  className="group relative flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-full border-2 border-dashed border-slate-300 bg-slate-50 text-slate-400 transition-all hover:scale-105 hover:border-indigo-400 hover:text-indigo-500 dark:border-slate-700 dark:bg-slate-900"
                >
                  {shownPhoto ? (
                    <img
                      src={shownPhoto}
                      alt="Profile"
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
                  {shownPhoto && (
                    <button
                      type="button"
                      onClick={clearPhoto}
                      className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-rose-500 hover:underline"
                    >
                      <X className="h-3.5 w-3.5" /> Remove
                    </button>
                  )}
                  {err("profile_photo") && (
                    <p className="mt-1 text-xs text-rose-500">
                      {err("profile_photo")}
                    </p>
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

              <CodeInput
                label="6-digit login code"
                name="login_code"
                autoComplete="off"
                required
                value={form.login_code}
                onChange={setCode("login_code")}
                error={err("login_code")}
                hint="Exactly 6 digits — this is what you sign in with."
              />

              {(err("non_field_errors") || err("detail")) && (
                <p className="text-sm text-rose-500">
                  {err("non_field_errors") || err("detail")}
                </p>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200/80 pt-4 dark:border-white/10">
                <p className="text-xs text-slate-400 dark:text-slate-500">
                  Role, branches and permissions are managed by an
                  administrator.
                </p>
                <Button type="submit" loading={saving} disabled={!valid}>
                  Save changes
                </Button>
              </div>
            </form>
          )}
        </Card>

        {/* Password */}
        <Card>
          <div className="flex items-center gap-2.5 border-b border-slate-200/80 px-5 py-4 dark:border-white/5">
            <Lock className="h-4.5 w-4.5 text-indigo-600 dark:text-indigo-400" />
            <h3 className="font-display font-semibold">Sign-in & security</h3>
          </div>
          <form onSubmit={savePassword} className="space-y-5 p-5">
            <CodeInput
              label="Current password"
              name="current_password"
              masked
              autoComplete="current-password"
              required
              value={pwForm.current_password}
              onChange={setPw("current_password")}
              error={pwErr("current_password")}
              hint="Required to set a new password."
            />
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
              <CodeInput
                label="New password"
                name="password"
                masked
                autoComplete="new-password"
                required
                value={pwForm.password}
                onChange={setPw("password")}
                error={pwErr("password")}
              />
              <CodeInput
                label="Confirm new password"
                name="confirm_password"
                masked
                autoComplete="new-password"
                required
                value={pwForm.confirm_password}
                onChange={setPw("confirm_password")}
                error={pwErr("confirm_password")}
                hint={
                  !pwErr("confirm_password") &&
                  pwForm.confirm_password.length === 6 &&
                  pwForm.confirm_password === pwForm.password ? (
                    <span className="inline-flex items-center gap-1 font-medium text-emerald-600 dark:text-emerald-400">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Passwords match
                    </span>
                  ) : undefined
                }
              />
            </div>

            {(pwErr("non_field_errors") || pwErr("detail")) && (
              <p className="text-sm text-rose-500">
                {pwErr("non_field_errors") || pwErr("detail")}
              </p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200/80 pt-4 dark:border-white/10">
              <p className="flex items-center gap-1.5 text-xs text-slate-400 dark:text-slate-500">
                <ShieldCheck className="h-3.5 w-3.5" />
                Passwords are exactly 6 digits, like your sign-in code.
              </p>
              <Button type="submit" loading={pwSaving} disabled={!pwValid}>
                Update password
              </Button>
            </div>
          </form>
        </Card>
      </div>
    </DashboardLayout>
  );
}
