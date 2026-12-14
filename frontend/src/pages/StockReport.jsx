import {
  AlertTriangle,
  Ban,
  ChartColumn,
  CircleOff,
  Package,
  PackageCheck,
  Wallet,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import DashboardLayout from "../components/DashboardLayout";
import DateFilter from "../components/DateFilter";
import { useDateRange, withRange } from "../lib/dateRange";
import { Badge, Card, ErrorState, Spinner, StatCard } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { api, roleBase } from "../lib/api";
import { LAST_STORE_SECTION_KEY, reportNav } from "../lib/storeNav";

const fmtNum = (v) =>
  Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 });

const fmtMoney = (v) =>
  Number(v).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const MOVEMENT_COLUMNS = [
  { key: "opening", label: "Opening" },
  { key: "requested", label: "Requested" },
  { key: "stocked_in", label: "Stocked In" },
  { key: "transferred_in", label: "Transferred In" },
  { key: "traded_in", label: "Traded In" },
  { key: "traded_out", label: "Traded Out" },
  { key: "produced_in", label: "Produced In" },
  { key: "transferred_out", label: "Transferred Out" },
  { key: "stocked_out", label: "Stocked Out" },
  { key: "closing", label: "Closing Balance" },
];

function stockStatus(item) {
  const q = Number(item.closing ?? 0);
  const level = item.low_stock_alert
    ? Number(item.low_stock_level ?? 5)
    : 5;
  if (q <= 0) return "OUT OF STOCK";
  if (q <= level) return "LOW STOCK";
  return "IN STOCK";
}

export default function StockReport({ section = "COUNTER" }) {
  const { user } = useAuth();
  const toast = useToast();
  const base = roleBase(user);
  const sectionName = section === "SHELF" ? "Shelf" : "Counter";
  const nav = reportNav(base);
  const { range, onRange } = useDateRange();
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = withRange(range).toString();
      setItems(await api(`/stock-report/${qs ? `?${qs}` : ""}`));
      setLoadError(null);
    } catch (err) {
      setLoadError(err.message);
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [range, toast]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    sessionStorage.setItem(LAST_STORE_SECTION_KEY, section);
  }, [section]);

  const visible = items.filter((i) => i.section === section);
  const inStock = visible.filter((i) => stockStatus(i) === "IN STOCK");
  const lowStock = visible.filter((i) => stockStatus(i) === "LOW STOCK");
  const outStock = visible.filter((i) => stockStatus(i) === "OUT OF STOCK");
  const suspended = visible.filter((i) => i.is_suspended);
  const stockValue = visible.reduce(
    (sum, i) =>
      sum +
      (i.for_sale && i.min_selling_price
        ? Number(i.min_selling_price) * Number(i.closing ?? 0)
        : 0),
    0
  );

  const totals = MOVEMENT_COLUMNS.reduce((acc, col) => {
    acc[col.key] = visible.reduce((s, i) => s + Number(i[col.key] ?? 0), 0);
    return acc;
  }, {});

  return (
    <DashboardLayout nav={nav} title={`${sectionName}-Stock Report`}>
      <div className="mx-auto max-w-7xl">
        <div className="mb-6 flex items-start gap-3.5">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-600 to-violet-600 text-white shadow-md shadow-indigo-600/25">
            <ChartColumn className="h-5.5 w-5.5" />
          </span>
          <div>
            <h2 className="font-display text-xl font-bold sm:text-2xl">
              {sectionName}-Stock Report
            </h2>
            <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
              Opening, movement and closing balances for {sectionName.toLowerCase()} items.
            </p>
          </div>
        </div>

        <DateFilter onChange={onRange} className="mb-6" />

        {loading ? (
          <div className="flex justify-center py-16">
            <Spinner />
          </div>
        ) : loadError && visible.length === 0 ? (
          <Card>
            <ErrorState message={loadError} onRetry={load} />
          </Card>
        ) : (
          <div className="space-y-6">
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-3 xl:grid-cols-6">
              <StatCard
                icon={Package}
                label="Items"
                value={visible.length}
                tone="indigo"
              />
              <StatCard
                icon={PackageCheck}
                label="In Stock"
                value={inStock.length}
                tone="emerald"
              />
              <StatCard
                icon={AlertTriangle}
                label="Low Stock"
                value={lowStock.length}
                tone="amber"
              />
              <StatCard
                icon={CircleOff}
                label="Out of Stock"
                value={outStock.length}
                tone="rose"
              />
              <StatCard
                icon={Ban}
                label="Suspended"
                value={suspended.length}
                tone="violet"
              />
              <StatCard
                icon={Wallet}
                label="Stock Value"
                value={fmtMoney(stockValue)}
                tone="emerald"
              />
            </div>

            <Card className="overflow-hidden">
              <div className="border-b border-slate-200/80 px-5 py-4 dark:border-white/5">
                <h3 className="font-display font-semibold">
                  Movement summary
                </h3>
              </div>
              {visible.length === 0 ? (
                <p className="px-6 py-12 text-center text-sm text-slate-400">
                  No {sectionName.toLowerCase()} items yet.
                </p>
              ) : (
                <div className="overflow-x-auto scroll-slim">
                  <table className="w-full min-w-[76rem] text-left text-sm">
                    <thead>
                      <tr className="border-b border-slate-200/80 bg-slate-50/60 text-xs uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                        <th className="px-5 py-3.5 font-semibold">Item</th>
                        {MOVEMENT_COLUMNS.map((col, i) => (
                          <th
                            key={col.key}
                            className={`py-3.5 text-right font-semibold ${
                              i === MOVEMENT_COLUMNS.length - 1
                                ? "px-5"
                                : "px-3"
                            }`}
                          >
                            {col.label}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                      {visible.map((item) => (
                        <tr
                          key={item.id}
                          className={`transition-colors hover:bg-slate-50/70 dark:hover:bg-white/[0.03] ${
                            item.is_suspended ? "opacity-50" : ""
                          }`}
                        >
                          <td className="px-5 py-3">
                            <div className="flex items-center gap-2">
                              <p className="truncate font-semibold">
                                {item.name}
                              </p>
                              {item.is_suspended && (
                                <Badge tone="rose">SUSPENDED</Badge>
                              )}
                              {!item.track_stock && (
                                <Badge tone="slate">TRACKING OFF</Badge>
                              )}
                            </div>
                            <p className="truncate text-xs text-slate-400">
                              {item.category ?? "UNCATEGORIZED"} ·{" "}
                              {item.section} · {item.unit_of_measure}
                            </p>
                          </td>
                          {MOVEMENT_COLUMNS.map((col, i) => (
                            <td
                              key={col.key}
                              className={`py-3 text-right tabular-nums ${
                                i === MOVEMENT_COLUMNS.length - 1
                                  ? "px-5 font-display font-bold"
                                  : "px-3"
                              }`}
                            >
                              {fmtNum(item[col.key])}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="border-t border-slate-200/80 bg-slate-50/60 font-semibold dark:border-white/5 dark:bg-white/[0.02]">
                        <td className="px-5 py-3.5">Total</td>
                        {MOVEMENT_COLUMNS.map((col, i) => (
                          <td
                            key={col.key}
                            className={`py-3.5 text-right tabular-nums ${
                              i === MOVEMENT_COLUMNS.length - 1
                                ? "px-5"
                                : "px-3"
                            }`}
                          >
                            {fmtNum(totals[col.key])}
                          </td>
                        ))}
                      </tr>
                    </tfoot>
                  </table>
                </div>
              )}
            </Card>
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}
