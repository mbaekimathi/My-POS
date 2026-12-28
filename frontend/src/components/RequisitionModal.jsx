import {
  ClipboardPlus,
  Eraser,
  PackagePlus,
  PackageSearch,
  Plus,
  Save,
  Search,
  Send,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../lib/api";
import { cleanQty, qtyInput } from "../lib/num";
import { withStockBranch } from "../lib/stockBranch";
import ItemFormModal, { UNIT_SUGGESTIONS } from "./ItemFormModal";
import { Badge, Button, Card, Spinner } from "./ui";

const fmtNum = (v) =>
  Number(v).toLocaleString(undefined, { maximumFractionDigits: 6 });

const selectCls =
  "w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 shadow-sm transition-all hover:border-slate-300 focus:border-indigo-500 focus:outline-none focus:ring-4 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:hover:border-white/20 dark:focus:border-indigo-400";

const lineGridCols = (production) =>
  production
    ? "sm:grid-cols-[minmax(0,1fr)_4.5rem_5rem_2rem]"
    : "sm:grid-cols-[minmax(0,1fr)_4.5rem_5rem_6.5rem_5.5rem_2rem]";

const DEPARTMENT_SUGGESTIONS = [
  "KITCHEN",
  "RESTAURANT",
  "BAR & LOUNGE",
  "HOUSEKEEPING",
  "FRONT OFFICE",
  "STORES",
  "ACCOUNTS",
  "MAINTENANCE",
  "ADMINISTRATION",
];

const DEFAULT_LOW_STOCK_LEVEL = 5;

const lowStockInfo = (item) => {
  const qty = Number(item.stock_qty ?? 0);
  const level = item.low_stock_alert
    ? Number(item.low_stock_level ?? DEFAULT_LOW_STOCK_LEVEL)
    : DEFAULT_LOW_STOCK_LEVEL;
  if (qty > level) return null;
  return { qty, level, out: qty <= 0 };
};

export default function RequisitionModal({
  section,
  production = false,
  open,
  editing = null,
  stockBranch,
  onClose,
  onCreated,
  onItemRegistered,
}) {
  const itemLabel = section === "COUNTER" ? "counter" : "shelf";
  const gridCols = lineGridCols(production);

  const [items, setItems] = useState([]);
  const [itemsLoading, setItemsLoading] = useState(false);
  const [search, setSearch] = useState("");
  const [lines, setLines] = useState([]);
  const [department, setDepartment] = useState("");
  const [supplyDate, setSupplyDate] = useState("");
  const [signCode, setSignCode] = useState("");
  const [generatedDate, setGeneratedDate] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(null); // "draft" | "submit" | null
  const [formError, setFormError] = useState(null);
  const [registerOpen, setRegisterOpen] = useState(false);
  const [registerName, setRegisterName] = useState("");
  const [selectedKeys, setSelectedKeys] = useState(new Set());

  const draftKey = `ma_req_draft_${section}`;

  useEffect(() => {
    if (!open) return;
    setSearch("");
    const draft = editing
      ? null
      : (() => {
          try {
            return JSON.parse(localStorage.getItem(draftKey));
          } catch {
            return null;
          }
        })();
    setLines(
      draft?.lines ??
        (editing?.lines ?? []).map((l) => ({
          item: l.item,
          name: l.item_name,
          unit: l.unit_of_measure ?? "",
          qty: qtyInput(l.qty),
          stock: l.in_stock,
          buying_price: l.buying_price ?? "",
          custom: !l.item,
        }))
    );
    setDepartment(draft?.department ?? editing?.department ?? "");
    setSupplyDate(draft?.supplyDate ?? editing?.supply_date ?? "");
    setSignCode(draft?.signCode ?? "");
    setGeneratedDate(
      new Date(editing?.created_at ?? Date.now()).toLocaleDateString("en-CA")
    );
    setNotes(draft?.notes ?? editing?.notes ?? "");
    setFormError(null);
    setBusy(null);
    setRegisterOpen(false);
    setSelectedKeys(new Set());
    setItemsLoading(true);
    api(withStockBranch(`/items/?section=${section}`, stockBranch))
      .then((list) => {
        const available = list.filter((i) => !i.is_suspended);
        setItems(available);
        if (editing || draft) {

          // Restored/edited lines: refresh stock figures from the live list.
          const byId = new Map(available.map((i) => [i.id, i]));
          setLines((prev) =>
            prev.map((l) => {
              const it = l.item != null ? byId.get(l.item) : null;
              if (!it) return l;
              return {
                ...l,
                stock: it.stock_qty,
                lowStock: l.lowStock ? lowStockInfo(it) : l.lowStock,
              };
            })
          );
        }
      })
      .catch((err) => setFormError(err.message))
      .finally(() => setItemsLoading(false));
  }, [open, section, editing, draftKey, stockBranch]);

  // Draft persistence — a new requisition's inputs survive the popup being
  // closed; they only clear on save/submit or the Clear requisition button.
  useEffect(() => {
    if (!open || editing) return;
    const empty =
      lines.length === 0 &&
      !department.trim() &&
      !supplyDate &&
      !signCode &&
      !notes.trim();
    try {
      if (empty) {
        localStorage.removeItem(draftKey);
      } else {
        localStorage.setItem(
          draftKey,
          JSON.stringify({ lines, department, supplyDate, signCode, notes })
        );
      }
    } catch {
      /* storage unavailable — draft simply isn't kept */
    }
  }, [
    open,
    editing,
    draftKey,
    lines,
    department,
    supplyDate,
    signCode,
    notes,
  ]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e) => {
      if (e.key === "Escape" && !registerOpen) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, registerOpen, onClose]);

  const query = search.trim().toUpperCase();
  const addedIds = new Set(lines.filter((l) => l.item).map((l) => l.item));
  const addedCustom = new Set(
    lines.filter((l) => !l.item).map((l) => l.name)
  );
  const results = query
    ? items
        .filter(
          (i) =>
            !addedIds.has(i.id) &&
            (i.name.includes(query) ||
              (i.category?.name ?? "").includes(query))
        )
        .slice(0, 8)
    : [];
  const exactMatch = items.some((i) => i.name === query);
  const canAddCustom = query && !exactMatch && !addedCustom.has(query);
  const lowStockPending = items.filter(
    (i) => lowStockInfo(i) && !addedIds.has(i.id)
  );

  const prefillLowStock = () => {
    const autoLines = lowStockPending
      .map((i) => ({ i, info: lowStockInfo(i) }))
      .sort((a, b) =>
        a.info.out !== b.info.out
          ? a.info.out
            ? -1
            : 1
          : a.i.name.localeCompare(b.i.name)
      )
      .map(({ i, info }) => ({
        item: i.id,
        name: i.name,
        unit: i.unit_of_measure,
        qty: String(
          Math.max(Number((info.level - info.qty).toFixed(6)), 1)
        ),
        stock: i.stock_qty,
        buying_price: i.last_buying_price ?? "",
        lowStock: info,
      }));
    setLines((prev) => [...autoLines, ...prev]);
  };
  const unitOptions = [
    ...new Set(
      [
        ...UNIT_SUGGESTIONS,
        ...items.map((i) => i.unit_of_measure),
      ].filter(Boolean)
    ),
  ];

  const addLine = (item) => {
    setLines((prev) => [
      {
        item: item.id,
        name: item.name,
        unit: item.unit_of_measure,
        qty: "1",
        stock: item.stock_qty,
        buying_price: item.last_buying_price ?? "",
      },
      ...prev,
    ]);
    setSearch("");
  };

  const addCustomLine = () => {
    if (!canAddCustom) return;
    setLines((prev) => [
      {
        item: null,
        name: query,
        unit: "",
        qty: "1",
        buying_price: "",
        custom: true,
      },
      ...prev,
    ]);
    setSearch("");
  };

  const setLine = (idx, patch) =>
    setLines((prev) =>
      prev.map((l, i) => (i === idx ? { ...l, ...patch } : l))
    );

  const lineKey = (line) => line.item ?? `custom-${line.name}`;

  const removeLine = (idx) => {
    const key = lineKey(lines[idx]);
    setSelectedKeys((prev) => {
      if (!prev.has(key)) return prev;
      const next = new Set(prev);
      next.delete(key);
      return next;
    });
    setLines((prev) => prev.filter((_, i) => i !== idx));
  };

  const allSelected = lines.length > 0 && selectedKeys.size === lines.length;

  const toggleSelectAll = () =>
    setSelectedKeys(allSelected ? new Set() : new Set(lines.map(lineKey)));

  const toggleSelected = (key) =>
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const removeSelected = () => {
    setLines((prev) => prev.filter((l) => !selectedKeys.has(lineKey(l))));
    setSelectedKeys(new Set());
  };

  const grandTotal = lines.reduce(
    (sum, l) => sum + (Number(l.qty) || 0) * (Number(l.buying_price) || 0),
    0
  );

  const clearDraft = () => {
    try {
      localStorage.removeItem(draftKey);
    } catch {
      /* ignore */
    }
    setLines([]);
    setDepartment("");
    setSupplyDate("");
    setSignCode("");
    setNotes("");
    setSelectedKeys(new Set());
    setFormError(null);
  };

  const save = async (targetStatus) => {
    setFormError(null);
    if (lines.length === 0) {
      setFormError("Add at least one item to the requisition.");
      return;
    }
    const invalid = lines.some(
      (l) =>
        !(Number(l.qty) > 0) ||
        (!production &&
          (l.buying_price === "" || Number(l.buying_price) < 0))
    );
    if (invalid) {
      setFormError(
        production
          ? "Enter a quantity for every item."
          : "Enter a quantity and buying price for every item."
      );
      return;
    }
    if (targetStatus !== "DRAFT") {
      if (!department.trim()) {
        setFormError("Enter the requesting department.");
        return;
      }
      if (!supplyDate) {
        setFormError("Select the date to be supplied.");
        return;
      }
    }
    if (!/^\d{6}$/.test(signCode)) {
      setFormError("Enter your 6-digit code to sign the requisition.");
      return;
    }
    setBusy(targetStatus === "DRAFT" ? "draft" : "submit");
    try {
      const saved = await api(
        withStockBranch(
          editing ? `/requisitions/${editing.id}/` : "/requisitions/",
          stockBranch
        ),
        {
          method: editing ? "PATCH" : "POST",
          body: {
            status: targetStatus,
            is_production: production,
            department: department.trim(),
            supply_date: supplyDate || null,
            requested_by_code: signCode,
            notes: notes.trim(),
            lines: lines.map((l) => ({
              ...(l.item ? { item: l.item } : { custom_name: l.name }),
              unit_of_measure: l.unit.trim(),
              qty: Number(l.qty),
              buying_price: Number(l.buying_price) || 0,
            })),
          },
        }
      );
      try {
        localStorage.removeItem(draftKey);
      } catch {
        /* ignore */
      }
      onCreated?.(saved);
    } catch (err) {
      setFormError(err.message);
    } finally {
      setBusy(null);
    }
  };

  const submit = (e) => {
    e.preventDefault();
    save("PENDING");
  };

  if (!open) return null;

  return createPortal(
    <div className="fixed inset-x-0 top-0 z-50 flex h-dvh items-center justify-center p-2 sm:p-4">
      <div
        className="absolute inset-0 bg-slate-950/50 backdrop-blur-sm"
        onClick={registerOpen ? undefined : onClose}
      />
      <div className="scroll-slim relative max-h-[94dvh] w-full max-w-3xl animate-menu-pop overflow-y-auto sm:max-h-[90dvh]">
        <Card>
          <div className="flex items-center justify-between border-b border-slate-200/80 px-4 py-3 sm:px-5 sm:py-4 dark:border-white/5">
            <div className="flex items-center gap-2.5">
              <ClipboardPlus className="h-4.5 w-4.5 text-indigo-600 dark:text-indigo-400" />
              <h3 className="font-display font-semibold">
                {editing
                  ? `Edit REQ-${String(editing.id).padStart(4, "0")}`
                  : "New Requisition"}
              </h3>
              <Badge tone="indigo" className="uppercase">
                {itemLabel}
              </Badge>
              {editing?.status === "DRAFT" && (
                <Badge tone="slate" className="uppercase">
                  Draft
                </Badge>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-white/10"
              aria-label="Close"
            >
              <X className="h-4.5 w-4.5" />
            </button>
          </div>

          <form onSubmit={submit} className="space-y-3 p-3 sm:space-y-4 sm:p-5">
            {/* Request details */}
            <div className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 p-4 sm:grid-cols-2 dark:border-white/10">
              <div className="space-y-1.5">
                <label
                  htmlFor="req-department"
                  className="block text-sm font-semibold text-slate-700 dark:text-slate-300"
                >
                  Requesting department
                </label>
                <input
                  id="req-department"
                  list="department-suggestions"
                  value={department}
                  onChange={(e) => setDepartment(e.target.value.toUpperCase())}
                  placeholder="E.G. KITCHEN"
                  required
                  autoComplete="off"
                  className={`${selectCls} uppercase`}
                />
                <datalist id="department-suggestions">
                  {DEPARTMENT_SUGGESTIONS.map((d) => (
                    <option key={d} value={d} />
                  ))}
                </datalist>
              </div>
              <div className="space-y-1.5">
                <label
                  htmlFor="req-supply-date"
                  className="block text-sm font-semibold text-slate-700 dark:text-slate-300"
                >
                  Date to be supplied
                </label>
                <input
                  id="req-supply-date"
                  type="date"
                  value={supplyDate}
                  onChange={(e) => setSupplyDate(e.target.value)}
                  required
                  className={selectCls}
                />
              </div>
            </div>

            {/* Live item search */}
            <div className="space-y-1.5">
              <label
                htmlFor="req-search"
                className="block text-sm font-semibold text-slate-700 dark:text-slate-300"
              >
                Search {itemLabel} items
              </label>
              <div className="relative">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  id="req-search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value.toUpperCase())}
                  placeholder={`TYPE TO SEARCH ${itemLabel.toUpperCase()} ITEMS`}
                  autoComplete="off"
                  className={`${selectCls} pl-10 uppercase`}
                />
              </div>

              <div className="scroll-slim max-h-48 overflow-y-auto rounded-xl border border-slate-200 dark:border-white/10">
                {itemsLoading ? (
                  <div className="flex justify-center py-8">
                    <Spinner />
                  </div>
                ) : results.length === 0 && !canAddCustom ? (
                  <div className="flex flex-col items-center gap-1.5 px-4 py-8 text-center">
                    <PackageSearch className="h-7 w-7 text-slate-300 dark:text-slate-600" />
                    <p className="text-xs text-slate-400">
                      {query
                        ? "No items match your search."
                        : `Start typing to search ${itemLabel} items.`}
                    </p>
                  </div>
                ) : (
                  <ul className="divide-y divide-slate-100 dark:divide-white/5">
                    {results.map((item) => (
                      <li key={item.id}>
                        <button
                          type="button"
                          onClick={() => addLine(item)}
                          className="flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-indigo-50 dark:hover:bg-indigo-500/10"
                        >
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-semibold">
                              {item.name}
                            </p>
                            <p className="truncate text-xs text-slate-400">
                              {item.category?.name ?? "—"} ·{" "}
                              {item.unit_of_measure}
                            </p>
                          </div>
                          {!production && item.last_buying_price != null && (
                            <span className="shrink-0 text-xs tabular-nums text-slate-400">
                              LAST {fmtNum(item.last_buying_price)}
                            </span>
                          )}
                          <Plus className="h-4 w-4 shrink-0 text-indigo-500" />
                        </button>
                      </li>
                    ))}
                    {canAddCustom && (
                      <li className="flex flex-wrap items-center gap-2 px-4 py-3">
                        <p className="min-w-0 flex-1 text-xs text-slate-500 dark:text-slate-400">
                          “{query}” is not in the system.
                        </p>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={addCustomLine}
                        >
                          <Plus className="h-3.5 w-3.5" />
                          Add to requisition
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => {
                            setRegisterName(query);
                            setRegisterOpen(true);
                          }}
                        >
                          <PackagePlus className="h-3.5 w-3.5" />
                          Register item
                        </Button>
                      </li>
                    )}
                  </ul>
                )}
              </div>
            </div>

            {/* Requisition lines */}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <p className="text-sm font-semibold text-slate-700 dark:text-slate-300">
                  Requisition items
                </p>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  {lines.some((l) => l.lowStock) && (
                    <p className="text-[11px] font-medium text-amber-600 dark:text-amber-400">
                      Low-stock items prefilled — tick any you don't need
                      and remove them.
                    </p>
                  )}
                  {lowStockPending.length > 0 && (
                    <button
                      type="button"
                      onClick={prefillLowStock}
                      className="text-[10px] font-bold uppercase tracking-wide text-indigo-600 transition-colors hover:text-indigo-700 dark:text-indigo-400 dark:hover:text-indigo-300"
                    >
                      Prefill low stock ({lowStockPending.length})
                    </button>
                  )}
                </div>
              </div>
              {lines.length === 0 ? (
                <p className="rounded-xl border border-dashed border-slate-200 px-4 py-6 text-center text-xs text-slate-400 dark:border-white/10">
                  Search and select items above to add them here.
                </p>
              ) : (
                <div className="overflow-hidden rounded-xl border border-slate-200 dark:border-white/10">
                  <div className="flex items-center justify-between gap-2 border-b border-slate-200/80 bg-slate-50/60 px-3 py-1.5 dark:border-white/5 dark:bg-white/[0.02]">
                    <label className="flex cursor-pointer items-center gap-2 text-[10px] font-bold uppercase tracking-wide text-slate-400">
                      <input
                        type="checkbox"
                        checked={allSelected}
                        onChange={toggleSelectAll}
                        className="h-3.5 w-3.5 cursor-pointer accent-indigo-600"
                        aria-label="Select all requisition items"
                      />
                      Select all
                    </label>
                    {selectedKeys.size > 0 && (
                      <button
                        type="button"
                        onClick={removeSelected}
                        className="text-[10px] font-bold uppercase tracking-wide text-rose-500 transition-colors hover:text-rose-600"
                      >
                        Remove selected ({selectedKeys.size})
                      </button>
                    )}
                  </div>
                  <div
                    className={`hidden gap-2 border-b border-slate-200/80 bg-slate-50/60 px-3 py-2 text-[10px] font-bold uppercase tracking-wide text-slate-400 sm:grid dark:border-white/5 dark:bg-white/[0.02] ${gridCols}`}
                  >
                    <span>Item</span>
                    <span>Unit</span>
                    <span className="text-right">Qty</span>
                    {!production && (
                      <>
                        <span className="text-right">Buying price</span>
                        <span className="text-right">Total</span>
                      </>
                    )}
                    <span />
                  </div>
                  <ul className="divide-y divide-slate-100 dark:divide-white/5">
                    {lines.map((line, idx) => {
                      const key = lineKey(line);
                      const checked = selectedKeys.has(key);
                      return (
                      <li
                        key={key}
                        className={
                          checked
                            ? "bg-indigo-50/60 dark:bg-indigo-500/10"
                            : ""
                        }
                      >
                        {/* Mobile: compact list row */}
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2 sm:hidden">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleSelected(key)}
                            className="h-3.5 w-3.5 shrink-0 cursor-pointer accent-indigo-600"
                            aria-label={`Select ${line.name}`}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-x-1.5">
                              <p className="break-words text-sm font-semibold">
                                {line.name}
                              </p>
                              {line.custom && (
                                <Badge tone="amber">CUSTOM</Badge>
                              )}
                              {line.lowStock && (
                                <Badge
                                  tone={line.lowStock.out ? "rose" : "amber"}
                                >
                                  {line.lowStock.out
                                    ? "OUT OF STOCK"
                                    : `LOW · ${fmtNum(line.lowStock.qty)} LEFT`}
                                </Badge>
                              )}
                            </div>
                            {line.item != null && (
                              <p
                                className={`text-[10px] tabular-nums ${
                                  line.stock != null &&
                                  Number(line.qty) > Number(line.stock)
                                    ? "font-semibold text-rose-500"
                                    : "text-slate-400"
                                }`}
                              >
                                In stock{" "}
                                {line.stock == null
                                  ? "—"
                                  : fmtNum(line.stock)}
                                {line.stock != null &&
                                  Number(line.qty) > Number(line.stock) &&
                                  " · qty exceeds stock"}
                              </p>
                            )}
                          </div>
                          <div className="ml-auto flex items-center gap-1.5">
                            <input
                              type="text"
                              list="req-unit-suggestions"
                              value={line.unit}
                              onChange={(e) =>
                                setLine(idx, {
                                  unit: e.target.value.toUpperCase(),
                                })
                              }
                              placeholder="UNIT"
                              autoComplete="off"
                              className={`${selectCls} w-14 px-1.5 py-1.5 text-xs uppercase`}
                              aria-label={`Unit of measure for ${line.name}`}
                            />
                            <input
                              type="text"
                              inputMode="decimal"
                              value={line.qty}
                              onChange={(e) =>
                                setLine(idx, {
                                  qty: cleanQty(e.target.value),
                                })
                              }
                              required
                              className={`${selectCls} w-16 px-1.5 py-1.5 text-right text-xs`}
                              aria-label={`Quantity for ${line.name}`}
                            />
                            {!production && (
                              <>
                                <input
                                  type="number"
                                  min="0"
                                  step="0.01"
                                  value={line.buying_price}
                                  onChange={(e) =>
                                    setLine(idx, {
                                      buying_price: e.target.value,
                                    })
                                  }
                                  placeholder="0.00"
                                  required
                                  className={`${selectCls} w-20 px-1.5 py-1.5 text-right text-xs`}
                                  aria-label={`Buying price for ${line.name}`}
                                />
                                <span className="w-14 shrink-0 text-right text-xs font-semibold tabular-nums">
                                  {fmtNum(
                                    (Number(line.qty) || 0) *
                                      (Number(line.buying_price) || 0)
                                  )}
                                </span>
                              </>
                            )}
                            <button
                              type="button"
                              onClick={() => removeLine(idx)}
                              className="shrink-0 rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-500 dark:hover:bg-rose-500/10"
                              aria-label={`Remove ${line.name}`}
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                        </div>
                        {/* sm+: table row */}
                        <div
                          className={`hidden items-center gap-2 px-3 py-2.5 sm:grid ${gridCols}`}
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleSelected(key)}
                              className="h-3.5 w-3.5 shrink-0 cursor-pointer accent-indigo-600"
                              aria-label={`Select ${line.name}`}
                            />
                            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                              <p className="break-words text-sm font-semibold">
                                {line.name}
                              </p>
                              {line.custom && (
                                <Badge tone="amber">CUSTOM</Badge>
                              )}
                              {line.lowStock && (
                                <Badge
                                  tone={line.lowStock.out ? "rose" : "amber"}
                                >
                                  {line.lowStock.out
                                    ? "OUT OF STOCK"
                                    : `LOW · ${fmtNum(line.lowStock.qty)} LEFT`}
                                </Badge>
                              )}
                              {line.item != null && (
                                <p
                                  className={`w-full text-[10px] tabular-nums ${
                                    line.stock != null &&
                                    Number(line.qty) > Number(line.stock)
                                      ? "font-semibold text-rose-500"
                                      : "text-slate-400"
                                  }`}
                                >
                                  In stock{" "}
                                  {line.stock == null
                                    ? "—"
                                    : fmtNum(line.stock)}
                                  {line.stock != null &&
                                    Number(line.qty) > Number(line.stock) &&
                                    " · qty exceeds stock"}
                                </p>
                              )}
                            </div>
                          </div>
                          <div className="min-w-0">
                            <input
                              type="text"
                              list="req-unit-suggestions"
                              value={line.unit}
                              onChange={(e) =>
                                setLine(idx, {
                                  unit: e.target.value.toUpperCase(),
                                })
                              }
                              placeholder="UNIT"
                              autoComplete="off"
                              className={`${selectCls} px-2 py-1.5 uppercase`}
                              aria-label={`Unit of measure for ${line.name}`}
                            />
                          </div>
                          <div className="min-w-0">
                            <input
                              type="text"
                              inputMode="decimal"
                              value={line.qty}
                              onChange={(e) =>
                                setLine(idx, {
                                  qty: cleanQty(e.target.value),
                                })
                              }
                              required
                              className={`${selectCls} px-2 py-1.5 text-right`}
                              aria-label={`Quantity for ${line.name}`}
                            />
                          </div>
                          {!production && (
                            <>
                              <div className="min-w-0">
                                <input
                                  type="number"
                                  min="0"
                                  step="0.01"
                                  value={line.buying_price}
                                  onChange={(e) =>
                                    setLine(idx, {
                                      buying_price: e.target.value,
                                    })
                                  }
                                  placeholder="0.00"
                                  required
                                  className={`${selectCls} px-2 py-1.5 text-right`}
                                  aria-label={`Buying price for ${line.name}`}
                                />
                              </div>
                              <div className="min-w-0 text-right">
                                <p className="text-sm font-semibold tabular-nums">
                                  {fmtNum(
                                    (Number(line.qty) || 0) *
                                      (Number(line.buying_price) || 0)
                                  )}
                                </p>
                              </div>
                            </>
                          )}
                          <button
                            type="button"
                            onClick={() => removeLine(idx)}
                            className="justify-self-end rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-500 dark:hover:bg-rose-500/10"
                            aria-label={`Remove ${line.name}`}
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </li>
                      );
                    })}
                  </ul>
                  {!production && (
                    <div className="flex items-center justify-between border-t border-slate-200/80 bg-slate-50/60 px-3 py-2.5 dark:border-white/5 dark:bg-white/[0.02]">
                      <span className="text-xs font-bold uppercase tracking-wide text-slate-400">
                        Grand total
                      </span>
                      <span className="font-display text-base font-bold tabular-nums">
                        {fmtNum(grandTotal)}
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>

            <datalist id="req-unit-suggestions">
              {unitOptions.map((u) => (
                <option key={u} value={u} />
              ))}
            </datalist>

            {/* Generated date / signature */}
            <div className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 p-4 sm:grid-cols-2 dark:border-white/10">
              <div className="space-y-1.5">
                <span className="block text-sm font-semibold text-slate-700 dark:text-slate-300">
                  Date generated
                </span>
                <p className="rounded-xl bg-slate-50 px-3.5 py-2.5 text-sm font-semibold tabular-nums text-slate-500 dark:bg-white/5 dark:text-slate-400">
                  {generatedDate}
                </p>
              </div>
              <div className="space-y-1.5">
                <label
                  htmlFor="req-code"
                  className="block text-sm font-semibold text-slate-700 dark:text-slate-300"
                >
                  Your code{" "}
                  <span className="font-normal text-slate-400">(signature)</span>
                </label>
                <input
                  id="req-code"
                  type="password"
                  inputMode="numeric"
                  maxLength={6}
                  value={signCode}
                  onChange={(e) =>
                    setSignCode(e.target.value.replace(/\D/g, ""))
                  }
                  placeholder="6-DIGIT CODE"
                  required
                  autoComplete="one-time-code"
                  data-1p-ignore="true"
                  data-lpignore="true"
                  className={`${selectCls} tracking-[0.3em]`}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="req-notes"
                className="block text-sm font-semibold text-slate-700 dark:text-slate-300"
              >
                Notes{" "}
                <span className="font-normal text-slate-400">(optional)</span>
              </label>
              <textarea
                id="req-notes"
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value.toUpperCase())}
                placeholder="REASON FOR REQUEST"
                className={`${selectCls} resize-none uppercase`}
              />
            </div>

            {formError && <p className="text-sm text-rose-500">{formError}</p>}

            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center">
              {!editing && (
                <Button
                  type="button"
                  variant="ghost"
                  onClick={clearDraft}
                  disabled={busy != null}
                  className="text-rose-500 hover:bg-rose-50 hover:text-rose-600 sm:mr-auto dark:hover:bg-rose-500/10"
                >
                  <Eraser className="h-4 w-4" />
                  Clear requisition
                </Button>
              )}
              <div className="flex flex-col gap-2 sm:ml-auto sm:flex-row">
                {(!editing || editing.status === "DRAFT") && (
                  <Button
                    type="button"
                    variant="secondary"
                    loading={busy === "draft"}
                    disabled={busy === "submit"}
                    onClick={() => save("DRAFT")}
                  >
                    <Save className="h-4 w-4" />
                    Save draft
                  </Button>
                )}
                <Button
                  type="submit"
                  loading={busy === "submit"}
                  disabled={busy === "draft"}
                >
                  <Send className="h-4 w-4" />
                  {editing && editing.status !== "DRAFT"
                    ? "Save requisition"
                    : "Submit requisition"}
                </Button>
              </div>
            </div>
          </form>
        </Card>
      </div>

      {/* Nested register-item popup — keeps requisition lines intact */}
      <ItemFormModal
        section={section}
        stockBranch={stockBranch}
        open={registerOpen}
        editing={null}
        initialValues={{ name: registerName }}
        onClose={() => setRegisterOpen(false)}
        onSaved={(saved) => {
          setRegisterOpen(false);
          setItems((prev) => [...prev, saved]);
          addLine(saved);
          onItemRegistered?.(saved);
        }}
      />
    </div>,
    document.body
  );
}
