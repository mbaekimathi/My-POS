import { PackagePlus, X } from "lucide-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../lib/api";
import { qtyInput } from "../lib/num";
import { withStockBranch } from "../lib/stockBranch";
import { Badge, Button, Card, Input } from "./ui";

const selectCls =
  "w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 shadow-sm transition-all hover:border-slate-300 focus:border-indigo-500 focus:outline-none focus:ring-4 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:hover:border-white/20 dark:focus:border-indigo-400";

function fieldError(err, field) {
  const v = err?.data?.[field];
  if (!v) return null;
  return Array.isArray(v) ? v[0] : String(v);
}

export default function StockModal({
  item,
  open,
  stockBranch,
  onClose,
  onSaved,
}) {
  const [stockQty, setStockQty] = useState("");
  const [serials, setSerials] = useState([]);
  const [serialInput, setSerialInput] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState(null);

  const serialTracked = !!item?.track_serials;

  useEffect(() => {
    if (!open) return;
    setStockQty(qtyInput(item?.stock_qty));
    setSerials(item?.serials ?? []);
    setSerialInput("");
    setFormError(null);
    setSubmitting(false);
  }, [open, item]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const addSerials = () => {
    const parts = serialInput
      .split(/[\n,]/)
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);
    if (!parts.length) return;
    const dupe = parts.find(
      (p, i) => serials.includes(p) || parts.indexOf(p) !== i
    );
    if (dupe) {
      setFormError({
        data: { serials: [`"${dupe}" is already in the list.`] },
      });
      return;
    }
    setFormError(null);
    setSerials((prev) => [...prev, ...parts]);
    setSerialInput("");
  };

  const removeSerial = (s) =>
    setSerials((prev) => prev.filter((x) => x !== s));

  const submit = async (e) => {
    e.preventDefault();
    setFormError(null);
    setSubmitting(true);
    try {
      const saved = await api(
        withStockBranch(`/items/${item.id}/`, stockBranch),
        {
          method: "PATCH",
          body: serialTracked
            ? { serials }
            : { stock_qty: stockQty === "" ? 0 : Number(stockQty) },
        }
      );
      onSaved?.(saved);
    } catch (err) {
      setFormError(err);
    } finally {
      setSubmitting(false);
    }
  };

  if (!open || !item) return null;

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
              <PackagePlus className="h-4.5 w-4.5 text-indigo-600 dark:text-indigo-400" />
              <h3 className="font-display font-semibold">Manage stock</h3>
              <Badge tone="indigo" className="uppercase">
                {item.section}
              </Badge>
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
            <div>
              <p className="truncate text-sm font-semibold">{item.name}</p>
              <p className="text-xs text-slate-400">
                {item.category?.name ?? "UNCATEGORIZED"} ·{" "}
                {item.unit_of_measure}
              </p>
            </div>

            {serialTracked ? (
              <div className="space-y-1.5">
                <label
                  htmlFor="stock-serial"
                  className="block text-sm font-semibold text-slate-700 dark:text-slate-300"
                >
                  Serial numbers
                </label>
                <div className="flex gap-2">
                  <input
                    id="stock-serial"
                    name="serial_number"
                    value={serialInput}
                    onChange={(e) =>
                      setSerialInput(e.target.value.toUpperCase())
                    }
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        addSerials();
                      }
                    }}
                    placeholder="SCAN OR TYPE A SERIAL NUMBER"
                    autoComplete="off"
                    className={`${selectCls} uppercase`}
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    className="shrink-0"
                    onClick={addSerials}
                  >
                    Add
                  </Button>
                </div>
                {fieldError(formError, "serials") ? (
                  <p className="text-xs text-rose-500">
                    {fieldError(formError, "serials")}
                  </p>
                ) : (
                  <p className="text-xs text-slate-400 dark:text-slate-500">
                    Separate multiple serials with commas.
                  </p>
                )}
                {serials.length > 0 && (
                  <div className="scroll-slim max-h-40 space-y-1 overflow-y-auto rounded-xl border border-slate-200 p-2 dark:border-white/10">
                    {serials.map((s, i) => (
                      <div
                        key={s}
                        className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-1.5 dark:bg-white/5"
                      >
                        <span className="truncate text-xs font-semibold tracking-wide">
                          {i + 1}. {s}
                        </span>
                        <button
                          type="button"
                          onClick={() => removeSerial(s)}
                          aria-label={`Remove ${s}`}
                          className="rounded-md p-1 text-slate-400 hover:bg-slate-200 hover:text-slate-600 dark:hover:bg-white/10"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
                <p className="text-xs font-medium text-amber-600 dark:text-amber-400">
                  Quantity in stock: {serials.length}
                </p>
              </div>
            ) : (
              <Input
                label="Quantity in stock"
                name="stock_qty"
                type="number"
                min="0"
                step="any"
                inputMode="decimal"
                value={stockQty}
                onChange={(e) => setStockQty(e.target.value)}
                placeholder="0"
                error={fieldError(formError, "stock_qty")}
                required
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
              Save stock
            </Button>
          </form>
        </Card>
      </div>
    </div>,
    document.body
  );
}
