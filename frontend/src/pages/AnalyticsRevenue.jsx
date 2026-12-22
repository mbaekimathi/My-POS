import { useState } from "react";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Eye,
  EyeOff,
  HandCoins,
  Table2,
  Timer,
  Wallet,
} from "lucide-react";
import {
  AnalyticsShell,
  byDay,
  CLS_COLLECTED,
  CLS_UNPAID,
  ColChart,
  Empty,
  fmtDay,
  fmtNum,
  HBar,
  MODE_LABELS,
  MoneyMovementPanel,
  MoneyMovementTable,
  Panel,
  RawTable,
} from "../components/analytics";
import { PAYMENT_MODES } from "../components/DrawingModal";
import { StatCard } from "../components/ui";
import { useAuth } from "../context/AuthContext";

// "Total collected" gets its own tone so the day's take stands out
// from the source columns around it.
const CLS_TOTAL = "font-bold text-violet-600 dark:text-violet-400";

// Merge the day's issued-receipt days (`sales.daily` — only used so a
// day that sold but collected nothing still gets a row) with its money
// side (`revenue.daily` — collections by source and movements). The
// money story per day: collected that day (same-day sale receipts) +
// earlier receipts paid + credits paid = total collected; + prepayments
// − returns − expenses = revenue. `sales_modes` is the payment-mode
// split behind "Collected that day" — the eye column unhides it.
function mergeDays(revenue, sales) {
  const issued = new Map((sales?.daily ?? []).map((d) => [d.date, d]));
  const money = new Map((revenue?.daily ?? []).map((d) => [d.date, d]));
  const dates = [...new Set([...issued.keys(), ...money.keys()])].sort();
  return dates.map((dt) => {
    const r = money.get(dt) ?? {};
    return {
      date: dt,
      collected: Number(r.sales ?? 0),
      previous: Number(r.previous ?? 0),
      credits: Number(r.credits ?? 0),
      total: Number(r.total ?? 0),
      sales_modes: r.sales_modes ?? {},
      prepayments: Number(r.prepayments ?? 0),
      returns: Number(r.returns ?? 0),
      expenses: Number(r.expenses ?? 0),
      banked: Number(r.banked ?? 0),
      drawings: Number(r.drawings ?? 0),
      banked_modes: r.banked_modes ?? {},
      drawings_modes: r.drawings_modes ?? {},
      banked_est: r.banked_est ?? [],
      txn_costs: Number(r.txn_costs ?? 0),
      revenue: Number(r.revenue ?? 0),
    };
  });
}

// The compact money table under the collections chart — same chain as
// the raw table, minus the movements.
function DailyTable({ daily, drill }) {
  return (
    <RawTable
      minWidth="36rem"
      empty="No activity in this range."
      columns={[
        { key: "date", label: "Date", to: byDay(drill.report) },
        {
          key: "collected",
          label: "Collected that day",
          right: true,
          className: CLS_COLLECTED,
          to: byDay(drill.report),
        },
        {
          key: "previous",
          label: "Earlier receipts paid",
          right: true,
          className: CLS_COLLECTED,
          to: byDay(drill.report),
        },
        {
          key: "credits",
          label: "Credits paid",
          right: true,
          className: CLS_COLLECTED,
          to: byDay(drill.report),
        },
        {
          key: "total",
          label: "Total collected",
          right: true,
          className: CLS_TOTAL,
          to: byDay(drill.report),
        },
      ]}
      rows={[...daily]
        .sort((a, b) => b.date.localeCompare(a.date))
        .map((d) => ({
          _key: d.date,
          date: fmtDay(d.date),
          collected: fmtNum(d.collected),
          previous: fmtNum(d.previous),
          credits: fmtNum(d.credits),
          total: fmtNum(d.total),
        }))}
    />
  );
}

