import {
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  ExternalLink,
  FileDown,
  HandCoins,
  Package,
  Printer,
  Share2,
  Truck,
  Users,
} from "lucide-react";
import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import { useSearchParams } from "react-router-dom";
import CodePromptModal from "../components/CodePromptModal";
import DashboardLayout from "../components/DashboardLayout";
import DateFilter from "../components/DateFilter";
import PageHero from "../components/PageHero";
import StockBranchPicker from "../components/StockBranchPicker";
import { Badge, Button, Card, ErrorState, Spinner } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { api, roleBase } from "../lib/api";
import {
  SUPPLIERS_FILTER_KEY,
  todayRange,
  useDateRange,
  withRange,
} from "../lib/dateRange";
import { downloadPdf, openPdf, printPdf, sharePdf } from "../lib/pdf";
import { useStockBranch, withStockBranch } from "../lib/stockBranch";
import { useFeatureSections } from "../lib/sections";
import { storeNav } from "../lib/storeNav";

const fmtNum = (v) =>
  Number(v).toLocaleString(undefined, { maximumFractionDigits: 6 });

const fmtMoney = (v) =>
  Number(v).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const fmtDT = (v) =>
  new Date(v).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

const fmtD = (v) =>
  new Date(v).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

const VIEW_TABS = [
  { key: "SUPPLIERS", label: "By Supplier", icon: Users },
  { key: "ITEMS", label: "Items Supplied", icon: Package },
];

const PaidBadge = ({ paid }) =>
  paid === true ? (
    <Badge tone="emerald">PAID</Badge>
  ) : paid === false ? (
    <Badge tone="amber">CREDIT</Badge>
  ) : (
    <span className="text-slate-300 dark:text-slate-600">—</span>
  );

const PAID_TONES = {
  good: {
    bar: "bg-emerald-500",
    text: "text-emerald-600 dark:text-emerald-400",
    label: "Good",
  },
  mid: {
    bar: "bg-amber-500",
    text: "text-amber-600 dark:text-amber-400",
    label: "Medium",
  },
  bad: {
    bar: "bg-rose-500",
    text: "text-rose-600 dark:text-rose-400",
    label: "Bad",
  },
};

