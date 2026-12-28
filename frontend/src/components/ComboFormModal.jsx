import { ChevronDown, ImagePlus, Layers, Plus, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../lib/api";
import { cleanQty, qtyInput } from "../lib/num";
import { withStockBranch } from "../lib/stockBranch";
import { Button, Card, Input } from "./ui";

const selectCls =
  "w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 shadow-sm transition-all hover:border-slate-300 focus:border-indigo-500 focus:outline-none focus:ring-4 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:hover:border-white/20 dark:focus:border-indigo-400";

function fieldError(err, field) {
  const v = err?.data?.[field];
  if (!v) return null;
  if (!Array.isArray(v)) return String(v);
  const first = v.find(Boolean);
  return typeof first === "string" ? first : first ? JSON.stringify(first) : null;
}

function ItemCombobox({ items, value, disabledIds, onChange, ariaLabel }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const wrapRef = useRef(null);
  const inputRef = useRef(null);
  const picked = items.find((i) => i.id === Number(value));

  useEffect(() => {
    const onDoc = (e) => {
      if (!wrapRef.current?.contains(e.target)) {
        setOpen(false);
        setQuery("");
      }
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);

  const q = query.trim();
  const options = q ? items.filter((i) => i.name.includes(q)) : items;
  const firstEnabled = options.find((i) => !disabledIds.has(String(i.id)));

  const pick = (item) => {
    onChange(String(item.id));
    setOpen(false);
    setQuery("");
  };

  return (
    <div ref={wrapRef} className="relative min-w-0 flex-1">
      <input
        ref={inputRef}
        value={open ? query : picked?.name ?? ""}
        onFocus={() => {
          setQuery("");
          setOpen(true);
        }}
        onChange={(e) => setQuery(e.target.value.toUpperCase())}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            setOpen(false);
            setQuery("");
          } else if (e.key === "Enter") {
            e.preventDefault();
            if (firstEnabled) pick(firstEnabled);
          }
        }}
        placeholder={picked ? picked.name : "Select an item…"}
        aria-label={ariaLabel}
        autoComplete="off"
        className={`${selectCls} pr-9`}
      />
      <button
        type="button"
        tabIndex={-1}
        onClick={() => {
          if (open) {
            setOpen(false);
            setQuery("");
          } else {
            inputRef.current?.focus();
          }
        }}
        className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-slate-400 transition-colors hover:text-slate-600 dark:hover:text-slate-300"
        aria-label={`Toggle item ${ariaLabel} list`}
      >
        <ChevronDown className="h-4 w-4" />
      </button>
      {open && (
        <ul
          role="listbox"
          className="scroll-slim absolute inset-x-0 top-full z-30 mt-1.5 max-h-52 overflow-y-auto rounded-xl border border-slate-200 bg-white py-1 shadow-lg shadow-slate-900/10 dark:border-white/10 dark:bg-[#0d1526]"
        >
          {options.length === 0 ? (
            <li className="px-3.5 py-3 text-xs text-slate-400">
              No items match your search.
            </li>
          ) : (
            options.map((i) => {
              const taken = disabledIds.has(String(i.id));
              return (
                <li key={i.id}>
                  <button
                    type="button"
                    disabled={taken}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      if (!taken) pick(i);
                    }}
                    className="flex w-full items-center gap-3 px-3.5 py-2 text-left transition-colors hover:bg-indigo-50 disabled:opacity-40 dark:hover:bg-indigo-500/10"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold">{i.name}</p>
                      <p className="truncate text-xs text-slate-400">
                        {i.category?.name ?? "—"} · {i.unit_of_measure}
                      </p>
                    </div>
                  </button>
                </li>
              );
            })
          )}
        </ul>
      )}
    </div>
  );
}

