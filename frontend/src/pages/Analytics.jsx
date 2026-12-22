import {
  ArrowDownToLine,
  ChartColumn,
  ReceiptText,
  ShoppingCart,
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
  MODE_LABELS,
  MoneyMovementPanel,
  MoneyMovementTable,
  Panel,
  RawTable,
} from "../components/analytics";
import { PAYMENT_MODES } from "../components/DrawingModal";
import { StatCard } from "../components/ui";
import { useAuth } from "../context/AuthContext";

// Sales side: value of receipts issued in the filtered period —
// confirmed + pending (partially paid + unpaid) receipts + credits +
// gifts = total sales. Revenue side: money received in the period —
// collections on the period's sale receipts + earlier pending receipts
// paid + credit payments = total collected, then + prepayments
// − returns − expenses = revenue.
const SALES_KEYS = [
  "receipts",
  "confirmed",
  "pending_sales",
  "credits_issued",
  "gift",
  "issued",
];
const REV_KEYS = ["rev_sales", "rev_previous", "rev_credits", "rev_total"];
const MOVEMENT_KEYS = ["prepayments", "returns", "expenses", "revenue"];

function dayRows(sales, revenue, modes) {
  const salesDays = new Map((sales.daily ?? []).map((d) => [d.date, d]));
  const revDays = new Map((revenue.daily ?? []).map((d) => [d.date, d]));
  const dates = [...new Set([...salesDays.keys(), ...revDays.keys()])]
    .sort()
    .reverse();
  return dates.map((dt) => {
    const s = salesDays.get(dt);
    const r = revDays.get(dt);
    return {
      _key: dt,
      date: fmtDay(dt),
      receipts: s?.receipts,
      confirmed: s?.confirmed,
      pending_sales: Number(s?.partial ?? 0) + Number(s?.pending ?? 0),
      credits_issued:
        Number(s?.credit_paid ?? 0) +
        Number(s?.credit_partial ?? 0) +
        Number(s?.credit_unpaid ?? 0),
      gift: s?.gift,
      issued: s?.total,
      ...Object.fromEntries(
        modes.map((m) => [`mode_${m}`, r?.modes?.[m] ?? 0]),
      ),
      rev_sales: r?.sales,
      rev_previous: r?.previous,
      rev_credits: r?.credits,
      rev_total: r?.total,
      prepayments: r?.prepayments,
      returns: r?.returns,
      expenses: r?.expenses,
      revenue: r?.revenue,
    };
  });
}

function OverviewVisual({ sales, revenue, drill }) {
  if (!sales || !revenue) return null;
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <StatCard
          icon={ReceiptText}
          label="Receipts"
          value={fmtNum(sales.receipts)}
          sub="Sale, credit & gift receipts"
          tone="indigo"
        />
        <StatCard
          icon={ShoppingCart}
          label="Total sales"
          value={fmtNum(sales.total)}
          sub="Confirmed + pending + credits + gifts"
          tone="violet"
        />
        <StatCard
          icon={ArrowDownToLine}
          label="Collected"
          value={fmtNum(revenue.collected)}
          sub="Payments received in range"
          tone="emerald"
        />
        <StatCard
          icon={Timer}
          label="Outstanding"
          value={fmtNum(revenue.outstanding)}
          sub="Unpaid balance on those receipts"
          tone="amber"
        />
        <StatCard
          icon={Wallet}
          label="Revenue"
          value={fmtNum(revenue.revenue)}
          sub="Collected + prepayments − returns − expenses"
          tone="emerald"
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel
          icon={ShoppingCart}
          title="Daily sales issued"
          sub="Value of receipts issued per day"
          tone="from-indigo-600 to-violet-600"
        >
          {sales.daily.length === 0 ? (
            <Empty text="No receipts issued in this range." />
          ) : (
            <ColChart
              data={sales.daily.map((d) => ({
                label: fmtDay(d.date),
                title: `${fmtDay(d.date)} · ${d.receipts} receipts`,
                value: d.total,
                to: drill.receipts(d.date),
              }))}
            />
          )}
        </Panel>

        <Panel
          icon={Wallet}
          title="Daily collections"
          sub="Money received per day"
          tone="from-emerald-500 to-teal-600"
        >
          {revenue.daily.length === 0 ? (
            <Empty text="No payments received in this range." />
          ) : (
            <ColChart
              data={revenue.daily.map((d) => ({
                label: fmtDay(d.date),
                value: d.total,
                to: drill.report(d.date),
              }))}
              tone="from-emerald-500 to-teal-500"
            />
          )}
        </Panel>
      </div>

      <MoneyMovementPanel revenue={revenue} />
    </>
  );
}

