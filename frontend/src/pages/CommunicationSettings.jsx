import {
  AlertTriangle,
  Bike,
  ChartColumn,
  KeyRound,
  Megaphone,
  MessageSquareText,
  Pencil,
  Plus,
  Send,
  ShoppingBasket,
  Trash2,
  Warehouse,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import DashboardLayout from "../components/DashboardLayout";
import ModalShell from "../components/ModalShell";
import PageHero from "../components/PageHero";
import {
  Badge,
  Button,
  Card,
  ErrorState,
  PhoneInput,
  Spinner,
} from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { api } from "../lib/api";
import { commsNav } from "../lib/commsNav";

const TRIGGER_ORDER = [
  "CHECKOUT",
  "DELIVERY",
  "STOCK",
  "REPORT",
  "MANUAL",
];

const TRIGGER_ICONS = {
  CHECKOUT: ShoppingBasket,
  DELIVERY: Bike,
  STOCK: Warehouse,
  REPORT: ChartColumn,
  MANUAL: Megaphone,
};

const TRIGGER_TONES = {
  CHECKOUT: "indigo",
  DELIVERY: "sky",
  STOCK: "amber",
  REPORT: "violet",
  MANUAL: "fuchsia",
};

const fieldCls =
  "w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-900 shadow-sm transition-all focus:border-indigo-500 focus:outline-none focus:ring-4 focus:ring-indigo-500/15 disabled:opacity-60 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:focus:border-indigo-400";

function Field({ label, hint, children }) {
  return (
    <label className="block">
      <span className="block text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
        {label}
      </span>
      <span className="mt-1.5 block">{children}</span>
      {hint && (
        <span className="mt-1 block text-xs text-slate-400">{hint}</span>
      )}
    </label>
  );
}

function StatusToggle({ active, onChange, disabled }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={active}
      disabled={disabled}
      onClick={onChange}
      title={active ? "Active — click to draft" : "Draft — click to activate"}
      className="group inline-flex shrink-0 items-center gap-2 disabled:opacity-50"
    >
      <span
        className={`inline-flex h-6.5 w-12 items-center rounded-full transition-colors duration-200 group-focus-visible:ring-2 group-focus-visible:ring-indigo-500 ${
          active
            ? "bg-gradient-to-r from-emerald-500 to-teal-500 shadow-md shadow-emerald-600/25"
            : "bg-slate-300 dark:bg-white/15"
        }`}
      >
        <span
          className={`ml-0.5 h-5.5 w-5.5 rounded-full bg-white shadow ring-1 ring-black/10 transition-transform duration-200 ${
            active ? "translate-x-[22px]" : ""
          }`}
        />
      </span>
      <span
        className={`text-xs font-bold ${
          active
            ? "text-emerald-600 dark:text-emerald-400"
            : "text-slate-400"
        }`}
      >
        {active ? "Active" : "Draft"}
      </span>
    </button>
  );
}

// The edit/new-message popup — trigger + event pickers, the message
// body with clickable placeholder chips, recipients and the
// Active/Draft status, plus a test-send row.
function RecipientToggle({ label, hint, checked, onChange }) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-slate-200/80 px-4 py-3 dark:border-white/10">
      <span>
        <span className="block text-sm font-semibold">{label}</span>
        <span className="block text-xs text-slate-400">{hint}</span>
      </span>
      <input
        type="checkbox"
        checked={checked}
        onChange={onChange}
        className="h-4.5 w-4.5 accent-indigo-600"
      />
    </label>
  );
}

