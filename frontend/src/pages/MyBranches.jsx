import {
  BadgeCheck,
  Ban,
  CalendarDays,
  ChevronRight,
  KeyRound,
  Loader2,
  LocateFixed,
  LogIn,
  Mail,
  MapPin,
  Pencil,
  Phone,
  Plus,
  RotateCcw,
  Store,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import CodeInput from "../components/CodeInput";
import DashboardLayout from "../components/DashboardLayout";
import PageHero from "../components/PageHero";
import PlaceSuggestInput from "../components/PlaceSuggestInput";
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
import { currentPosition, mapsKey } from "../lib/gmaps";
import { mainNav } from "../lib/mainNav";
import {
  featureEnabled,
  useFeatureSections,
} from "../lib/sections";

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

const locationInputCls =
  "w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 shadow-sm transition-all placeholder:text-slate-400 hover:border-slate-300 focus:border-indigo-500 focus:outline-none focus:ring-4 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:placeholder:text-slate-500 dark:hover:border-white/20 dark:focus:border-indigo-400";

// The Google Maps key for the location picker's Places search — the
// POS-defaults `maps.api_key` (or the VITE_GOOGLE_MAPS_KEY build env),
// fetched once for both branch modals.
let _mapsApiKey = null;
let _mapsApiKeyInflight = null;
function useMapsApiKey() {
  const [key, setKey] = useState(_mapsApiKey ?? "");
  useEffect(() => {
    if (_mapsApiKey !== null) return;
    _mapsApiKeyInflight ??= api("/branches/pos-defaults/")
      .then((d) => (_mapsApiKey = mapsKey(d?.settings)))
      .catch(() => (_mapsApiKey = mapsKey(null)));
    _mapsApiKeyInflight.then(setKey);
  }, []);
  return key;
}

// Branch location field — free text, a Maps suggestion pick, or the
// device's current GPS. Either pin ({lat, lng, place_id}) is saved on
// the branch as the shop's coordinates — the origin riders' expected
// delivery distance/time are priced from.
function BranchLocationField({ apiKey, value, pin, onText, onPin, error }) {
  const toast = useToast();
  const [locating, setLocating] = useState(false);

  const useCurrent = async () => {
    if (locating) return;
    setLocating(true);
    const pos = await currentPosition();
    setLocating(false);
    if (!pos) {
      toast.error(
        "Couldn't get this device's location — allow location access, or pick the shop from the map suggestions."
      );
      return;
    }
    onPin({ lat: pos.lat, lng: pos.lng, place_id: "", source: "gps" });
    if (!value.trim()) {
      onText(`${pos.lat.toFixed(6)}, ${pos.lng.toFixed(6)}`);
    }
  };

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <label
          htmlFor="location"
          className="block text-sm font-semibold text-slate-700 dark:text-slate-300"
        >
          Branch location
        </label>
        <button
          type="button"
          onClick={useCurrent}
          disabled={locating}
          className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-indigo-600 transition hover:text-indigo-500 disabled:opacity-60 dark:text-indigo-400 dark:hover:text-indigo-300"
        >
          {locating ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <LocateFixed className="h-3.5 w-3.5" />
          )}
          {locating ? "Locating…" : "Use current location"}
        </button>
      </div>
      <PlaceSuggestInput
        apiKey={apiKey}
        id="location"
        required
        value={value}
        onChange={(v) => {
          onText(v);
          // A retyped address no longer matches a map-picked pin; a
          // GPS/saved pin is independent of the label text.
          if (pin?.source === "pick") onPin(null);
        }}
        onPick={(p) => {
          onText(p.address || "");
          onPin(
            p.lat != null && p.lng != null
              ? {
                  lat: p.lat,
                  lng: p.lng,
                  place_id: p.placeId ?? "",
                  source: "pick",
                }
              : null
          );
        }}
        placeholder="e.g. Westlands, Nairobi"
        inputCls={locationInputCls}
      />
      {error ? (
        <p className="text-xs text-rose-500">{error}</p>
      ) : pin ? (
        <p className="flex items-center justify-between gap-2 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
          <span className="flex min-w-0 items-center gap-1.5">
            <BadgeCheck className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">
              Shop pinned — {Number(pin.lat).toFixed(5)},{" "}
              {Number(pin.lng).toFixed(5)} · rider trips start here
            </span>
          </span>
          <button
            type="button"
            onClick={() => onPin(null)}
            aria-label="Clear location pin"
            title="Clear pin"
            className="shrink-0 rounded p-0.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-white/10"
          >
            <X className="h-3 w-3" />
          </button>
        </p>
      ) : (
        <p className="text-[11px] text-slate-400 dark:text-slate-500">
          Type the location, pick a map suggestion, or use the current
          location — a pin lets riders see the expected trip distance and
          time.
        </p>
      )}
    </div>
  );
}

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
  const checking = useRef(false);

  useEscape(onClose);

  const attempt = async (pw) => {
    if (checking.current) return;
    checking.current = true;
    setError(null);
    setSubmitting(true);
    try {
      const data = await api(`/branches/${branch.id}/login/`, {
        method: "POST",
        body: { password: pw },
      });
      onDone(data);
    } catch (err) {
      const pwErr = err.data?.password;
      setError((Array.isArray(pwErr) ? pwErr[0] : pwErr) ?? err.message);
      // A wrong password wipes the boxes for a fresh try; other
      // failures keep the digits so the button can retry them.
      if (pwErr) setPassword("");
    } finally {
      checking.current = false;
      setSubmitting(false);
    }
  };

  const handleChange = (v) => {
    setPassword(v);
    setError(null);
    // Live check — the 6th digit submits without pressing the button.
    if (v.length === 6) attempt(v);
  };

  const submit = (e) => {
    e.preventDefault();
    if (!password) {
      setError("Enter the branch password.");
      return;
    }
    attempt(password);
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
              onChange={handleChange}
              autoComplete="off"
              autoFocus
              disabled={submitting}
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

const STOCK_SECTIONS = [
  {
    key: "COUNTER",
    label: "Counter stock",
    hint: "Items sold at the till.",
  },
  {
    key: "SHELF",
    label: "Shelf stock",
    hint: "Back-store items and production supplies.",
  },
];

function BranchRegisterModal({ onClose, onDone }) {
  const toast = useToast();
  const feats = useFeatureSections();
  const mapsApiKey = useMapsApiKey();
  // A switched-off store half isn't offered for cloning at all.
  const stockOn = {
    COUNTER: featureEnabled(feats, "store_counter"),
    SHELF: featureEnabled(feats, "store_shelf"),
  };
  const productionOn = featureEnabled(feats, "production_management");
  const [form, setForm] = useState(EMPTY_FORM);
  // The shop's pin — {lat, lng, place_id, source} — saved as the
  // riders' route-estimate origin.
  const [pin, setPin] = useState(null);
  const [sameStock, setSameStock] = useState({
    COUNTER: true,
    SHELF: true,
  });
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
        body: {
          ...form,
          ...(pin
            ? { place_id: pin.place_id, lat: pin.lat, lng: pin.lng }
            : {}),
          same_stock: {
            COUNTER: stockOn.COUNTER && sameStock.COUNTER,
            SHELF: stockOn.SHELF && sameStock.SHELF,
          },
        },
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
            <BranchLocationField
              apiKey={mapsApiKey}
              value={form.location}
              pin={pin}
              onText={setFieldValue("location")}
              onPin={setPin}
              error={errors.location}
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
            <div className="space-y-2 sm:col-span-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                Stock for this branch
              </p>
              {STOCK_SECTIONS.filter(({ key }) => stockOn[key]).map(
                ({ key, label, hint }) => (
                <div
                  key={key}
                  className="flex items-center justify-between gap-3 rounded-xl border border-slate-200/80 px-3.5 py-3 dark:border-white/10"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium">{label}</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {key === "SHELF" && !productionOn
                        ? "Back-store items."
                        : hint}
                    </p>
                  </div>
                  <div className="flex shrink-0 rounded-lg bg-slate-100 p-0.5 dark:bg-white/5">
                    {[
                      { v: true, label: "Copy main store" },
                      { v: false, label: "Start empty" },
                    ].map(({ v, label: opt }) => (
                      <button
                        key={opt}
                        type="button"
                        onClick={() =>
                          setSameStock((s) => ({ ...s, [key]: v }))
                        }
                        className={cx(
                          "rounded-md px-2.5 py-1 text-xs font-semibold transition",
                          sameStock[key] === v
                            ? "bg-white text-indigo-600 shadow-sm dark:bg-white/15 dark:text-indigo-300"
                            : "text-slate-500 hover:text-slate-700 dark:hover:text-slate-300"
                        )}
                      >
                        {opt}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
              <p className="text-[11px] leading-snug text-slate-400 dark:text-slate-500">
                Copied sections start with the main store's items at zero
                stock (serial numbers are not copied). "Start empty" lets
                the branch register its own unique items — either way each
                branch keeps its own catalog.
              </p>
              {errors.same_stock && (
                <p className="text-xs text-rose-600 dark:text-rose-400">
                  {errors.same_stock}
                </p>
              )}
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

function BranchEditModal({ branch, onClose, onDone }) {
  const toast = useToast();
  const mapsApiKey = useMapsApiKey();
  const [form, setForm] = useState({
    name: branch.name,
    location: branch.location,
    email: branch.email,
    contact: branch.contact ?? "",
    password: "",
  });
  // The saved shop pin, or a fresh one — "saved" keeps it through label
  // edits like a GPS pin does; clearing or re-pinning replaces it.
  const [pin, setPin] = useState(() =>
    branch.lat != null && branch.lng != null
      ? {
          lat: Number(branch.lat),
          lng: Number(branch.lng),
          place_id: branch.place_id ?? "",
          source: "saved",
        }
      : null
  );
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

  const save = async (e) => {
    e.preventDefault();
    setErrors({});
    setSaving(true);
    try {
      const body = { ...form };
      if (!body.password) delete body.password;
      // Always sent so a cleared pin genuinely clears the stored one.
      body.place_id = pin?.place_id ?? "";
      body.lat = pin?.lat ?? null;
      body.lng = pin?.lng ?? null;
      const updated = await api(`/branches/${branch.id}/`, {
        method: "PATCH",
        body,
      });
      onDone(updated);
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
              <Pencil className="h-4.5 w-4.5 text-indigo-600 dark:text-indigo-400" />
              <h3 className="font-display font-semibold">Edit branch</h3>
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
            onSubmit={save}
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
            <BranchLocationField
              apiKey={mapsApiKey}
              value={form.location}
              pin={pin}
              onText={setFieldValue("location")}
              onPin={setPin}
              error={errors.location}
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
                label="New 6-digit branch login password"
                name="password"
                masked
                value={form.password}
                onChange={setFieldValue("password")}
                hint="Leave blank to keep the current password."
                error={errors.password}
                autoComplete="new-password"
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
                Save changes
              </Button>
            </div>
          </form>
        </Card>
      </div>
    </div>,
    document.body
  );
}

function BranchSuspendModal({ branch, onClose, onDone }) {
  const toast = useToast();
  const [saving, setSaving] = useState(false);
  const suspending = !branch.is_suspended;

  useEscape(onClose);

  const confirm = async () => {
    setSaving(true);
    try {
      const updated = await api(`/branches/${branch.id}/`, {
        method: "PATCH",
        body: { suspended: suspending },
      });
      onDone(updated);
    } catch (err) {
      toast.error(err.message);
      setSaving(false);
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
              {suspending ? (
                <Ban className="h-4.5 w-4.5 text-rose-600 dark:text-rose-400" />
              ) : (
                <RotateCcw className="h-4.5 w-4.5 text-emerald-600 dark:text-emerald-400" />
              )}
              <h3 className="font-display font-semibold">
                {suspending ? "Suspend branch" : "Unsuspend branch"}
              </h3>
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
          <div className="space-y-4 p-5">
            <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              {suspending ? (
                <>
                  Suspend{" "}
                  <span className="font-semibold text-slate-700 dark:text-slate-200">
                    {branch.name}
                  </span>
                  ? It won't be able to sign in or sell — any till already
                  logged in loses access immediately. Its records stay
                  visible on the company dashboards.
                </>
              ) : (
                <>
                  Restore{" "}
                  <span className="font-semibold text-slate-700 dark:text-slate-200">
                    {branch.name}
                  </span>
                  ? It will be able to sign in and sell again.
                </>
              )}
            </p>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button
                type="button"
                variant="secondary"
                onClick={onClose}
                className="w-full sm:w-auto"
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant={suspending ? "danger" : "success"}
                loading={saving}
                onClick={confirm}
                className="w-full sm:w-auto"
              >
                {suspending ? (
                  <>
                    <Ban className="h-4 w-4" />
                    Suspend branch
                  </>
                ) : (
                  <>
                    <RotateCcw className="h-4 w-4" />
                    Unsuspend branch
                  </>
                )}
              </Button>
            </div>
          </div>
        </Card>
      </div>
    </div>,
    document.body
  );
}

function BranchTile({
  branch: b,
  index,
  onOpen,
  onEdit,
  onToggleSuspend,
  canEdit,
  canSuspend,
  opening,
}) {
  const t = TILE_TONES[index % TILE_TONES.length];
  const suspended = b.is_suspended;
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOpen();
        }
      }}
      style={{ animationDelay: `${Math.min(index, 10) * 60}ms` }}
      className={cx(
        "group relative animate-fade-up cursor-pointer overflow-hidden rounded-2xl border border-slate-200/80 bg-white p-5 text-left shadow-sm shadow-slate-900/[0.03] transition-all duration-300 hover:-translate-y-1 hover:shadow-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:border-white/10 dark:bg-white/[0.04] dark:shadow-none",
        suspended
          ? "hover:border-rose-200 hover:shadow-rose-600/[0.08] dark:hover:border-rose-400/30 dark:hover:bg-white/[0.07]"
          : "hover:border-indigo-200 hover:shadow-indigo-600/[0.08] dark:hover:border-indigo-400/30 dark:hover:bg-white/[0.07]"
      )}
    >
      <div
        className={cx(
          "pointer-events-none absolute -right-10 -top-10 h-32 w-32 rounded-full bg-gradient-to-br opacity-[0.07] blur-2xl transition-opacity duration-300 group-hover:opacity-[0.16]",
          suspended ? "from-slate-400 to-slate-500" : t.grad
        )}
      />
      <div className="relative flex items-start gap-3.5">
        <span
          className={cx(
            "flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br text-white shadow-md transition-transform duration-300 group-hover:-rotate-3 group-hover:scale-110",
            suspended
              ? "from-slate-400 to-slate-500 shadow-slate-500/30"
              : cx(t.grad, t.shadow)
          )}
        >
          <Store className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1 pt-0.5">
          <div className="flex items-center gap-2">
            <p className="truncate font-display font-semibold">{b.name}</p>
            {suspended && <Badge tone="rose">Suspended</Badge>}
          </div>
          <p className="mt-0.5 flex items-center gap-1 truncate text-xs text-slate-500 dark:text-slate-400">
            <MapPin className="h-3 w-3 shrink-0" />
            <span className="truncate">{b.location}</span>
            {b.lat != null && b.lng != null && (
              <BadgeCheck
                className="h-3.5 w-3.5 shrink-0 text-emerald-500"
                aria-label="Shop location pinned"
              />
            )}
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
      <div className="relative mt-4 flex items-center justify-between gap-2 border-t border-slate-100 pt-3 dark:border-white/5">
        {canEdit || canSuspend ? (
          <div className="flex items-center gap-1">
            {canEdit && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onEdit();
                }}
                className="rounded-lg p-1.5 text-slate-400 transition hover:bg-indigo-50 hover:text-indigo-600 dark:hover:bg-indigo-500/15 dark:hover:text-indigo-300"
                aria-label={`Edit ${b.name}`}
                title="Edit branch"
              >
                <Pencil className="h-3.5 w-3.5" />
              </button>
            )}
            {canSuspend && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleSuspend();
                }}
                className={cx(
                  "rounded-lg p-1.5 transition",
                  suspended
                    ? "text-slate-400 hover:bg-emerald-50 hover:text-emerald-600 dark:hover:bg-emerald-500/15 dark:hover:text-emerald-300"
                    : "text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-500/15 dark:hover:text-rose-300"
                )}
                aria-label={
                  suspended ? `Unsuspend ${b.name}` : `Suspend ${b.name}`
                }
                title={suspended ? "Unsuspend branch" : "Suspend branch"}
              >
                {suspended ? (
                  <RotateCcw className="h-3.5 w-3.5" />
                ) : (
                  <Ban className="h-3.5 w-3.5" />
                )}
              </button>
            )}
          </div>
        ) : (
          <span />
        )}
        {suspended ? (
          <span className="flex items-center gap-1 text-xs font-semibold text-rose-500 dark:text-rose-400">
            <Ban className="h-3.5 w-3.5" />
            Suspended
          </span>
        ) : (
          <span className="flex items-center gap-1 text-xs font-semibold text-indigo-600 dark:text-indigo-400">
            {opening ? "Opening…" : "Open dashboard"}
            {!opening && (
              <ChevronRight className="h-3.5 w-3.5 transition-transform duration-300 group-hover:translate-x-1" />
            )}
          </span>
        )}
      </div>
    </div>
  );
}

