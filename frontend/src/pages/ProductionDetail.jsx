import {
  ArrowRight,
  Boxes,
  FlaskConical,
  ShoppingBasket,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import DashboardLayout from "../components/DashboardLayout";
import { Badge, Button, Card, ErrorState, Spinner } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { api, roleBase } from "../lib/api";
import { productionNav } from "../lib/storeNav";

const fmtNum = (v) =>
  Number(v).toLocaleString(undefined, { maximumFractionDigits: 4 });

const qtyCls =
  "w-28 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm text-right tabular-nums text-slate-900 shadow-sm transition-all focus:outline-none focus:ring-2 focus:border-amber-500 focus:ring-amber-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:focus:border-amber-400";

function firstErr(d) {
  if (!d) return null;
  if (typeof d === "string") return d;
  if (Array.isArray(d)) return firstErr(d[0]);
  if (typeof d === "object") return firstErr(Object.values(d)[0]);
  return String(d);
}

export default function ProductionDetail({ section = "SHELF" }) {
  const { user } = useAuth();
  const toast = useToast();
  const base = roleBase(user);
  const nav = useMemo(() => productionNav(base), [base]);
  const { itemId } = useParams();
  const id = Number(itemId);
  const isShelf = section === "SHELF";
  const SectionIcon = isShelf ? Boxes : ShoppingBasket;

  const [items, setItems] = useState([]);
  const [links, setLinks] = useState([]);
  const [moves, setMoves] = useState([]);
  const [soldMap, setSoldMap] = useState({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);

  const [useQty, setUseQty] = useState("");
  const [useQtys, setUseQtys] = useState({});
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [itemData, linkData, sales, produced, traded] =
        await Promise.all([
          api("/items/"),
          api("/production-links/"),
          api("/branches/sales-summary/"),
          api(`/stock-movements/?kind=PRODUCED&item=${id}`),
          api(
            `/stock-movements/?kind=TRADE_OUT&trade_reason=PRODUCTION&item=${id}`
          ),
        ]);
      setItems(itemData);
      setLinks(linkData);
      setSoldMap(
        Object.fromEntries(sales.map((r) => [r.item, Number(r.qty)]))
      );
      setMoves(
        [...produced, ...traded].sort(
          (a, b) => new Date(b.created_at) - new Date(a.created_at)
        )
      );
      setLoadError(null);
    } catch (err) {
      setLoadError(err.message);
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [id, toast]);

  useEffect(() => {
    load();
  }, [load]);

  const itemsById = useMemo(
    () => Object.fromEntries(items.map((i) => [i.id, i])),
    [items]
  );

  const item = itemsById[id];
  const wrongSection = item && item.section !== section;

  const itemLinks = useMemo(
    () =>
      links.filter((l) =>
        isShelf ? l.shelf_item === id : l.counter_item === id
      ),
    [links, isShelf, id]
  );

  const soldQty = isShelf ? 0 : soldMap[id] ?? 0;

  // Breakdown rows — one per link, viewed from this item's side.
  const rows = useMemo(
    () =>
      itemLinks.map((l) => {
        const otherId = isShelf ? l.counter_item : l.shelf_item;
        const other = itemsById[otherId];
        const sold = isShelf ? soldMap[l.counter_item] ?? 0 : soldQty;
        return {
          link: l,
          other,
          otherId,
          sold,
          // shelf units implied by the sold portions via this link
          usage: sold / Number(l.yield_qty),
          qty: isShelf ? Number(useQty) || 0 : Number(useQtys[otherId]) || 0,
        };
      }),
    [itemLinks, itemsById, isShelf, soldMap, soldQty, useQty, useQtys]
  );

  const totalUsage = rows.reduce((s, r) => s + r.usage, 0);
  const totalProduced = rows.reduce(
    (s, r) => s + r.qty * Number(r.link.yield_qty),
    0
  );
  const overStock = isShelf
    ? item?.track_stock &&
      (Number(useQty) || 0) > Number(item?.stock_qty ?? 0)
    : rows.some(
        (r) =>
          r.other?.track_stock && r.qty > Number(r.other?.stock_qty ?? 0)
      );
  const canSubmit = rows.some((r) => r.qty > 0) && !overStock;

  const submit = async () => {
    setFormError(null);
    const lines = rows
      .filter((r) => r.qty > 0)
      .map((r) => ({
        shelf_item: isShelf ? id : r.link.shelf_item,
        qty: r.qty,
      }));
    if (lines.length === 0) {
      setFormError("Enter a quantity to use for at least one shelf item.");
      return;
    }
    setSubmitting(true);
    try {
      await api("/production-runs/", { method: "POST", body: { lines } });
      toast.success("Production recorded — counter stock updated.");
      setUseQty("");
      setUseQtys({});
      await load();
    } catch (err) {
      setFormError(firstErr(err.data) ?? err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const title = item?.name ?? "Production Detail";

  return (
    <DashboardLayout nav={nav} title={title}>
      <div className="mx-auto max-w-5xl">
        <div className="mb-6 flex items-start gap-3.5">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-amber-500 to-orange-600 text-white shadow-md shadow-amber-600/25">
            <SectionIcon className="h-5.5 w-5.5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">
              <Link
                to={`${base}/production-management`}
                className="transition-colors hover:text-amber-600 dark:hover:text-amber-400"
              >
                Production Management
              </Link>{" "}
              · {isShelf ? "Shelf item" : "Counter item"}
            </p>
            <h2 className="font-display text-xl font-bold sm:text-2xl">
              {title}
            </h2>
            <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
              {item &&
                (isShelf
                  ? `${
                      item.track_stock
                        ? `${fmtNum(item.stock_qty)} ${item.unit_of_measure} in stock`
                        : "Stock not tracked"
                    } · ${fmtNum(totalUsage)} ${item.unit_of_measure} used by sold portions`
                  : `${
                      item.track_stock
                        ? `${fmtNum(item.stock_qty)} ${item.unit_of_measure} in stock`
                        : "Stock not tracked"
                    } · ${fmtNum(soldQty)} ${item.unit_of_measure} sold`)}
            </p>
          </div>
          {item?.is_suspended && <Badge tone="rose">SUSPENDED</Badge>}
        </div>

        {loading ? (
          <Card>
            <div className="flex justify-center py-16">
              <Spinner />
            </div>
          </Card>
        ) : loadError ? (
          <Card>
            <ErrorState message={loadError} onRetry={load} />
          </Card>
        ) : !item || wrongSection ? (
          <Card>
            <ErrorState message="This item was not found here." />
          </Card>
        ) : (
          <>
            {/* Breakdown of linked items */}
            <Card className="overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 px-4 py-4 sm:px-5 dark:border-white/5">
                <h3 className="font-display font-semibold">
                  {isShelf
                    ? `1 ${item.unit_of_measure} produces`
                    : "Produced from"}
                </h3>
                <div className="flex items-center gap-2">
                  {isShelf && (
                    <>
                      <span className="text-xs font-semibold uppercase tracking-wide text-slate-400">
                        Use
                      </span>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        inputMode="decimal"
                        value={useQty}
                        onChange={(e) => setUseQty(e.target.value)}
                        onKeyDown={(e) =>
                          e.key === "Enter" && canSubmit && submit()
                        }
                        placeholder="0"
                        className={`${qtyCls} ${
                          overStock
                            ? "border-rose-400 dark:border-rose-500"
                            : ""
                        }`}
                        aria-label={`Use ${item.name}`}
                      />
                      <span className="text-sm font-semibold text-slate-500 dark:text-slate-300">
                        {item.unit_of_measure}
                      </span>
                    </>
                  )}
                  <Badge tone="amber">{rows.length}</Badge>
                </div>
              </div>

              {rows.length === 0 ? (
                <p className="px-6 py-12 text-center text-sm text-slate-400">
                  No linked {isShelf ? "counter" : "shelf"} items. Set up links
                  in Production Settings.
                </p>
              ) : (
                <ul className="divide-y divide-slate-100 dark:divide-white/5">
                  {rows.map(({ link, other, otherId, sold, usage, qty }) => {
                    const over =
                      !isShelf &&
                      other?.track_stock &&
                      qty > Number(other?.stock_qty ?? 0);
                    const produced = qty * Number(link.yield_qty);
                    return (
                      <li
                        key={link.id}
                        className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3.5 sm:px-5"
                      >
                        <Link
                          to={`${base}/production-management/${
                            isShelf ? "counter" : "shelf"
                          }/${otherId}`}
                          className="group min-w-0 flex-1"
                        >
                          <p className="truncate text-sm font-semibold group-hover:text-amber-600 dark:group-hover:text-amber-400">
                            {other?.name ??
                              (isShelf
                                ? link.counter_item_name
                                : link.shelf_item_name)}
                          </p>
                          <p className="truncate text-xs text-slate-400">
                            {isShelf ? (
                              <>
                                {fmtNum(link.yield_qty)} {link.counter_unit} per{" "}
                                {link.shelf_unit} · {fmtNum(sold)} sold →{" "}
                                {fmtNum(usage)} {link.shelf_unit} used
                              </>
                            ) : (
                              <>
                                {fmtNum(link.yield_qty)} {link.counter_unit}/
                                {link.shelf_unit} ·{" "}
                                {other?.track_stock
                                  ? `${fmtNum(other?.stock_qty)} ${link.shelf_unit} available`
                                  : "stock not tracked"}
                                {soldQty > 0 &&
                                  ` · sold used ${fmtNum(usage)} ${link.shelf_unit}`}
                              </>
                            )}
                          </p>
                        </Link>

                        {!isShelf && (
                          <div className="flex items-center gap-2 text-xs text-slate-400">
                            <span>Use</span>
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              inputMode="decimal"
                              value={useQtys[otherId] ?? ""}
                              onChange={(e) =>
                                setUseQtys((prev) => ({
                                  ...prev,
                                  [otherId]: e.target.value,
                                }))
                              }
                              placeholder="0"
                              className={`${qtyCls} ${
                                over
                                  ? "border-rose-400 dark:border-rose-500"
                                  : ""
                              }`}
                              aria-label={`Use ${other?.name}`}
                            />
                            <span className="w-10 truncate font-semibold text-slate-500 dark:text-slate-300">
                              {link.shelf_unit}
                            </span>
                          </div>
                        )}

                        <span
                          className={`w-full text-left font-display text-sm font-bold tabular-nums sm:w-32 sm:text-right ${
                            produced > 0
                              ? "text-emerald-600 dark:text-emerald-400"
                              : "text-slate-400"
                          }`}
                        >
                          +{fmtNum(produced)} {link.counter_unit}
                          <ArrowRight className="ml-1 inline h-3.5 w-3.5" />
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}

              {rows.length > 0 && (
                <div className="flex flex-wrap items-center gap-3 border-t border-slate-200/80 bg-slate-50/60 px-4 py-4 sm:px-5 dark:border-white/5 dark:bg-white/[0.02]">
                  <div className="min-w-0 flex-1">
                    {overStock ? (
                      <p className="text-xs font-medium text-rose-500">
                        Not enough shelf stock for the quantities entered.
                      </p>
                    ) : formError ? (
                      <p className="text-xs font-medium text-rose-500">
                        {formError}
                      </p>
                    ) : (
                      <p className="text-xs text-slate-400">
                        {isShelf
                          ? "Deducts the shelf item and stocks each linked counter item."
                          : `Deducts the shelf items and produces +${fmtNum(totalProduced)} ${item.unit_of_measure} of ${item.name}.`}
                      </p>
                    )}
                  </div>
                  <Button
                    size="sm"
                    onClick={submit}
                    loading={submitting}
                    disabled={!canSubmit}
                    className="bg-gradient-to-r from-amber-500 to-orange-600 shadow-amber-600/30 hover:from-amber-400 hover:to-orange-500 hover:shadow-amber-600/40"
                  >
                    <FlaskConical className="h-4 w-4" /> Run Production
                  </Button>
                </div>
              )}
            </Card>

            {/* Activity for this item */}
            <Card className="mt-6 overflow-hidden">
              <div className="flex items-center justify-between border-b border-slate-200/80 px-4 py-4 sm:px-5 dark:border-white/5">
                <div>
                  <h3 className="font-display font-semibold">
                    Production activity
                  </h3>
                  <p className="mt-1 text-[11px] font-medium text-amber-600/80 sm:hidden dark:text-amber-400/80">
                    Swipe sideways to view all columns
                  </p>
                </div>
                <Badge tone="amber">{moves.length}</Badge>
              </div>
              {moves.length === 0 ? (
                <p className="px-6 py-12 text-center text-sm text-slate-400">
                  No production activity for {item.name} yet.
                </p>
              ) : (
                <div className="overflow-x-auto scroll-slim">
                  <table className="w-full min-w-[34rem] text-left text-sm">
                    <thead>
                      <tr className="border-b border-slate-200/80 bg-slate-50/60 text-xs uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                        <th className="px-5 py-3.5 font-semibold">Date</th>
                        <th className="px-4 py-3.5 font-semibold">Type</th>
                        <th className="px-4 py-3.5 text-right font-semibold">
                          Qty
                        </th>
                        <th className="px-4 py-3.5 font-semibold">Detail</th>
                        <th className="px-5 py-3.5 font-semibold">
                          Recorded by
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                      {moves.map((m) => (
                        <tr
                          key={`${m.kind}-${m.id}`}
                          className="transition-colors hover:bg-slate-50/70 dark:hover:bg-white/[0.03]"
                        >
                          <td className="px-5 py-3.5 whitespace-nowrap text-slate-500 tabular-nums dark:text-slate-400">
                            {new Date(m.created_at).toLocaleString(undefined, {
                              dateStyle: "medium",
                              timeStyle: "short",
                            })}
                          </td>
                          <td className="px-4 py-3.5">
                            <Badge
                              tone={
                                m.kind === "PRODUCED" ? "emerald" : "amber"
                              }
                            >
                              {m.kind === "PRODUCED" ? "PRODUCED" : "USED"}
                            </Badge>
                          </td>
                          <td className="px-4 py-3.5 text-right font-display font-bold tabular-nums">
                            {fmtNum(m.qty)}{" "}
                            <span className="text-xs font-normal text-slate-400">
                              {m.unit_of_measure}
                            </span>
                          </td>
                          <td className="px-4 py-3.5 text-xs text-slate-500 dark:text-slate-400">
                            {m.kind === "PRODUCED"
                              ? m.reason
                              : (m.trade_party_name ?? "—")}
                          </td>
                          <td className="px-5 py-3.5 text-slate-500 dark:text-slate-400">
                            {m.created_by_name ?? "—"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          </>
        )}
      </div>
    </DashboardLayout>
  );
}
