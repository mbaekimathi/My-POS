import {
  Boxes,
  Search,
  ShoppingBasket,
  Warehouse,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import DashboardLayout from "../components/DashboardLayout";
import PageHero from "../components/PageHero";
import StockActionSelect from "../components/StockActionSelect";
import { Card, ErrorState, Spinner } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useStockFeed } from "../context/StockFeedContext";
import { useToast } from "../context/ToastContext";
import { api, roleBase } from "../lib/api";
import { withStockBranch } from "../lib/stockBranch";
import { useFeatureSections } from "../lib/sections";
import { productionNav, productionStoreActions } from "../lib/storeNav";

const fmtNum = (v) =>
  Number(v).toLocaleString(undefined, { maximumFractionDigits: 6 });

const SECTIONS = [
  { key: "SHELF", label: "Shelf Items", icon: Boxes },
  { key: "COUNTER", label: "Counter Items", icon: ShoppingBasket },
];

// Stock status is conveyed by colouring the qty cell — no badge column.
function qtyTone(item) {
  if (!item || !item.track_stock) {
    return "text-slate-400 dark:text-slate-500";
  }
  const q = Number(item.stock_qty ?? 0);
  if (q <= 0) return "text-rose-600 dark:text-rose-400";
  const level = item.low_stock_alert ? Number(item.low_stock_level ?? 5) : 5;
  if (q <= level) return "text-amber-600 dark:text-amber-400";
  return "text-emerald-600 dark:text-emerald-400";
}

