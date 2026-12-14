import {
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Package,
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
import DashboardLayout from "../components/DashboardLayout";
import { Badge, Button, Card, ErrorState, Spinner } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { api, roleBase } from "../lib/api";
import { storeNav } from "../lib/storeNav";

const fmtNum = (v) =>
  Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 });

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

function DeliveryLines({ moves }) {
  return (
    <table className="w-full text-left text-xs">
      <thead>
        <tr className="border-b border-slate-200/60 text-[10px] uppercase tracking-wide text-slate-400 dark:border-white/10">
          <th className="py-1.5 pr-3 font-semibold">Date</th>
          <th className="px-3 py-1.5 text-right font-semibold">Qty</th>
          <th className="px-3 py-1.5 text-right font-semibold">Price</th>
          <th className="px-3 py-1.5 text-right font-semibold">Total</th>
          <th className="px-3 py-1.5 text-center font-semibold">Paid</th>
          <th className="py-1.5 pl-3 font-semibold">Received by</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-slate-100 dark:divide-white/5">
        {moves.map((m) => (
          <tr key={m.id}>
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
            <td className="px-3 py-1.5 text-center">
              <PaidBadge paid={m.paid} />
            </td>
            <td className="max-w-40 truncate py-1.5 pl-3 text-slate-500 dark:text-slate-400">
              {m.created_by_name ?? "—"}
            </td>
          </tr>
        ))}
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
  const sectionQ = section === "ALL" ? "" : `&section=${section}`;

  const [suppliers, setSuppliers] = useState([]);
  const [movements, setMovements] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [view, setView] = useState("SUPPLIERS");

  const [account, setAccount] = useState(null); // {kind: "supplier"|"item", id, name, contact}
  const [accountMoves, setAccountMoves] = useState([]);
  const [accountLoading, setAccountLoading] = useState(false);
  const [accountError, setAccountError] = useState(null);
  const [expanded, setExpanded] = useState({});

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [sups, movs] = await Promise.all([
        api("/suppliers/"),
        api(`/stock-movements/?kind=STOCK_IN${sectionQ}`),
      ]);
      setSuppliers(sups);
      setMovements(movs);
      setLoadError(null);
    } catch (err) {
      setLoadError(err.message);
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [sectionQ, toast]);

  useEffect(() => {
    load();
  }, [load]);

  const supplierStats = useMemo(() => {
    const map = new Map();
    for (const m of movements) {
      if (m.supplier == null) continue;
      const g =
        map.get(m.supplier) ?? {
          deliveries: 0,
          qty: 0,
          value: 0,
          last: null,
          items: new Set(),
          credit: 0,
        };
      g.deliveries += 1;
      g.qty += Number(m.qty);
      g.value += Number(m.qty) * Number(m.buying_price ?? 0);
      g.items.add(m.item);
      if (m.paid === false) g.credit += 1;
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
    return section === "ALL" ? rows : rows.filter((r) => r.stats);
  }, [suppliers, supplierStats, section]);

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
        };
      g.deliveries += 1;
      g.qty += Number(m.qty);
      g.value += Number(m.qty) * Number(m.buying_price ?? 0);
      if (m.supplier != null) g.suppliers.set(m.supplier, m.supplier_name);
      if (!g.last || m.created_at > g.last) g.last = m.created_at;
      map.set(m.item, g);
    }
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [movements]);

  const openAccount = useCallback(
    async (kind, id, name, contact) => {
      setAccount({ kind, id, name, contact });
      setAccountMoves([]);
      setExpanded({});
      setAccountLoading(true);
      setAccountError(null);
      try {
        const key = kind === "supplier" ? "supplier" : "item";
        setAccountMoves(
          await api(
            `/stock-movements/?kind=STOCK_IN&${key}=${id}${sectionQ}`
          )
        );
      } catch (err) {
        setAccountError(err.message);
      } finally {
        setAccountLoading(false);
      }
    },
    [sectionQ]
  );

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
      <div className="mx-auto max-w-4xl space-y-5">
        <Button variant="secondary" size="sm" onClick={() => setAccount(null)}>
          <ArrowLeft className="h-3.5 w-3.5" />
          All suppliers
        </Button>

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
          <div className="grid grid-cols-2 gap-x-6 gap-y-3 px-6 py-4 sm:grid-cols-4">
            {[
              ["Deliveries", accountMoves.length],
              ["Items supplied", rows.length],
              ["Total qty", fmtNum(totalQty)],
              ["Total value", fmtMoney(totalValue)],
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
            <div className="border-t border-slate-200/80 px-6 py-2.5 dark:border-white/5">
              <p className="text-xs font-semibold text-amber-600 dark:text-amber-400">
                {credits} deliver{credits === 1 ? "y" : "ies"} on credit
              </p>
            </div>
          )}
        </Card>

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
                            <td colSpan={6} className="px-5 pb-3 pt-1">
                              <DeliveryLines moves={r.moves} />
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
      <div className="mx-auto max-w-4xl space-y-5">
        <Button variant="secondary" size="sm" onClick={() => setAccount(null)}>
          <ArrowLeft className="h-3.5 w-3.5" />
          Items supplied
        </Button>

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
          <div className="grid grid-cols-2 gap-x-6 gap-y-3 px-6 py-4 sm:grid-cols-4">
            {[
              ["Deliveries", accountMoves.length],
              ["Supplier accounts", supplierCount],
              ["Total qty", fmtNum(totalQty)],
              ["Total value", fmtMoney(totalValue)],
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
                            <td colSpan={6} className="px-5 pb-3 pt-1">
                              <DeliveryLines moves={r.moves} />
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

  /* ---------- list views ---------- */

  const listEmpty =
    view === "SUPPLIERS" ? supplierRows.length === 0 : itemRows.length === 0;

  const renderList = () => (
    <div className="mx-auto max-w-4xl">
      <div className="mb-6 flex items-start gap-3.5">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-600 to-violet-600 text-white shadow-md shadow-indigo-600/25">
          <TitleIcon className="h-5.5 w-5.5" />
        </span>
        <div>
          <h2 className="font-display text-xl font-bold sm:text-2xl">{title}</h2>
          <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
            {blurb}
          </p>
        </div>
      </div>

      <Card className="overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200/80 px-5 py-4 dark:border-white/5">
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
              No suppliers on record yet.
            </p>
            <p className="text-xs text-slate-400 dark:text-slate-500">
              Supplier accounts appear here after stock is received via Stock
              In.
            </p>
          </div>
        ) : view === "SUPPLIERS" ? (
          <div className="overflow-x-auto scroll-slim">
            <table className="w-full min-w-[40rem] text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200/80 bg-slate-50/60 text-xs uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                  <th className="px-5 py-3.5 font-semibold">Supplier</th>
                  <th className="px-4 py-3.5 font-semibold">Contact</th>
                  <th className="px-4 py-3.5 text-right font-semibold">
                    Deliveries
                  </th>
                  <th className="px-4 py-3.5 text-right font-semibold">
                    Items
                  </th>
                  <th className="px-4 py-3.5 text-right font-semibold">
                    Total value
                  </th>
                  <th className="px-5 py-3.5 text-right font-semibold">
                    Last supply
                  </th>
                  <th className="w-8 px-3 py-3.5" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                {supplierRows.map((s) => (
                  <tr
                    key={s.id}
                    onClick={() =>
                      openAccount("supplier", s.id, s.name, s.contact)
                    }
                    className="cursor-pointer transition-colors hover:bg-indigo-50/60 dark:hover:bg-indigo-500/5"
                  >
                    <td className="px-5 py-3.5">
                      <div className="flex items-center gap-2">
                        <p className="max-w-56 truncate font-semibold">
                          {s.name}
                        </p>
                        {s.stats?.credit > 0 && (
                          <Badge tone="amber">CREDIT</Badge>
                        )}
                      </div>
                    </td>
                    <td className="max-w-40 truncate px-4 py-3.5 text-slate-500 dark:text-slate-400">
                      {s.contact || "—"}
                    </td>
                    <td className="px-4 py-3.5 text-right tabular-nums">
                      {s.stats ? s.stats.deliveries : "—"}
                    </td>
                    <td className="px-4 py-3.5 text-right tabular-nums">
                      {s.stats ? s.stats.items.size : "—"}
                    </td>
                    <td className="px-4 py-3.5 text-right font-semibold tabular-nums">
                      {s.stats ? fmtMoney(s.stats.value) : "—"}
                    </td>
                    <td className="whitespace-nowrap px-5 py-3.5 text-right tabular-nums text-slate-500 dark:text-slate-400">
                      {s.stats?.last ? fmtD(s.stats.last) : "—"}
                    </td>
                    <td className="px-3 py-3.5 text-slate-300 dark:text-slate-600">
                      <ChevronRight className="h-4 w-4" />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="overflow-x-auto scroll-slim">
            <table className="w-full min-w-[40rem] text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200/80 bg-slate-50/60 text-xs uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                  <th className="px-5 py-3.5 font-semibold">Item</th>
                  <th className="px-4 py-3.5 text-right font-semibold">
                    Suppliers
                  </th>
                  <th className="px-4 py-3.5 text-right font-semibold">
                    Deliveries
                  </th>
                  <th className="px-4 py-3.5 text-right font-semibold">
                    Total qty
                  </th>
                  <th className="px-4 py-3.5 text-right font-semibold">
                    Total value
                  </th>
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
                      <p className="max-w-56 truncate font-semibold">{r.name}</p>
                      <p className="truncate text-xs text-slate-400">
                        {[...r.suppliers.values()].join(" · ") || "—"}
                      </p>
                    </td>
                    <td className="px-4 py-3.5 text-right tabular-nums">
                      {r.suppliers.size}
                    </td>
                    <td className="px-4 py-3.5 text-right tabular-nums">
                      {r.deliveries}
                    </td>
                    <td className="px-4 py-3.5 text-right tabular-nums">
                      {fmtNum(r.qty)} {r.uom}
                    </td>
                    <td className="px-4 py-3.5 text-right font-semibold tabular-nums">
                      {fmtMoney(r.value)}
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
        )}
      </Card>
    </div>
  );

  return (
    <DashboardLayout nav={storeNav(base, section)} title={title}>
      {account ? (
        accountLoading ? (
          <div className="flex justify-center py-16">
            <Spinner />
          </div>
        ) : accountError ? (
          <div className="mx-auto max-w-4xl">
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
    </DashboardLayout>
  );
}
