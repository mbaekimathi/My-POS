import {
  ArrowUpFromLine,
  Gift,
  HandCoins,
  Package,
  Search,
  Wallet,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import DashboardLayout from "../components/DashboardLayout";
import DateFilter from "../components/DateFilter";
import KraViewToggle from "../components/KraViewToggle";
import PageHero from "../components/PageHero";
import { SampleBanner } from "../components/SampleReport";
import { Badge, Card, ErrorState, Spinner, StatCard } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { api } from "../lib/api";
import { useBranchPick } from "../lib/branchPick";
import {
  KRA_FILTER_KEY,
  todayRange,
  useDateRange,
  withRange,
} from "../lib/dateRange";
import { useKraSample, useKraView } from "../lib/kraView";
import { kraNav } from "../lib/kraNav";
import { PAYMENT_METHOD_MODES } from "../lib/posSettings";

const MODE_LABELS = Object.fromEntries(PAYMENT_METHOD_MODES);

const fmtNum = (v) =>
  Number(v).toLocaleString(undefined, { maximumFractionDigits: 6 });

const fmtD = (v) =>
  new Date(v).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

const STATUS_TONES = {
  PENDING: "slate",
  PARTIAL: "amber",
  CONFIRMED: "emerald",
};

const inputCls =
  "rounded-xl border border-slate-200 bg-white py-2 pl-9 pr-3.5 text-sm text-slate-900 shadow-sm transition-all hover:border-slate-300 focus:border-indigo-500 focus:outline-none focus:ring-4 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:hover:border-white/20 dark:focus:border-indigo-400";

const selectCls =
  "rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm text-slate-900 shadow-sm transition-all hover:border-slate-300 focus:border-indigo-500 focus:outline-none focus:ring-4 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:hover:border-white/20 dark:focus:border-indigo-400";

const Th = ({ children, right = false, className = "" }) => (
  <th
    className={`px-4 py-3 ${right ? "text-right" : "text-left"} ${className}`}
  >
    {children}
  </th>
);

const headRowCls =
  "border-b border-slate-200/80 bg-slate-50/60 text-[10px] font-bold uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]";

function SectionCard({ icon: Icon, title, count, total, children }) {
  return (
    <Card className="overflow-hidden p-0">
      <div className="flex items-center justify-between gap-3 border-b border-slate-200/80 px-5 py-4 dark:border-white/5">
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-100 text-slate-500 dark:bg-white/5 dark:text-slate-400">
            <Icon className="h-4 w-4" />
          </span>
          <h3 className="font-display font-semibold">{title}</h3>
          <Badge tone="slate">{count}</Badge>
        </div>
        <p className="text-sm font-bold tabular-nums">
          KES {fmtNum(total)}
        </p>
      </div>
      <div className="overflow-x-auto scroll-slim">{children}</div>
    </Card>
  );
}

function EmptyRow({ cols }) {
  return (
    <tr>
      <td
        colSpan={cols}
        className="px-5 py-10 text-center text-sm text-slate-400"
      >
        Nothing recorded in this period.
      </td>
    </tr>
  );
}

export default function KraExpenses() {
  const { user } = useAuth();
  const toast = useToast();
  const nav = kraNav(user);

  const [data, setData] = useState({
    expenses: [],
    purchases: [],
    credits: [],
    gifts: [],
  });
  const [branches, setBranches] = useState([]);
  const [q, setQ] = useState("");
  const [branch, setBranch] = useBranchPick(user);
  const { range, onRange } = useDateRange(todayRange());
  const { view, selectView } = useKraView();
  const {
    data: sample,
    loading: sampleLoading,
    error: sampleError,
    reload: loadSample,
  } = useKraSample(range, { branch, enabled: view === "sample" });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = withRange(range);
      if (branch) params.set("branch", branch);
      const qs = params.toString();
      setData(await api(`/expenses/overview/${qs ? `?${qs}` : ""}`));
      setLoadError(null);
    } catch (err) {
      setLoadError(err.message);
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [branch, range, toast]);

  useEffect(() => {
    api("/branches/")
      .then(setBranches)
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (view === "actual") load();
  }, [view, load]);

  const needle = q.trim().toLowerCase();
  const match = (fields) =>
    !needle ||
    fields.some((f) => (f ?? "").toString().toLowerCase().includes(needle));

  // Generated view — the sampled records carry the same serializer
  // rows the overview endpoint returns (purchase / expense / receipt),
  // so the same sections render in both modes.
  const sampleCats = Object.fromEntries(
    (sample?.categories ?? []).map((c) => [c.key, c])
  );
  const catRows = (key) => sampleCats[key]?.rows ?? [];
  const source =
    view === "sample"
      ? {
          purchases: catRows("stock")
            .map((r) => r.purchase)
            .filter(Boolean),
          expenses: catRows("expenses")
            .map((r) => r.expense)
            .filter(Boolean),
          credits: catRows("sales")
            .filter((r) => r.kind === "CREDIT")
            .map((r) => r.receipt)
            .filter(Boolean),
          gifts: catRows("gifts")
            .map((r) => r.receipt)
            .filter(Boolean),
        }
      : data;

  const purchases = source.purchases.filter((m) =>
    match([m.item_name, m.supplier_name, m.reason, m.created_by_name])
  );
  const expenses = source.expenses.filter((e) =>
    match([
      e.supplier_name,
      e.description,
      e.branch_name,
      e.created_by_name,
    ])
  );
  const credits = source.credits.filter((s) =>
    match([s.receipt_no, s.client_name, s.client_phone, s.branch_name,
           s.served_by_name])
  );
  const gifts = source.gifts.filter((s) =>
    match([s.receipt_no, s.client_name, s.client_phone, s.branch_name,
           s.served_by_name])
  );

  const sum = (rows, key) =>
    rows.reduce((s, r) => s + Number(r[key] ?? r.total ?? 0), 0);

  const totals = useMemo(
    () => ({
      purchases: sum(purchases, "amount"),
      expenses: sum(expenses, "amount"),
      credits: credits.reduce((s, r) => s + Number(r.total || 0), 0),
      creditBalance: credits.reduce(
        (s, r) => s + Number(r.balance || 0),
        0
      ),
      gifts: gifts.reduce((s, r) => s + Number(r.total || 0), 0),
    }),
    [purchases, expenses, credits, gifts]
  );

  return (
    <DashboardLayout nav={nav} title="Expenses">
      <div className="mx-auto max-w-6xl">
        <PageHero
          icon={Wallet}
          tone="emerald"
          title="Expenses"
          sub={
            view === "sample"
              ? "Generated expenses for the period — sample data, not part of the books."
              : "Stock purchases, expenses, credits and gifts in the selected period."
          }
        >
          <div className="relative w-full sm:w-auto">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search supplier, client, item, receipt…"
              className={`${inputCls} w-full`}
              aria-label="Search expenses"
            />
          </div>
          <select
            value={branch}
            onChange={(e) => setBranch(e.target.value)}
            className={`${selectCls} w-full sm:w-auto`}
            aria-label="Filter by branch"
          >
            <option value="">All branches</option>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name} — {b.location}
              </option>
            ))}
          </select>
        </PageHero>

        <div className="mb-6 flex flex-wrap items-center gap-3">
          <DateFilter
            onChange={onRange}
            defaultMode="day"
            persistKey={KRA_FILTER_KEY}
          />
          <div className="ml-auto">
            <KraViewToggle view={view} onChange={selectView} />
          </div>
        </div>

        {view === "sample" && <SampleBanner />}

        <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard
            icon={Package}
            label="Stock purchases"
            value={fmtNum(totals.purchases)}
            sub={`${purchases.length} stock-ins`}
            tone="indigo"
          />
          <StatCard
            icon={ArrowUpFromLine}
            label="Expenses"
            value={fmtNum(totals.expenses)}
            sub={`${expenses.length} entries`}
            tone="amber"
          />
          <StatCard
            icon={HandCoins}
            label="Credits issued"
            value={fmtNum(totals.credits)}
            sub={`KES ${fmtNum(totals.creditBalance)} outstanding`}
            tone="rose"
          />
          <StatCard
            icon={Gift}
            label="Gifts given"
            value={fmtNum(totals.gifts)}
            sub={`${gifts.length} receipts`}
            tone="emerald"
          />
        </div>

        {(view === "sample" ? sampleLoading && !sample : loading) ? (
          <div className="flex justify-center py-16">
            <Spinner />
          </div>
        ) : (view === "sample" ? sampleError && !sample : loadError) ? (
          <Card>
            <ErrorState
              message={view === "sample" ? sampleError : loadError}
              onRetry={view === "sample" ? loadSample : load}
            />
          </Card>
        ) : (
          <div className="space-y-5">
            {/* ---- Stock purchases ---- */}
            <SectionCard
              icon={Package}
              title="Stock purchases"
              count={purchases.length}
              total={totals.purchases}
            >
              <table className="w-full min-w-[56rem] text-sm">
                <thead>
                  <tr className={headRowCls}>
                    <Th className="px-5">Item</Th>
                    <Th>Supplier</Th>
                    <Th right>Qty</Th>
                    <Th right>Cost</Th>
                    <Th>Paid</Th>
                    <Th>Recorded by</Th>
                    <Th right>Amount</Th>
                    <Th right className="px-5">Date</Th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                  {purchases.map((m) => (
                    <tr
                      key={m.id}
                      className="transition-colors hover:bg-indigo-50/60 dark:hover:bg-indigo-500/5"
                    >
                      <td className="px-5 py-3">
                        <p className="font-semibold">{m.item_name}</p>
                        <p className="text-xs capitalize text-slate-400">
                          {(m.section || "").toLowerCase()}
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        {m.supplier_name || "—"}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        {fmtNum(m.qty)} {m.unit_of_measure || ""}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums text-slate-500 dark:text-slate-400">
                        {m.buying_price != null
                          ? fmtNum(m.buying_price)
                          : "—"}
                      </td>
                      <td className="px-4 py-3">
                        {m.paid == null ? (
                          <span className="text-slate-400">—</span>
                        ) : (
                          <Badge tone={m.paid ? "emerald" : "amber"}>
                            {m.paid ? "Paid" : "Unpaid"}
                          </Badge>
                        )}
                      </td>
                      <td className="px-4 py-3 text-slate-500 dark:text-slate-400">
                        {m.created_by_name || "—"}
                      </td>
                      <td className="px-4 py-3 text-right font-semibold tabular-nums text-rose-600 dark:text-rose-400">
                        {fmtNum(m.amount)}
                      </td>
                      <td className="whitespace-nowrap px-5 py-3 text-right tabular-nums text-slate-500 dark:text-slate-400">
                        {fmtD(m.created_at)}
                      </td>
                    </tr>
                  ))}
                  {purchases.length === 0 && <EmptyRow cols={8} />}
                </tbody>
              </table>
            </SectionCard>

            {/* ---- Expenses ---- */}
            <SectionCard
              icon={Wallet}
              title="Expenses"
              count={expenses.length}
              total={totals.expenses}
            >
              <table className="w-full min-w-[56rem] text-sm">
                <thead>
                  <tr className={headRowCls}>
                    <Th className="px-5">Supplier</Th>
                    <Th>Description</Th>
                    <Th>Branch</Th>
                    <Th>Mode</Th>
                    <Th>Recorded by</Th>
                    <Th right>Amount</Th>
                    <Th right className="px-5">Date</Th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                  {expenses.map((e) => (
                    <tr
                      key={e.id}
                      className="transition-colors hover:bg-indigo-50/60 dark:hover:bg-indigo-500/5"
                    >
                      <td className="px-5 py-3">
                        <p className="font-semibold">{e.supplier_name}</p>
                        <p className="text-xs text-slate-400">
                          {e.supplier_contact || "No contact"}
                        </p>
                      </td>
                      <td className="max-w-56 truncate px-4 py-3 text-slate-500 dark:text-slate-400">
                        {e.description || "—"}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        {e.branch_name || "General"}
                      </td>
                      <td className="px-4 py-3">
                        <Badge tone="slate">
                          {MODE_LABELS[e.mode] ?? e.mode}
                        </Badge>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-slate-500 dark:text-slate-400">
                        {e.created_by_name || "—"}
                      </td>
                      <td className="px-4 py-3 text-right font-semibold tabular-nums text-rose-600 dark:text-rose-400">
                        {fmtNum(e.amount)}
                      </td>
                      <td className="whitespace-nowrap px-5 py-3 text-right tabular-nums text-slate-500 dark:text-slate-400">
                        {fmtD(e.created_at)}
                      </td>
                    </tr>
                  ))}
                  {expenses.length === 0 && <EmptyRow cols={7} />}
                </tbody>
              </table>
            </SectionCard>

            {/* ---- Credits ---- */}
            <SectionCard
              icon={HandCoins}
              title="Credit sales"
              count={credits.length}
              total={totals.credits}
            >
              <table className="w-full min-w-[56rem] text-sm">
                <thead>
                  <tr className={headRowCls}>
                    <Th className="px-5">Receipt</Th>
                    <Th>Client</Th>
                    <Th>Branch</Th>
                    <Th>Served by</Th>
                    <Th right>Total</Th>
                    <Th right>Paid</Th>
                    <Th right>Balance</Th>
                    <Th>Status</Th>
                    <Th right className="px-5">Date</Th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                  {credits.map((s) => (
                    <tr
                      key={s.id}
                      className="transition-colors hover:bg-indigo-50/60 dark:hover:bg-indigo-500/5"
                    >
                      <td className="px-5 py-3 font-mono text-xs font-semibold">
                        {s.receipt_no}
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-semibold">
                          {s.client_name || "Walk-in"}
                        </p>
                        <p className="text-xs text-slate-400">
                          {s.client_phone || "—"}
                        </p>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        {s.branch_name}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-slate-500 dark:text-slate-400">
                        {s.served_by_name || "—"}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        {fmtNum(s.total)}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums text-slate-500 dark:text-slate-400">
                        {fmtNum(s.amount_paid)}
                      </td>
                      <td className="px-4 py-3 text-right font-semibold tabular-nums text-rose-600 dark:text-rose-400">
                        {fmtNum(s.balance)}
                      </td>
                      <td className="px-4 py-3">
                        <Badge
                          tone={
                            s.is_cancelled
                              ? "rose"
                              : STATUS_TONES[s.payment_status] ?? "slate"
                          }
                        >
                          {s.is_cancelled
                            ? "Cancelled"
                            : s.payment_status}
                        </Badge>
                      </td>
                      <td className="whitespace-nowrap px-5 py-3 text-right tabular-nums text-slate-500 dark:text-slate-400">
                        {fmtD(s.created_at)}
                      </td>
                    </tr>
                  ))}
                  {credits.length === 0 && <EmptyRow cols={9} />}
                </tbody>
              </table>
            </SectionCard>

            {/* ---- Gifts ---- */}
            <SectionCard
              icon={Gift}
              title="Gifts"
              count={gifts.length}
              total={totals.gifts}
            >
              <table className="w-full min-w-[48rem] text-sm">
                <thead>
                  <tr className={headRowCls}>
                    <Th className="px-5">Receipt</Th>
                    <Th>Client</Th>
                    <Th>Branch</Th>
                    <Th>Served by</Th>
                    <Th>Status</Th>
                    <Th right>Value</Th>
                    <Th right className="px-5">Date</Th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                  {gifts.map((s) => (
                    <tr
                      key={s.id}
                      className="transition-colors hover:bg-indigo-50/60 dark:hover:bg-indigo-500/5"
                    >
                      <td className="px-5 py-3 font-mono text-xs font-semibold">
                        {s.receipt_no}
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-semibold">
                          {s.client_name || "Walk-in"}
                        </p>
                        <p className="text-xs text-slate-400">
                          {s.client_phone || "—"}
                        </p>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        {s.branch_name}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-slate-500 dark:text-slate-400">
                        {s.served_by_name || "—"}
                      </td>
                      <td className="px-4 py-3">
                        <Badge tone={s.is_cancelled ? "rose" : "emerald"}>
                          {s.is_cancelled ? "Cancelled" : "Given"}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 text-right font-semibold tabular-nums text-rose-600 dark:text-rose-400">
                        {fmtNum(s.total)}
                      </td>
                      <td className="whitespace-nowrap px-5 py-3 text-right tabular-nums text-slate-500 dark:text-slate-400">
                        {fmtD(s.created_at)}
                      </td>
                    </tr>
                  ))}
                  {gifts.length === 0 && <EmptyRow cols={7} />}
                </tbody>
              </table>
            </SectionCard>
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}
