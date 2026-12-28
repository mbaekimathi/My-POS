import {
  CalendarClock,
  Pencil,
  Plus,
  Search,
  Trash2,
  Wallet,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import DashboardLayout from "../components/DashboardLayout";
import DateFilter from "../components/DateFilter";
import ExpenseModal from "../components/ExpenseModal";
import FixedExpenseModal from "../components/FixedExpenseModal";
import PageHero from "../components/PageHero";
import {
  Badge,
  Button,
  Card,
  ErrorState,
  Spinner,
  StatCard,
} from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { accountsNav } from "../lib/accountsNav";
import { api, BRANCH_ROLES, roleBase } from "../lib/api";
import { useBranchPick } from "../lib/branchPick";
import { useDateRange, withRange } from "../lib/dateRange";
import {
  PAYMENT_METHOD_MODES,
  posSettingsOf,
  tillRequired,
} from "../lib/posSettings";

const MODE_LABELS = Object.fromEntries(PAYMENT_METHOD_MODES);

const fmtNum = (v) =>
  Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 });

const fmtD = (v) =>
  new Date(v).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

const ordinal = (d) =>
  `${d}${d === 1 || d === 21 || d === 31 ? "st" : d === 2 || d === 22 ? "nd" : d === 3 || d === 23 ? "rd" : "th"}`;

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

function SectionCard({ icon: Icon, title, count, total, action, children }) {
  return (
    <Card className="overflow-hidden p-0">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 px-5 py-4 dark:border-white/5">
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-100 text-slate-500 dark:bg-white/5 dark:text-slate-400">
            <Icon className="h-4 w-4" />
          </span>
          <h3 className="font-display font-semibold">{title}</h3>
          {count != null && <Badge tone="slate">{count}</Badge>}
        </div>
        <div className="flex items-center gap-3">
          {action}
          {total != null && (
            <p className="text-sm font-bold tabular-nums">
              KES {fmtNum(total)}
            </p>
          )}
        </div>
      </div>
      <div className="overflow-x-auto scroll-slim">{children}</div>
    </Card>
  );
}

function EmptyRow({ cols, children }) {
  return (
    <tr>
      <td
        colSpan={cols}
        className="px-5 py-10 text-center text-sm text-slate-400"
      >
        {children ?? "Nothing recorded in this period."}
      </td>
    </tr>
  );
}

