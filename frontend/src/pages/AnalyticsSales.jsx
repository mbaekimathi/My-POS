import { useState } from "react";
import {
  Ban,
  CalendarDays,
  Eye,
  EyeOff,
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
  numChan,
  Panel,
  RawTable,
} from "../components/analytics";
import { PAYMENT_MODES } from "../components/DrawingModal";
import { Badge, StatCard } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { SALE_KINDS } from "../lib/posSettings";

// "Sale, credit & gift receipts" — named after the kinds the scope
// still offers (a kind switched off in POS settings drops out of the
// whole page, label included).
export function receiptsSub(kinds) {
  const word = { SALE: "sale", CREDIT: "credit", GIFT: "gift" };
  const parts = ["SALE", "CREDIT", "GIFT"].filter((k) =>
    kinds.includes(k)
  );
  if (parts.length === 3) return "Sale, credit & gift receipts";
  const s = parts.map((k) => word[k]).join(" & ");
  return `${s.charAt(0).toUpperCase()}${s.slice(1)} receipts`;
}

function SalesVisual({ sales, drill, kinds }) {
  const onKinds = kinds ?? SALE_KINDS;
  const maxBranch = Math.max(
    ...(sales?.by_branch ?? []).map((b) => Number(b.total)),
    0
  );
  const byKind = (sales?.by_kind ?? []).filter((k) =>
    onKinds.includes(k.kind)
  );
  const maxKind = Math.max(...byKind.map((k) => Number(k.total)), 0);
  if (!sales) return null;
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

const CLS_TOTAL = "font-bold text-violet-600 dark:text-violet-400";

// What was sold each day — issue-day value only, nothing about when the
// money arrived: Cash sales (confirmed + part-paid + pending — the
// status split stays hidden) + Credit sales + Gifts = Total sales.
// "Cash breakdown" in the header unhides the settlement split as three
// columns next to Cash sales: Paid (the day's collected money on its
// sale receipts — identical to the revenue page's "Collected that
// day", with the channel split) + Part-paid (still owed on part-paid
// receipts) + Pending (unpaid value) — collected + owed = issued.
function SalesRaw({ sales, drill, kinds }) {
  const [split, setSplit] = useState(false);
  const on = (k) => (kinds ?? SALE_KINDS).includes(k);
  if (!sales) return null;
  const days = [...(sales.daily ?? [])]
    .sort((a, b) => b.date.localeCompare(a.date))
    .map((d) => ({
      ...d,
      _key: d.date,
      cash_sales:
        Number(d.confirmed ?? 0) +
        Number(d.partial ?? 0) +
        Number(d.pending ?? 0),
      credit_sales:
        Number(d.credit_paid ?? 0) +
        Number(d.credit_partial ?? 0) +
        Number(d.credit_unpaid ?? 0),
    }));
  const collKeys = PAYMENT_MODES.map(([m]) => m).filter((m) =>
    days.some((d) => Number(d.sale_collected_modes?.[m] ?? 0) !== 0),
  );
  const flat = days.map((d) => ({
    ...d,
    ...Object.fromEntries(
      collKeys.map((m) => [`kmode_${m}`, d.sale_collected_modes?.[m] ?? 0]),
    ),
  }));
  const keys = [
    ...collKeys.map((m) => `kmode_${m}`),
    "receipts",
    "cash_sales",
    "sale_collected",
    "partial_due",
    "pending",
    "credit_sales",
    "gift",
    "total",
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
    <Panel
      icon={Table2}
      title="Daily sales"
      sub={`What was sold that day only: ${[
        on("SALE") && "Cash sales",
        on("CREDIT") && "Credit sales",
        on("GIFT") && "Gifts",
      ]
        .filter(Boolean)
        .join(" + ")} = Total sales. The eye unhides the settlement split — Paid is the day's collected money on its sale receipts (same figure as the revenue page's Collected that day, with the channel split), Part-paid is what's still owed on part-paid receipts, Pending the fully unpaid value: collected + owed = issued.`}
      tone="from-indigo-600 to-violet-600"
    >
      <RawTable
        minWidth="40rem"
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
          ...(split && on("SALE")
            ? [
                { key: "sale_collected", label: "Paid", right: true, className: CLS_COLLECTED, to: byDay((d) => drill.receipts(d, "&kind=SALE")), render: numChan("sale_collected", "kmode", collKeys, split) },
                { key: "partial_due", label: "Part-paid", right: true, className: CLS_PARTIAL, to: byDay((d) => drill.receipts(d, "&kind=SALE&status=PARTIAL")), render: num("partial_due") },
                { key: "pending", label: "Pending", right: true, className: CLS_UNPAID, to: byDay((d) => drill.receipts(d, "&kind=SALE&status=PENDING")), render: num("pending") },
              ]
            : []),
          ...(on("SALE")
            ? [{
            key: "cash_sales",
            label: (
              <button
                type="button"
                onClick={() => setSplit((s) => !s)}
                className="inline-flex items-center gap-1.5 hover:text-indigo-500 dark:hover:text-indigo-300"
                title={
                  split
                    ? "Hide the paid / part-paid / pending split"
                    : "Show the paid / part-paid / pending split"
                }
              >
                {split ? (
                  <EyeOff className="h-3 w-3" />
                ) : (
                  <Eye className="h-3 w-3" />
                )}
                Cash sales
              </button>
            ),
            right: true, className: CLS_TOTAL, to: byDay((d) => drill.receipts(d, "&kind=SALE")), render: num("cash_sales") }]
            : []),
          ...(on("CREDIT")
            ? [{ key: "credit_sales", label: "Credit sales", right: true, to: byDay((d) => drill.receipts(d, "&kind=CREDIT")), render: num("credit_sales") }]
            : []),
          ...(on("GIFT")
            ? [{ key: "gift", label: "Gifts", right: true, to: byDay((d) => drill.receipts(d, "&kind=GIFT")), render: num("gift") }]
            : []),
          { key: "total", label: "Total sales", right: true, className: CLS_TOTAL, to: byDay(drill.receipts), render: num("total") },
        ]}
        rows={[...flat, ...(flat.length ? [sum] : [])]}
      />
    </Panel>
  );
}

