import {
  Boxes,
  Package,
  Search,
  ShoppingBasket,
  Tag,
  Warehouse,
} from "lucide-react";
import { Fragment, useCallback, useEffect, useState } from "react";
import DashboardLayout from "../components/DashboardLayout";
import PageHero from "../components/PageHero";
import { Badge, Card, ErrorState, Spinner } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useStockFeed } from "../context/StockFeedContext";
import { useToast } from "../context/ToastContext";
import StockBranchPicker from "../components/StockBranchPicker";
import { api, roleBase } from "../lib/api";
import {
  featureEnabled,
  preferredStoreSection,
  useFeatureSections,
} from "../lib/sections";
import { useStockBranch, withStockBranch } from "../lib/stockBranch";
import { LAST_STORE_SECTION_KEY } from "../lib/storeNav";

const fmtNum = (v) =>
  Number(v).toLocaleString(undefined, { maximumFractionDigits: 6 });

const TABS = [
  { key: "COUNTER", label: "Counter", icon: ShoppingBasket },
  { key: "SHELF", label: "Shelf", icon: Boxes },
];

const VIEW_TABS = [
  { key: "PRICES", label: "Pricing", icon: Tag },
  { key: "STOCK", label: "Stock", icon: Package },
];

const LAST_STORE_VIEW_KEY = "ma_store_last_view";

const chipCls =
  "rounded-md px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ring-1 ring-inset";

const fieldCls =
  "w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 shadow-sm transition-all placeholder:text-slate-400 hover:border-slate-300 focus:outline-none focus:ring-4 focus:border-indigo-500 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:placeholder:text-slate-500 dark:hover:border-white/20 dark:focus:border-indigo-400";

const dash = (
  <span className="text-slate-300 dark:text-slate-600">—</span>
);

