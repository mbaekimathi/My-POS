import {
  BellRing,
  CirclePause,
  CirclePlay,
  FileDown,
  ImagePlus,
  Layers,
  Package,
  PackagePlus,
  Pencil,
  Printer,
  Search,
  Share2,
  Tag,
  ToggleLeft,
  ToggleRight,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import CategoryImageModal from "../components/CategoryImageModal";
import CodePromptModal from "../components/CodePromptModal";
import ComboFormModal from "../components/ComboFormModal";
import DashboardLayout from "../components/DashboardLayout";
import ItemFormModal from "../components/ItemFormModal";
import PageHero from "../components/PageHero";
import { Badge, Button, Card, ErrorState, Spinner } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useStockFeed } from "../context/StockFeedContext";
import { useToast } from "../context/ToastContext";
import StockBranchPicker from "../components/StockBranchPicker";
import { api, roleBase } from "../lib/api";
import { downloadPdf, printPdf, sharePdf } from "../lib/pdf";
import { useStockBranch, withStockBranch } from "../lib/stockBranch";
import { useFeatureSections } from "../lib/sections";
import { LAST_STORE_SECTION_KEY, storeNav } from "../lib/storeNav";

const fmtNum = (v) =>
  Number(v).toLocaleString(undefined, { maximumFractionDigits: 6 });

const lowStockActive = (item) =>
  item.low_stock_alert &&
  item.track_stock &&
  Number(item.stock_qty ?? 0) <= Number(item.low_stock_level ?? 0);

const chipCls =
  "rounded-md px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ring-1 ring-inset";

