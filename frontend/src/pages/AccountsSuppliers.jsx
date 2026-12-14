import { ChevronRight, Search, Truck } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import DashboardLayout from "../components/DashboardLayout";
import DateFilter from "../components/DateFilter";
import { useDateRange, withRange } from "../lib/dateRange";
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

export default function AccountsSuppliers() {
  const { user } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const base = roleBase(user);
  const nav = accountsNav(base);

  const [suppliers, setSuppliers] = useState([]);
  const [q, setQ] = useState("");
  const { range, onRange } = useDateRange();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = withRange(range).toString();
      setSuppliers(await api(`/supplier-accounts/${qs ? `?${qs}` : ""}`));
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
    ? suppliers.filter(
        (s) =>
          s.name.toLowerCase().includes(needle) ||
          (s.contact ?? "").toLowerCase().includes(needle)
      )
    : suppliers;

  return (
    <DashboardLayout nav={nav} title="Suppliers">
      <div className="mx-auto max-w-6xl">
        <div className="mb-6 flex flex-wrap items-start gap-3.5">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-amber-500 to-orange-600 text-white shadow-md shadow-amber-600/25">
            <Truck className="h-5.5 w-5.5" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="font-display text-xl font-bold sm:text-2xl">
              Suppliers
            </h2>
            <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
              Every supplier account — click one to open their portal.
            </p>
          </div>
          <div className="relative w-full sm:w-auto">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search name or contact…"
              className={`${inputCls} w-full`}
              aria-label="Search suppliers"
            />
          </div>
        </div>

        <DateFilter onChange={onRange} className="mb-6" />

        {loading ? (
          <div className="flex justify-center py-16">
            <Spinner />
          </div>
        ) : loadError && suppliers.length === 0 ? (
          <Card>
            <ErrorState message={loadError} onRetry={load} />
          </Card>
        ) : visible.length === 0 ? (
          <Card className="flex flex-col items-center gap-2 px-6 py-16 text-center">
            <Truck className="h-10 w-10 text-slate-300 dark:text-slate-600" />
            <p className="text-sm font-medium text-slate-500 dark:text-slate-400">
              {needle
                ? "No suppliers match your search."
                : "No suppliers yet."}
            </p>
          </Card>
        ) : (
          <Card className="overflow-hidden p-0">
            {/* Mobile: compact cards — fits the screen, no sideways scroll */}
            <ul className="divide-y divide-slate-100 sm:hidden dark:divide-white/5">
              {visible.map((s) => (
                <li
                  key={s.id}
                  onClick={() =>
                    navigate(`${base}/accounts/suppliers/${s.id}`)
                  }
                  className="cursor-pointer px-4 py-3.5 transition-colors hover:bg-indigo-50/60 dark:hover:bg-indigo-500/5"
                >
                  <div className="flex items-center gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold">
                        {s.name}
                      </p>
                      <p className="truncate text-xs text-slate-400">
                        {s.contact || "No contact"}
                      </p>
                    </div>
                    {s.credit_deliveries > 0 && (
                      <Badge tone="amber">
                        {s.credit_deliveries} CREDIT
                      </Badge>
                    )}
                    <ChevronRight className="h-4 w-4 shrink-0 text-slate-300 dark:text-slate-600" />
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-slate-400">
                    <span>
                      {s.deliveries} deliveries ·{" "}
                      {fmtNum(s.deliveries_value)}
                    </span>
                    <span>
                      {s.expenses_count} expenses ·{" "}
                      <span className="text-rose-600 dark:text-rose-400">
                        {fmtNum(s.expenses_total)}
                      </span>
                    </span>
                    <span>since {fmtD(s.created_at)}</span>
                  </div>
                </li>
              ))}
            </ul>

            {/* Tablet / desktop: table */}
            <div className="hidden overflow-x-auto scroll-slim sm:block">
              <table className="w-full min-w-[50rem] text-sm">
                <thead>
                  <tr className="border-b border-slate-200/80 bg-slate-50/60 text-left text-[10px] font-bold uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                    <th className="px-5 py-3">Supplier</th>
                    <th className="px-4 py-3 text-right">Deliveries</th>
                    <th className="px-4 py-3 text-right">
                      Delivered value
                    </th>
                    <th className="px-4 py-3 text-right">On credit</th>
                    <th className="px-4 py-3 text-right">Expenses</th>
                    <th className="px-4 py-3 text-right">Expenses paid</th>
                    <th className="px-5 py-3 text-right">Since</th>
                    <th className="w-8 px-3 py-3" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                  {visible.map((s) => (
                    <tr
                      key={s.id}
                      onClick={() =>
                        navigate(`${base}/accounts/suppliers/${s.id}`)
                      }
                      className="cursor-pointer transition-colors hover:bg-indigo-50/60 dark:hover:bg-indigo-500/5"
                    >
                      <td className="px-5 py-3.5">
                        <p className="font-semibold">{s.name}</p>
                        <p className="text-xs text-slate-400">
                          {s.contact || "No contact"}
                        </p>
                      </td>
                      <td className="px-4 py-3.5 text-right tabular-nums">
                        {s.deliveries}
                      </td>
                      <td className="px-4 py-3.5 text-right tabular-nums">
                        {fmtNum(s.deliveries_value)}
                      </td>
                      <td className="px-4 py-3.5 text-right">
                        {s.credit_deliveries > 0 ? (
                          <Badge tone="amber">
                            {s.credit_deliveries} CREDIT
                          </Badge>
                        ) : (
                          <span className="text-slate-300 dark:text-slate-600">
                            —
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3.5 text-right tabular-nums">
                        {s.expenses_count}
                      </td>
                      <td className="px-4 py-3.5 text-right font-semibold tabular-nums text-rose-600 dark:text-rose-400">
                        {fmtNum(s.expenses_total)}
                      </td>
                      <td className="whitespace-nowrap px-5 py-3.5 text-right tabular-nums text-slate-500 dark:text-slate-400">
                        {fmtD(s.created_at)}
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
