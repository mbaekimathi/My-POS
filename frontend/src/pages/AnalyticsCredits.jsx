import { useState } from "react";
import {
  ArrowDownToLine,
  CalendarDays,
  CreditCard,
  HandCoins,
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
  numChan,
  Panel,
  RawTable,
} from "../components/analytics";
import { PAYMENT_MODES } from "../components/DrawingModal";
import { fmtSessionDT } from "../components/TillSessionFilter";
import { StatCard } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { canAccessSection, roleBase } from "../lib/api";
import { SALE_KINDS } from "../lib/posSettings";

// Headline figures get their own tone so the totals stand out from the
// source columns.
const CLS_TOTAL = "font-bold text-violet-600 dark:text-violet-400";

// Merge the day's issued-debt side (`sales.daily` — credit sales and
// the still-owed slice of the day's sale receipts) with its money side
// (`revenue.daily` — `credits` payments on credit receipts, `previous`
// payments settling earlier days' pending receipts). `debts_paid` =
// the day's all-debts collected; `still_owed` = what the day's issued
// receipts were still owed at the window's end.
function mergeDays(sales, revenue) {
  const issued = new Map((sales?.daily ?? []).map((d) => [d.date, d]));
  const money = new Map((revenue?.daily ?? []).map((d) => [d.date, d]));
  const dates = [...new Set([...issued.keys(), ...money.keys()])].sort();
  return dates.map((dt) => {
    const s = issued.get(dt) ?? {};
    const r = money.get(dt) ?? {};
    const pending_issued =
      Number(s.pending ?? 0) + Number(s.partial_due ?? 0);
    const credits_paid = Number(r.credits ?? 0);
    const pending_paid = Number(r.previous ?? 0);
    return {
      date: dt,
      credit_issued:
        Number(s.credit_paid ?? 0) +
        Number(s.credit_partial ?? 0) +
        Number(s.credit_unpaid ?? 0),
      credit_paid: Number(s.credit_paid ?? 0),
      credit_partial: Number(s.credit_partial ?? 0),
      credit_unpaid: Number(s.credit_unpaid ?? 0),
      credit_due: Math.max(0, Number(s.credit_due ?? 0)),
      pending_issued,
      pending: Number(s.pending ?? 0),
      partial_due: Number(s.partial_due ?? 0),
      credits_paid,
      pending_paid,
      debts_paid: credits_paid + pending_paid,
      credits_modes: r.credits_modes ?? {},
      previous_modes: r.previous_modes ?? {},
      still_owed: Math.max(0, Number(s.credit_due ?? 0)) + pending_issued,
    };
  });
}

// A figure's split rendered inside its cell as a tidy two-column list —
// same look as `chan`'s channel splits, for non-channel breakdowns
// (paid / part-paid / unpaid slices of the issued values).
const subSplit = (r, entries) => {
  const parts = entries.filter(([, v]) => Number(v) !== 0);
  if (!parts.length) return null;
  return (
    <div className="mt-1 inline-block min-w-[7.5rem] space-y-0.5 text-[11px] leading-4 tabular-nums">
      {parts.map(([lbl, v, cls]) => (
        <div
          key={lbl}
          className={`grid grid-cols-[1fr_auto] gap-x-3 whitespace-nowrap ${
            cls ?? "text-slate-500 dark:text-slate-300"
          }`}
        >
          <span className="font-medium">{lbl}</span>
          <span className="text-right font-semibold">{fmtNum(v)}</span>
        </div>
      ))}
    </div>
  );
};