const fieldCls =
  "w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 shadow-sm transition-all placeholder:text-slate-400 hover:border-slate-300 focus:outline-none focus:ring-4 focus:border-indigo-500 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:placeholder:text-slate-500 dark:hover:border-white/20 dark:focus:border-indigo-400";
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
  const feats = useFeatureSections();
  const [stockBranch, setStockBranch] = useStockBranch(user);
  const itemLabel = section === "COUNTER" ? "Counter Item" : "Shelf Item";

  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [comboOpen, setComboOpen] = useState(false);
  const [editingCombo, setEditingCombo] = useState(null);
  const [codeAction, setCodeAction] = useState(null);
  const [imageTarget, setImageTarget] = useState(null);
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(null);

  const load = useCallback(
    async ({ silent = false } = {}) => {
      if (!silent) setLoading(true);
      try {
        setItems(
          await api(
            withStockBranch(
              `/items/?section=${section}&include_suspended=1`,
              stockBranch
            )
          )
        );
        setLoadError(null);
      } catch (err) {
        setLoadError(err.message);
        if (!silent) toast.error(err.message);
      } finally {
        setLoading(false);
      }
    },
    [section, toast, stockBranch]
  );

  useEffect(() => {
    load();
  }, [load]);

  const feed = useStockFeed();
  useEffect(() => {
    if (feed?.version != null) load({ silent: true });
  }, [feed?.version, load]);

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

  const trackable = items;
  const allTracked =
    trackable.length > 0 && trackable.every((i) => i.track_stock);

  const mergeItem = (updated) =>
    setItems((prev) =>
      prev.map((i) => (i.id === updated.id ? { ...i, ...updated } : i))
    );

  const codePrompt = () => {
    if (!codeAction) return {};
    if (codeAction.kind === "bulk") {
      const target = !allTracked;
      return {
        title: target
          ? "Enable stock tracking for all"
          : "Disable stock tracking for all",
        hint: `This turns stock tracking ${target ? "ON" : "OFF"} for all ${
          trackable.length
        } ${section === "COUNTER" ? "counter" : "shelf"} item${
          trackable.length !== 1 ? "s" : ""
        }. Enter your 6-digit code to confirm.`,
        endpoint: withStockBranch("/items/track-stock/", stockBranch),
        method: "POST",
        extraBody: { section, track_stock: target },
        submitLabel: "Sign & apply",
        onDone: async () => {
          toast.success(
            `Stock tracking ${target ? "enabled" : "disabled"} on all items.`
          );
          setCodeAction(null);
          await load();
        },
      };
    }
    const { item, kind } = codeAction;
    if (kind === "track") {
      const target = !item.track_stock;
      return {
        title: `${target ? "Enable" : "Disable"} stock tracking`,
        hint: `"${item.name}" — enter your 6-digit code to turn stock tracking ${
          target ? "on" : "off"
        }.`,
        endpoint: withStockBranch(`/items/${item.id}/`, stockBranch),
        method: "PATCH",
        extraBody: { track_stock: target },
        submitLabel: "Sign & save",
        onDone: (updated) => {
          mergeItem(updated);
          toast.success(
            `Stock tracking ${
              updated.track_stock ? "enabled" : "disabled"
            } for "${updated.name}".`
          );
          setCodeAction(null);
        },
      };
    }
    const target = !item.is_suspended;
    return {
      title: target ? "Suspend item" : "Reactivate item",
      hint: `"${item.name}" — enter your 6-digit code to ${
        target ? "suspend" : "reactivate"
      } it.`,
      endpoint: withStockBranch(`/items/${item.id}/`, stockBranch),
      method: "PATCH",
      extraBody: { is_suspended: target },
      submitLabel: "Sign & save",
      onDone: (updated) => {
        mergeItem(updated);
        toast.success(
          updated.is_suspended
            ? `"${updated.name}" suspended.`
            : `"${updated.name}" reactivated.`
        );
        setCodeAction(null);
      },
    };
  };

  const query = search.trim().toUpperCase();
  const visible = items.filter(
    (i) =>
      !query ||
      i.name.includes(query) ||
      (i.description ?? "").toUpperCase().includes(query) ||
      (i.category?.name ?? "").includes(query)
  );

  const grouped = visible.reduce((acc, item) => {
    const key = item.category?.name ?? "UNCATEGORIZED";
    (acc[key] ??= []).push(item);
    return acc;
  }, {});

  const activeCount = items.filter((i) => !i.is_suspended).length;

  /* ---------- items PDF report ---------- */

  const pdfName = `${section.toLowerCase()}-items-report.pdf`;
  const pdfPath = () =>
    withStockBranch(
      `/reports/items/pdf/?section=${section}` +
        (query ? `&q=${encodeURIComponent(search.trim())}` : ""),
      stockBranch
    );

  const run = (key, fn, messages = {}) => async () => {
    setBusy(key);
    try {
      const msg = messages[await fn()];
      if (msg) toast.success(msg);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };

  const reportActions = (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        variant="secondary"
        size="sm"
        loading={busy === "share"}
        onClick={run("share", () =>
          sharePdf(pdfPath(), pdfName, { title }), {
          copied: "Report details copied to clipboard.",
          downloaded:
            "Sharing isn't available on this browser — the PDF was downloaded instead.",
        })}
      >
        <Share2 className="h-3.5 w-3.5" />
        Share
      </Button>
      <Button
        variant="secondary"
        size="sm"
        loading={busy === "download"}
        onClick={run("download", () => downloadPdf(pdfPath(), pdfName), {
          downloaded: "Report downloaded.",
        })}
      >
        <FileDown className="h-3.5 w-3.5" />
        Download
      </Button>
      <Button
        size="sm"
        loading={busy === "print"}
        onClick={run("print", () => printPdf(pdfPath(), pdfName), {
          printed: "Report sent to the printer.",
          shared: "Use the share sheet to print or save the report.",
          downloaded:
            "Printing isn't available on this browser — the PDF was downloaded instead.",
        })}
      >
        <Printer className="h-3.5 w-3.5" />
        Print
      </Button>
    </div>
  );

  const [itemLink, ...restNav] = storeNav(base, section, feats);
  const nav = [
    ...(itemLink ? [itemLink] : []),
    {
      icon: PackagePlus,
      label: `Register ${itemLabel}`,
      active: modalOpen && !editing,
      onClick: openRegister,
    },
    ...(section === "COUNTER"
      ? [
          {
            icon: Layers,
            label: "New Combination",
            active: comboOpen && !editingCombo,
            onClick: openCombo,
          },
        ]
      : []),
    ...restNav,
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

  const trackSwitch = (item) => (
    <button
      type="button"
      role="switch"
      aria-checked={item.track_stock}
      aria-label={`Stock tracking for ${item.name}`}
      onClick={() => setCodeAction({ kind: "track", item })}
      title={`Stock tracking ${item.track_stock ? "on" : "off"}${
        item.updated_by_name
          ? ` — last changed by ${item.updated_by_name}`
          : ""
      }`}
      className={`relative mx-auto block h-5 w-9 rounded-full transition-colors duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
        item.track_stock ? "bg-indigo-600" : "bg-slate-300 dark:bg-white/15"
      }`}
    >
      <span
        className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all duration-200 ${
          item.track_stock ? "left-[1.125rem]" : "left-0.5"
        }`}
      />
    </button>
  );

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
        onClick={() => setCodeAction({ kind: "suspend", item })}
        className={`rounded-lg p-2 transition-colors ${
          item.is_suspended
            ? "text-slate-400 hover:bg-emerald-50 hover:text-emerald-500 dark:hover:bg-emerald-500/10"
            : "text-slate-400 hover:bg-amber-50 hover:text-amber-500 dark:hover:bg-amber-500/10"
        }`}
        aria-label={
          item.is_suspended ? `Reactivate ${item.name}` : `Suspend ${item.name}`
        }
        title={item.is_suspended ? "Reactivate" : "Suspend"}
      >
        {item.is_suspended ? (
          <CirclePlay className="h-4 w-4" />
        ) : (
          <CirclePause className="h-4 w-4" />
        )}
      </button>
    </>
  );

  // The category header's shared bits — badge, the shared image (when
  // every item carries the same one), the count and the "image for all"
  // button — used by both the mobile header bar and the table's row.
  const groupHeaderInner = (categoryName, groupItems) => {
    const category = groupItems[0]?.category;
    const shared =
      groupItems[0]?.image &&
      groupItems.every((i) => i.image === groupItems[0].image)
        ? groupItems[0].image
        : null;
    return (
      <>
        <Badge tone="violet">{categoryName}</Badge>
        {shared && (
          <img
            src={shared}
            alt=""
            className="h-6 w-6 rounded-md object-cover ring-1 ring-slate-200 dark:ring-white/10"
          />
        )}
        <span className="text-xs text-slate-400">
          {groupItems.length} item{groupItems.length !== 1 && "s"}
        </span>
        {category?.id && (
          <button
            type="button"
            onClick={() =>
              setImageTarget({
                category,
                count: groupItems.length,
                image: shared,
              })
            }
            title={`Set an image for every item in ${category.name}`}
            className="ml-auto flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-semibold text-slate-500 transition-colors hover:border-indigo-300 hover:text-indigo-600 dark:border-white/10 dark:text-slate-400 dark:hover:border-indigo-400 dark:hover:text-indigo-400"
          >
            <ImagePlus className="h-3.5 w-3.5" />
            Image
          </button>
        )}
      </>
    );
  };

  const groupHeader = (categoryName, groupItems, gi) => (
    <div
      className={`flex items-center gap-2 bg-slate-50/70 px-4 py-2.5 sm:px-5 dark:bg-white/[0.03] ${
        gi > 0
          ? "border-t-2 border-slate-200/80 dark:border-white/10"
          : ""
      }`}
    >
      {groupHeaderInner(categoryName, groupItems)}
    </div>
  );

  return (
    <DashboardLayout nav={nav} title={title}>
      <div className="mx-auto max-w-4xl">
        <PageHero icon={TitleIcon} title={title} sub={blurb}>
          {reportActions}
        </PageHero>

        {/* Registered items */}
        <Card className="overflow-hidden">
          <div className="flex flex-wrap items-center gap-3 border-b border-slate-200/80 px-5 py-4 dark:border-white/5">
            <div className="flex items-center gap-2.5">
              <Tag className="h-4.5 w-4.5 text-indigo-600 dark:text-indigo-400" />
              <h3 className="font-display font-semibold">Registered items</h3>
            </div>
            <StockBranchPicker
              branch={stockBranch}
              onChange={setStockBranch}
            />
            <div className="relative min-w-44 flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value.toUpperCase())}
                placeholder={`SEARCH ${itemLabel.toUpperCase()}S`}
                autoComplete="off"
                className={`${fieldCls} py-2 pl-9 uppercase`}
              />
            </div>
            <div className="flex items-center gap-2">
              {trackable.length > 0 && (
                <button
                  type="button"
                  onClick={() => setCodeAction({ kind: "bulk" })}
                  title={`Turn stock tracking ${allTracked ? "off" : "on"} for every item`}
                  className="flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-500 transition-colors hover:border-indigo-300 hover:text-indigo-600 dark:border-white/10 dark:text-slate-400 dark:hover:border-indigo-400 dark:hover:text-indigo-400"
                >
                  {allTracked ? (
                    <ToggleRight className="h-4 w-4 text-indigo-500" />
                  ) : (
                    <ToggleLeft className="h-4 w-4" />
                  )}
                  {allTracked ? "Untrack all" : "Track all"}
                </button>
              )}
              {items.length > activeCount && (
                <Badge tone="rose">{items.length - activeCount} suspended</Badge>
              )}
              <Badge tone="indigo">{visible.length}</Badge>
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
          ) : visible.length === 0 ? (
            <div className="flex flex-col items-center gap-2 px-6 py-16 text-center">
              <Package className="h-10 w-10 text-slate-300 dark:text-slate-600" />
              <p className="text-sm font-medium text-slate-500 dark:text-slate-400">
                No items match “{search.trim()}”.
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
                              <button
                                type="button"
                                role="switch"
                                aria-checked={item.track_stock}
                                onClick={() =>
                                  setCodeAction({ kind: "track", item })
                                }
                                title={`Stock tracking ${
                                  item.track_stock ? "on" : "off"
                                }`}
                                className={`${chipCls} ${
                                  item.track_stock
                                    ? chipTones.qty
                                    : "bg-slate-100 text-slate-400 ring-slate-400/20 dark:bg-white/5 dark:text-slate-500 dark:ring-white/10"
                                }`}
                              >
                                {item.track_stock
                                  ? `Qty ${fmtNum(item.stock_qty)}`
                                  : `Qty ${fmtNum(item.stock_qty)} · OFF`}
                              </button>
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
                      <th className="w-24 px-4 py-3.5 text-center font-semibold">
                        Tracking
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
                          <td colSpan={6} className="px-5 py-2.5">
                            <div className="flex items-center gap-2">
                              {groupHeaderInner(categoryName, groupItems)}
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
                              {item.track_serials && (
                                <span
                                  className="mr-1.5 rounded bg-slate-100 px-1 py-0.5 text-[9px] font-bold text-slate-500 dark:bg-white/10 dark:text-slate-300"
                                  title="Serial tracked"
                                >
                                  SN
                                </span>
                              )}
                              {fmtNum(item.stock_qty)}
                            </td>
                            <td className="whitespace-nowrap px-4 py-3.5 text-center">
                              {trackSwitch(item)}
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
        stockBranch={stockBranch}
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
        stockBranch={stockBranch}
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
      <CodePromptModal
        open={!!codeAction}
        onClose={() => setCodeAction(null)}
        {...codePrompt()}
      />
      <CategoryImageModal
        open={!!imageTarget}
        category={imageTarget?.category}
        itemCount={imageTarget?.count ?? 0}
        currentImage={imageTarget?.image ?? null}
        stockBranch={stockBranch}
        onClose={() => setImageTarget(null)}
        onSaved={async (res, removed) => {
          toast.success(
            removed
              ? `Image removed from ${res.updated} item${
                  res.updated !== 1 ? "s" : ""
                }.`
              : `Image applied to ${res.updated} item${
                  res.updated !== 1 ? "s" : ""
                } — edit an item to change or remove it.`
          );
          setImageTarget(null);
          await load();
        }}
      />
    </DashboardLayout>
  );
}
