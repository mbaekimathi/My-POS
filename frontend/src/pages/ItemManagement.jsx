import {
  BellRing,
  CirclePause,
  CirclePlay,
  ClipboardPlus,
  Layers,
  Package,
  PackagePlus,
  Pencil,
  Tag,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import ComboFormModal from "../components/ComboFormModal";
import DashboardLayout from "../components/DashboardLayout";
import ItemFormModal from "../components/ItemFormModal";
import RequisitionModal from "../components/RequisitionModal";
import { Badge, Card, ErrorState, Spinner } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { api, roleBase } from "../lib/api";
import { LAST_STORE_SECTION_KEY, storeNav } from "../lib/storeNav";

const fmtNum = (v) =>
  Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 });

const lowStockActive = (item) =>
  item.low_stock_alert &&
  item.track_stock &&
  Number(item.stock_qty ?? 0) <= Number(item.low_stock_level ?? 0);

const chipCls =
  "rounded-md px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ring-1 ring-inset";
const chipTones = {
  unit: "bg-indigo-100 text-indigo-700 ring-indigo-600/20 dark:bg-indigo-500/15 dark:text-indigo-400 dark:ring-indigo-400/20",
  min: "bg-emerald-100 text-emerald-700 ring-emerald-600/20 dark:bg-emerald-500/15 dark:text-emerald-400 dark:ring-emerald-400/20",
  qty: "bg-amber-100 text-amber-700 ring-amber-600/20 dark:bg-amber-500/15 dark:text-amber-400 dark:ring-amber-400/20",
  serials:
    "bg-slate-100 text-slate-600 ring-slate-500/10 dark:bg-white/10 dark:text-slate-300 dark:ring-white/10",
};