function TemplateModal({ tpl, meta, onClose, onSaved }) {
  const toast = useToast();
  const isNew = !tpl?.id;
  const [form, setForm] = useState({
    trigger: tpl?.trigger ?? "CHECKOUT",
    event: tpl?.event ?? "",
    name: tpl?.name ?? "",
    message: tpl?.message ?? "",
    status: tpl?.status ?? "DRAFT",
    send_to_client: tpl?.send_to_client ?? false,
    send_to_branch_phone: tpl?.send_to_branch_phone ?? false,
    send_to_branch_staff: tpl?.send_to_branch_staff ?? false,
    send_to_admin: tpl?.send_to_admin ?? false,
    recipients: tpl?.recipients ?? "",
  });
  const [saving, setSaving] = useState(false);
  const [testPhone, setTestPhone] = useState("");
  const [testing, setTesting] = useState(false);
  const msgRef = useRef(null);

  const metaFor = meta?.[form.trigger] ?? {};
  const clientTrigger = Boolean(metaFor.client);
  const manual = form.trigger === "MANUAL";
  const events = metaFor.events ?? [];

  const set = (key) => (e) =>
    setForm((s) => ({
      ...s,
      [key]: e.target.type === "checkbox" ? e.target.checked : e.target.value,
      // A trigger switch resets the event (the lists don't overlap).
      ...(key === "trigger" ? { event: "" } : {}),
    }));

  const insertToken = (key) => {
    const el = msgRef.current;
    const token = `{${key}}`;
    if (!el) {
      setForm((s) => ({ ...s, message: s.message + token }));
      return;
    }
    const { selectionStart: a, selectionEnd: b, value } = el;
    setForm((s) => ({
      ...s,
      message: value.slice(0, a) + token + value.slice(b),
    }));
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(a + token.length, a + token.length);
    });
  };

  const save = async () => {
    setSaving(true);
    try {
      const body = { ...form };
      if (!clientTrigger || manual) body.send_to_client = false;
      // Manual drafts pick their own audience in the Compose popup —
      // the trigger-recipient fields don't apply.
      if (manual) {
        body.send_to_branch_phone = false;
        body.send_to_branch_staff = false;
        body.send_to_admin = false;
        body.recipients = "";
      }
      const saved = await api(
        isNew
          ? "/communications/templates/"
          : `/communications/templates/${tpl.id}/`,
        { method: isNew ? "POST" : "PATCH", body }
      );
      toast.success(
        saved.status === "ACTIVE"
          ? "Saved — this message now sends when it triggers."
          : "Saved as draft — it stays silent until activated."
      );
      onSaved(saved);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  const sendTest = async () => {
    setTesting(true);
    try {
      // Unsaved edits can't be test-sent — save first so the test runs
      // the stored template.
      if (isNew) {
        toast.error("Save the message first, then send a test.");
        return;
      }
      const res = await api(`/communications/templates/${tpl.id}/test/`, {
        method: "POST",
        body: { phone: testPhone },
      });
      if (res.ok) {
        toast.success(`Test SMS sent to ${testPhone}.`);
      } else {
        toast.error(res.detail || "Test send failed.");
      }
    } catch (err) {
      toast.error(err.message);
    } finally {
      setTesting(false);
    }
  };

  return (
    <ModalShell
      icon={MessageSquareText}
      title={isNew ? "New message" : `Edit — ${tpl.name}`}
      sub={`${metaFor.label ?? form.trigger} · only Active messages send SMS`}
      onClose={onClose}
      wide
    >
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Trigger" hint={metaFor.hint}>
            <select
              value={form.trigger}
              onChange={set("trigger")}
              className={fieldCls}
            >
              {TRIGGER_ORDER.map((t) => (
                <option key={t} value={t}>
                  {meta?.[t]?.label ?? t}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Event">
            <select
              value={form.event}
              onChange={set("event")}
              className={fieldCls}
            >
              {events.map((e) => (
                <option key={e.value} value={e.value}>
                  {e.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Name" hint="A label for this message in the list.">
            <input
              value={form.name}
              onChange={set("name")}
              placeholder="e.g. Checkout thank-you"
              className={fieldCls}
            />
          </Field>
          <Field label="Status">
            <select
              value={form.status}
              onChange={set("status")}
              className={fieldCls}
            >
              <option value="DRAFT">Draft — saved but silent</option>
              <option value="ACTIVE">Active — sends SMS on trigger</option>
            </select>
          </Field>
        </div>

        <Field
          label="Message"
          hint="Tap a placeholder to insert it — it fills in when the message sends."
        >
          <textarea
            ref={msgRef}
            value={form.message}
            onChange={set("message")}
            rows={5}
            placeholder="Dear {client}, …"
            className={`${fieldCls} leading-relaxed`}
          />
        </Field>
        <div className="flex flex-wrap gap-1.5">
          {(metaFor.placeholders ?? []).map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => insertToken(p)}
              className="rounded-lg bg-indigo-50 px-2 py-1 font-mono text-[11px] font-semibold text-indigo-600 transition-colors hover:bg-indigo-100 dark:bg-indigo-500/10 dark:text-indigo-300 dark:hover:bg-indigo-500/20"
            >
              {`{${p}}`}
            </button>
          ))}
        </div>

        {/* Manual drafts pick their audience in the Compose popup —
            trigger recipients don't apply to them. */}
        {!manual && (
          <div className="space-y-3">
            <span className="block text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Send to
            </span>
            <div className="grid gap-2 sm:grid-cols-2">
              {clientTrigger && (
                <RecipientToggle
                  label="The client"
                  hint="Texts the phone on the receipt/delivery."
                  checked={form.send_to_client}
                  onChange={set("send_to_client")}
                />
              )}
              <RecipientToggle
                label="Branch's number"
                hint="The shop's contact number — e.g. for transfers and trades."
                checked={form.send_to_branch_phone}
                onChange={set("send_to_branch_phone")}
              />
              <RecipientToggle
                label="Branch staff"
                hint="Managers & store managers allocated to the branch — e.g. low stock."
                checked={form.send_to_branch_staff}
                onChange={set("send_to_branch_staff")}
              />
              <RecipientToggle
                label="Admins"
                hint="Every approved admin's phone — e.g. the till report."
                checked={form.send_to_admin}
                onChange={set("send_to_admin")}
              />
            </div>
            <Field
              label="Extra numbers"
              hint="Comma-separated — texted in addition to the picks above."
            >
              <input
                value={form.recipients}
                onChange={set("recipients")}
                placeholder="+254712345678, +254798765432"
                className={fieldCls}
              />
            </Field>
          </div>
        )}

        {!isNew && (
          <div className="flex items-end gap-2 rounded-xl border border-slate-100 bg-slate-50/60 p-3 dark:border-white/5 dark:bg-white/[0.03]">
            <div className="flex-1">
              <PhoneInput
                label="Send a test SMS"
                value={testPhone}
                onChange={(e) => setTestPhone(e.target.value)}
              />
            </div>
            <Button
              variant="secondary"
              size="sm"
              onClick={sendTest}
              loading={testing}
            >
              <Send className="h-3.5 w-3.5" />
              Test
            </Button>
          </div>
        )}

        <div className="flex items-center justify-end gap-2 border-t border-slate-100 pt-4 dark:border-white/5">
          <Button variant="ghost" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button size="sm" onClick={save} loading={saving}>
            {isNew ? "Create message" : "Save changes"}
          </Button>
        </div>
      </div>
    </ModalShell>
  );
}

export default function CommunicationSettings() {
  const { user } = useAuth();
  const toast = useToast();
  const location = useLocation();
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [editing, setEditing] = useState(null); // template or {trigger}
  const [toggling, setToggling] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(null);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    const d = await api("/communications/templates/");
    setData(d);
  }, []);

  useEffect(() => {
    load()
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, [load]);

  useEffect(() => {
    const want = location.state?.openTemplate;
    if (!want || !data?.templates) return;
    navigate(location.pathname, { replace: true, state: null });
    const tpl = data.templates.find((t) => t.id === want);
    if (tpl) setEditing(tpl);
  }, [data, location.pathname, location.state, navigate]);

  const byTrigger = {};
  for (const t of data?.templates ?? []) {
    (byTrigger[t.trigger] ??= []).push(t);
  }

  const flip = async (tpl) => {
    setToggling(tpl.id);
    try {
      const next = tpl.status === "ACTIVE" ? "DRAFT" : "ACTIVE";
      const saved = await api(`/communications/templates/${tpl.id}/`, {
        method: "PATCH",
        body: { status: next },
      });
      setData((d) => ({
        ...d,
        templates: d.templates.map((t) => (t.id === saved.id ? saved : t)),
      }));
      toast.success(
        next === "ACTIVE"
          ? `"${tpl.name}" activated — it will send when triggered.`
          : `"${tpl.name}" drafted — it no longer sends.`
      );
    } catch (err) {
      toast.error(err.message);
    } finally {
      setToggling(null);
    }
  };

  const remove = async () => {
    const tpl = confirmDelete;
    setDeleting(true);
    try {
      await api(`/communications/templates/${tpl.id}/`, {
        method: "DELETE",
      });
      setData((d) => ({
        ...d,
        templates: d.templates.filter((t) => t.id !== tpl.id),
      }));
      toast.success(`"${tpl.name}" deleted.`);
      setConfirmDelete(null);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setDeleting(false);
    }
  };

  const onSaved = (saved) => {
    setData((d) => {
      const exists = d.templates.some((t) => t.id === saved.id);
      return {
        ...d,
        templates: exists
          ? d.templates.map((t) => (t.id === saved.id ? saved : t))
          : [...d.templates, saved],
      };
    });
    setEditing(null);
  };

  const smsReady = data?.sms?.configured;

  return (
    <DashboardLayout nav={commsNav(user)} title="Comm. Settings">
      <div className="mx-auto max-w-4xl space-y-6">
        <PageHero
          icon={MessageSquareText}
          title="Communication Settings"
          sub="Pick a trigger, write the message, set it Active — only Active messages send an SMS."
        />

        {data && !smsReady && (
          <Card className="flex items-start gap-3 border-amber-300/60 bg-amber-50/60 p-4 dark:border-amber-400/30 dark:bg-amber-500/10">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-500" />
            <div className="text-sm text-amber-800 dark:text-amber-300">
              <p className="font-semibold">No SMS gateway configured</p>
              <p className="mt-0.5">
                Active messages will still log their attempts but the
                texts can't go out until the SMS provider, username and
                API key are set under{" "}
                <span className="inline-flex items-center gap-1 font-semibold">
                  <KeyRound className="h-3.5 w-3.5" /> Settings → API keys
                </span>
                .
              </p>
            </div>
          </Card>
        )}

        {loading ? (
          <div className="flex justify-center py-16">
            <Spinner className="h-8 w-8" />
          </div>
        ) : error ? (
          <Card>
            <ErrorState
              message={error}
              onRetry={() => {
                setLoading(true);
                setError(null);
                load()
                  .catch((e) => setError(e.message))
                  .finally(() => setLoading(false));
              }}
            />
          </Card>
        ) : (
          TRIGGER_ORDER.map((trigger) => {
            const meta = data?.meta?.[trigger] ?? {};
            const Icon = TRIGGER_ICONS[trigger] ?? MessageSquareText;
            const rows = byTrigger[trigger] ?? [];
            return (
              <Card key={trigger} className="overflow-hidden">
                <div className="flex items-center justify-between gap-3 border-b border-slate-200/80 bg-gradient-to-r from-indigo-500/[0.05] to-violet-500/[0.06] px-5 py-4 dark:border-white/5 dark:from-indigo-500/10 dark:to-violet-500/10">
                  <div className="flex items-center gap-3">
                    <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-600 to-violet-600 text-white shadow-md shadow-indigo-600/25">
                      <Icon className="h-4.5 w-4.5" />
                    </span>
                    <div>
                      <h3 className="font-display font-semibold">
                        {meta.label ?? trigger} messages
                      </h3>
                      <p className="text-xs text-slate-400">{meta.hint}</p>
                    </div>
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setEditing({ trigger })}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    New message
                  </Button>
                </div>
                {rows.length ? (
                  <ul className="divide-y divide-slate-100 dark:divide-white/5">
                    {rows.map((tpl) => (
                      <li key={tpl.id} className="space-y-2 px-5 py-4">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="font-semibold">{tpl.name}</p>
                          {tpl.event && (
                            <Badge tone={TRIGGER_TONES[trigger] ?? "slate"}>
                              {meta.events?.find(
                                (e) => e.value === tpl.event
                              )?.label ?? tpl.event}
                            </Badge>
                          )}
                          {tpl.send_to_client && (
                            <Badge tone="blue">To client</Badge>
                          )}
                          {tpl.send_to_branch_phone && (
                            <Badge tone="emerald">Branch phone</Badge>
                          )}
                          {tpl.send_to_branch_staff && (
                            <Badge tone="amber">Branch staff</Badge>
                          )}
                          {tpl.send_to_admin && (
                            <Badge tone="violet">Admins</Badge>
                          )}
                          <span className="ml-auto">
                            <StatusToggle
                              active={tpl.status === "ACTIVE"}
                              disabled={toggling === tpl.id}
                              onChange={() => flip(tpl)}
                            />
                          </span>
                        </div>
                        <p className="line-clamp-2 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                          {tpl.message}
                        </p>
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-400">
                          <span>
                            {tpl.trigger === "MANUAL"
                              ? "Compose draft"
                              : [
                                  tpl.send_to_client && "Client's phone",
                                  tpl.send_to_branch_phone &&
                                    "Branch phone",
                                  tpl.send_to_branch_staff &&
                                    "Branch staff",
                                  tpl.send_to_admin && "Admins",
                                ]
                                  .filter(Boolean)
                                  .join(" · ") ||
                                "No recipients set"}
                            {tpl.recipients
                              ? ` + ${tpl.recipients}`
                              : ""}
                          </span>
                          <span className="ml-auto flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setEditing(tpl)}
                              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 font-semibold text-indigo-600 transition-colors hover:bg-indigo-50 dark:text-indigo-400 dark:hover:bg-indigo-500/10"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDelete(tpl)}
                              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 font-semibold text-rose-500 transition-colors hover:bg-rose-50 dark:hover:bg-rose-500/10"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              Delete
                            </button>
                          </span>
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="px-5 py-6 text-sm text-slate-400">
                    No {meta.label?.toLowerCase() ?? trigger} messages yet —
                    add one and set it Active to start sending.
                  </p>
                )}
              </Card>
            );
          })
        )}
      </div>

      {editing && (
        <TemplateModal
          tpl={editing.id ? editing : null}
          meta={data?.meta}
          onClose={() => setEditing(null)}
          onSaved={onSaved}
        />
      )}

      {confirmDelete && (
        <ModalShell
          icon={Trash2}
          iconCls="bg-gradient-to-br from-rose-500 to-pink-600 shadow-rose-600/25"
          title={`Delete "${confirmDelete.name}"?`}
          sub="The message is removed; its log history stays."
          onClose={() => setConfirmDelete(null)}
        >
          <div className="flex items-center justify-end gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setConfirmDelete(null)}
            >
              Keep
            </Button>
            <Button
              variant="danger"
              size="sm"
              onClick={remove}
              loading={deleting}
            >
              Delete message
            </Button>
          </div>
        </ModalShell>
      )}
    </DashboardLayout>
  );
}
