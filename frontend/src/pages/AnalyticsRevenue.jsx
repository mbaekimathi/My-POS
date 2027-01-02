import { useState } from "react";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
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
  eyeBtn,
  fmtDay,
  fmtNum,
  HBar,
  MODE_LABELS,
  MoneyMovementPanel,
  MoneyMovementTable,
  numChan,
  Panel,
  RawTable,
} from "../components/analytics";
import { PAYMENT_MODES } from "../components/DrawingModal";
import { StatCard } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { SALE_KINDS } from "../lib/posSettings";

// "Total collected" gets its own tone so the day's take stands out
// from the source columns around it.
const CLS_TOTAL = "font-bold text-violet-600 dark:text-violet-400";

// Merge the day's issued-receipt days (`sales.daily` — only used so a
// day that sold but collected nothing still gets a row) with its money
// side (`revenue.daily` — collections by source and movements). The
// money story per day: collected that day (same-day sale receipts) +
// earlier receipts paid + credits paid = total collected; + prepayments
// + trade payments − returns − expenses = revenue. `sales_modes` is
// the payment-mode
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
      trade_payments: Number(r.trade_payments ?? 0),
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
// the raw table, minus the movements. Columns bound to a transaction
// kind the scope switched off (`kinds`) drop out with the records.
export function DailyTable({ daily, drill, kinds }) {
  const on = (k) => (kinds ?? SALE_KINDS).includes(k);
  return (
    <RawTable
      minWidth="36rem"
      empty="No activity in this range."
      columns={[
        { key: "date", label: "Date", to: byDay(drill.report) },
        ...(on("SALE")
          ? [
              {
                key: "collected",
                label: "Collected that day",
                right: true,
                className: CLS_COLLECTED,
                to: byDay(drill.report),
              },
              {
                key: "previous",
                label: "Pending receipts paid",
                right: true,
                className: CLS_COLLECTED,
                to: byDay(drill.report),
              },
            ]
          : []),
        ...(on("CREDIT")
          ? [
              {
                key: "credits",
                label: "Credits paid",
                right: true,
                className: CLS_COLLECTED,
                to: byDay(drill.report),
              },
            ]
          : []),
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

function RevenueVisual({ revenue, sales, drill, kinds }) {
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
          sub="Collected + prepayments + trade payments − returns − expenses"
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
                <DailyTable daily={days} drill={drill} kinds={kinds} />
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
// + prepayments + trade payments − returns − expenses = Total revenue.
function RevenueRaw({ revenue, sales, drill, query, kinds }) {
  const [split, setSplit] = useState(false);
  const [bankedSplit, setBankedSplit] = useState(false);
  const [drawSplit, setDrawSplit] = useState(false);
  const on = (k) => (kinds ?? SALE_KINDS).includes(k);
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
    "trade_payments",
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
  return (
    <>
      <Panel
        icon={Table2}
        title="Daily collections"
        sub={`Follow the +'s: ${[
          on("SALE") && "Collected that day",
          on("SALE") && "Pending receipts paid",
          on("CREDIT") && "Credits paid",
        ]
          .filter(Boolean)
          .join(" + ")} = Total collected; + Prepayments + Trade payments − Returns − Expenses = Total revenue. An eye in a header unhides that figure's channel split inside the cell — a * marks M-Pesa bankings estimated from the day's collections when the day's banking left that channel out. Banked / Drawings / Txn costs are till withdrawals — money moved out of the drawer, not a cost against revenue.`}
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
            ...(on("SALE")
              ? [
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
                    label: "Pending receipts paid",
                    right: true,
                    className: CLS_COLLECTED,
                    to: byDay(drill.report),
                    render: num("previous"),
                  },
                ]
              : []),
            ...(on("CREDIT")
              ? [
                  {
                    key: "credits",
                    label: "Credits paid",
                    right: true,
                    className: CLS_COLLECTED,
                    to: byDay(drill.report),
                    render: num("credits"),
                  },
                ]
              : []),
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
              key: "trade_payments",
              label: "Trade payments",
              right: true,
              className: CLS_COLLECTED,
              to: byDay(drill.report),
              render: num("trade_payments"),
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
      <MoneyMovementTable revenue={revenue} query={query} kinds={kinds} />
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
        <RevenueVisual
          revenue={d.revenue}
          sales={d.sales}
          drill={drill}
          kinds={d.kinds}
        />
      )}
      raw={(d, drill, ctx) => (
        <RevenueRaw
          revenue={d.revenue}
          sales={d.sales}
          drill={drill}
          query={ctx}
          kinds={d.kinds}
        />
      )}
    />
  );
}
