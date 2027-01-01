import {
  FilePenLine,
  Gift,
  HandCoins,
  Megaphone,
  PackageSearch,
  Quote,
  Search,
  Send,
  ShoppingBasket,
  Users,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { useToast } from "../context/ToastContext";
import ModalShell from "./ModalShell";
import { Badge, Button, Card, Spinner } from "./ui";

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

// One numbered stage of the compose flow — the badge sits on the
// vertical rail painted behind the steps so the modal reads as a
// top-to-bottom sequence.
function Step({ n, title, children }) {
  return (
    <section className="relative pl-10">
      <span className="absolute left-0 top-0 flex h-7 w-7 items-center justify-center rounded-full bg-indigo-600 text-xs font-bold text-white shadow-sm">
        {n}
      </span>
      <p className="pt-1.5 text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
        {title}
      </p>
      <div className="mt-3 space-y-3">{children}</div>
    </section>
  );
}

// Fills {placeholder} tokens the same way messaging.render does —
// unknown tokens stay verbatim so a typo is visible before sending.
const renderMsg = (text, ctx) =>
  (text || "").replace(/\{([a-z_]+)\}/g, (m, k) =>
    ctx && ctx[k] !== undefined && ctx[k] !== "" ? String(ctx[k]) : m
  );

export default function ComposeMessageModal({
  onClose,
  onSent,
  initialDraft,
}) {
  const toast = useToast();
  const msgRef = useRef(null);
  // One-shot: a draft restore sets the client marks itself, so the
  // params-change reset below must not wipe them on that commit.
  const skipMarkReset = useRef(false);

  const [kind, setKind] = useState("SALE");
  const [scope, setScope] = useState("all"); // all | item
  const [items, setItems] = useState([]); // {name, price} catalog
  const [itemQ, setItemQ] = useState("");
  const [item, setItem] = useState("");
  const [itemDrop, setItemDrop] = useState(false);
  const [offers, setOffers] = useState([]); // {name, price} rows
  // "Item restock offer" reveals the offer-items picker in step 2.
  const [msgType, setMsgType] = useState("general"); // general | restock
  const [offerQ, setOfferQ] = useState("");
  const [offerDrop, setOfferDrop] = useState(false);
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
  // Save-draft name prompt — the field lives here, not inline.
  const [naming, setNaming] = useState(false);

  const [audience, setAudience] = useState(null);
  const [audLoading, setAudLoading] = useState(false);
  const [audError, setAudError] = useState(null);
  const [showList, setShowList] = useState(false);
  const [clientQ, setClientQ] = useState("");
  const [sendAll, setSendAll] = useState(true);
  const [excluded, setExcluded] = useState(() => new Set());
  const [picked, setPicked] = useState(() => new Set());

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
        // Name → first-seen selling price (the same product is a row
        // per branch; the name is what receipts match on, the price
        // just prefills the offer input).
        const seen = new Map();
        for (const i of d ?? []) {
          if (i?.name && !seen.has(i.name)) {
            seen.set(i.name, i.min_selling_price ?? "");
          }
        }
        setItems(
          [...seen.entries()]
            .map(([name, price]) => ({ name, price }))
            .sort((a, b) => a.name.localeCompare(b.name))
        );
      })
      .catch(() => {});
  }, []);

  // The audience this filter set resolves to — previewed live, and the
  // same params the broadcast re-resolves server-side on send. Picked
  // offer items ride along twice: as `offers` (fills {item}/{offers}
  // with the keyed-in prices) and — under the item scope — as `items`
  // (the union buyers-of filter).
  const audParams = useCallback(() => {
    const p = new URLSearchParams();
    p.set("kind", kind);
    const picked = offers.filter((o) => o.name.trim());
    if (picked.length) {
      p.set(
        "offers",
        JSON.stringify(
          picked.map((o) => ({ name: o.name, price: o.price }))
        )
      );
    }
    if (scope === "item") {
      if (picked.length) {
        p.set("items", JSON.stringify(picked.map((o) => o.name)));
      } else if (item) {
        p.set("item", item);
      }
    }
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
  }, [kind, scope, item, offers, period, branch, followup, daysMin, amountMin]);

  // Item scope with nothing picked can't resolve — wait for a pick.
  const needsItem = scope === "item" && !item && !offers.length;

  useEffect(() => {
    if (needsItem) {
      setAudience(null);
      return;
    }
    let cancelled = false;
    setAudLoading(true);
    const t = setTimeout(() => {
      const p = audParams();
      const needle = clientQ.trim();
      if (needle) p.set("q", needle);
      // The collapsed box previews 50; the open pick list needs the
      // whole group so every client shows — not just the first page.
      if (showList) p.set("all", "1");
      api(`/communications/audience/?${p}`)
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
  }, [audParams, needsItem, clientQ, showList]);

  // A changed audience drops any armed send — re-read who's selected
  // before confirming.
  useEffect(() => {
    setConfirming(false);
  }, [audience]);

  // A new filter set is a new group — start everyone marked again.
  // (The client search isn't a filter: picks survive it so a client
  // found one way stays unmarked when the box clears.)
  useEffect(() => {
    if (!skipMarkReset.current) {
      setSendAll(true);
      setExcluded(new Set());
      setPicked(new Set());
    }
    setClientQ("");
  }, [audParams]);

  // The skip above is single-shot — clear it after every commit so a
  // draft whose filters match the current ones can't leave it armed
  // for the next manual change.
  useEffect(() => {
    skipMarkReset.current = false;
  });

  const kindDrafts = drafts.filter(
    (t) => t.event === kind || t.event === ""
  );

  const itemSuggestions = itemQ.trim()
    ? items
        .filter((it) =>
          it.name.toLowerCase().includes(itemQ.trim().toLowerCase())
        )
        .slice(0, 8)
    : [];

  const offerSuggestions = offerQ.trim()
    ? items
        .filter(
          (it) =>
            it.name.toLowerCase().includes(offerQ.trim().toLowerCase()) &&
            !offers.some((o) => o.name === it.name)
        )
        .slice(0, 8)
    : [];

  const addOffer = (it) => {
    if (offers.some((o) => o.name === it.name)) return;
    setOffers((o) => [
      ...o,
      {
        name: it.name,
        price: it.price === "" || it.price == null ? "" : String(it.price),
      },
    ]);
    setOfferQ("");
    setOfferDrop(false);
  };

  const setOfferPrice = (idx, price) =>
    setOffers((o) =>
      o.map((r, i) => (i === idx ? { ...r, price } : r))
    );

  const removeOffer = (name) =>
    setOffers((o) => o.filter((r) => r.name !== name));

  // A draft restores the whole send, not just the text — audience
  // kind/scope, offer rows, period, branch, the credit follow-up
  // filters and the per-client marks (client ids are sale.client FKs,
  // so they still resolve on a later session).
  const applyDraft = (tpl) => {
    const c = tpl.compose || {};
    skipMarkReset.current = true;
    if (tpl.event && KINDS.some((k) => k.value === tpl.event)) {
      setKind(tpl.event);
    }
    // Drafts saved before msg_type existed infer the type from
    // whether they carried offer rows.
    setMsgType(
      c.msg_type === "restock" || (!c.msg_type && (c.offers || []).length)
        ? "restock"
        : "general"
    );
    setScope(c.scope === "item" ? "item" : "all");
    setItem(c.item || "");
    setItemQ(c.item || "");
    setOffers(
      (Array.isArray(c.offers) ? c.offers : [])
        .filter((o) => o && o.name)
        .map((o) => ({
          name: o.name,
          price:
            o.price === "" || o.price == null ? "" : String(o.price),
        }))
    );
    setPeriod(c.period || "");
    setBranch(c.branch ? String(c.branch) : "");
    setFollowup(c.followup !== false);
    setDaysMin(c.days_min ?? "");
    setAmountMin(c.amount_min ?? "");
    setSendAll(c.send_all !== false);
    setExcluded(new Set(c.excluded || []));
    setPicked(new Set(c.picked || []));
    setDraftId(String(tpl.id));
    setMessage(tpl.message);
    setDraftName(tpl.name);
  };

  const pickDraft = (id) => {
    setDraftId(id);
    const tpl = drafts.find((t) => String(t.id) === String(id));
    if (tpl) applyDraft(tpl);
  };

  // Opened from the Drafts page — once the template list lands,
  // restore the saved send it points at (one-shot).
  const appliedDraft = useRef(false);
  useEffect(() => {
    if (appliedDraft.current || !initialDraft || !drafts.length) {
      return;
    }
    appliedDraft.current = true;
    const tpl = drafts.find(
      (t) => String(t.id) === String(initialDraft)
    );
    if (tpl) applyDraft(tpl);
  }, [drafts, initialDraft]);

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

  // The draft keeps the whole send — who it targets, on what
  // filters, and who was unmarked — so resuming it from the Drafts
  // page brings back the exact composition. A picked draft updates in
  // place (PATCH); a fresh one POSTs a new MANUAL template.
  const saveDraft = async () => {
    setSavingDraft(true);
    try {
      const body = {
        trigger: "MANUAL",
        event: kind,
        name: draftName.trim() || `${KINDS.find((k) => k.value === kind)?.label} draft`,
        message,
        status: "DRAFT",
        compose: {
          msg_type: msgType,
          scope,
          item: scope === "item" ? item : "",
          offers: offers
            .filter((o) => o.name.trim())
            .map((o) => ({ name: o.name, price: o.price })),
          period,
          branch,
          followup,
          days_min: daysMin,
          amount_min: amountMin,
          send_all: sendAll,
          excluded: [...excluded],
          picked: [...picked],
        },
      };
      const saved = draftId
        ? await api(`/communications/templates/${draftId}/`, {
            method: "PATCH",
            body,
          })
        : await api("/communications/templates/", {
            method: "POST",
            body,
          });
      setDrafts((d) =>
        draftId
          ? d.map((t) => (String(t.id) === String(saved.id) ? saved : t))
          : [...d, saved]
      );
      toast.success(
        `"${saved.name}" saved — resume it from Drafts when you're ready to send.`
      );
      onClose();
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
          items: p.get("items") ? JSON.parse(p.get("items")) : [],
          offers: p.get("offers") ? JSON.parse(p.get("offers")) : [],
          from: p.get("from") ?? "",
          branch: p.get("branch") ?? "",
          followup: p.get("followup") === "1",
          days_min: p.get("days_min") ?? "",
          amount_min: p.get("amount_min") ?? "",
          message,
          template: draftId || null,
          ...(sendAll
            ? excluded.size
              ? { exclude: [...excluded] }
              : {}
            : { only: [...picked] }),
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
  const matching = audience?.matching ?? count;
  const shown = audience?.clients ?? [];

  const isMarked = (id) =>
    sendAll ? !excluded.has(id) : picked.has(id);

  // sendAll keeps an `excluded` set (mark=false adds to it); picked
  // mode keeps a `picked` set (mark=true adds to it).
  const markIds = (ids, mark) => {
    setConfirming(false);
    const edit = (s, on) => {
      const next = new Set(s);
      ids.forEach((id) => (on ? next.add(id) : next.delete(id)));
      return next;
    };
    if (sendAll) setExcluded((s) => edit(s, !mark));
    else setPicked((s) => edit(s, mark));
  };

  const toggleClient = (id) => markIds([id], !isMarked(id));
  const setShown = (mark) => markIds(shown.map((c) => c.id), mark);

  const markAll = () => {
    setConfirming(false);
    setSendAll(true);
    setExcluded(new Set());
    setPicked(new Set());
  };

  const unmarkAll = () => {
    setConfirming(false);
    setSendAll(false);
    setPicked(new Set());
    setExcluded(new Set());
  };

  // sendAll = the whole resolved group minus unmarked rows; otherwise
  // only the rows the user ticked send.
  const effective = sendAll
    ? Math.max(0, count - excluded.size)
    : picked.size;
  const shownMarked = shown.filter((c) => isMarked(c.id)).length;
  const shownAll = shown.length > 0 && shownMarked === shown.length;
  // Marked clients pin to the top of the pick list so the current
  // selection is always visible without scrolling the group.
  const ordered = [
    ...shown.filter((c) => isMarked(c.id)),
    ...shown.filter((c) => !isMarked(c.id)),
  ];
  const segments = Math.max(1, Math.ceil(message.length / 160));

  // Offer rows fill {item}/{offers} locally too, so the preview
  // matches what messaging.render bakes into each client's ctx even
  // while the audience fetch is in flight.
  const offerCtx = offers.length
    ? {
        item: offers.map((o) => o.name).join(", "),
        offers: offers
          .map((o) =>
            o.price !== "" && o.price != null
              ? `${o.name} @ KES ${Number(o.price).toLocaleString("en-US", {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}`
              : o.name
          )
          .join(", "),
      }
    : {};
  const preview = audience?.sample_ctx
    ? renderMsg(message, { ...audience.sample_ctx, ...offerCtx })
    : "";

  return (
    <ModalShell
      icon={Megaphone}
      title="Compose message"
      sub="Text a group of clients — pick who, write once, each text fills in their own details."
      onClose={() => (naming ? setNaming(false) : onClose())}
      xl
    >
      <div className="relative space-y-6">
        {/* The rail the step badges sit on — the solid badges cover
            it where they land. */}
        <div
          aria-hidden
          className="pointer-events-none absolute bottom-8 left-3.5 top-8 w-px bg-slate-200 dark:bg-white/10"
        />

        {/* 1 — client group */}
        <Step n={1} title="Who should get it?">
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
        </Step>

        {/* 2 — the message */}
        <Step n={2} title="The message">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field
              label="Message type"
              hint="“Item restock offer” adds the items-on-offer picker."
            >
              <select
                value={msgType}
                onChange={(e) => {
                  const v = e.target.value;
                  setMsgType(v);
                  // Hidden offer rows would still feed {offers} and
                  // the item-buyer filter — drop them with the type.
                  if (v !== "restock") setOffers([]);
                }}
                className={fieldCls}
              >
                <option value="general">General message</option>
                <option value="restock">Item restock offer</option>
              </select>
            </Field>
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
          </div>

          {msgType === "restock" && (
            <div className="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50/60 p-3.5 dark:border-white/10 dark:bg-white/[0.03]">
              <SectionLabel>Items on offer</SectionLabel>
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  value={offerQ}
                  onChange={(e) => {
                    setOfferQ(e.target.value);
                    setOfferDrop(true);
                  }}
                  onFocus={() => setOfferDrop(true)}
                  onBlur={() => setTimeout(() => setOfferDrop(false), 150)}
                  placeholder="Add an item on offer — e.g. Bread…"
                  className={`${fieldCls} pl-9`}
                />
                {offerDrop && offerSuggestions.length > 0 && (
                  <ul className="absolute z-10 mt-1 max-h-48 w-full overflow-y-auto rounded-xl border border-slate-200 bg-white py-1 shadow-lg dark:border-white/10 dark:bg-slate-900">
                    {offerSuggestions.map((it) => (
                      <li key={it.name}>
                        <button
                          type="button"
                          onMouseDown={() => addOffer(it)}
                          className="flex w-full items-center gap-2 px-3.5 py-2 text-left text-sm hover:bg-indigo-50 dark:hover:bg-white/5"
                        >
                          <span className="min-w-0 flex-1 truncate">
                            {it.name}
                          </span>
                          {it.price !== "" && it.price != null && (
                            <span className="shrink-0 text-xs text-slate-400">
                              KES {Number(it.price).toLocaleString()}
                            </span>
                          )}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              {offers.length > 0 && (
                <ul className="space-y-2">
                  {offers.map((o, idx) => (
                    <li key={o.name} className="flex items-center gap-2">
                      <span className="min-w-0 flex-1 truncate rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium dark:border-white/10 dark:bg-white/5">
                        {o.name}
                      </span>
                      <div className="relative w-40 shrink-0">
                        <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-slate-400">
                          KES
                        </span>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={o.price}
                          onChange={(e) =>
                            setOfferPrice(idx, e.target.value)
                          }
                          placeholder="Offer price"
                          className={`${fieldCls} pl-11`}
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => removeOffer(o.name)}
                        aria-label={`Remove ${o.name}`}
                        className="shrink-0 rounded-lg p-2 text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-500 dark:hover:bg-rose-500/10"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <p className="text-xs text-slate-400">
                Pick the items on offer and key in their prices — drop{" "}
                <code>{"{offers}"}</code> or <code>{"{item}"}</code>{" "}
                into the message to include them, or target just their
                buyers below.
              </p>
            </div>
          )}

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
        </Step>

        {/* 3 — narrow the group */}
        <Step n={3} title="Narrow it down">
          <div className="flex flex-wrap gap-2">
            {[
              { v: "all", label: `All ${KINDS.find((k) => k.value === kind)?.label.toLowerCase()} clients` },
              {
                v: "item",
                label: offers.length
                  ? "Clients who bought the offer items"
                  : "Clients who bought an item",
              },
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

          {scope === "item" && offers.length > 0 && (
            <p className="text-xs text-slate-400">
              Reaches clients whose receipts include any of:{" "}
              <span className="font-semibold text-slate-500 dark:text-slate-300">
                {offers.map((o) => o.name).join(", ")}
              </span>
              .
            </p>
          )}

          {scope === "item" && !offers.length && (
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
                  {itemSuggestions.map((it) => (
                    <li key={it.name}>
                      <button
                        type="button"
                        onMouseDown={() => {
                          setItem(it.name);
                          setItemQ(it.name);
                          setItemDrop(false);
                        }}
                        className="block w-full px-3.5 py-2 text-left text-sm hover:bg-indigo-50 dark:hover:bg-white/5"
                      >
                        {it.name}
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
        </Step>

        {/* 4 — who it reaches */}
        <Step n={4} title="Who it reaches">
          <div className="rounded-xl border border-slate-200/80 bg-slate-50/60 px-4 py-3 dark:border-white/10 dark:bg-white/[0.03]">
            {needsItem ? (
              <p className="flex items-center gap-2 text-sm text-slate-500 dark:text-slate-400">
                <PackageSearch className="h-4 w-4 text-slate-400" />
                Pick an item to see its buyers.
              </p>
            ) : audLoading && !audience ? (
              <p className="flex items-center gap-2 text-sm text-slate-500 dark:text-slate-400">
                <Spinner className="h-4 w-4" /> Counting clients…
              </p>
            ) : audError && !audience ? (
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
                    {sendAll && !excluded.size
                      ? `${count} client${count === 1 ? "" : "s"} will get this`
                      : `${effective} of ${count} selected`}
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
                      {showList ? "Hide list" : "Pick clients"}
                    </span>
                  )}
                </button>
                {showList && count > 0 && (
                  <div className="space-y-1.5">
                    {audError && (
                      <p className="text-[11px] font-medium text-rose-500">
                        {audError} — showing the last results.
                      </p>
                    )}
                    <div className="flex items-center gap-1.5">
                      <div className="relative min-w-0 flex-1">
                        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                        <input
                          value={clientQ}
                          onChange={(e) => setClientQ(e.target.value)}
                          placeholder="Search clients — name or number…"
                          className="w-full rounded-lg border border-slate-200 bg-white py-1.5 pl-8 pr-2.5 text-xs font-medium shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-4 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-200 dark:focus:border-indigo-400"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={markAll}
                        disabled={sendAll && !excluded.size}
                        className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-[11px] font-semibold text-slate-600 transition-colors hover:bg-white disabled:opacity-50 dark:border-white/10 dark:text-slate-300 dark:hover:bg-white/10"
                      >
                        Mark all
                      </button>
                      <button
                        type="button"
                        onClick={unmarkAll}
                        disabled={!effective}
                        className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-[11px] font-semibold text-slate-600 transition-colors hover:bg-white disabled:opacity-50 dark:border-white/10 dark:text-slate-300 dark:hover:bg-white/10"
                      >
                        Unmark all
                      </button>
                    </div>
                    <label className="flex cursor-pointer items-center gap-2 px-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                      <input
                        type="checkbox"
                        checked={shownAll}
                        ref={(el) => {
                          if (el) {
                            el.indeterminate =
                              shownMarked > 0 && !shownAll;
                          }
                        }}
                        onChange={() => setShown(!shownAll)}
                        className="h-3.5 w-3.5 accent-indigo-600"
                      />
                      {audLoading
                        ? "Searching…"
                        : clientQ.trim()
                          ? `${matching} match “${clientQ.trim()}”`
                          : `${shown.length} shown`}
                      {" — "}
                      {shownMarked} marked
                    </label>
                    <ul className="scroll-slim max-h-64 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-100 bg-white dark:divide-white/5 dark:border-white/5 dark:bg-transparent">
                      {ordered.map((c) => {
                        const marked = isMarked(c.id);
                        return (
                          <li key={c.id}>
                            <label
                              className={`flex cursor-pointer items-center gap-3 px-3 py-1.5 text-xs ${marked ? "" : "opacity-50"}`}
                            >
                              <input
                                type="checkbox"
                                checked={marked}
                                onChange={() => toggleClient(c.id)}
                                className="h-3.5 w-3.5 shrink-0 accent-indigo-600"
                              />
                              <span className="min-w-0 flex-1 truncate font-medium">
                                {c.name}
                              </span>
                              <span className="tabular-nums text-slate-400">
                                {c.phone}
                              </span>
                              {kind === "CREDIT" &&
                                Number(c.balance) > 0 && (
                                  <Badge tone="amber">
                                    owes {c.balance}
                                    {c.days ? ` · ${c.days}d` : ""}
                                  </Badge>
                                )}
                            </label>
                          </li>
                        );
                      })}
                      {!shown.length && (
                        <li className="px-3 py-3 text-center text-[11px] text-slate-400">
                          No clients match “{clientQ.trim()}”.
                        </li>
                      )}
                      {matching > shown.length && (
                        <li className="px-3 py-1.5 text-center text-[11px] text-slate-400">
                          +{matching - shown.length} more
                          {clientQ.trim()
                            ? " match — keep typing to narrow"
                            : " — search to find a client"}
                        </li>
                      )}
                    </ul>
                  </div>
                )}
              </div>
            ) : null}
          </div>
        </Step>

        {/* 5 — save or send */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-4 dark:border-white/5">
          <p className="text-xs text-slate-400">
            {message.length} characters · ~{segments} SMS per client
          </p>
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm" onClick={onClose}>
              Cancel
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setNaming(true)}
              loading={savingDraft}
              disabled={!message.trim() || sending}
            >
              <FilePenLine className="h-4 w-4" />
              Save draft
            </Button>
            <Button
              size="sm"
              onClick={send}
              loading={sending}
              disabled={!message.trim() || !effective || savingDraft}
            >
              <Send className="h-4 w-4" />
              {confirming
                ? `Confirm — text ${effective} client${effective === 1 ? "" : "s"}`
                : "Send"}
            </Button>
          </div>
        </div>

        {/* Draft-name prompt — only pops up when the send is being
            saved; a blank name still auto-names. Sits above the
            compose modal (z-50) so Escape/backdrop land on it first
            via the wrapped onClose above. */}
        {naming && (
          <div className="fixed inset-x-0 top-0 z-[60] flex h-dvh items-center justify-center p-4">
            <div
              className="absolute inset-0 bg-slate-950/60 backdrop-blur-sm"
              onClick={() => setNaming(false)}
            />
            <Card className="relative w-full max-w-sm animate-menu-pop p-5 shadow-2xl shadow-slate-900/20 dark:bg-slate-900">
              <h4 className="font-display font-semibold">Save draft</h4>
              <p className="mt-1 text-xs text-slate-400">
                Shown on the Drafts page — blank auto-names.
              </p>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  saveDraft();
                }}
                className="mt-4 space-y-4"
              >
                <input
                  autoFocus
                  value={draftName}
                  onChange={(e) => setDraftName(e.target.value)}
                  placeholder="Draft name"
                  className={fieldCls}
                />
                <div className="flex justify-end gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setNaming(false)}
                  >
                    Cancel
                  </Button>
                  <Button type="submit" size="sm" loading={savingDraft}>
                    <FilePenLine className="h-4 w-4" />
                    Save draft
                  </Button>
                </div>
              </form>
            </Card>
          </div>
        )}
      </div>
    </ModalShell>
  );
}
