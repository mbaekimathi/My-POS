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
  ColChart,
  Empty,
  fmtDay,
  fmtNum,
  HBar,
  MODE_LABELS,
  Panel,
  RawTable,
} from "../components/analytics";
import { PAYMENT_MODES } from "../components/DrawingModal";
import { StatCard } from "../components/ui";
import { useAuth } from "../context/AuthContext";

const DAILY_COLUMNS = [
  { key: "date", label: "Date" },
  { key: "sales", label: "Sales collected", right: true },
  { key: "credits", label: "Credits paid", right: true },
  { key: "previous", label: "Prev. receipts confirmed", right: true },
  { key: "total", label: "Total", right: true },
];

function DailyTable({ daily }) {
  return (
    <RawTable
      minWidth="34rem"
      empty="No payments received in this range."
      columns={DAILY_COLUMNS}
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

function RevenueVisual({ revenue }) {
  const maxMode = Math.max(
    ...Object.values(revenue?.by_mode ?? {}).map(Number),
    0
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
          label="Net flow"
          value={fmtNum(revenue.net)}
          sub="Collected − returns − expenses"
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
                  }))}
                  tone="from-emerald-500 to-teal-500"
                />
                <DailyTable daily={revenue.daily} />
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
                  ) : null
                )}
              </div>
            )}
          </Panel>

          <Panel
            icon={HandCoins}
            title="Other money movement"
            sub="Recorded in the same range"
            tone="from-amber-500 to-orange-600"
          >
            <div className="grid grid-cols-3 divide-x divide-slate-100 dark:divide-white/5">
              {[
                {
                  label: "Expenses",
                  value: revenue.expenses,
                  cls: "text-rose-600 dark:text-rose-400",
                },
                {
                  label: "Returns",
                  value: revenue.returns,
                  cls: "text-rose-600 dark:text-rose-400",
                },
                {
                  label: "Prepayments",
                  value: revenue.prepayments,
                  cls: "text-emerald-600 dark:text-emerald-400",
                },
              ].map((s) => (
                <div key={s.label} className="min-w-0 px-2 py-4 text-center sm:px-4 sm:py-5">
                  <p
                    className={`font-display text-base font-bold tabular-nums sm:text-lg ${s.cls}`}
                  >
                    {fmtNum(s.value)}
                  </p>
                  <p className="mt-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    {s.label}
                  </p>
                </div>
              ))}
            </div>
          </Panel>
        </div>
      </div>
    </>
  );
}

function RevenueRaw({ revenue }) {
  if (!revenue) return null;
  return (
    <>
      <Panel
        icon={Table2}
        title="Summary"
        sub="Money movement for the selected range"
        tone="from-emerald-500 to-teal-600"
      >
        <RawTable
          minWidth="20rem"
          columns={[
            { key: "metric", label: "Metric" },
            { key: "value", label: "Amount", right: true },
          ]}
          rows={[
            { metric: "Collected", value: fmtNum(revenue.collected) },
            { metric: "Issued", value: fmtNum(revenue.issued) },
            { metric: "Outstanding", value: fmtNum(revenue.outstanding) },
            { metric: "Expenses", value: fmtNum(revenue.expenses) },
            { metric: "Returns", value: fmtNum(revenue.returns) },
            { metric: "Prepayments", value: fmtNum(revenue.prepayments) },
            { metric: "Net flow", value: fmtNum(revenue.net) },
          ]}
        />
      </Panel>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel
          icon={Table2}
          title="Collected by channel"
          sub="Payment mode split"
          tone="from-emerald-500 to-teal-600"
        >
          <RawTable
            minWidth="20rem"
            columns={[
              { key: "mode", label: "Channel" },
              { key: "amount", label: "Amount", right: true },
            ]}
            rows={PAYMENT_MODES.map(([m, label]) => ({
              _key: m,
              mode: label ?? MODE_LABELS[m] ?? m,
              amount: fmtNum(revenue.by_mode?.[m] ?? 0),
            }))}
          />
        </Panel>

        <Panel
          icon={Table2}
          title="Daily collections"
          sub="Money received per day"
          tone="from-indigo-600 to-violet-600"
        >
          <DailyTable daily={revenue.daily} />
        </Panel>
      </div>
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
      visual={(d) => <RevenueVisual revenue={d.revenue} />}
      raw={(d) => <RevenueRaw revenue={d.revenue} />}
    />
  );
}
