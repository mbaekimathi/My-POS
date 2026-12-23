import {
  ChartColumn,
  Check,
  ClipboardCheck,
  History,
  Loader2,
  PackageCheck,
  PackageMinus,
  Search,
  Settings2,
  Truck,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import DashboardLayout from "../components/DashboardLayout";
import PageHero from "../components/PageHero";
import StockActionSelect from "../components/StockActionSelect";
import StockSettingsModal from "../components/StockSettingsModal";
import { Badge, Card, ErrorState, Spinner, StatCard } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useStockFeed } from "../context/StockFeedContext";
import { useToast } from "../context/ToastContext";
import StockBranchPicker from "../components/StockBranchPicker";
import { api, roleBase } from "../lib/api";
import { useStockBranch, withStockBranch } from "../lib/stockBranch";
import { canEditStockSettings } from "../lib/stockSettings";
import { LAST_STORE_SECTION_KEY } from "../lib/storeNav";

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

const varianceCls = (v) =>
  v === 0
    ? "text-slate-400"
    : v > 0
      ? "text-emerald-600 dark:text-emerald-400"
      : "text-rose-600 dark:text-rose-400";

// Stock status is conveyed by colouring the stock figure — no badge.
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

export default function StockTake({ section = "COUNTER" }) {
  const { user } = useAuth();
  const toast = useToast();
  const base = roleBase(user);
  const [stockBranch, setStockBranch] = useStockBranch(user);
  const sectionName = section === "SHELF" ? "Shelf" : "Counter";
  const sectionSlug = section === "SHELF" ? "shelf" : "counter";

  const [items, setItems] = useState([]);
  const [takes, setTakes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [search, setSearch] = useState("");
  const [counts, setCounts] = useState({});
  const [saving, setSaving] = useState({});
  const [settingsOpen, setSettingsOpen] = useState(false);

  const nav = [
    {
      icon: ClipboardCheck,
      label: `${sectionName} Stock Take`,
      to: `${base}/store-management/${sectionSlug}-stock-take`,
    },
    {
      icon: PackageCheck,
      label: "Store Requests",
      to: `${base}/store-management/requests`,
    },
    {
      icon: PackageMinus,
      label: "Store Returns",
      to: `${base}/store-management/returns`,
    },
    {
      icon: Truck,
      label: `${sectionName} Suppliers`,
      to: `${base}/store-management/${sectionSlug}-suppliers`,
    },
    {
      icon: ChartColumn,
      label: `${sectionName}-Stock Report`,
      to: `${base}/store-management/${sectionSlug}-stock-report`,
    },
    {
      icon: Settings2,
      label: `${sectionName} Stock Settings`,
      active: settingsOpen,
      onClick: () => setSettingsOpen(true),
    },
  ];

  const load = useCallback(
    async ({ silent = false } = {}) => {
      if (!silent) setLoading(true);
      try {
        const [itemData, takeData] = await Promise.all([
          api(withStockBranch("/items/", stockBranch)),
          api(
            withStockBranch(
              `/stock-takes/?section=${section}`,
              stockBranch
            )
          ),
        ]);
        setItems(itemData);
        setTakes(takeData);
        setLoadError(null);
      } catch (err) {
        setLoadError(err.message);
        if (!silent) toast.error(err.message);
      } finally {
        setLoading(false);
      }
    },
    [section, toast, stockBranch]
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

  const latest = useMemo(() => {
    const m = {};
    for (const t of takes) if (!(t.item in m)) m[t.item] = t;
    return m;
  }, [takes]);

  useEffect(() => {
    setCounts((prev) => {
      const next = { ...prev };
      for (const [id, t] of Object.entries(latest)) {
        if (next[id] === undefined) next[id] = String(Number(t.physical_qty));
      }
      return next;
    });
  }, [latest]);

  const query = search.trim().toUpperCase();
  const tracked = items.filter((i) => i.section === section);
  const visible = tracked.filter(
    (i) =>
      !query ||
      i.name.includes(query) ||
      (i.category?.name ?? "").includes(query)
  );

  const countedCount = tracked.filter((i) => latest[i.id]).length;
  const varianceCount = tracked.filter(
    (i) => latest[i.id] && Number(latest[i.id].variance) !== 0
  ).length;

  const save = async (item) => {
    const raw = counts[item.id];
    if (raw == null || raw === "") return;
    const qty = Number(raw);
    if (!Number.isFinite(qty) || qty < 0) {
      toast.error(`Enter a valid count for "${item.name}".`);
      return;
    }
    const prev = latest[item.id];
    if (prev && Number(prev.physical_qty) === qty) return;
    setSaving((s) => ({ ...s, [item.id]: true }));
    try {
      const take = await api(withStockBranch("/stock-takes/", stockBranch), {
        method: "POST",
        body: { item: item.id, physical_qty: qty },
      });
      setTakes((t) => [take, ...t]);
    } catch (err) {
      toast.error(firstErr(err.data) ?? err.message);
    } finally {
      setSaving((s) => ({ ...s, [item.id]: false }));
    }
  };

  const varianceFor = (item) => {
    const raw = counts[item.id];
    if (raw == null || raw === "") return null;
    return Number(raw) - Number(item.stock_qty ?? 0);
  };

  return (
    <DashboardLayout nav={nav} title={`${sectionName} Stock Take`}>
      <div className="mx-auto max-w-5xl">
        <PageHero
          icon={ClipboardCheck}
          title={`${sectionName} Stock Take`}
          sub="Enter the physical count for each item — the variance is shown against the system balance. Counts are saved as you go and do not change the system stock."
          className="mb-5"
        />

        <div className="mb-5 grid grid-cols-2 gap-4 sm:grid-cols-3">
          <StatCard
            icon={ClipboardCheck}
            label="Counted"
            value={`${countedCount} / ${visible.length}`}
            tone="indigo"
          />
          <StatCard
            icon={History}
            label="With Variance"
            value={varianceCount}
            tone={varianceCount ? "amber" : "emerald"}
          />
        </div>

        <Card className="overflow-hidden">
          <div className="flex flex-wrap items-center gap-3 border-b border-slate-200/80 px-4 py-3.5 sm:px-5 dark:border-white/5">
            <StockActionSelect
              value=""
              section={section}
              placeholder={{
                icon: ClipboardCheck,
                label: `${sectionName} Stock Take`,
                tone: "slate",
              }}
            />
            <StockBranchPicker
              branch={stockBranch}
              onChange={setStockBranch}
            />
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value.toUpperCase())}
                placeholder="SEARCH ITEMS"
                autoComplete="off"
                className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2 pl-9 text-sm uppercase text-slate-900 shadow-sm transition-all placeholder:text-slate-400 hover:border-slate-300 focus:border-indigo-500 focus:outline-none focus:ring-4 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:placeholder:text-slate-500 dark:hover:border-white/20 dark:focus:border-indigo-400"
              />
            </div>
          </div>

          {loading ? (
            <div className="flex justify-center py-16">
              <Spinner />
            </div>
          ) : loadError && items.length === 0 ? (
            <ErrorState message={loadError} onRetry={load} />
          ) : visible.length === 0 ? (
            <p className="px-6 py-16 text-center text-sm text-slate-400">
              No tracked {sectionName.toLowerCase()} items found.
            </p>
          ) : (
            <>
            {/* Mobile: compact list — fits the screen, no sideways scroll */}
            <ul className="divide-y divide-slate-100 sm:hidden dark:divide-white/5">
              {visible.map((item) => {
                const variance = varianceFor(item);
                const take = latest[item.id];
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
                        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] tabular-nums">
                          <span className={`font-semibold ${qtyTone(item)}`}>
                            System {fmtNum(item.stock_qty)}
                          </span>
                          <span
                            className={`font-bold ${
                              variance === null
                                ? "text-slate-300 dark:text-slate-600"
                                : varianceCls(variance)
                            }`}
                          >
                            {variance === null
                              ? "—"
                              : `${variance > 0 ? "+" : ""}${fmtNum(variance)}`}
                          </span>
                          {saving[item.id] ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-500" />
                          ) : take ? (
                            <span
                              className="inline-flex items-center gap-1 font-semibold text-emerald-600 dark:text-emerald-400"
                              title={`Counted by ${
                                take.counted_by_name ?? "—"
                              } · ${fmtDT(take.created_at)}`}
                            >
                              <Check className="h-3 w-3" />
                              Saved{" "}
                              {new Date(take.created_at).toLocaleTimeString(
                                "en-GB",
                                { hour: "2-digit", minute: "2-digit" }
                              )}
                            </span>
                          ) : null}
                        </div>
                      </div>
                      <div className="w-20 shrink-0">
                        <input
                          type="number"
                          min="0"
                          step="any"
                          inputMode="decimal"
                          value={counts[item.id] ?? ""}
                          disabled={saving[item.id]}
                          onChange={(e) =>
                            setCounts((prev) => ({
                              ...prev,
                              [item.id]: e.target.value,
                            }))
                          }
                          onBlur={() => save(item)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") e.target.blur();
                          }}
                          placeholder="0"
                          aria-label={`Physical count for ${item.name}`}
                          className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-sm text-right tabular-nums text-slate-900 shadow-sm transition-all placeholder:text-slate-300 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/15 disabled:opacity-60 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:placeholder:text-slate-600 dark:focus:border-indigo-400"
                        />
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>

            {/* Tablet / desktop: table */}
            <div className="hidden overflow-x-auto scroll-slim sm:block">
              <table className="w-full min-w-[40rem] text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200/80 bg-slate-50/60 text-xs uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                    <th className="px-5 py-3 font-semibold">Item</th>
                    <th className="px-3 py-3 text-right font-semibold">
                      System Stock
                    </th>
                    <th className="w-32 px-3 py-3 text-right font-semibold">
                      Physical Count
                    </th>
                    <th className="px-3 py-3 text-right font-semibold">
                      Variance
                    </th>
                    <th className="w-28 px-5 py-3 text-center font-semibold">
                      Saved
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                  {visible.map((item) => {
                    const variance = varianceFor(item);
                    const take = latest[item.id];
                    return (
                      <tr
                        key={item.id}
                        className={`transition-colors hover:bg-slate-50/70 dark:hover:bg-white/[0.03] ${
                          item.is_suspended ? "opacity-50" : ""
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
                        <td className="px-3 py-2.5">
                          <input
                            type="number"
                            min="0"
                            step="any"
                            inputMode="decimal"
                            value={counts[item.id] ?? ""}
                            disabled={saving[item.id]}
                            onChange={(e) =>
                              setCounts((prev) => ({
                                ...prev,
                                [item.id]: e.target.value,
                              }))
                            }
                            onBlur={() => save(item)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") e.target.blur();
                            }}
                            placeholder="0"
                            className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-sm text-right tabular-nums text-slate-900 shadow-sm transition-all placeholder:text-slate-300 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/15 disabled:opacity-60 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:placeholder:text-slate-600 dark:focus:border-indigo-400"
                          />
                        </td>
                        <td
                          className={`px-3 py-2.5 text-right font-display font-bold tabular-nums ${
                            variance === null
                              ? "text-slate-300 dark:text-slate-600"
                              : varianceCls(variance)
                          }`}
                        >
                          {variance === null
                            ? "—"
                            : `${
                                variance > 0 ? "+" : ""
                              }${fmtNum(variance)}`}
                        </td>
                        <td className="px-5 py-2.5 text-center">
                          {saving[item.id] ? (
                            <Loader2 className="mx-auto h-4 w-4 animate-spin text-indigo-500" />
                          ) : take ? (
                            <span
                              className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-600 dark:text-emerald-400"
                              title={`Counted by ${
                                take.counted_by_name ?? "—"
                              } · ${fmtDT(take.created_at)}`}
                            >
                              <Check className="h-3.5 w-3.5" />
                              {new Date(take.created_at).toLocaleTimeString(
                                "en-GB",
                                { hour: "2-digit", minute: "2-digit" }
                              )}
                            </span>
                          ) : (
                            <span className="text-slate-300 dark:text-slate-600">
                              —
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            </>
          )}
        </Card>

        {takes.length > 0 && (
          <Card className="mt-6 overflow-hidden">
            <div className="border-b border-slate-200/80 px-5 py-4 dark:border-white/5">
              <h3 className="font-display font-semibold">Recent counts</h3>
            </div>
            <ul className="divide-y divide-slate-100 dark:divide-white/5">
              {takes.slice(0, 8).map((t) => {
                const v = Number(t.variance);
                return (
                  <li
                    key={t.id}
                    className="flex items-center gap-3.5 px-5 py-3 text-sm"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-semibold">{t.item_name}</p>
                      <p className="truncate text-xs text-slate-400">
                        Counted {fmtNum(t.physical_qty)} vs system{" "}
                        {fmtNum(t.system_qty)} · {t.counted_by_name ?? "—"} ·{" "}
                        {fmtDT(t.created_at)}
                      </p>
                    </div>
                    <span
                      className={`shrink-0 font-display text-sm font-bold tabular-nums ${varianceCls(
                        v
                      )}`}
                    >
                      {v > 0 ? "+" : ""}
                      {fmtNum(v)}
                    </span>
                  </li>
                );
              })}
            </ul>
          </Card>
        )}
      </div>
      <StockSettingsModal
        section={section}
        open={settingsOpen}
        readOnly={!canEditStockSettings(user)}
        onClose={() => setSettingsOpen(false)}
      />
    </DashboardLayout>
  );
}
