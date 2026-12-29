import {
  AlertTriangle,
  Ban,
  ChartColumn,
  CircleOff,
  Eye,
  Package,
  PackageCheck,
  Wallet,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import DashboardLayout from "../components/DashboardLayout";
import DateFilter from "../components/DateFilter";
import {
  dayLabel,
  iso,
  useDateRange,
  withRange,
} from "../lib/dateRange";
import PageHero from "../components/PageHero";
import { Badge, Card, ErrorState, Spinner, StatCard } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useStockFeed } from "../context/StockFeedContext";
import { useToast } from "../context/ToastContext";
import StockBranchPicker from "../components/StockBranchPicker";
import { api, roleBase } from "../lib/api";
import {
  featureEnabled,
  useFeatureSections,
} from "../lib/sections";
import { useStockBranch, withStockBranch } from "../lib/stockBranch";
import { LAST_STORE_SECTION_KEY, reportNav } from "../lib/storeNav";

const fmtNum = (v) =>
  Number(v).toLocaleString(undefined, { maximumFractionDigits: 6 });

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

// Shelf items only move through purchases (stock-in), issues (trade
// out, stock out, transfers) and returns — so the shelf report boils
// the ledger down to those four buckets between opening and closing.
const SHELF_COLUMNS = [
  { key: "opening", label: "Opening" },
  { key: "stocked_in", label: "Purchase" },
  {
    key: "issued",
    label: "Trade Out (Issue)",
    get: (i) =>
      Number(i.traded_out ?? 0) +
      Number(i.stocked_out ?? 0) +
      Number(i.transferred_out ?? 0),
  },
  { key: "production_qty", label: "Sold" },
  { key: "traded_in", label: "Trade In (Return)" },
  { key: "closing", label: "Closing" },
];

const colValue = (col, item) =>
  col.get ? col.get(item) : Number(item[col.key] ?? 0);

