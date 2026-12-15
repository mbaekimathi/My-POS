import {
  Ban,
  Boxes,
  ChartColumn,
  FlaskConical,
  Link2,
  Search,
  ShoppingBasket,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import DashboardLayout from "../components/DashboardLayout";
import DateFilter from "../components/DateFilter";
import { iso, useDateRange, withRange } from "../lib/dateRange";
import { Badge, Card, ErrorState, Spinner, StatCard } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { api, roleBase } from "../lib/api";
import { productionNav } from "../lib/storeNav";

const fmtNum = (v) =>
  Number(v).toLocaleString(undefined, { maximumFractionDigits: 4 });

const TABS = [
  { key: "SHELF", label: "Shelf Items", icon: Boxes },
  { key: "COUNTER", label: "Counter Items", icon: ShoppingBasket },
];

const fieldCls =
  "w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 shadow-sm transition-all placeholder:text-slate-400 hover:border-slate-300 focus:outline-none focus:ring-4 focus:border-amber-500 focus:ring-amber-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:placeholder:text-slate-500 dark:hover:border-white/20 dark:focus:border-amber-400";

export default function ProductionReport() {
  const { user } = useAuth();
  const toast = useToast();
  const base = roleBase(user);
  const nav = useMemo(() => productionNav(base), [base]);

  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);

  const [tab, setTab] = useState("SHELF");
  const [search, setSearch] = useState("");
  const today = iso(new Date());
  const { range, onRange } = useDateRange({ from: today, to: today });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = withRange(range).toString();
      setRows(await api(`/production-report/${qs ? `?${qs}` : ""}`));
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

  const query = search.trim().toUpperCase();
  // Highest-transacting items first — usage for shelf, sales for counter.
  const visible = rows
    .filter((r) => r.section === tab)
    .filter(
      (r) =>
        !query ||
        r.name.includes(query) ||
        (r.category ?? "").includes(query)
    )
    .sort(
      (a, b) =>
        (tab === "SHELF"
          ? Number(b.usage) - Number(a.usage)
          : Number(b.sold) - Number(a.sold)) ||
        a.name.localeCompare(b.name)
    );

  const inProduction = visible.filter((r) => r.linked > 0).length;
  const events = visible.reduce(
    (s, r) => s + (tab === "SHELF" ? r.used_events : r.produced_events),
    0
  );
  const suspended = visible.filter((r) => r.is_suspended).length;
  const isShelf = tab === "SHELF";

  const sumCol = (key) => {
    let any = false;
    const s = visible.reduce((acc, r) => {
      if (r[key] === null || r[key] === undefined) return acc;
      any = true;
      return acc + Number(r[key]);
    }, 0);
    return any ? s : null;
  };
  const totals = {
    opening: sumCol("opening"),
    traded_in: sumCol("traded_in"),
    total: sumCol("total"),
    usage: sumCol("usage"),
    main: sumCol(isShelf ? "portions" : "sold"),
    variation: sumCol("variation"),
    closing: sumCol("closing"),
  };

  return (
    <DashboardLayout nav={nav} title="Production Report">
      <div className="mx-auto max-w-5xl">
        <div className="mb-6 flex items-start gap-3.5">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-amber-500 to-orange-600 text-white shadow-md shadow-amber-600/25">
            <ChartColumn className="h-5.5 w-5.5" />
          </span>
          <div>
            <h2 className="font-display text-xl font-bold sm:text-2xl">
              Production Report
            </h2>
            <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
              Actual production totals per item — shelf stock consumed and
              counter stock produced.
            </p>
          </div>
        </div>

        <div className="mb-5 flex flex-wrap items-center gap-3">
          <div className="inline-flex gap-1 rounded-xl border border-slate-200 p-1 dark:border-white/10">
            {TABS.map((t) => (
              <button
                key={t.key}
                onClick={() => {
                  setTab(t.key);
                  setSearch("");
                }}
                className={`flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition-colors ${
                  tab === t.key
                    ? "bg-gradient-to-r from-amber-500 to-orange-600 text-white shadow-md shadow-amber-600/30"
                    : "text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-white/10"
                }`}
              >
                <t.icon className="h-4 w-4" />
                {t.label}
              </button>
            ))}
          </div>
          <div className="relative min-w-44 flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value.toUpperCase())}
              placeholder={
                tab === "SHELF"
                  ? "SEARCH SHELF ITEMS"
                  : "SEARCH COUNTER ITEMS"
              }
              autoComplete="off"
              className={`${fieldCls} py-2 pl-9 uppercase`}
            />
          </div>
          <DateFilter
            onChange={onRange}
            defaultMode="day"
            className="w-full"
          />
        </div>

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
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
              <StatCard
                icon={isShelf ? Boxes : ShoppingBasket}
                label={isShelf ? "Shelf Items" : "Counter Items"}
                value={visible.length}
                tone="amber"
              />
              <StatCard
                icon={Link2}
                label="In Production"
                value={inProduction}
                tone="indigo"
              />
              <StatCard
                icon={FlaskConical}
                label={isShelf ? "Production Runs" : "Batches Produced"}
                value={events}
                tone="emerald"
              />
              <StatCard
                icon={Ban}
                label="Suspended"
                value={suspended}
                tone="rose"
              />
            </div>

            <Card className="overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 px-4 py-4 sm:px-5 dark:border-white/5">
                <div>
                  <h3 className="font-display font-semibold">
                    {isShelf
                      ? "Shelf items — production report"
                      : "Counter items — production report"}
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-400">
                    {isShelf
                      ? "Portions sums the counter-item portions sold through each item's production links (≈ in the item's unit). Live balance = total − usage · Variation = live balance vs actual closing stock."
                      : "Total = opening + traded in + produced · Live balance = total − usage − sales · Variation = live balance vs actual closing stock."}
                  </p>
                  <p className="mt-1 text-[11px] font-medium text-slate-400 sm:hidden">
                    Tap an item for its full breakdown
                  </p>
                </div>
                <Badge tone="amber">{visible.length}</Badge>
              </div>
              {visible.length === 0 ? (
                <p className="px-6 py-16 text-center text-sm text-slate-400">
                  No {isShelf ? "shelf" : "counter"} items found.
                </p>
              ) : (
                <>
                {/* Mobile: compact list — fits the screen, no sideways scroll */}
                <ul className="divide-y divide-slate-100 sm:hidden dark:divide-white/5">
                  {visible.map((r) => (
                    <li
                      key={r.id}
                      className={r.is_suspended ? "opacity-50" : ""}
                    >
                      <Link
                        to={`${base}/production-management/${
                          isShelf ? "shelf" : "counter"
                        }/${r.id}`}
                        className="block px-4 py-3"
                      >
                        <div className="flex items-center gap-3">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <p className="truncate text-sm font-semibold">
                                {r.name}
                              </p>
                              {r.is_suspended && (
                                <Badge tone="rose">SUSPENDED</Badge>
                              )}
                              {!r.track_stock && (
                                <Badge tone="slate">TRACKING OFF</Badge>
                              )}
                            </div>
                            <p className="truncate text-xs text-slate-400">
                              {r.category ?? "UNCATEGORIZED"} ·{" "}
                              {r.unit_of_measure}
                            </p>
                          </div>
                          <div className="shrink-0 text-right">
                            {r.closing === null ? (
                              <span className="text-[10px] font-semibold text-slate-400">
                                NOT TRACKED
                              </span>
                            ) : (
                              <p className="font-display text-sm font-bold tabular-nums">
                                {fmtNum(r.closing)}
                              </p>
                            )}
                            <p className="text-[9px] font-bold uppercase tracking-wider text-slate-400">
                              Closing
                            </p>
                          </div>
                        </div>
                        <div className="mt-2.5 grid grid-cols-3 gap-1.5">
                          {[
                            ["Opening", r.opening],
                            ["Traded in", r.traded_in],
                            ["Total", r.total, "font-semibold"],
                            [
                              "Usage",
                              r.usage,
                              "text-amber-600 dark:text-amber-400",
                            ],
                            [
                              isShelf ? "Portions" : "Sales",
                              isShelf ? r.portions : r.sold,
                              "text-emerald-600 dark:text-emerald-400",
                              isShelf && Number(r.sold_equiv) > 0
                                ? `≈ ${fmtNum(r.sold_equiv)} ${r.unit_of_measure}`
                                : null,
                            ],
                            [
                              "Variation",
                              r.variation,
                              Number(r.variation) !== 0
                                ? "font-semibold text-rose-600 dark:text-rose-400"
                                : "text-slate-500 dark:text-slate-400",
                            ],
                          ].map(([label, v, cls, sub]) => (
                            <div
                              key={label}
                              className="rounded-lg bg-slate-50 px-2 py-1.5 dark:bg-white/[0.04]"
                            >
                              <p className="text-[9px] font-bold uppercase tracking-wider text-slate-400">
                                {label}
                              </p>
                              <p
                                className={`mt-0.5 text-xs tabular-nums ${cls ?? ""}`}
                              >
                                {v === null ? "—" : fmtNum(v)}
                              </p>
                              {sub && (
                                <p className="text-[9px] text-slate-400">
                                  {sub}
                                </p>
                              )}
                            </div>
                          ))}
                        </div>
                      </Link>
                    </li>
                  ))}
                </ul>
                <div className="border-t border-slate-200/80 bg-slate-50/40 px-4 py-4 sm:hidden dark:border-white/5 dark:bg-white/[0.02]">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Totals · {visible.length} item
                    {visible.length === 1 ? "" : "s"}
                  </p>
                  <div className="mt-2 grid grid-cols-3 gap-1.5">
                    {[
                      ["Opening", totals.opening],
                      ["Traded in", totals.traded_in],
                      ["Total", totals.total, "font-semibold"],
                      [
                        "Usage",
                        totals.usage,
                        "text-amber-600 dark:text-amber-400",
                      ],
                      [
                        isShelf ? "Portions" : "Sales",
                        totals.main,
                        "text-emerald-600 dark:text-emerald-400",
                      ],
                      [
                        "Variation",
                        totals.variation,
                        Number(totals.variation) !== 0
                          ? "font-semibold text-rose-600 dark:text-rose-400"
                          : "text-slate-500 dark:text-slate-400",
                      ],
                      ["Closing", totals.closing, "font-semibold"],
                    ].map(([label, v, cls]) => (
                      <div
                        key={label}
                        className="rounded-lg bg-white px-2 py-1.5 dark:bg-white/[0.06]"
                      >
                        <p className="text-[9px] font-bold uppercase tracking-wider text-slate-400">
                          {label}
                        </p>
                        <p
                          className={`mt-0.5 text-xs font-semibold tabular-nums ${cls ?? ""}`}
                        >
                          {v === null ? "—" : fmtNum(v)}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Tablet / desktop: sticky-column table */}
                <div className="scroll-slim hidden max-h-[calc(100dvh-9rem)] overflow-auto sm:block">
                  <table className="w-full min-w-[52rem] text-left text-sm">
                    <thead>
                      <tr className="border-b border-slate-200/80 bg-slate-50/60 text-xs uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                        <th className="sticky left-0 top-0 z-30 min-w-40 border-b border-slate-200/80 bg-slate-50 px-3 py-3.5 font-semibold sm:min-w-52 sm:px-5 dark:border-white/5 dark:bg-[#0a0f1e]">
                          Item
                        </th>
                        <th className="sticky top-0 z-20 border-b border-slate-200/80 bg-slate-50 px-3 py-3.5 font-semibold dark:border-white/5 dark:bg-[#0a0f1e]">
                          Unit
                        </th>
                        <th className="sticky top-0 z-20 border-b border-slate-200/80 bg-slate-50 px-3 py-3.5 text-right font-semibold dark:border-white/5 dark:bg-[#0a0f1e]">
                          Opening
                        </th>
                        <th className="sticky top-0 z-20 border-b border-slate-200/80 bg-slate-50 px-3 py-3.5 text-right font-semibold dark:border-white/5 dark:bg-[#0a0f1e]">
                          Traded In
                        </th>
                        <th className="sticky top-0 z-20 border-b border-slate-200/80 bg-slate-50 px-3 py-3.5 text-right font-semibold dark:border-white/5 dark:bg-[#0a0f1e]">
                          Total
                        </th>
                        <th className="sticky top-0 z-20 border-b border-slate-200/80 bg-slate-50 px-3 py-3.5 text-right font-semibold dark:border-white/5 dark:bg-[#0a0f1e]">
                          Usage
                        </th>
                        <th className="sticky top-0 z-20 border-b border-slate-200/80 bg-slate-50 px-3 py-3.5 text-right font-semibold dark:border-white/5 dark:bg-[#0a0f1e]">
                          {isShelf ? "Portions" : "Sales"}
                        </th>
                        <th className="sticky top-0 z-20 border-b border-slate-200/80 bg-slate-50 px-3 py-3.5 text-right font-semibold dark:border-white/5 dark:bg-[#0a0f1e]">
                          Variation
                        </th>
                        <th className="sticky top-0 z-20 border-b border-slate-200/80 bg-slate-50 px-3 py-3.5 text-right font-semibold sm:px-5 dark:border-white/5 dark:bg-[#0a0f1e]">
                          Closing
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                      {visible.map((r) => (
                        <tr
                          key={r.id}
                          className={`transition-colors hover:bg-slate-50/70 dark:hover:bg-white/[0.03] ${
                            r.is_suspended ? "opacity-50" : ""
                          }`}
                        >
                          <td className="sticky left-0 z-10 min-w-40 bg-white px-3 py-3 sm:min-w-52 sm:px-5 dark:bg-[#0a0f1e]">
                            <Link
                              to={`${base}/production-management/${
                                isShelf ? "shelf" : "counter"
                              }/${r.id}`}
                              className="group block"
                            >
                              <div className="flex items-center gap-2">
                                <p className="truncate font-semibold transition-colors group-hover:text-amber-600 dark:group-hover:text-amber-400">
                                  {r.name}
                                </p>
                                {r.is_suspended && (
                                  <Badge tone="rose">SUSPENDED</Badge>
                                )}
                                {!r.track_stock && (
                                  <Badge tone="slate">TRACKING OFF</Badge>
                                )}
                              </div>
                              <p className="truncate text-xs text-slate-400">
                                {r.category ?? "UNCATEGORIZED"}
                              </p>
                            </Link>
                          </td>
                          <td className="px-3 py-3 text-xs text-slate-500 dark:text-slate-400">
                            {r.unit_of_measure}
                          </td>
                          <td className="px-3 py-3 text-right tabular-nums">
                            {r.opening === null ? (
                              <span className="text-slate-300 dark:text-slate-600">
                                —
                              </span>
                            ) : (
                              fmtNum(r.opening)
                            )}
                          </td>
                          <td className="px-3 py-3 text-right tabular-nums">
                            {fmtNum(r.traded_in)}
                          </td>
                          <td className="px-3 py-3 text-right font-semibold tabular-nums">
                            {fmtNum(r.total)}
                          </td>
                          <td className="px-3 py-3 text-right tabular-nums text-amber-600 dark:text-amber-400">
                            {fmtNum(r.usage)}
                          </td>
                          <td className="px-3 py-3 text-right tabular-nums text-emerald-600 dark:text-emerald-400">
                            {isShelf ? (
                              <>
                                {fmtNum(r.portions)}
                                {Number(r.sold_equiv) > 0 && (
                                  <span className="block text-[10px] font-normal text-slate-400">
                                    ≈ {fmtNum(r.sold_equiv)}{" "}
                                    {r.unit_of_measure}
                                  </span>
                                )}
                              </>
                            ) : (
                              fmtNum(r.sold)
                            )}
                          </td>
                          <td className="px-3 py-3 text-right tabular-nums">
                            {r.variation === null ? (
                              <span className="text-slate-300 dark:text-slate-600">
                                —
                              </span>
                            ) : (
                              <span
                                className={
                                  Number(r.variation) !== 0
                                    ? "font-semibold text-rose-600 dark:text-rose-400"
                                    : "text-slate-500 dark:text-slate-400"
                                }
                              >
                                {fmtNum(r.variation)}
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-3 text-right font-display font-bold tabular-nums sm:px-5">
                            {r.closing === null ? (
                              <span className="text-xs font-normal text-slate-400">
                                NOT TRACKED
                              </span>
                            ) : (
                              fmtNum(r.closing)
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="border-t-2 border-slate-200 bg-slate-100/70 dark:border-white/10 dark:bg-white/[0.05]">
                        <td className="sticky left-0 z-10 bg-slate-100 px-3 py-3 sm:px-5 dark:bg-[#0a0f1e]">
                          <p className="font-display text-sm font-bold">
                            TOTALS
                          </p>
                          <p className="text-xs font-normal text-slate-400">
                            {visible.length} item
                            {visible.length === 1 ? "" : "s"}
                          </p>
                        </td>
                        <td className="px-3 py-3" />
                        <td className="px-3 py-3 text-right font-semibold tabular-nums">
                          {totals.opening === null ? "—" : fmtNum(totals.opening)}
                        </td>
                        <td className="px-3 py-3 text-right font-semibold tabular-nums">
                          {fmtNum(totals.traded_in)}
                        </td>
                        <td className="px-3 py-3 text-right font-display font-bold tabular-nums">
                          {fmtNum(totals.total)}
                        </td>
                        <td className="px-3 py-3 text-right font-semibold tabular-nums text-amber-600 dark:text-amber-400">
                          {fmtNum(totals.usage)}
                        </td>
                        <td className="px-3 py-3 text-right font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                          {totals.main === null ? "—" : fmtNum(totals.main)}
                        </td>
                        <td className="px-3 py-3 text-right tabular-nums">
                          {totals.variation === null ? (
                            <span className="text-slate-300 dark:text-slate-600">
                              —
                            </span>
                          ) : (
                            <span
                              className={
                                Number(totals.variation) !== 0
                                  ? "font-semibold text-rose-600 dark:text-rose-400"
                                  : "text-slate-500 dark:text-slate-400"
                              }
                            >
                              {fmtNum(totals.variation)}
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-3 text-right font-display font-bold tabular-nums sm:px-5">
                          {totals.closing === null ? "—" : fmtNum(totals.closing)}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
                </>
              )}
            </Card>
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}