function RevenueVisual({ revenue, sales, drill }) {
  const maxMode = Math.max(
    ...Object.values(revenue?.by_mode ?? {}).map(Number),
    0,
  );
  const days = mergeDays(revenue, sales);
  if (!revenue) return null;
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          icon={ArrowDownToLine}
          label="Collected"
          value={fmtNum(revenue.collected)}
          sub="Payments received in range"
          tone="emerald"
        />
        <StatCard
          icon={ArrowUpFromLine}
          label="Issued"
          value={fmtNum(revenue.issued)}
          sub="Sale & credit value issued"
          tone="indigo"
        />
        <StatCard
          icon={Timer}
          label="Outstanding"
          value={fmtNum(revenue.outstanding)}
          sub="Unpaid balance on those receipts"
          tone="amber"
        />
        <StatCard
          icon={HandCoins}
          label="Revenue"
          value={fmtNum(revenue.revenue)}
          sub="Collected + prepayments − returns − expenses"
          tone="violet"
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-5">
        <div className="lg:col-span-3">
          <Panel
            icon={Wallet}
            title="Daily collections"
            sub="Money received per day"
            tone="from-emerald-500 to-teal-600"
          >
            {days.length === 0 ? (
              <Empty text="No activity in this range." />
            ) : (
              <>
                <ColChart
                  data={days.map((d) => ({
                    label: fmtDay(d.date),
                    value: d.total,
                    to: drill.report(d.date),
                  }))}
                  tone="from-emerald-500 to-teal-500"
                />
                <DailyTable daily={days} drill={drill} />
              </>
            )}
          </Panel>
        </div>

        <div className="space-y-4 lg:col-span-2">
          <Panel
            icon={Wallet}
            title="Collected by channel"
            sub="Payment mode split"
            tone="from-emerald-500 to-teal-600"
          >
            {maxMode === 0 ? (
              <Empty text="No payments recorded." />
            ) : (
              <div className="space-y-3.5 px-5 py-5">
                {PAYMENT_MODES.map(([m]) =>
                  Number(revenue.by_mode?.[m]) ? (
                    <HBar
                      key={m}
                      label={MODE_LABELS[m] ?? m}
                      value={revenue.by_mode[m]}
                      max={maxMode}
                      tone="from-emerald-500 to-teal-500"
                    />
                  ) : null,
                )}
              </div>
            )}
          </Panel>

          <MoneyMovementPanel revenue={revenue} />
        </div>
      </div>
    </>
  );
}

