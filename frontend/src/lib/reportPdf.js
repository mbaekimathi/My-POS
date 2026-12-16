// Turns the printable report DOM (blocks marked [data-pdf-section])
// into a real A4 PDF — the same html-to-image → jsPDF path the POS
// receipts use, so the file is pixel-identical to the on-screen
// report including its colours. Each section is placed whole; a
// section taller than a page is sliced at "quiet" (ink-free) rows so
// a text line is never cut in half.

import { downloadBlob } from "./pdf";

const A4 = { w: 210, h: 297 };
const MARGIN = 12; // mm
const GAP = 5; // mm between sections
const RATIO = 2; // raster scale — ~190 dpi at full width

const loadLibs = () =>
  Promise.all([import("html-to-image"), import("jspdf")]);

// Same fontEmbedCSS trick as receiptPdf.js — the font scan is the slow
// part of toPng, so it's computed once in the background.
let fontCssPromise = null;
const fontCss = () => {
  fontCssPromise ??= loadLibs()
    .then(([{ getFontEmbedCSS }]) => getFontEmbedCSS(document.body))
    .catch(() => "");
  return fontCssPromise;
};

export function warmReportPdfLibs() {
  loadLibs().catch(() => {});
  fontCss();
}

const loadImg = (src) =>
  new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Report image failed to load."));
    img.src = src;
  });

// Finds the lowest "quiet" row at or above `ideal` — a row with no dark
// pixels (no text/lines), so page cuts land in gaps between content.
// Falls back to `ideal` when nothing quiet is found above `min`.
function quietCut(ctx, w, ideal, min) {
  const h = ideal - min;
  if (h <= 0) return ideal;
  const { data } = ctx.getImageData(0, min, w, h);
  for (let y = h - 1; y >= 0; y--) {
    let dark = 0;
    for (let x = 0; x < w; x += 6) {
      const o = (y * w + x) * 4;
      if (data[o] + data[o + 1] + data[o + 2] < 480) dark++; // lum < ~160
      if (dark > 4) break;
    }
    if (dark <= 4) return min + y;
  }
  return ideal;
}

// Rasterizing the report DOM is the slow part (whole seconds), and
// Share / Download / Print each used to rebuild it from scratch. The
// built doc is cached per report element keyed on its HTML — a filter
// refetch re-renders and invalidates naturally, while a second action
// on an unchanged report reuses the first build.
const docCache = new WeakMap(); // root element -> { html, doc }

export async function buildDocPdf(root, title = "report") {
  const html = root.innerHTML;
  const hit = docCache.get(root);
  if (hit?.html === html) return hit.doc;
  const [{ toPng }, { jsPDF }] = await loadLibs();
  const css = await Promise.race([
    fontCss(),
    new Promise((r) => setTimeout(() => r(""), 1500)),
  ]);
  const sections = [...root.querySelectorAll("[data-pdf-section]")];
  const targets = sections.length ? sections : [root];
  const contentW = A4.w - 2 * MARGIN;
  const contentH = A4.h - 2 * MARGIN;
  const opts = { pixelRatio: RATIO, backgroundColor: "#ffffff" };
  if (css) opts.fontEmbedCSS = css;

  const doc = new jsPDF({
    unit: "mm",
    format: "a4",
    orientation: "p",
    compress: true,
  });
  doc.setProperties({ title, creator: "MY-ACCOUNTANT" });

  let cursor = MARGIN;
  let pageUsed = false;
  const newPage = () => {
    if (pageUsed) doc.addPage();
    cursor = MARGIN;
  };

  // Rasterize the sections in parallel — each toPng clones its own
  // node, so they don't depend on each other (same pattern the
  // receipt builder uses).
  const pngs = await Promise.all(targets.map((el) => toPng(el, opts)));
  for (const png of pngs) {
    const img = await loadImg(png);
    const imgH = (img.height / img.width) * contentW;
    if (imgH <= contentH) {
      // Fits — place whole, starting a fresh page when it won't fit
      // in the space left on this one.
      if (pageUsed && cursor + imgH > A4.h - MARGIN + 0.01) newPage();
      doc.addImage(png, "PNG", MARGIN, cursor, contentW, imgH);
      cursor += imgH + GAP;
      pageUsed = true;
      continue;
    }
    // Taller than a page — slice into page-height chunks, preferring
    // quiet rows for the cut so no text line is bisected.
    const cvs = document.createElement("canvas");
    cvs.width = img.width;
    cvs.height = img.height;
    const ctx = cvs.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(img, 0, 0);
    const pagePx = Math.floor((contentH / contentW) * img.width);
    let y = 0;
    while (y < img.height) {
      let cut = Math.min(y + pagePx, img.height);
      if (cut < img.height) {
        cut = quietCut(
          ctx,
          img.width,
          cut,
          y + Math.floor(pagePx * 0.55)
        );
      }
      const h = cut - y;
      const chunk = document.createElement("canvas");
      chunk.width = img.width;
      chunk.height = h;
      chunk
        .getContext("2d")
        .drawImage(cvs, 0, y, img.width, h, 0, 0, img.width, h);
      newPage();
      const chunkH = (h / img.width) * contentW;
      doc.addImage(
        chunk.toDataURL("image/png"),
        "PNG",
        MARGIN,
        MARGIN,
        contentW,
        chunkH
      );
      y = cut;
      cursor = MARGIN + chunkH + GAP;
      pageUsed = true;
    }
  }
  docCache.set(root, { html, doc });
  return doc;
}

export async function downloadDocPdf(root, filename, title) {
  const doc = await buildDocPdf(root, title);
  downloadBlob(doc.output("blob"), filename);
  return "downloaded";
}

export async function shareDocPdf(root, filename, { title, text } = {}) {
  const doc = await buildDocPdf(root, title);
  const blob = doc.output("blob");
  try {
    const file = new File([blob], filename, { type: "application/pdf" });
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file], title, text });
      return "shared";
    }
  } catch (err) {
    if (err.name === "AbortError") return "aborted";
  }
  downloadBlob(blob, filename);
  return "downloaded";
}