// Debt collections per till session — the money each till gathered
// against credit receipts and earlier pending receipts. Rows link to
// the session's own page for roles with accounts access.
function SessionDebts({ sessions, kinds }) {
  const { user } = useAuth();
  const base = roleBase(user);
  const canSee = canAccessSection(user, "accounts");
  const on = (k) => (kinds ?? SALE_KINDS).includes(k);
  const rows = [...(sessions ?? [])].reverse();
  const sum = {
    _key: "total",
    credits: rows.reduce((a, s) => a + Number(s.credits ?? 0), 0),
    pending: rows.reduce((a, s) => a + Number(s.pending ?? 0), 0),
    total: rows.reduce((a, s) => a + Number(s.total ?? 0), 0),
  };
  const num = (key) => (r) => (
    <span className={r._key === "total" ? "font-bold" : undefined}>
      {fmtNum(r[key] ?? 0)}
    </span>
  );
  return (
    <Panel
      icon={Timer}
      title="Debts collected per till session"
      sub="Credit and earlier-receipt money each till took in — credits paid = payments on credit receipts, pending paid = payments settling earlier days' pending receipts"
      tone="from-amber-500 to-orange-600"
    >
      <RawTable
        minWidth="40rem"
        empty="No debt collections under any till session in this range."
        columns={[
          {
            key: "session",
            label: "Till session",
            to: (r) =>
              r._key !== "total" && r.id && canSee
                ? `${base}/accounts/till/${r.id}`
                : null,
            render: (r) =>
              r._key === "total" ? (
                <span className="font-bold">Total</span>
              ) : r.id == null ? (
                <>
                  <p className="font-medium">Floating — no till yet</p>
                  <p className="text-xs text-slate-400">
                    collected after the last till closed; the next till
                    absorbs it
                  </p>
                </>
              ) : (
                <>
                  <p className="font-medium">
                    {r.branch ?? "General till"}
                    {r.by ? ` · ${r.by}` : ""}
                  </p>
                  <p className="text-xs text-slate-400">
                    {fmtSessionDT(r.opened_at)} →{" "}
                    {r.closed_at ? fmtSessionDT(r.closed_at) : "OPEN"}
                  </p>
                </>
              ),
          },
          ...(on("CREDIT")
            ? [
                {
                  key: "credits",
                  label: "Credits paid",
                  right: true,
                  className: CLS_COLLECTED,
                  render: num("credits"),
                },
              ]
            : []),
          ...(on("SALE")
            ? [
                {
                  key: "pending",
                  label: "Pending receipts paid",
                  right: true,
                  className: CLS_COLLECTED,
                  render: num("pending"),
                },
              ]
            : []),
          {
            key: "total",
            label: "Total debts paid",
            right: true,
            className: CLS_TOTAL,
            render: num("total"),
          },
        ]}
        rows={[...rows, ...(rows.length ? [sum] : [])]}
      />
    </Panel>
  );
}