// Fold the generated receipts (the sample's `sales` + `gifts`
// categories) into the same `sales` analytics shape the actual view
// renders — per-day cash/credit/gift splits, status, branch and kind
// tallies — so the generated page reads as the real daily-sales
// layout, not a flat receipt list.
function sampleSalesData(sample) {
  const cats = Object.fromEntries(
    (sample?.categories ?? []).map((c) => [c.key, c])
  );
  const rows = [
    ...(cats.sales?.rows ?? []),
    ...(cats.gifts?.rows ?? []),
  ];
  const blank = (date) => ({
    date,
    receipts: 0,
    total: 0,
    confirmed: 0,
    partial: 0,
    pending: 0,
    partial_due: 0,
    credit_paid: 0,
    credit_partial: 0,
    credit_unpaid: 0,
    gift: 0,
    sale_collected: 0,
    sale_collected_modes: {},
  });
  const dayMap = {};
  const kindMap = {};
  const branchMap = {};
  const status = {
    confirmed: 0,
    partial: { count: 0, balance: 0 },
    pending: { count: 0, balance: 0 },
  };
  let receipts = 0;
  let total = 0;
  let itemsQty = 0;
  for (const r of rows) {
    const rec = r.receipt ?? {};
    const kind = r.kind ?? rec.kind;
    const amt = Number(rec.total ?? r.amount ?? 0);
    const paid = Number(rec.amount_paid ?? 0);
    const bal = Number(rec.balance ?? Math.max(amt - paid, 0));
    const day = String(rec.created_at ?? r.at ?? "").slice(0, 10);
    const d = (dayMap[day] ??= blank(day));
    d.receipts += 1;
    d.total += amt;
    receipts += 1;
    total += amt;
    itemsQty += Number(rec.items_qty ?? 0);
    const k = (kindMap[kind] ??= { kind, count: 0, total: 0 });
    k.count += 1;
    k.total += amt;
    const b = (branchMap[rec.branch ?? r.branch] ??= {
      branch_id: rec.branch ?? 0,
      branch__name: rec.branch_name ?? r.branch,
      receipts: 0,
      total: 0,
    });
    b.receipts += 1;
    b.total += amt;
    if (kind === "GIFT") {
      d.gift += amt;
      continue;
    }
    const st =
      paid <= 0 ? "pending" : paid < amt ? "partial" : "confirmed";
    if (kind === "CREDIT") {
      d[
        st === "confirmed"
          ? "credit_paid"
          : st === "partial"
            ? "credit_partial"
            : "credit_unpaid"
      ] += amt;
    } else {
      d[st] += amt;
      if (st === "partial") d.partial_due += bal;
      d.sale_collected += paid;
      for (const [m, v] of Object.entries(rec.paid_modes ?? {})) {
        d.sale_collected_modes[m] =
          (d.sale_collected_modes[m] ?? 0) + Number(v);
      }
    }
    if (st === "pending") {
      status.pending.count += 1;
      status.pending.balance += bal;
    } else if (st === "partial") {
      status.partial.count += 1;
      status.partial.balance += bal;
    } else {
      status.confirmed += 1;
    }
  }
  return {
    receipts,
    total,
    avg_basket: receipts ? total / receipts : 0,
    items_qty: itemsQty,
    daily: Object.values(dayMap).sort((a, b) =>
      a.date.localeCompare(b.date)
    ),
    by_kind: ["SALE", "CREDIT", "GIFT"].map(
      (k) => kindMap[k] ?? { kind: k, count: 0, total: 0 }
    ),
    by_branch: Object.values(branchMap).sort(
      (a, b) => b.total - a.total
    ),
    cancelled: { count: 0, total: 0 },
    status,
  };
}

// Generated rows have no real counterpart to drill into — the day
// cells render plain, no links.
const SAMPLE_DRILL = { receipts: () => null, report: () => null };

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
      renderSample={(sample) => {
        const sales = sampleSalesData(sample);
        return (
          <div className="space-y-4">
            <SalesVisual
              sales={sales}
              drill={SAMPLE_DRILL}
              kinds={SALE_KINDS}
            />
            <SalesRaw
              sales={sales}
              drill={SAMPLE_DRILL}
              kinds={SALE_KINDS}
            />
          </div>
        );
      }}
      icon={ShoppingCart}
      title="Sales Analytics"
      blurb={
        selfOnly
          ? "Receipts you've served — volume, value and status."
          : "Receipt volume, value, transaction mix and branch split."
      }
      visual={(d, drill) => (
        <SalesVisual sales={d.sales} drill={drill} kinds={d.kinds} />
      )}
      raw={(d, drill) => (
        <SalesRaw sales={d.sales} drill={drill} kinds={d.kinds} />
      )}
    />
  );
}
