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
  UsersRound,
} from "lucide-react";
import {
  AnalyticsShell,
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

function SalesVisual({ sales }) {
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
                cls: "text-emerald-600 dark:text-emerald-400",
              },
              {
                label: "Partial",
                count: sales.status.partial.count,
                sub: fmtNum(sales.status.partial.balance),
                cls: "text-violet-600 dark:text-violet-400",
              },
              {
                label: "Pending",
                count: sales.status.pending.count,
                sub: fmtNum(sales.status.pending.balance),
                cls: "text-amber-600 dark:text-amber-400",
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

function SalesRaw({ sales, employees }) {
  const totalValue = (employees ?? []).reduce(
    (sum, e) => sum + Number(e.total),
    0
  );
  if (!sales) return null;
  return (
    <>
      <Panel
        icon={Table2}
        title="Summary"
        sub="Headline figures for the selected range"
        tone="from-indigo-600 to-violet-600"
      >
        <RawTable
          minWidth="20rem"
          columns={[
            { key: "metric", label: "Metric" },
            { key: "value", label: "Value", right: true },
          ]}
          rows={[
            { metric: "Receipts", value: fmtNum(sales.receipts) },
            { metric: "Sales value", value: fmtNum(sales.total) },
            { metric: "Avg. basket", value: fmtNum(sales.avg_basket) },
            { metric: "Items sold", value: fmtNum(sales.items_qty) },
            {
              metric: "Cancelled receipts",
              value: fmtNum(sales.cancelled.count),
            },
            {
              metric: "Cancelled value",
              value: fmtNum(sales.cancelled.total),
            },
          ]}
        />
      </Panel>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel
          icon={Table2}
          title="By transaction type"
          sub="Receipts issued, by kind"
          tone="from-violet-500 to-purple-600"
        >
          <RawTable
            minWidth="20rem"
            columns={[
              { key: "kind", label: "Type" },
              { key: "count", label: "Receipts", right: true },
              { key: "total", label: "Value", right: true },
            ]}
            rows={[
              ...sales.by_kind.map((k) => ({
                _key: k.kind,
                kind: KIND_LABELS[k.kind] ?? k.kind,
                count: fmtNum(k.count),
                total: fmtNum(k.total),
              })),
              {
                _key: "CANCELLED",
                kind: "Cancelled",
                count: fmtNum(sales.cancelled.count),
                total: fmtNum(sales.cancelled.total),
              },
            ]}
          />
        </Panel>

        <Panel
          icon={Table2}
          title="Payment status"
          sub="Sale & credit receipts in range"
          tone="from-amber-500 to-orange-600"
        >
          <RawTable
            minWidth="20rem"
            columns={[
              { key: "status", label: "Status" },
              { key: "count", label: "Receipts", right: true },
              { key: "balance", label: "Outstanding", right: true },
            ]}
            rows={[
              {
                status: "Confirmed",
                count: fmtNum(sales.status.confirmed),
                balance: "—",
              },
              {
                status: "Partial",
                count: fmtNum(sales.status.partial.count),
                balance: fmtNum(sales.status.partial.balance),
              },
              {
                status: "Pending",
                count: fmtNum(sales.status.pending.count),
                balance: fmtNum(sales.status.pending.balance),
              },
            ]}
          />
        </Panel>
      </div>

      <Panel
        icon={Table2}
        title="Daily sales"
        sub="Value of receipts issued per day"
        tone="from-indigo-600 to-violet-600"
      >
        <RawTable
          empty="No receipts issued in this range."
          columns={[
            { key: "date", label: "Date" },
            { key: "receipts", label: "Receipts", right: true },
            { key: "total", label: "Value", right: true },
          ]}
          rows={sales.daily.map((d) => ({
            _key: d.date,
            date: d.date,
            receipts: fmtNum(d.receipts),
            total: fmtNum(d.total),
          }))}
        />
      </Panel>

      <Panel
        icon={Table2}
        title="Sales by branch"
        sub="Receipt value per branch"
        tone="from-emerald-500 to-teal-600"
      >
        <RawTable
          empty="No branch activity in this range."
          columns={[
            { key: "branch", label: "Branch" },
            { key: "receipts", label: "Receipts", right: true },
            { key: "total", label: "Value", right: true },
          ]}
          rows={sales.by_branch.map((b) => ({
            _key: b.branch_id,
            branch: b.branch__name ?? "—",
            receipts: fmtNum(b.receipts),
            total: fmtNum(b.total),
          }))}
        />
      </Panel>

      <Panel
        icon={UsersRound}
        title="Employee sales"
        sub="Receipts served per employee in this range"
        tone="from-indigo-600 to-violet-600"
      >
        <RawTable
          minWidth="50rem"
          empty="No employee activity in this range."
          columns={[
            { key: "rank", label: "#", render: (r, i) => i + 1 },
            { key: "name", label: "Employee", className: "font-semibold" },
            {
              key: "receipts",
              label: "Receipts",
              right: true,
              render: (r) => fmtNum(r.receipts),
            },
            {
              key: "items_qty",
              label: "Items",
              right: true,
              render: (r) => fmtNum(r.items_qty),
            },
            {
              key: "total",
              label: "Sales value",
              right: true,
              render: (r) => fmtNum(r.total),
            },
            {
              key: "collected",
              label: "Collected",
              right: true,
              render: (r) => fmtNum(r.collected),
            },
            {
              key: "avg_basket",
              label: "Avg. basket",
              right: true,
              render: (r) => fmtNum(r.avg_basket),
            },
            {
              key: "share",
              label: "Share",
              right: true,
              render: (r) =>
                `${
                  totalValue > 0
                    ? ((Number(r.total) / totalValue) * 100).toFixed(1)
                    : "0.0"
                }%`,
            },
          ]}
          rows={(employees ?? []).map((e) => ({
            ...e,
            _key: e.id ?? "none",
          }))}
        />
      </Panel>
    </>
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
      visual={(d) => <SalesVisual sales={d.sales} />}
      raw={(d) => <SalesRaw sales={d.sales} employees={d.employees} />}
    />
  );
}