function SupplierAvatar({ name }) {
  const initials = (name || "?")
    .trim()
    .split(/\s+/)
    .map((w) => w[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
  return (
    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 text-[11px] font-bold text-white shadow-sm shadow-indigo-600/20">
      {initials}
    </span>
  );
}

/** Share of deliveries already paid, as a colored % meter. */
function PaidMeter({ stats }) {
  if (!stats?.deliveries) {
    return <span className="text-slate-300 dark:text-slate-600">—</span>;
  }
  const pct = Math.round((stats.paid / stats.deliveries) * 100);
  const tone =
    pct >= 80 ? PAID_TONES.good : pct >= 40 ? PAID_TONES.mid : PAID_TONES.bad;
  return (
    <div className="w-20 sm:w-24">
      <p className={`text-xs font-bold tabular-nums ${tone.text}`}>
        {pct}%{" "}
        <span className="hidden font-medium sm:inline">{tone.label}</span>
      </p>
      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-200/70 dark:bg-white/10">
        <div
          className={`h-full rounded-full ${tone.bar}`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

const isPayable = (m) => m.paid !== true && m.supplier != null;

function DeliveryLines({
  moves,
  selected = new Set(),
  onToggle,
  onToggleAll,
  onPay,
  allocations,
}) {
  const payable = moves.filter(isPayable);
  const allSelected =
    payable.length > 0 && payable.every((m) => selected.has(m.id));
  return (
    <table className="w-full text-left text-xs">
      <thead>
        <tr className="border-b border-slate-200/60 text-[10px] uppercase tracking-wide text-slate-400 dark:border-white/10">
          <th className="w-7 py-1.5 pr-1 font-semibold">
            {payable.length > 0 && (
              <input
                type="checkbox"
                checked={allSelected}
                onChange={() =>
                  onToggleAll(
                    payable.map((m) => m.id),
                    !allSelected
                  )
                }
                aria-label="Select all unpaid deliveries"
                className="h-3.5 w-3.5 accent-indigo-600"
              />
            )}
          </th>
          <th className="py-1.5 pr-3 font-semibold">Date</th>
          <th className="px-3 py-1.5 text-right font-semibold">Qty</th>
          <th className="px-3 py-1.5 text-right font-semibold">Price</th>
          <th className="px-3 py-1.5 text-right font-semibold">Total</th>
          <th
            className="px-3 py-1.5 text-right font-semibold"
            title="Units of this delivery already issued — allocated to outflows FIFO"
          >
            Issued
          </th>
          <th
            className="px-3 py-1.5 text-right font-semibold"
            title="What the supplier should be paid for this unpaid delivery — the FIFO cost of its issued units"
          >
            To pay
          </th>
          <th className="px-3 py-1.5 text-center font-semibold">Paid</th>
          <th className="py-1.5 pl-3 font-semibold">Received by</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-slate-100 dark:divide-white/5">
        {moves.map((m) => {
          const alloc = allocations?.[m.id];
          return (
            <tr key={m.id}>
              <td className="py-1.5 pr-1">
                {isPayable(m) && (
                  <input
                    type="checkbox"
                    checked={selected.has(m.id)}
                    onChange={() => onToggle(m.id)}
                    aria-label={`Select delivery ${fmtDT(m.created_at)}`}
                    className="h-3.5 w-3.5 accent-indigo-600"
                  />
                )}
              </td>
              <td className="whitespace-nowrap py-1.5 pr-3 tabular-nums text-slate-500 dark:text-slate-400">
                {fmtDT(m.created_at)}
              </td>
              <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums">
                {fmtNum(m.qty)}
              </td>
              <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums">
                {m.buying_price != null ? fmtMoney(m.buying_price) : "—"}
              </td>
              <td className="whitespace-nowrap px-3 py-1.5 text-right font-semibold tabular-nums">
                {fmtMoney(Number(m.qty) * Number(m.buying_price ?? 0))}
              </td>
              <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums">
                {alloc ? fmtNum(alloc.qty) : "—"}
              </td>
              <td
                className={`whitespace-nowrap px-3 py-1.5 text-right tabular-nums ${
                  alloc && Number(alloc.cost) > 0
                    ? "font-semibold text-rose-600 dark:text-rose-400"
                    : "text-slate-400 dark:text-slate-500"
                }`}
              >
                {alloc ? fmtMoney(alloc.cost) : "—"}
              </td>
              <td className="whitespace-nowrap px-3 py-1.5 text-center">
                <PaidBadge paid={m.paid} />
                {isPayable(m) && (
                  <button
                    type="button"
                    onClick={() => onPay([m.id])}
                    className="ml-1.5 rounded-md bg-emerald-600/10 px-1.5 py-0.5 align-middle text-[10px] font-bold text-emerald-700 transition-colors hover:bg-emerald-600/20 dark:text-emerald-400"
                  >
                    PAY
                  </button>
                )}
              </td>
              <td className="max-w-40 truncate py-1.5 pl-3 text-slate-500 dark:text-slate-400">
                {m.created_by_name ?? "—"}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export default function Suppliers({
  section = "ALL",
  title,
  icon: TitleIcon,
  blurb,
}) {
  const { user } = useAuth();
  const toast = useToast();
  const base = roleBase(user);
  const feats = useFeatureSections();
  const [stockBranch, setStockBranch] = useStockBranch(user);
  const { range, onRange } = useDateRange(todayRange());

  const [suppliers, setSuppliers] = useState([]);
  const [movements, setMovements] = useState([]);
  const [payables, setPayables] = useState({ suppliers: {}, items: {} });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [view, setView] = useState("SUPPLIERS");
  const [searchParams, setSearchParams] = useSearchParams();

  const [account, setAccount] = useState(null); // {kind: "supplier"|"item", id, name, contact}
  const [accountMoves, setAccountMoves] = useState([]);
  const [accountLoading, setAccountLoading] = useState(false);
  const [accountError, setAccountError] = useState(null);
  const [expanded, setExpanded] = useState({});
  const [selected, setSelected] = useState(() => new Set()); // movement ids
  const [payIds, setPayIds] = useState(null); // ids being paid via modal
  const [busy, setBusy] = useState(null); // pdf action in flight

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const movQs = withRange(range);
      movQs.set("kind", "STOCK_IN");
      movQs.set("limit", "2000");
      if (section !== "ALL") movQs.set("section", section);
      const payQs = withRange(range);
      if (section !== "ALL") payQs.set("section", section);
      const payQ = payQs.toString();
      const [sups, movs, pay] = await Promise.all([
        api("/suppliers/"),
        api(
          withStockBranch(`/stock-movements/?${movQs}`, stockBranch)
        ),
        api(
          withStockBranch(
            `/supplier-payables/${payQ ? `?${payQ}` : ""}`,
            stockBranch
          )
        ),
      ]);
      setSuppliers(sups);
      setMovements(movs);
      setPayables(pay);
      setLoadError(null);
    } catch (err) {
      setLoadError(err.message);
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [range, section, toast, stockBranch]);

  useEffect(() => {
    load();
  }, [load]);

  const supplierEntry = useCallback(
    (id) => payables?.suppliers?.[id] ?? null,
    [payables]
  );
  const itemPayable = useCallback(
    (id) => {
      const sups = payables?.items?.[id]?.suppliers;
      return sups
        ? Object.values(sups).reduce((s, v) => s + Number(v), 0)
        : 0;
    },
    [payables]
  );

  const supplierStats = useMemo(() => {
    const map = new Map();
    for (const m of movements) {
      if (m.supplier == null) continue;
      const g =
        map.get(m.supplier) ?? {
          deliveries: 0,
          qty: 0,
          value: 0,
          creditValue: 0,
          last: null,
          items: new Set(),
          paid: 0,
          credit: 0,
        };
      g.deliveries += 1;
      g.qty += Number(m.qty);
      const lineValue = Number(m.qty) * Number(m.buying_price ?? 0);
      g.value += lineValue;
      g.items.add(m.item);
      if (m.paid === true) g.paid += 1;
      if (m.paid === false) {
        g.credit += 1;
        g.creditValue += lineValue;
      }
      if (!g.last || m.created_at > g.last) g.last = m.created_at;
      map.set(m.supplier, g);
    }
    return map;
  }, [movements]);

  const supplierRows = useMemo(() => {
    const rows = suppliers.map((s) => ({
      ...s,
      stats: supplierStats.get(s.id) ?? null,
    }));
    // With no date filter the ALL page lists every account; once a
    // range is picked only suppliers who delivered in it stay.
    return section === "ALL" && !range.from && !range.to
      ? rows
      : rows.filter((r) => r.stats);
  }, [suppliers, supplierStats, section, range]);

  const itemRows = useMemo(() => {
    const map = new Map();
    for (const m of movements) {
      const g =
        map.get(m.item) ?? {
          id: m.item,
          name: m.item_name,
          uom: m.unit_of_measure,
          deliveries: 0,
          qty: 0,
          value: 0,
          last: null,
          suppliers: new Map(),
          paid: 0,
          credit: 0,
          creditValue: 0,
        };
      g.deliveries += 1;
      g.qty += Number(m.qty);
      const lineValue = Number(m.qty) * Number(m.buying_price ?? 0);
      g.value += lineValue;
      if (m.supplier != null) g.suppliers.set(m.supplier, m.supplier_name);
      if (m.paid === true) g.paid += 1;
      if (m.paid === false) {
        g.credit += 1;
        g.creditValue += lineValue;
      }
      if (!g.last || m.created_at > g.last) g.last = m.created_at;
      map.set(m.item, g);
    }
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [movements]);

  const openAccount = useCallback(
    (kind, id, name, contact) => setAccount({ kind, id, name, contact }),
    []
  );

  // Fetch the open account's deliveries — refires when the account or
  // the page's date/branch scope changes.
  useEffect(() => {
    if (!account) return;
    let cancelled = false;
    setAccountMoves([]);
    setExpanded({});
    setSelected(new Set());
    setPayIds(null);
    setAccountLoading(true);
    setAccountError(null);
    (async () => {
      try {
        const key = account.kind === "supplier" ? "supplier" : "item";
        const qs = withRange(range);
        qs.set("kind", "STOCK_IN");
        qs.set("limit", "2000");
        qs.set(key, account.id);
        if (section !== "ALL") qs.set("section", section);
        const moves = await api(
          withStockBranch(`/stock-movements/?${qs}`, stockBranch)
        );
        if (!cancelled) setAccountMoves(moves);
      } catch (err) {
        if (!cancelled) setAccountError(err.message);
      } finally {
        if (!cancelled) setAccountLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [account, range, section, stockBranch]);

  // Deep-link (e.g. the shelf-stock report's payable eye): ?item=<id>
  // [&name=...] opens that item's supplier-account view once loaded.
  useEffect(() => {
    const itemId = searchParams.get("item");
    if (loading || account || !itemId) return;
    const mv = movements.find((m) => m.item === Number(itemId));
    openAccount(
      "item",
      Number(itemId),
      searchParams.get("name") || mv?.item_name || ""
    );
    setSearchParams({}, { replace: true });
  }, [
    loading,
    account,
    movements,
    searchParams,
    setSearchParams,
    openAccount,
  ]);

  /* ---------- payment ---------- */

  const toggleMove = (id) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleMoves = (ids, on) => {
    setSelected((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  };

  const onPaid = (updated) => {
    const list = Array.isArray(updated) ? updated : [];
    const byId = new Map(list.map((m) => [m.id, m]));
    setMovements((prev) => prev.map((m) => byId.get(m.id) ?? m));
    setAccountMoves((prev) => prev.map((m) => byId.get(m.id) ?? m));
    // Balances, payables and allocations all change once a delivery is
    // settled — refresh them so nothing keeps showing as owed.
    const payQs = withRange(range);
    if (section !== "ALL") payQs.set("section", section);
    const payQ = payQs.toString();
    api(
      withStockBranch(
        `/supplier-payables/${payQ ? `?${payQ}` : ""}`,
        stockBranch
      )
    )
      .then(setPayables)
      .catch(() => {});
    setSelected(new Set());
    setPayIds(null);
    toast.success(
      `${list.length} deliver${list.length === 1 ? "y" : "ies"} marked as paid.`
    );
  };

  const payableMoves = accountMoves.filter(isPayable);
  const selMoves = accountMoves.filter((m) => selected.has(m.id));
  const selTotal = selMoves.reduce(
    (s, m) => s + Number(m.qty) * Number(m.buying_price ?? 0),
    0
  );

  const deliveryProps = {
    selected,
    onToggle: toggleMove,
    onToggleAll: toggleMoves,
    onPay: setPayIds,
    allocations: payables?.allocations,
  };

  const renderPayBar = () =>
    payableMoves.length > 0 && (
      <Card className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
        <div className="flex items-center gap-2 text-sm">
          <HandCoins className="h-4 w-4 text-amber-500" />
          {selMoves.length > 0 ? (
            <span className="text-slate-600 dark:text-slate-300">
              <b>{selMoves.length}</b> selected ·{" "}
              <b className="tabular-nums">{fmtMoney(selTotal)}</b>
            </span>
          ) : (
            <span className="text-slate-500 dark:text-slate-400">
              {payableMoves.length} unpaid deliver
              {payableMoves.length === 1 ? "y" : "ies"} — tick to select
            </span>
          )}
        </div>
        <div className="flex gap-2">
          {selMoves.length > 0 && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setSelected(new Set())}
            >
              Clear
            </Button>
          )}
          <Button
            size="sm"
            onClick={() =>
              setPayIds(
                (selMoves.length > 0 ? selMoves : payableMoves).map(
                  (m) => m.id
                )
              )
            }
          >
            {selMoves.length > 0 ? "Pay selected" : "Pay all unpaid"}
          </Button>
        </div>
      </Card>
    );

  const unpaidBadge = (moves) => {
    const unpaid = moves.filter((m) => m.paid === false).length;
    if (unpaid > 0) return <Badge tone="amber">{unpaid} unpaid</Badge>;
    if (moves.length > 0 && moves.every((m) => m.paid === true))
      return <Badge tone="emerald">PAID</Badge>;
    return null;
  };

  /* ---------- supplier account detail ---------- */

  const renderSupplierAccount = () => {
    const perItem = new Map();
    for (const m of accountMoves) {
      const g =
        perItem.get(m.item) ?? {
          id: m.item,
          name: m.item_name,
          uom: m.unit_of_measure,
          deliveries: 0,
          qty: 0,
          value: 0,
          last: null,
          moves: [],
        };
      g.deliveries += 1;
      g.qty += Number(m.qty);
      g.value += Number(m.qty) * Number(m.buying_price ?? 0);
      g.moves.push(m);
      if (!g.last || m.created_at > g.last) g.last = m.created_at;
      perItem.set(m.item, g);
    }
    const rows = [...perItem.values()].sort((a, b) =>
      a.name.localeCompare(b.name)
    );
    const totalQty = accountMoves.reduce((s, m) => s + Number(m.qty), 0);
    const totalValue = accountMoves.reduce(
      (s, m) => s + Number(m.qty) * Number(m.buying_price ?? 0),
      0
    );
    const credits = accountMoves.filter((m) => m.paid === false).length;

    return (
      <div className="mx-auto max-w-6xl space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setAccount(null)}
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            All suppliers
          </Button>
          <DateFilter
            onChange={onRange}
            defaultMode="day"
            persistKey={SUPPLIERS_FILTER_KEY}
          />
        </div>

        <Card className="overflow-hidden">
          <div className="flex items-center gap-4 bg-gradient-to-r from-indigo-600 to-violet-600 px-6 py-5 text-white">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-white/15 ring-1 ring-white/25">
              <Truck className="h-6 w-6" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate font-display text-lg font-bold">
                {account.name}
              </p>
              <p className="text-xs text-indigo-100">
                {account.contact || "No contact on record"}
              </p>
            </div>
            <Badge tone="indigo" className="bg-white/15 text-white ring-white/25">
              SUPPLIER ACCOUNT
            </Badge>
          </div>
          <div className="grid grid-cols-2 gap-x-6 gap-y-3 px-6 py-4 sm:grid-cols-3 lg:grid-cols-6">
            {[
              ["Deliveries", accountMoves.length],
              ["Items supplied", rows.length],
              ["Total qty", fmtNum(totalQty)],
              ["Total value", fmtMoney(totalValue)],
              [
                "Unpaid balance",
                fmtMoney(supplierEntry(account.id)?.balance ?? 0),
              ],
              [
                "To pay — issued",
                fmtMoney(supplierEntry(account.id)?.payable ?? 0),
              ],
            ].map(([label, value]) => (
              <div key={label}>
                <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">
                  {label}
                </p>
                <p className="mt-0.5 truncate text-sm font-semibold tabular-nums">
                  {value}
                </p>
              </div>
            ))}
          </div>
          {credits > 0 && (
            <div className="flex items-center justify-between gap-3 border-t border-slate-200/80 px-6 py-2.5 dark:border-white/5">
              <p className="text-xs font-semibold text-amber-600 dark:text-amber-400">
                {credits} deliver{credits === 1 ? "y" : "ies"} on credit
              </p>
              <button
                type="button"
                onClick={() =>
                  setPayIds(payableMoves.map((m) => m.id))
                }
                className="flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-emerald-600 transition-colors hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-500/10"
              >
                <HandCoins className="h-3.5 w-3.5" />
                Pay all
              </button>
            </div>
          )}
        </Card>

        {renderPayBar()}

        <Card className="overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-200/80 px-5 py-4 dark:border-white/5">
            <h3 className="font-display font-semibold">Items supplied</h3>
            <div className="flex items-center gap-2">
              <Badge tone="violet">
                {accountMoves.length} deliver
                {accountMoves.length === 1 ? "y" : "ies"}
              </Badge>
              <Badge tone="indigo">{rows.length}</Badge>
            </div>
          </div>
          {rows.length === 0 ? (
            <p className="px-6 py-12 text-center text-sm text-slate-400">
              No deliveries recorded for this account.
            </p>
          ) : (
            <div className="overflow-x-auto scroll-slim">
              <table className="w-full min-w-[36rem] text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200/80 bg-slate-50/60 text-xs uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                    <th className="px-5 py-3 font-semibold">Item</th>
                    <th className="px-4 py-3 text-right font-semibold">
                      Deliveries
                    </th>
                    <th className="px-4 py-3 text-right font-semibold">
                      Total qty
                    </th>
                    <th className="px-4 py-3 text-right font-semibold">
                      Total value
                    </th>
                    <th
                      className="px-4 py-3 text-right font-semibold"
                      title="FIFO cost of this item's issued stock drawn from this supplier's unpaid deliveries"
                    >
                      To pay — issued
                    </th>
                    <th className="px-4 py-3 text-right font-semibold">
                      Last supplied
                    </th>
                    <th className="w-8 px-3 py-3" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                  {rows.map((r) => {
                    const open = !!expanded[r.id];
                    return (
                      <Fragment key={r.id}>
                        <tr
                          onClick={() =>
                            setExpanded((prev) => ({
                              ...prev,
                              [r.id]: !prev[r.id],
                            }))
                          }
                          className="cursor-pointer transition-colors hover:bg-indigo-50/60 dark:hover:bg-indigo-500/5"
                        >
                          <td className="max-w-56 truncate px-5 py-3 font-semibold">
                            {r.name}
                            <span className="ml-1.5 text-xs font-normal text-slate-400">
                              {r.uom}
                            </span>
                            <span className="ml-1.5 align-middle">
                              {unpaidBadge(r.moves)}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-right tabular-nums">
                            {r.deliveries}
                          </td>
                          <td className="px-4 py-3 text-right tabular-nums">
                            {fmtNum(r.qty)}
                          </td>
                          <td className="px-4 py-3 text-right font-semibold tabular-nums">
                            {fmtMoney(r.value)}
                          </td>
                          <td
                            className={`px-4 py-3 text-right font-semibold tabular-nums ${
                              (payables?.items?.[r.id]?.suppliers?.[
                                account.id
                              ] ?? 0) > 0
                                ? "text-rose-600 dark:text-rose-400"
                                : ""
                            }`}
                          >
                            {payables?.items?.[r.id]?.suppliers?.[
                              account.id
                            ] != null
                              ? fmtMoney(
                                  payables.items[r.id].suppliers[
                                    account.id
                                  ]
                                )
                              : "—"}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-slate-500 dark:text-slate-400">
                            {fmtD(r.last)}
                          </td>
                          <td className="px-3 py-3 text-slate-300 dark:text-slate-600">
                            {open ? (
                              <ChevronUp className="h-4 w-4" />
                            ) : (
                              <ChevronDown className="h-4 w-4" />
                            )}
                          </td>
                        </tr>
                        {open && (
                          <tr className="bg-slate-50/60 dark:bg-white/[0.02]">
                            <td colSpan={9} className="px-5 pb-3 pt-1">
                              <DeliveryLines
                                moves={r.moves}
                                {...deliveryProps}
                              />
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
    );
  };

  /* ---------- item supply detail ---------- */

  const renderItemAccount = () => {
    const perSupplier = new Map();
    const orphanMoves = [];
    for (const m of accountMoves) {
      if (m.supplier == null) {
        orphanMoves.push(m);
        continue;
      }
      const g =
        perSupplier.get(m.supplier) ?? {
          id: m.supplier,
          name: m.supplier_name,
          contact: m.supplier_contact,
          deliveries: 0,
          qty: 0,
          value: 0,
          last: null,
          moves: [],
        };
      g.deliveries += 1;
      g.qty += Number(m.qty);
      g.value += Number(m.qty) * Number(m.buying_price ?? 0);
      g.moves.push(m);
      if (!g.last || m.created_at > g.last) g.last = m.created_at;
      perSupplier.set(m.supplier, g);
    }
    const rows = [...perSupplier.values()].sort((a, b) =>
      a.name.localeCompare(b.name)
    );
    const supplierCount = rows.length;
    if (orphanMoves.length) {
      rows.push({
        id: "__none__",
        name: "No supplier on record",
        contact: null,
        deliveries: orphanMoves.length,
        qty: orphanMoves.reduce((s, m) => s + Number(m.qty), 0),
        value: orphanMoves.reduce(
          (s, m) => s + Number(m.qty) * Number(m.buying_price ?? 0),
          0
        ),
        last: orphanMoves.reduce(
          (last, m) => (!last || m.created_at > last ? m.created_at : last),
          null
        ),
        moves: orphanMoves,
      });
    }
    const totalQty = accountMoves.reduce((s, m) => s + Number(m.qty), 0);
    const totalValue = accountMoves.reduce(
      (s, m) => s + Number(m.qty) * Number(m.buying_price ?? 0),
      0
    );

    return (
      <div className="mx-auto max-w-6xl space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setAccount(null)}
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Items supplied
          </Button>
          <DateFilter
            onChange={onRange}
            defaultMode="day"
            persistKey={SUPPLIERS_FILTER_KEY}
          />
        </div>

        <Card className="overflow-hidden">
          <div className="flex items-center gap-4 bg-gradient-to-r from-indigo-600 to-violet-600 px-6 py-5 text-white">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-white/15 ring-1 ring-white/25">
              <Package className="h-6 w-6" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate font-display text-lg font-bold">
                {account.name}
              </p>
              <p className="text-xs text-indigo-100">
                Supplied by {supplierCount} account
                {supplierCount === 1 ? "" : "s"}
              </p>
            </div>
            <Badge tone="indigo" className="bg-white/15 text-white ring-white/25">
              ITEM SUPPLY RECORD
            </Badge>
          </div>
          <div className="grid grid-cols-2 gap-x-6 gap-y-3 px-6 py-4 sm:grid-cols-3 lg:grid-cols-6">
            {[
              ["Deliveries", accountMoves.length],
              ["Supplier accounts", supplierCount],
              ["Total qty", fmtNum(totalQty)],
              ["Total value", fmtMoney(totalValue)],
              [
                "Unpaid balance",
                fmtMoney(payables?.items?.[account.id]?.balance ?? 0),
              ],
              ["To pay — issued", fmtMoney(itemPayable(account.id))],
            ].map(([label, value]) => (
              <div key={label}>
                <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">
                  {label}
                </p>
                <p className="mt-0.5 truncate text-sm font-semibold tabular-nums">
                  {value}
                </p>
              </div>
            ))}
          </div>
        </Card>

        {renderPayBar()}

        <Card className="overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-200/80 px-5 py-4 dark:border-white/5">
            <h3 className="font-display font-semibold">Supplier accounts</h3>
            <div className="flex items-center gap-2">
              <Badge tone="violet">
                {accountMoves.length} deliver
                {accountMoves.length === 1 ? "y" : "ies"}
              </Badge>
              <Badge tone="indigo">{supplierCount}</Badge>
            </div>
          </div>
          {rows.length === 0 ? (
            <p className="px-6 py-12 text-center text-sm text-slate-400">
              No suppliers recorded for this item.
            </p>
          ) : (
            <div className="overflow-x-auto scroll-slim">
              <table className="w-full min-w-[36rem] text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200/80 bg-slate-50/60 text-xs uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                    <th className="px-5 py-3 font-semibold">Supplier</th>
                    <th className="px-4 py-3 text-right font-semibold">
                      Deliveries
                    </th>
                    <th className="px-4 py-3 text-right font-semibold">
                      Total qty
                    </th>
                    <th className="px-4 py-3 text-right font-semibold">
                      Total value
                    </th>
                    <th
                      className="px-4 py-3 text-right font-semibold"
                      title="FIFO cost of this item's issued stock drawn from the supplier's unpaid deliveries"
                    >
                      To pay — issued
                    </th>
                    <th className="px-4 py-3 text-right font-semibold">
                      Last supplied
                    </th>
                    <th className="w-8 px-3 py-3" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                  {rows.map((r) => {
                    const open = !!expanded[r.id];
                    return (
                      <Fragment key={r.id}>
                        <tr
                          onClick={() =>
                            setExpanded((prev) => ({
                              ...prev,
                              [r.id]: !prev[r.id],
                            }))
                          }
                          className="cursor-pointer transition-colors hover:bg-indigo-50/60 dark:hover:bg-indigo-500/5"
                        >
                          <td className="max-w-56 truncate px-5 py-3 font-semibold">
                            {r.name}
                            {r.contact && (
                              <span className="ml-1.5 text-xs font-normal text-slate-400">
                                {r.contact}
                              </span>
                            )}
                            <span className="ml-1.5 align-middle">
                              {unpaidBadge(r.moves)}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-right tabular-nums">
                            {r.deliveries}
                          </td>
                          <td className="px-4 py-3 text-right tabular-nums">
                            {fmtNum(r.qty)}
                          </td>
                          <td className="px-4 py-3 text-right font-semibold tabular-nums">
                            {fmtMoney(r.value)}
                          </td>
                          <td
                            className={`px-4 py-3 text-right font-semibold tabular-nums ${
                              (payables?.items?.[account.id]?.suppliers?.[
                                r.id
                              ] ?? 0) > 0
                                ? "text-rose-600 dark:text-rose-400"
                                : ""
                            }`}
                          >
                            {r.id !== "__none__" &&
                            payables?.items?.[account.id]?.suppliers?.[
                              r.id
                            ] != null
                              ? fmtMoney(
                                  payables.items[account.id].suppliers[
                                    r.id
                                  ]
                                )
                              : "—"}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-slate-500 dark:text-slate-400">
                            {fmtD(r.last)}
                          </td>
                          <td className="px-3 py-3 text-slate-300 dark:text-slate-600">
                            {open ? (
                              <ChevronUp className="h-4 w-4" />
                            ) : (
                              <ChevronDown className="h-4 w-4" />
                            )}
                          </td>
                        </tr>
                        {open && (
                          <tr className="bg-slate-50/60 dark:bg-white/[0.02]">
                            <td colSpan={9} className="px-5 pb-3 pt-1">
                              <DeliveryLines
                                moves={r.moves}
                                {...deliveryProps}
                              />
                              {r.id !== "__none__" && (
                                <div className="mt-2 flex justify-end">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      openAccount(
                                        "supplier",
                                        r.id,
                                        r.name,
                                        r.contact
                                      )
                                    }
                                    className="flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-indigo-600 transition-colors hover:bg-indigo-50 dark:text-indigo-400 dark:hover:bg-indigo-500/10"
                                  >
                                    Open supplier account
                                    <ChevronRight className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              )}
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
    );
  };

  /* ---------- report ---------- */

  const pdfQs = withRange(range);
  if (section !== "ALL") pdfQs.set("section", section);
  const pdfQ = pdfQs.toString();
  const pdfPath = withStockBranch(
    `/reports/suppliers/pdf/${pdfQ ? `?${pdfQ}` : ""}`,
    stockBranch
  );
  const pdfName = `${
    section === "ALL" ? "suppliers" : `${section.toLowerCase()}-suppliers`
  }-report.pdf`;

  const run = (key, fn, messages = {}) => async () => {
    setBusy(key);
    try {
      const msg = messages[await fn()];
      if (msg) toast.success(msg);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };

  const reportActions = (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        size="sm"
        loading={busy === "open"}
        onClick={run("open", () => openPdf(pdfPath, pdfName), {
          downloaded:
            "Couldn't open a preview tab — the report was downloaded instead.",
        })}
      >
        <ExternalLink className="h-3.5 w-3.5" />
        Open Report
      </Button>
      <Button
        variant="secondary"
        size="sm"
        loading={busy === "share"}
        onClick={run("share", () =>
          sharePdf(pdfPath, pdfName, { title }), {
          copied: "Report details copied to clipboard.",
          downloaded:
            "Sharing isn't available on this browser — the PDF was downloaded instead.",
        })}
      >
        <Share2 className="h-3.5 w-3.5" />
        Share
      </Button>
      <Button
        variant="secondary"
        size="sm"
        loading={busy === "download"}
        onClick={run("download", () => downloadPdf(pdfPath, pdfName), {
          downloaded: "Report downloaded.",
        })}
      >
        <FileDown className="h-3.5 w-3.5" />
        Download
      </Button>
      <Button
        variant="secondary"
        size="sm"
        loading={busy === "print"}
        onClick={run("print", () => printPdf(pdfPath, pdfName), {
          printed: "Report sent to the printer.",
          shared: "Use the share sheet to print or save the report.",
          downloaded:
            "Printing isn't available on this browser — the PDF was downloaded instead.",
        })}
      >
        <Printer className="h-3.5 w-3.5" />
        Print
      </Button>
    </div>
  );

  /* ---------- list views ---------- */

  const listEmpty =
    view === "SUPPLIERS" ? supplierRows.length === 0 : itemRows.length === 0;

  const renderList = () => (
    <div className="mx-auto max-w-6xl">
      <PageHero icon={TitleIcon} title={title} sub={blurb}>
        {reportActions}
      </PageHero>

      <DateFilter
        onChange={onRange}
        defaultMode="day"
        persistKey={SUPPLIERS_FILTER_KEY}
        className="mb-6"
      />

      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 px-5 py-4 dark:border-white/5">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex gap-1 rounded-xl border border-slate-200 p-1 dark:border-white/10">
            {VIEW_TABS.map((t) => {
              const Icon = t.icon;
              const active = view === t.key;
              return (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setView(t.key)}
                  className={`flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                    active
                      ? "bg-gradient-to-r from-indigo-600 to-violet-600 text-white shadow-md shadow-indigo-600/30"
                      : "text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-white/10"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {t.label}
                </button>
              );
            })}
            </div>
            <StockBranchPicker
              branch={stockBranch}
              onChange={setStockBranch}
            />
          </div>
          <Badge tone="indigo">
            {view === "SUPPLIERS" ? supplierRows.length : itemRows.length}
          </Badge>
        </div>

        {loading ? (
          <div className="flex justify-center py-16">
            <Spinner />
          </div>
        ) : loadError ? (
          <ErrorState message={loadError} onRetry={load} />
        ) : listEmpty ? (
          <div className="flex flex-col items-center gap-2 px-6 py-16 text-center">
            <Truck className="h-10 w-10 text-slate-300 dark:text-slate-600" />
            <p className="text-sm font-medium text-slate-500 dark:text-slate-400">
              {range.from || range.to
                ? "No deliveries in this period."
                : "No suppliers on record yet."}
            </p>
            <p className="text-xs text-slate-400 dark:text-slate-500">
              {range.from || range.to
                ? "Try widening the date filter."
                : "Supplier accounts appear here after stock is received via Stock In."}
            </p>
          </div>
        ) : view === "SUPPLIERS" ? (
          <>
            {/* Mobile: compact cards */}
            <ul className="divide-y divide-slate-100 sm:hidden dark:divide-white/5">
              {supplierRows.map((s) => {
                const entry = supplierEntry(s.id);
                const bal =
                  entry?.balance ??
                  (s.stats ? s.stats.creditValue : null);
                const due = entry?.payable ?? 0;
                return (
                  <li key={s.id}>
                    <button
                      type="button"
                      onClick={() =>
                        openAccount("supplier", s.id, s.name, s.contact)
                      }
                      className="flex w-full items-center gap-3 px-4 py-3.5 text-left transition-colors active:bg-indigo-50/60 dark:active:bg-indigo-500/5"
                    >
                      <SupplierAvatar name={s.name} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <p className="truncate text-sm font-semibold">
                            {s.name}
                          </p>
                          {(entry?.unpaid ?? 0) > 0 && (
                            <Badge tone="amber">CREDIT</Badge>
                          )}
                        </div>
                        <p className="truncate text-xs text-slate-400">
                          {s.contact || "No contact"}
                          {s.stats
                            ? ` · ${s.stats.deliveries} deliver${s.stats.deliveries === 1 ? "y" : "ies"}`
                            : ""}
                        </p>
                      </div>
                      <div className="shrink-0 text-right">
                        <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">
                          To pay
                        </p>
                        <p
                          className={`text-sm font-semibold tabular-nums ${
                            bal > 0
                              ? "text-rose-600 dark:text-rose-400"
                              : "text-slate-500 dark:text-slate-400"
                          }`}
                        >
                          {bal != null ? fmtMoney(bal) : "—"}
                        </p>
                        {due > 0 && (
                          <p className="text-[10px] tabular-nums text-slate-400">
                            issued {fmtMoney(due)}
                          </p>
                        )}
                      </div>
                      <PaidMeter stats={s.stats} />
                    </button>
                  </li>
                );
              })}
            </ul>

            {/* Tablet / desktop: table */}
            <div className="hidden overflow-x-auto scroll-slim sm:block">
              <table className="w-full min-w-[52rem] text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200/80 bg-slate-50/60 text-xs uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                    <th className="px-5 py-3.5 font-semibold">Supplier</th>
                    <th className="px-4 py-3.5 text-right font-semibold">
                      Deliveries
                    </th>
                    <th className="px-4 py-3.5 text-right font-semibold">
                      Items
                    </th>
                    <th className="px-4 py-3.5 text-right font-semibold">
                      Balance
                    </th>
                    <th
                      className="px-4 py-3.5 text-right font-semibold"
                      title="FIFO cost of issued stock drawn from the supplier's unpaid deliveries"
                    >
                      To pay — issued
                    </th>
                    <th className="px-4 py-3.5 font-semibold">Paid</th>
                    <th className="px-5 py-3.5 text-right font-semibold">
                      Last supply
                    </th>
                    <th className="w-8 px-3 py-3.5" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                  {supplierRows.map((s) => {
                    const entry = supplierEntry(s.id);
                    const bal =
                      entry?.balance ??
                      (s.stats ? s.stats.creditValue : null);
                    const due =
                      entry?.payable ?? (s.stats ? 0 : null);
                    return (
                      <tr
                        key={s.id}
                        onClick={() =>
                          openAccount("supplier", s.id, s.name, s.contact)
                        }
                        className="cursor-pointer transition-colors hover:bg-indigo-50/60 dark:hover:bg-indigo-500/5"
                      >
                        <td className="px-5 py-3.5">
                          <div className="flex items-center gap-3">
                            <SupplierAvatar name={s.name} />
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <p className="max-w-44 truncate font-semibold">
                                  {s.name}
                                </p>
                                {(entry?.unpaid ?? 0) > 0 && (
                                  <Badge tone="amber">CREDIT</Badge>
                                )}
                              </div>
                              <p className="max-w-44 truncate text-xs text-slate-400">
                                {s.contact || "No contact on record"}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3.5 text-right tabular-nums">
                          {s.stats ? s.stats.deliveries : "—"}
                        </td>
                        <td className="px-4 py-3.5 text-right tabular-nums">
                          {s.stats ? s.stats.items.size : "—"}
                        </td>
                        <td
                          className={`px-4 py-3.5 text-right font-semibold tabular-nums ${
                            bal > 0
                              ? "text-rose-600 dark:text-rose-400"
                              : ""
                          }`}
                        >
                          {bal != null ? fmtMoney(bal) : "—"}
                        </td>
                        <td
                          className={`px-4 py-3.5 text-right font-semibold tabular-nums ${
                            due > 0
                              ? "text-rose-600 dark:text-rose-400"
                              : ""
                          }`}
                        >
                          {due != null ? fmtMoney(due) : "—"}
                        </td>
                        <td className="px-4 py-3.5">
                          <PaidMeter stats={s.stats} />
                        </td>
                        <td className="whitespace-nowrap px-5 py-3.5 text-right tabular-nums text-slate-500 dark:text-slate-400">
                          {s.stats?.last ? fmtD(s.stats.last) : "—"}
                        </td>
                        <td className="px-3 py-3.5 text-slate-300 dark:text-slate-600">
                          <ChevronRight className="h-4 w-4" />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          <>
            {/* Mobile: compact cards */}
            <ul className="divide-y divide-slate-100 sm:hidden dark:divide-white/5">
              {itemRows.map((r) => (
                <li key={r.id}>
                  <button
                    type="button"
                    onClick={() => openAccount("item", r.id, r.name)}
                    className="flex w-full items-center gap-3 px-4 py-3.5 text-left transition-colors active:bg-indigo-50/60 dark:active:bg-indigo-500/5"
                  >
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-violet-500 to-fuchsia-600 text-white shadow-sm shadow-violet-600/20">
                      <Package className="h-4 w-4" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <p className="truncate text-sm font-semibold">
                          {r.name}
                        </p>
                        {r.credit > 0 && (
                          <Badge tone="amber">{r.credit} unpaid</Badge>
                        )}
                      </div>
                      <p className="truncate text-xs text-slate-400">
                        {[...r.suppliers.values()].join(" · ") || "—"}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">
                        To pay
                      </p>
                      <p
                        className={`text-sm font-semibold tabular-nums ${
                          itemPayable(r.id) > 0
                            ? "text-rose-600 dark:text-rose-400"
                            : "text-slate-500 dark:text-slate-400"
                        }`}
                      >
                        {itemPayable(r.id) > 0
                          ? fmtMoney(itemPayable(r.id))
                          : "—"}
                      </p>
                    </div>
                    <PaidMeter stats={r} />
                    <ChevronRight className="h-4 w-4 shrink-0 text-slate-300 dark:text-slate-600" />
                  </button>
                </li>
              ))}
            </ul>

            {/* Tablet / desktop: table */}
            <div className="hidden overflow-x-auto scroll-slim sm:block">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200/80 bg-slate-50/60 text-xs uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                    <th className="px-5 py-3.5 font-semibold">Item</th>
                    <th
                      className="px-4 py-3.5 text-right font-semibold"
                      title="FIFO cost of this item's issued stock drawn from unpaid supplier deliveries"
                    >
                      To pay — issued
                    </th>
                    <th className="px-4 py-3.5 font-semibold">Paid</th>
                    <th className="px-5 py-3.5 text-right font-semibold">
                      Last supplied
                    </th>
                    <th className="w-8 px-3 py-3.5" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                  {itemRows.map((r) => (
                    <tr
                      key={r.id}
                      onClick={() => openAccount("item", r.id, r.name)}
                      className="cursor-pointer transition-colors hover:bg-indigo-50/60 dark:hover:bg-indigo-500/5"
                    >
                      <td className="px-5 py-3.5">
                        <div className="flex items-center gap-3">
                          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-violet-500 to-fuchsia-600 text-white shadow-sm shadow-violet-600/20">
                            <Package className="h-4 w-4" />
                          </span>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <p className="max-w-44 truncate font-semibold">
                                {r.name}
                              </p>
                              {r.credit > 0 && (
                                <Badge tone="amber">
                                  {r.credit} unpaid
                                </Badge>
                              )}
                            </div>
                            <p className="max-w-44 truncate text-xs text-slate-400">
                              {[...r.suppliers.values()].join(" · ") || "—"}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td
                        className={`px-4 py-3.5 text-right font-semibold tabular-nums ${
                          itemPayable(r.id) > 0
                            ? "text-rose-600 dark:text-rose-400"
                            : ""
                        }`}
                      >
                        {fmtMoney(itemPayable(r.id))}
                      </td>
                      <td className="px-4 py-3.5">
                        <PaidMeter stats={r} />
                      </td>
                      <td className="whitespace-nowrap px-5 py-3.5 text-right tabular-nums text-slate-500 dark:text-slate-400">
                        {fmtD(r.last)}
                      </td>
                      <td className="px-3 py-3.5 text-slate-300 dark:text-slate-600">
                        <ChevronRight className="h-4 w-4" />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Card>
    </div>
  );

  return (
    <DashboardLayout
      nav={storeNav(base, section, feats)}
      title={title}
    >
      {account ? (
        accountLoading ? (
          <div className="flex justify-center py-16">
            <Spinner />
          </div>
        ) : accountError ? (
          <div className="mx-auto max-w-6xl">
            <Card>
              <ErrorState
                message={accountError}
                onRetry={() =>
                  openAccount(
                    account.kind,
                    account.id,
                    account.name,
                    account.contact
                  )
                }
              />
            </Card>
          </div>
        ) : account.kind === "supplier" ? (
          renderSupplierAccount()
        ) : (
          renderItemAccount()
        )
      ) : (
        renderList()
      )}
      <CodePromptModal
        open={payIds !== null}
        title={
          payIds && payIds.length > 1
            ? `Pay ${payIds.length} deliveries`
            : "Pay delivery"
        }
        hint="Enter your 6-digit code to record payment to the supplier."
        endpoint={withStockBranch("/stock-movements/pay/", stockBranch)}
        extraBody={{ ids: payIds ?? [] }}
        submitLabel="Mark as paid"
        onClose={() => setPayIds(null)}
        onDone={onPaid}
      />
    </DashboardLayout>
  );
}
