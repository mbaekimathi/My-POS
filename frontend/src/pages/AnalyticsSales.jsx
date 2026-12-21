import {
  Ban,
  CalendarDays,
  PackageOpen,
  ReceiptText,
  ShoppingBasket,
  ShoppingCart,
  Store,
  Table2,
  Timer,
} from "lucide-react";
import {
  AnalyticsShell,
  byDay,
  CLS_COLLECTED,
  CLS_PARTIAL,
  CLS_UNPAID,
  ColChart,
  Empty,
  fmtDay,
  fmtNum,
  HBar,
  KIND_LABELS,
  Panel,
  RawTable,
} from "../components/analytics";
import { Badge, StatCard } from "../components/ui";
import { useAuth } from "../context/AuthContext";

function SalesVisual({ sales, drill }) {
  const maxBranch = Math.max(
    ...(sales?.by_branch ?? []).map((b) => Number(b.total)),
    0
  );
  const maxKind = Math.max(
    ...(sales?.by_kind ?? []).map((k) => Number(k.total)),
    0
  );
  if (!sales) return null;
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
      </div>

      <Panel
        icon={CalendarDays}
        title="Daily sales"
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
            {sales.by_kind.map((k) => (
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
                sub: fmtNum(sales.status.partial.balance),
                cls: CLS_PARTIAL,
              },
              {
                label: "Pending",
                count: sales.status.pending.count,
                sub: fmtNum(sales.status.pending.balance),
                cls: CLS_UNPAID,
              },
            ].map((s) => (
              <div key={s.label} className="min-w-0 px-2 py-4 text-center sm:px-5 sm:py-5">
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
                    {s.sub} owed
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
    </>
  );
}

function SalesRaw({ sales, drill }) {
  if (!sales) return null;
  const days = [...(sales.daily ?? [])].sort((a, b) =>
    b.date.localeCompare(a.date)
  );
  const sum = {
    receipts: 0,
    confirmed: 0,
    partial: 0,
    pending: 0,
    credit_paid: 0,
    credit_partial: 0,
    credit_unpaid: 0,
    gift: 0,
    total: 0,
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
    <Panel
      icon={Table2}
      title="Daily sales"
      sub="Value of receipts issued per day, split by payment status"
      tone="from-indigo-600 to-violet-600"
    >
      <RawTable
        minWidth="54rem"
        empty="No receipts issued in this range."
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
          { key: "receipts", label: "Receipts", right: true, to: byDay(drill.receipts), render: num("receipts") },
          { key: "confirmed", label: "Sales fully paid", right: true, className: CLS_COLLECTED, to: byDay((d) => drill.receipts(d, "&kind=SALE&status=CONFIRMED")), render: num("confirmed") },
          { key: "partial", label: "Sales partially paid", right: true, className: CLS_PARTIAL, to: byDay((d) => drill.receipts(d, "&kind=SALE&status=PARTIAL")), render: num("partial") },
          { key: "pending", label: "Sales unpaid", right: true, className: CLS_UNPAID, to: byDay((d) => drill.receipts(d, "&kind=SALE&status=PENDING")), render: num("pending") },
          { key: "credit_paid", label: "Credits fully paid", right: true, className: CLS_COLLECTED, to: byDay((d) => drill.receipts(d, "&kind=CREDIT&status=CONFIRMED")), render: num("credit_paid") },
          { key: "credit_partial", label: "Credits partially paid", right: true, className: CLS_PARTIAL, to: byDay((d) => drill.receipts(d, "&kind=CREDIT&status=PARTIAL")), render: num("credit_partial") },
          { key: "credit_unpaid", label: "Credits unpaid", right: true, className: CLS_UNPAID, to: byDay((d) => drill.receipts(d, "&kind=CREDIT&status=PENDING")), render: num("credit_unpaid") },
          { key: "gift", label: "Gifts", right: true, to: byDay((d) => drill.receipts(d, "&kind=GIFT")), render: num("gift") },
          { key: "total", label: "Total issued", right: true, to: byDay(drill.receipts), render: num("total") },
        ]}
        rows={[
          ...days.map((d) => ({ ...d, _key: d.date })),
          ...(days.length ? [{ ...sum, _key: "total" }] : []),
        ]}
      />
    </Panel>
  );
}

export default function AnalyticsSales({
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
      sampleKeys={["sales"]}
      icon={ShoppingCart}
      title="Sales Analytics"
      blurb={
        selfOnly
          ? "Receipts you've served — volume, value and status."
          : "Receipt volume, value, transaction mix and branch split."
      }
      visual={(d, drill) => <SalesVisual sales={d.sales} drill={drill} />}
      raw={(d, drill) => <SalesRaw sales={d.sales} drill={drill} />}
    />
  );
}
