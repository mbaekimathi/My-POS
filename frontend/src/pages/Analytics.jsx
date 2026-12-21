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
  CLS_COLLECTED,
  CLS_PARTIAL,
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

const SALES_KEYS = [
  "receipts",
  "confirmed",
  "partial",
  "pending",
  "credit_paid",
  "credit_partial",
  "credit_unpaid",
  "gift",
  "issued",
];
const REV_KEYS = ["rev_sales", "rev_credits", "rev_previous", "rev_total"];
const MOVEMENT_KEYS = ["prepayments", "expenses"];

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
      partial: s?.partial,
      pending: s?.pending,
      credit_paid: s?.credit_paid,
      credit_partial: s?.credit_partial,
      credit_unpaid: s?.credit_unpaid,
      gift: s?.gift,
      issued: s?.total,
      ...Object.fromEntries(
        modes.map((m) => [`mode_${m}`, r?.modes?.[m] ?? 0]),
      ),
      rev_sales: r?.sales,
      rev_credits: r?.credits,
      rev_previous: r?.previous,
      rev_total: r?.total,
      prepayments: r?.prepayments,
      expenses: r?.expenses,
    };
  });
}

function OverviewVisual({ sales, revenue }) {
  if (!sales || !revenue) return null;
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          icon={ReceiptText}
          label="Receipts"
          value={fmtNum(sales.receipts)}
          sub="Sale, credit & gift receipts"
          tone="indigo"
        />
        <StatCard
          icon={ShoppingCart}
          label="Sales value"
          value={fmtNum(sales.total)}
          sub="Value of issued receipts"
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

function OverviewRaw({ sales, revenue }) {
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
        sub="Receipts issued vs money received — per-day kind, payment status and channel split"
        tone="from-indigo-600 to-violet-600"
      >
        <RawTable
          minWidth="90rem"
          empty="No activity in this range."
          columns={[
            {
              key: "date",
              label: "Date",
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
              render: num("receipts"),
            },
            {
              key: "confirmed",
              label: "Sales fully paid",
              right: true,
              className: CLS_COLLECTED,
              render: num("confirmed"),
            },
            {
              key: "partial",
              label: "Sales partially paid",
              right: true,
              className: CLS_PARTIAL,
              render: num("partial"),
            },
            {
              key: "pending",
              label: "Sales unpaid",
              right: true,
              className: CLS_UNPAID,
              render: num("pending"),
            },
            {
              key: "credit_paid",
              label: "Credits fully paid",
              right: true,
              className: CLS_COLLECTED,
              render: num("credit_paid"),
            },
            {
              key: "credit_partial",
              label: "Credits partially paid",
              right: true,
              className: CLS_PARTIAL,
              render: num("credit_partial"),
            },
            {
              key: "credit_unpaid",
              label: "Credits unpaid",
              right: true,
              className: CLS_UNPAID,
              render: num("credit_unpaid"),
            },
            { key: "gift", label: "Gifts", right: true, render: num("gift") },
            {
              key: "issued",
              label: "Total issued",
              right: true,
              render: num("issued"),
            },
            ...modes.map((m) => ({
              key: `mode_${m}`,
              label: MODE_LABELS[m] ?? m,
              right: true,
              className: CLS_COLLECTED,
              render: num(`mode_${m}`),
            })),
            {
              key: "rev_sales",
              label: "From same-day sales",
              right: true,
              className: CLS_COLLECTED,
              render: num("rev_sales"),
            },
            {
              key: "rev_credits",
              label: "From credit sales",
              right: true,
              className: CLS_COLLECTED,
              render: num("rev_credits"),
            },
            {
              key: "rev_previous",
              label: "From earlier receipts",
              right: true,
              className: CLS_COLLECTED,
              render: num("rev_previous"),
            },
            {
              key: "rev_total",
              label: "Total collected",
              right: true,
              className: CLS_COLLECTED,
              render: num("rev_total"),
            },
            {
              key: "prepayments",
              label: "Prepayments",
              right: true,
              className: CLS_COLLECTED,
              render: num("prepayments"),
            },
            {
              key: "expenses",
              label: "Expenses",
              right: true,
              className: CLS_UNPAID,
              render: num("expenses"),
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
      <MoneyMovementTable revenue={revenue} />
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
      visual={(d) => <OverviewVisual sales={d.sales} revenue={d.revenue} />}
      raw={(d) => <OverviewRaw sales={d.sales} revenue={d.revenue} />}
    />
  );
}