// The day's money as one equation: Collected that day (payments on the
// day's own sale receipts — the eye unhides their payment-mode split)
// + earlier receipts paid + credits paid = Total collected; then
// + prepayments − returns − expenses = Total revenue.
function RevenueRaw({ revenue, sales, drill, query }) {
  const [split, setSplit] = useState(false);
  const [bankedSplit, setBankedSplit] = useState(false);
  const [drawSplit, setDrawSplit] = useState(false);
  if (!revenue) return null;
  const days = [...mergeDays(revenue, sales)].reverse();
  const modeKeys = PAYMENT_MODES.map(([m]) => m).filter((m) =>
    days.some((d) => Number(d.sales_modes?.[m] ?? 0) !== 0),
  );
  const bankedKeys = PAYMENT_MODES.map(([m]) => m).filter((m) =>
    days.some((d) => Number(d.banked_modes?.[m] ?? 0) !== 0),
  );
  const drawKeys = PAYMENT_MODES.map(([m]) => m).filter((m) =>
    days.some((d) => Number(d.drawings_modes?.[m] ?? 0) !== 0),
  );
  const flat = days.map((d) => ({
    ...d,
    _key: d.date,
    ...Object.fromEntries(
      modeKeys.map((m) => [`smode_${m}`, d.sales_modes?.[m] ?? 0]),
    ),
    ...Object.fromEntries(
      bankedKeys.map((m) => [`bmode_${m}`, d.banked_modes?.[m] ?? 0]),
    ),
    ...Object.fromEntries(
      drawKeys.map((m) => [`dmode_${m}`, d.drawings_modes?.[m] ?? 0]),
    ),
  }));
  const keys = [
    ...modeKeys.map((m) => `smode_${m}`),
    "collected",
    "previous",
    "credits",
    "total",
    "prepayments",
    "returns",
    "expenses",
    "revenue",
    ...bankedKeys.map((m) => `bmode_${m}`),
    "banked",
    ...drawKeys.map((m) => `dmode_${m}`),
    "drawings",
    "txn_costs",
  ];
  const sum = { _key: "total" };
  for (const k of keys) {
    sum[k] = flat.reduce((a, d) => a + Number(d[k] ?? 0), 0);
  }
  const num = (key) => (r) => (
    <span className={r._key === "total" ? "font-bold" : undefined}>
      {fmtNum(r[key] ?? 0)}
    </span>
  );
  // The payment-channel split of a figure, rendered inside its cell as
  // a tidy two-column list when the column's eye is toggled on. A `*`
  // marks channels whose amount is an estimate (M-Pesa bankings are
  // taken as the day's collections when nothing was recorded).
  const CHAN_SHORT = {
    MPESA: "M-Pesa",
    MPESA_TILL: "M-Pesa Till",
    MPESA_PAYBILL: "Paybill",
    MPESA_POCHI: "Pochi",
    MPESA_PHONE: "Phone no.",
    VISA: "Visa",
    CASH: "Cash",
  };
  const CHAN_STYLE = {
    CASH: "text-emerald-600 dark:text-emerald-400",
    MPESA: "text-green-600 dark:text-green-400",
    MPESA_TILL: "text-teal-600 dark:text-teal-400",
    MPESA_PAYBILL: "text-cyan-600 dark:text-cyan-400",
    MPESA_POCHI: "text-sky-600 dark:text-sky-400",
    MPESA_PHONE: "text-lime-600 dark:text-lime-400",
    VISA: "text-blue-600 dark:text-blue-400",
  };
  const chan = (r, prefix, modes, est) => {
    const estSet = new Set(est ?? []);
    const parts = modes
      .map((m) => [m, Number(r[`${prefix}_${m}`] ?? 0)])
      .filter(([, v]) => v !== 0);
    if (!parts.length) return null;
    return (
      <div className="mt-1 inline-block min-w-[7.5rem] space-y-0.5 text-[11px] leading-4 tabular-nums">
        {parts.map(([m, v]) => (
          <div
            key={m}
            className={`grid grid-cols-[1fr_auto] gap-x-3 whitespace-nowrap ${
              CHAN_STYLE[m] ?? "text-slate-500 dark:text-slate-300"
            }`}
          >
            <span
              className={`font-medium ${estSet.has(m) ? "italic" : ""}`}
            >
              {CHAN_SHORT[m] ?? MODE_LABELS[m] ?? m}
              {estSet.has(m) ? "*" : ""}
            </span>
            <span className="text-right font-semibold">{fmtNum(v)}</span>
          </div>
        ))}
      </div>
    );
  };
  const numChan = (key, prefix, modes, on, estKey) => (r) => (
    <>
      <span className={r._key === "total" ? "font-bold" : undefined}>
        {fmtNum(r[key] ?? 0)}
      </span>
      {on && chan(r, prefix, modes, estKey ? r[estKey] : null)}
    </>
  );
  const eyeBtn = (label, on, set) => (
    <button
      type="button"
      onClick={() => set((s) => !s)}
      className="inline-flex items-center gap-1.5 hover:text-indigo-500 dark:hover:text-indigo-300"
      title={on ? "Hide the channel split" : "Show the channel split"}
    >
      {on ? (
        <EyeOff className="h-3 w-3" />
      ) : (
        <Eye className="h-3 w-3" />
      )}
      {label}
    </button>
  );
  return (
    <>
      <Panel
        icon={Table2}
        title="Daily collections"
        sub="Follow the +'s: Collected that day + Earlier receipts paid + Credits paid = Total collected; + Prepayments − Returns − Expenses = Total revenue. An eye in a header unhides that figure's channel split inside the cell — a * marks M-Pesa bankings estimated from the day's collections when the day's banking left that channel out. Banked / Drawings / Txn costs are till withdrawals — money moved out of the drawer, not a cost against revenue."
        tone="from-indigo-600 to-violet-600"
      >
        <RawTable
          minWidth="60rem"
          empty="No activity in this range."
          columns={[
            {
              key: "date",
              label: "Date",
              to: byDay(drill.report),
              render: (r) =>
                r._key === "total" ? (
                  <span className="font-bold">Total</span>
                ) : (
                  fmtDay(r._key)
                ),
            },
            {
              key: "collected",
              label: eyeBtn("Collected that day", split, setSplit),
              right: true,
              className: CLS_COLLECTED,
              to: byDay(drill.report),
              render: numChan("collected", "smode", modeKeys, split),
            },
            {
              key: "previous",
              label: "Earlier receipts paid",
              right: true,
              className: CLS_COLLECTED,
              to: byDay(drill.report),
              render: num("previous"),
            },
            {
              key: "credits",
              label: "Credits paid",
              right: true,
              className: CLS_COLLECTED,
              to: byDay(drill.report),
              render: num("credits"),
            },
            {
              key: "total",
              label: "Total collected",
              right: true,
              className: CLS_TOTAL,
              to: byDay(drill.report),
              render: num("total"),
            },
            {
              key: "prepayments",
              label: "Prepayments",
              right: true,
              className: CLS_COLLECTED,
              to: byDay(drill.report),
              render: num("prepayments"),
            },
            {
              key: "returns",
              label: "− Returns",
              right: true,
              className: CLS_UNPAID,
              to: byDay(drill.report),
              render: num("returns"),
            },
            {
              key: "expenses",
              label: "− Expenses",
              right: true,
              className: CLS_UNPAID,
              to: byDay(drill.report),
              render: num("expenses"),
            },
            {
              key: "revenue",
              label: "Total revenue",
              right: true,
              className: CLS_TOTAL,
              to: byDay(drill.report),
              render: num("revenue"),
            },
            {
              key: "banked",
              label: eyeBtn("Banked", bankedSplit, setBankedSplit),
              right: true,
              className: "text-slate-500 dark:text-slate-300",
              to: byDay(drill.report),
              render: numChan(
                "banked",
                "bmode",
                bankedKeys,
                bankedSplit,
                "banked_est",
              ),
            },
            {
              key: "drawings",
              label: eyeBtn("Drawings", drawSplit, setDrawSplit),
              right: true,
              className: "text-slate-500 dark:text-slate-300",
              to: byDay(drill.report),
              render: numChan("drawings", "dmode", drawKeys, drawSplit),
            },
            {
              key: "txn_costs",
              label: "Txn costs",
              right: true,
              className: "text-slate-500 dark:text-slate-300",
              to: byDay(drill.report),
              render: num("txn_costs"),
            },
          ]}
          rows={[...flat, ...(days.length ? [sum] : [])]}
        />
      </Panel>
      <MoneyMovementTable revenue={revenue} query={query} />
    </>
  );
}

export default function AnalyticsRevenue({
  nav,
  filterPersistKey = null,
  sampleView = false,
}) {
  const { user } = useAuth();
  const selfOnly = user?.role === "BRANCH_EMPLOYEE";
  return (
    <AnalyticsShell
      nav={nav}
      filterPersistKey={filterPersistKey}
      sampleView={sampleView}
      sampleKeys={["sales", "expenses", "stock", "payroll"]}
      icon={HandCoins}
      title="Revenue Analytics"
      blurb={
        selfOnly
          ? "Money collected against receipts you've served."
          : "Collections, issued value, outstanding balances and net money flow."
      }
      tone="from-emerald-600 to-teal-600 shadow-emerald-600/25"
      visual={(d, drill) => (
        <RevenueVisual revenue={d.revenue} sales={d.sales} drill={drill} />
      )}
      raw={(d, drill, ctx) => (
        <RevenueRaw
          revenue={d.revenue}
          sales={d.sales}
          drill={drill}
          query={ctx}
        />
      )}
    />
  );
}
