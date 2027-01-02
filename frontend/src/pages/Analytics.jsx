import { useState } from "react";
import {
  ArrowDownToLine,
  Ban,
  CalendarDays,
  ChartColumn,
  HandCoins,
  PackageOpen,
  ReceiptText,
  ShoppingBasket,
  ShoppingCart,
  Store,
  Table2,
  Timer,
  Wallet,
} from "lucide-react";
import {
  AnalyticsShell,
  byDay,
  CLS_COLLECTED,
  CLS_PARTIAL,
  CLS_UNPAID,
  ColChart,
  Empty,
  eyeBtn,
  fmtDay,
  fmtNum,
  HBar,
  KIND_LABELS,
  MODE_LABELS,
  MoneyMovementPanel,
  MoneyMovementTable,
  numChan,
  Panel,
  RawTable,
} from "../components/analytics";
import { PAYMENT_MODES } from "../components/DrawingModal";
import { Badge, StatCard } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { SALE_KINDS } from "../lib/posSettings";
import { DailyTable } from "./AnalyticsRevenue";
import { receiptsSub } from "./AnalyticsSales";

// "Total sales" / "Total collected" / "Total revenue" get their own
// tone so the headline figures stand out from the source columns.
const CLS_TOTAL = "font-bold text-violet-600 dark:text-violet-400";