function CreditsVisual({ sales, revenue, credits, drill, kinds }) {
  const on = (k) => (kinds ?? SALE_KINDS).includes(k);
  if (!sales || !revenue) return null;
  const days = mergeDays(sales, revenue);
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        {on("CREDIT") && (
          <StatCard
            icon={CreditCard}
            label="Credit sales"
            value={fmtNum(credits?.issued ?? 0)}
            sub={`${fmtNum(credits?.issued_count ?? 0)} credit receipts issued`}
            tone="amber"
          />
        )}
        <StatCard
          icon={Timer}
          label="Still owed"
          value={fmtNum(
            Number(credits?.owed ?? 0) + Number(credits?.pending_issued ?? 0),
          )}
          sub="Unpaid balance on the range's receipts"
          tone="rose"
        />
        {on("CREDIT") && (
          <StatCard
            icon={HandCoins}
            label="Credits paid"
            value={fmtNum(credits?.collected ?? 0)}
            sub="Payments on credit receipts"
            tone="emerald"
          />
        )}
        {on("SALE") && (
          <StatCard
            icon={Wallet}
            label="Pending paid"
            value={fmtNum(credits?.pending_collected ?? 0)}
            sub="Earlier pending receipts settled"
            tone="emerald"
          />
        )}
        <StatCard
          icon={ArrowDownToLine}
          label="Debts collected"
          value={fmtNum(credits?.debts_collected ?? 0)}
          sub="Credits paid + pending receipts paid"
          tone="violet"
        />
      </div>

      <Panel
        icon={CalendarDays}
        title="Daily credits & debts"
        sub="Debt value issued vs debt money collected per day"
        tone="from-amber-600 to-orange-600"
      >
        {days.length === 0 ? (
          <Empty text="No activity in this range." />
        ) : (
          <div className="grid gap-6 px-5 pt-5 lg:grid-cols-2">
            {on("CREDIT") && (
              <div>
                <p className="mb-3 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                  Credit sales issued
                </p>
                <ColChart
                  data={days.map((d) => ({
                    label: fmtDay(d.date),
                    value: d.credit_issued,
                    to: drill.receipts(d.date, "&kind=CREDIT"),
                  }))}
                  tone="from-amber-500 to-orange-500"
                />
              </div>
            )}
            <div>
              <p className="mb-3 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                Debts collected
              </p>
              <ColChart
                data={days.map((d) => ({
                  label: fmtDay(d.date),
                  value: d.debts_paid,
                  to: drill.report(d.date),
                }))}
                tone="from-emerald-500 to-teal-500"
              />
            </div>
          </div>
        )}
      </Panel>

      <SessionDebts sessions={credits?.sessions} kinds={kinds} />
    </>
  );
}

