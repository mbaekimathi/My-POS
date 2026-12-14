import {
  ArrowLeft,
  Banknote,
  Package,
  Truck,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import DashboardLayout from "../components/DashboardLayout";
import DateFilter from "../components/DateFilter";
import { useDateRange, withRange } from "../lib/dateRange";
import { Badge, Button, Card, ErrorState, Spinner } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { accountsNav } from "../lib/accountsNav";
import { api, roleBase } from "../lib/api";

const fmtNum = (v) =>
  Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 });

const fmtDT = (v) =>
  new Date(v).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

const fmtD = (v) =>
  new Date(v).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

const PaidBadge = ({ paid }) =>
  paid === true ? (
    <Badge tone="emerald">PAID</Badge>
  ) : paid === false ? (
    <Badge tone="amber">CREDIT</Badge>
  ) : (
    <span className="text-slate-300 dark:text-slate-600">—</span>
  );

function Stat({ label, value, tone = "" }) {
  return (
    <div>
      <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">
        {label}
      </p>
      <p
        className={`mt-0.5 truncate text-sm font-semibold tabular-nums ${tone}`}
      >
        {value}
      </p>
    </div>
  );
}

export default function AccountsSupplierDetail() {
  const { id } = useParams();
  const { user } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const base = roleBase(user);
  const nav = accountsNav(base);

  const { range, onRange } = useDateRange();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = withRange(range).toString();
      setData(
        await api(`/supplier-accounts/${id}/${qs ? `?${qs}` : ""}`)
      );
      setLoadError(null);
    } catch (err) {
      setLoadError(err.message);
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [id, range, toast]);

  useEffect(() => {
    load();
  }, [load]);

  const supplier = data?.supplier;

  return (
    <DashboardLayout
      nav={nav}
      title={supplier ? supplier.name : "Supplier account"}
    >
      {loading ? (
        <div className="flex justify-center py-16">
          <Spinner />
        </div>
      ) : loadError || !data ? (
        <div className="mx-auto max-w-4xl space-y-5">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => navigate(`${base}/accounts/suppliers`)}
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            All suppliers
          </Button>
          <Card>
            <ErrorState
              message={loadError ?? "Supplier not found."}
              onRetry={load}
            />
          </Card>
        </div>
      ) : (
        <div className="mx-auto max-w-5xl space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => navigate(`${base}/accounts/suppliers`)}
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              All suppliers
            </Button>
            <DateFilter onChange={onRange} />
          </div>

          <Card className="overflow-hidden">
            <div className="flex items-center gap-4 bg-gradient-to-r from-amber-500 to-orange-600 px-6 py-5 text-white">
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-white/15 ring-1 ring-white/25">
                <Truck className="h-6 w-6" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate font-display text-lg font-bold">
                  {supplier.name}
                </p>
                <p className="text-xs text-amber-100">
                  {supplier.contact || "No contact on record"} · since{" "}
                  {fmtD(supplier.created_at)}
                </p>
              </div>
              <Badge
                tone="amber"
                className="bg-white/15 text-white ring-white/25"
              >
                SUPPLIER ACCOUNT
              </Badge>
            </div>
            <div className="grid grid-cols-2 gap-x-6 gap-y-3 px-6 py-4 sm:grid-cols-4">
              <Stat label="Deliveries" value={data.deliveries.length} />
              <Stat
                label="Delivered value"
                value={fmtNum(supplier.deliveries_value)}
              />
              <Stat
                label="Credit deliveries"
                value={supplier.credit_deliveries}
                tone={
                  supplier.credit_deliveries > 0
                    ? "text-amber-600 dark:text-amber-400"
                    : ""
                }
              />
              <Stat
                label="Expenses paid"
                value={fmtNum(supplier.expenses_total)}
                tone="text-rose-600 dark:text-rose-400"
              />
            </div>
          </Card>

          <Card className="overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-200/80 px-5 py-4 dark:border-white/5">
              <h3 className="flex items-center gap-2 font-display font-semibold">
                <Package className="h-4 w-4 text-indigo-500" />
                Deliveries
              </h3>
              <Badge tone="indigo">{data.deliveries.length}</Badge>
            </div>
            {data.deliveries.length === 0 ? (
              <p className="px-6 py-12 text-center text-sm text-slate-400">
                No deliveries recorded for this supplier.
              </p>
            ) : (
              <>
                {/* Mobile: compact cards */}
                <ul className="divide-y divide-slate-100 sm:hidden dark:divide-white/5">
                  {data.deliveries.map((m) => (
                    <li key={m.id} className="px-4 py-3.5">
                      <div className="flex items-center gap-2">
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-semibold">
                            {m.item_name}
                            <span className="ml-1.5 text-xs font-normal text-slate-400">
                              {m.unit_of_measure}
                            </span>
                          </p>
                          <p className="text-xs text-slate-400">
                            {fmtDT(m.created_at)}
                          </p>
                        </div>
                        <PaidBadge paid={m.paid} />
                        <span className="shrink-0 font-semibold tabular-nums">
                          {fmtNum(Number(m.qty) * Number(m.buying_price ?? 0))}
                        </span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-slate-400">
                        <span>qty {fmtNum(m.qty)}</span>
                        <span aria-hidden="true">·</span>
                        <span>
                          price{" "}
                          {m.buying_price != null
                            ? fmtNum(m.buying_price)
                            : "—"}
                        </span>
                        {m.created_by_name && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="truncate">
                              {m.created_by_name}
                            </span>
                          </>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>

                {/* Tablet / desktop: table */}
                <div className="hidden overflow-x-auto scroll-slim sm:block">
                  <table className="w-full min-w-[44rem] text-left text-sm">
                    <thead>
                      <tr className="border-b border-slate-200/80 bg-slate-50/60 text-xs uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                        <th className="px-5 py-3 font-semibold">Date</th>
                        <th className="px-4 py-3 font-semibold">Item</th>
                        <th className="px-4 py-3 text-right font-semibold">
                          Qty
                        </th>
                        <th className="px-4 py-3 text-right font-semibold">
                          Price
                        </th>
                        <th className="px-4 py-3 text-right font-semibold">
                          Total
                        </th>
                        <th className="px-4 py-3 text-center font-semibold">
                          Paid
                        </th>
                        <th className="px-5 py-3 font-semibold">
                          Received by
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                      {data.deliveries.map((m) => (
                        <tr
                          key={m.id}
                          className="transition-colors hover:bg-slate-50/70 dark:hover:bg-white/[0.03]"
                        >
                          <td className="whitespace-nowrap px-5 py-3 tabular-nums text-slate-500 dark:text-slate-400">
                            {fmtDT(m.created_at)}
                          </td>
                          <td className="max-w-56 truncate px-4 py-3 font-medium">
                            {m.item_name}
                            <span className="ml-1.5 text-xs font-normal text-slate-400">
                              {m.unit_of_measure}
                            </span>
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums">
                            {fmtNum(m.qty)}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums">
                            {m.buying_price != null
                              ? fmtNum(m.buying_price)
                              : "—"}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-right font-semibold tabular-nums">
                            {fmtNum(
                              Number(m.qty) * Number(m.buying_price ?? 0)
                            )}
                          </td>
                          <td className="px-4 py-3 text-center">
                            <PaidBadge paid={m.paid} />
                          </td>
                          <td className="max-w-40 truncate px-5 py-3 text-slate-500 dark:text-slate-400">
                            {m.created_by_name ?? "—"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </Card>

          <Card className="overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-200/80 px-5 py-4 dark:border-white/5">
              <h3 className="flex items-center gap-2 font-display font-semibold">
                <Banknote className="h-4 w-4 text-rose-500" />
                Expenses
              </h3>
              <Badge tone="rose">{data.expenses.length}</Badge>
            </div>
            {data.expenses.length === 0 ? (
              <p className="px-6 py-12 text-center text-sm text-slate-400">
                No expenses recorded for this supplier.
              </p>
            ) : (
              <>
                {/* Mobile: compact cards */}
                <ul className="divide-y divide-slate-100 sm:hidden dark:divide-white/5">
                  {data.expenses.map((e) => (
                    <li key={e.id} className="px-4 py-3.5">
                      <div className="flex items-center gap-2">
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-semibold">
                            {e.description || (
                              <span className="font-normal text-slate-300 dark:text-slate-600">
                                —
                              </span>
                            )}
                          </p>
                          <p className="text-xs text-slate-400">
                            {fmtDT(e.created_at)}
                          </p>
                        </div>
                        <Badge tone="slate">{e.mode}</Badge>
                        <span className="shrink-0 font-semibold tabular-nums text-rose-600 dark:text-rose-400">
                          {fmtNum(e.amount)}
                        </span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-slate-400">
                        <span>{e.branch_name ?? "—"}</span>
                        {e.created_by_name && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="truncate">
                              {e.created_by_name}
                            </span>
                          </>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>

                {/* Tablet / desktop: table */}
                <div className="hidden overflow-x-auto scroll-slim sm:block">
                  <table className="w-full min-w-[44rem] text-left text-sm">
                    <thead>
                      <tr className="border-b border-slate-200/80 bg-slate-50/60 text-xs uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                        <th className="px-5 py-3 font-semibold">Date</th>
                        <th className="px-4 py-3 font-semibold">
                          Description
                        </th>
                        <th className="px-4 py-3 font-semibold">Branch</th>
                        <th className="px-4 py-3 font-semibold">Mode</th>
                        <th className="px-4 py-3 text-right font-semibold">
                          Amount
                        </th>
                        <th className="px-5 py-3 font-semibold">
                          Recorded by
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                      {data.expenses.map((e) => (
                        <tr
                          key={e.id}
                          className="transition-colors hover:bg-slate-50/70 dark:hover:bg-white/[0.03]"
                        >
                          <td className="whitespace-nowrap px-5 py-3 tabular-nums text-slate-500 dark:text-slate-400">
                            {fmtDT(e.created_at)}
                          </td>
                          <td className="max-w-56 truncate px-4 py-3 font-medium">
                            {e.description || (
                              <span className="font-normal text-slate-300 dark:text-slate-600">
                                —
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-slate-500 dark:text-slate-400">
                            {e.branch_name ?? "—"}
                          </td>
                          <td className="px-4 py-3">
                            <Badge tone="slate">{e.mode}</Badge>
                          </td>
                          <td className="px-4 py-3 text-right font-semibold tabular-nums text-rose-600 dark:text-rose-400">
                            {fmtNum(e.amount)}
                          </td>
                          <td className="max-w-40 truncate px-5 py-3 text-slate-500 dark:text-slate-400">
                            {e.created_by_name ?? "—"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </Card>
        </div>
      )}
    </DashboardLayout>
  );
}
