import { ChevronRight, Search, Users } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import DashboardLayout from "../components/DashboardLayout";
import DateFilter from "../components/DateFilter";
import { useDateRange, withRange } from "../lib/dateRange";
import { Card, ErrorState, Spinner } from "../components/ui";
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

export default function AccountsClients() {
  const { user } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const base = roleBase(user);
  const nav = accountsNav(base);

  const [clients, setClients] = useState([]);
  const [q, setQ] = useState("");
  const { range, onRange } = useDateRange();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = withRange(range).toString();
      setClients(await api(`/clients/?all=1${qs ? `&${qs}` : ""}`));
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

  const needle = q.trim().toLowerCase();
  const visible = needle
    ? clients.filter(
        (c) =>
          c.name.toLowerCase().includes(needle) ||
          c.phone.toLowerCase().includes(needle)
      )
    : clients;

  return (
    <DashboardLayout nav={nav} title="Clients">
      <div className="mx-auto max-w-6xl">
        <div className="mb-6 flex flex-wrap items-start gap-3.5">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-600 to-violet-600 text-white shadow-md shadow-indigo-600/25">
            <Users className="h-5.5 w-5.5" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="font-display text-xl font-bold sm:text-2xl">
              Clients
            </h2>
            <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
              Every client account — click one to open their portal.
            </p>
          </div>
          <div className="relative w-full sm:w-auto">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search name or phone…"
              className={`${inputCls} w-full`}
              aria-label="Search clients"
            />
          </div>
        </div>

        <DateFilter onChange={onRange} className="mb-6" />

        {loading ? (
          <div className="flex justify-center py-16">
            <Spinner />
          </div>
        ) : loadError && clients.length === 0 ? (
          <Card>
            <ErrorState message={loadError} onRetry={load} />
          </Card>
        ) : visible.length === 0 ? (
          <Card className="flex flex-col items-center gap-2 px-6 py-16 text-center">
            <Users className="h-10 w-10 text-slate-300 dark:text-slate-600" />
            <p className="text-sm font-medium text-slate-500 dark:text-slate-400">
              {needle ? "No clients match your search." : "No clients yet."}
            </p>
          </Card>
        ) : (
          <Card className="overflow-hidden p-0">
            {/* Mobile: compact cards — fits the screen, no sideways scroll */}
            <ul className="divide-y divide-slate-100 sm:hidden dark:divide-white/5">
              {visible.map((c) => (
                <li
                  key={c.id}
                  onClick={() => navigate(`${base}/accounts/clients/${c.id}`)}
                  className="cursor-pointer px-4 py-3.5 transition-colors hover:bg-indigo-50/60 dark:hover:bg-indigo-500/5"
                >
                  <div className="flex items-center gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold">
                        {c.name}
                      </p>
                      <p className="truncate text-xs text-slate-400">
                        {c.phone}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p
                        className={`text-sm font-bold tabular-nums ${
                          Number(c.balance) > 0
                            ? "text-amber-600 dark:text-amber-400"
                            : "text-slate-400"
                        }`}
                      >
                        {fmtNum(c.balance)}
                      </p>
                      <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                        balance
                      </p>
                    </div>
                    <ChevronRight className="h-4 w-4 shrink-0 text-slate-300 dark:text-slate-600" />
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-slate-400">
                    <span>{c.receipts} receipts</span>
                    <span>billed {fmtNum(c.billed)}</span>
                    <span className="text-emerald-600 dark:text-emerald-400">
                      paid {fmtNum(c.paid)}
                    </span>
                    <span className="text-violet-600 dark:text-violet-400">
                      prepaid {fmtNum(c.prepaid)}
                    </span>
                    <span>since {fmtD(c.created_at)}</span>
                  </div>
                </li>
              ))}
            </ul>

            {/* Tablet / desktop: table */}
            <div className="hidden overflow-x-auto scroll-slim sm:block">
              <table className="w-full min-w-[50rem] text-sm">
                <thead>
                  <tr className="border-b border-slate-200/80 bg-slate-50/60 text-left text-[10px] font-bold uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                    <th className="px-5 py-3">Client</th>
                    <th className="px-4 py-3 text-right">Receipts</th>
                    <th className="px-4 py-3 text-right">Billed</th>
                    <th className="px-4 py-3 text-right">Paid</th>
                    <th className="px-4 py-3 text-right">Balance</th>
                    <th className="px-4 py-3 text-right">Prepaid</th>
                    <th className="px-5 py-3 text-right">Since</th>
                    <th className="w-8 px-3 py-3" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                  {visible.map((c) => (
                    <tr
                      key={c.id}
                      onClick={() =>
                        navigate(`${base}/accounts/clients/${c.id}`)
                      }
                      className="cursor-pointer transition-colors hover:bg-indigo-50/60 dark:hover:bg-indigo-500/5"
                    >
                      <td className="px-5 py-3.5">
                        <p className="font-semibold">{c.name}</p>
                        <p className="text-xs text-slate-400">{c.phone}</p>
                      </td>
                      <td className="px-4 py-3.5 text-right tabular-nums">
                        {c.receipts}
                      </td>
                      <td className="px-4 py-3.5 text-right tabular-nums">
                        {fmtNum(c.billed)}
                      </td>
                      <td className="px-4 py-3.5 text-right tabular-nums text-emerald-600 dark:text-emerald-400">
                        {fmtNum(c.paid)}
                      </td>
                      <td
                        className={`px-4 py-3.5 text-right font-semibold tabular-nums ${
                          Number(c.balance) > 0
                            ? "text-amber-600 dark:text-amber-400"
                            : "text-slate-400"
                        }`}
                      >
                        {fmtNum(c.balance)}
                      </td>
                      <td className="px-4 py-3.5 text-right tabular-nums text-violet-600 dark:text-violet-400">
                        {fmtNum(c.prepaid)}
                      </td>
                      <td className="whitespace-nowrap px-5 py-3.5 text-right tabular-nums text-slate-500 dark:text-slate-400">
                        {fmtD(c.created_at)}
                      </td>
                      <td className="px-3 py-3.5 text-slate-300 dark:text-slate-600">
                        <ChevronRight className="h-4 w-4" />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )}
      </div>
    </DashboardLayout>
  );
}