// One row per date covering both sides: the sales fields come from
// `sales.daily` (receipts issued that day — cash/credit/gift split)
// and the money fields from `revenue.daily` (collections by source,
// movements and till withdrawals). `sold` = total sales issued,
// `total` = total collected — named to match DailyTable's fields.
function combineDays(sales, revenue) {
  const issued = new Map((sales?.daily ?? []).map((d) => [d.date, d]));
  const money = new Map((revenue?.daily ?? []).map((d) => [d.date, d]));
  const dates = [...new Set([...issued.keys(), ...money.keys()])].sort();
  return dates.map((dt) => {
    const s = issued.get(dt) ?? {};
    const r = money.get(dt) ?? {};
    return {
      date: dt,
      receipts: Number(s.receipts ?? 0),
      confirmed: Number(s.confirmed ?? 0),
      partial: Number(s.partial ?? 0),
      pending: Number(s.pending ?? 0),
      sale_collected: Number(s.sale_collected ?? 0),
      partial_due: Number(s.partial_due ?? 0),
      cash_sales:
        Number(s.confirmed ?? 0) +
        Number(s.partial ?? 0) +
        Number(s.pending ?? 0),
      credit_sales:
        Number(s.credit_paid ?? 0) +
        Number(s.credit_partial ?? 0) +
        Number(s.credit_unpaid ?? 0),
      gift: Number(s.gift ?? 0),
      sold: Number(s.total ?? 0),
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

function SalesRevenueVisual({ sales, revenue, drill, kinds }) {
  if (!sales || !revenue) return null;
  const onKinds = kinds ?? SALE_KINDS;
  const byKind = (sales.by_kind ?? []).filter((k) =>
    onKinds.includes(k.kind),
  );
  const days = combineDays(sales, revenue);
  const maxBranch = Math.max(
    ...(sales.by_branch ?? []).map((b) => Number(b.total)),
    0,
  );
  const maxKind = Math.max(...byKind.map((k) => Number(k.total)), 0);
  const maxMode = Math.max(
    ...Object.values(revenue.by_mode ?? {}).map(Number),
    0,
  );
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          icon={ReceiptText}
          label="Receipts"
          value={fmtNum(sales.receipts)}
          sub={receiptsSub(onKinds)}
          tone="indigo"
        />
        <StatCard
          icon={ShoppingCart}
          label="Sales value"
          value={fmtNum(sales.total)}
          sub="Value of issued receipts"
          tone="emerald"
        />
        <StatCard
          icon={ShoppingBasket}
          label="Avg. basket"
          value={fmtNum(sales.avg_basket)}
          sub="Per receipt"
          tone="violet"
        />
        <StatCard
          icon={PackageOpen}
          label="Items sold"
          value={fmtNum(sales.items_qty)}
          sub="Units on sales & credits"
          tone="amber"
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
          icon={HandCoins}
          label="Revenue"
          value={fmtNum(revenue.revenue)}
          sub="Collected + prepayments + trade payments − returns − expenses"
          tone="violet"
        />
      </div>

      <Panel
        icon={CalendarDays}
        title="Daily sales & collections"
        sub="Value of receipts issued vs money received per day"
        tone="from-indigo-600 to-violet-600"
      >
        {days.length === 0 ? (
          <Empty text="No activity in this range." />
        ) : (
          <>
            <div className="grid gap-6 px-5 pt-5 lg:grid-cols-2">
              <div>
                <p className="mb-3 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                  Sales issued
                </p>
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
              </div>
              <div>
                <p className="mb-3 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                  Money received
                </p>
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
              </div>
            </div>
            <DailyTable daily={days} drill={drill} kinds={kinds} />
          </>
        )}
      </Panel>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel
          icon={ReceiptText}
          title="By transaction type"
          sub="Receipts issued, by kind"
          tone="from-violet-500 to-purple-600"
          right={
            sales.cancelled.count > 0 ? (
              <Badge tone="rose">
                <Ban className="h-3 w-3" />
                {sales.cancelled.count} cancelled ·{" "}
                {fmtNum(sales.cancelled.total)}
              </Badge>
            ) : undefined
          }
        >
          <div className="space-y-3.5 px-5 py-5">
            {byKind.map((k) => (
              <HBar
                key={k.kind}
                label={`${KIND_LABELS[k.kind] ?? k.kind} · ${k.count}`}
                value={k.total}
                max={maxKind}
              />
            ))}
          </div>
        </Panel>

        <Panel
          icon={Timer}
          title="Payment status"
          sub="Sale & credit receipts in range"
          tone="from-amber-500 to-orange-600"
        >
          <div className="grid grid-cols-3 divide-x divide-slate-100 dark:divide-white/5">
            {[
              {
                label: "Confirmed",
                count: sales.status.confirmed,
                cls: CLS_COLLECTED,
              },
              {
                label: "Partial",
                count: sales.status.partial.count,
                sub: sales.status.partial.balance,
                cls: CLS_PARTIAL,
              },
              {
                label: "Pending",
                count: sales.status.pending.count,
                sub: sales.status.pending.balance,
                cls: CLS_UNPAID,
              },
            ].map((s) => (
              <div
                key={s.label}
                className="min-w-0 px-2 py-4 text-center sm:px-5 sm:py-5"
              >
                <p
                  className={`font-display text-xl font-bold tabular-nums sm:text-2xl ${s.cls}`}
                >
                  {fmtNum(s.count)}
                </p>
                <p className="mt-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  {s.label}
                </p>
                {s.sub != null && (
                  <p className="mt-0.5 text-xs text-slate-400 tabular-nums">
                    {fmtNum(s.sub)} owed
                  </p>
                )}
              </div>
            ))}
          </div>
        </Panel>
      </div>

      <Panel
        icon={Store}
        title="Sales by branch"
        sub="Receipt value per branch"
        tone="from-emerald-500 to-teal-600"
      >
        {sales.by_branch.length === 0 ? (
          <Empty text="No branch activity in this range." />
        ) : (
          <div className="space-y-3.5 px-5 py-5">
            {sales.by_branch.map((b) => (
              <HBar
                key={b.branch_id}
                label={`${b.branch__name} · ${b.receipts} receipts`}
                value={b.total}
                max={maxBranch}
                tone="from-emerald-500 to-teal-500"
              />
            ))}
          </div>
        )}
      </Panel>

      <div className="grid gap-4 lg:grid-cols-2">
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
    </>
  );
}

// The day's full story as one equation per side: Cash sales + Credit
// sales + Gifts = Total sales; Collected that day + Pending receipts
// paid + Credits paid = Total collected; + Prepayments − Returns
// − Expenses = Total revenue. Eyes in the headers unhide splits —
// the cash-sales paid/part-paid/pending columns and each money
// figure's channel split inside its cell.
function SalesRevenueRaw({ sales, revenue, drill, query, kinds }) {
  const [cashSplit, setCashSplit] = useState(false);
  const [collSplit, setCollSplit] = useState(false);
  const [bankedSplit, setBankedSplit] = useState(false);
  const [drawSplit, setDrawSplit] = useState(false);
  const on = (k) => (kinds ?? SALE_KINDS).includes(k);
  if (!sales || !revenue) return null;
  const days = [...combineDays(sales, revenue)].reverse();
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
    "receipts",
    "sale_collected",
    "partial_due",
    "pending",
    "cash_sales",
    "credit_sales",
    "gift",
    "sold",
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
        title="Daily sales & collections"
        sub={`Follow the +'s: ${[
          on("SALE") && "Cash sales",
          on("CREDIT") && "Credit sales",
          on("GIFT") && "Gifts",
        ]
          .filter(Boolean)
          .join(" + ")} = Total sales; ${[
          on("SALE") && "Collected that day",
          on("SALE") && "Pending receipts paid",
          on("CREDIT") && "Credits paid",
        ]
          .filter(Boolean)
          .join(" + ")} = Total collected; + Prepayments + Trade payments − Returns − Expenses = Total revenue. An eye in a header unhides that figure's split — under Cash sales, Paid is the day's collected money (= Collected that day, with the channel split), Part-paid / Pending the still-owed value: collected + owed = issued. A * marks M-Pesa bankings estimated from the day's collections. Banked / Drawings / Txn costs are till withdrawals — money moved out of the drawer, not a cost against revenue.`}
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
                  fmtDay(r._key)
                ),
            },
            {
              key: "receipts",
              label: "Receipts",
              right: true,
              to: byDay(drill.receipts),
              render: num("receipts"),
            },
            ...(cashSplit && on("SALE")
              ? [
                  {
                    key: "sale_collected",
                    label: "Paid",
                    right: true,
                    className: CLS_COLLECTED,
                    to: byDay((d) => drill.receipts(d, "&kind=SALE")),
                    render: numChan(
                      "sale_collected",
                      "smode",
                      modeKeys,
                      cashSplit,
                    ),
                  },
                  {
                    key: "partial_due",
                    label: "Part-paid",
                    right: true,
                    className: CLS_PARTIAL,
                    to: byDay((d) =>
                      drill.receipts(d, "&kind=SALE&status=PARTIAL"),
                    ),
                    render: num("partial_due"),
                  },
                  {
                    key: "pending",
                    label: "Pending",
                    right: true,
                    className: CLS_UNPAID,
                    to: byDay((d) =>
                      drill.receipts(d, "&kind=SALE&status=PENDING"),
                    ),
                    render: num("pending"),
                  },
                ]
              : []),
            ...(on("SALE")
              ? [
                  {
                    key: "cash_sales",
                    label: eyeBtn("Cash sales", cashSplit, setCashSplit),
                    right: true,
                    className: CLS_TOTAL,
                    to: byDay((d) => drill.receipts(d, "&kind=SALE")),
                    render: num("cash_sales"),
                  },
                ]
              : []),
            ...(on("CREDIT")
              ? [
                  {
                    key: "credit_sales",
                    label: "Credit sales",
                    right: true,
                    to: byDay((d) => drill.receipts(d, "&kind=CREDIT")),
                    render: num("credit_sales"),
                  },
                ]
              : []),
            ...(on("GIFT")
              ? [
                  {
                    key: "gift",
                    label: "Gifts",
                    right: true,
                    to: byDay((d) => drill.receipts(d, "&kind=GIFT")),
                    render: num("gift"),
                  },
                ]
              : []),
            {
              key: "sold",
              label: "Total sales",
              right: true,
              className: CLS_TOTAL,
              to: byDay(drill.receipts),
              render: num("sold"),
            },
            ...(on("SALE")
              ? [
                  {
                    key: "collected",
                    label: eyeBtn(
                      "Collected that day",
                      collSplit,
                      setCollSplit,
                    ),
                    right: true,
                    className: CLS_COLLECTED,
                    to: byDay(drill.report),
                    render: numChan(
                      "collected",
                      "smode",
                      modeKeys,
                      collSplit,
                    ),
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

export default function Analytics() {
  const { user } = useAuth();
  const selfOnly = user?.role === "BRANCH_EMPLOYEE";

  return (
    <AnalyticsShell
      icon={ChartColumn}
      title="Sales & Revenue"
      blurb={
        selfOnly
          ? "Your personal sales performance — receipts you've served and money collected against them."
          : "Sales issued and money received, per day — receipt mix, payment status, branch and channel split."
      }
      visual={(d, drill) => (
        <SalesRevenueVisual
          sales={d.sales}
          revenue={d.revenue}
          drill={drill}
          kinds={d.kinds}
        />
      )}
      raw={(d, drill, ctx) => (
        <SalesRevenueRaw
          sales={d.sales}
          revenue={d.revenue}
          kinds={d.kinds}
          drill={drill}
          query={ctx}
        />
      )}
    />
  );
}