function TabButtons({ tabs, active, onSelect }) {
  return (
    <div className="flex gap-1 rounded-xl border border-slate-200 p-1 dark:border-white/10">
      {tabs.map((t) => {
        const Icon = t.icon;
        const isActive = active === t.key;
        return (
          <button
            key={t.key}
            type="button"
            onClick={() => onSelect(t.key)}
            className={`flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors ${
              isActive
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
  );
}

export default function StoreManagement() {
  const { user } = useAuth();
  const toast = useToast();
  const base = roleBase(user);
  const feats = useFeatureSections();
  const [stockBranch, setStockBranch] = useStockBranch(user);

  const [overview, setOverview] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [picked, setPicked] = useState(() =>
    sessionStorage.getItem(LAST_STORE_SECTION_KEY) === "SHELF"
      ? "SHELF"
      : "COUNTER"
  );
  // A switched-off half can't stay selected — fall back to the enabled
  // one (the guard bounces the page entirely when both are off).
  const section = preferredStoreSection(feats, picked);
  const setSection = (s) => setPicked(s);
  const [view, setView] = useState(() =>
    sessionStorage.getItem(LAST_STORE_VIEW_KEY) === "STOCK"
      ? "STOCK"
      : "PRICES"
  );
  const [search, setSearch] = useState("");

  const nav = [
    ...(featureEnabled(feats, "store_counter")
      ? [
          {
            icon: ShoppingBasket,
            label: "Counter Item Management",
            to: `${base}/store-management/counter-items`,
          },
        ]
      : []),
    ...(featureEnabled(feats, "store_shelf")
      ? [
          {
            icon: Boxes,
            label: "Shelf Item Management",
            to: `${base}/store-management/shelf-items`,
          },
        ]
      : []),
  ];

  const load = useCallback(
    async ({ silent = false } = {}) => {
      if (!silent) setLoading(true);
      try {
        setOverview(
          await api(withStockBranch("/items/branch-overview/", stockBranch))
        );
        setLoadError(null);
      } catch (err) {
        setLoadError(err.message);
        if (!silent) toast.error(err.message);
      } finally {
        setLoading(false);
      }
    },
    [toast, stockBranch]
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

  useEffect(() => {
    sessionStorage.setItem(LAST_STORE_VIEW_KEY, view);
  }, [view]);

  const items = overview?.items ?? [];
  const scopeName = overview?.scope_name ?? "Main store";
  // The scoped catalog fills the first value column, so its branch
  // column (when the scope is itself a branch) is dropped to avoid
  // showing the same figures twice.
  const branchCols = (overview?.branches ?? []).filter(
    (b) => String(b.id) !== String(overview?.scope)
  );

  const query = search.trim().toUpperCase();
  const visible = items
    .filter((i) => i.section === section)
    .filter(
      (i) =>
        !query ||
        i.name.includes(query) ||
        (i.description ?? "").toUpperCase().includes(query) ||
        (i.category?.name ?? "").includes(query)
    );
  const grouped = visible.reduce((acc, item) => {
    const key = item.category?.name ?? "UNCATEGORIZED";
    (acc[key] ??= []).push(item);
    return acc;
  }, {});

  // The value a scope/branch cell carries for the active view.
  const cellValue = (cell) =>
    view === "PRICES"
      ? cell?.for_sale
        ? fmtNum(cell.min_selling_price)
        : null
      : cell?.track_stock
        ? fmtNum(cell.stock_qty ?? 0)
        : null;

  const valueTone =
    view === "PRICES"
      ? "text-emerald-600 dark:text-emerald-400"
      : "text-amber-600 dark:text-amber-400";

  const sectionTabs = TABS.filter((t) =>
    featureEnabled(
      feats,
      t.key === "SHELF" ? "store_shelf" : "store_counter"
    )
  );

  return (
    <DashboardLayout nav={nav} title="Store Management">
      <div className="mx-auto max-w-5xl">
        <PageHero
          icon={Warehouse}
          title="Store Management"
          sub="Compare item prices and stock across branches."
        />

        <Card className="overflow-hidden">
          <div className="flex flex-wrap items-center gap-3 border-b border-slate-200/80 px-5 py-4 dark:border-white/5">
            <TabButtons
              tabs={VIEW_TABS}
              active={view}
              onSelect={(v) => {
                setView(v);
                setSearch("");
              }}
            />
            <TabButtons
              tabs={sectionTabs}
              active={section}
              onSelect={(s) => {
                setSection(s);
                setSearch("");
              }}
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
                placeholder={
                  section === "SHELF"
                    ? "SEARCH SHELF ITEMS"
                    : "SEARCH COUNTER ITEMS"
                }
                autoComplete="off"
                className={`${fieldCls} py-2 pl-9 uppercase`}
              />
            </div>
            <Badge tone="indigo">{visible.length}</Badge>
          </div>

          {loading ? (
            <div className="flex justify-center py-16">
              <Spinner />
            </div>
          ) : loadError && !overview ? (
            <ErrorState message={loadError} onRetry={load} />
          ) : visible.length === 0 ? (
            <div className="flex flex-col items-center gap-2 px-6 py-16 text-center">
              <Package className="h-10 w-10 text-slate-300 dark:text-slate-600" />
              <p className="text-sm font-medium text-slate-500 dark:text-slate-400">
                {query
                  ? `No ${section === "COUNTER" ? "counter" : "shelf"} items match "${search.trim()}".`
                  : `No ${section === "COUNTER" ? "counter" : "shelf"} items registered yet.`}
              </p>
            </div>
          ) : (
            <>
              {/* Mobile: compact list — fits the screen, no sideways scroll */}
              <ul className="divide-y divide-slate-100 sm:hidden dark:divide-white/5">
                {Object.entries(grouped).map(
                  ([categoryName, groupItems], gi) => (
                    <Fragment key={categoryName}>
                      <li
                        className={`bg-slate-50/70 px-4 py-2.5 dark:bg-white/[0.03] ${
                          gi > 0
                            ? "border-t-2 border-slate-200/80 dark:border-white/10"
                            : ""
                        }`}
                      >
                        <div className="flex items-center gap-2">
                          <Badge tone="violet">{categoryName}</Badge>
                          <span className="text-xs text-slate-400">
                            {groupItems.length} item
                            {groupItems.length !== 1 && "s"}
                          </span>
                        </div>
                      </li>
                      {groupItems.map((item) => (
                        <li
                          key={item.id}
                          className={`px-4 py-3 ${
                            item.is_suspended ? "opacity-50" : ""
                          }`}
                        >
                          <div className="flex items-center gap-3">
                            {item.image ? (
                              <img
                                src={item.image}
                                alt={item.name}
                                className="h-10 w-10 shrink-0 rounded-lg object-cover ring-1 ring-slate-200 dark:ring-white/10"
                              />
                            ) : (
                              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-indigo-500/10 to-violet-500/10 text-indigo-500 dark:from-indigo-500/15 dark:to-violet-500/15 dark:text-indigo-400">
                                <Package className="h-5 w-5" />
                              </span>
                            )}
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2">
                                <p className="truncate text-sm font-semibold">
                                  {item.name}
                                </p>
                                {item.is_suspended && (
                                  <Badge tone="rose">SUSPENDED</Badge>
                                )}
                              </div>
                              {item.description && (
                                <p className="truncate text-xs text-slate-400">
                                  {item.description}
                                </p>
                              )}
                              <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1">
                                <span
                                  className={`${chipCls} bg-indigo-100 text-indigo-700 ring-indigo-600/20 dark:bg-indigo-500/15 dark:text-indigo-400 dark:ring-indigo-400/20`}
                                >
                                  {item.unit_of_measure || "—"}
                                </span>
                                {cellValue(item.base) != null && (
                                  <span
                                    className={`text-[11px] font-medium tabular-nums ${valueTone}`}
                                  >
                                    {cellValue(item.base)} · {scopeName}
                                  </span>
                                )}
                                {branchCols.map((b) => {
                                  const v = cellValue(item.branches?.[b.id]);
                                  if (v == null) return null;
                                  return (
                                    <span
                                      key={b.id}
                                      className={`text-[11px] font-medium tabular-nums ${valueTone} ${
                                        item.branches?.[b.id]?.is_suspended
                                          ? "opacity-50"
                                          : ""
                                      }`}
                                    >
                                      {v} · {b.name}
                                    </span>
                                  );
                                })}
                              </div>
                            </div>
                          </div>
                        </li>
                      ))}
                    </Fragment>
                  )
                )}
              </ul>

              {/* Tablet / desktop: table */}
              <div className="hidden overflow-x-auto scroll-slim sm:block">
                <table className="w-full min-w-[34rem] text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200/80 bg-slate-50/60 text-xs uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                      <th className="px-5 py-3.5 font-semibold">
                        <span className="flex items-center gap-2">
                          <Tag className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
                          Item
                        </span>
                      </th>
                      <th className="w-24 px-4 py-3.5 font-semibold">Unit</th>
                      <th className="w-28 px-4 py-3.5 text-right font-semibold">
                        {view === "PRICES" ? "Min price" : "Stock"}
                        <span className="block text-[10px] font-medium normal-case tracking-normal text-slate-400 dark:text-slate-500">
                          {scopeName}
                        </span>
                      </th>
                      {branchCols.map((b) => (
                        <th
                          key={b.id}
                          className="w-28 px-4 py-3.5 text-right font-semibold"
                        >
                          {b.name}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  {Object.entries(grouped).map(([categoryName, groupItems], gi) => (
                    <tbody
                      key={categoryName}
                      className="divide-y divide-slate-100 dark:divide-white/5"
                    >
                      <tr
                        className={`bg-slate-50/70 dark:bg-white/[0.03] ${
                          gi > 0
                            ? "border-t-2 border-slate-200/80 dark:border-white/10"
                            : ""
                        }`}
                      >
                        <td
                          colSpan={3 + branchCols.length}
                          className="px-5 py-2.5"
                        >
                          <div className="flex items-center gap-2">
                            <Badge tone="violet">{categoryName}</Badge>
                            <span className="text-xs text-slate-400">
                              {groupItems.length} item
                              {groupItems.length !== 1 && "s"}
                            </span>
                          </div>
                        </td>
                      </tr>
                      {groupItems.map((item) => (
                        <tr
                          key={item.id}
                          className={`align-middle transition-colors hover:bg-slate-50/70 dark:hover:bg-white/[0.03] ${
                            item.is_suspended ? "opacity-50" : ""
                          }`}
                        >
                          <td className="px-5 py-3.5">
                            <div className="flex items-center gap-3.5">
                              {item.image ? (
                                <img
                                  src={item.image}
                                  alt={item.name}
                                  className="h-11 w-11 shrink-0 rounded-lg object-cover ring-1 ring-slate-200 dark:ring-white/10"
                                />
                              ) : (
                                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-indigo-500/10 to-violet-500/10 text-indigo-500 dark:from-indigo-500/15 dark:to-violet-500/15 dark:text-indigo-400">
                                  <Package className="h-5 w-5" />
                                </span>
                              )}
                              <div className="min-w-0">
                                <div className="flex items-center gap-2">
                                  <p className="truncate text-sm font-semibold">
                                    {item.name}
                                  </p>
                                  {item.is_suspended && (
                                    <Badge tone="rose">SUSPENDED</Badge>
                                  )}
                                </div>
                                {item.description && (
                                  <p className="truncate text-xs text-slate-400">
                                    {item.description}
                                  </p>
                                )}
                              </div>
                            </div>
                          </td>
                          <td className="whitespace-nowrap px-4 py-3.5">
                            <span
                              className={`${chipCls} bg-indigo-100 text-indigo-700 ring-indigo-600/20 dark:bg-indigo-500/15 dark:text-indigo-400 dark:ring-indigo-400/20`}
                            >
                              {item.unit_of_measure || "—"}
                            </span>
                          </td>
                          <td
                            className={`whitespace-nowrap px-4 py-3.5 text-right text-xs font-medium tabular-nums ${valueTone}`}
                          >
                            {cellValue(item.base) ?? dash}
                          </td>
                          {branchCols.map((b) => {
                            const cell = item.branches?.[b.id];
                            return (
                              <td
                                key={b.id}
                                className={`whitespace-nowrap px-4 py-3.5 text-right text-xs font-medium tabular-nums ${valueTone} ${
                                  cell?.is_suspended ? "opacity-50" : ""
                                }`}
                              >
                                {cellValue(cell) ?? dash}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  ))}
                </table>
              </div>
            </>
          )}
        </Card>
      </div>
    </DashboardLayout>
  );
}