export default function ProductionStore() {
  const { user } = useAuth();
  const toast = useToast();
  const base = roleBase(user);
  const nav = useMemo(() => productionNav(base), [base]);

  const [scopes, setScopes] = useState([]); // [{id, name}] — main + every branch that answered
  const [rows, setRows] = useState([]); // [{name, unit, section, items: {scopeId: item}}]
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [section, setSection] = useState("SHELF");
  const [search, setSearch] = useState("");

  const feats = useFeatureSections();
  const actions = useMemo(
    () => productionStoreActions(base, feats),
    [base, feats]
  );

  const load = useCallback(
    async ({ silent = false } = {}) => {
      if (!silent) setLoading(true);
      try {
        const branches = await api("/branches/").catch(() => []);
        const scopeDefs = [
          { id: "", name: "Main store" },
          ...branches.map((b) => ({ id: String(b.id), name: b.name })),
        ];
        // Each branch keeps an independent item catalog — pull every scope
        // and merge on item name. Scopes that 403/fail are dropped.
        const results = await Promise.all(
          scopeDefs.map((s) =>
            api(withStockBranch("/items/", s.id)).catch(() => null)
          )
        );
        const byKey = new Map();
        results.forEach((items, i) => {
          if (!items) return;
          for (const it of items) {
            const key = `${it.section}:${it.name}`;
            const row =
              byKey.get(key) ??
              {
                name: it.name,
                unit: it.unit_of_measure,
                section: it.section,
                items: {},
              };
            row.items[scopeDefs[i].id] = it;
            byKey.set(key, row);
          }
        });
        setScopes(scopeDefs.filter((_, i) => results[i] !== null));
        setRows([...byKey.values()].sort((a, b) => a.name.localeCompare(b.name)));
        setLoadError(null);
      } catch (err) {
        setLoadError(err.message);
        if (!silent) toast.error(err.message);
      } finally {
        setLoading(false);
      }
    },
    [toast]
  );

  useEffect(() => {
    load();
  }, [load]);

  const feed = useStockFeed();
  useEffect(() => {
    if (feed?.version != null) load({ silent: true });
  }, [feed?.version, load]);

  const query = search.trim().toUpperCase();
  const visible = rows.filter(
    (r) => r.section === section && (!query || r.name.includes(query))
  );

  return (
    <DashboardLayout nav={nav} title="Production Store">
      <div className="mx-auto max-w-6xl">
        <PageHero
          icon={Warehouse}
          tone="amber"
          title="Production Store"
          sub="Everything the store holds for production. Pick an action to move stock."
          className="mb-5"
        />

        <Card className="overflow-hidden">
          <div className="flex flex-wrap items-center gap-3 border-b border-slate-200/80 px-4 py-3.5 sm:px-5 dark:border-white/5">
            <StockActionSelect
              value=""
              actions={actions}
              placeholder={{
                icon: Warehouse,
                label: "Production Store",
                tone: "amber",
              }}
            />
            <div className="flex gap-1 rounded-xl border border-slate-200 p-1 dark:border-white/10">
              {SECTIONS.map((t) => (
                <button
                  key={t.key}
                  onClick={() => setSection(t.key)}
                  className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                    section === t.key
                      ? "bg-gradient-to-r from-amber-500 to-orange-600 text-white shadow-md shadow-amber-600/30"
                      : "text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-white/10"
                  }`}
                >
                  <t.icon className="h-3.5 w-3.5" />
                  {t.label}
                </button>
              ))}
            </div>
            <div className="relative min-w-44 flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value.toUpperCase())}
                placeholder="SEARCH ITEMS"
                autoComplete="off"
                className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2 pl-9 text-sm uppercase text-slate-900 shadow-sm transition-all placeholder:text-slate-400 hover:border-slate-300 focus:border-amber-500 focus:outline-none focus:ring-4 focus:ring-amber-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:placeholder:text-slate-500 dark:hover:border-white/20 dark:focus:border-amber-400"
              />
            </div>
          </div>

          {loading ? (
            <div className="flex justify-center py-16">
              <Spinner />
            </div>
          ) : loadError && rows.length === 0 ? (
            <ErrorState message={loadError} onRetry={load} />
          ) : visible.length === 0 ? (
            <p className="px-6 py-16 text-center text-sm text-slate-400">
              No items found.
            </p>
          ) : (
            <>
              {/* Mobile: item + per-branch balances (qty coloured by status) */}
              <ul className="divide-y divide-slate-100 sm:hidden dark:divide-white/5">
                {visible.map((row) => (
                  <li key={row.name} className="px-4 py-3">
                    <p className="truncate text-sm font-semibold">{row.name}</p>
                    <p className="truncate text-xs text-slate-400">
                      {row.unit}
                    </p>
                    <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5">
                      {scopes.map((s) => {
                        const it = row.items[s.id];
                        return (
                          <span
                            key={s.id}
                            className="text-[11px] text-slate-400"
                          >
                            {s.name}{" "}
                            <span
                              className={`font-semibold tabular-nums ${qtyTone(it)}`}
                            >
                              {it ? fmtNum(it.stock_qty) : "—"}
                            </span>
                          </span>
                        );
                      })}
                    </div>
                  </li>
                ))}
              </ul>

              {/* Tablet / desktop: one qty column per branch */}
              <div className="hidden overflow-x-auto scroll-slim sm:block">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200/80 bg-slate-50/60 text-xs uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                      <th className="px-5 py-3 font-semibold">Item</th>
                      <th className="px-3 py-3 font-semibold">Unit</th>
                      {scopes.map((s) => (
                        <th
                          key={s.id}
                          className="whitespace-nowrap px-3 py-3 text-right font-semibold"
                        >
                          {s.name}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                    {visible.map((row) => (
                      <tr key={row.name}>
                        <td className="px-5 py-2.5 font-semibold">
                          {row.name}
                        </td>
                        <td className="px-3 py-2.5 text-xs text-slate-500 dark:text-slate-400">
                          {row.unit}
                        </td>
                        {scopes.map((s) => {
                          const it = row.items[s.id];
                          return (
                            <td
                              key={s.id}
                              className={`whitespace-nowrap px-3 py-2.5 text-right font-display font-bold tabular-nums ${qtyTone(it)}`}
                            >
                              {it ? fmtNum(it.stock_qty) : "—"}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </Card>
      </div>
    </DashboardLayout>
  );
}
