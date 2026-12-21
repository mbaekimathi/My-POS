import { ArrowLeftRight, ChevronRight, Search } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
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

export default function AccountsTraders() {
  const { user } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const base = roleBase(user);
  const nav = accountsNav(base);

  const [traders, setTraders] = useState([]);
  const [q, setQ] = useState("");
  const { range, onRange } = useDateRange();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = withRange(range).toString();
      setTraders(await api(`/trade-accounts/${qs ? `?${qs}` : ""}`));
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
    ? traders.filter(
        (t) =>
          t.name.toLowerCase().includes(needle) ||
          (t.contact ?? "").toLowerCase().includes(needle)
      )
    : traders;

  return (
    <DashboardLayout nav={nav} title="Traders">
      <div className="mx-auto max-w-6xl">
        <PageHero
          icon={ArrowLeftRight}
          tone="amber"
          title="Traders"
          sub="Every trader account — stock traded out to third parties. Click one to open their portal."
        >
          <div className="relative w-full sm:w-auto">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search name or phone…"
              className={`${inputCls} w-full`}
              aria-label="Search traders"
            />
          </div>
        </PageHero>

        <DateFilter onChange={onRange} className="mb-6" />

        {loading ? (
          <div className="flex justify-center py-16">
            <Spinner />
          </div>
        ) : loadError && traders.length === 0 ? (
          <Card>
            <ErrorState message={loadError} onRetry={load} />
          </Card>
        ) : visible.length === 0 ? (
          <Card className="flex flex-col items-center gap-2 px-6 py-16 text-center">
            <ArrowLeftRight className="h-10 w-10 text-slate-300 dark:text-slate-600" />
            <p className="text-sm font-medium text-slate-500 dark:text-slate-400">
              {needle
                ? "No traders match your search."
                : "No trader accounts yet."}
            </p>
          </Card>
        ) : (
          <Card className="overflow-hidden p-0">
            {/* Mobile: compact cards — fits the screen, no sideways scroll */}
            <ul className="divide-y divide-slate-100 sm:hidden dark:divide-white/5">
              {visible.map((t) => (
                <li
                  key={t.id}
                  onClick={() =>
                    navigate(`${base}/accounts/traders/${t.id}`)
                  }
                  className="cursor-pointer px-4 py-3.5 transition-colors hover:bg-indigo-50/60 dark:hover:bg-indigo-500/5"
                >
                  <div className="flex items-center gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold">
                        {t.name}
                      </p>
                      <p className="truncate text-xs text-slate-400">
                        {t.contact || "No contact"}
                      </p>
                    </div>
                    <Badge tone="amber">{t.trades} TRADES</Badge>
                    <ChevronRight className="h-4 w-4 shrink-0 text-slate-300 dark:text-slate-600" />
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-slate-400">
                    <span>
                      {fmtNum(t.units)} out ·{" "}
                      <span className="text-amber-600 dark:text-amber-400">
                        {fmtNum(t.traded_value)}
                      </span>
                    </span>
                    <span>{fmtNum(t.returned_units)} returned</span>
                    <span>since {fmtD(t.created_at)}</span>
                  </div>
                </li>
              ))}
            </ul>

            {/* Tablet / desktop: table */}
            <div className="hidden overflow-x-auto scroll-slim sm:block">
              <table className="w-full min-w-[46rem] text-sm">
                <thead>
                  <tr className="border-b border-slate-200/80 bg-slate-50/60 text-left text-[10px] font-bold uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                    <th className="px-5 py-3">Trader</th>
                    <th className="px-4 py-3 text-right">Trades</th>
                    <th className="px-4 py-3 text-right">Units out</th>
                    <th className="px-4 py-3 text-right">Traded value</th>
                    <th className="px-4 py-3 text-right">Returns</th>
                    <th className="px-4 py-3 text-right">Units back</th>
                    <th className="px-5 py-3 text-right">Since</th>
                    <th className="w-8 px-3 py-3" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                  {visible.map((t) => (
                    <tr
                      key={t.id}
                      onClick={() =>
                        navigate(`${base}/accounts/traders/${t.id}`)
                      }
                      className="cursor-pointer transition-colors hover:bg-indigo-50/60 dark:hover:bg-indigo-500/5"
                    >
                      <td className="px-5 py-3.5">
                        <p className="font-semibold">{t.name}</p>
                        <p className="text-xs text-slate-400">
                          {t.contact || "No contact"}
                        </p>
                      </td>
                      <td className="px-4 py-3.5 text-right tabular-nums">
                        {t.trades}
                      </td>
                      <td className="px-4 py-3.5 text-right tabular-nums">
                        {fmtNum(t.units)}
                      </td>
                      <td className="px-4 py-3.5 text-right font-semibold tabular-nums text-amber-600 dark:text-amber-400">
                        {fmtNum(t.traded_value)}
                      </td>
                      <td className="px-4 py-3.5 text-right">
                        {t.returns > 0 ? (
                          <Badge tone="emerald">
                            {t.returns} RETURNED
                          </Badge>
                        ) : (
                          <span className="text-slate-300 dark:text-slate-600">
                            —
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3.5 text-right tabular-nums">
                        {fmtNum(t.returned_units)}
                      </td>
                      <td className="whitespace-nowrap px-5 py-3.5 text-right tabular-nums text-slate-500 dark:text-slate-400">
                        {fmtD(t.created_at)}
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