export default function ItemManagement({ section, title, icon: TitleIcon, blurb }) {
  const { user } = useAuth();
  const toast = useToast();
  const base = roleBase(user);
  const itemLabel = section === "COUNTER" ? "Counter Item" : "Shelf Item";

  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [comboOpen, setComboOpen] = useState(false);
  const [editingCombo, setEditingCombo] = useState(null);
  const [reqOpen, setReqOpen] = useState(false);
  const [busyId, setBusyId] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setItems(await api(`/items/?section=${section}`));
      setLoadError(null);
    } catch (err) {
      setLoadError(err.message);
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [section, toast]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    sessionStorage.setItem(LAST_STORE_SECTION_KEY, section);
  }, [section]);

  const openRegister = () => {
    setEditing(null);
    setModalOpen(true);
  };

  const openCombo = () => {
    setEditingCombo(null);
    setComboOpen(true);
  };

  const openEdit = (item) => {
    if (item.components?.length) {
      setEditingCombo(item);
      setComboOpen(true);
      return;
    }
    setEditing(item);
    setModalOpen(true);
  };

  const toggleSuspend = async (item) => {
    setBusyId(item.id);
    try {
      const updated = await api(`/items/${item.id}/`, {
        method: "PATCH",
        body: { is_suspended: !item.is_suspended },
      });
      setItems((prev) =>
        prev.map((i) => (i.id === item.id ? { ...i, ...updated } : i))
      );
      toast.success(
        updated.is_suspended
          ? `"${updated.name}" suspended.`
          : `"${updated.name}" reactivated.`
      );
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusyId(null);
    }
  };

  const grouped = items.reduce((acc, item) => {
    const key = item.category?.name ?? "UNCATEGORIZED";
    (acc[key] ??= []).push(item);
    return acc;
  }, {});

  const activeCount = items.filter((i) => !i.is_suspended).length;

  const nav = [
    ...storeNav(base, section),
    ...(section === "COUNTER"
      ? [
          {
            icon: Layers,
            label: "New Combination",
            active: comboOpen && !editingCombo,
            onClick: openCombo,
          },
        ]
      : [
          {
            icon: ClipboardPlus,
            label: "New Requisition",
            active: reqOpen,
            onClick: () => setReqOpen(true),
          },
        ]),
    {
      icon: PackagePlus,
      label: `Register ${itemLabel}`,
      active: modalOpen && !editing,
      onClick: openRegister,
    },
  ];

  const lowStockBadge = (item) =>
    item.low_stock_alert ? (
      <BellRing
        className={`h-3.5 w-3.5 shrink-0 ${
          lowStockActive(item)
            ? "text-amber-500"
            : "text-slate-300 dark:text-slate-600"
        }`}
        aria-label={`Low stock alert at ${fmtNum(item.low_stock_level)}`}
      />
    ) : null;

  const itemThumb = (item) =>
    item.image ? (
      <img
        src={item.image}
        alt={item.name}
        className="h-11 w-11 shrink-0 rounded-lg object-cover ring-1 ring-slate-200 dark:ring-white/10"
      />
    ) : (
      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-indigo-500/10 to-violet-500/10 text-indigo-500 dark:from-indigo-500/15 dark:to-violet-500/15 dark:text-indigo-400">
        <Package className="h-5 w-5" />
      </span>
    );

  const comboLine = (item) =>
    item.components?.length ? (
      <p className="truncate text-xs text-indigo-500 dark:text-indigo-400">
        {item.components
          .map((c) => `${fmtNum(c.portions)} x ${c.item_name}`)
          .join(" + ")}
      </p>
    ) : null;

  const itemActions = (item) => (
    <>
      <button
        type="button"
        onClick={() => openEdit(item)}
        className="rounded-lg p-2 text-slate-400 transition-colors hover:bg-indigo-50 hover:text-indigo-500 dark:hover:bg-indigo-500/10"
        aria-label={`Edit ${item.name}`}
      >
        <Pencil className="h-4 w-4" />
      </button>
      <button
        type="button"
        onClick={() => toggleSuspend(item)}
        disabled={busyId === item.id}
        className={`rounded-lg p-2 transition-colors disabled:opacity-50 ${
          item.is_suspended
            ? "text-slate-400 hover:bg-emerald-50 hover:text-emerald-500 dark:hover:bg-emerald-500/10"
            : "text-slate-400 hover:bg-amber-50 hover:text-amber-500 dark:hover:bg-amber-500/10"
        }`}
        aria-label={
          item.is_suspended ? `Reactivate ${item.name}` : `Suspend ${item.name}`
        }
        title={item.is_suspended ? "Reactivate" : "Suspend"}
      >
        {busyId === item.id ? (
          <Spinner className="h-4 w-4" />
        ) : item.is_suspended ? (
          <CirclePlay className="h-4 w-4" />
        ) : (
          <CirclePause className="h-4 w-4" />
        )}
      </button>
    </>
  );

  const groupHeader = (categoryName, groupItems, gi) => (
    <div
      className={`flex items-center gap-2 bg-slate-50/70 px-4 py-2.5 sm:px-5 dark:bg-white/[0.03] ${
        gi > 0
          ? "border-t-2 border-slate-200/80 dark:border-white/10"
          : ""
      }`}
    >
      <Badge tone="violet">{categoryName}</Badge>
      <span className="text-xs text-slate-400">
        {groupItems.length} item{groupItems.length !== 1 && "s"}
      </span>
    </div>
  );

  return (
    <DashboardLayout nav={nav} title={title}>
      <div className="mx-auto max-w-4xl">
        <div className="mb-6 flex items-start gap-3.5">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-600 to-violet-600 text-white shadow-md shadow-indigo-600/25">
            <TitleIcon className="h-5.5 w-5.5" />
          </span>
          <div>
            <h2 className="font-display text-xl font-bold sm:text-2xl">{title}</h2>
            <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
              {blurb}
            </p>
          </div>
        </div>

        {/* Registered items */}
        <Card className="overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-200/80 px-5 py-4 dark:border-white/5">
            <div className="flex items-center gap-2.5">
              <Tag className="h-4.5 w-4.5 text-indigo-600 dark:text-indigo-400" />
              <h3 className="font-display font-semibold">Registered items</h3>
            </div>
            <div className="flex items-center gap-2">
              {items.length > activeCount && (
                <Badge tone="rose">{items.length - activeCount} suspended</Badge>
              )}
              <Badge tone="indigo">{items.length}</Badge>
            </div>
          </div>

          {loading ? (
            <div className="flex justify-center py-16">
              <Spinner />
            </div>
          ) : loadError && items.length === 0 ? (
            <ErrorState message={loadError} onRetry={load} />
          ) : items.length === 0 ? (
            <div className="flex flex-col items-center gap-2 px-6 py-16 text-center">
              <Package className="h-10 w-10 text-slate-300 dark:text-slate-600" />
              <p className="text-sm font-medium text-slate-500 dark:text-slate-400">
                No items registered yet.
              </p>
              <p className="text-xs text-slate-400 dark:text-slate-500">
                Use “Register {itemLabel}” in the sidebar to add the first item
                in this section.
              </p>
            </div>
          ) : (
            <>
              {/* Mobile: stacked rows */}
              <div className="sm:hidden">
                {Object.entries(grouped).map(([categoryName, groupItems], gi) => (
                  <div key={categoryName}>
                    {groupHeader(categoryName, groupItems, gi)}
                    <ul className="divide-y divide-slate-100 dark:divide-white/5">
                      {groupItems.map((item) => (
                        <li
                          key={item.id}
                          className={`flex items-center gap-3 px-4 py-3.5 transition-colors hover:bg-slate-50 dark:hover:bg-white/[0.03] ${
                            item.is_suspended ? "opacity-50" : ""
                          }`}
                        >
                          {itemThumb(item)}
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <p className="truncate text-sm font-semibold">
                                {item.name}
                              </p>
                              {lowStockBadge(item)}
                              {item.is_suspended && (
                                <Badge tone="rose">SUSPENDED</Badge>
                              )}
                            </div>
                            <div className="mt-1.5 flex flex-wrap items-center gap-1">
                              {item.unit_of_measure && (
                                <span className={`${chipCls} ${chipTones.unit}`}>
                                  {item.unit_of_measure}
                                </span>
                              )}
                              {item.for_sale && (
                                <span className={`${chipCls} ${chipTones.min}`}>
                                  Min {fmtNum(item.min_selling_price)}
                                </span>
                              )}
                              {item.track_serials && (
                                <span
                                  className={`${chipCls} ${chipTones.serials}`}
                                >
                                  SN
                                </span>
                              )}
                              {item.track_stock && (
                                <span className={`${chipCls} ${chipTones.qty}`}>
                                  Qty {fmtNum(item.stock_qty)}
                                </span>
                              )}
                            </div>
                            {item.description && (
                              <p className="mt-1 truncate text-xs text-slate-400">
                                {item.description}
                              </p>
                            )}
                            {comboLine(item)}
                          </div>
                          <div className="flex shrink-0 flex-col gap-0.5">
                            {itemActions(item)}
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>

              {/* Tablet / desktop: full column table */}
              <div className="hidden overflow-x-auto scroll-slim sm:block">
                <table className="w-full table-fixed text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200/80 bg-slate-50/60 text-xs uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                      <th className="px-5 py-3.5 font-semibold">{itemLabel}</th>
                      <th className="w-24 px-4 py-3.5 font-semibold">Unit</th>
                      <th className="w-24 px-4 py-3.5 text-right font-semibold">
                        Min price
                      </th>
                      <th className="w-20 px-4 py-3.5 text-right font-semibold">
                        Stock
                      </th>
                      <th className="w-[92px] px-5 py-3.5 text-right font-semibold">
                        Actions
                      </th>
                    </tr>
                  </thead>
                  {Object.entries(grouped).map(
                    ([categoryName, groupItems], gi) => (
                      <tbody
                        key={categoryName}
                        className="divide-y divide-slate-100 dark:divide-white/5"
                      >
                        <tr
                          className={`bg-slate-50/70 dark:bg-white/[0.03] ${
                            gi > 0
                              ? "border-t-2 border-slate-200/80 dark:border-white/10"
                              : ""
                          }`}
                        >
                          <td colSpan={5} className="px-5 py-2.5">
                            <div className="flex items-center gap-2">
                              <Badge tone="violet">{categoryName}</Badge>
                              <span className="text-xs text-slate-400">
                                {groupItems.length} item
                                {groupItems.length !== 1 && "s"}
                              </span>
                            </div>
                          </td>
                        </tr>
                        {groupItems.map((item) => (
                          <tr
                            key={item.id}
                            className={`align-middle transition-colors hover:bg-slate-50/70 dark:hover:bg-white/[0.03] ${
                              item.is_suspended ? "opacity-50" : ""
                            }`}
                          >
                            <td className="px-5 py-3.5">
                              <div className="flex items-center gap-3.5">
                                {itemThumb(item)}
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2">
                                    <p className="truncate text-sm font-semibold">
                                      {item.name}
                                    </p>
                                    {lowStockBadge(item)}
                                    {item.is_suspended && (
                                      <Badge tone="rose">SUSPENDED</Badge>
                                    )}
                                  </div>
                                  {item.description && (
                                    <p className="truncate text-xs text-slate-400">
                                      {item.description}
                                    </p>
                                  )}
                                  {comboLine(item)}
                                </div>
                              </div>
                            </td>
                            <td className="whitespace-nowrap px-4 py-3.5">
                              <span
                                className={`${chipCls} ${chipTones.unit}`}
                              >
                                {item.unit_of_measure || "—"}
                              </span>
                            </td>
                            <td className="whitespace-nowrap px-4 py-3.5 text-right text-xs font-medium tabular-nums text-emerald-600 dark:text-emerald-400">
                              {item.for_sale ? (
                                fmtNum(item.min_selling_price)
                              ) : (
                                <span className="text-slate-300 dark:text-slate-600">
                                  —
                                </span>
                              )}
                            </td>
                            <td className="whitespace-nowrap px-4 py-3.5 text-right text-xs font-medium tabular-nums text-amber-600 dark:text-amber-400">
                              {item.track_stock ? (
                                <>
                                  {item.track_serials && (
                                    <span
                                      className="mr-1.5 rounded bg-slate-100 px-1 py-0.5 text-[9px] font-bold text-slate-500 dark:bg-white/10 dark:text-slate-300"
                                      title="Serial tracked"
                                    >
                                      SN
                                    </span>
                                  )}
                                  {fmtNum(item.stock_qty)}
                                </>
                              ) : (
                                <span className="text-slate-300 dark:text-slate-600">
                                  —
                                </span>
                              )}
                            </td>
                            <td className="px-5 py-3.5">
                              <div className="flex items-center justify-end gap-1">
                                {itemActions(item)}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    )
                  )}
                </table>
              </div>
            </>
          )}
        </Card>
      </div>

      <ItemFormModal
        section={section}
        open={modalOpen}
        editing={editing}
        onClose={() => setModalOpen(false)}
        onSaved={async (saved) => {
          toast.success(
            editing
              ? `"${saved.name}" updated successfully.`
              : `"${saved.name}" registered successfully.`
          );
          setModalOpen(false);
          await load();
        }}
      />
      <ComboFormModal
        section={section}
        open={comboOpen}
        editing={editingCombo}
        items={items}
        onClose={() => setComboOpen(false)}
        onSaved={async (saved) => {
          toast.success(
            editingCombo
              ? `"${saved.name}" updated successfully.`
              : `"${saved.name}" registered successfully.`
          );
          setComboOpen(false);
          await load();
        }}
      />
      <RequisitionModal
        section={section}
        open={reqOpen}
        onClose={() => setReqOpen(false)}
        onCreated={() => {
          setReqOpen(false);
          toast.success("Requisition submitted successfully.");
        }}
        onItemRegistered={load}
      />
    </DashboardLayout>
  );
}
