import {
  ArrowRight,
  Check,
  ChevronDown,
  Inbox,
  Loader2,
  PackageCheck,
  ScanBarcode,
  Search,
  Truck,
  X,
} from "lucide-react";
import {
  Fragment,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { useToast } from "../context/ToastContext";
import { api } from "../lib/api";
import { withStockBranch } from "../lib/stockBranch";
import ModalShell from "./ModalShell";
import StockActionSelect from "./StockActionSelect";
import StockBranchPicker from "./StockBranchPicker";
import { Badge, Button, Card, ErrorState, Spinner } from "./ui";

const fmtNum = (v) =>
  Number(v).toLocaleString(undefined, { maximumFractionDigits: 6 });

const fmtDT = (v) =>
  new Date(v).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });

const firstErr = (d) => {
  if (!d) return null;
  if (typeof d === "string") return d;
  if (Array.isArray(d)) return firstErr(d[0]);
  if (typeof d === "object") return firstErr(Object.values(d)[0]);
  return String(d);
};

const fieldCls = (theme, extra = "") =>
  `w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 shadow-sm transition-all placeholder:text-slate-400 hover:border-slate-300 focus:outline-none focus:ring-4 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:placeholder:text-slate-500 dark:hover:border-white/20 ${theme.focus} ${extra}`;

const cellCls = (theme, extra = "") =>
  `w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-sm text-right tabular-nums text-slate-900 shadow-sm transition-all placeholder:text-slate-300 focus:outline-none focus:ring-2 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:placeholder:text-slate-600 ${theme.focus} ${extra}`;

const STATUS_TONE = {
  IN_TRANSIT: "amber",
  RECEIVED: "emerald",
  CANCELLED: "rose",
};

const STATUS_LABEL = {
  IN_TRANSIT: "IN TRANSIT",
  RECEIVED: "RECEIVED",
  CANCELLED: "CANCELLED",
};

// Stock status is conveyed by colouring the in-stock figure — no badge.
function qtyTone(item) {
  if (!item.track_stock) return "text-slate-400 dark:text-slate-500";
  const q = Number(item.stock_qty ?? 0);
  if (q <= 0) return "text-rose-600 dark:text-rose-400";
  const level = item.low_stock_alert
    ? Number(item.low_stock_level ?? 5)
    : 5;
  if (q <= level) return "text-amber-600 dark:text-amber-400";
  return "text-emerald-600 dark:text-emerald-400";
}

function FieldLabel({ children, required }) {
  return (
    <span className="block text-sm font-semibold text-slate-700 dark:text-slate-300">
      {children}
      {required && <span className="text-rose-500"> *</span>}
    </span>
  );
}

/* Checkbox chips for picking which dispatched serials actually arrived
   (or which available serials to send). */