export default function ComboFormModal({
  section = "COUNTER",
  open,
  editing = null,
  items = [],
  stockBranch,
  onClose,
  onSaved,
}) {
  const [categories, setCategories] = useState([]);
  const [categoryName, setCategoryName] = useState("");
  const [name, setName] = useState("");
  const [price, setPrice] = useState("");
  const [lines, setLines] = useState([{ item: "", portions: "" }]);
  const [code, setCode] = useState("");
  const [image, setImage] = useState(null);
  const [preview, setPreview] = useState(null);
  const [clearImage, setClearImage] = useState(false);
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
    setName(editing?.name ?? "");
    setPrice(editing?.min_selling_price ?? "");
    setClearImage(false);
    pickImage(null);
    if (fileRef.current) fileRef.current.value = "";
    setLines(
      editing?.components?.length
        ? editing.components.map((c) => ({
            item: String(c.item),
            portions: qtyInput(c.portions),
          }))
        : [{ item: "", portions: "" }]
    );
    setCode("");
    setFormError(null);
    setSubmitting(false);
    api(withStockBranch(`/item-categories/?section=${section}`, stockBranch))
      .then(setCategories)
      .catch(() => setCategories([]));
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

  const eligible = items.filter(
    (i) =>
      !i.is_suspended && !(i.components?.length > 0) && i.id !== editing?.id
  );
  const itemById = (id) => eligible.find((i) => i.id === Number(id));

  const setLine = (idx, patch) =>
    setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, ...patch } : l)));
  const addLine = () =>
    setLines((prev) => [...prev, { item: "", portions: "" }]);
  const removeLine = (idx) =>
    setLines((prev) => prev.filter((_, i) => i !== idx));

  const submit = async (e) => {
    e.preventDefault();
    setFormError(null);

    if (!categoryName.trim()) {
      setFormError({ message: "Please select or enter a category." });
      return;
    }
    if (!price || Number(price) < 0) {
      setFormError({
        data: { min_selling_price: ["Enter the selling price."] },
      });
      return;
    }
    if (lines.some((l) => (l.item === "") !== (l.portions === ""))) {
      setFormError({
        message: "Complete or remove the empty item rows.",
      });
      return;
    }
    const chosen = lines.filter((l) => l.item && l.portions);
    if (!chosen.length) {
      setFormError({
        message: "Add at least one item with its portions.",
      });
      return;
    }
    if (new Set(chosen.map((l) => l.item)).size !== chosen.length) {
      setFormError({ message: "Each item can only appear once." });
      return;
    }
    if (chosen.some((l) => !(Number(l.portions) > 0))) {
      setFormError({ message: "Portions must be more than zero." });
      return;
    }
    if (editing && !/^\d{6}$/.test(code)) {
      setFormError({
        data: { code: ["Enter your 6-digit code to save changes."] },
      });
      return;
    }

    const fd = new FormData();
    fd.append("section", section);
    fd.append("category_name", categoryName.trim());
    fd.append("name", name.trim());
    fd.append("unit_of_measure", "COMBO");
    fd.append("for_sale", "true");
    fd.append("track_stock", "true");
    fd.append("min_selling_price", price);
    // Multipart can't nest — DRF expands components[0]item keys into the
    // components list.
    chosen.forEach((l, i) => {
      fd.append(`components[${i}]item`, l.item);
      fd.append(`components[${i}]portions`, l.portions);
    });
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
        { method: editing ? "PATCH" : "POST", body: fd }
      );
      onSaved?.(saved);
    } catch (err) {
      setFormError(err);
    } finally {
      setSubmitting(false);
    }
  };

  const thumbnail = preview || (!clearImage ? editing?.image : null);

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
              <Layers className="h-4.5 w-4.5 text-indigo-600 dark:text-indigo-400" />
              <h3 className="font-display font-semibold">
                {editing ? "Edit Combination" : "New Combination"}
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
                htmlFor="combo-category"
                className="block text-sm font-semibold text-slate-700 dark:text-slate-300"
              >
                Category
              </label>
              <input
                id="combo-category"
                name="category"
                list="combo-category-suggestions"
                value={categoryName}
                onChange={(e) => setCategoryName(e.target.value.toUpperCase())}
                placeholder="E.G. COMBO DEALS"
                required
                autoComplete="off"
                className={`${selectCls} uppercase`}
              />
              <datalist id="combo-category-suggestions">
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
              label="Combination name"
              name="name"
              value={name}
              onChange={(e) => setName(e.target.value.toUpperCase())}
              placeholder="E.G. CHICKEN + CHIPS + SODA"
              error={fieldError(formError, "name")}
              required
              autoComplete="off"
              className="uppercase"
            />

            <Input
              label="Selling price"
              name="min_selling_price"
              type="number"
              min="0"
              step="0.01"
              inputMode="decimal"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              placeholder="0.00"
              error={fieldError(formError, "min_selling_price")}
              required
            />

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="block text-sm font-semibold text-slate-700 dark:text-slate-300">
                  Items in this combination
                </span>
                <button
                  type="button"
                  onClick={addLine}
                  className="flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-indigo-600 transition-colors hover:bg-indigo-50 dark:text-indigo-400 dark:hover:bg-indigo-500/10"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add item
                </button>
              </div>
              <p className="text-xs text-slate-400 dark:text-slate-500">
                Portions are counted in the item&apos;s own unit and are
                deducted from its stock when the combination is sold —
                sales still go through when a component runs out (its
                stock can go negative). The combination&apos;s own stock
                controls availability: at 0 it shows OUT OF STOCK and
                cannot be sold.
              </p>

              <div className="space-y-2">
                {lines.map((line, idx) => {
                  const picked = itemById(line.item);
                  const pickedElsewhere = new Set(
                    lines
                      .map((l, i) => (i === idx ? null : l.item))
                      .filter(Boolean)
                  );
                  return (
                    <div
                      key={idx}
                      className="flex items-start gap-2 rounded-xl border border-slate-200 p-2.5 dark:border-white/10"
                    >
                      <ItemCombobox
                        items={eligible}
                        value={line.item}
                        disabledIds={pickedElsewhere}
                        onChange={(v) => setLine(idx, { item: v })}
                        ariaLabel={`Item ${idx + 1}`}
                      />
                      <div className="w-28 shrink-0">
                        <input
                          type="text"
                          inputMode="decimal"
                          value={line.portions}
                          onChange={(e) =>
                            setLine(idx, {
                              portions: cleanQty(e.target.value),
                            })
                          }
                          placeholder="Portions"
                          aria-label={`Portions for item ${idx + 1}`}
                          className={selectCls}
                        />
                        {picked && (
                          <p className="mt-1 text-center text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                            {picked.unit_of_measure}
                          </p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => removeLine(idx)}
                        disabled={lines.length === 1}
                        className="mt-1 rounded-lg p-2 text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-500 disabled:opacity-40 dark:hover:bg-rose-500/10"
                        aria-label={`Remove item ${idx + 1}`}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  );
                })}
              </div>
              {fieldError(formError, "components") && (
                <p className="text-xs text-rose-500">
                  {fieldError(formError, "components")}
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <span className="block text-sm font-semibold text-slate-700 dark:text-slate-300">
                Combination image{" "}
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
              <p className="text-xs text-slate-400 dark:text-slate-500">
                Shown on this combination&apos;s button on the selling screen.
              </p>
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
                hint="Required to save changes — identifies who edited this combination."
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
            {fieldError(formError, "non_field_errors") && (
              <p className="text-sm text-rose-500">
                {fieldError(formError, "non_field_errors")}
              </p>
            )}

            <Button type="submit" loading={submitting} className="w-full">
              {editing ? "Save Combination" : "Create Combination"}
            </Button>
          </form>
        </Card>
      </div>
    </div>,
    document.body
  );
}
