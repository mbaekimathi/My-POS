import {
  BellRing,
  ImagePlus,
  PackagePlus,
  Pencil,
  Store,
  Tag,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useAuth } from "../context/AuthContext";
import { api, BRANCH_ROLES } from "../lib/api";
import { cleanQty, qtyInput } from "../lib/num";
import { withStockBranch } from "../lib/stockBranch";
import { Button, Card, Input } from "./ui";

export const UNIT_SUGGESTIONS = [
  "PIECES",
  "KG",
  "G",
  "L",
  "ML",
  "M",
  "CM",
  "BOX",
  "PACK",
  "DOZEN",
  "BAG",
  "BOTTLE",
  "TIN",
  "SACHET",
  "TRAY",
];

const selectCls =
  "w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 shadow-sm transition-all hover:border-slate-300 focus:border-indigo-500 focus:outline-none focus:ring-4 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:hover:border-white/20 dark:focus:border-indigo-400";

function fieldError(err, field) {
  const v = err?.data?.[field];
  if (!v) return null;
  return Array.isArray(v) ? v[0] : String(v);
}

export function Toggle({ label, hint, checked, onChange }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 px-4 py-3 dark:border-white/10">
      <div className="min-w-0">
        <p className="text-sm font-semibold text-slate-700 dark:text-slate-300">
          {label}
        </p>
        {hint && (
          <p className="mt-0.5 text-xs text-slate-400 dark:text-slate-500">
            {hint}
          </p>
        )}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative h-6 w-11 shrink-0 rounded-full transition-colors duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-[#060a14] ${
          checked ? "bg-indigo-600" : "bg-slate-300 dark:bg-white/15"
        }`}
      >
        <span
          className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all duration-200 ${
            checked ? "left-[1.375rem]" : "left-0.5"
          }`}
        />
      </button>
    </div>
  );
}

