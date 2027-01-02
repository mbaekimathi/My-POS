import {
  BadgeCheck,
  Banknote,
  ChevronRight,
  CreditCard,
  FileText,
  Gift,
  Loader2,
  ReceiptText,
  ScanBarcode,
  Search,
  ShoppingBag,
  Smartphone,
  TriangleAlert,
  Undo2,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import DashboardLayout from "../components/DashboardLayout";
import DateFilter from "../components/DateFilter";
import KraViewToggle from "../components/KraViewToggle";
import {
  SessionCoverageNote,
  TillSessionSelect,
  useTillSessionRange,
} from "../components/TillSessionFilter";
import {
  EMPTY_RANGE,
  todayRange,
  useDateRange,
  withRange,
} from "../lib/dateRange";
import { useKraSample, useKraView } from "../lib/kraView";
import { useRequestGate } from "../lib/requestGate";
import ModalShell from "../components/ModalShell";
import PageHero from "../components/PageHero";
import PdfActions from "../components/PdfActions";
import ReceiptDetailModal from "../components/ReceiptDetailModal";
import ScanConfirmModal from "../components/ScanConfirmModal";
import {
  DeliveryBadge,
  KIND_TONES,
  PAYABLE_KINDS,
  PaymentStatusBadge,
  receiptStatusGroup,
} from "../components/receiptMeta";
import { Badge, Button, Card, ErrorState, Spinner } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { accountsNav } from "../lib/accountsNav";
import { api, roleBase } from "../lib/api";
import { receiptLabel } from "../lib/receiptNo";
import { PAYMENT_METHOD_MODES } from "../lib/posSettings";

const fmtNum = (v) =>
  Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 });

const fmtDT = (v) =>
  new Date(v).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

const selectCls =
  "rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm text-slate-900 shadow-sm transition-all hover:border-slate-300 focus:border-indigo-500 focus:outline-none focus:ring-4 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:hover:border-white/20 dark:focus:border-indigo-400";

const KIND_TABS = [
  { key: "SALE", label: "Sales", icon: ShoppingBag },
  { key: "CREDIT", label: "Credits", icon: CreditCard },
  { key: "GIFT", label: "Gifts", icon: Gift },
  { key: "QUOTATION", label: "Quotations", icon: FileText },
  { key: "", label: "All Receipts", icon: ReceiptText },
];

const MODE_ICONS = { CASH: Banknote, VISA: CreditCard };
const modeIcon = (mode) => MODE_ICONS[mode] ?? Smartphone;

// Collections summary — one card, two bands. The strip shows money
// collected inside the window on these receipts under their own till
// (the till report's "This till's receipts" row); the footer carries
// the reference figures that reconcile it: money belonging to this
// window collected elsewhere (other tills · earlier receipts ·
// confirmed later) and the expected collection — face value split
// Confirmed / Pending / Credits like the report's paper rows.
function MoneyInCard({ payTotals, session }) {
  const prior = payTotals.prior ?? {};
  const late = payTotals.late ?? {};
  const exp = payTotals.expected ?? {};
  const otherTotal =
    Number(payTotals.outside_total ?? 0) +
    Number(prior.total ?? 0) +
    Number(late.total ?? 0);
  const otherParts = [
    Number(payTotals.outside_total ?? 0) > 0 &&
      `${fmtNum(payTotals.outside_total)} under other tills`,
    Number(prior.total ?? 0) > 0 &&
      `+${fmtNum(prior.total)} earlier receipts`,
    Number(late.total ?? 0) > 0 &&
      `${fmtNum(late.total)} confirmed later`,
  ].filter(Boolean);
  const expParts = [
    ["confirmed", exp.confirmed, "text-emerald-600 dark:text-emerald-400"],
    ["pending", exp.pending, "text-amber-600 dark:text-amber-400"],
    ["credits", exp.credits, "text-violet-600 dark:text-violet-400"],
    ["owed", exp.owed, "text-rose-600 dark:text-rose-400"],
  ].filter(([, v]) => Number(v) > 0);
  return (
    <Card className="mb-4 overflow-hidden p-0">
      <div className="flex items-stretch overflow-x-auto scroll-slim">
        <div className="flex shrink-0 flex-col justify-center gap-0.5 bg-gradient-to-br from-indigo-600 to-violet-600 px-5 py-3.5 text-white">
          <span className="text-[10px] font-bold uppercase tracking-widest text-indigo-200">
            Money in
          </span>
          <span className="font-display text-xl font-bold leading-tight tabular-nums">
            {fmtNum(payTotals.session_total ?? 0)}
          </span>
          <span
            className="mt-0.5 max-w-44 text-[10px] font-medium leading-snug text-indigo-100"
            title={`${fmtNum(payTotals.total)} collected on these receipts across all sessions`}
          >
            {session ? "this till" : "this window"} · of{" "}
            {fmtNum(payTotals.total)} overall
          </span>
        </div>
        <div className="flex flex-1 items-stretch divide-x divide-slate-100 dark:divide-white/5">
          {PAYMENT_METHOD_MODES.map(([mode, label]) => {
            const amt = Number(payTotals.session_modes?.[mode] ?? 0);
            const Icon = modeIcon(mode);
            return (
              <div
                key={mode}
                className="flex min-w-[7.5rem] flex-1 flex-col justify-center gap-0.5 px-4 py-3"
              >
                <span className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide text-slate-400 dark:text-slate-500">
                  <Icon className="h-3 w-3" />
                  {label}
                </span>
                <span
                  className={`font-display text-base font-bold tabular-nums ${
                    amt
                      ? "text-slate-900 dark:text-slate-100"
                      : "text-slate-300 dark:text-slate-600"
                  }`}
                >
                  {fmtNum(amt)}
                </span>
              </div>
            );
          })}
        </div>
        <div className="flex shrink-0 flex-col justify-center gap-1 border-l border-slate-100 px-5 py-3 dark:border-white/5">
          <span className="text-[10px] font-bold uppercase tracking-widest text-slate-400 dark:text-slate-500">
            Receipts
          </span>
          <span className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs font-semibold">
            <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
              {payTotals.confirmed} confirmed
            </span>
            <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400">
              <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
              {payTotals.partial} partial
            </span>
            <span className="inline-flex items-center gap-1 text-slate-400 dark:text-slate-500">
              <span className="h-1.5 w-1.5 rounded-full bg-slate-300 dark:bg-slate-600" />
              {payTotals.pending} pending
            </span>
          </span>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-x-8 gap-y-1.5 border-t border-slate-100 px-5 py-2.5 text-xs dark:border-white/5">
        {otherTotal > 0 && (
          <span
            className="inline-flex flex-wrap items-baseline gap-x-2 gap-y-0.5"
            title="Money belonging to this window's receipts but collected under other tills, or earlier receipts settled this window"
          >
            <span className="text-[10px] font-bold uppercase tracking-widest text-slate-400 dark:text-slate-500">
              Other sessions
            </span>
            <span className="font-display font-bold tabular-nums text-amber-600 dark:text-amber-400">
              {fmtNum(otherTotal)}
            </span>
            <span className="text-[11px] text-slate-400 dark:text-slate-500">
              {otherParts.join(" · ")}
            </span>
          </span>
        )}
        {Number(exp.total ?? 0) > 0 && (
          <span
            className="inline-flex flex-wrap items-baseline gap-x-2 gap-y-0.5"
            title="Face value of the filtered receipts — the report's Confirmed / Pending / Credit rows"
          >
            <span className="text-[10px] font-bold uppercase tracking-widest text-slate-400 dark:text-slate-500">
              Expected
            </span>
            <span className="font-display font-bold tabular-nums text-slate-800 dark:text-slate-100">
              {fmtNum(exp.total)}
            </span>
            <span className="inline-flex flex-wrap items-baseline gap-x-1.5 text-[11px] text-slate-400 dark:text-slate-500">
              {expParts.map(([label, v, cls], i) => (
                <span key={label} className="inline-flex items-baseline gap-1">
                  {i > 0 && <span aria-hidden="true">·</span>}
                  {label}{" "}
                  <span className={`font-semibold tabular-nums ${cls}`}>
                    {fmtNum(v)}
                  </span>
                </span>
              ))}
            </span>
          </span>
        )}
      </div>
    </Card>
  );
}

