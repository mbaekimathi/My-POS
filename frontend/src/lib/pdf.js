import { apiBlob } from "./api";

async function blobUrl(path) {
  const blob = await apiBlob(path);
  return URL.createObjectURL(blob);
}

export async function openPdf(path) {
  const url = await blobUrl(path);
  window.open(url, "_blank");
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export async function downloadPdf(path, filename) {
  const url = await blobUrl(path);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export async function printPdf(path) {
  const url = await blobUrl(path);
  const w = window.open(url, "_blank");
  if (w) {
    w.addEventListener("load", () => {
      try {
        w.print();
      } catch {
        /* viewer handles printing */
      }
    });
  }
}

export async function sharePdf(path, filename, { title, text } = {}) {
  try {
    const blob = await apiBlob(path);
    const file = new File([blob], filename, { type: "application/pdf" });
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file], title, text });
      return "shared";
    }
  } catch (err) {
    if (err.name === "AbortError") return "aborted";
  }
  if (navigator.share) {
    try {
      await navigator.share({ title, text });
      return "shared";
    } catch (err) {
      if (err.name === "AbortError") return "aborted";
    }
  }
  await navigator.clipboard.writeText(text ?? title ?? filename);
  return "copied";
}
