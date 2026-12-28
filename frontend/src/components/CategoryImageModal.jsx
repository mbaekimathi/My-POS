import { ImagePlus, Images, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { withStockBranch } from "../lib/stockBranch";
import ModalShell from "./ModalShell";
import { Button, Input } from "./ui";

function fieldError(err, field) {
  const v = err?.data?.[field];
  if (!v) return null;
  return Array.isArray(v) ? v[0] : String(v);
}

export default function CategoryImageModal({
  open,
  category = null,
  itemCount = 0,
  currentImage = null,
  stockBranch,
  onClose,
  onSaved,
}) {
  const [image, setImage] = useState(null);
  const [preview, setPreview] = useState(null);
  const [code, setCode] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState(null);
  const fileRef = useRef(null);

  const pickImage = (file) => {
    setImage(file ?? null);
    setPreview((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return file ? URL.createObjectURL(file) : null;
    });
  };

  // Reset each time the modal opens
  useEffect(() => {
    if (!open) return;
    pickImage(null);
    if (fileRef.current) fileRef.current.value = "";
    setCode("");
    setFormError(null);
    setSubmitting(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => () => preview && URL.revokeObjectURL(preview), [preview]);

  const submit = async (e, remove = false) => {
    e.preventDefault();
    setFormError(null);
    if (!remove && !image) {
      setFormError({ data: { image: ["Choose an image to apply."] } });
      return;
    }
    if (!/^\d{6}$/.test(code)) {
      setFormError({
        data: { code: ["Enter your 6-digit code to apply this image."] },
      });
      return;
    }
    const fd = new FormData();
    fd.append("image", remove ? "" : image);
    fd.append("code", code);
    setSubmitting(true);
    try {
      const res = await api(
        withStockBranch(
          `/item-categories/${category.id}/image/`,
          stockBranch
        ),
        { method: "POST", body: fd }
      );
      onSaved?.(res, remove);
    } catch (err) {
      setFormError(err);
    } finally {
      setSubmitting(false);
    }
  };

  if (!open || !category) return null;

  const thumbnail = preview || currentImage;

  return (
    <ModalShell
      icon={Images}
      title="Category image"
      sub={`${category.name} · ${itemCount} item${itemCount !== 1 ? "s" : ""}`}
      onClose={onClose}
    >
      <form onSubmit={submit} className="space-y-4">
        <p className="text-xs text-slate-500 dark:text-slate-400">
          The image is applied to every item in this category — use the
          item's edit popup afterwards to change or remove it where it
          doesn't belong.
        </p>

        <div className="space-y-1.5">
          <span className="block text-sm font-semibold text-slate-700 dark:text-slate-300">
            Image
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
                  {image
                    ? `${(image.size / 1024).toFixed(0)} KB`
                    : "SHARED BY ALL ITEMS"}
                </p>
              </div>
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-white/10"
                aria-label="Choose a different image"
              >
                <ImagePlus className="h-4 w-4" />
              </button>
              {image && (
                <button
                  type="button"
                  onClick={() => {
                    pickImage(null);
                    if (fileRef.current) fileRef.current.value = "";
                  }}
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-white/10"
                  aria-label="Clear picked image"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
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

        <Input
          label="Your 6-digit code"
          name="code"
          type="password"
          inputMode="numeric"
          maxLength={6}
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
          placeholder="——————"
          hint="Required — identifies who changed these items."
          error={fieldError(formError, "code")}
          required
          autoComplete="one-time-code"
          data-1p-ignore="true"
          data-lpignore="true"
        />

        {formError?.message && !formError?.data && (
          <p className="text-sm text-rose-500">{formError.message}</p>
        )}

        <Button type="submit" loading={submitting} className="w-full">
          Apply to {itemCount} item{itemCount !== 1 ? "s" : ""}
        </Button>
        {currentImage && !image && (
          <Button
            type="button"
            variant="secondary"
            loading={submitting}
            className="w-full"
            onClick={(e) => submit(e, true)}
          >
            Remove image from all items
          </Button>
        )}
      </form>
    </ModalShell>
  );
}