const codeInputCls =
  "w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-center text-lg font-bold tracking-[0.4em] text-slate-900 shadow-sm transition-all hover:border-slate-300 focus:border-indigo-500 focus:outline-none focus:ring-4 focus:ring-indigo-500/15 disabled:opacity-60 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:hover:border-white/20 dark:focus:border-indigo-400";

// Bulk-action prompt over the ticked rows. The cash run needs no extra
// sign-off — the staff session records the payments, same as the
// payment form inside a receipt; the revert run refunds collected
// money, so the 6-digit code of an employee allowed to void receipts
// authorises the batch (like the detail modal's status change). The
// progress line and per-receipt failure list render the same either
// way.
function BulkRunModal({
  open,
  icon,
  iconCls,
  title,
  sub,
  hint,
  needsCode = false,
  running,
  progress,
  failures,
  onSubmit,
  submitLabel,
  submitVariant = "primary",
  onClose,
}) {
  const [code, setCode] = useState("");
  const [err, setErr] = useState(null);
  useEffect(() => {
    if (!open) return;
    setCode("");
    setErr(null);
  }, [open]);
  if (!open) return null;
  const attempt = (v) => {
    if (running) return;
    if (needsCode && !/^\d{6}$/.test(v)) {
      setErr("Enter the 6-digit code.");
      return;
    }
    setErr(null);
    onSubmit(v);
  };
  return (
    <ModalShell
      icon={icon}
      iconCls={iconCls}
      title={title}
      sub={sub}
      onClose={running ? () => {} : onClose}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          attempt(code);
        }}
        className="space-y-4"
      >
        <p className="text-xs text-slate-500 dark:text-slate-400">{hint}</p>
        {needsCode && (
          <input
            type="password"
            inputMode="numeric"
            maxLength={6}
            value={code}
            onChange={(e) => {
              const v = e.target.value.replace(/\D/g, "");
              setCode(v);
              if (v.length === 6) attempt(v);
            }}
            placeholder="——————"
            autoComplete="one-time-code"
            data-1p-ignore="true"
            data-lpignore="true"
            autoFocus
            disabled={running}
            className={codeInputCls}
          />
        )}
        {running && (
          <p className="flex items-center gap-2 text-xs font-semibold text-indigo-600 dark:text-indigo-300">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            Updating{" "}
            {Math.min(
              progress.done + failures.length + 1,
              progress.total
            )}{" "}
            of {progress.total}…
          </p>
        )}
        {failures.length > 0 && (
          <ul className="scroll-slim max-h-32 space-y-1 overflow-y-auto rounded-xl bg-rose-50/60 px-3 py-2 dark:bg-rose-500/10">
            {failures.map((f) => (
              <li
                key={f.receipt_no}
                className="text-xs font-medium text-rose-600 dark:text-rose-300"
              >
                {f.receipt_no} — {f.message}
              </li>
            ))}
          </ul>
        )}
        {err && <p className="text-sm text-rose-500">{err}</p>}
        <Button
          type="submit"
          variant={submitVariant}
          loading={running}
          className="w-full"
        >
          {submitLabel}
        </Button>
      </form>
    </ModalShell>
  );
}

