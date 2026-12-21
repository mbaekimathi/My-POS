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

// Every column derives from money received on the day — clicking any
// cell opens that day's report (payment-by-payment breakdown).
const dailyColumns = (drill) => [
  { key: "date", label: "Date", to: byDay(drill.report) },
  {
    key: "sales",
    label: "From confirmed receipts",
    right: true,
    className: CLS_COLLECTED,
    to: byDay(drill.report),
  },
  {
    key: "previous",
    label: "From earlier pending",
    right: true,
    className: CLS_COLLECTED,
    to: byDay(drill.report),
  },
  {
    key: "credits",
    label: "From paid credits",
    right: true,
    className: CLS_COLLECTED,
    to: byDay(drill.report),
  },
  {
    key: "total",
    label: "Total collected",
    right: true,
    className: CLS_COLLECTED,
    to: byDay(drill.report),
  },
];

function DailyTable({ daily, drill }) {
  return (
    <RawTable
      minWidth="34rem"
      empty="No payments received in this range."
      columns={dailyColumns(drill)}
      rows={[...daily]
        .sort((a, b) => b.date.localeCompare(a.date))
        .map((d) => ({
          _key: d.date,
          date: fmtDay(d.date),
          sales: fmtNum(d.sales),
          credits: fmtNum(d.credits),
          previous: fmtNum(d.previous),
          total: fmtNum(d.total),
        }))}
    />
  );
}

function RevenueVisual({ revenue, drill }) {
  const maxMode = Math.max(
    ...Object.values(revenue?.by_mode ?? {}).map(Number),
    0,
  );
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
            {revenue.daily.length === 0 ? (
              <Empty text="No payments received in this range." />
            ) : (
              <>
                <ColChart
                  data={revenue.daily.map((d) => ({
                    label: fmtDay(d.date),
                    value: d.total,
                    to: drill.report(d.date),
                  }))}
                  tone="from-emerald-500 to-teal-500"
                />
                <DailyTable daily={revenue.daily} drill={drill} />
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

function RevenueRaw({ revenue, drill }) {
  if (!revenue) return null;
  const days = [...(revenue.daily ?? [])].sort((a, b) =>
    b.date.localeCompare(a.date),
  );
  const modes = PAYMENT_MODES.map(([m]) => m).filter(
    (m) =>
      Number(revenue.by_mode?.[m] ?? 0) !== 0 &&
      days.some((d) => Number(d.modes?.[m] ?? 0) !== 0),
  );
  const sum = {
    sales: 0,
    credits: 0,
    previous: 0,
    total: 0,
    prepayments: 0,
    returns: 0,
    expenses: 0,
    revenue: 0,
  };
  for (const d of days) {
    for (const k of Object.keys(sum)) sum[k] += Number(d[k] ?? 0);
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
        sub="Money received per day — by channel and by source: the period's receipts, earlier pending receipts or paid credits; revenue = collected + prepayments − returns − expenses"
        tone="from-indigo-600 to-violet-600"
      >
        <RawTable
          minWidth="60rem"
          empty="No payments received in this range."
          columns={[
            {
              key: "date",
              label: "Date",
              to: byDay(drill.report),
              render: (r) =>
                r._key === "total" ? (
                  <span className="font-bold">Total</span>
                ) : (
                  r.date
                ),
            },
            ...modes.map((m) => ({
              key: `mode_${m}`,
              label: MODE_LABELS[m] ?? m,
              right: true,
              className: CLS_COLLECTED,
              to: byDay(drill.report),
              render: num(`mode_${m}`),
            })),
            {
              key: "sales",
              label: "From confirmed receipts",
              right: true,
              className: CLS_COLLECTED,
              to: byDay(drill.report),
              render: num("sales"),
            },
            {
              key: "previous",
              label: "From earlier pending",
              right: true,
              className: CLS_COLLECTED,
              to: byDay(drill.report),
              render: num("previous"),
            },
            {
              key: "credits",
              label: "From paid credits",
              right: true,
              className: CLS_COLLECTED,
              to: byDay(drill.report),
              render: num("credits"),
            },
            {
              key: "total",
              label: "Total collected",
              right: true,
              className: CLS_COLLECTED,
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
              label: "Returns",
              right: true,
              className: CLS_UNPAID,
              to: byDay(drill.report),
              render: num("returns"),
            },
            {
              key: "expenses",
              label: "Expenses",
              right: true,
              className: CLS_UNPAID,
              to: byDay(drill.report),
              render: num("expenses"),
            },
            {
              key: "revenue",
              label: "Revenue",
              right: true,
              className: CLS_COLLECTED,
              to: byDay(drill.report),
              render: num("revenue"),
            },
          ]}
          rows={[
            ...days.map((d) => ({
              _key: d.date,
              date: fmtDay(d.date),
              ...Object.fromEntries(
                modes.map((m) => [`mode_${m}`, d.modes?.[m] ?? 0]),
              ),
              sales: d.sales,
              credits: d.credits,
              previous: d.previous,
              total: d.total,
              prepayments: d.prepayments,
              returns: d.returns,
              expenses: d.expenses,
              revenue: d.revenue,
            })),
            ...(days.length
              ? [
                  {
                    _key: "total",
                    ...Object.fromEntries(
                      modes.map((m) => [
                        `mode_${m}`,
                        revenue.by_mode?.[m] ?? 0,
                      ]),
                    ),
                    sales: sum.sales,
                    credits: sum.credits,
                    previous: sum.previous,
                    total: sum.total,
                    prepayments: sum.prepayments,
                    returns: sum.returns,
                    expenses: sum.expenses,
                    revenue: sum.revenue,
                  },
                ]
              : []),
          ]}
        />
      </Panel>
      <MoneyMovementTable revenue={revenue} />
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
        <RevenueVisual revenue={d.revenue} drill={drill} />
      )}
      raw={(d, drill) => <RevenueRaw revenue={d.revenue} drill={drill} />}
    />
  );
}
