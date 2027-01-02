import {
  ArrowLeft,
  ArrowLeftRight,
  HandCoins,
  Package,
  Printer,
  Undo2,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import DashboardLayout from "../components/DashboardLayout";
import DateFilter from "../components/DateFilter";
import { useDefaultPosSettings } from "../components/DrawingModal";
import TradeReceiptModal, {
  buildTradePaymentDoc,
  buildTradeReturnDoc,
} from "../components/TradeReceiptModal";
import TradeSettleModal from "../components/TradeSettleModal";
import { useDateRange, withRange } from "../lib/dateRange";
import { Badge, Button, Card, ErrorState, Spinner } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { accountsNav } from "../lib/accountsNav";
import { api, roleBase } from "../lib/api";

const fmtNum = (v) =>
  Number(v).toLocaleString(undefined, { maximumFractionDigits: 6 });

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

const KindBadge = ({ m }) => {
  if (m.kind === "TRADE_IN") {
    return <Badge tone="emerald">RETURNED</Badge>;
  }
  if (m.kind === "TRADE_OUT") {
    const paid = Number(m.paid_qty ?? 0);
    const qty = Number(m.qty);
    return (
      <span className="inline-flex flex-col items-center gap-0.5">
        {qty > 0 && paid >= qty ? (
          <Badge tone="emerald">SOLD</Badge>
        ) : (
          <Badge tone="amber">TRADED OUT</Badge>
        )}
        {paid > 0 && paid < qty && (
          <span className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
            paid {fmtNum(paid)}/{fmtNum(qty)}
          </span>
        )}
      </span>
    );
  }
  return <Badge tone="slate">{m.kind}</Badge>;
};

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

export default function AccountsTraderDetail() {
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
  const [settle, setSettle] = useState(null);
  const [receiptDoc, setReceiptDoc] = useState(null);
  const defCfg = useDefaultPosSettings();

  // Company letterhead — the same block the supplier document prints.
  const company = defCfg.company ?? {};
  const letterhead = {
    name: company.name || "MY-ACCOUNTANT",
    lines: [
      company.address,
      [company.phone, company.email].filter(Boolean).join(" · "),
      company.website,
    ].filter(Boolean),
  };

  // Est. stock value still held after this settle — the ledger drops
  // each covered unit at its outstanding cost price.
  const balanceAfter = (kind, saved) => {
    if (Number(trader?.outstanding_value) <= 0) return null;
    const held = new Map(
      (data?.outstanding ?? []).map((o) => [
        o.item,
        Number(o.unit_price),
      ])
    );
    const covered =
      kind === "PAY"
        ? (saved?.lines ?? []).map((l) => [l.item, l.qty])
        : (saved ?? []).map((m) => [m.item, m.qty]);
    const settled = covered.reduce(
      (s, [item, q]) => s + Number(q) * (held.get(item) ?? 0),
      0
    );
    return Math.max(Number(trader.outstanding_value) - settled, 0);
  };

  const onSettled = (kind, saved) => {
    const balance = balanceAfter(kind, saved);
    // The stores the returned stock went back to — the outstanding
    // ledger's branch names for the covered items.
    const stores =
      kind === "TRADE_IN"
        ? [
            ...new Set(
              (saved ?? [])
                .map(
                  (m) =>
                    (data?.outstanding ?? []).find(
                      (o) => o.item === m.item
                    )?.branch_name
                )
                .filter(Boolean)
            ),
          ].join(" · ") || "Main store"
        : null;
    setReceiptDoc(
      kind === "PAY"
        ? buildTradePaymentDoc(saved, {
            header: letterhead,
            trader,
            balance,
          })
        : buildTradeReturnDoc(saved, {
            header: letterhead,
            trader,
            store: stores,
            balance,
          })
    );
    toast.success(
      kind === "PAY" ? "Payment received." : "Stock traded back in."
    );
    load();
  };

  // Reprint a past payment — its `lines` snapshot carries the receipt.
  const reprint = (p) =>
    setReceiptDoc(
      buildTradePaymentDoc(p, { header: letterhead, trader })
    );

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = withRange(range).toString();
      setData(
        await api(`/trade-accounts/${id}/${qs ? `?${qs}` : ""}`)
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

  const trader = data?.trader;

  return (
    <DashboardLayout
      nav={nav}
      title={trader ? trader.name : "Trader account"}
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
            onClick={() => navigate(`${base}/accounts/traders`)}
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            All traders
          </Button>
          <Card>
            <ErrorState
              message={loadError ?? "Trader account not found."}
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
              onClick={() => navigate(`${base}/accounts/traders`)}
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              All traders
            </Button>
            <div className="flex flex-wrap items-center gap-2">
              <DateFilter onChange={onRange} />
              <Button
                variant="secondary"
                size="sm"
                disabled={!data.outstanding?.length}
                title={
                  data.outstanding?.length
                    ? "Take stock back from the trader"
                    : "The trader holds no stock"
                }
                onClick={() => setSettle("TRADE_IN")}
              >
                <Undo2 className="h-3.5 w-3.5" />
                Trade back in
              </Button>
              <Button
                size="sm"
                variant="success"
                disabled={!data.outstanding?.length}
                title={
                  data.outstanding?.length
                    ? "Receive money for the stock held"
                    : "The trader holds no stock"
                }
                onClick={() => setSettle("PAY")}
              >
                <HandCoins className="h-3.5 w-3.5" />
                Receive payment
              </Button>
            </div>
          </div>

          <Card className="overflow-hidden">
            <div className="flex items-center gap-4 bg-gradient-to-r from-amber-500 to-orange-600 px-6 py-5 text-white">
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-white/15 ring-1 ring-white/25">
                <ArrowLeftRight className="h-6 w-6" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate font-display text-lg font-bold">
                  {trader.name}
                </p>
                <p className="text-xs text-amber-100">
                  {trader.contact || "No contact on record"} · since{" "}
                  {fmtD(trader.created_at)}
                </p>
              </div>
              <Badge
                tone="amber"
                className="bg-white/15 text-white ring-white/25"
              >
                TRADER ACCOUNT
              </Badge>
            </div>
            <div className="grid grid-cols-2 gap-x-6 gap-y-3 px-6 py-4 sm:grid-cols-3 lg:grid-cols-6">
              <Stat label="Trades" value={trader.trades} />
              <Stat label="Units out" value={fmtNum(trader.units)} />
              <Stat
                label="Units returned"
                value={fmtNum(trader.returned_units)}
                tone={
                  Number(trader.returned_units) > 0
                    ? "text-emerald-600 dark:text-emerald-400"
                    : ""
                }
              />
              <Stat
                label="Still with trader"
                value={fmtNum(trader.outstanding_units)}
                tone={
                  Number(trader.outstanding_units) > 0
                    ? "text-rose-600 dark:text-rose-400"
                    : ""
                }
              />
              <Stat
                label="Traded value"
                value={fmtNum(trader.traded_value)}
                tone="text-amber-600 dark:text-amber-400"
              />
              <Stat
                label="Paid"
                value={fmtNum(trader.paid_total)}
                tone={
                  Number(trader.paid_total) > 0
                    ? "text-emerald-600 dark:text-emerald-400"
                    : ""
                }
              />
            </div>
          </Card>

          {data.outstanding?.length > 0 && (
            <Card className="overflow-hidden">
              <div className="flex items-center justify-between border-b border-slate-200/80 px-5 py-4 dark:border-white/5">
                <h3 className="flex items-center gap-2 font-display font-semibold">
                  <Package className="h-4 w-4 text-rose-500" />
                  Still with trader
                </h3>
                <Badge tone="rose">
                  {fmtNum(trader.outstanding_value)}
                </Badge>
              </div>
              <div className="overflow-x-auto scroll-slim">
                <table className="w-full min-w-[36rem] text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200/80 bg-slate-50/60 text-xs uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                      <th className="px-5 py-3 font-semibold">Item</th>
                      <th className="px-4 py-3 font-semibold">
                        Section
                      </th>
                      <th className="px-4 py-3 font-semibold">
                        Branch
                      </th>
                      <th className="px-4 py-3 text-right font-semibold">
                        Qty held
                      </th>
                      <th className="px-4 py-3 text-right font-semibold">
                        Unit price
                      </th>
                      <th className="px-5 py-3 text-right font-semibold">
                        Value
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                    {data.outstanding.map((o) => (
                      <tr
                        key={o.item}
                        className="transition-colors hover:bg-slate-50/70 dark:hover:bg-white/[0.03]"
                      >
                        <td className="max-w-56 truncate px-5 py-3 font-medium">
                          {o.item_name}
                          <span className="ml-1.5 text-xs font-normal text-slate-400">
                            {o.unit_of_measure}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-slate-500 dark:text-slate-400">
                          {o.section === "SHELF" ? "Shelf" : "Counter"}
                        </td>
                        <td className="max-w-36 truncate px-4 py-3 text-slate-500 dark:text-slate-400">
                          {o.branch_name ?? "—"}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-right font-semibold tabular-nums">
                          {fmtNum(o.qty)}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-slate-500 dark:text-slate-400">
                          {fmtNum(o.unit_price)}
                        </td>
                        <td className="whitespace-nowrap px-5 py-3 text-right font-semibold tabular-nums">
                          {fmtNum(o.value)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}

          <Card className="overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-200/80 px-5 py-4 dark:border-white/5">
              <h3 className="flex items-center gap-2 font-display font-semibold">
                <Package className="h-4 w-4 text-amber-500" />
                Trades
              </h3>
              <Badge tone="amber">{data.movements.length}</Badge>
            </div>
            {data.movements.length === 0 ? (
              <p className="px-6 py-12 text-center text-sm text-slate-400">
                No trades recorded for this trader.
              </p>
            ) : (
              <>
                {/* Mobile: compact cards */}
                <ul className="divide-y divide-slate-100 sm:hidden dark:divide-white/5">
                  {data.movements.map((m) => (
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
                        <KindBadge m={m} />
                        <span className="shrink-0 font-semibold tabular-nums">
                          {fmtNum(m.value)}
                        </span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-slate-400">
                        <span>
                          qty {fmtNum(m.qty)} {m.unit_of_measure}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{m.section === "SHELF" ? "Shelf" : "Counter"}</span>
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
                        <th className="px-4 py-3 font-semibold">
                          Section
                        </th>
                        <th className="px-4 py-3 text-right font-semibold">
                          Qty
                        </th>
                        <th className="px-4 py-3 text-right font-semibold">
                          Value
                        </th>
                        <th className="px-4 py-3 text-center font-semibold">
                          Direction
                        </th>
                        <th className="px-5 py-3 font-semibold">
                          Recorded by
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                      {data.movements.map((m) => (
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
                          <td className="px-4 py-3 text-slate-500 dark:text-slate-400">
                            {m.section === "SHELF" ? "Shelf" : "Counter"}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums">
                            {fmtNum(m.qty)}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-right font-semibold tabular-nums">
                            {fmtNum(m.value)}
                          </td>
                          <td className="px-4 py-3 text-center">
                            <KindBadge m={m} />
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
                <HandCoins className="h-4 w-4 text-emerald-500" />
                Payments
              </h3>
              <Badge tone="emerald">{data.payments?.length ?? 0}</Badge>
            </div>
            {!data.payments?.length ? (
              <p className="px-6 py-12 text-center text-sm text-slate-400">
                No payments received from this trader.
              </p>
            ) : (
              <>
                {/* Mobile: compact cards */}
                <ul className="divide-y divide-slate-100 sm:hidden dark:divide-white/5">
                  {data.payments.map((p) => (
                    <li key={p.id} className="px-4 py-3.5">
                      <div className="flex items-center gap-2">
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-semibold">
                            {(p.lines ?? [])
                              .map(
                                (l) =>
                                  `${l.item_name} ×${fmtNum(l.qty)}`
                              )
                              .join(" · ") || "Trade payment"}
                          </p>
                          <p className="text-xs text-slate-400">
                            {fmtDT(p.created_at)}
                          </p>
                        </div>
                        {p.sale_cancelled ? (
                          <Badge tone="rose">VOIDED</Badge>
                        ) : (
                          <Badge tone="emerald">{p.mode}</Badge>
                        )}
                        <span className="shrink-0 font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                          {fmtNum(p.amount)}
                        </span>
                        <button
                          type="button"
                          onClick={() => reprint(p)}
                          className="shrink-0 rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-white/10"
                          title="Reprint receipt"
                          aria-label="Reprint receipt"
                        >
                          <Printer className="h-4 w-4" />
                        </button>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-slate-400">
                        {p.receipt_no && (
                          <>
                            <Link
                              to={`${base}/accounts/receipts/${p.sale}`}
                              className="font-semibold text-emerald-600 hover:underline dark:text-emerald-400"
                            >
                              {p.receipt_no}
                            </Link>
                            <span aria-hidden="true">·</span>
                          </>
                        )}
                        {p.branch_name && <span>{p.branch_name}</span>}
                        {p.mpesa_code && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{p.mpesa_code}</span>
                          </>
                        )}
                        {p.note && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="truncate">{p.note}</span>
                          </>
                        )}
                        {p.created_by_name && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="truncate">
                              {p.created_by_name}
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
                          Items paid for
                        </th>
                        <th className="px-4 py-3 font-semibold">
                          Channel
                        </th>
                        <th className="px-4 py-3 font-semibold">
                          Branch
                        </th>
                        <th className="px-4 py-3 font-semibold">
                          Note
                        </th>
                        <th className="px-4 py-3 text-right font-semibold">
                          Amount
                        </th>
                        <th className="px-5 py-3 font-semibold">
                          Recorded by
                        </th>
                        <th className="px-4 py-3 text-right font-semibold">
                          <span className="sr-only">Receipt</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                      {data.payments.map((p) => (
                        <tr
                          key={p.id}
                          className="transition-colors hover:bg-slate-50/70 dark:hover:bg-white/[0.03]"
                        >
                          <td className="whitespace-nowrap px-5 py-3 tabular-nums text-slate-500 dark:text-slate-400">
                            {fmtDT(p.created_at)}
                          </td>
                          <td className="max-w-56 truncate px-4 py-3 text-xs">
                            {(p.lines ?? [])
                              .map(
                                (l) =>
                                  `${l.item_name} ×${fmtNum(l.qty)}`
                              )
                              .join(" · ") || "—"}
                            {p.receipt_no && (
                              <Link
                                to={`${base}/accounts/receipts/${p.sale}`}
                                className="mt-0.5 block font-semibold text-emerald-600 hover:underline dark:text-emerald-400"
                              >
                                {p.receipt_no}
                              </Link>
                            )}
                          </td>
                          <td className="px-4 py-3 text-slate-500 dark:text-slate-400">
                            {p.mode}
                            {p.mpesa_code && (
                              <span className="ml-1 text-xs text-slate-400">
                                {p.mpesa_code}
                              </span>
                            )}
                            {p.sale_cancelled && (
                              <Badge
                                tone="rose"
                                className="ml-1.5"
                              >
                                VOIDED
                              </Badge>
                            )}
                          </td>
                          <td className="max-w-32 truncate px-4 py-3 text-slate-500 dark:text-slate-400">
                            {p.branch_name ?? "—"}
                          </td>
                          <td className="max-w-40 truncate px-4 py-3 text-xs text-slate-500 dark:text-slate-400">
                            {p.note || "—"}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-right font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                            {fmtNum(p.amount)}
                          </td>
                          <td className="max-w-40 truncate px-5 py-3 text-slate-500 dark:text-slate-400">
                            {p.created_by_name ?? "—"}
                          </td>
                          <td className="px-4 py-3 text-right">
                            <button
                              type="button"
                              onClick={() => reprint(p)}
                              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-white/10"
                              title="Reprint receipt"
                              aria-label="Reprint receipt"
                            >
                              <Printer className="h-4 w-4" />
                            </button>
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
      <TradeSettleModal
        open={settle !== null}
        mode={settle ?? "PAY"}
        onClose={() => setSettle(null)}
        onSaved={(saved) => onSettled(settle, saved)}
        trader={trader ?? {}}
        outstanding={data?.outstanding ?? []}
      />
      <TradeReceiptModal
        doc={receiptDoc}
        paper={defCfg.printer?.paper}
        onClose={() => setReceiptDoc(null)}
      />
    </DashboardLayout>
  );
}
