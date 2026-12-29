import {
  Gift,
  HandCoins,
  Megaphone,
  PackageSearch,
  Quote,
  Search,
  Send,
  ShoppingBasket,
  Users,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { useToast } from "../context/ToastContext";
import ModalShell from "./ModalShell";
import { Badge, Button, Spinner } from "./ui";

// The client groups the broadcast can target — mirror of
// messaging.COMPOSE_KINDS (and the MANUAL drafts' `event` values).
const KINDS = [
  {
    value: "SALE",
    label: "Sales",
    hint: "Clients who bought",
    icon: ShoppingBasket,
    tone: "emerald",
  },
  {
    value: "CREDIT",
    label: "Credits",
    hint: "Clients on credit",
    icon: HandCoins,
    tone: "amber",
  },
  {
    value: "QUOTATION",
    label: "Quotations",
    hint: "Quoted clients",
    icon: Quote,
    tone: "sky",
  },
  {
    value: "GIFT",
    label: "Gifts",
    hint: "Gift recipients",
    icon: Gift,
    tone: "violet",
  },
];

const PERIODS = [
  { value: "", label: "All time" },
  { value: "7", label: "Last 7 days" },
  { value: "30", label: "Last 30 days" },
  { value: "90", label: "Last 90 days" },
  { value: "365", label: "Last 12 months" },
];

const fieldCls =
  "w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 shadow-sm transition-all placeholder:text-slate-400 hover:border-slate-300 focus:border-indigo-500 focus:outline-none focus:ring-4 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:placeholder:text-slate-500 dark:hover:border-white/20 dark:focus:border-indigo-400";

const chipTone = {
  emerald:
    "border-emerald-500/60 text-emerald-700 dark:border-emerald-400/50 dark:text-emerald-300",
  amber:
    "border-amber-500/60 text-amber-700 dark:border-amber-400/50 dark:text-amber-300",
  sky: "border-sky-500/60 text-sky-700 dark:border-sky-400/50 dark:text-sky-300",
  violet:
    "border-violet-500/60 text-violet-700 dark:border-violet-400/50 dark:text-violet-300",
};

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

function SectionLabel({ children }) {
  return (
    <p className="text-xs font-bold uppercase tracking-wider text-slate-400">
      {children}
    </p>
  );
}

// Fills {placeholder} tokens the same way messaging.render does —
// unknown tokens stay verbatim so a typo is visible before sending.
const renderMsg = (text, ctx) =>
  (text || "").replace(/\{([a-z_]+)\}/g, (m, k) =>
    ctx && ctx[k] !== undefined && ctx[k] !== "" ? String(ctx[k]) : m
  );

export default function ComposeMessageModal({ onClose, onSent }) {
  const toast = useToast();
  const msgRef = useRef(null);

  const [kind, setKind] = useState("SALE");
  const [scope, setScope] = useState("all"); // all | item
  const [items, setItems] = useState([]);
  const [itemQ, setItemQ] = useState("");
  const [item, setItem] = useState("");
  const [itemDrop, setItemDrop] = useState(false);
  const [period, setPeriod] = useState("");
  const [branch, setBranch] = useState("");
  const [branches, setBranches] = useState([]);
  const [followup, setFollowup] = useState(true);
  const [daysMin, setDaysMin] = useState("");
  const [amountMin, setAmountMin] = useState("");

  const [drafts, setDrafts] = useState([]);
  const [placeholders, setPlaceholders] = useState([]);
  const [draftId, setDraftId] = useState("");
  const [message, setMessage] = useState("");
  const [draftName, setDraftName] = useState("");
  const [savingDraft, setSavingDraft] = useState(false);

  const [audience, setAudience] = useState(null);
  const [audLoading, setAudLoading] = useState(false);
  const [audError, setAudError] = useState(null);
  const [showList, setShowList] = useState(false);

  const [sending, setSending] = useState(false);
  const [confirming, setConfirming] = useState(false);

  // Reference data — drafts (+ their placeholder meta), the item
  // catalog for the name picker, and the branch filter options.
  useEffect(() => {
    api("/communications/templates/")
      .then((d) => {
        setDrafts(
          (d?.templates ?? []).filter((t) => t.trigger === "MANUAL")
        );
        setPlaceholders(d?.meta?.MANUAL?.placeholders ?? []);
      })
      .catch(() => {});
    api("/branches/")
      .then((d) => setBranches(d ?? []))
      .catch(() => {});
    api("/items/")
      .then((d) => {
        const names = [
          ...new Set((d ?? []).map((i) => i.name).filter(Boolean)),
        ];
        names.sort((a, b) => a.localeCompare(b));
        setItems(names);
      })
      .catch(() => {});
  }, []);

  // The audience this filter set resolves to — previewed live, and the
  // same params the broadcast re-resolves server-side on send.
  const audParams = useCallback(() => {
    const p = new URLSearchParams();
    p.set("kind", kind);
    if (scope === "item" && item) p.set("item", item);
    if (period) {
      const d = new Date();
      d.setDate(d.getDate() - Number(period));
      p.set("from", d.toISOString().slice(0, 10));
    }
    if (branch) p.set("branch", branch);
    if (kind === "CREDIT" && followup) {
      p.set("followup", "1");
      if (daysMin !== "") p.set("days_min", daysMin);
      if (amountMin !== "") p.set("amount_min", amountMin);
    }
    return p;
  }, [kind, scope, item, period, branch, followup, daysMin, amountMin]);

  useEffect(() => {
    if (scope === "item" && !item) {
      setAudience(null);
      return;
    }
    let cancelled = false;
    setAudLoading(true);
    const t = setTimeout(() => {
      api(`/communications/audience/?${audParams()}`)
        .then((d) => {
          if (!cancelled) {
            setAudience(d);
            setAudError(null);
          }
        })
        .catch((err) => {
          if (!cancelled) setAudError(err.message);
        })
        .finally(() => !cancelled && setAudLoading(false));
    }, 350);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [audParams, scope, item]);

  // A changed audience drops any armed send — re-read who's selected
  // before confirming.
  useEffect(() => {
    setConfirming(false);
  }, [audience]);

  const kindDrafts = drafts.filter(
    (t) => t.event === kind || t.event === ""
  );

  const itemSuggestions = itemQ.trim()
    ? items
        .filter((n) => n.toLowerCase().includes(itemQ.trim().toLowerCase()))
        .slice(0, 8)
    : [];

  const pickDraft = (id) => {
    setDraftId(id);
    const tpl = drafts.find((t) => String(t.id) === String(id));
    if (tpl) {
      setMessage(tpl.message);
      setDraftName(tpl.name);
    }
  };

  const insertToken = (token) => {
    const el = msgRef.current;
    if (!el) {
      setMessage((m) => `${m}{${token}}`);
      return;
    }
    const { selectionStart: a, selectionEnd: b, value } = el;
    setMessage(value.slice(0, a) + `{${token}}` + value.slice(b));
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(a + token.length + 2, a + token.length + 2);
    });
  };

  const saveDraft = async () => {
    setSavingDraft(true);
    try {
      const body = {
        trigger: "MANUAL",
        event: kind,
        name: draftName.trim() || `${KINDS.find((k) => k.value === kind)?.label} draft`,
        message,
        status: "DRAFT",
      };
      const saved = await api("/communications/templates/", {
        method: "POST",
        body,
      });
      setDrafts((d) => [...d, saved]);
      setDraftId(String(saved.id));
      toast.success(`"${saved.name}" saved as a draft.`);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSavingDraft(false);
    }
  };

  const send = async () => {
    if (!confirming) {
      setConfirming(true);
      return;
    }
    setSending(true);
    try {
      const p = audParams();
      const res = await api("/communications/broadcast/", {
        method: "POST",
        body: {
          kind: p.get("kind"),
          item: p.get("item") ?? "",
          from: p.get("from") ?? "",
          branch: p.get("branch") ?? "",
          followup: p.get("followup") === "1",
          days_min: p.get("days_min") ?? "",
          amount_min: p.get("amount_min") ?? "",
          message,
          template: draftId || null,
        },
      });
      toast.success(
        `Sending to ${res.queued} client${res.queued === 1 ? "" : "s"}` +
          (res.skipped_phone
            ? ` — ${res.skipped_phone} skipped (no number)`
            : "") +
          ". The log fills in as they go out."
      );
      onSent?.();
      onClose();
    } catch (err) {
      toast.error(err.message);
      setConfirming(false);
    } finally {
      setSending(false);
    }
  };

  const count = audience?.count ?? 0;
  const segments = Math.max(1, Math.ceil(message.length / 160));
  const preview = audience?.sample_ctx
    ? renderMsg(message, audience.sample_ctx)
    : "";

  return (
    <ModalShell
      icon={Megaphone}
      title="Compose message"
      sub="Text a group of clients — pick who, write once, each text fills in their own details."
      onClose={onClose}
      xl
    >
      <div className="space-y-5">
        {/* 1 — client group */}
        <div className="space-y-2.5">
          <SectionLabel>Who should get it?</SectionLabel>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {KINDS.map((k) => {
              const Icon = k.icon;
              const active = kind === k.value;
              return (
                <button
                  key={k.value}
                  type="button"
                  onClick={() => setKind(k.value)}
                  className={`rounded-xl border-2 px-3 py-2.5 text-left transition-all ${
                    active
                      ? chipTone[k.tone] + " bg-slate-50 dark:bg-white/5"
                      : "border-slate-200 text-slate-500 hover:border-slate-300 dark:border-white/10 dark:text-slate-400 dark:hover:border-white/20"
                  }`}
                >
                  <Icon className="h-4.5 w-4.5" />
                  <p className="mt-1 text-sm font-bold">{k.label}</p>
                  <p className="text-[11px] text-slate-400">{k.hint}</p>
                </button>
              );
            })}
          </div>
        </div>

        {/* 2 — narrow the group */}
        <div className="space-y-3">
          <SectionLabel>Narrow it down</SectionLabel>
          <div className="flex flex-wrap gap-2">
            {[
              { v: "all", label: `All ${KINDS.find((k) => k.value === kind)?.label.toLowerCase()} clients` },
              { v: "item", label: "Clients who bought an item" },
            ].map((o) => (
              <button
                key={o.v}
                type="button"
                onClick={() => setScope(o.v)}
                className={`rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                  scope === o.v
                    ? "border-indigo-500 bg-indigo-50 text-indigo-700 dark:border-indigo-400 dark:bg-indigo-500/10 dark:text-indigo-300"
                    : "border-slate-200 text-slate-500 hover:border-slate-300 dark:border-white/10 dark:text-slate-400"
                }`}
              >
                {o.label}
              </button>
            ))}
          </div>

          {scope === "item" && (
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                value={itemQ}
                onChange={(e) => {
                  setItemQ(e.target.value);
                  setItem("");
                  setItemDrop(true);
                }}
                onFocus={() => setItemDrop(true)}
                onBlur={() => setTimeout(() => setItemDrop(false), 150)}
                placeholder="Search items — e.g. Bread…"
                className={`${fieldCls} pl-9`}
              />
              {itemDrop && itemSuggestions.length > 0 && (
                <ul className="absolute z-10 mt-1 max-h-48 w-full overflow-y-auto rounded-xl border border-slate-200 bg-white py-1 shadow-lg dark:border-white/10 dark:bg-slate-900">
                  {itemSuggestions.map((n) => (
                    <li key={n}>
                      <button
                        type="button"
                        onMouseDown={() => {
                          setItem(n);
                          setItemQ(n);
                          setItemDrop(false);
                        }}
                        className="block w-full px-3.5 py-2 text-left text-sm hover:bg-indigo-50 dark:hover:bg-white/5"
                      >
                        {n}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <p className="mt-1 text-xs text-slate-400">
                Only clients whose receipts include this item get the
                text{!items.length ? " — type the item name exactly as it appears on receipts" : ""}.
              </p>
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Period" hint="Which sales count toward the group.">
              <select
                value={period}
                onChange={(e) => setPeriod(e.target.value)}
                className={fieldCls}
              >
                {PERIODS.map((p) => (
                  <option key={p.value} value={p.value}>
                    {p.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Branch">
              <select
                value={branch}
                onChange={(e) => setBranch(e.target.value)}
                className={fieldCls}
              >
                <option value="">All branches</option>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </Field>
          </div>

          {kind === "CREDIT" && (
            <div className="space-y-3 rounded-xl border border-amber-200/70 bg-amber-50/50 p-3.5 dark:border-amber-400/20 dark:bg-amber-500/5">
              <label className="flex cursor-pointer items-center gap-2.5">
                <input
                  type="checkbox"
                  checked={followup}
                  onChange={(e) => setFollowup(e.target.checked)}
                  className="h-4 w-4 accent-indigo-600"
                />
                <span className="text-sm font-semibold">
                  Payment follow-up
                  <span className="ml-1.5 font-normal text-xs text-slate-400">
                    only clients who still owe
                  </span>
                </span>
              </label>
              {followup && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Owed for at least (days)">
                    <input
                      type="number"
                      min="0"
                      value={daysMin}
                      onChange={(e) => setDaysMin(e.target.value)}
                      placeholder="e.g. 30"
                      className={fieldCls}
                    />
                  </Field>
                  <Field label="Balance at least (KES)">
                    <input
                      type="number"
                      min="0"
                      value={amountMin}
                      onChange={(e) => setAmountMin(e.target.value)}
                      placeholder="e.g. 1000"
                      className={fieldCls}
                    />
                  </Field>
                </div>
              )}
            </div>
          )}
        </div>

        {/* 3 — who it reaches */}
        <div className="rounded-xl border border-slate-200/80 bg-slate-50/60 px-4 py-3 dark:border-white/10 dark:bg-white/[0.03]">
          {scope === "item" && !item ? (
            <p className="flex items-center gap-2 text-sm text-slate-500 dark:text-slate-400">
              <PackageSearch className="h-4 w-4 text-slate-400" />
              Pick an item to see its buyers.
            </p>
          ) : audLoading ? (
            <p className="flex items-center gap-2 text-sm text-slate-500 dark:text-slate-400">
              <Spinner className="h-4 w-4" /> Counting clients…
            </p>
          ) : audError ? (
            <p className="text-sm font-medium text-rose-500">{audError}</p>
          ) : audience ? (
            <div className="space-y-2">
              <button
                type="button"
                onClick={() => setShowList((s) => !s)}
                className="flex w-full items-center gap-2 text-left"
              >
                <Users className="h-4 w-4 text-indigo-500" />
                <span className="text-sm font-semibold">
                  {count} client{count === 1 ? "" : "s"} will get this
                </span>
                <span className="text-xs text-slate-400">
                  · {audience.matched_sales} matching receipt
                  {audience.matched_sales === 1 ? "" : "s"}
                  {audience.no_phone
                    ? ` · ${audience.no_phone} skipped (no number)`
                    : ""}
                </span>
                {count > 0 && (
                  <span className="ml-auto text-xs font-semibold text-indigo-600 dark:text-indigo-400">
                    {showList ? "Hide list" : "View list"}
                  </span>
                )}
              </button>
              {showList && count > 0 && (
                <ul className="scroll-slim max-h-40 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-100 bg-white dark:divide-white/5 dark:border-white/5 dark:bg-transparent">
                  {audience.clients.map((c) => (
                    <li
                      key={c.id}
                      className="flex items-center gap-3 px-3 py-1.5 text-xs"
                    >
                      <span className="min-w-0 flex-1 truncate font-medium">
                        {c.name}
                      </span>
                      <span className="tabular-nums text-slate-400">
                        {c.phone}
                      </span>
                      {kind === "CREDIT" && Number(c.balance) > 0 && (
                        <Badge tone="amber">
                          owes {c.balance}
                          {c.days ? ` · ${c.days}d` : ""}
                        </Badge>
                      )}
                    </li>
                  ))}
                  {count > audience.clients.length && (
                    <li className="px-3 py-1.5 text-center text-[11px] text-slate-400">
                      +{count - audience.clients.length} more
                    </li>
                  )}
                </ul>
              )}
            </div>
          ) : null}
        </div>

        {/* 4 — the message */}
        <div className="space-y-3">
          <SectionLabel>The message</SectionLabel>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Start from a draft">
              <select
                value={draftId}
                onChange={(e) => pickDraft(e.target.value)}
                className={fieldCls}
              >
                <option value="">Write from scratch…</option>
                {kindDrafts.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Save this as a draft">
              <div className="flex gap-2">
                <input
                  value={draftName}
                  onChange={(e) => setDraftName(e.target.value)}
                  placeholder="Draft name"
                  className={fieldCls}
                />
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={saveDraft}
                  loading={savingDraft}
                  disabled={!message.trim()}
                >
                  Save
                </Button>
              </div>
            </Field>
          </div>
          <textarea
            ref={msgRef}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            rows={4}
            placeholder="Dear {client}, …"
            className={`${fieldCls} leading-relaxed`}
          />
          <div className="flex flex-wrap gap-1.5">
            {placeholders.map((p) => (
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
          {message.trim() && preview && preview !== message && (
            <div className="rounded-xl bg-slate-50 p-3.5 text-xs leading-relaxed text-slate-600 dark:bg-white/5 dark:text-slate-300">
              <p className="mb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Preview — as {audience?.sample_ctx?.client} receives it
              </p>
              {preview}
            </div>
          )}
        </div>

        {/* 5 — send */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-4 dark:border-white/5">
          <p className="text-xs text-slate-400">
            {message.length} characters · ~{segments} SMS per client
          </p>
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm" onClick={onClose}>
              Cancel
            </Button>
            <Button
              size="sm"
              onClick={send}
              loading={sending}
              disabled={!message.trim() || !count}
            >
              <Send className="h-4 w-4" />
              {confirming
                ? `Confirm — text ${count} client${count === 1 ? "" : "s"}`
                : "Send"}
            </Button>
          </div>
        </div>
      </div>
    </ModalShell>
  );
}
