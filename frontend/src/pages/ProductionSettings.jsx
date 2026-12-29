import {
  ArrowLeftRight,
  Boxes,
  Check,
  ChevronDown,
  FileDown,
  Link2,
  Plus,
  Printer,
  Search,
  Settings2,
  Share2,
  ShoppingBasket,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import DashboardLayout from "../components/DashboardLayout";
import PageHero from "../components/PageHero";
import { Badge, Button, Card, ErrorState, Spinner } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import StockBranchPicker from "../components/StockBranchPicker";
import { api, roleBase } from "../lib/api";
import { cleanQty, qtyInput } from "../lib/num";
import {
  featureEnabled,
  preferredStoreSection,
  useFeatureSections,
} from "../lib/sections";
import { useStockBranch, withStockBranch } from "../lib/stockBranch";
import { downloadPdf, printPdf, sharePdf } from "../lib/pdf";
import { productionNav } from "../lib/storeNav";

const fmtNum = (v) =>
  Number(v).toLocaleString(undefined, { maximumFractionDigits: 6 });

const TABS = [
  { key: "SHELF", label: "Shelf → Counter", icon: Boxes },
  { key: "COUNTER", label: "Counter → Shelf", icon: ShoppingBasket },
];

const fieldCls =
  "w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 shadow-sm transition-all placeholder:text-slate-400 hover:border-slate-300 focus:outline-none focus:ring-4 focus:border-amber-500 focus:ring-amber-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:placeholder:text-slate-500 dark:hover:border-white/20 dark:focus:border-amber-400";

const qtyCls =
  "w-28 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm text-right tabular-nums text-slate-900 shadow-sm transition-all focus:outline-none focus:ring-2 focus:border-amber-500 focus:ring-amber-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:focus:border-amber-400";

function CheckSquare({ checked }) {
  return (
    <span
      className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors ${
        checked
          ? "border-amber-500 bg-amber-500 text-white"
          : "border-slate-300 bg-white dark:border-white/20 dark:bg-white/5"
      }`}
    >
      {checked && <Check className="h-3 w-3" strokeWidth={3} />}
    </span>
  );
}

function firstErr(d) {
  if (!d) return null;
  if (typeof d === "string") return d;
  if (Array.isArray(d)) return firstErr(d[0]);
  if (typeof d === "object") return firstErr(Object.values(d)[0]);
  return String(d);
}

export default function ProductionSettings() {
  const { user } = useAuth();
  const toast = useToast();
  const base = roleBase(user);
  const [stockBranch, setStockBranch] = useStockBranch(user);
  const nav = useMemo(() => productionNav(base), [base]);

  const [items, setItems] = useState([]);
  const [links, setLinks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);

  const [tabPick, setTab] = useState("SHELF");
  const feats = useFeatureSections();
  // A switched-off store half can't be a link side — its tab hides and
  // the pick falls back to the enabled section.
  const tab = preferredStoreSection(feats, tabPick);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState({ SHELF: null, COUNTER: null });
  const [drafts, setDrafts] = useState({});
  const [busyLink, setBusyLink] = useState(null);
  const [newItemIds, setNewItemIds] = useState(new Set());
  const [newYields, setNewYields] = useState({});
  const [itemQuery, setItemQuery] = useState("");
  const [pickerOpen, setPickerOpen] = useState(false);
  const [highlight, setHighlight] = useState(-1);
  const [dropPos, setDropPos] = useState(null);
  const pickerRef = useRef(null);
  const dropRef = useRef(null);
  const [newQty, setNewQty] = useState("");
  const [adding, setAdding] = useState(false);
  const [busyNew, setBusyNew] = useState(null);
  const [formError, setFormError] = useState(null);
  const [pdfBusy, setPdfBusy] = useState(null); // share | download | print

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [itemData, linkData] = await Promise.all([
        api(withStockBranch("/items/", stockBranch)),
        api(withStockBranch("/production-links/", stockBranch)),
      ]);
      setItems(itemData);
      setLinks(linkData);
      setLoadError(null);
    } catch (err) {
      setLoadError(err.message);
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [toast, stockBranch]);

  useEffect(() => {
    load();
  }, [load]);

  const itemsById = useMemo(
    () => Object.fromEntries(items.map((i) => [i.id, i])),
    [items]
  );

  const sectionItems = useMemo(
    () => items.filter((i) => i.section === tab),
    [items, tab]
  );

  const linkCounts = useMemo(() => {
    const counts = {};
    for (const l of links) {
      const key = tab === "SHELF" ? l.shelf_item : l.counter_item;
      counts[key] = (counts[key] ?? 0) + 1;
    }
    return counts;
  }, [links, tab]);

  const query = search.trim().toUpperCase();
  const visible = sectionItems.filter(
    (i) =>
      !query ||
      i.name.includes(query) ||
      (i.category?.name ?? "").includes(query)
  );

  const selectedId = selected[tab];
  const selectedItem = selectedId ? itemsById[selectedId] : null;

  useEffect(() => {
    if (
      !loading &&
      sectionItems.length > 0 &&
      !sectionItems.some((i) => i.id === selectedId)
    ) {
      setSelected((s) => ({ ...s, [tab]: sectionItems[0].id }));
    }
  }, [loading, sectionItems, selectedId, tab]);

  const itemLinks = useMemo(
    () =>
      links.filter((l) =>
        tab === "SHELF"
          ? l.shelf_item === selectedId
          : l.counter_item === selectedId
      ),
    [links, tab, selectedId]
  );

  const linkedIds = useMemo(
    () =>
      new Set(
        itemLinks.map((l) =>
          tab === "SHELF" ? l.counter_item : l.shelf_item
        )
      ),
    [itemLinks, tab]
  );

  const candidates = useMemo(
    () =>
      items.filter(
        (i) => i.section !== tab && !i.is_suspended && !linkedIds.has(i.id)
      ),
    [items, tab, linkedIds]
  );

  useEffect(() => {
    setNewItemIds(new Set());
    setNewYields({});
    setItemQuery("");
    setPickerOpen(false);
    setNewQty("");
    setFormError(null);
  }, [selectedId, tab]);

  const candidateQuery = itemQuery.trim().toUpperCase();
  const filteredCandidates = useMemo(
    () =>
      candidates.filter(
        (i) =>
          !candidateQuery ||
          i.name.includes(candidateQuery) ||
          (i.category?.name ?? "").includes(candidateQuery)
      ),
    [candidates, candidateQuery]
  );

  const updateDropPos = useCallback(() => {
    const rect = pickerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const spaceBelow = window.innerHeight - rect.bottom - 8;
    const spaceAbove = rect.top - 8;
    const up = spaceBelow < 180 && spaceAbove > spaceBelow;
    setDropPos({
      left: rect.left,
      width: rect.width,
      ...(up
        ? { bottom: window.innerHeight - rect.top + 6 }
        : { top: rect.bottom + 6 }),
      maxHeight: Math.max(
        140,
        Math.min(288, (up ? spaceAbove : spaceBelow) - 6)
      ),
    });
  }, []);

  useEffect(() => {
    const onDoc = (e) => {
      if (
        !pickerRef.current?.contains(e.target) &&
        !dropRef.current?.contains(e.target)
      ) {
        setPickerOpen(false);
      }
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);

  useEffect(() => {
    if (!pickerOpen) return;
    updateDropPos();
    window.addEventListener("resize", updateDropPos);
    window.addEventListener("scroll", updateDropPos, true);
    return () => {
      window.removeEventListener("resize", updateDropPos);
      window.removeEventListener("scroll", updateDropPos, true);
    };
  }, [pickerOpen, updateDropPos]);

  const allFilteredChecked =
    filteredCandidates.length > 0 &&
    filteredCandidates.every((i) => newItemIds.has(i.id));

  const toggleCandidate = (item) => {
    setNewItemIds((prev) => {
      const next = new Set(prev);
      if (next.has(item.id)) next.delete(item.id);
      else next.add(item.id);
      return next;
    });
    setNewYields((prev) => {
      if (!(item.id in prev)) return prev;
      const next = { ...prev };
      delete next[item.id];
      return next;
    });
  };

  const toggleAllFiltered = () => {
    setNewItemIds((prev) => {
      const next = new Set(prev);
      if (allFilteredChecked) {
        for (const i of filteredCandidates) next.delete(i.id);
      } else {
        for (const i of filteredCandidates) next.add(i.id);
      }
      return next;
    });
  };

  const saveLink = async (link) => {
    const raw = drafts[link.id];
    const qty = Number(raw);
    if (!(qty > 0)) {
      setFormError("Yield must be more than zero.");
      return;
    }
    setBusyLink(link.id);
    setFormError(null);
    try {
      const updated = await api(
        withStockBranch(`/production-links/${link.id}/`, stockBranch),
        {
        method: "PATCH",
        body: { yield_qty: qty },
      });
      setLinks((prev) =>
        prev.map((l) => (l.id === link.id ? updated : l))
      );
      setDrafts((prev) => {
        const next = { ...prev };
        delete next[link.id];
        return next;
      });
      toast.success("Link updated.");
    } catch (err) {
      setFormError(firstErr(err.data) ?? err.message);
    } finally {
      setBusyLink(null);
    }
  };

  const removeLink = async (link) => {
    setBusyLink(link.id);
    setFormError(null);
    try {
      await api(withStockBranch(`/production-links/${link.id}/`, stockBranch), {
        method: "DELETE",
      });
      setLinks((prev) => prev.filter((l) => l.id !== link.id));
      toast.success("Link removed.");
    } catch (err) {
      setFormError(firstErr(err.data) ?? err.message);
    } finally {
      setBusyLink(null);
    }
  };

  const yieldFor = (id) => Number(newYields[id] ?? newQty);

  const linkBody = (id, qty) =>
    tab === "SHELF"
      ? { shelf_item: selectedId, counter_item: id, yield_qty: qty }
      : { shelf_item: id, counter_item: selectedId, yield_qty: qty };

  const addOneLink = async (id) => {
    const qty = yieldFor(id);
    if (!(qty > 0)) {
      setFormError(
        `Enter a yield for ${itemsById[id]?.name ?? "this item"} (or set the default yield above).`
      );
      return;
    }
    setBusyNew(id);
    setFormError(null);
    try {
      const created = await api(
        withStockBranch("/production-links/", stockBranch),
        {
        method: "POST",
        body: linkBody(id, qty),
      });
      setLinks((prev) => [...prev, created]);
      toggleCandidate({ id });
      toast.success("Item linked.");
    } catch (err) {
      setFormError(firstErr(err.data) ?? err.message);
    } finally {
      setBusyNew(null);
    }
  };

  const addLink = async () => {
    if (newItemIds.size === 0) {
      setFormError("Select an item to link.");
      return;
    }
    const missing = [...newItemIds].filter((id) => !(yieldFor(id) > 0));
    if (missing.length) {
      const names = missing
        .slice(0, 3)
        .map((id) => itemsById[id]?.name ?? `#${id}`)
        .join(", ");
      setFormError(
        `Enter a yield for: ${names}${missing.length > 3 ? ` and ${missing.length - 3} more` : ""}.`
      );
      return;
    }
    setAdding(true);
    setFormError(null);
    try {
      const created = await Promise.all(
        [...newItemIds].map((id) =>
          api(withStockBranch("/production-links/", stockBranch), {
            method: "POST",
            body: linkBody(id, yieldFor(id)),
          })
        )
      );
      setLinks((prev) => [...prev, ...created]);
      setNewItemIds(new Set());
      setNewYields({});
      setItemQuery("");
      setNewQty("");
      toast.success(
        created.length > 1 ? `${created.length} items linked.` : "Item linked."
      );
    } catch (err) {
      setFormError(firstErr(err.data) ?? err.message);
      // Some links may have been created before the failure — resync.
      api(withStockBranch("/production-links/", stockBranch))
        .then(setLinks)
        .catch(() => {});
    } finally {
      setAdding(false);
    }
  };

  const jumpToCounterpart = (link) => {
    const otherTab = tab === "SHELF" ? "COUNTER" : "SHELF";
    const otherId =
      tab === "SHELF" ? link.counter_item : link.shelf_item;
    setSelected((s) => ({ ...s, [otherTab]: otherId }));
    setTab(otherTab);
    setSearch("");
  };

  const counterpartItem = (link) =>
    itemsById[tab === "SHELF" ? link.counter_item : link.shelf_item];

  const heading =
    tab === "SHELF"
      ? selectedItem
        ? `1 ${selectedItem.unit_of_measure} of ${selectedItem.name} produces`
        : ""
      : selectedItem
        ? `${selectedItem.name} is produced from`
        : "";

  /* ---------- requirements worksheet PDF ---------- */

  const pdfPath = withStockBranch(
    "/reports/production-requirements/pdf/",
    stockBranch
  );
  const pdfName = "production-requirements-worksheet.pdf";
  const pdfTitle = "Production Requirements Worksheet";

  const runPdf = (key, fn, messages = {}) => async () => {
    setPdfBusy(key);
    try {
      const msg = messages[await fn()];
      if (msg) toast.success(msg);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setPdfBusy(null);
    }
  };

  return (
    <DashboardLayout nav={nav} title="Production Settings">
      <div className="mx-auto max-w-5xl">
        <PageHero
          icon={Settings2}
          tone="amber"
          title="Production Settings"
          sub="Link shelf items to the counter items they produce. Changes made on one tab apply to the other automatically."
        >
          <Button
            variant="secondary"
            size="sm"
            loading={pdfBusy === "share"}
            onClick={runPdf(
              "share",
              () => sharePdf(pdfPath, pdfName, { title: pdfTitle }),
              {
                copied: "Worksheet details copied to clipboard.",
                downloaded:
                  "Sharing isn't available on this browser — the worksheet was downloaded instead.",
              }
            )}
          >
            <Share2 className="h-3.5 w-3.5" />
            Share
          </Button>
          <Button
            variant="secondary"
            size="sm"
            loading={pdfBusy === "download"}
            onClick={runPdf(
              "download",
              () => downloadPdf(pdfPath, pdfName),
              { downloaded: "Worksheet downloaded." }
            )}
          >
            <FileDown className="h-3.5 w-3.5" />
            Download
          </Button>
          <Button
            size="sm"
            loading={pdfBusy === "print"}
            onClick={runPdf("print", () => printPdf(pdfPath, pdfName), {
              printed: "Worksheet sent to the printer.",
              shared: "Use the share sheet to print or save the worksheet.",
              downloaded:
                "Printing isn't available on this browser — the worksheet was downloaded instead.",
            })}
          >
            <Printer className="h-3.5 w-3.5" />
            Print
          </Button>
        </PageHero>

        <div className="mb-5 flex flex-wrap items-center gap-3">
          <StockBranchPicker
            branch={stockBranch}
            onChange={setStockBranch}
          />
          <div className="inline-flex gap-1 rounded-xl border border-slate-200 p-1 dark:border-white/10">
          {TABS.filter((t) =>
            featureEnabled(
              feats,
              t.key === "SHELF" ? "store_shelf" : "store_counter"
            )
          ).map((t) => (
            <button
              key={t.key}
              onClick={() => {
                setTab(t.key);
                setSearch("");
              }}
              className={`flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition-colors ${
                tab === t.key
                  ? "bg-gradient-to-r from-amber-500 to-orange-600 text-white shadow-md shadow-amber-600/30"
                  : "text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-white/10"
              }`}
            >
              <t.icon className="h-4 w-4" />
              {t.label}
            </button>
          ))}
          </div>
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
        ) : (
          <div className="grid items-start gap-5 lg:grid-cols-[18rem_1fr]">
            {/* Item picker */}
            <Card className="overflow-hidden">
              <div className="border-b border-slate-200/80 px-4 py-3.5 dark:border-white/5">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    value={search}
                    onChange={(e) => setSearch(e.target.value.toUpperCase())}
                    placeholder={
                      tab === "SHELF" ? "SEARCH SHELF ITEMS" : "SEARCH COUNTER ITEMS"
                    }
                    autoComplete="off"
                    className={`${fieldCls} py-2 pl-9 uppercase`}
                  />
                </div>
              </div>
              <ul className="max-h-[28rem] divide-y divide-slate-100 overflow-y-auto scroll-slim dark:divide-white/5">
                {visible.length === 0 && (
                  <li className="px-4 py-10 text-center text-sm text-slate-400">
                    No {tab === "SHELF" ? "shelf" : "counter"} items found.
                  </li>
                )}
                {visible.map((item) => {
                  const count = linkCounts[item.id] ?? 0;
                  const active = item.id === selectedId;
                  return (
                    <li key={item.id}>
                      <button
                        onClick={() =>
                          setSelected((s) => ({ ...s, [tab]: item.id }))
                        }
                        className={`flex w-full items-center gap-3 px-4 py-3 text-left transition-colors ${
                          active
                            ? "bg-amber-50 dark:bg-amber-500/10"
                            : "hover:bg-slate-50 dark:hover:bg-white/[0.03]"
                        } ${item.is_suspended ? "opacity-50" : ""}`}
                      >
                        <div className="min-w-0 flex-1">
                          <p
                            className={`truncate text-sm font-semibold ${
                              active
                                ? "text-amber-700 dark:text-amber-400"
                                : ""
                            }`}
                          >
                            {item.name}
                          </p>
                          <p className="truncate text-xs text-slate-400">
                            {item.category?.name ?? "UNCATEGORIZED"} ·{" "}
                            {item.unit_of_measure}
                          </p>
                        </div>
                        {count > 0 && (
                          <Badge tone="amber">{count}</Badge>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </Card>

            {/* Links for the selected item */}
            <Card className="overflow-hidden">
              {!selectedItem ? (
                <p className="px-6 py-16 text-center text-sm text-slate-400">
                  Select a {tab === "SHELF" ? "shelf" : "counter"} item to
                  manage its links.
                </p>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 px-5 py-4 dark:border-white/5">
                    <div className="flex items-center gap-2.5">
                      <Link2 className="h-4.5 w-4.5 text-amber-600 dark:text-amber-400" />
                      <h3 className="font-display font-semibold">{heading}</h3>
                    </div>
                    <Badge tone="amber">{itemLinks.length}</Badge>
                  </div>

                  {itemLinks.length === 0 ? (
                    <p className="px-6 py-10 text-center text-sm text-slate-400">
                      No linked {tab === "SHELF" ? "counter" : "shelf"} items
                      yet. Add one below.
                    </p>
                  ) : (
                    <ul className="divide-y divide-slate-100 dark:divide-white/5">
                      {itemLinks.map((link) => {
                        const other = counterpartItem(link);
                        const draft = drafts[link.id];
                        const dirty =
                          draft !== undefined &&
                          Number(draft) !== Number(link.yield_qty);
                        const shelf = itemsById[link.shelf_item];
                        const counter = itemsById[link.counter_item];
                        const inverse =
                          Number(link.yield_qty) > 0
                            ? 1 / Number(link.yield_qty)
                            : null;
                        return (
                          <li
                            key={link.id}
                            className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3.5"
                          >
                            <button
                              onClick={() => jumpToCounterpart(link)}
                              title={`Open in ${tab === "SHELF" ? "Counter → Shelf" : "Shelf → Counter"} tab`}
                              className="group flex min-w-0 flex-1 items-center gap-2 text-left"
                            >
                              <div className="min-w-0">
                                <p className="truncate text-sm font-semibold group-hover:text-amber-600 dark:group-hover:text-amber-400">
                                  {other?.name ??
                                    (tab === "SHELF"
                                      ? link.counter_item_name
                                      : link.shelf_item_name)}
                                </p>
                                <p className="truncate text-xs text-slate-400">
                                  {other?.category?.name ?? "UNCATEGORIZED"}
                                </p>
                              </div>
                              <ArrowLeftRight className="h-3.5 w-3.5 shrink-0 text-slate-300 transition-colors group-hover:text-amber-500 dark:text-slate-600" />
                            </button>

                            <div className="flex items-center gap-2 text-xs text-slate-400">
                              <span className="hidden sm:inline">
                                {tab === "SHELF"
                                  ? `per 1 ${link.shelf_unit}`
                                  : `per 1 ${link.shelf_unit} ${shelf?.name ?? link.shelf_item_name}`}
                              </span>
                              <input
                                type="text"
                                inputMode="decimal"
                                value={draft ?? qtyInput(link.yield_qty)}
                                onChange={(e) =>
                                  setDrafts((prev) => ({
                                    ...prev,
                                    [link.id]: cleanQty(e.target.value),
                                  }))
                                }
                                onKeyDown={(e) =>
                                  e.key === "Enter" && dirty && saveLink(link)
                                }
                                className={qtyCls}
                                aria-label={`Yield for ${other?.name ?? "item"}`}
                              />
                              <span className="w-16 truncate font-semibold text-slate-500 dark:text-slate-300">
                                {counter?.unit_of_measure ?? link.counter_unit}
                              </span>
                            </div>

                            {tab === "COUNTER" && inverse != null && (
                              <p className="w-full text-xs text-slate-400 sm:w-auto sm:flex-1 sm:text-right">
                                ≈ {fmtNum(inverse)} {link.shelf_unit} per{" "}
                                {link.counter_unit}
                              </p>
                            )}

                            <div className="flex items-center gap-1">
                              {dirty && (
                                <button
                                  onClick={() => saveLink(link)}
                                  disabled={busyLink === link.id}
                                  className="rounded-lg p-2 text-emerald-500 transition-colors hover:bg-emerald-50 disabled:opacity-50 dark:hover:bg-emerald-500/10"
                                  aria-label="Save yield"
                                  title="Save"
                                >
                                  {busyLink === link.id ? (
                                    <Spinner className="h-4 w-4" />
                                  ) : (
                                    <Check className="h-4 w-4" />
                                  )}
                                </button>
                              )}
                              <button
                                onClick={() => removeLink(link)}
                                disabled={busyLink === link.id}
                                className="rounded-lg p-2 text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-500 disabled:opacity-50 dark:hover:bg-rose-500/10"
                                aria-label="Remove link"
                                title="Remove link"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}

                  {/* Add a new link */}
                  <div className="border-t border-slate-200/80 bg-slate-50/60 px-5 py-4 dark:border-white/5 dark:bg-white/[0.02]">
                    <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-400">
                      Link a {tab === "SHELF" ? "counter" : "shelf"} item
                    </p>
                    <div className="flex flex-wrap items-center gap-2.5">
                      <div ref={pickerRef} className="relative min-w-52 flex-1">
                        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                        <input
                          value={itemQuery}
                          onChange={(e) => {
                            setItemQuery(e.target.value.toUpperCase());
                            setPickerOpen(true);
                            setHighlight(-1);
                          }}
                          onFocus={() => setPickerOpen(true)}
                          onKeyDown={(e) => {
                            if (e.key === "Escape") {
                              setPickerOpen(false);
                            } else if (e.key === "ArrowDown") {
                              e.preventDefault();
                              setPickerOpen(true);
                              setHighlight((h) =>
                                Math.min(h + 1, filteredCandidates.length - 1)
                              );
                            } else if (e.key === "ArrowUp") {
                              e.preventDefault();
                              setHighlight((h) => Math.max(h - 1, 0));
                            } else if (e.key === "Enter" && pickerOpen) {
                              e.preventDefault();
                              const target =
                                filteredCandidates[highlight] ??
                                filteredCandidates[0];
                              if (target) toggleCandidate(target);
                            }
                          }}
                          placeholder={`Search ${tab === "SHELF" ? "counter" : "shelf"} items…`}
                          autoComplete="off"
                          role="combobox"
                          aria-expanded={pickerOpen}
                          className={`${fieldCls} pl-9 pr-14 uppercase`}
                        />
                        {itemQuery && (
                          <button
                            type="button"
                            onClick={() => {
                              setItemQuery("");
                              setHighlight(-1);
                            }}
                            className="absolute right-9 top-1/2 -translate-y-1/2 rounded-full p-0.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-white/10 dark:hover:text-slate-200"
                            aria-label="Clear search"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setPickerOpen((o) => !o)}
                          className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 transition-colors hover:text-slate-600 dark:hover:text-slate-200"
                          aria-label="Toggle item list"
                        >
                          <ChevronDown
                            className={`h-4 w-4 transition-transform ${pickerOpen ? "rotate-180" : ""}`}
                          />
                        </button>
                        {pickerOpen &&
                          dropPos &&
                          createPortal(
                            <ul
                              ref={dropRef}
                              style={{
                                position: "fixed",
                                left: dropPos.left,
                                width: dropPos.width,
                                top: dropPos.top,
                                bottom: dropPos.bottom,
                                maxHeight: dropPos.maxHeight,
                              }}
                              className="z-50 overflow-y-auto rounded-xl border border-slate-200 bg-white py-1 shadow-lg shadow-slate-900/10 scroll-slim dark:border-white/10 dark:bg-[#0d1526]"
                            >
                            {filteredCandidates.length === 0 ? (
                              <li className="px-3.5 py-6 text-center text-xs text-slate-400">
                                No matching items.
                              </li>
                            ) : (
                              <>
                                {filteredCandidates.length > 1 && (
                                  <li className="border-b border-slate-100 dark:border-white/5">
                                    <button
                                      type="button"
                                      onMouseDown={(e) => {
                                        e.preventDefault();
                                        toggleAllFiltered();
                                      }}
                                      className="flex w-full items-center gap-2 px-3.5 py-2 text-left text-xs font-semibold text-amber-600 transition-colors hover:bg-amber-50 dark:text-amber-400 dark:hover:bg-amber-500/10"
                                    >
                                      <CheckSquare
                                        checked={allFilteredChecked}
                                      />
                                      {allFilteredChecked
                                        ? "Clear all"
                                        : `Select all ${filteredCandidates.length}`}
                                    </button>
                                  </li>
                                )}
                                {filteredCandidates.map((i, idx) => {
                                  const checked = newItemIds.has(i.id);
                                  return (
                                    <li key={i.id}>
                                      <button
                                        type="button"
                                        onMouseDown={(e) => {
                                          e.preventDefault();
                                          toggleCandidate(i);
                                        }}
                                        onMouseEnter={() => setHighlight(idx)}
                                        className={`flex w-full items-center gap-3 px-3.5 py-2 text-left transition-colors ${
                                          idx === highlight || checked
                                            ? "bg-amber-50 dark:bg-amber-500/10"
                                            : "hover:bg-slate-50 dark:hover:bg-white/5"
                                        }`}
                                      >
                                        <CheckSquare checked={checked} />
                                        <div className="min-w-0 flex-1">
                                          <p className="truncate text-sm font-semibold">
                                            {i.name}
                                          </p>
                                          <p className="truncate text-xs text-slate-400">
                                            {i.category?.name ?? "UNCATEGORIZED"}{" "}
                                            · {i.unit_of_measure}
                                          </p>
                                        </div>
                                      </button>
                                    </li>
                                  );
                                })}
                              </>
                            )}
                            </ul>,
                            document.body
                          )}
                      </div>
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          inputMode="decimal"
                          value={newQty}
                          onChange={(e) => setNewQty(cleanQty(e.target.value))}
                          onKeyDown={(e) => e.key === "Enter" && addLink()}
                          placeholder="YIELD"
                          title="Default yield — applied to every selected item that doesn't have its own yield below"
                          className={qtyCls}
                          aria-label="Default yield for all selected items"
                        />
                        <Button
                          size="sm"
                          onClick={addLink}
                          loading={adding}
                          disabled={newItemIds.size === 0}
                          className="bg-gradient-to-r from-amber-500 to-orange-600 shadow-amber-600/30 hover:from-amber-400 hover:to-orange-500 hover:shadow-amber-600/40"
                        >
                          <Plus className="h-4 w-4" /> Link
                          {newItemIds.size > 1 && ` ${newItemIds.size}`}
                        </Button>
                      </div>
                    </div>
                    {newItemIds.size > 0 && (
                      <ul className="mt-2.5 max-h-64 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200 scroll-slim dark:divide-white/5 dark:border-white/10">
                        {[...newItemIds]
                          .map((id) => itemsById[id])
                          .filter(Boolean)
                          .sort((a, b) => a.name.localeCompare(b.name))
                          .map((i) => (
                            <li
                              key={i.id}
                              className="flex items-center gap-3 px-3.5 py-2"
                            >
                              <div className="min-w-0 flex-1">
                                <p className="truncate text-xs font-semibold">
                                  {i.name}
                                </p>
                                <p className="truncate text-[11px] text-slate-400">
                                  {i.category?.name ?? "UNCATEGORIZED"} ·{" "}
                                  {i.unit_of_measure}
                                </p>
                              </div>
                              <input
                                type="text"
                                inputMode="decimal"
                                value={newYields[i.id] ?? ""}
                                onChange={(e) =>
                                  setNewYields((prev) => ({
                                    ...prev,
                                    [i.id]: cleanQty(e.target.value),
                                  }))
                                }
                                onKeyDown={(e) =>
                                  e.key === "Enter" && addOneLink(i.id)
                                }
                                placeholder={newQty || "YIELD"}
                                className="w-24 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm text-right tabular-nums text-slate-900 shadow-sm transition-all placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:border-amber-500 focus:ring-amber-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:focus:border-amber-400"
                                aria-label={`Yield for ${i.name}`}
                              />
                              <button
                                type="button"
                                onClick={() => addOneLink(i.id)}
                                disabled={busyNew === i.id}
                                title={`Link ${i.name}`}
                                aria-label={`Link ${i.name}`}
                                className="rounded-lg bg-gradient-to-r from-amber-500 to-orange-600 p-1.5 text-white shadow-sm shadow-amber-600/30 transition-all hover:from-amber-400 hover:to-orange-500 disabled:opacity-60"
                              >
                                {busyNew === i.id ? (
                                  <Spinner className="h-3.5 w-3.5" />
                                ) : (
                                  <Link2 className="h-3.5 w-3.5" />
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => toggleCandidate(i)}
                                className="rounded-full p-1 text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-500 dark:hover:bg-rose-500/10"
                                aria-label={`Remove ${i.name}`}
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </li>
                          ))}
                      </ul>
                    )}
                    {selectedItem && tab === "SHELF" && (
                      <p className="mt-2 text-xs text-slate-400">
                        Every 1 {selectedItem.unit_of_measure} of{" "}
                        {selectedItem.name} produces the yield amount of each
                        linked counter item.
                      </p>
                    )}
                    {selectedItem && tab === "COUNTER" && (
                      <p className="mt-2 text-xs text-slate-400">
                        Yield is the {selectedItem.unit_of_measure} of{" "}
                        {selectedItem.name} produced per 1 unit of the linked
                        shelf item.
                      </p>
                    )}
                    {formError && (
                      <p className="mt-2 text-xs font-medium text-rose-500">
                        {formError}
                      </p>
                    )}
                  </div>
                </>
              )}
            </Card>
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}