export default function MyBranches() {
  const { user } = useAuth();
  const feats = useFeatureSections();
  const toast = useToast();
  const navigate = useNavigate();
  const base = roleBase(user);
  const nav = mainNav(user, feats);
  const canRegister = !BRANCH_ROLES.has(user?.role);
  // Branch managers may edit their allocated branches' details (the
  // API scopes them via visible_branches); suspend stays company-only.
  const canEdit = canRegister || user?.role === "BRANCH_MANAGER";

  const [branches, setBranches] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);

  const [registering, setRegistering] = useState(false);
  const [openingId, setOpeningId] = useState(null); // member fast-switch
  const [unlocking, setUnlocking] = useState(null); // branch being unlocked
  const [editing, setEditing] = useState(null); // branch being edited
  const [suspending, setSuspending] = useState(null); // branch confirm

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

  const onEdited = (updated) => {
    setBranches((prev) =>
      prev.map((b) => (b.id === updated.id ? updated : b))
    );
    setEditing(null);
    toast.success(`Branch "${updated.name}" updated.`);
  };

  const onSuspended = (updated) => {
    setBranches((prev) =>
      prev.map((b) => (b.id === updated.id ? updated : b))
    );
    setSuspending(null);
    toast.success(
      updated.is_suspended
        ? `Branch "${updated.name}" suspended.`
        : `Branch "${updated.name}" unsuspended.`
    );
  };

  const openBranch = async (branch) => {
    if (branch.is_suspended) {
      toast.error(
        `"${branch.name}" is suspended — unsuspend it to open its dashboard.`
      );
      return;
    }
    // Allocated members switch straight in — no branch password.
    if (!branch.is_member) {
      setUnlocking(branch);
      return;
    }
    setOpeningId(branch.id);
    try {
      const data = await api(`/branches/${branch.id}/login/`, {
        method: "POST",
        body: {},
      });
      onLoggedIn(branch, data);
    } catch (err) {
      toast.error(err.message);
      setUnlocking(branch); // fall back to the password prompt
    } finally {
      setOpeningId(null);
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
      <div className="mx-auto max-w-6xl space-y-6">
        <PageHero
          icon={Store}
          title="My Branches"
          sub={
            canRegister
              ? "Register branches and open a branch dashboard to see the counter items on sale."
              : "Branches you're allocated to — open one to start selling."
          }
          className="mb-0"
        >
          {canRegister && (
            <Button onClick={() => setRegistering(true)}>
              <Plus className="h-4 w-4" />
              Register branch
            </Button>
          )}
        </PageHero>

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
                canEdit={canEdit}
                canSuspend={canRegister}
                opening={openingId === b.id}
                onOpen={() => openBranch(b)}
                onEdit={() => setEditing(b)}
                onToggleSuspend={() => setSuspending(b)}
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
      {editing && (
        <BranchEditModal
          branch={editing}
          onClose={() => setEditing(null)}
          onDone={onEdited}
        />
      )}
      {suspending && (
        <BranchSuspendModal
          branch={suspending}
          onClose={() => setSuspending(null)}
          onDone={onSuspended}
        />
      )}
    </DashboardLayout>
  );
}
