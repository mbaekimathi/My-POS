import { useState } from "react";
import {
  Calculator,
  CalendarDays,
  CreditCard,
  ReceiptText,
  Store,
  Table2,
  Tags,
  Truck,
  Wallet,
} from "lucide-react";
import {
  AnalyticsShell,
  byDay,
  CLS_UNPAID,
  ColChart,
  Empty,
  eyeBtn,
  fmtDay,
  fmtNum,
  HBar,
  MODE_LABELS,
  numChan,
  Panel,
  RawTable,
} from "../components/analytics";
import { PAYMENT_MODES } from "../components/DrawingModal";
import { StatCard } from "../components/ui";

// Branch-less expenses are company-wide ("General" is the label the
// accounts expenses page prints); supplier-less ones are general
// spend with no payee record.
const branchName = (r) => r.branch__name ?? "General";
const supplierName = (r) => r.supplier__name ?? "General expense";

const maxOf = (rows) =>
  Math.max(...(rows ?? []).map((r) => Number(r.total)), 0);

function ExpensesVisual({ expenses, drill }) {
  if (!expenses) return null;
  const daily = expenses.daily ?? [];
  const topDay = daily.reduce(
    (best, d) => (Number(d.total) > Number(best?.total ?? -1) ? d : best),
    null,
  );
  const maxMode = Math.max(
    ...Object.values(expenses.by_mode ?? {}).map(Number),
    0,
  );
  const maxBranch = maxOf(expenses.by_branch);
  const maxSupplier = maxOf(expenses.by_supplier);
  const maxDesc = maxOf(expenses.by_description);
  const avg = Number(expenses.count)
    ? Number(expenses.total) / Number(expenses.count)
    : 0;
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          icon={Wallet}
          label="Spent"
          value={fmtNum(expenses.total)}
          sub="Expenses recorded in range"
          tone="rose"
        />
        <StatCard
          icon={ReceiptText}
          label="Records"
          value={fmtNum(expenses.count)}
          sub="Expense entries"
          tone="indigo"
        />
        <StatCard
          icon={Calculator}
          label="Avg. expense"
          value={fmtNum(avg)}
          sub="Per record"
          tone="amber"
        />
        <StatCard
          icon={CalendarDays}
          label="Top day"
          value={fmtNum(topDay?.total ?? 0)}
          sub={topDay ? fmtDay(topDay.date) : "No spend in range"}
          tone="violet"
        />
      </div>

      <Panel
        icon={CalendarDays}
        title="Daily spend"
        sub="Expense value recorded per day"
        tone="from-rose-500 to-pink-600"
      >
        {daily.length === 0 ? (
          <Empty text="No expenses recorded in this range." />
        ) : (
          <div className="px-5 pt-5">
            <ColChart
              data={daily.map((d) => ({
                label: fmtDay(d.date),
                title: `${fmtDay(d.date)} · ${d.count} records`,
                value: d.total,
                to: drill.report(d.date),
              }))}
              tone="from-rose-500 to-pink-500"
            />
          </div>
        )}
      </Panel>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel
          icon={CreditCard}
          title="By payment channel"
          sub="Where the money left through"
          tone="from-rose-500 to-pink-600"
        >
          {maxMode === 0 ? (
            <Empty text="No expenses recorded." />
          ) : (
            <div className="space-y-3.5 px-5 py-5">
              {PAYMENT_MODES.map(([m]) =>
                Number(expenses.by_mode?.[m]) ? (
                  <HBar
                    key={m}
                    label={MODE_LABELS[m] ?? m}
                    value={expenses.by_mode[m]}
                    max={maxMode}
                    tone="from-rose-500 to-pink-500"
                  />
                ) : null,
              )}
            </div>
          )}
        </Panel>

        <Panel
          icon={Store}
          title="By branch"
          sub="Expense value per branch"
          tone="from-amber-500 to-orange-600"
        >
          {(expenses.by_branch ?? []).length === 0 ? (
            <Empty text="No expenses recorded." />
          ) : (
            <div className="space-y-3.5 px-5 py-5">
              {expenses.by_branch.map((b) => (
                <HBar
                  key={b.branch_id ?? "general"}
                  label={`${branchName(b)} · ${b.count}`}
                  value={b.total}
                  max={maxBranch}
                  tone="from-amber-500 to-orange-500"
                />
              ))}
            </div>
          )}
        </Panel>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel
          icon={Truck}
          title="By supplier"
          sub="Top 15 payees by spend"
          tone="from-indigo-600 to-violet-600"
        >
          {(expenses.by_supplier ?? []).length === 0 ? (
            <Empty text="No expenses recorded." />
          ) : (
            <div className="space-y-3.5 px-5 py-5">
              {expenses.by_supplier.map((s) => (
                <HBar
                  key={s.supplier_id ?? "none"}
                  label={`${supplierName(s)} · ${s.count}`}
                  value={s.total}
                  max={maxSupplier}
                />
              ))}
            </div>
          )}
        </Panel>

        <Panel
          icon={Tags}
          title="By description"
          sub="Top 15 recorded descriptions"
          tone="from-violet-500 to-purple-600"
        >
          {(expenses.by_description ?? []).length === 0 ? (
            <Empty text="No described expenses." />
          ) : (
            <div className="space-y-3.5 px-5 py-5">
              {expenses.by_description.map((d) => (
                <HBar
                  key={d.description}
                  label={`${d.description} · ${d.count}`}
                  value={d.total}
                  max={maxDesc}
                  tone="from-violet-500 to-purple-500"
                />
              ))}
            </div>
          )}
        </Panel>
      </div>
    </>
  );
}