export default function ItemFormModal({
  section,
  open,
  editing = null,
  initialValues = {},
  stockBranch,
  onClose,
  onSaved,
}) {
  const itemLabel = section === "COUNTER" ? "Counter Item" : "Shelf Item";
  const { user } = useAuth();
  // Per-branch grids only make sense on the main-store catalog — when a
  // branch catalog is picked the single fields already edit that copy.
  const isMainScope =
    !BRANCH_ROLES.has(user?.role) &&
    (stockBranch == null || stockBranch === "" || stockBranch === "main");

  const [categories, setCategories] = useState([]);
  const [categoryName, setCategoryName] = useState("");
  const [name, setName] = useState("");
  const [unit, setUnit] = useState("");
  const [description, setDescription] = useState("");
  const [image, setImage] = useState(null);
  const [preview, setPreview] = useState(null);
  const [clearImage, setClearImage] = useState(false);
  const [forSale, setForSale] = useState(false);
  const [minPrice, setMinPrice] = useState("");
  const [trackStock, setTrackStock] = useState(false);
  const [trackSerials, setTrackSerials] = useState(false);
  const [lowStockAlert, setLowStockAlert] = useState(false);
  const [lowStockLevel, setLowStockLevel] = useState("");
  const [branches, setBranches] = useState([]);
  // {branchId: {has_item}} + explicit per-branch overrides — a blank /
  // untouched row falls back to the item's own price / level.
  const [branchItems, setBranchItems] = useState({});
  const [priceByBranch, setPriceByBranch] = useState({});
  const [lowByBranch, setLowByBranch] = useState({});
  const [code, setCode] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState(null);
  const fileRef = useRef(null);

  const pickImage = (file) => {
    setImage(file ?? null);
    setClearImage(false);
    setPreview((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return file ? URL.createObjectURL(file) : null;
    });
  };

  // Reset and prefill each time the modal opens
  useEffect(() => {
    if (!open) return;
    setCategoryName(editing?.category?.name ?? "");
    setName(editing?.name ?? initialValues.name ?? "");
    setUnit(editing?.unit_of_measure ?? "");
    setDescription(editing?.description ?? "");
    setClearImage(false);
    setForSale(editing?.for_sale ?? false);
    setMinPrice(editing?.min_selling_price ?? "");
    setTrackStock(editing?.track_stock ?? false);
    setTrackSerials(editing?.track_serials ?? false);
    setLowStockAlert(editing?.low_stock_alert ?? false);
    setLowStockLevel(qtyInput(editing?.low_stock_level));
    setBranches([]);
    setBranchItems({});
    setPriceByBranch({});
    setLowByBranch({});
    setCode("");
    pickImage(null);
    if (fileRef.current) fileRef.current.value = "";
    setFormError(null);
    setSubmitting(false);
    api(withStockBranch(`/item-categories/?section=${section}`, stockBranch))
      .then(setCategories)
      .catch(() => setCategories([]));
    if (isMainScope) {
      api("/branches/")
        .then(setBranches)
        .catch(() => setBranches([]));
      if (editing?.id) {
        api(`/items/${editing.id}/branch-settings/`)
          .then((data) => {
            const info = {};
            const prices = {};
            const lows = {};
            for (const row of data?.branches ?? []) {
              info[row.branch] = { has_item: row.has_item };
              if (row.has_item) {
                if (row.price != null) prices[row.branch] = row.price;
                if (row.low_stock_level != null)
                  lows[row.branch] = qtyInput(row.low_stock_level);
              }
            }
            setBranchItems(info);
            setPriceByBranch(prices);
            setLowByBranch(lows);
          })
          .catch(() => {});
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => () => preview && URL.revokeObjectURL(preview), [preview]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const onTrackStockChange = (v) => {
    setTrackStock(v);
    if (!v) {
      setTrackSerials(false);
      setLowStockAlert(false);
    }
  };

  const submit = async (e) => {
    e.preventDefault();
    setFormError(null);

    const category_name = categoryName.trim();
    if (!category_name) {
      setFormError({ message: "Please select or enter a category." });
      return;
    }
    if (editing && !/^\d{6}$/.test(code)) {
      setFormError({
        data: { code: ["Enter your 6-digit code to save changes."] },
      });
      return;
    }
    if (forSale && (!minPrice || Number(minPrice) < 0)) {
      setFormError({
        data: { min_selling_price: ["Enter the minimum selling price."] },
      });
      return;
    }

    const fd = new FormData();
    fd.append("section", section);
    fd.append("category_name", category_name);
    fd.append("name", name.trim());
    fd.append("unit_of_measure", unit.trim());
    fd.append("description", description.trim());
    fd.append("for_sale", forSale ? "true" : "false");
    if (forSale) fd.append("min_selling_price", minPrice);
    fd.append("track_stock", trackStock ? "true" : "false");
    fd.append(
      "track_serials",
      trackStock && trackSerials ? "true" : "false"
    );
    fd.append(
      "low_stock_alert",
      trackStock && lowStockAlert ? "true" : "false"
    );
    if (trackStock && lowStockAlert && lowStockLevel !== "") {
      fd.append("low_stock_level", lowStockLevel);
    }
    if (
      isMainScope &&
      branches.length &&
      (forSale || (trackStock && lowStockAlert))
    ) {
      const rows = branches.map((b) => {
        const row = { branch: b.id };
        if (forSale) {
          const v = String(priceByBranch[b.id] ?? "").trim();
          row.price = v || minPrice;
        }
        if (trackStock && lowStockAlert) {
          const v = String(lowByBranch[b.id] ?? "").trim();
          row.low_stock_level = v || lowStockLevel || "0";
        }
        return row;
      });
      fd.append("branch_settings", JSON.stringify(rows));
    }
    if (image) fd.append("image", image);
    else if (editing && clearImage) fd.append("image", "");
    if (editing) fd.append("code", code);

    setSubmitting(true);
    try {
      const saved = await api(
        withStockBranch(
          editing ? `/items/${editing.id}/` : "/items/",
          stockBranch
        ),
        {
          method: editing ? "PATCH" : "POST",
          body: fd,
        }
      );
      onSaved?.(saved);
    } catch (err) {
      setFormError(err);
    } finally {
      setSubmitting(false);
    }
  };

  const thumbnail = preview || (!clearImage ? editing?.image : null);

  const showBranchPrice = forSale;
  const showBranchLow = trackStock && lowStockAlert;
  const branchSettingsCard = isMainScope &&
    branches.length > 0 &&
    (showBranchPrice || showBranchLow) && (
      <div className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-4 dark:border-white/10 dark:bg-white/[0.03]">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-slate-700 dark:text-slate-300">
              Branch settings
            </p>
            <p className="mt-0.5 text-xs leading-relaxed text-slate-400 dark:text-slate-500">
              {showBranchPrice && showBranchLow
                ? "Each shop's sell price and low-stock alert — fields left on the default use the values above."
                : showBranchPrice
                  ? "The price this item sells at in each shop — defaults to the minimum selling price."
                  : "The alert level in each shop — defaults to the low stock level above."}
            </p>
          </div>
          <span className="shrink-0 rounded-full bg-indigo-50 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-indigo-600 dark:bg-indigo-500/10 dark:text-indigo-400">
            {branches.length} {branches.length === 1 ? "shop" : "shops"}
          </span>
        </div>
        <div className="space-y-2">
          {branches.map((b) => (
            <div
              key={b.id}
              className="rounded-xl bg-white p-3 shadow-sm ring-1 ring-slate-200/80 dark:bg-white/[0.05] dark:shadow-none dark:ring-white/10"
            >
              <div className="flex items-center gap-2">
                <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-indigo-50 text-indigo-600 dark:bg-indigo-500/10 dark:text-indigo-400">
                  <Store className="h-3.5 w-3.5" />
                </span>
                <p className="min-w-0 flex-1 truncate text-xs font-bold uppercase tracking-wide text-slate-700 dark:text-slate-200">
                  {b.name}
                </p>
                {branchItems[b.id]?.has_item === false && (
                  <span className="shrink-0 rounded-full bg-emerald-50 px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider text-emerald-600 ring-1 ring-emerald-600/15 dark:bg-emerald-500/10 dark:text-emerald-400 dark:ring-emerald-400/20">
                    New
                  </span>
                )}
              </div>
              <div
                className={`mt-2.5 grid gap-2 ${
                  showBranchPrice && showBranchLow
                    ? "grid-cols-2"
                    : "grid-cols-1"
                }`}
              >
                {showBranchPrice && (
                  <div>
                    <label
                      htmlFor={`branch-price-${b.id}`}
                      className="mb-1 flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500"
                    >
                      <Tag className="h-3 w-3" />
                      Sell price
                    </label>
                    <div className="relative">
                      <span className="pointer-events-none absolute inset-y-0 left-2.5 flex items-center text-[10px] font-bold tracking-wider text-slate-400 dark:text-slate-500">
                        KES
                      </span>
                      <input
                        id={`branch-price-${b.id}`}
                        type="number"
                        min="0"
                        step="0.01"
                        inputMode="decimal"
                        aria-label={`${b.name} price`}
                        value={priceByBranch[b.id] ?? minPrice}
                        onChange={(e) =>
                          setPriceByBranch((prev) => ({
                            ...prev,
                            [b.id]: e.target.value,
                          }))
                        }
                        placeholder={minPrice || "0.00"}
                        className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-2.5 text-right text-sm text-slate-900 shadow-sm transition-all placeholder:text-slate-400 hover:border-slate-300 focus:border-indigo-500 focus:outline-none focus:ring-4 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:hover:border-white/20 dark:focus:border-indigo-400"
                      />
                    </div>
                  </div>
                )}
                {showBranchLow && (
                  <div>
                    <label
                      htmlFor={`branch-low-${b.id}`}
                      className="mb-1 flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500"
                    >
                      <BellRing className="h-3 w-3" />
                      Low alert
                    </label>
                    <input
                      id={`branch-low-${b.id}`}
                      type="text"
                      inputMode="decimal"
                      aria-label={`${b.name} low stock level`}
                      value={lowByBranch[b.id] ?? lowStockLevel}
                      onChange={(e) =>
                        setLowByBranch((prev) => ({
                          ...prev,
                          [b.id]: cleanQty(e.target.value),
                        }))
                      }
                      placeholder={lowStockLevel || "0"}
                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-right text-sm text-slate-900 shadow-sm transition-all placeholder:text-slate-400 hover:border-slate-300 focus:border-indigo-500 focus:outline-none focus:ring-4 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:hover:border-white/20 dark:focus:border-indigo-400"
                    />
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    );

  if (!open) return null;

  return createPortal(
    <div className="fixed inset-x-0 top-0 z-50 flex h-dvh items-center justify-center p-4">
      <div
        className="absolute inset-0 bg-slate-950/50 backdrop-blur-sm"
        onClick={onClose}
      />
      <div className="scroll-slim relative max-h-[90dvh] w-full max-w-lg animate-menu-pop overflow-y-auto">
        <Card>
          <div className="flex items-center justify-between border-b border-slate-200/80 px-5 py-4 dark:border-white/5">
            <div className="flex items-center gap-2.5">
              {editing ? (
                <Pencil className="h-4.5 w-4.5 text-indigo-600 dark:text-indigo-400" />
              ) : (
                <PackagePlus className="h-4.5 w-4.5 text-indigo-600 dark:text-indigo-400" />
              )}
              <h3 className="font-display font-semibold">
                {editing ? `Edit ${itemLabel}` : `Register ${itemLabel}`}
              </h3>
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

          <form onSubmit={submit} className="space-y-4 p-5">
            <div className="space-y-1.5">
              <label
                htmlFor="category"
                className="block text-sm font-semibold text-slate-700 dark:text-slate-300"
              >
                Category
              </label>
              <input
                id="category"
                name="category"
                list="category-suggestions"
                value={categoryName}
                onChange={(e) => setCategoryName(e.target.value.toUpperCase())}
                placeholder="E.G. BEVERAGES"
                required
                autoComplete="off"
                className={`${selectCls} uppercase`}
              />
              <datalist id="category-suggestions">
                {categories.map((c) => (
                  <option key={c.id} value={c.name} />
                ))}
              </datalist>
              {fieldError(formError, "category_name") ? (
                <p className="text-xs text-rose-500">
                  {fieldError(formError, "category_name")}
                </p>
              ) : (
                <p className="text-xs text-slate-400 dark:text-slate-500">
                  Pick a saved category or type a new one.
                </p>
              )}
            </div>

            <Input
              label="Item name"
              name="name"
              value={name}
              onChange={(e) => setName(e.target.value.toUpperCase())}
              placeholder="E.G. COCA COLA 500ML"
              error={fieldError(formError, "name")}
              required
              autoComplete="off"
              className="uppercase"
            />

            <div className="space-y-1.5">
              <label
                htmlFor="unit"
                className="block text-sm font-semibold text-slate-700 dark:text-slate-300"
              >
                Unit of measure
              </label>
              <input
                id="unit"
                name="unit_of_measure"
                list="unit-suggestions"
                value={unit}
                onChange={(e) => setUnit(e.target.value.toUpperCase())}
                placeholder="E.G. PIECES, KG, L"
                required
                autoComplete="off"
                className={`${selectCls} uppercase`}
              />
              <datalist id="unit-suggestions">
                {UNIT_SUGGESTIONS.map((u) => (
                  <option key={u} value={u} />
                ))}
              </datalist>
              {fieldError(formError, "unit_of_measure") && (
                <p className="text-xs text-rose-500">
                  {fieldError(formError, "unit_of_measure")}
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="description"
                className="block text-sm font-semibold text-slate-700 dark:text-slate-300"
              >
                Description{" "}
                <span className="font-normal text-slate-400">(optional)</span>
              </label>
              <textarea
                id="description"
                name="description"
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value.toUpperCase())}
                placeholder="SHORT NOTE ABOUT THE ITEM"
                className={`${selectCls} resize-none uppercase`}
              />
            </div>

            <Toggle
              label="For sale"
              hint="This item can be sold"
              checked={forSale}
              onChange={setForSale}
            />
            {forSale && (
              <>
                <Input
                  label="Minimum selling price"
                  name="min_selling_price"
                  type="number"
                  min="0"
                  step="0.01"
                  inputMode="decimal"
                  value={minPrice}
                  onChange={(e) => setMinPrice(e.target.value)}
                  placeholder="0.00"
                  error={fieldError(formError, "min_selling_price")}
                  required
                />
                {!showBranchLow && branchSettingsCard}
              </>
            )}

            <Toggle
              label="Track stock"
              hint="Stop sales and stock-outs when the item runs out of stock"
              checked={trackStock}
              onChange={onTrackStockChange}
            />
            {trackStock && (
              <>
                <Toggle
                  label="Serial tracking"
                  hint="Track each unit by its serial number"
                  checked={trackSerials}
                  onChange={setTrackSerials}
                />
                {fieldError(formError, "track_serials") && (
                  <p className="text-xs text-rose-500">
                    {fieldError(formError, "track_serials")}
                  </p>
                )}
                <Toggle
                  label="Low stock notification"
                  hint="Get notified when the stock runs low"
                  checked={lowStockAlert}
                  onChange={setLowStockAlert}
                />
                {lowStockAlert && (
                  <>
                    <Input
                      label="Low stock level"
                      name="low_stock_level"
                      type="text"
                      inputMode="decimal"
                      value={lowStockLevel}
                      onChange={(e) =>
                        setLowStockLevel(cleanQty(e.target.value))
                      }
                      placeholder="0"
                      hint="Alert when quantity falls to this level or lower"
                      error={fieldError(formError, "low_stock_level")}
                      required
                    />
                    {branchSettingsCard}
                  </>
                )}
                {fieldError(formError, "low_stock_alert") && (
                  <p className="text-xs text-rose-500">
                    {fieldError(formError, "low_stock_alert")}
                  </p>
                )}
              </>
            )}
            {trackStock && (
              <p className="text-xs text-slate-400 dark:text-slate-500">
                {trackSerials
                  ? "Serial numbers are managed from the Stock page."
                  : "Stock quantity is managed from the Stock page."}
              </p>
            )}

            <div className="space-y-1.5">
              <span className="block text-sm font-semibold text-slate-700 dark:text-slate-300">
                Item image{" "}
                <span className="font-normal text-slate-400">(optional)</span>
              </span>
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => pickImage(e.target.files?.[0])}
              />
              {thumbnail ? (
                <div className="flex items-center gap-3 rounded-xl border border-slate-200 p-3 dark:border-white/10">
                  <img
                    src={thumbnail}
                    alt="Preview"
                    className="h-16 w-16 rounded-lg object-cover ring-1 ring-slate-200 dark:ring-white/10"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">
                      {image ? image.name : "CURRENT IMAGE"}
                    </p>
                    <p className="text-xs text-slate-400">
                      {image ? `${(image.size / 1024).toFixed(0)} KB` : "SAVED"}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      pickImage(null);
                      if (!preview) setClearImage(true);
                      if (fileRef.current) fileRef.current.value = "";
                    }}
                    className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-white/10"
                    aria-label="Remove image"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  className="flex w-full flex-col items-center gap-1.5 rounded-xl border-2 border-dashed border-slate-200 px-4 py-6 text-sm text-slate-400 transition-colors hover:border-indigo-400 hover:text-indigo-500 dark:border-white/10 dark:hover:border-indigo-500"
                >
                  <ImagePlus className="h-6 w-6" />
                  Click to upload an image
                </button>
              )}
              {fieldError(formError, "image") && (
                <p className="text-xs text-rose-500">
                  {fieldError(formError, "image")}
                </p>
              )}
            </div>

            {editing && (
              <Input
                label="Your 6-digit code"
                name="code"
                type="password"
                inputMode="numeric"
                maxLength={6}
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
                placeholder="——————"
                hint="Required to save changes — identifies who edited this item."
                error={fieldError(formError, "code")}
                required
                autoComplete="one-time-code"
                data-1p-ignore="true"
                data-lpignore="true"
              />
            )}

            {formError?.message && !formError?.data && (
              <p className="text-sm text-rose-500">{formError.message}</p>
            )}
            {fieldError(formError, "branch_settings") && (
              <p className="text-sm text-rose-500">
                {fieldError(formError, "branch_settings")}
              </p>
            )}
            {fieldError(formError, "non_field_errors") && (
              <p className="text-sm text-rose-500">
                {fieldError(formError, "non_field_errors")}
              </p>
            )}

            <Button type="submit" loading={submitting} className="w-full">
              {editing ? `Save ${itemLabel}` : `Register ${itemLabel}`}
            </Button>
          </form>
        </Card>
      </div>
    </div>,
    document.body
  );
}