// Buckets that count as activity for a day — opening/closing are
// derived balances, not activity.
const ACTIVITY_KEYS = [
  "requested",
  "stocked_in",
  "transferred_in",
  "traded_in",
  "traded_out",
  "produced_in",
  "transferred_out",
  "stocked_out",
  "production_qty",
];
// Ledger columns/buckets that only exist while the company uses the
// production section — they drop out entirely when it's switched off.
const PRODUCTION_COLS = new Set(["produced_in", "production_qty"]);
const rowActive = (r, keys = ACTIVITY_KEYS) =>
  keys.some((k) => Number(r[k] ?? 0) !== 0);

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
  const feats = useFeatureSections();
  const productionOn = featureEnabled(feats, "production_management");
  const sectionName = section === "SHELF" ? "Shelf" : "Counter";
  const nav = reportNav(base, section);
  const [stockBranch, setStockBranch] = useStockBranch(user);
  const today = iso(new Date());
  const { range, onRange } = useDateRange({ from: today, to: today });
  const [days, setDays] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);

  const load = useCallback(
    async ({ silent = false } = {}) => {
      if (!silent) setLoading(true);
      try {
        const qs = withRange(range);
        qs.set("per_day", "1");
        setDays(
          await api(
            withStockBranch(`/stock-report/?${qs.toString()}`, stockBranch)
          )
        );
        setLoadError(null);
      } catch (err) {
        setLoadError(err.message);
        if (!silent) toast.error(err.message);
      } finally {
        setLoading(false);
      }
    },
    [range, toast, stockBranch]
  );

  useEffect(() => {
    load();
  }, [load]);

  const feed = useStockFeed();
  useEffect(() => {
    if (feed?.version != null) load({ silent: true });
  }, [feed?.version, load]);

  useEffect(() => {
    sessionStorage.setItem(LAST_STORE_SECTION_KEY, section);
  }, [section]);

  const allCols = section === "SHELF" ? SHELF_COLUMNS : MOVEMENT_COLUMNS;
  const columns = productionOn
    ? allCols
    : allCols.filter((c) => !PRODUCTION_COLS.has(c.key));
  const activeKeys = productionOn
    ? ACTIVITY_KEYS
    : ACTIVITY_KEYS.filter((k) => !PRODUCTION_COLS.has(k));
  const visibleDays = days.map((d) => ({
    ...d,
    rows: d.rows.filter((i) => i.section === section),
  }));
  // A lone-day report always renders its day; over a range, only days
  // where this section actually moved show up.
  const activeDays = visibleDays.filter(
    (d) => days.length === 1 || d.rows.some((r) => rowActive(r, activeKeys))
  );
  // The most recent day's closing = the balance at the end of the
  // range — that's what the stat cards describe.
  const latest = visibleDays[0]?.rows ?? [];
  const inStock = latest.filter((i) => stockStatus(i) === "IN STOCK");
  const lowStock = latest.filter((i) => stockStatus(i) === "LOW STOCK");
  const outStock = latest.filter((i) => stockStatus(i) === "OUT OF STOCK");
  const suspended = latest.filter((i) => i.is_suspended);
  const stockValue = latest.reduce(
    (sum, i) =>
      sum +
      (i.for_sale && i.min_selling_price
        ? Number(i.min_selling_price) * Number(i.closing ?? 0)
        : 0),
    0
  );

  return (
    <DashboardLayout nav={nav} title={`${sectionName}-Stock Report`}>
      <div className="mx-auto max-w-7xl">
        <PageHero
          icon={ChartColumn}
          title={`${sectionName}-Stock Report`}
          sub={
            section === "SHELF"
              ? "Opening, purchases, issues, returns and closing balances for shelf items."
              : "Opening, movement and closing balances for counter items."
          }
        />

        <div className="mb-6 flex flex-wrap items-center gap-3">
          <StockBranchPicker
            branch={stockBranch}
            onChange={setStockBranch}
          />
          <DateFilter onChange={onRange} defaultMode="day" />
        </div>

        {loading ? (
          <div className="flex justify-center py-16">
            <Spinner />
          </div>
        ) : loadError && latest.length === 0 ? (
          <Card>
            <ErrorState message={loadError} onRetry={load} />
          </Card>
        ) : (
          <div className="space-y-6">
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-3 xl:grid-cols-6">
              <StatCard
                icon={Package}
                label="Items"
                value={latest.length}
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

            {activeDays.length === 0 ? (
              <Card>
                <p className="px-6 py-12 text-center text-sm text-slate-400">
                  No {sectionName.toLowerCase()} activity in this period.
                </p>
              </Card>
            ) : (
              activeDays.map((d) => {
                const moved = d.rows.filter((r) =>
                  rowActive(r, activeKeys)
                ).length;
                return (
                  <Card key={d.date} className="overflow-hidden">
                    <div className="flex items-center gap-2 border-b border-slate-200/80 px-5 py-4 dark:border-white/5">
                      <h3 className="font-display font-semibold">
                        {dayLabel(d.date)}
                      </h3>
                      <span className="text-xs text-slate-400">
                        {moved} item{moved !== 1 && "s"} moved
                      </span>
                    </div>
                    {d.rows.length === 0 ? (
                      <p className="px-6 py-12 text-center text-sm text-slate-400">
                        No {sectionName.toLowerCase()} items yet.
                      </p>
                    ) : (
                      <MovementTable
                        items={d.rows}
                        columns={columns}
                        section={section}
                      />
                    )}
                  </Card>
                );
              })
            )}
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}

function MovementTable({ items, columns, section }) {
  const { user } = useAuth();
  const base = roleBase(user);
  const feats = useFeatureSections();
  const productionOn = featureEnabled(feats, "production_management");
  const navigate = useNavigate();
  const totals = columns.reduce((acc, col) => {
    acc[col.key] = items.reduce((s, i) => s + colValue(col, i), 0);
    return acc;
  }, {});
  const totalPayable = items.reduce(
    (s, i) => s + Number(i.supplier_payable ?? 0),
    0
  );
  const totalProdCost = items.reduce(
    (s, i) => s + Number(i.production_cost ?? 0),
    0
  );
  const totalProdOwed = items.reduce(
    (s, i) => s + Number(i.production_payable ?? 0),
    0
  );

  return (
                <div className="max-h-[calc(100dvh-7rem)] overflow-auto scroll-slim">
                  <table
                    className={`w-full text-left text-sm ${
                      section === "SHELF"
                        ? "min-w-[64rem]"
                        : "min-w-[76rem]"
                    }`}
                  >
                    <thead>
                      <tr className="border-b border-slate-200/80 bg-slate-50/60 text-xs uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                        <th className="sticky left-0 top-0 z-30 border-b border-slate-200/80 bg-slate-50 px-5 py-3.5 font-semibold dark:border-white/5 dark:bg-[#0a0f1e]">
                          Item
                        </th>
                        <th className="sticky top-0 z-20 border-b border-slate-200/80 bg-slate-50 px-3 py-3.5 text-left font-semibold dark:border-white/5 dark:bg-[#0a0f1e]">
                          Unit
                        </th>
                        {columns.map((col, i) => (
                          <th
                            key={col.key}
                            className={`sticky top-0 z-20 border-b border-slate-200/80 bg-slate-50 py-3.5 text-right font-semibold dark:border-white/5 dark:bg-[#0a0f1e] ${
                              i === columns.length - 1 ? "px-5" : "px-3"
                            }`}
                          >
                            {col.label}
                          </th>
                        ))}
                        {section === "SHELF" && productionOn && (
                          <th
                            className="sticky top-0 z-20 border-b border-slate-200/80 bg-slate-50 px-3 py-3.5 text-right font-semibold dark:border-white/5 dark:bg-[#0a0f1e]"
                            title="FIFO cost of the estimated shelf units sold through production in range — 'owed' is the part still owed to unpaid supplier deliveries"
                          >
                            Production Payable
                          </th>
                        )}
                        {section === "SHELF" && (
                          <th
                            className="sticky top-0 z-20 border-b border-slate-200/80 bg-slate-50 px-5 py-3.5 text-right font-semibold dark:border-white/5 dark:bg-[#0a0f1e]"
                            title="FIFO cost of the stock traded out / issued out in range — the amount owed to suppliers for the issued units"
                          >
                            Supplier Payable
                          </th>
                        )}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                      {items.map((item) => (
                        <tr
                          key={item.id}
                          className={`transition-colors hover:bg-slate-50/70 dark:hover:bg-white/[0.03] ${
                            item.is_suspended ? "opacity-50" : ""
                          }`}
                        >
                          <td className="sticky left-0 z-10 bg-white px-5 py-3 dark:bg-[#0a0f1e]">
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
                          </td>
                          <td className="px-3 py-3 text-left text-xs uppercase text-slate-400">
                            {item.unit_of_measure}
                          </td>
                          {columns.map((col, i) => (
                            <td
                              key={col.key}
                              className={`py-3 text-right tabular-nums ${
                                i === columns.length - 1
                                  ? "px-5 font-display font-bold"
                                  : "px-3"
                              }`}
                            >
                              {fmtNum(colValue(col, item))}
                            </td>
                          ))}
                          {section === "SHELF" && productionOn && (
                            <td className="px-3 py-3 text-right">
                              <div className="flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() =>
                                    navigate(
                                      `${base}/production-management/shelf/${item.id}`
                                    )
                                  }
                                  title="View production detail"
                                  aria-label={`View production detail for ${item.name}`}
                                  className="rounded-md p-1 text-slate-400 transition-colors hover:bg-indigo-50 hover:text-indigo-600 dark:hover:bg-indigo-500/10 dark:hover:text-indigo-400"
                                >
                                  <Eye className="h-4 w-4" />
                                </button>
                                <div>
                                  <span className="font-display font-bold tabular-nums">
                                    {fmtMoney(item.production_cost ?? 0)}
                                  </span>
                                  {Number(item.production_payable ?? 0) >
                                    0 && (
                                    <p className="text-[10px] tabular-nums text-slate-400">
                                      owed{" "}
                                      {fmtMoney(item.production_payable)}
                                    </p>
                                  )}
                                </div>
                              </div>
                            </td>
                          )}
                          {section === "SHELF" && (
                            <td className="px-5 py-3 text-right">
                              <div className="flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() =>
                                    navigate(
                                      `${base}/store-management/shelf-suppliers?item=${item.id}&name=${encodeURIComponent(item.name)}`
                                    )
                                  }
                                  title="View supplier payables"
                                  aria-label={`View supplier payables for ${item.name}`}
                                  className="rounded-md p-1 text-slate-400 transition-colors hover:bg-indigo-50 hover:text-indigo-600 dark:hover:bg-indigo-500/10 dark:hover:text-indigo-400"
                                >
                                  <Eye className="h-4 w-4" />
                                </button>
                                <span className="font-display font-bold tabular-nums">
                                  {fmtMoney(item.supplier_payable ?? 0)}
                                </span>
                              </div>
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="border-t border-slate-200/80 bg-slate-50/60 font-semibold dark:border-white/5 dark:bg-white/[0.02]">
                        <td className="sticky bottom-0 left-0 z-30 border-t border-slate-200/80 bg-slate-100 px-5 py-3.5 dark:border-white/10 dark:bg-[#0a0f1e]">
                          Total
                        </td>
                        <td className="sticky bottom-0 z-20 border-t border-slate-200/80 bg-slate-100 px-3 py-3.5 dark:border-white/10 dark:bg-[#0a0f1e]" />
                        {columns.map((col, i) => (
                          <td
                            key={col.key}
                            className={`sticky bottom-0 z-20 border-t border-slate-200/80 bg-slate-100 py-3.5 text-right tabular-nums dark:border-white/10 dark:bg-[#0a0f1e] ${
                              i === columns.length - 1 ? "px-5" : "px-3"
                            }`}
                          >
                            {fmtNum(totals[col.key])}
                          </td>
                        ))}
                        {section === "SHELF" && productionOn && (
                          <td className="sticky bottom-0 z-20 border-t border-slate-200/80 bg-slate-100 px-3 py-3.5 text-right font-display font-bold tabular-nums dark:border-white/10 dark:bg-[#0a0f1e]">
                            {fmtMoney(totalProdCost)}
                            {totalProdOwed > 0 && (
                              <p className="text-[10px] font-normal tabular-nums text-slate-400">
                                owed {fmtMoney(totalProdOwed)}
                              </p>
                            )}
                          </td>
                        )}
                        {section === "SHELF" && (
                          <td className="sticky bottom-0 z-20 border-t border-slate-200/80 bg-slate-100 px-5 py-3.5 text-right font-display font-bold tabular-nums dark:border-white/10 dark:bg-[#0a0f1e]">
                            {fmtMoney(totalPayable)}
                          </td>
                        )}
                      </tr>
                    </tfoot>
                  </table>
                </div>
  );
}
