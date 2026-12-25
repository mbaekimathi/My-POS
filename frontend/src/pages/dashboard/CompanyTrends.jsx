import {
  Boxes,
  Clock3,
  CreditCard,
  HandCoins,
  ReceiptText,
  TrendingDown,
  TrendingUp,
  UsersRound,
  Wallet,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import {
  Empty,
  fmtDay,
  fmtNum,
  HBar,
  Panel,
  TrendChart,
} from "../../components/analytics";
import DateFilter from "../../components/DateFilter";
import { Card, ErrorState, Spinner } from "../../components/ui";
import { useToast } from "../../context/ToastContext";
import { api } from "../../lib/api";
import { iso, useDateRange } from "../../lib/dateRange";

// Per-branch line/legend colours — the same index always paints the
// same branch across every card.
const PALETTE = [
  { hex: "#6366f1", tone: "from-indigo-500 to-violet-500" },
  { hex: "#10b981", tone: "from-emerald-500 to-teal-500" },
  { hex: "#f59e0b", tone: "from-amber-500 to-orange-500" },
  { hex: "#f43f5e", tone: "from-rose-500 to-pink-500" },
  { hex: "#0ea5e9", tone: "from-sky-500 to-cyan-500" },
  { hex: "#8b5cf6", tone: "from-violet-500 to-purple-500" },
  { hex: "#14b8a6", tone: "from-teal-500 to-emerald-500" },
  { hex: "#f97316", tone: "from-orange-500 to-amber-500" },
  { hex: "#ec4899", tone: "from-pink-500 to-rose-500" },
  { hex: "#64748b", tone: "from-slate-400 to-slate-500" },
];

/** % change of the range's second half vs its first — the at-a-glance
 *  "is this trending up or down" for each card. */
function periodDelta(values) {
  if (values.length < 4) return null;
  const mid = Math.floor(values.length / 2);
  const first = values.slice(0, mid).reduce((s, v) => s + Number(v), 0);
  const second = values.slice(mid).reduce((s, v) => s + Number(v), 0);
  if (first <= 0) return second > 0 ? 100 : null;
  return ((second - first) / first) * 100;
}

function CardTotal({ value, delta, badWhenUp = false }) {
  const up = delta != null && delta > 0;
  const good = delta == null ? true : badWhenUp ? !up : up;
  return (
    <div className="shrink-0 text-right">
      <p className="font-display text-lg font-bold leading-none tabular-nums">
        {fmtNum(value)}
      </p>
      {delta != null && (
        <p
          className={`mt-1 flex items-center justify-end gap-1 text-[10px] font-bold ${
            good
              ? "text-emerald-600 dark:text-emerald-400"
              : "text-rose-600 dark:text-rose-400"
          }`}
          title="Second half of the range vs the first"
        >
          {up ? (
            <TrendingUp className="h-3 w-3" />
          ) : (
            <TrendingDown className="h-3 w-3" />
          )}
          {Math.abs(delta).toFixed(0)}%
        </p>
      )}
    </div>
  );
}

function Legend({ series, hidden, onToggle }) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1.5 border-t border-slate-100 px-5 py-3 dark:border-white/5">
      {series.map((s) => {
        const off = hidden?.has(s.key);
        return (
          <button
            key={s.key}
            type="button"
            onClick={() => onToggle?.(s.key)}
            title={off ? `Show ${s.label}` : `Hide ${s.label}`}
            className={`flex min-w-0 items-center gap-1.5 text-[11px] font-semibold transition ${
              off
                ? "text-slate-300 opacity-70 dark:text-slate-600"
                : "text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200"
            }`}
          >
            <span
              className="h-2.5 w-2.5 shrink-0 rounded-full"
              style={{ backgroundColor: s.color }}
            />
            <span className={`truncate ${off ? "line-through" : ""}`}>
              {s.label}
            </span>
            <span className="shrink-0 tabular-nums text-slate-400 dark:text-slate-500">
              {fmtNum(s.values.reduce((a, v) => a + Number(v), 0))}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** Chart + interactive legend — tapping a branch toggles its line so
 *  crowded cards stay readable at a glance. */
function MetricChart({ labels, series }) {
  const [hidden, setHidden] = useState(() => new Set());
  const toggle = (key) =>
    setHidden((s) => {
      const next = new Set(s);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  return (
    <>
      <TrendChart
        labels={labels}
        series={series.filter((s) => !hidden.has(s.key))}
      />
      <Legend series={series} hidden={hidden} onToggle={toggle} />
    </>
  );
}

/** Branch comparison trends behind /{role}/dashboard — one card per
 *  metric, one line per branch, fed by /branches/company-trends/. */
export default function CompanyTrends() {
  const toast = useToast();
  const [defaultPeriod] = useState(() => {
    const to = new Date();
    const from = new Date();
    from.setDate(from.getDate() - 29);
    return { from: iso(from), to: iso(to) };
  });
  const { range, onRange } = useDateRange(defaultPeriod);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [stockDir, setStockDir] = useState("in");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (range.from) params.set("from", range.from);
      if (range.to) params.set("to", range.to);
      const d = await api(`/branches/company-trends/?${params}`);
      setData(d);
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

  const branches = data?.branches ?? [];
  const dayCount = data?.days?.length ?? 0;
  const seriesFor = (metric) =>
    // "general" is the pseudo-branch for unbranched rows (expenses,
    // main-store stock) — it only earns a line where it has data.
    branches
      .filter(
        (b) => b.id !== "general" || data?.[metric]?.general !== undefined
      )
      .map((b, i) => ({
      key: String(b.id),
      label: b.name,
      color: PALETTE[i % PALETTE.length].hex,
      // A branch with no activity in range still gets a flat baseline
      // line — zero-filled, not dropped.
      values: (
        data?.[metric]?.[String(b.id)] ?? Array(dayCount).fill(0)
      ).map(Number),
    }));
  const combined = (seriesList) =>
    (data?.days ?? []).map((_, i) =>
      seriesList.reduce((s, se) => s + (Number(se.values[i]) || 0), 0)
    );

  const dayLabels = (data?.days ?? []).map(fmtDay);
  const hourLabels = Array.from({ length: 24 }, (_, h) =>
    `${String(h).padStart(2, "0")}:00`
  );
  const hourSeries = branches
    .filter((b) => b.id !== "general" || data?.hours?.general)
    .map((b, i) => ({
      key: String(b.id),
      label: b.name,
      color: PALETTE[i % PALETTE.length].hex,
      values: (data?.hours?.[String(b.id)] ?? Array(24).fill(0)).map(
        Number
      ),
    }));
  const stockMetric = stockDir === "in" ? "stock_in" : "stock_out";
  const salesS = seriesFor("sales");
  const revenueS = seriesFor("revenue");
  const expenseS = seriesFor("expenses");
  const creditS = seriesFor("credits");
  const stockS = seriesFor(stockMetric);
  const totals = data?.totals ?? {};
  const noEmployees =
    data &&
    branches.every((b) => !(data.employees?.[String(b.id)] ?? []).length);

  return (
    <div className="space-y-4">
      <Card className="flex flex-wrap items-center gap-3 p-4">
        <DateFilter
          onChange={onRange}
          defaultMode="period"
          defaultFrom={defaultPeriod.from}
          defaultTo={defaultPeriod.to}
        />
        <p className="ml-auto hidden text-xs text-slate-400 sm:block dark:text-slate-500">
          Every branch, one line each.
        </p>
      </Card>

      {loading ? (
        <div className="flex justify-center py-20">
          <Spinner />
        </div>
      ) : loadError && !data ? (
        <Card>
          <ErrorState message={loadError} onRetry={load} />
        </Card>
      ) : data ? (
        <>
          <div className="grid gap-4 xl:grid-cols-2">
            <Panel
              icon={ReceiptText}
              title="Sales trend"
              sub={`${fmtNum(totals.receipts ?? 0)} receipts issued in range`}
              tone="from-indigo-600 to-violet-600"
              right={
                <CardTotal
                  value={totals.sales ?? 0}
                  delta={periodDelta(combined(salesS))}
                />
              }
            >
              <MetricChart labels={dayLabels} series={salesS} />
            </Panel>

            <Panel
              icon={HandCoins}
              title="Revenue trend"
              sub="Money collected per day"
              tone="from-emerald-500 to-teal-600"
              right={
                <CardTotal
                  value={totals.revenue ?? 0}
                  delta={periodDelta(combined(revenueS))}
                />
              }
            >
              <MetricChart labels={dayLabels} series={revenueS} />
            </Panel>

            <Panel
              icon={Wallet}
              title="Expenses trend"
              sub="Expenses recorded per day"
              tone="from-rose-500 to-pink-600"
              right={
                <CardTotal
                  value={totals.expenses ?? 0}
                  delta={periodDelta(combined(expenseS))}
                  badWhenUp
                />
              }
            >
              <MetricChart labels={dayLabels} series={expenseS} />
            </Panel>

            <Panel
              icon={CreditCard}
              title="Credits trend"
              sub={`Credit sales per day · ${fmtNum(
                totals.outstanding ?? 0
              )} outstanding`}
              tone="from-amber-500 to-orange-600"
              right={
                <CardTotal
                  value={totals.credits ?? 0}
                  delta={periodDelta(combined(creditS))}
                  badWhenUp
                />
              }
            >
              <MetricChart labels={dayLabels} series={creditS} />
            </Panel>

            <Panel
              icon={Boxes}
              title="Stock trend"
              sub="Units moved per day"
              tone="from-sky-500 to-cyan-600"
              right={
                <CardTotal
                  value={totals[stockMetric] ?? 0}
                  delta={periodDelta(combined(stockS))}
                />
              }
            >
              <div className="px-5 pt-3">
                <div className="inline-flex rounded-lg bg-slate-100 p-0.5 dark:bg-white/5">
                  {[
                    ["in", "Stock in"],
                    ["out", "Stock out"],
                  ].map(([k, label]) => (
                    <button
                      key={k}
                      onClick={() => setStockDir(k)}
                      className={`rounded-md px-3 py-1 text-[11px] font-bold transition-all ${
                        stockDir === k
                          ? "bg-white text-sky-600 shadow-sm dark:bg-white/10 dark:text-sky-300"
                          : "text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <MetricChart labels={dayLabels} series={stockS} />
            </Panel>

            <Panel
              icon={Clock3}
              title="Time performance"
              sub="Sales value by hour of day"
              tone="from-violet-600 to-fuchsia-600"
            >
              <MetricChart labels={hourLabels} series={hourSeries} />
            </Panel>
          </div>

          <Panel
            icon={UsersRound}
            title="Employee performance"
            sub="Top sellers per branch in this range"
            tone="from-indigo-600 to-violet-600"
          >
            {noEmployees ? (
              <Empty text="No employee activity in this range." />
            ) : (
              <div className="grid gap-x-8 gap-y-5 px-5 py-4 md:grid-cols-2">
                {branches.map((b, i) => {
                  const emps = (
                    data.employees?.[String(b.id)] ?? []
                  ).slice(0, 4);
                  if (!emps.length) return null;
                  const max = Math.max(
                    ...emps.map((e) => Number(e.total)),
                    0
                  );
                  return (
                    <div key={b.id}>
                      <p className="mb-2 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                        <span
                          className="h-2.5 w-2.5 rounded-full"
                          style={{
                            backgroundColor:
                              PALETTE[i % PALETTE.length].hex,
                          }}
                        />
                        {b.name}
                      </p>
                      <div className="space-y-2.5">
                        {emps.map((e) => (
                          <HBar
                            key={e.id ?? e.name}
                            label={e.name}
                            value={e.total}
                            max={max}
                            right={`${fmtNum(e.total)} · ${fmtNum(
                              e.receipts
                            )} rcpts`}
                            tone={PALETTE[i % PALETTE.length].tone}
                          />
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </Panel>
        </>
      ) : null}
    </div>
  );
}
