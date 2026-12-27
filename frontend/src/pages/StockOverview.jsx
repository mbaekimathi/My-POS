import {
  ChartColumn,
  ClipboardCheck,
  Package,
  PackageCheck,
  PackageMinus,
  ScanBarcode,
  Search,
  Settings2,
  Truck,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import DashboardLayout from "../components/DashboardLayout";
import ModalShell from "../components/ModalShell";
import PageHero from "../components/PageHero";
import StockActionSelect from "../components/StockActionSelect";
import StockSettingsModal from "../components/StockSettingsModal";
import { Badge, Card, ErrorState, Spinner } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useStockFeed } from "../context/StockFeedContext";
import { useToast } from "../context/ToastContext";
import { api, roleBase } from "../lib/api";
import { withStockBranch } from "../lib/stockBranch";
import { canEditStockSettings } from "../lib/stockSettings";
import { LAST_STORE_SECTION_KEY } from "../lib/storeNav";

const fmtNum = (v) =>
  Number(v).toLocaleString(undefined, { maximumFractionDigits: 6 });

const fmtMoney = (v) =>
  Number(v).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

// Stock status is conveyed by colouring the qty cell — no badge column.
function qtyTone(item) {
  if (!item || !item.track_stock) {
    return "text-slate-400 dark:text-slate-500";
  }
  const q = Number(item.stock_qty ?? 0);
  if (q <= 0) return "text-rose-600 dark:text-rose-400";
  const level = item.low_stock_alert
    ? Number(item.low_stock_level ?? 5)
    : 5;
  if (q <= level) return "text-amber-600 dark:text-amber-400";
  return "text-emerald-600 dark:text-emerald-400";
}

// Serial-tracked items show their qty as an indigo chip — click opens the
// serial-number list for that scope.
function SerialQty({ item, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title="Serial-tracked — view serial numbers"
      className="inline-flex items-center gap-1 rounded-lg bg-indigo-50 px-1.5 py-0.5 ring-1 ring-inset ring-indigo-500/25 transition-colors hover:bg-indigo-100 hover:ring-indigo-500/40 dark:bg-indigo-500/10 dark:ring-indigo-400/25 dark:hover:bg-indigo-500/20"
    >
      <ScanBarcode className="h-3.5 w-3.5 text-indigo-500 dark:text-indigo-400" />
      <span
        className={`font-display font-bold tabular-nums ${qtyTone(item)}`}
      >
        {fmtNum(item.stock_qty)}
      </span>
    </button>
  );
}

function SerialsModal({ view, onClose }) {
  if (!view) return null;
  const { name, unit, scope, item } = view;
  const serials = item.serials ?? [];
  const available = new Set(item.available_serials ?? serials);
  return (
    <ModalShell
      icon={ScanBarcode}
      title={name}
      sub={`${scope.name} · ${fmtNum(item.stock_qty)} ${unit} in stock · ${serials.length} serial${serials.length === 1 ? "" : "s"}`}
      onClose={onClose}
    >
      {serials.length === 0 ? (
        <p className="text-sm text-slate-400 dark:text-slate-500">
          No serial numbers registered for this item.
        </p>
      ) : (
        <ol className="scroll-slim max-h-80 space-y-1 overflow-y-auto">
          {serials.map((sn, i) => (
            <li
              key={sn}
              className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-1.5 dark:bg-white/5"
            >
              <span className="truncate text-xs font-semibold tracking-wide">
                {i + 1}. {sn}
              </span>
              {!available.has(sn) && <Badge tone="amber">IN TRANSIT</Badge>}
            </li>
          ))}
        </ol>
      )}
    </ModalShell>
  );
}