// One "name · records · spent" table — branch, supplier and
// description splits share the shape, so a single panel covers them.
function SplitTable({ icon, title, sub, tone, label, rows, name }) {
  const sum = {
    _key: "total",
    count: rows.reduce((a, r) => a + Number(r.count ?? 0), 0),
    total: rows.reduce((a, r) => a + Number(r.total ?? 0), 0),
  };
  const num = (key) => (r) => (
    <span className={r._key === "total" ? "font-bold" : undefined}>
      {fmtNum(r[key] ?? 0)}
    </span>
  );
  return (
    <Panel icon={icon} title={title} sub={sub} tone={tone}>
      <RawTable
        minWidth="20rem"
        empty="No expenses in this range."
        columns={[
          {
            key: "name",
            label,
            render: (r) =>
              r._key === "total" ? (
                <span className="font-bold">Total</span>
              ) : (
                r.name
              ),
          },
          {
            key: "count",
            label: "Records",
            right: true,
            render: num("count"),
          },
          {
            key: "total",
            label: "Spent",
            right: true,
            className: CLS_UNPAID,
            render: num("total"),
          },
        ]}
        rows={[
          ...rows.map((r, i) => ({ _key: i, ...r, name: name(r) })),
          ...(rows.length ? [sum] : []),
        ]}
      />
    </Panel>
  );
}

function ExpensesRaw({ expenses, drill }) {
  const [split, setSplit] = useState(false);
  if (!expenses) return null;
  const days = [...(expenses.daily ?? [])].reverse();
  const modeKeys = PAYMENT_MODES.map(([m]) => m).filter((m) =>
    days.some((d) => Number(d.modes?.[m] ?? 0) !== 0),
  );
  const flat = days.map((d) => ({
    ...d,
    _key: d.date,
    ...Object.fromEntries(
      modeKeys.map((m) => [`emode_${m}`, d.modes?.[m] ?? 0]),
    ),
  }));
  const sum = { _key: "total" };
  for (const k of ["count", "total", ...modeKeys.map((m) => `emode_${m}`)]) {
    sum[k] = flat.reduce((a, d) => a + Number(d[k] ?? 0), 0);
  }
  return (
    <>
      <Panel
        icon={Table2}
        title="Daily expenses"
        sub="An eye in the Expenses header unhides the day's payment-channel split inside the cell."
        tone="from-rose-500 to-pink-600"
      >
        <RawTable
          minWidth="32rem"
          empty="No expenses in this range."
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
              key: "count",
              label: "Records",
              right: true,
              to: byDay(drill.report),
              render: (r) => (
                <span
                  className={r._key === "total" ? "font-bold" : undefined}
                >
                  {fmtNum(r.count ?? 0)}
                </span>
              ),
            },
            {
              key: "total",
              label: eyeBtn("Expenses", split, setSplit),
              right: true,
              className: CLS_UNPAID,
              to: byDay(drill.report),
              render: numChan("total", "emode", modeKeys, split),
            },
          ]}
          rows={[...flat, ...(days.length ? [sum] : [])]}
        />
      </Panel>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel
          icon={CreditCard}
          title="By payment channel"
          sub="Where the money left through"
          tone="from-rose-500 to-pink-600"
        >
          <RawTable
            minWidth="20rem"
            empty="No expenses in this range."
            columns={[
              { key: "name", label: "Channel" },
              {
                key: "total",
                label: "Spent",
                right: true,
                className: CLS_UNPAID,
                render: (r) => fmtNum(r.total),
              },
            ]}
            rows={PAYMENT_MODES.map(([m]) => m)
              .filter((m) => Number(expenses.by_mode?.[m] ?? 0) !== 0)
              .map((m) => ({
                _key: m,
                name: MODE_LABELS[m] ?? m,
                total: expenses.by_mode[m],
              }))}
          />
        </Panel>

        <SplitTable
          icon={Store}
          title="By branch"
          sub="Expense value per branch"
          tone="from-amber-500 to-orange-600"
          label="Branch"
          rows={expenses.by_branch ?? []}
          name={branchName}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <SplitTable
          icon={Truck}
          title="By supplier"
          sub="Top 15 payees by spend"
          tone="from-indigo-600 to-violet-600"
          label="Supplier"
          rows={expenses.by_supplier ?? []}
          name={supplierName}
        />
        <SplitTable
          icon={Tags}
          title="By description"
          sub="Top 15 recorded descriptions"
          tone="from-violet-500 to-purple-600"
          label="Description"
          rows={expenses.by_description ?? []}
          name={(r) => r.description}
        />
      </div>
    </>
  );
}

export default function AnalyticsExpenses() {
  return (
    <AnalyticsShell
      icon={Wallet}
      title="Expenses"
      blurb="Money paid out per day — split by payment channel, branch, supplier and description."
      tone="from-rose-500 to-pink-600 shadow-rose-600/25"
      visual={(d, drill) => (
        <ExpensesVisual expenses={d.expenses} drill={drill} />
      )}
      raw={(d, drill) => <ExpensesRaw expenses={d.expenses} drill={drill} />}
    />
  );
}