function SerialChips({ options, selected, onToggle, tone = "indigo", taken }) {
  const cls =
    tone === "emerald"
      ? "border-emerald-500 bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
      : "border-indigo-500 bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300";
  return (
    <div className="flex flex-wrap gap-1.5">
      {options.map((s) => {
        const on = selected.has(s);
        const locked = !on && taken?.has(s);
        return (
          <button
            key={s}
            type="button"
            disabled={locked}
            title={locked ? "Picked for another branch" : undefined}
            onClick={() => onToggle(s)}
            className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 font-mono text-[11px] font-semibold transition-colors ${
              locked
                ? "cursor-not-allowed border-slate-200 text-slate-300 line-through dark:border-white/10 dark:text-slate-600"
                : on
                  ? cls
                  : "border-slate-200 text-slate-400 hover:border-slate-300 hover:text-slate-600 dark:border-white/10 dark:hover:border-white/25"
            }`}
          >
            {on && <Check className="h-3 w-3" />}
            {s}
          </button>
        );
      })}
    </div>
  );
}

/* Expandable per-line receive cell: qty input, or serial chips for
   serial-tracked lines. */
function ReceiveCell({ line, qty, onQty, serials, onSerials }) {
  const [open, setOpen] = useState(false);
  if (line.track_serials) {
    return (
      <div className="space-y-2">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1.5 text-xs font-semibold text-indigo-600 transition-colors hover:bg-indigo-100 dark:border-indigo-500/25 dark:bg-indigo-500/10 dark:text-indigo-300"
        >
          <ScanBarcode className="h-3.5 w-3.5" />
          {serials.size} of {line.serials_sent.length} serials
          <ChevronDown
            className={`h-3.5 w-3.5 transition-transform ${open ? "rotate-180" : ""}`}
          />
        </button>
        {open && (
          <SerialChips
            options={line.serials_sent}
            selected={serials}
            onToggle={(s) => onSerials(toggleSet(serials, s))}
          />
        )}
      </div>
    );
  }
  return (
    <input
      type="number"
      min="0"
      step="any"
      inputMode="decimal"
      value={qty}
      onChange={(e) => onQty(e.target.value)}
      aria-label={`Received quantity for ${line.item_name}`}
      className="w-24 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-right text-sm tabular-nums text-slate-900 shadow-sm focus:outline-none focus:ring-2 focus:ring-indigo-500/15 focus:border-indigo-500 dark:border-white/10 dark:bg-white/5 dark:text-slate-100"
    />
  );
}

const toggleSet = (set, v) => {
  const next = new Set(set);
  if (next.has(v)) next.delete(v);
  else next.add(v);
  return next;
};

function TransferStatus({ t }) {
  return (
    <Badge tone={STATUS_TONE[t.status] ?? "slate"}>
      {STATUS_LABEL[t.status] ?? t.status}
    </Badge>
  );
}

export default function StockTransferPanel({
  section,
  stockBranch,
  setStockBranch,
  items,
  itemsLoading,
  itemsError,
  onItemsReload,
  feed,
  theme,
}) {
  const toast = useToast();
  const [branches, setBranches] = useState(null);
  const [selBranches, setSelBranches] = useState([]); // destination branch ids
  const [note, setNote] = useState("");
  const [search, setSearch] = useState("");

  const [qty, setQty] = useState({}); // itemId -> branchId -> qty string
  const [picked, setPicked] = useState({}); // itemId -> branchId -> Set of serials
  const [pickOpen, setPickOpen] = useState({});
  const [scan, setScan] = useState({}); // itemId -> branchId -> scan string
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState(null);

  const [incoming, setIncoming] = useState([]);
  const [outgoing, setOutgoing] = useState([]);
  const [trfLoading, setTrfLoading] = useState(true);
  const [trfError, setTrfError] = useState(null);

  const [recvQty, setRecvQty] = useState({});
  const [recvSerials, setRecvSerials] = useState({});
  const [acting, setActing] = useState(null); // transfer id
  const [actingLine, setActingLine] = useState(null); // transfer line id
  const [badLines, setBadLines] = useState(new Set());
  const [receiveForId, setReceiveForId] = useState(null);
  const [actionError, setActionError] = useState({});

  const [detailsOpen, setDetailsOpen] = useState(false);
  const [cancelFor, setCancelFor] = useState(null);
  const [cancelNote, setCancelNote] = useState("");
  const [cancelling, setCancelling] = useState(false);

  useEffect(() => {
    let live = true;
    api("/branches/")
      .then((rows) => live && setBranches(rows))
      .catch(() => live && setBranches([]));
    return () => {
      live = false;
    };
  }, []);

  const scopeId = stockBranch === "" ? null : Number(stockBranch);
  const targets = (branches ?? []).filter((b) => b.id !== scopeId);

  const loadTransfers = useCallback(
    async ({ silent = false } = {}) => {
      if (!silent) setTrfLoading(true);
      try {
        const [inc, out] = await Promise.all([
          api(withStockBranch("/transfers/?direction=in", stockBranch)),
          api(withStockBranch("/transfers/?direction=out", stockBranch)),
        ]);
        setIncoming(inc);
        setOutgoing(out);
        setTrfError(null);
      } catch (err) {
        setTrfError(err.message);
      } finally {
        setTrfLoading(false);
      }
    },
    [stockBranch]
  );

  useEffect(() => {
    loadTransfers();
    setQty({});
    setPickOpen({});
    setScan({});
    setRecvQty({});
    setRecvSerials({});
    setActingLine(null);
    setBadLines(new Set());
    setReceiveForId(null);
    setSendError(null);
    setActionError({});
    setSelBranches([]);
  }, [loadTransfers]);

  useEffect(() => {
    if (feed?.version != null) loadTransfers({ silent: true });
  }, [feed?.version, loadTransfers]);

  /* Picked serials persist per section/branch until the user clears
     them (or the transfer dispatches) — a reload or branch switch
     never loses a scanned list. */
  const pickedKey = `ma_transfer_serials_${section}_${stockBranch}`;
  const pickedKeyRef = useRef(null);
  useEffect(() => {
    try {
      const raw =
        JSON.parse(localStorage.getItem(pickedKey) ?? "{}") ?? {};
      const next = {};
      for (const [iid, per] of Object.entries(raw))
        next[iid] = Object.fromEntries(
          Object.entries(per).map(([bid, arr]) => [bid, new Set(arr)])
        );
      setPicked(next);
    } catch {
      setPicked({});
    }
    pickedKeyRef.current = pickedKey;
  }, [pickedKey]);
  useEffect(() => {
    if (pickedKeyRef.current !== pickedKey) return;
    try {
      const out = {};
      for (const [iid, per] of Object.entries(picked))
        out[iid] = Object.fromEntries(
          Object.entries(per).map(([bid, set]) => [bid, [...set]])
        );
      localStorage.setItem(pickedKey, JSON.stringify(out));
    } catch {
      /* storage full/blocked — picking still works in memory */
    }
  }, [picked, pickedKey]);

  const query = search.trim().toUpperCase();
  const sectionItems = items
    .filter((i) => i.section === section)
    .filter(
      (i) =>
        !query ||
        i.name.includes(query) ||
        (i.category?.name ?? "").includes(query)
    );

  const branchById = (id) => (branches ?? []).find((b) => b.id === id);
  const selBranchObjs = selBranches
    .map((id) => branchById(id))
    .filter(Boolean);

  const toggleBranch = (id) =>
    setSelBranches((prev) =>
      prev.includes(id) ? prev.filter((b) => b !== id) : [...prev, id]
    );

  /* Lines are computed from every item in the section — not just the
     search-visible ones — so filtering the table never drops entered
     quantities. Each selected destination branch contributes its own
     line per item. */
  const lines = items
    .filter((i) => i.section === section)
    .flatMap((i) =>
      selBranches
        .map((bid) =>
          i.track_serials
            ? {
                item: i,
                branchId: bid,
                serials: [...(picked[i.id]?.[bid] ?? [])],
              }
            : {
                item: i,
                branchId: bid,
                qty: Number(qty[i.id]?.[bid]) || 0,
              }
        )
        .filter((l) => (l.serials ? l.serials.length > 0 : l.qty > 0))
    );
  const lineQtyTotal = lines.reduce(
    (s, l) => s + (l.serials ? l.serials.length : l.qty),
    0
  );
  const dispatchCount = new Set(lines.map((l) => l.branchId)).size;

  /* An item is over-committed when the SUM across all destination
     branches beats what is on the shelf. */
  const overItemIds = new Set(
    items
      .filter(
        (i) => i.section === section && !i.track_serials && i.track_stock
      )
      .filter(
        (i) =>
          selBranches.reduce(
            (s, bid) => s + (Number(qty[i.id]?.[bid]) || 0),
            0
          ) > Number(i.stock_qty ?? 0)
      )
      .map((i) => i.id)
  );
  const overNames = items
    .filter((i) => overItemIds.has(i.id))
    .map((i) => i.name);

  const movable = (i) => !i.is_suspended;

  const pickedFor = (item, branchId) =>
    picked[item.id]?.[branchId] ?? new Set();
  /* Serials already claimed by another destination branch. */
  const pickedElsewhere = (item, branchId) =>
    new Set(
      Object.entries(picked[item.id] ?? {})
        .filter(([bid]) => Number(bid) !== branchId)
        .flatMap(([, serials]) => [...serials])
    );
  const pickedTotal = (item) =>
    Object.values(picked[item.id] ?? {}).reduce((s, set) => s + set.size, 0);

  const addScan = (item, branchId, raw) => {
    const s = raw.trim().toUpperCase();
    if (!s) return;
    const available = item.available_serials ?? item.serials ?? [];
    if (!available.includes(s)) {
      toast.error(`Serial ${s} is not available on ${item.name}.`);
      return;
    }
    if (pickedElsewhere(item, branchId).has(s)) {
      const otherBid = Number(
        Object.keys(picked[item.id] ?? {}).find((bid) =>
          picked[item.id][bid].has(s)
        )
      );
      toast.error(
        `Serial ${s} is already picked for ${branchById(otherBid)?.name ?? "another branch"}.`
      );
      return;
    }
    setPicked((p) => ({
      ...p,
      [item.id]: {
        ...(p[item.id] ?? {}),
        [branchId]: toggleSet(p[item.id]?.[branchId] ?? new Set(), s),
      },
    }));
    setScan((m) => ({
      ...m,
      [item.id]: { ...(m[item.id] ?? {}), [branchId]: "" },
    }));
  };

  /* Shared serial-picker button + expandable per-branch chip box — used by
     both the mobile list and the desktop table so they behave the same. */
  const serialButton = (item, count) => (
    <button
      type="button"
      onClick={() =>
        setPickOpen((m) => ({ ...m, [item.id]: !m[item.id] }))
      }
      disabled={!movable(item)}
      className={`inline-flex w-32 items-center justify-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed ${
        count > 0
          ? "border-indigo-500 bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300"
          : "border-slate-200 text-slate-500 hover:border-indigo-300 hover:text-indigo-600 dark:border-white/10 dark:text-slate-400"
      }`}
    >
      <ScanBarcode className="h-3.5 w-3.5" />
      {count} serial{count === 1 ? "" : "s"}
      <ChevronDown
        className={`h-3.5 w-3.5 transition-transform ${pickOpen[item.id] ? "rotate-180" : ""}`}
      />
    </button>
  );

  const serialPickerBox = (item, available) => (
    <div className="space-y-3 rounded-xl border border-indigo-200/70 bg-indigo-50/40 p-3 dark:border-indigo-500/20 dark:bg-indigo-500/[0.05]">
      {selBranchObjs.length === 0 ? (
        <p className="text-xs text-slate-400">
          Pick destination branches in the details panel first.
        </p>
      ) : (
        selBranchObjs.map((b) => (
          <div key={b.id} className="space-y-2">
            <p className="text-[11px] font-bold uppercase tracking-wide text-indigo-600 dark:text-indigo-300">
              {b.name}
            </p>
            {available.length > 0 ? (
              <SerialChips
                options={available}
                selected={pickedFor(item, b.id)}
                taken={pickedElsewhere(item, b.id)}
                onToggle={(s) =>
                  setPicked((p) => ({
                    ...p,
                    [item.id]: {
                      ...(p[item.id] ?? {}),
                      [b.id]: toggleSet(
                        p[item.id]?.[b.id] ?? new Set(),
                        s
                      ),
                    },
                  }))
                }
              />
            ) : (
              <p className="text-xs text-slate-400">
                No serials available on this item.
              </p>
            )}
            <input
              value={scan[item.id]?.[b.id] ?? ""}
              onChange={(e) =>
                setScan((m) => ({
                  ...m,
                  [item.id]: {
                    ...(m[item.id] ?? {}),
                    [b.id]: e.target.value.toUpperCase(),
                  },
                }))
              }
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  addScan(item, b.id, e.currentTarget.value);
                }
              }}
              placeholder={`SCAN A SERIAL FOR ${b.name} + ENTER`}
              autoComplete="off"
              className={`${fieldCls(theme)} py-1.5 font-mono text-xs uppercase`}
            />
          </div>
        ))
      )}
    </div>
  );

  /* One transfer is created per destination branch (the API is
     single-target) — each keeps its own reference and receive flow. */
  const send = async () => {
    setSendError(null);
    if (selBranches.length === 0) {
      setSendError("Pick at least one destination branch.");
      return;
    }
    if (lines.length === 0) {
      setSendError("Enter a quantity (or pick serials) for at least one item.");
      return;
    }
    if (overNames.length) {
      setSendError(`Not enough stock for: ${overNames.join(", ")}.`);
      return;
    }
    const jobs = selBranches
      .map((bid) => ({
        bid,
        lines: lines.filter((l) => l.branchId === bid),
      }))
      .filter((j) => j.lines.length > 0);
    setSending(true);
    try {
      const results = await Promise.allSettled(
        jobs.map((j) =>
          api(withStockBranch("/transfers/", stockBranch), {
            method: "POST",
            body: {
              target_branch: j.bid,
              note,
              lines: j.lines.map((l) =>
                l.serials
                  ? { item: l.item.id, serials: l.serials }
                  : { item: l.item.id, qty: l.qty }
              ),
            },
          })
        )
      );
      const okIds = new Set(
        jobs
          .filter((_, i) => results[i].status === "fulfilled")
          .map((j) => j.bid)
      );
      const fails = results
        .map((r, i) =>
          r.status === "rejected"
            ? {
                name:
                  branchById(jobs[i].bid)?.name ?? `Branch ${jobs[i].bid}`,
                err: r.reason,
              }
            : null
        )
        .filter(Boolean);
      if (okIds.size > 0) {
        const okLines = jobs
          .filter((j) => okIds.has(j.bid))
          .flatMap((j) => j.lines);
        toast.success(
          `Dispatched ${okIds.size} transfer${okIds.size === 1 ? "" : "s"} — ${okLines.length} line${okLines.length === 1 ? "" : "s"}.`
        );
        // Clear the inputs only for branches that actually dispatched —
        // failed destinations keep their entries for a retry.
        const dropOk = (prev) => {
          const next = {};
          for (const [iid, per] of Object.entries(prev)) {
            const rest = Object.fromEntries(
              Object.entries(per).filter(([bid]) => !okIds.has(Number(bid)))
            );
            if (Object.keys(rest).length) next[iid] = rest;
          }
          return next;
        };
        setQty(dropOk);
        setPicked(dropOk);
        if (fails.length === 0) setNote("");
      }
      if (fails.length) {
        setSendError(
          fails
            .map((f) => `${f.name}: ${firstErr(f.err.data) ?? f.err.message}`)
            .join(" · ")
        );
      }
      await Promise.all([loadTransfers({ silent: true }), onItemsReload()]);
      feed?.refresh();
    } finally {
      setSending(false);
    }
  };

  const lineSerials = (l) =>
    recvSerials[l.id] ?? new Set(l.serials_sent ?? []);

  const lineQty = (l) => recvQty[l.id] ?? String(l.qty_sent);

  const clearBad = (lineId) =>
    setBadLines((s) => {
      if (!s.has(lineId)) return s;
      const next = new Set(s);
      next.delete(lineId);
      return next;
    });

  /* Lines still waiting to be counted in — a line is pending until
     its qty_received is stamped by the server. */
  const pendingLines = (t) =>
    t.lines.filter((l) => l.qty_received == null);

  /* Receive a subset of a transfer's lines (one row's button, or all
     pending lines). Each submitted line must match the dispatch —
     the server only lands stock for counts that agree. */
  const receive = async (t, lines, lineId = null) => {
    if (lines.length === 0) return;
    setActing(t.id);
    setActingLine(lineId);
    setActionError((m) => ({ ...m, [t.id]: null }));
    try {
      await api(
        withStockBranch(`/transfers/${t.id}/receive/`, stockBranch),
        {
          method: "POST",
          body: {
            lines: lines.map((l) =>
              l.track_serials
                ? { line: l.id, serials_received: [...lineSerials(l)] }
                : { line: l.id, qty_received: Number(lineQty(l)) }
            ),
          },
        }
      );
      setBadLines(new Set());
      toast.success(
        lines.length === 1
          ? `${lines[0].item_name} received — stock updated.`
          : `${t.reference} received — stock updated.`
      );
      await Promise.all([loadTransfers({ silent: true }), onItemsReload()]);
      feed?.refresh();
    } catch (err) {
      if (err.data?.mismatch) setBadLines(new Set(err.data.lines ?? []));
      setActionError((m) => ({
        ...m,
        [t.id]:
          err.data?.detail ??
          firstErr(err.data) ??
          err.message,
      }));
    } finally {
      setActing(null);
      setActingLine(null);
    }
  };

  const cancel = async () => {
    if (!cancelNote.trim()) return;
    setCancelling(true);
    try {
      await api(`/transfers/${cancelFor.id}/cancel/`, {
        method: "POST",
        body: { note: cancelNote },
      });
      toast.success(`${cancelFor.reference} cancelled — stock returned.`);
      setCancelFor(null);
      setCancelNote("");
      await Promise.all([loadTransfers({ silent: true }), onItemsReload()]);
      feed?.refresh();
    } catch (err) {
      setActionError((m) => ({
        ...m,
        [cancelFor.id]: firstErr(err.data) ?? err.message,
      }));
      setCancelFor(null);
    } finally {
      setCancelling(false);
    }
  };

  const ack = async (t) => {
    setActing(t.id);
    try {
      await api(`/transfers/${t.id}/ack/`, { method: "POST" });
      await loadTransfers({ silent: true });
    } catch (err) {
      toast.error(firstErr(err.data) ?? err.message);
    } finally {
      setActing(null);
    }
  };

  const inTransit = incoming.filter((t) => t.status === "IN_TRANSIT");
  const incomingDone = incoming.filter((t) => t.status !== "IN_TRANSIT");
  /* The consignment open in the receive popup — read live from
     `incoming` so per-line receives re-render in place and the popup
     closes itself once the last line lands (status flips to
     RECEIVED). */
  const receiveFor =
    incoming.find(
      (t) => t.id === receiveForId && t.status === "IN_TRANSIT"
    ) ?? null;

  return (
    <div className="space-y-5">
      {/* ---------- Incoming transfers ---------- */}
      {(inTransit.length > 0 || trfLoading) && (
        <Card
          className={`overflow-hidden border-amber-200 dark:border-amber-500/25`}
        >
          <div className="flex items-center gap-3 border-b border-amber-200/70 bg-amber-50/60 px-4 py-3.5 sm:px-5 dark:border-amber-500/15 dark:bg-amber-500/[0.07]">
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-gradient-to-br from-amber-500 to-orange-600 text-white shadow-md shadow-amber-600/25">
              <Inbox className="h-4.5 w-4.5" />
            </span>
            <div className="flex-1">
              <h3 className="font-display text-sm font-bold">
                Incoming transfers
              </h3>
              <p className="text-xs text-slate-400">
                Review a consignment, then confirm what actually arrived.
              </p>
            </div>
            {inTransit.length > 0 && (
              <Badge tone="amber">{inTransit.length} on the way</Badge>
            )}
          </div>

          {trfLoading && inTransit.length === 0 ? (
            <div className="flex justify-center py-10">
              <Spinner />
            </div>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-white/5">
              {inTransit.map((t) => {
                const doneCount = t.lines.length - pendingLines(t).length;
                return (
                  <li key={t.id} className="px-4 py-4 sm:px-5">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                      <span className="font-display text-sm font-bold">
                        {t.reference}
                      </span>
                      <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                        {t.source_branch_name ?? "MAIN STORE"}
                        <ArrowRight className="mx-1 inline h-3 w-3" />
                        {t.target_branch_name}
                      </span>
                      <span className="text-[11px] tabular-nums text-slate-400">
                        {fmtDT(t.created_at)} · {t.sent_by_name}
                      </span>
                      <TransferStatus t={t} />
                      {doneCount > 0 && (
                        <Badge tone="emerald">
                          {doneCount} of {t.lines.length} received
                        </Badge>
                      )}
                      <Button
                        variant="success"
                        size="sm"
                        className="ml-auto"
                        onClick={() => {
                          setReceiveForId(t.id);
                          setBadLines(new Set());
                          setActionError((m) => ({ ...m, [t.id]: null }));
                        }}
                      >
                        <PackageCheck className="h-4 w-4" />
                        Review & receive
                      </Button>
                    </div>
                    {t.send_note && (
                      <p className="mt-1 text-xs italic text-slate-400">
                        “{t.send_note}”
                      </p>
                    )}
                    <p className="mt-1.5 truncate text-xs text-slate-400">
                      {t.lines.map((l) => l.item_name).join(", ")}
                    </p>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      )}

      {/* ---------- Send a transfer ---------- */}
      <div className="grid items-start gap-5 lg:grid-cols-[1fr_20rem] xl:grid-cols-[1fr_22rem]">
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center gap-3 border-b border-slate-200/80 px-4 py-3.5 sm:px-5 dark:border-white/5">
          <StockActionSelect
            value={`${section === "SHELF" ? "shelf" : "counter"}-transfer`}
            section={section}
          />
          <StockBranchPicker
            branch={stockBranch}
            onChange={setStockBranch}
          />
          <div className="relative min-w-44 flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value.toUpperCase())}
              placeholder="SEARCH ITEMS"
              autoComplete="off"
              className={`${fieldCls(theme)} py-2 pl-9 uppercase`}
            />
          </div>
        </div>

        {selBranches.length === 0 && !itemsLoading && (
          <p className="border-b border-indigo-200/70 bg-indigo-50/60 px-5 py-2.5 text-xs font-semibold text-indigo-600 dark:border-indigo-500/20 dark:bg-indigo-500/[0.06] dark:text-indigo-300">
            Pick one or more destination branches in the details panel to
            enter quantities.
          </p>
        )}

        {itemsLoading ? (
          <div className="flex justify-center py-16">
            <Spinner />
          </div>
        ) : itemsError && items.length === 0 ? (
          <ErrorState message={itemsError} onRetry={onItemsReload} />
        ) : sectionItems.length === 0 ? (
          <p className="px-6 py-16 text-center text-sm text-slate-400">
            No {section === "SHELF" ? "shelf" : "counter"} items found.
          </p>
        ) : (
          <>
            {/* Mobile: compact list — fits the screen, no sideways scroll */}
            <ul className="divide-y divide-slate-100 sm:hidden dark:divide-white/5">
              {sectionItems.map((item) => {
                const available =
                  item.available_serials ?? item.serials ?? [];
                return (
                  <li
                    key={item.id}
                    className={`px-4 py-3 ${
                      item.is_suspended ? "opacity-50" : ""
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <p className="truncate text-sm font-semibold">
                            {item.name}
                          </p>
                          {item.is_suspended && (
                            <Badge tone="rose">SUSPENDED</Badge>
                          )}
                        </div>
                        <p
                          className={`mt-0.5 text-[11px] font-semibold tabular-nums ${qtyTone(item)}`}
                        >
                          {`${fmtNum(item.stock_qty)} in stock`}
                        </p>
                      </div>
                      {item.track_serials ? (
                        serialButton(item, pickedTotal(item))
                      ) : !movable(item) ? (
                        <span className="w-20 shrink-0 text-center text-xs text-slate-300 dark:text-slate-600">
                          —
                        </span>
                      ) : null}
                    </div>
                    {!item.track_serials &&
                      movable(item) &&
                      selBranchObjs.map((b) => (
                        <div
                          key={b.id}
                          className="mt-2 flex items-center justify-end gap-2"
                        >
                          <span className="truncate text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                            {b.name}
                          </span>
                          <div className="w-24 shrink-0">
                            <input
                              type="number"
                              min="0"
                              step="any"
                              inputMode="decimal"
                              value={qty[item.id]?.[b.id] ?? ""}
                              onChange={(e) =>
                                setQty((prev) => ({
                                  ...prev,
                                  [item.id]: {
                                    ...(prev[item.id] ?? {}),
                                    [b.id]: e.target.value,
                                  },
                                }))
                              }
                              placeholder="0"
                              aria-label={`Quantity for ${item.name} to ${b.name}`}
                              className={cellCls(
                                theme,
                                overItemIds.has(item.id)
                                  ? "border-rose-400 dark:border-rose-500"
                                  : ""
                              )}
                            />
                          </div>
                        </div>
                      ))}
                    {item.track_serials && pickOpen[item.id] && (
                      <div className="mt-2.5">
                        {serialPickerBox(item, available)}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>

            {/* Tablet / desktop: table */}
            <div className="hidden overflow-x-auto scroll-slim sm:block">
              <table className="w-full min-w-[34rem] text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200/80 bg-slate-50/60 text-xs uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                    <th className="px-5 py-3 font-semibold">Item</th>
                    <th className="px-3 py-3 text-right font-semibold">
                      In stock
                    </th>
                    {selBranchObjs.map((b) => (
                      <th
                        key={b.id}
                        className="w-40 px-3 py-3 text-right font-semibold"
                      >
                        <span className="block truncate" title={b.name}>
                          {b.name}
                        </span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                  {sectionItems.map((item) => {
                    const available =
                      item.available_serials ?? item.serials ?? [];
                    const active =
                      pickedTotal(item) > 0 ||
                      selBranches.some(
                        (bid) => Number(qty[item.id]?.[bid]) > 0
                      );
                    return (
                      <Fragment key={item.id}>
                        <tr
                          className={`transition-colors hover:bg-slate-50/70 dark:hover:bg-white/[0.03] ${
                            item.is_suspended ? "opacity-50" : ""
                          } ${
                            active
                              ? "bg-indigo-50/40 dark:bg-indigo-500/[0.06]"
                              : ""
                          }`}
                        >
                          <td className="px-5 py-2.5">
                            <div className="flex items-center gap-2">
                              <p className="truncate font-semibold">
                                {item.name}
                              </p>
                              {item.is_suspended && (
                                <Badge tone="rose">SUSPENDED</Badge>
                              )}
                            </div>
                          </td>
                          <td
                            className={`px-3 py-2.5 text-right font-display font-bold tabular-nums ${qtyTone(item)}`}
                          >
                            {fmtNum(item.stock_qty)}
                          </td>
                          {selBranchObjs.map((b) => (
                            <td key={b.id} className="px-3 py-2.5">
                              {item.track_serials ? (
                                <div className="flex justify-end">
                                  {serialButton(
                                    item,
                                    pickedFor(item, b.id).size
                                  )}
                                </div>
                              ) : movable(item) ? (
                                <input
                                  type="number"
                                  min="0"
                                  step="any"
                                  inputMode="decimal"
                                  value={qty[item.id]?.[b.id] ?? ""}
                                  onChange={(e) =>
                                    setQty((prev) => ({
                                      ...prev,
                                      [item.id]: {
                                        ...(prev[item.id] ?? {}),
                                        [b.id]: e.target.value,
                                      },
                                    }))
                                  }
                                  placeholder="0"
                                  aria-label={`Quantity for ${item.name} to ${b.name}`}
                                  className={cellCls(
                                    theme,
                                    overItemIds.has(item.id)
                                      ? "border-rose-400 dark:border-rose-500"
                                      : ""
                                  )}
                                />
                              ) : (
                                <p className="text-center text-xs text-slate-300 dark:text-slate-600">
                                  —
                                </p>
                              )}
                            </td>
                          ))}
                        </tr>
                        {item.track_serials && pickOpen[item.id] && (
                          <tr
                            className={
                              active
                                ? "bg-indigo-50/40 dark:bg-indigo-500/[0.06]"
                                : ""
                            }
                          >
                            <td
                              colSpan={3 + selBranchObjs.length}
                              className="px-5 pb-3.5"
                            >
                              {serialPickerBox(item, available)}
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}

      </Card>

      <div
        className={`scroll-slim lg:sticky lg:top-24 ${
          detailsOpen
            ? "max-lg:fixed max-lg:inset-x-4 max-lg:bottom-24 max-lg:z-50 max-lg:mx-auto max-lg:max-h-[75dvh] max-lg:max-w-sm max-lg:overflow-y-auto max-lg:rounded-2xl max-lg:shadow-2xl"
            : "max-lg:hidden"
        }`}
      >
        <Card className={`p-5 ${theme.cardBorder}`}>
          <div className="mb-4 flex items-center gap-2.5">
            <span
              className={`flex h-9 w-9 items-center justify-center rounded-lg text-white shadow ${theme.iconBox}`}
            >
              <Truck className="h-4.5 w-4.5" />
            </span>
            <div>
              <h3 className="font-display text-sm font-bold">
                Transfer details
              </h3>
              <p className="text-xs text-slate-400">
                {lines.length} line{lines.length === 1 ? "" : "s"} ·{" "}
                {fmtNum(lineQtyTotal)} qty
              </p>
            </div>
          </div>

          {lines.length > 0 && (
            <ul className="mb-4 max-h-48 divide-y divide-slate-100 overflow-y-auto scroll-slim rounded-xl border border-slate-200/80 dark:divide-white/5 dark:border-white/10">
              {lines.map((l) => (
                <li
                  key={l.item.id}
                  className="flex items-center justify-between gap-2 px-3 py-2"
                >
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold text-slate-700 dark:text-slate-200">
                      {l.item.name}
                    </p>
                    <p className="text-[11px] tabular-nums text-slate-400">
                      {l.serials
                        ? `${l.serials.length} serial${l.serials.length === 1 ? "" : "s"}`
                        : `${fmtNum(l.qty)} ${l.item.unit_of_measure}`}
                      {` → ${branchById(l.branchId)?.name ?? ""}`}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}

          <div className="space-y-3.5">
            <div className="space-y-1.5">
              <FieldLabel required>Destination branches</FieldLabel>
              {targets.length === 0 ? (
                <p className="text-xs text-slate-400">
                  No other branches available.
                </p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {targets.map((b) => {
                    const on = selBranches.includes(b.id);
                    return (
                      <button
                        key={b.id}
                        type="button"
                        onClick={() => toggleBranch(b.id)}
                        className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                          on
                            ? "border-indigo-500 bg-indigo-50 text-indigo-700 dark:border-indigo-400/60 dark:bg-indigo-500/15 dark:text-indigo-300"
                            : "border-slate-200 text-slate-500 hover:border-indigo-300 hover:text-indigo-600 dark:border-white/10 dark:text-slate-400"
                        }`}
                      >
                        {on && <Check className="h-3 w-3" />}
                        {b.name}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
            <div className="space-y-1.5">
              <FieldLabel>Transfer note</FieldLabel>
              <input
                value={note}
                onChange={(e) => setNote(e.target.value.toUpperCase())}
                placeholder="OPTIONAL — E.G. DRIVER, VAN"
                autoComplete="off"
                className={`${fieldCls(theme)} uppercase`}
              />
            </div>
          </div>

          {sendError && (
            <p className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-600 dark:border-rose-500/20 dark:bg-rose-500/10 dark:text-rose-400">
              {sendError}
            </p>
          )}

          <button
            type="button"
            onClick={send}
            disabled={
              sending ||
              itemsLoading ||
              lines.length === 0 ||
              selBranches.length === 0
            }
            className={`mt-4 inline-flex w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition-all active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60 ${theme.button}`}
          >
            {sending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Truck className="h-4 w-4" />
            )}
            Dispatch {dispatchCount > 1 ? `${dispatchCount} transfers` : "transfer"}
          </button>
        </Card>
      </div>
      </div>

      {/* ---------- Sent transfers ---------- */}
      <Card className="overflow-hidden">
        <div className="flex items-center gap-3 border-b border-slate-200/80 px-4 py-3.5 sm:px-5 dark:border-white/5">
          <span
            className={`flex h-9 w-9 items-center justify-center rounded-lg text-white shadow ${theme.iconBox}`}
          >
            <Truck className="h-4.5 w-4.5" />
          </span>
          <div className="flex-1">
            <h3 className="font-display text-sm font-bold">
              Sent from this store
            </h3>
            <p className="text-xs text-slate-400">
              Dispatches to branches and their outcomes.
            </p>
          </div>
          {trfError && (
            <span className="text-xs text-rose-500">{trfError}</span>
          )}
        </div>
        {outgoing.length === 0 ? (
          <p className="px-6 py-10 text-center text-sm text-slate-400">
            No transfers sent from this store yet.
          </p>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-white/5">
            {outgoing.map((t) => {
              const totalQty = t.lines.reduce(
                (s, l) => s + Number(l.qty_sent),
                0
              );
              return (
                <li key={t.id} className="px-4 py-3 sm:px-5">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="font-display text-sm font-bold">
                      {t.reference}
                    </span>
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 dark:text-slate-400">
                      <ArrowRight className="h-3 w-3" />
                      {t.target_branch_name}
                    </span>
                    <span className="text-[11px] tabular-nums text-slate-400">
                      {t.lines.length} item{t.lines.length === 1 ? "" : "s"} ·{" "}
                      {fmtNum(totalQty)} qty · {fmtDT(t.created_at)}
                    </span>
                    <TransferStatus t={t} />
                    {t.status === "IN_TRANSIT" && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="ml-auto"
                        onClick={() => {
                          setCancelFor(t);
                          setCancelNote("");
                        }}
                      >
                        Recall
                      </Button>
                    )}
                    {t.status !== "IN_TRANSIT" &&
                      !t.source_acknowledged && (
                        <Button
                          variant="secondary"
                          size="sm"
                          className="ml-auto"
                          loading={acting === t.id}
                          onClick={() => ack(t)}
                        >
                          Got it
                        </Button>
                      )}
                  </div>
                  <p className="mt-1 truncate text-xs text-slate-400">
                    {t.lines.map((l) => l.item_name).join(", ")}
                    {t.status === "RECEIVED" &&
                      ` · received by ${t.received_by_name}`}
                    {t.status === "CANCELLED" &&
                      t.return_note &&
                      ` · “${t.return_note}”`}
                  </p>
                  {actionError[t.id] && (
                    <p className="mt-1.5 text-xs font-medium text-rose-500">
                      {actionError[t.id]}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        {incomingDone.length > 0 && (
          <>
            <div className="border-t border-slate-200/80 bg-slate-50/60 px-4 py-2.5 sm:px-5 dark:border-white/5 dark:bg-white/[0.02]">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                Earlier incoming
              </p>
            </div>
            <ul className="divide-y divide-slate-100 dark:divide-white/5">
              {incomingDone.map((t) => (
                <li
                  key={t.id}
                  className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 sm:px-5"
                >
                  <span className="font-display text-sm font-bold">
                    {t.reference}
                  </span>
                  <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                    {t.source_branch_name ?? "MAIN STORE"}
                    <ArrowRight className="mx-1 inline h-3 w-3" />
                    {t.target_branch_name}
                  </span>
                  <span className="text-[11px] tabular-nums text-slate-400">
                    {fmtDT(t.created_at)}
                  </span>
                  <TransferStatus t={t} />
                </li>
              ))}
            </ul>
          </>
        )}
      </Card>

      {/* ---------- Mobile details toggle ---------- */}
      {detailsOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-950/40 backdrop-blur-sm lg:hidden"
          onClick={() => setDetailsOpen(false)}
        />
      )}
      <button
        type="button"
        onClick={() => setDetailsOpen((v) => !v)}
        aria-expanded={detailsOpen}
        aria-label={`Transfer details — ${lines.length} item${lines.length === 1 ? "" : "s"}`}
        className={`fixed bottom-5 right-5 z-50 flex h-14 w-14 items-center justify-center rounded-full text-white shadow-xl transition-transform active:scale-95 lg:hidden ${theme.iconBox}`}
      >
        {detailsOpen ? (
          <X className="h-6 w-6" />
        ) : (
          <Truck className="h-6 w-6" />
        )}
        {lines.length > 0 && (
          <span className="absolute -right-1 -top-1 flex h-6 min-w-6 items-center justify-center rounded-full bg-rose-600 px-1.5 font-display text-[11px] font-bold leading-none text-white shadow-md">
            {lines.length > 99 ? "99+" : lines.length}
          </span>
        )}
      </button>

      {/* ---------- Receive consignment popup ---------- */}
      {receiveFor && (
        <ModalShell
          icon={PackageCheck}
          iconCls="bg-gradient-to-br from-emerald-600 to-teal-600 shadow-emerald-600/25"
          title={`Receive ${receiveFor.reference}`}
          sub={`${receiveFor.source_branch_name ?? "MAIN STORE"} → ${receiveFor.target_branch_name} · ${fmtDT(receiveFor.created_at)}`}
          onClose={() => setReceiveForId(null)}
          wide
        >
          <div className="space-y-3 px-5 py-4">
            {receiveFor.send_note && (
              <p className="text-xs italic text-slate-400">
                “{receiveFor.send_note}”
              </p>
            )}
            <p className="text-xs text-slate-400">
              Enter the quantity that arrived — a line only lands in
              stock when the count matches the dispatch.
            </p>
            <div className="space-y-2">
              {receiveFor.lines.map((l) => {
                const done = l.qty_received != null;
                return (
                  <div
                    key={l.id}
                    className={`flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border px-3.5 py-2.5 ${
                      done
                        ? "border-emerald-200 bg-emerald-50/50 dark:border-emerald-500/20 dark:bg-emerald-500/[0.06]"
                        : badLines.has(l.id)
                          ? "border-rose-300 bg-rose-50/50 dark:border-rose-500/25 dark:bg-rose-500/[0.06]"
                          : "border-slate-200/80 dark:border-white/10"
                    }`}
                  >
                    <div className="min-w-40 flex-1">
                      <p className="truncate text-sm font-semibold">
                        {l.item_name}
                      </p>
                      <p className="truncate text-[11px] text-slate-400">
                        {l.category_name ?? "UNCATEGORIZED"} ·{" "}
                        {l.section === "SHELF" ? "Shelf" : "Counter"}
                      </p>
                    </div>
                    <span className="text-xs font-semibold tabular-nums text-slate-500 dark:text-slate-400">
                      sent {fmtNum(l.qty_sent)} {l.unit_of_measure}
                    </span>
                    {done ? (
                      <Badge tone="emerald">
                        <Check className="h-3 w-3" />
                        received {fmtNum(l.qty_received)}{" "}
                        {l.unit_of_measure}
                      </Badge>
                    ) : (
                      <>
                        <ReceiveCell
                          line={l}
                          qty={lineQty(l)}
                          onQty={(v) => {
                            setRecvQty((m) => ({ ...m, [l.id]: v }));
                            clearBad(l.id);
                          }}
                          serials={lineSerials(l)}
                          onSerials={(s) => {
                            setRecvSerials((m) => ({ ...m, [l.id]: s }));
                            clearBad(l.id);
                          }}
                        />
                        <Button
                          variant="secondary"
                          size="sm"
                          loading={actingLine === l.id}
                          disabled={acting === receiveFor.id}
                          onClick={() => receive(receiveFor, [l], l.id)}
                        >
                          Receive
                        </Button>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
            {actionError[receiveFor.id] && (
              <p className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-600 dark:border-rose-500/20 dark:bg-rose-500/10 dark:text-rose-400">
                {actionError[receiveFor.id]}
              </p>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setCancelFor(receiveFor);
                  setCancelNote("");
                  setReceiveForId(null);
                }}
              >
                Reject consignment
              </Button>
              <Button
                variant="success"
                size="sm"
                loading={acting === receiveFor.id && actingLine == null}
                disabled={
                  actingLine != null ||
                  pendingLines(receiveFor).length === 0
                }
                onClick={() => receive(receiveFor, pendingLines(receiveFor))}
              >
                <PackageCheck className="h-4 w-4" />
                Receive all ({pendingLines(receiveFor).length})
              </Button>
            </div>
          </div>
        </ModalShell>
      )}

      {/* ---------- Cancel / reject modal ---------- */}
      {cancelFor && (
        <ModalShell
          icon={X}
          iconCls="bg-gradient-to-br from-rose-600 to-pink-600 shadow-rose-600/25"
          title={`Cancel ${cancelFor.reference}`}
          sub="Stock and serials move back to the sender — a note is required."
          onClose={() => setCancelFor(null)}
        >
          <div className="space-y-4 px-5 py-4">
            <input
              value={cancelNote}
              onChange={(e) => setCancelNote(e.target.value.toUpperCase())}
              placeholder="WHY IS THIS TRANSFER BEING CANCELLED?"
              autoComplete="off"
              autoFocus
              className={`${fieldCls(theme)} uppercase`}
            />
            <div className="flex justify-end gap-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setCancelFor(null)}
              >
                Keep transfer
              </Button>
              <Button
                variant="danger"
                size="sm"
                loading={cancelling}
                disabled={!cancelNote.trim()}
                onClick={cancel}
              >
                Cancel transfer
              </Button>
            </div>
          </div>
        </ModalShell>
      )}
    </div>
  );
}
