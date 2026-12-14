import {
  ArrowLeftRight,
  Boxes,
  Check,
  Link2,
  Plus,
  Search,
  Settings2,
  ShoppingBasket,
  Trash2,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import DashboardLayout from "../components/DashboardLayout";
import { Badge, Button, Card, ErrorState, Spinner } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { api, roleBase } from "../lib/api";
import { productionNav } from "../lib/storeNav";

const fmtNum = (v) =>
  Number(v).toLocaleString(undefined, { maximumFractionDigits: 4 });

const TABS = [
  { key: "SHELF", label: "Shelf → Counter", icon: Boxes },
  { key: "COUNTER", label: "Counter → Shelf", icon: ShoppingBasket },
];

const fieldCls =
  "w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 shadow-sm transition-all placeholder:text-slate-400 hover:border-slate-300 focus:outline-none focus:ring-4 focus:border-amber-500 focus:ring-amber-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:placeholder:text-slate-500 dark:hover:border-white/20 dark:focus:border-amber-400";

const qtyCls =
  "w-28 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm text-right tabular-nums text-slate-900 shadow-sm transition-all focus:outline-none focus:ring-2 focus:border-amber-500 focus:ring-amber-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:focus:border-amber-400";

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
  const nav = useMemo(() => productionNav(base), [base]);

  const [items, setItems] = useState([]);
  const [links, setLinks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);

  const [tab, setTab] = useState("SHELF");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState({ SHELF: null, COUNTER: null });
  const [drafts, setDrafts] = useState({});
  const [busyLink, setBusyLink] = useState(null);
  const [newItemId, setNewItemId] = useState("");
  const [newQty, setNewQty] = useState("");
  const [adding, setAdding] = useState(false);
  const [formError, setFormError] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [itemData, linkData] = await Promise.all([
        api("/items/"),
        api("/production-links/"),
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
  }, [toast]);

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
    setNewItemId("");
    setNewQty("");
    setFormError(null);
  }, [selectedId, tab]);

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
      const updated = await api(`/production-links/${link.id}/`, {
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
      await api(`/production-links/${link.id}/`, { method: "DELETE" });
      setLinks((prev) => prev.filter((l) => l.id !== link.id));
      toast.success("Link removed.");
    } catch (err) {
      setFormError(firstErr(err.data) ?? err.message);
    } finally {
      setBusyLink(null);
    }
  };

  const addLink = async () => {
    const qty = Number(newQty);
    if (!newItemId) {
      setFormError("Select an item to link.");
      return;
    }
    if (!(qty > 0)) {
      setFormError("Enter a yield greater than zero.");
      return;
    }
    setAdding(true);
    setFormError(null);
    const body =
      tab === "SHELF"
        ? { shelf_item: selectedId, counter_item: Number(newItemId), yield_qty: qty }
        : { shelf_item: Number(newItemId), counter_item: selectedId, yield_qty: qty };
    try {
      const created = await api("/production-links/", {
        method: "POST",
        body,
      });
      setLinks((prev) => [...prev, created]);
      setNewItemId("");
      setNewQty("");
      toast.success("Items linked.");
    } catch (err) {
      setFormError(firstErr(err.data) ?? err.message);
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

  return (
    <DashboardLayout nav={nav} title="Production Settings">
      <div className="mx-auto max-w-5xl">
        <div className="mb-6 flex items-start gap-3.5">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-amber-500 to-orange-600 text-white shadow-md shadow-amber-600/25">
            <Settings2 className="h-5.5 w-5.5" />
          </span>
          <div>
            <h2 className="font-display text-xl font-bold sm:text-2xl">
              Production Settings
            </h2>
            <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
              Link shelf items to the counter items they produce. Changes made
              on one tab apply to the other automatically.
            </p>
          </div>
        </div>

        <div className="mb-5 inline-flex gap-1 rounded-xl border border-slate-200 p-1 dark:border-white/10">
          {TABS.map((t) => (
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
                                type="number"
                                min="0"
                                step="0.01"
                                inputMode="decimal"
                                value={draft ?? link.yield_qty}
                                onChange={(e) =>
                                  setDrafts((prev) => ({
                                    ...prev,
                                    [link.id]: e.target.value,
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
                      <select
                        value={newItemId}
                        onChange={(e) => setNewItemId(e.target.value)}
                        className={`${fieldCls} min-w-52 flex-1`}
                      >
                        <option value="">
                          Select {tab === "SHELF" ? "counter" : "shelf"} item…
                        </option>
                        {candidates.map((i) => (
                          <option key={i.id} value={i.id}>
                            {i.name} ({i.unit_of_measure})
                          </option>
                        ))}
                      </select>
                      <div className="flex items-center gap-2">
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          inputMode="decimal"
                          value={newQty}
                          onChange={(e) => setNewQty(e.target.value)}
                          onKeyDown={(e) => e.key === "Enter" && addLink()}
                          placeholder="YIELD"
                          className={qtyCls}
                          aria-label="Yield per shelf unit"
                        />
                        <Button
                          size="sm"
                          onClick={addLink}
                          loading={adding}
                          className="bg-gradient-to-r from-amber-500 to-orange-600 shadow-amber-600/30 hover:from-amber-400 hover:to-orange-500 hover:shadow-amber-600/40"
                        >
                          <Plus className="h-4 w-4" /> Link
                        </Button>
                      </div>
                    </div>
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