export default function StockOverview({ section = "COUNTER" }) {
  const { user } = useAuth();
  const toast = useToast();
  const base = roleBase(user);
  const sectionName = section === "SHELF" ? "Shelf" : "Counter";
  const sectionSlug = section === "SHELF" ? "shelf" : "counter";

  const [scopes, setScopes] = useState([]); // [{id, name}] — main + every branch that answered
  const [rows, setRows] = useState([]); // [{name, unit, price, items: {scopeId: item}}]
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [search, setSearch] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [serialView, setSerialView] = useState(null); // {name, unit, scope, item}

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
        const byName = new Map();
        results.forEach((items, i) => {
          if (!items) return;
          for (const it of items) {
            if (it.section !== section) continue;
            const row =
              byName.get(it.name) ??
              {
                name: it.name,
                unit: it.unit_of_measure,
                price: it.last_buying_price,
                items: {},
              };
            row.items[scopeDefs[i].id] = it;
            if (row.price == null && it.last_buying_price != null) {
              row.price = it.last_buying_price;
            }
            byName.set(it.name, row);
          }
        });
        setScopes(scopeDefs.filter((_, i) => results[i] !== null));
        setRows(
          [...byName.values()].sort((a, b) => a.name.localeCompare(b.name))
        );
        setLoadError(null);
      } catch (err) {
        setLoadError(err.message);
        if (!silent) toast.error(err.message);
      } finally {
        setLoading(false);
      }
    },
    [toast, section]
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

  const query = search.trim().toUpperCase();
  const visible = rows.filter((r) => !query || r.name.includes(query));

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

  return (
    <DashboardLayout nav={nav} title={`${sectionName} Stock`}>
      <div className="mx-auto max-w-6xl">
        <PageHero
          icon={Package}
          tone="bg-gradient-to-br from-indigo-600 to-violet-600 shadow-indigo-600/25"
          title={`${sectionName} Stock`}
          sub="Every item and its current stock balance across branches. Pick an action to move stock."
          className="mb-5"
        />

        <Card className="overflow-hidden">
          <div className="flex flex-wrap items-center gap-3 border-b border-slate-200/80 px-4 py-3.5 sm:px-5 dark:border-white/5">
            <StockActionSelect
              value=""
              section={section}
              placeholder={{
                icon: Package,
                label: `${sectionName} Stock`,
                tone: "indigo",
              }}
            />
            <div className="relative min-w-44 flex-1">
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
                {visible.map((row) => {
                  const serialTracked = scopes.some(
                    (s) => row.items[s.id]?.track_serials
                  );
                  return (
                    <li key={row.name} className="px-4 py-3">
                      <div className="flex items-baseline gap-2">
                        <p className="min-w-0 flex-1 truncate text-sm font-semibold">
                          {row.name}
                        </p>
                        {serialTracked && (
                          <ScanBarcode
                            className="h-3.5 w-3.5 shrink-0 text-indigo-400"
                            aria-label="Serial tracked"
                          />
                        )}
                        {row.price != null && (
                          <span className="shrink-0 text-xs tabular-nums text-slate-400">
                            {fmtMoney(row.price)}/{row.unit}
                          </span>
                        )}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5">
                        {scopes.map((s) => {
                          const it = row.items[s.id];
                          return (
                            <span
                              key={s.id}
                              className="text-[11px] text-slate-400"
                            >
                              {s.name}{" "}
                              {it?.track_serials ? (
                                <SerialQty
                                  item={it}
                                  onClick={() =>
                                    setSerialView({
                                      name: row.name,
                                      unit: row.unit,
                                      scope: s,
                                      item: it,
                                    })
                                  }
                                />
                              ) : (
                                <span
                                  className={`font-semibold tabular-nums ${qtyTone(it)}`}
                                >
                                  {it ? fmtNum(it.stock_qty) : "—"}
                                </span>
                              )}
                            </span>
                          );
                        })}
                      </div>
                    </li>
                  );
                })}
              </ul>

              {/* Tablet / desktop: one qty column per branch */}
              <div className="hidden overflow-x-auto scroll-slim sm:block">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200/80 bg-slate-50/60 text-xs uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                      <th className="px-5 py-3 font-semibold">Item</th>
                      <th className="px-3 py-3 font-semibold">Unit</th>
                      <th className="px-3 py-3 text-right font-semibold">
                        Buying price
                      </th>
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
                    {visible.map((row) => {
                      const serialTracked = scopes.some(
                        (s) => row.items[s.id]?.track_serials
                      );
                      return (
                        <tr key={row.name}>
                          <td className="px-5 py-2.5 font-semibold">
                            <span className="inline-flex items-center gap-1.5">
                              {row.name}
                              {serialTracked && (
                                <ScanBarcode
                                  className="h-3.5 w-3.5 text-indigo-400"
                                  aria-label="Serial tracked"
                                  title="Serial tracked"
                                />
                              )}
                            </span>
                          </td>
                          <td className="px-3 py-2.5 text-xs text-slate-500 dark:text-slate-400">
                            {row.unit}
                          </td>
                          <td className="px-3 py-2.5 text-right tabular-nums text-slate-600 dark:text-slate-300">
                            {row.price != null ? fmtMoney(row.price) : "—"}
                          </td>
                          {scopes.map((s) => {
                            const it = row.items[s.id];
                            return (
                              <td
                                key={s.id}
                                className="whitespace-nowrap px-3 py-2.5 text-right"
                              >
                                {it?.track_serials ? (
                                  <SerialQty
                                    item={it}
                                    onClick={() =>
                                      setSerialView({
                                        name: row.name,
                                        unit: row.unit,
                                        scope: s,
                                        item: it,
                                      })
                                    }
                                  />
                                ) : (
                                  <span
                                    className={`font-display font-bold tabular-nums ${qtyTone(it)}`}
                                  >
                                    {it ? fmtNum(it.stock_qty) : "—"}
                                  </span>
                                )}
                              </td>
                            );
                          })}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </Card>
      </div>
      <StockSettingsModal
        section={section}
        open={settingsOpen}
        readOnly={!canEditStockSettings(user)}
        onClose={() => setSettingsOpen(false)}
      />
      <SerialsModal view={serialView} onClose={() => setSerialView(null)} />
    </DashboardLayout>
  );
}