function OverviewRaw({ sales, revenue, drill, query }) {
  if (!sales || !revenue) return null;
  const modes = PAYMENT_MODES.map(([m]) => m).filter(
    (m) =>
      Number(revenue.by_mode?.[m] ?? 0) !== 0 &&
      (revenue.daily ?? []).some((d) => Number(d.modes?.[m] ?? 0) !== 0),
  );
  const rows = dayRows(sales, revenue, modes);
  const sum = {};
  for (const k of [...SALES_KEYS, ...REV_KEYS, ...MOVEMENT_KEYS]) sum[k] = 0;
  for (const r of rows) {
    for (const k of Object.keys(sum)) sum[k] += Number(r[k] ?? 0);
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
        title="Sales & revenue per day"
        sub="Total sales = confirmed + pending receipts + credits + gifts · Revenue = collections (period receipts + earlier pending + credits) + prepayments − returns − expenses"
        tone="from-indigo-600 to-violet-600"
      >
        <RawTable
          minWidth="90rem"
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
                  r.date
                ),
            },
            {
              key: "receipts",
              label: "Receipts",
              right: true,
              to: byDay(drill.receipts),
              render: num("receipts"),
            },
            {
              key: "confirmed",
              label: "Confirmed receipts",
              right: true,
              className: CLS_COLLECTED,
              to: byDay((d) =>
                drill.receipts(d, "&kind=SALE&status=CONFIRMED"),
              ),
              render: num("confirmed"),
            },
            {
              key: "pending_sales",
              label: "Pending receipts",
              right: true,
              className: CLS_UNPAID,
              to: byDay((d) => drill.receipts(d, "&kind=SALE")),
              render: num("pending_sales"),
            },
            {
              key: "credits_issued",
              label: "Credits",
              right: true,
              to: byDay((d) => drill.receipts(d, "&kind=CREDIT")),
              render: num("credits_issued"),
            },
            {
              key: "gift",
              label: "Gifts",
              right: true,
              to: byDay((d) => drill.receipts(d, "&kind=GIFT")),
              render: num("gift"),
            },
            {
              key: "issued",
              label: "Total sales",
              right: true,
              to: byDay(drill.receipts),
              render: num("issued"),
            },
            {
              key: "rev_sales",
              label: "From confirmed receipts",
              right: true,
              className: CLS_COLLECTED,
              to: byDay(drill.report),
              render: num("rev_sales"),
            },
            {
              key: "rev_previous",
              label: "From earlier pending",
              right: true,
              className: CLS_COLLECTED,
              to: byDay(drill.report),
              render: num("rev_previous"),
            },
            {
              key: "rev_credits",
              label: "From paid credits",
              right: true,
              className: CLS_COLLECTED,
              to: byDay(drill.report),
              render: num("rev_credits"),
            },
            {
              key: "rev_total",
              label: "Total collected",
              right: true,
              className: CLS_COLLECTED,
              to: byDay(drill.report),
              render: num("rev_total"),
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
            ...rows,
            ...(rows.length
              ? [
                  {
                    _key: "total",
                    ...Object.fromEntries(
                      modes.map((m) => [
                        `mode_${m}`,
                        revenue.by_mode?.[m] ?? 0,
                      ]),
                    ),
                    ...Object.fromEntries(
                      [...SALES_KEYS, ...REV_KEYS, ...MOVEMENT_KEYS].map(
                        (k) => [k, sum[k]],
                      ),
                    ),
                  },
                ]
              : []),
          ]}
        />
      </Panel>
      <MoneyMovementTable revenue={revenue} query={query} />
    </>
  );
}

export default function Analytics() {
  const { user } = useAuth();
  const selfOnly = user?.role === "BRANCH_EMPLOYEE";

  return (
    <AnalyticsShell
      icon={ChartColumn}
      title="Analytics"
      blurb={
        selfOnly
          ? "Your personal sales performance — receipts you've served."
          : "Sales issued and money received, per day — receipt mix, payment status and channel split."
      }
      visual={(d, drill) => (
        <OverviewVisual sales={d.sales} revenue={d.revenue} drill={drill} />
      )}
      raw={(d, drill, ctx) => (
        <OverviewRaw
          sales={d.sales}
          revenue={d.revenue}
          drill={drill}
          query={ctx}
        />
      )}
    />
  );
}
