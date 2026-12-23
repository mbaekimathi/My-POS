import { ChevronRight, CreditCard, Search } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import DashboardLayout from "../components/DashboardLayout";
import DateFilter from "../components/DateFilter";
import { useDateRange, withRange } from "../lib/dateRange";
import PageHero from "../components/PageHero";
import { Badge, Card, ErrorState, Spinner } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { accountsNav } from "../lib/accountsNav";
import { api, roleBase } from "../lib/api";

const fmtNum = (v) =>
  Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 });

const fmtD = (v) =>
  new Date(v).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

const inputCls =
  "rounded-xl border border-slate-200 bg-white py-2 pl-9 pr-3.5 text-sm text-slate-900 shadow-sm transition-all hover:border-slate-300 focus:border-indigo-500 focus:outline-none focus:ring-4 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:hover:border-white/20 dark:focus:border-indigo-400";

const FILTERS = [
  { key: "outstanding", label: "Outstanding" },
  { key: "all", label: "All credit accounts" },
];

export default function AccountsCredits() {
  const { user } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const base = roleBase(user);
  const nav = accountsNav(base);

  const [receipts, setReceipts] = useState([]);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState("outstanding");
  const { range, onRange } = useDateRange();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = withRange(range).toString();
      // `summary=1` — slim rows carrying every field this page groups
      // by; the endpoint caps a page at 300 rows and answers
      // `has_more`, so page through `offset` for the full set.
      let all = [];
      let offset = 0;
      for (;;) {
        const data = await api(
          `/receipts/?kind=CREDIT&summary=1&offset=${offset}${
            qs ? `&${qs}` : ""
          }`
        );
        const rows = data.rows ?? [];
        all = all.concat(rows);
        if (!data.has_more || rows.length === 0) break;
        offset += rows.length;
      }
      setReceipts(all);
      setLoadError(null);
    } catch (err) {
      setLoadError(err.message);
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [range, toast]);

  useEffect(() => {
    load();
  }, [load]);

  const accounts = useMemo(() => {
    const map = new Map();
    for (const r of receipts) {
      if (r.client == null) continue;
      const g =
        map.get(r.client) ?? {
          id: r.client,
          name: r.client_name,
          phone: r.client_phone,
          receipts: 0,
          total: 0,
          paid: 0,
          last: null,
        };
      if (!r.is_cancelled) {
        g.receipts += 1;
        g.total += Number(r.total);
        g.paid += Number(r.amount_paid);
      }
      if (!g.last || r.created_at > g.last) g.last = r.created_at;
      map.set(r.client, g);
    }
    return [...map.values()].sort((a, b) => {
      const balDiff = b.total - b.paid - (a.total - a.paid);
      return balDiff !== 0 ? balDiff : a.name.localeCompare(b.name);
    });
  }, [receipts]);

  const needle = q.trim().toLowerCase();
  const visible = accounts.filter((a) => {
    const balance = a.total - a.paid;
    if (filter === "outstanding" && balance <= 0) return false;
    if (
      needle &&
      !a.name.toLowerCase().includes(needle) &&
      !(a.phone ?? "").includes(needle)
    )
      return false;
    return true;
  });

  const outstandingTotal = accounts.reduce(
    (s, a) => s + Math.max(a.total - a.paid, 0),
    0
  );

  return (
    <DashboardLayout nav={nav} title="Credits">
      <div className="mx-auto max-w-6xl">
        <PageHero
          icon={CreditCard}
          tone="emerald"
          title="Credits"
          sub="Clients buying on credit — click one to open their portal."
        >
          <div className="relative w-full sm:w-auto">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search name or phone…"
              className={`${inputCls} w-full`}
              aria-label="Search credit accounts"
            />
          </div>
        </PageHero>

        <DateFilter onChange={onRange} className="mb-4" />

        <div className="mb-6 flex flex-wrap items-center gap-1.5">
          {FILTERS.map((f) => {
            const active = filter === f.key;
            return (
              <button
                key={f.key}
                type="button"
                onClick={() => setFilter(f.key)}
                className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-bold transition-all ${
                  active
                    ? "bg-gradient-to-b from-emerald-600 to-teal-600 text-white shadow-md shadow-emerald-600/25"
                    : "bg-slate-100 text-slate-500 hover:bg-slate-200 dark:bg-white/5 dark:text-slate-400 dark:hover:bg-white/10"
                }`}
              >
                {f.label}
              </button>
            );
          })}
          {outstandingTotal > 0 && (
            <Badge tone="amber" className="ml-auto">
              Outstanding {fmtNum(outstandingTotal)}
            </Badge>
          )}
        </div>

        {loading ? (
          <div className="flex justify-center py-16">
            <Spinner />
          </div>
        ) : loadError && receipts.length === 0 ? (
          <Card>
            <ErrorState message={loadError} onRetry={load} />
          </Card>
        ) : visible.length === 0 ? (
          <Card className="flex flex-col items-center gap-2 px-6 py-16 text-center">
            <CreditCard className="h-10 w-10 text-slate-300 dark:text-slate-600" />
            <p className="text-sm font-medium text-slate-500 dark:text-slate-400">
              {needle
                ? "No credit accounts match your search."
                : filter === "outstanding"
                  ? "No outstanding credit balances."
                  : "No credit accounts yet."}
            </p>
          </Card>
        ) : (
          <Card className="overflow-hidden p-0">
            {/* Mobile: compact cards — fits the screen, no sideways scroll */}
            <ul className="divide-y divide-slate-100 sm:hidden dark:divide-white/5">
              {visible.map((a) => {
                const balance = a.total - a.paid;
                return (
                  <li
                    key={a.id}
                    onClick={() => navigate(`${base}/accounts/clients/${a.id}`)}
                    className="cursor-pointer px-4 py-3.5 transition-colors hover:bg-indigo-50/60 dark:hover:bg-indigo-500/5"
                  >
                    <div className="flex items-center gap-3">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold">
                          {a.name}
                        </p>
                        <p className="truncate text-xs text-slate-400">
                          {a.phone || "—"}
                        </p>
                      </div>
                      <div className="shrink-0 text-right">
                        <p
                          className={`text-sm font-bold tabular-nums ${
                            balance > 0
                              ? "text-amber-600 dark:text-amber-400"
                              : "text-slate-400"
                          }`}
                        >
                          {fmtNum(Math.max(balance, 0))}
                        </p>
                        <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                          balance
                        </p>
                      </div>
                      <ChevronRight className="h-4 w-4 shrink-0 text-slate-300 dark:text-slate-600" />
                    </div>
                    <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-slate-400">
                      <span>{a.receipts} receipts</span>
                      <span>credit {fmtNum(a.total)}</span>
                      <span className="text-emerald-600 dark:text-emerald-400">
                        paid {fmtNum(a.paid)}
                      </span>
                      {a.last && <span>last {fmtD(a.last)}</span>}
                    </div>
                  </li>
                );
              })}
            </ul>

            {/* Tablet / desktop: table */}
            <div className="hidden overflow-x-auto scroll-slim sm:block">
              <table className="w-full min-w-[50rem] text-sm">
                <thead>
                  <tr className="border-b border-slate-200/80 bg-slate-50/60 text-left text-[10px] font-bold uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                    <th className="px-5 py-3">Client</th>
                    <th className="px-4 py-3 text-right">Credit receipts</th>
                    <th className="px-4 py-3 text-right">Total credit</th>
                    <th className="px-4 py-3 text-right">Paid</th>
                    <th className="px-4 py-3 text-right">Balance</th>
                    <th className="px-5 py-3 text-right">Last activity</th>
                    <th className="w-8 px-3 py-3" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                  {visible.map((a) => {
                    const balance = a.total - a.paid;
                    return (
                      <tr
                        key={a.id}
                        onClick={() =>
                          navigate(`${base}/accounts/clients/${a.id}`)
                        }
                        className="cursor-pointer transition-colors hover:bg-indigo-50/60 dark:hover:bg-indigo-500/5"
                      >
                        <td className="px-5 py-3.5">
                          <p className="font-semibold">{a.name}</p>
                          <p className="text-xs text-slate-400">
                            {a.phone || "—"}
                          </p>
                        </td>
                        <td className="px-4 py-3.5 text-right tabular-nums">
                          {a.receipts}
                        </td>
                        <td className="px-4 py-3.5 text-right tabular-nums">
                          {fmtNum(a.total)}
                        </td>
                        <td className="px-4 py-3.5 text-right tabular-nums text-emerald-600 dark:text-emerald-400">
                          {fmtNum(a.paid)}
                        </td>
                        <td
                          className={`px-4 py-3.5 text-right font-semibold tabular-nums ${
                            balance > 0
                              ? "text-amber-600 dark:text-amber-400"
                              : "text-slate-400"
                          }`}
                        >
                          {fmtNum(Math.max(balance, 0))}
                        </td>
                        <td className="whitespace-nowrap px-5 py-3.5 text-right tabular-nums text-slate-500 dark:text-slate-400">
                          {a.last ? fmtD(a.last) : "—"}
                        </td>
                        <td className="px-3 py-3.5 text-slate-300 dark:text-slate-600">
                          <ChevronRight className="h-4 w-4" />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>
        )}
      </div>
    </DashboardLayout>
  );
}