// The day's debt story as one equation: Credits paid + Pending receipts
// paid = Total debts paid; Credit sales + Pending issued − their
// settled parts = Still owed. Eyes in the headers unhide splits — the
// issued figures' paid/part-paid/unpaid slices and each collected
// figure's channel split inside its cell.
function CreditsRaw({ sales, revenue, credits, drill, kinds }) {
  const on = (k) => (kinds ?? SALE_KINDS).includes(k);
  const [creditSplit, setCreditSplit] = useState(false);
  const [pendSplit, setPendSplit] = useState(false);
  const [collSplit, setCollSplit] = useState(false);
  const [prevSplit, setPrevSplit] = useState(false);
  if (!sales || !revenue) return null;
  const days = [...mergeDays(sales, revenue)].reverse();
  const creditModes = PAYMENT_MODES.map(([m]) => m).filter((m) =>
    days.some((d) => Number(d.credits_modes?.[m] ?? 0) !== 0),
  );
  const prevModes = PAYMENT_MODES.map(([m]) => m).filter((m) =>
    days.some((d) => Number(d.previous_modes?.[m] ?? 0) !== 0),
  );
  const flat = days.map((d) => ({
    ...d,
    _key: d.date,
    ...Object.fromEntries(
      creditModes.map((m) => [`cmode_${m}`, d.credits_modes?.[m] ?? 0]),
    ),
    ...Object.fromEntries(
      prevModes.map((m) => [`pmode_${m}`, d.previous_modes?.[m] ?? 0]),
    ),
  }));
  const keys = [
    ...(on("CREDIT") ? ["credit_issued"] : []),
    ...(on("SALE") ? ["pending_issued"] : []),
    ...(on("CREDIT") ? ["credits_paid"] : []),
    ...(on("SALE") ? ["pending_paid"] : []),
    "debts_paid",
    "still_owed",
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
        title="Daily credits & debts"
        sub="Follow the +'s: Credits paid + Pending receipts paid = Total debts paid. An eye in a header unhides that figure's split — under Credit sales / Pending issued the paid/part-paid/unpaid slices, under the collected columns the channel split. Still owed is the unpaid balance the day's issued receipts carried at the window's end."
        tone="from-amber-600 to-orange-600"
      >
        <RawTable
          minWidth="64rem"
          empty="No credit or pending activity in this range."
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
            ...(on("CREDIT")
              ? [
                  {
                    key: "credit_issued",
                    label: eyeBtn(
                      "Credit sales",
                      creditSplit,
                      setCreditSplit,
                    ),
                    right: true,
                    to: byDay((d) => drill.receipts(d, "&kind=CREDIT")),
                    render: (r) => (
                      <>
                        <span
                          className={
                            r._key === "total" ? "font-bold" : undefined
                          }
                        >
                          {fmtNum(r.credit_issued ?? 0)}
                        </span>
                        {creditSplit &&
                          subSplit(r, [
                            ["Paid", r.credit_paid, CLS_COLLECTED],
                            ["Part-paid", r.credit_partial, CLS_PARTIAL],
                            ["Unpaid", r.credit_unpaid, CLS_UNPAID],
                          ])}
                      </>
                    ),
                  },
                  {
                    key: "credits_paid",
                    label: eyeBtn(
                      "Credits paid",
                      collSplit,
                      setCollSplit,
                    ),
                    right: true,
                    className: CLS_COLLECTED,
                    to: byDay(drill.report),
                    render: numChan(
                      "credits_paid",
                      "cmode",
                      creditModes,
                      collSplit,
                    ),
                  },
                ]
              : []),
            ...(on("SALE")
              ? [
                  {
                    key: "pending_issued",
                    label: eyeBtn(
                      "Pending issued",
                      pendSplit,
                      setPendSplit,
                    ),
                    right: true,
                    className: CLS_UNPAID,
                    to: byDay((d) => drill.receipts(d, "&kind=SALE")),
                    render: (r) => (
                      <>
                        <span
                          className={
                            r._key === "total" ? "font-bold" : undefined
                          }
                        >
                          {fmtNum(r.pending_issued ?? 0)}
                        </span>
                        {pendSplit &&
                          subSplit(r, [
                            ["Unpaid", r.pending, CLS_UNPAID],
                            [
                              "Part-paid owed",
                              r.partial_due,
                              CLS_PARTIAL,
                            ],
                          ])}
                      </>
                    ),
                  },
                  {
                    key: "pending_paid",
                    label: eyeBtn(
                      "Pending receipts paid",
                      prevSplit,
                      setPrevSplit,
                    ),
                    right: true,
                    className: CLS_COLLECTED,
                    to: byDay(drill.report),
                    render: numChan(
                      "pending_paid",
                      "pmode",
                      prevModes,
                      prevSplit,
                    ),
                  },
                ]
              : []),
            {
              key: "debts_paid",
              label: "Total debts paid",
              right: true,
              className: CLS_TOTAL,
              to: byDay(drill.report),
              render: num("debts_paid"),
            },
            {
              key: "still_owed",
              label: "Still owed",
              right: true,
              className: CLS_UNPAID,
              to: byDay(drill.receipts),
              render: num("still_owed"),
            },
          ]}
          rows={[...flat, ...(days.length ? [sum] : [])]}
        />
      </Panel>
      <SessionDebts sessions={credits?.sessions} kinds={kinds} />
    </>
  );
}

export default function AnalyticsCredits() {
  const { user } = useAuth();
  const selfOnly = user?.role === "BRANCH_EMPLOYEE";

  return (
    <AnalyticsShell
      icon={CreditCard}
      title="Credits"
      blurb={
        selfOnly
          ? "Credit sales and pending receipts you've served, and the debt money collected against them."
          : "Credit sales and pending receipts issued per day, and the debt money collected against them — per day and per till session."
      }
      tone="from-amber-600 to-orange-600 shadow-amber-600/25"
      visual={(d, drill) => (
        <CreditsVisual
          sales={d.sales}
          revenue={d.revenue}
          credits={d.credits}
          drill={drill}
          kinds={d.kinds}
        />
      )}
      raw={(d, drill) => (
        <CreditsRaw
          sales={d.sales}
          revenue={d.revenue}
          credits={d.credits}
          drill={drill}
          kinds={d.kinds}
        />
      )}
    />
  );
}