export default function AccountsExpenses() {
  const { user } = useAuth();
  const toast = useToast();
  const base = roleBase(user);
  const nav = accountsNav(base);

  const [expenses, setExpenses] = useState([]);
  const [fixed, setFixed] = useState([]);
  const [openTills, setOpenTills] = useState([]);
  const [branches, setBranches] = useState([]);
  const [branch, setBranch] = useBranchPick(user);
  const { range, onRange } = useDateRange();
  const [q, setQ] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [expenseOpen, setExpenseOpen] = useState(false);
  const [fixedModal, setFixedModal] = useState(null); // {row?} | null
  const [deleting, setDeleting] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = withRange(range);
      if (branch) params.set("branch", branch);
      const fixedParams = new URLSearchParams();
      if (branch) fixedParams.set("branch", branch);
      const fixedQs = fixedParams.toString();
      const [expRows, fixedRows, tills] = await Promise.all([
        api(`/expenses/?${params.toString()}`),
        api(`/fixed-expenses/${fixedQs ? `?${fixedQs}` : ""}`),
        api("/till/sessions/?open=1"),
      ]);
      setExpenses(expRows);
      setFixed(fixedRows);
      setOpenTills(tills);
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
    load();
  }, [load]);

  const needle = q.trim().toLowerCase();
  const match = (fields) =>
    !needle ||
    fields.some((f) => (f ?? "").toString().toLowerCase().includes(needle));

  const expenseRows = expenses.filter((e) =>
    match([
      e.supplier_name,
      e.description,
      e.branch_name,
      e.created_by_name,
    ])
  );
  const fixedRows = fixed.filter((f) =>
    match([f.name, f.supplier_name, f.branch_name, f.note])
  );

  // A new expense can only leave through an open till — the picked
  // branch's till, or any open till when viewing all branches (the
  // modal picks the actual branch; the backend re-checks anyway). A
  // branch with till usage switched off never opens one.
  const openTill = openTills.find(
    (t) => String(t.branch ?? "") === (branch || "")
  );
  const selBranch = branches.find((b) => String(b.id) === branch);
  const tillOff = (b) => !tillRequired(posSettingsOf(b));
  const canRecord = branch
    ? !!openTill || tillOff(selBranch)
    : openTills.length > 0 || branches.some(tillOff);
  const tillHint = canRecord
    ? null
    : branch
      ? "This branch's till is closed — open it to record expenses."
      : "No till is open — open one to record expenses.";

  const dueSoon = useMemo(() => {
    const cutoff = new Date();
    cutoff.setHours(0, 0, 0, 0);
    cutoff.setDate(cutoff.getDate() + 7);
    return fixedRows.filter(
      (f) =>
        f.active &&
        f.next_due &&
        new Date(`${f.next_due}T00:00:00`) <= cutoff
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fixedRows]);

  const totals = useMemo(
    () => ({
      expenses: expenseRows.reduce((s, e) => s + Number(e.amount || 0), 0),
      fixedMonthly: fixedRows
        .filter((f) => f.active)
        .reduce((s, f) => s + Number(f.amount || 0), 0),
    }),
    [expenseRows, fixedRows]
  );

  const removeFixed = async (row) => {
    if (!window.confirm(`Remove the fixed expense "${row.name}"?`)) return;
    setDeleting(row.id);
    try {
      await api(`/fixed-expenses/${row.id}/`, { method: "DELETE" });
      toast.success("Fixed expense removed.");
      setFixed((rows) => rows.filter((r) => r.id !== row.id));
    } catch (err) {
      toast.error(err.message);
    } finally {
      setDeleting(null);
    }
  };

  return (
    <DashboardLayout nav={nav} title="Expenses">
      <div className="mx-auto max-w-6xl">
        <PageHero
          icon={Wallet}
          tone="amber"
          title="Expenses"
          sub="Register fixed expenses and their due dates, and record other expenses against the open till."
          badges={
            branch ? (
              <Badge
                tone={
                  openTill ? "emerald" : tillOff(selBranch) ? "slate" : "rose"
                }
              >
                {openTill
                  ? "Till open"
                  : tillOff(selBranch)
                    ? "Till off"
                    : "Till closed"}
              </Badge>
            ) : null
          }
        >
          <div className="relative w-full sm:w-auto">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search supplier, expense, branch…"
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
            {!BRANCH_ROLES.has(user?.role) && (
              <option value="">All branches</option>
            )}
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name} — {b.location}
              </option>
            ))}
          </select>
          <Button
            onClick={() => setExpenseOpen(true)}
            disabled={!canRecord}
            title={tillHint ?? undefined}
          >
            <Plus className="h-4 w-4" />
            Record expense
          </Button>
        </PageHero>

        {tillHint && (
          <p className="-mt-3 mb-4 text-sm font-medium text-rose-500">
            {tillHint}
          </p>
        )}

        <DateFilter onChange={onRange} className="mb-6" />

        <div className="mb-6 grid gap-4 sm:grid-cols-3">
          <StatCard
            icon={CalendarClock}
            label="Fixed per month"
            value={fmtNum(totals.fixedMonthly)}
            sub={`${fixedRows.filter((f) => f.active).length} active`}
            tone="indigo"
          />
          <StatCard
            icon={CalendarClock}
            label="Due soon"
            value={dueSoon.length}
            sub="within 7 days"
            tone="amber"
          />
          <StatCard
            icon={Wallet}
            label="Other expenses"
            value={fmtNum(totals.expenses)}
            sub={`${expenseRows.length} entries`}
            tone="rose"
          />
        </div>

        {loading ? (
          <div className="flex justify-center py-16">
            <Spinner />
          </div>
        ) : loadError ? (
          <Card>
            <ErrorState message={loadError} onRetry={load} />
          </Card>
        ) : (
          <div className="space-y-5">
            {/* ---- Fixed expenses (settings) ---- */}
            <SectionCard
              icon={CalendarClock}
              title="Fixed expenses"
              count={fixedRows.length}
              action={
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setFixedModal({ row: null })}
                >
                  <Plus className="h-4 w-4" />
                  Add fixed expense
                </Button>
              }
            >
              <table className="w-full min-w-[56rem] text-sm">
                <thead>
                  <tr className={headRowCls}>
                    <Th className="px-5">Expense</Th>
                    <Th>Payee</Th>
                    <Th>Branch</Th>
                    <Th>Due</Th>
                    <Th>Status</Th>
                    <Th right>Amount</Th>
                    <Th right className="px-5">
                      Actions
                    </Th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                  {fixedRows.map((f) => (
                    <tr
                      key={f.id}
                      className="transition-colors hover:bg-indigo-50/60 dark:hover:bg-indigo-500/5"
                    >
                      <td className="px-5 py-3">
                        <p className="font-semibold">{f.name}</p>
                        {f.note && (
                          <p className="max-w-56 truncate text-xs text-slate-400">
                            {f.note}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <p>{f.supplier_name || "—"}</p>
                        {f.supplier_contact && (
                          <p className="text-xs text-slate-400">
                            {f.supplier_contact}
                          </p>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        {f.branch_name || "General"}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        <p>{ordinal(f.due_day)} monthly</p>
                        <p className="text-xs text-slate-400">
                          Next {fmtD(`${f.next_due}T00:00:00`)}
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        <Badge tone={f.active ? "emerald" : "slate"}>
                          {f.active ? "Active" : "Paused"}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 text-right font-semibold tabular-nums">
                        {fmtNum(f.amount)}
                      </td>
                      <td className="whitespace-nowrap px-5 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => setFixedModal({ row: f })}
                          className="mr-1 rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-white/10"
                          title="Edit"
                          aria-label={`Edit ${f.name}`}
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => removeFixed(f)}
                          disabled={deleting === f.id}
                          className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50 dark:hover:bg-rose-500/10"
                          title="Delete"
                          aria-label={`Delete ${f.name}`}
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </td>
                    </tr>
                  ))}
                  {fixedRows.length === 0 && (
                    <EmptyRow cols={7}>
                      No fixed expenses registered — add rent, electricity,
                      water, fuel and other recurring costs.
                    </EmptyRow>
                  )}
                </tbody>
              </table>
            </SectionCard>

            {/* ---- Other expenses ---- */}
            <SectionCard
              icon={Wallet}
              title="Other expenses"
              count={expenseRows.length}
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
                    <Th right className="px-5">
                      Date
                    </Th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                  {expenseRows.map((e) => (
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
                  {expenseRows.length === 0 && <EmptyRow cols={7} />}
                </tbody>
              </table>
            </SectionCard>
          </div>
        )}
      </div>

      <ExpenseModal
        open={expenseOpen}
        onClose={() => setExpenseOpen(false)}
        onSaved={() => {
          toast.success("Expense recorded.");
          load();
        }}
        lockedBranch={branch ? Number(branch) : null}
      />
      <FixedExpenseModal
        open={fixedModal != null}
        onClose={() => setFixedModal(null)}
        onSaved={() => {
          toast.success(
            fixedModal?.row ? "Fixed expense updated." : "Fixed expense added."
          );
          load();
        }}
        initial={fixedModal?.row ?? null}
        lockedBranch={branch ? Number(branch) : null}
      />
    </DashboardLayout>
  );
}