export {
  DeliveryBadge,
  KIND_TONES,
  PAYABLE_KINDS,
  PaymentStatusBadge,
  STATUS_LABELS,
  STATUS_TONES,
} from "../components/receiptMeta";

export default function Receipts({
  nav: navProp,
  filterPersistKey = null,
  sampleView = false,
  etimsInvoice = false,
}) {
  const { user } = useAuth();
  const toast = useToast();
  const base = roleBase(user);

  const nav = navProp ?? accountsNav(base);

  const [searchParams] = useSearchParams();
  const [receipts, setReceipts] = useState([]);
  const [payTotals, setPayTotals] = useState(null);
  const [selected, setSelected] = useState(null);
  const [branches, setBranches] = useState([]);
  // Default is every branch + every kind — the accountant's branch is
  // not pre-picked here; the select can still filter to it. Drill-down
  // links (analytics day columns) can pre-pick branch/kind/status.
  const [branch, setBranch] = useState(
    () => searchParams.get("branch") || ""
  );
  const [kind, setKind] = useState(() => {
    const k = searchParams.get("kind") || "";
    return KIND_TABS.some((t) => t.key === k) ? k : "";
  });
  const [status, setStatus] = useState(() => {
    const s = searchParams.get("status") || "";
    return ["PENDING", "PARTIAL", "CONFIRMED"].includes(s) ? s : "";
  });
  const [conflictOnly, setConflictOnly] = useState(
    () => searchParams.get("conflict") === "1"
  );
  const [q, setQ] = useState("");
  const [qLive, setQLive] = useState("");
  // URL params seed the range for drill-down links (analytics day
  // columns → ?day= / ?from=&to=) — they suppress the session
  // auto-pick below so the deep link wins; a manual session pick
  // still overrides them.
  const [urlRange] = useState(() => {
    const d = searchParams.get("day");
    if (d && /^\d{4}-\d{2}-\d{2}$/.test(d)) return { from: d, to: d };
    const from = searchParams.get("from") || "";
    const to = searchParams.get("to") || "";
    return from || to ? { from, to } : EMPTY_RANGE;
  });
  // KRA pages (filterPersistKey) start on today; the accounts variant
  // starts unfiltered and lets the session auto-pick set the window.
  const { range, onRange } = useDateRange(
    urlRange.from || urlRange.to || !filterPersistKey
      ? urlRange
      : todayRange()
  );
  // Accounts receipts filter by till session; KRA pages pass
  // filterPersistKey and keep the shared calendar (the sessions fetch
  // is skipped for them entirely).
  const sessionFilter = !filterPersistKey;
  const {
    sessions,
    session,
    sessionId,
    pickSession,
    ready: sessionsReady,
  } = useTillSessionRange(
    onRange,
    sessionFilter,
    // A deep-linked ?day=/?from=&to= range wins over the session
    // auto-pick — the picker still loads ("All sessions" selected).
    !(urlRange.from || urlRange.to)
  );
  // A session's coverage window belongs to its branch — while one is
  // picked the branch filter follows it (a branch-less "general" till
  // scopes to all branches).
  const effBranch = session ? String(session.branch ?? "") : branch;
  const { view, selectView } = useKraView();
  const sampleMode = sampleView && view === "sample";
  const {
    data: sample,
    loading: sampleLoading,
    error: sampleError,
    reload: loadSample,
  } = useKraSample(range, { branch, enabled: sampleMode });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [scanOpen, setScanOpen] = useState(false);
  const [picked, setPicked] = useState(() => new Set());
  const [bulkOpen, setBulkOpen] = useState(null); // "cash" | "pending"
  const [bulk, setBulk] = useState(null);
  const bulkRunning = useRef(false);

  useEffect(() => {
    api("/branches/")
      .then(setBranches)
      .catch(() => setBranches([]));
  }, []);

  // Debounce the search — keystrokes refetch after 250ms idle.
  useEffect(() => {
    const t = setTimeout(() => setQLive(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);

  const gate = useRequestGate();
  const load = useCallback(async () => {
    const seq = gate.begin();
    setLoading(true);
    try {
      const params = withRange(range);
      params.set("summary", "1");
      if (effBranch) params.set("branch", effBranch);
      if (kind) params.set("kind", kind);
      if (conflictOnly) params.set("conflict", "1");
      if (qLive) params.set("q", qLive);
      const qs = params.toString();
      // The endpoint caps a page at 300 rows and answers `has_more` —
      // keep paging `offset` so the list holds the whole filtered set.
      // Rows land progressively: page 1 renders while the rest fetch.
      let all = [];
      let offset = 0;
      for (;;) {
        const data = await api(`/receipts/?${qs}&offset=${offset}`);
        // The mount-time unfiltered fetch can outlast the session
        // auto-pick's filtered one — drop whichever lost the race.
        if (!gate.isCurrent(seq)) return;
        const rows = data.rows ?? [];
        all = all.concat(rows);
        if (offset === 0) setPayTotals(data.payment_totals ?? null);
        setReceipts(all);
        if (!data.has_more || rows.length === 0) break;
        offset += rows.length;
      }
      setLoadError(null);
    } catch (err) {
      if (!gate.isCurrent(seq)) return;
      setLoadError(err.message);
      toast.error(err.message);
    } finally {
      if (gate.isCurrent(seq)) setLoading(false);
    }
  }, [effBranch, kind, conflictOnly, qLive, range, toast, gate]);

  useEffect(() => {
    // Wait for the session auto-pick before the first fetch — the
    // unfiltered mount query is pure waste once the window applies.
    if (!sampleMode && (!sessionFilter || sessionsReady)) load();
  }, [sampleMode, sessionFilter, sessionsReady, load]);

  // Tick boxes don't survive a filter change — the new list may not
  // hold the picked rows at all.
  useEffect(() => {
    setPicked(new Set());
  }, [effBranch, kind, status, conflictOnly, qLive, range, sampleMode]);

  const sampleReceipts = (
    sample?.categories.find((c) => c.key === "sales")?.rows ?? []
  )
    .map((r) => r.receipt)
    .filter(Boolean);

  const statusFilterable = !kind || PAYABLE_KINDS.has(kind);
  let visible = sampleMode ? sampleReceipts : receipts;
  if (sampleMode) {
    if (kind) visible = visible.filter((r) => r.kind === kind);
    if (conflictOnly)
      visible = visible.filter((r) => r.stock_conflict);
    if (qLive) {
      const needle = qLive.toLowerCase();
      visible = visible.filter(
        (r) =>
          (r.receipt_no ?? "").toLowerCase().includes(needle) ||
          (r.offline_receipt_no ?? "").toLowerCase().includes(needle) ||
          (r.client_name ?? r.trade_party_name ?? "")
            .toLowerCase()
            .includes(needle)
      );
    }
  }
  if (status && statusFilterable)
    visible = visible.filter(
      (r) => !r.is_cancelled && r.payment_status === status
    );
  // Pending/partial first, cancelled next, confirmed last — newest
  // first inside each group.
  visible = [...visible].sort(
    (a, b) =>
      receiptStatusGroup(a) - receiptStatusGroup(b) ||
      new Date(b.created_at) - new Date(a.created_at) ||
      b.id - a.id
  );
  const busy = sampleMode ? sampleLoading : loading;
  const err = sampleMode ? sampleError : loadError;
  const retry = sampleMode ? loadSample : load;

  // Generated receipts are numbered per filtered period — the detail
  // endpoint needs the same window the sample fetch used (range +
  // `branch`, not the session-scoped effBranch) to reproduce the
  // row's S… number.
  const genParams = withRange(range);
  if (branch) genParams.set("branch", branch);
  const genDetailQs = `?${genParams.toString()}`;

  // The KRA page's export — the PDF mirrors the list as filtered:
  // period + branch, the generated dataset under the sample toggle,
  // and the kind/search/status/conflict picks the page applies.
  const receiptsPdfParams = withRange(range);
  if (branch) receiptsPdfParams.set("branch", branch);
  if (sampleMode) receiptsPdfParams.set("view", "generated");
  if (kind) receiptsPdfParams.set("kind", kind);
  if (conflictOnly) receiptsPdfParams.set("conflict", "1");
  if (qLive) receiptsPdfParams.set("q", qLive);
  if (status && statusFilterable) receiptsPdfParams.set("status", status);
  const receiptsPdfPath = `/kra/receipts/pdf/?${receiptsPdfParams.toString()}`;

  /* ---------- multi-select: confirm as cash / revert to pending ---------- */

  // An unpaid payable row can take a bulk CASH payment for its full
  // balance; a confirmed row (stamped, or carrying collected money —
  // the backend's `receipt_status`) can be reverted to pending, which
  // refunds the money through its own channels. Generated sample rows
  // never mutate.
  const confirmable = (r) =>
    !r.generated &&
    PAYABLE_KINDS.has(r.kind) &&
    !r.is_cancelled &&
    Number(r.balance ?? 0) > 0;
  const revertible = (r) =>
    !r.generated &&
    !r.is_cancelled &&
    r.kind !== "QUOTATION" &&
    (r.is_confirmed || Number(r.amount_paid ?? 0) > 0);
  const selectable = (r) => confirmable(r) || revertible(r);
  const eligibleIds = visible.filter(selectable).map((r) => r.id);
  // The checkbox column only renders while the filtered list actually
  // holds a row an action can run on — sample data stays read-only.
  const bulkMode = !sampleMode && eligibleIds.length > 0;
  const pickedRows = visible.filter(
    (r) => picked.has(r.id) && selectable(r)
  );
  const selCash = pickedRows.filter(confirmable);
  const selRevert = pickedRows.filter(revertible);
  const allSelected =
    eligibleIds.length > 0 && eligibleIds.every((id) => picked.has(id));
  const toggleSelect = (r) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(r.id)) next.delete(r.id);
      else next.add(r.id);
      return next;
    });
  const toggleAll = () =>
    setPicked(allSelected ? new Set() : new Set(eligibleIds));

  // One pass over the ticked rows — each posts its own mutation and
  // its row updates in place. A receipt-specific error is collected
  // and the run continues; a `fatal` error (lost session, bad code,
  // network down) aborts the rest. Done rows leave the selection and
  // the list reloads afterwards — every change moves the money-in
  // totals.
  const runBulk = async (targets, call, fatal, okToast) => {
    if (bulkRunning.current) return;
    bulkRunning.current = true;
    const failures = [];
    const doneIds = new Set();
    setBulk({ done: 0, total: targets.length, failures, running: true });
    try {
      for (const r of targets) {
        try {
          const updated = await call(r);
          doneIds.add(r.id);
          setReceipts((prev) =>
            prev.map((x) =>
              x.id === updated.id ? { ...x, ...updated } : x
            )
          );
        } catch (err) {
          failures.push({ receipt_no: r.receipt_no, message: err.message });
          if (fatal(err)) {
            targets
              .slice(targets.indexOf(r) + 1)
              .forEach((t) =>
                failures.push({
                  receipt_no: t.receipt_no,
                  message: "Not attempted — " + err.message,
                })
              );
            break;
          }
        } finally {
          setBulk((b) =>
            b
              ? {
                  done: doneIds.size,
                  total: b.total,
                  failures: [...failures],
                  running: true,
                }
              : b
          );
        }
      }
    } finally {
      bulkRunning.current = false;
    }
    setPicked((prev) =>
      new Set([...prev].filter((id) => !doneIds.has(id)))
    );
    if (failures.length === 0) {
      setBulkOpen(null);
      setBulk(null);
      toast.success(okToast(doneIds.size));
    } else {
      setBulk({
        done: doneIds.size,
        total: targets.length,
        failures,
        running: false,
      });
      toast.error(
        `${doneIds.size} of ${targets.length} updated — review the failed receipts.`
      );
    }
    load();
  };

  // Each ticked unpaid receipt gets a CASH payment for its full
  // balance, recorded under the signed-in staff account — exactly
  // like the payment form inside the receipt. A closed-till refusal
  // is per-branch, so only auth/network failures abort the run.
  const runBulkCash = () =>
    runBulk(
      selCash,
      (r) =>
        api(`/receipts/${r.id}/`, {
          method: "POST",
          body: {
            payments: [
              { mode: "CASH", amount: String(Number(r.balance ?? 0)) },
            ],
          },
        }),
      (err) => err.network || err.status === 401 || err.status === 403,
      (n) =>
        `${n} receipt${n === 1 ? "" : "s"} confirmed — cash recorded.`
    );

  // Reverting to pending refunds whatever each receipt collected (one
  // compensating payment per channel) and clears the stamp — void
  // rights are needed, so the authorising code applies to the whole
  // batch. A branch-scoped approver may lack rights on some branches —
  // those rows fail individually; an invalid code stops the run.
  const runBulkRevert = (code) =>
    runBulk(
      selRevert,
      (r) =>
        api(`/receipts/${r.id}/status/`, {
          method: "POST",
          body: { status: "PENDING", code },
        }),
      (err) =>
        err.network || err.status === 401 || Boolean(err.data?.code),
      (n) =>
        `${n} receipt${n === 1 ? "" : "s"} reverted to pending — collected money returned.`
    );

  return (
    <DashboardLayout nav={nav} title="Receipts">
      <div className="mx-auto max-w-6xl">
        <PageHero
          icon={ReceiptText}
          title="Receipts"
          sub={
            sampleMode
              ? "Every point-of-sale receipt for the filtered period."
              : "Every point-of-sale receipt — click one to confirm its payment."
          }
        >
          <div className="relative w-full sm:w-72">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search no., client, employee, branch, M-Pesa code…"
              aria-label="Search receipts"
              className={`${selectCls} w-full pl-9`}
            />
          </div>
          <Button
            variant="secondary"
            className="w-full sm:w-auto"
            onClick={() => setScanOpen(true)}
          >
            <ScanBarcode className="h-4 w-4" />
            Scan to confirm
          </Button>
          {statusFilterable && (
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              className={`${selectCls} w-full sm:w-auto`}
              aria-label="Filter by payment status"
            >
              <option value="">All statuses</option>
              <option value="PENDING">Pending</option>
              <option value="PARTIAL">Partial</option>
              <option value="CONFIRMED">Confirmed</option>
            </select>
          )}
          <select
            value={effBranch}
            onChange={(e) => setBranch(e.target.value)}
            disabled={!!session}
            title={
              session
                ? "Branch comes from the picked till session"
                : undefined
            }
            className={`${selectCls} w-full sm:w-auto disabled:cursor-not-allowed disabled:opacity-60`}
            aria-label="Filter by branch"
          >
            <option value="">All branches</option>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name} — {b.location}
              </option>
            ))}
          </select>
        </PageHero>

        {!sampleMode && statusFilterable && payTotals?.receipts > 0 && (
          <MoneyInCard payTotals={payTotals} session={session} />
        )}

        <div className="mb-4 flex flex-wrap items-center gap-3">
          {sessionFilter && (!sessionsReady || sessions.length > 0) ? (
            <TillSessionSelect
              sessions={sessions}
              value={sessionId}
              onChange={pickSession}
            />
          ) : (
            <DateFilter
              onChange={onRange}
              persistKey={filterPersistKey}
              defaultMode={filterPersistKey ? "day" : "all"}
            />
          )}
          {sampleView && (
            <div className="ml-auto flex flex-wrap items-center gap-3">
              <PdfActions
                path={receiptsPdfPath}
                filename="receipts-report.pdf"
                title="Receipts"
              />
              <KraViewToggle view={view} onChange={selectView} />
            </div>
          )}
        </div>
        <SessionCoverageNote session={session} flat />

        <div className="mb-6 flex flex-wrap gap-1.5">
          {KIND_TABS.map((t) => {
            const active = kind === t.key;
            return (
              <button
                key={t.key || "ALL"}
                type="button"
                onClick={() => setKind(t.key)}
                className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-bold transition-all ${
                  active
                    ? "bg-gradient-to-b from-indigo-600 to-violet-600 text-white shadow-md shadow-indigo-600/25"
                    : "bg-slate-100 text-slate-500 hover:bg-slate-200 dark:bg-white/5 dark:text-slate-400 dark:hover:bg-white/10"
                }`}
              >
                <t.icon className="h-3.5 w-3.5" />
                {t.label}
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setConflictOnly((v) => !v)}
            title="Offline-synced receipts that oversold stock — review them"
            className={`ml-auto inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-bold transition-all ${
              conflictOnly
                ? "bg-amber-500 text-white shadow-md shadow-amber-600/25"
                : "bg-amber-50 text-amber-600 hover:bg-amber-100 dark:bg-amber-500/10 dark:text-amber-300 dark:hover:bg-amber-500/20"
            }`}
          >
            <TriangleAlert className="h-3.5 w-3.5" />
            Review stock
          </button>
        </div>

        {busy && visible.length === 0 ? (
          <div className="flex justify-center py-16">
            <Spinner />
          </div>
        ) : err && visible.length === 0 ? (
          <Card>
            <ErrorState message={err} onRetry={retry} />
          </Card>
        ) : visible.length === 0 ? (
          <Card className="flex flex-col items-center gap-2 px-6 py-16 text-center">
            <ReceiptText className="h-10 w-10 text-slate-300 dark:text-slate-600" />
            <p className="text-sm font-medium text-slate-500 dark:text-slate-400">
              No receipts found.
            </p>
          </Card>
        ) : (
          <Card className="overflow-hidden p-0">
            {/* Mobile: compact cards — fits the screen, no sideways scroll */}
            <ul className="divide-y divide-slate-100 sm:hidden dark:divide-white/5">
              {visible.map((r) => (
                <li
                  key={r.id}
                  onClick={() =>
                    setSelected({
                      id: r.id,
                      url:
                        r.generated && !r.detail
                          ? `/kra/generated/${r.id}/${genDetailQs}`
                          : null,
                      inline: r.detail ?? null,
                    })
                  }
                  className="cursor-pointer px-4 py-3.5 transition-colors hover:bg-indigo-50/60 dark:hover:bg-indigo-500/5"
                >
                  <div className="flex items-center gap-2">
                    {bulkMode && (
                      <input
                        type="checkbox"
                        checked={picked.has(r.id)}
                        disabled={!selectable(r)}
                        onClick={(e) => e.stopPropagation()}
                        onChange={() => toggleSelect(r)}
                        aria-label={`Select ${r.receipt_no}`}
                        className="h-4 w-4 shrink-0 accent-indigo-600 disabled:opacity-30"
                      />
                    )}
                    <p className="font-display text-sm font-bold">
                      {receiptLabel(r)}
                    </p>
                    <Badge tone={KIND_TONES[r.kind] ?? "slate"}>
                      {r.kind}
                    </Badge>
                    <span className="ml-auto font-semibold tabular-nums">
                      {fmtNum(r.total)}
                    </span>
                    <ChevronRight className="h-4 w-4 shrink-0 text-slate-300 dark:text-slate-600" />
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-slate-400">
                    <span className="truncate">{r.branch_name}</span>
                    <span aria-hidden="true">·</span>
                    <span>{fmtDT(r.created_at)}</span>
                    {(r.client_name || r.client_phone || r.trade_party_name) && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="truncate">
                          {[r.client_name || r.trade_party_name, r.client_phone]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                      </>
                    )}
                    {r.served_by_name && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="truncate">{r.served_by_name}</span>
                      </>
                    )}
                    {r.till?.id && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="truncate">
                          Till #{r.till.id}
                          {r.till.owner ? ` · ${r.till.owner}` : ""}
                          {r.till.open ? " · open" : ""}
                        </span>
                      </>
                    )}
                  </div>
                  {r.is_confirmed && (
                    <div className="mt-1 flex items-center gap-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                      <BadgeCheck className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">
                        Confirmed {fmtDT(r.confirmed_at)}
                        {r.confirmed_by_name
                          ? ` · ${r.confirmed_by_name}`
                          : ""}
                      </span>
                    </div>
                  )}
                  <div className="mt-1.5 flex items-center gap-1.5">
                    <PaymentStatusBadge
                      kind={r.kind}
                      status={r.payment_status}
                      cancelled={r.is_cancelled}
                    />
                    <DeliveryBadge delivery={r.delivery} />
                    {r.stock_conflict && (
                      <Badge tone="amber">Review stock</Badge>
                    )}
                    {etimsInvoice && r.tax_applied && (
                      <Badge tone="emerald">
                        Tax {fmtNum(r.tax_rate)}%
                      </Badge>
                    )}
                    {etimsInvoice && r.etims_rcpt_sign && (
                      <Badge tone="emerald" className="font-mono">
                        {r.etims_rcpt_sign}
                      </Badge>
                    )}
                  </div>
                </li>
              ))}
            </ul>

            {/* Tablet / desktop: table */}
            <div className="hidden overflow-x-auto scroll-slim sm:block">
              <table
                className={`w-full text-sm ${
                  etimsInvoice ? "min-w-[42rem]" : "min-w-[76rem]"
                }`}
              >
                <thead>
                  <tr className="border-b border-slate-200/80 bg-slate-50/60 text-left text-[10px] font-bold uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                    {bulkMode && (
                      <th className="w-10 px-3 py-3">
                        <input
                          type="checkbox"
                          checked={allSelected}
                          onChange={toggleAll}
                          onClick={(e) => e.stopPropagation()}
                          aria-label="Select all receipts"
                          title="Select all receipts"
                          className="h-4 w-4 accent-indigo-600"
                        />
                      </th>
                    )}
                    <th className="px-5 py-3">Receipt</th>
                    {!etimsInvoice && (
                      <>
                        <th className="px-4 py-3">Type</th>
                        <th className="px-4 py-3">Branch</th>
                        <th className="px-4 py-3">Client</th>
                      </>
                    )}
                    <th className="px-4 py-3">Date &amp; Time</th>
                    {!etimsInvoice && (
                      <th className="px-4 py-3">Employee</th>
                    )}
                    {!etimsInvoice && (
                      <th className="px-4 py-3">Till</th>
                    )}
                    <th className="px-4 py-3 text-right">Amount</th>
                    <th className="px-4 py-3">Status</th>
                    {!etimsInvoice && (
                      <th className="px-4 py-3">Confirmed by</th>
                    )}
                    {etimsInvoice && (
                      <th className="px-4 py-3 text-right">Tax</th>
                    )}
                    <th className="w-8 px-3 py-3" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                  {visible.map((r) => (
                    <tr
                      key={r.id}
                      onClick={() =>
                        setSelected({
                          id: r.id,
                          url:
                            r.generated && !r.detail
                              ? `/kra/generated/${r.id}/${genDetailQs}`
                              : null,
                          inline: r.detail ?? null,
                        })
                      }
                      className="cursor-pointer transition-colors hover:bg-indigo-50/60 dark:hover:bg-indigo-500/5"
                    >
                      {bulkMode && (
                        <td className="px-3 py-3.5">
                          <input
                            type="checkbox"
                            checked={picked.has(r.id)}
                            disabled={!selectable(r)}
                            onClick={(e) => e.stopPropagation()}
                            onChange={() => toggleSelect(r)}
                            aria-label={`Select ${r.receipt_no}`}
                            className="h-4 w-4 accent-indigo-600 disabled:opacity-30"
                          />
                        </td>
                      )}
                      <td className="px-5 py-3.5">
                        <span className="font-display font-bold">
                          {receiptLabel(r)}
                        </span>
                      </td>
                      {!etimsInvoice && (
                        <td className="px-4 py-3.5">
                          <Badge tone={KIND_TONES[r.kind] ?? "slate"}>
                            {r.kind}
                          </Badge>
                        </td>
                      )}
                      {!etimsInvoice && (
                        <td className="px-4 py-3.5 text-slate-500 dark:text-slate-400">
                          {r.branch_name}
                        </td>
                      )}
                      {!etimsInvoice && (
                        <td className="px-4 py-3.5">
                        {r.client_name || r.client_phone || r.trade_party_name ? (
                          <span className="flex flex-col gap-0.5">
                            <span className="font-semibold text-slate-700 dark:text-slate-300">
                              {r.client_name || r.trade_party_name || "—"}
                            </span>
                            {r.client_phone && (
                              <span className="text-[11px] text-slate-400 dark:text-slate-500">
                                {r.client_phone}
                              </span>
                            )}
                          </span>
                        ) : (
                          <span className="text-slate-300 dark:text-slate-600">
                            —
                          </span>
                        )}
                        </td>
                      )}
                      <td className="px-4 py-3.5 text-slate-500 dark:text-slate-400">
                        {fmtDT(r.created_at)}
                      </td>
                      {!etimsInvoice && (
                        <td className="px-4 py-3.5">
                          {r.served_by_name ?? (
                            <span className="text-slate-300 dark:text-slate-600">
                              —
                            </span>
                          )}
                        </td>
                      )}
                      {!etimsInvoice && (
                        <td className="px-4 py-3.5">
                          {r.till?.id ? (
                            <span className="flex flex-col gap-0.5">
                              <span className="font-semibold text-slate-700 dark:text-slate-300">
                                {r.till.owner ?? `Till #${r.till.id}`}
                              </span>
                              <span className="text-[11px] text-slate-400 dark:text-slate-500">
                                {r.till.owner ? `Till #${r.till.id} · ` : ""}
                                {r.till.open ? "Open" : "Closed"}
                              </span>
                            </span>
                          ) : r.till?.floating ? (
                            <Badge tone="amber">No till</Badge>
                          ) : (
                            <span className="text-slate-300 dark:text-slate-600">
                              —
                            </span>
                          )}
                        </td>
                      )}
                      <td className="px-4 py-3.5 text-right font-semibold tabular-nums">
                        {fmtNum(r.total)}
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <PaymentStatusBadge
                            kind={r.kind}
                            status={r.payment_status}
                            cancelled={r.is_cancelled}
                          />
                          <DeliveryBadge delivery={r.delivery} />
                          {r.stock_conflict && (
                            <Badge tone="amber">Review stock</Badge>
                          )}
                        </div>
                      </td>
                      {!etimsInvoice && (
                        <td className="px-4 py-3.5">
                          {r.is_confirmed ? (
                            <span className="flex flex-col gap-0.5">
                              <span className="font-semibold text-emerald-700 dark:text-emerald-300">
                                {r.confirmed_by_name ?? "Confirmed"}
                              </span>
                              <span className="text-[11px] text-slate-400 dark:text-slate-500">
                                {fmtDT(r.confirmed_at)}
                              </span>
                            </span>
                          ) : (
                            <span className="text-slate-300 dark:text-slate-600">
                              —
                            </span>
                          )}
                        </td>
                      )}
                      {etimsInvoice && (
                        <td className="px-4 py-3.5 text-right">
                          {r.tax_applied ? (
                            <span className="inline-flex flex-col items-end gap-0.5">
                              <span className="font-semibold tabular-nums">
                                {fmtNum(r.tax_amount)}
                              </span>
                              <span className="text-[11px] text-slate-400 dark:text-slate-500">
                                {fmtNum(r.tax_rate)}%
                              </span>
                            </span>
                          ) : (
                            <span className="text-slate-300 dark:text-slate-600">
                              —
                            </span>
                          )}
                        </td>
                      )}
                      <td className="px-3 py-3.5 text-slate-300 dark:text-slate-600">
                        <ChevronRight className="h-4 w-4" />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )}
      </div>

      {bulkMode && pickedRows.length > 0 && (
        <div className="pointer-events-none fixed inset-x-0 bottom-4 z-40 flex justify-center px-4">
          <div className="pointer-events-auto flex w-full max-w-xl flex-wrap items-center gap-3 rounded-2xl border border-slate-200 bg-white/95 px-4 py-3 shadow-xl shadow-slate-900/10 backdrop-blur dark:border-white/10 dark:bg-slate-900/95">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-bold text-slate-900 dark:text-slate-100">
                {pickedRows.length} receipt
                {pickedRows.length === 1 ? "" : "s"}
              </p>
              <p className="text-[11px] text-slate-400 dark:text-slate-500">
                {selCash.length > 0 && selRevert.length > 0
                  ? `${selCash.length} can confirm as cash · ${selRevert.length} can revert to pending`
                  : selRevert.length > 0
                    ? "Reverting refunds collected money — a void code authorises"
                    : "Confirm as cash — recorded under your account"}
              </p>
            </div>
            <Button
              variant="secondary"
              onClick={() => setPicked(new Set())}
            >
              Clear
            </Button>
            {selCash.length > 0 && (
              <Button onClick={() => setBulkOpen("cash")}>
                <Banknote className="h-4 w-4" />
                Confirm {selCash.length} as cash
              </Button>
            )}
            {selRevert.length > 0 && (
              <Button
                variant="danger"
                onClick={() => setBulkOpen("pending")}
              >
                <Undo2 className="h-4 w-4" />
                Revert {selRevert.length} to pending
              </Button>
            )}
          </div>
        </div>
      )}

      <BulkRunModal
        open={bulkOpen === "cash"}
        icon={Banknote}
        title="Confirm cash payments"
        sub={`${selCash.length} receipt${selCash.length === 1 ? "" : "s"}`}
        hint="Each ticked receipt gets a cash payment for its full balance — recorded under your account, like confirming it from the receipt itself."
        running={bulk?.running ?? false}
        progress={bulk ?? { done: 0, total: selCash.length }}
        failures={bulk?.failures ?? []}
        onSubmit={runBulkCash}
        submitLabel={`Confirm ${selCash.length} receipt${selCash.length === 1 ? "" : "s"} as cash`}
        onClose={() => {
          setBulkOpen(null);
          setBulk(null);
        }}
      />
      <BulkRunModal
        open={bulkOpen === "pending"}
        icon={Undo2}
        iconCls="bg-gradient-to-br from-amber-500 to-rose-500 shadow-rose-600/25"
        title="Revert receipts to pending"
        sub={`${selRevert.length} receipt${selRevert.length === 1 ? "" : "s"}`}
        hint="Each ticked receipt goes back to unpaid — money it collected is returned through the same channel and the confirmation stamp is removed. Enter the 6-digit code of an employee allowed to void receipts."
        needsCode
        running={bulk?.running ?? false}
        progress={bulk ?? { done: 0, total: selRevert.length }}
        failures={bulk?.failures ?? []}
        onSubmit={runBulkRevert}
        submitLabel={`Revert ${selRevert.length} receipt${selRevert.length === 1 ? "" : "s"} to pending`}
        submitVariant="danger"
        onClose={() => {
          setBulkOpen(null);
          setBulk(null);
        }}
      />

      {scanOpen && (
        <ScanConfirmModal
          onClose={() => setScanOpen(false)}
          onConfirmed={(r) => {
            setScanOpen(false);
            toast.success(
              r.already_confirmed
                ? `${receiptLabel(r.sale)} was already confirmed${
                    r.sale.confirmed_by_name
                      ? ` by ${r.sale.confirmed_by_name}`
                      : ""
                  }.`
                : `${receiptLabel(r.sale)} confirmed.`
            );
            setSelected({ id: r.sale.id });
            load();
          }}
        />
      )}

      <ReceiptDetailModal
        saleId={selected?.id ?? null}
        detailUrl={selected?.url ?? null}
        inlineSale={selected?.inline ?? null}
        onClose={() => setSelected(null)}
        onChanged={sampleMode ? loadSample : load}
        etimsInvoice={etimsInvoice}
      />
    </DashboardLayout>
  );
}
