// Prints the live #pos-receipt DOM as a real PDF. The @page-size path in
// printer.js only works when the print dialog honours CSS page sizes —
// Chrome drops them entirely once the user picks a non-default margin
// (ignore_page_size + centre-on-paper scaling for real printers), which
// leaves the receipt centred on a driver-sized 80x297 sheet. A PDF page
// box is authoritative in every viewer, so the paper always ends where
// the receipt ends — and PDFs get no browser header/footer either.
//
// Each .receipt-copy becomes its own PDF page sized to that copy, so
// receipt-printer drivers still cut between copies. The libraries are
// imported lazily so the ~400KB never hits first page load.

const PX_PER_MM = 96 / 25.4;

const loadLibs = () =>
  Promise.all([import("html-to-image"), import("jspdf")]);

// The web-font embed CSS is the slow part of rasterizing — without it,
// toPng rescans every stylesheet and re-inlines the font files on each
// copy. Compute it once in the background and pass it to toPng via
// fontEmbedCSS so each receipt rasterizes without rescanning.
let fontCssPromise = null;
const fontCss = () => {
  fontCssPromise ??= loadLibs()
    .then(([{ getFontEmbedCSS }]) => getFontEmbedCSS(document.body))
    .catch(() => "");
  return fontCssPromise;
};

// Kick off the lazy chunk download ahead of time (when a receipt modal
// opens / the POS mounts) so the first print doesn't stall on ~400KB of
// libraries, and start the font-embed CSS so it isn't computed inside
// the print path.
export function warmReceiptPdfLibs() {
  loadLibs().catch(() => {});
  fontCss();
}

// Print a blob URL through a hidden iframe — the browser's PDF viewer
// opens its print dialog for the document (jsPDF's autoPrint is a second
// trigger for viewers that run embedded print actions). Resolves once
// printing is done or after a safety timeout.
function printUrl(url) {
  return new Promise((resolve) => {
    const frame = document.createElement("iframe");
    frame.style.cssText =
      "position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0";
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      setTimeout(() => {
        frame.remove();
        URL.revokeObjectURL(url);
        resolve();
      }, 400);
    };
    frame.onload = () => {
      // Give the PDF viewer a beat to finish loading before asking it
      // to print — Firefox's viewer can silently drop an early call.
      setTimeout(() => {
        try {
          frame.contentWindow.addEventListener("afterprint", finish);
          frame.contentWindow.focus();
          frame.contentWindow.print();
        } catch {
          finish();
        }
      }, 300);
      setTimeout(finish, 60_000); // dialog dismissed without afterprint
    };
    frame.src = url;
    document.body.appendChild(frame);
  });
}

// Rasterize every target at the real paper width and build a PDF with
// one exact-height page per target. Returns the blob URL.
export async function buildReceiptPdf(el) {
  const [{ toPng }, { jsPDF }] = await loadLibs();
  const paper = el.classList.contains("receipt-58") ? 58 : 80;
  const copies = [...el.querySelectorAll(":scope > .receipt-copy")];
  const targets = copies.length ? copies : [el];
  const wholeReceipt = targets[0] === el;

  // The on-screen receipt is wider than paper (max-w-sm) and scrolls —
  // force the real print width and expand the box fully so the raster
  // isn't clipped to the visible scroll area.
  const saved = {
    width: el.style.width,
    padding: el.style.padding,
    height: el.style.height,
    maxHeight: el.style.maxHeight,
    overflow: el.style.overflow,
  };
  el.style.width = `${paper}mm`;
  // Same safe-area padding as the @media print rules — the rasterized
  // copy ends up ~68mm/~44mm wide, matching the imgW cap below so it
  // lands on the page at ~1:1 scale.
  el.style.padding =
    paper === 58 ? "2mm 12mm 2mm 2mm" : "2mm 10mm 2mm 2mm";
  el.style.height = "max-content";
  el.style.maxHeight = "none";
  el.style.overflow = "visible";
  try {
    // Rasterize the copies in parallel — each toPng clones its own
    // node, so they don't depend on each other. fontEmbedCSS is capped
    // so a stalled font fetch can't hold the print hostage.
    const dims = targets.map((t) => [t.offsetWidth, t.offsetHeight]);
    const opts = { pixelRatio: 4, backgroundColor: "#ffffff" };
    const css = await Promise.race([
      fontCss(),
      new Promise((r) => setTimeout(() => r(""), 1500)),
    ]);
    if (css) opts.fontEmbedCSS = css;
    const pngs = await Promise.all(targets.map((t) => toPng(t, opts)));
    let doc = null;
    for (let i = 0; i < targets.length; i++) {
      const png = pngs[i];
      const wMm = dims[i][0] / PX_PER_MM;
      const hMm = dims[i][1] / PX_PER_MM;
      // Loose copies get a small top margin on the page; the
      // whole-receipt raster already carries the receipt's own padding.
      const margin = wholeReceipt ? 0 : 1;
      const pageW = wholeReceipt ? wMm : paper;
      // Anchor the image to the left of the printer's printable strip
      // — the rightmost ~12mm of an 80mm roll (and the head edges
      // generally) is where thermal prints fade or get clipped, so the
      // raster spans ~2–68mm on 80mm paper and ~2–46mm on 58mm. A
      // centred/right-placed raster loses its right edge on
      // left-justified heads.
      const imgX = 2;
      const imgW = Math.min(wMm, pageW - imgX - 12);
      const imgH = imgW * (hMm / wMm);
      // The slip ends where the copy's content ends — the page is the
      // raster's real height, so the driver cuts right after the last
      // line with no blank tail. Every page stays PORTRAIT at the
      // roll's full width: jsPDF swaps a format shorter than it is
      // wide to landscape, which drivers render as a rotated
      // horizontal slip, so a short copy's page is clamped to at
      // least the roll width and the raster lands unrotated.
      const pageH = Math.max(imgH + margin * 2, pageW);
      if (!doc) {
        doc = new jsPDF({
          unit: "mm",
          format: [pageW, pageH],
          orientation: "p",
          compress: true,
        });
      } else {
        doc.addPage([pageW, pageH], "p");
      }
      doc.addImage(png, "PNG", imgX, margin, imgW, imgH);
    }
    doc.autoPrint();
    return doc.output("bloburl");
  } finally {
    Object.assign(el.style, saved);
  }
}

// Renders #pos-receipt to a PDF and opens the print dialog for it.
// Throws when rasterization/printing isn't possible — caller falls back
// to the @page-size path.
export async function printReceiptPdf() {
  const el = document.getElementById("pos-receipt");
  if (!el) throw new Error("No receipt on screen");
  // A4 sheets paginate the DOM natively — the exact-height raster page
  // is a roll-paper (58/80mm) trick only.
  if (el.classList.contains("receipt-a4"))
    throw new Error("A4 receipts print through the DOM path");
  const url = await buildReceiptPdf(el);
  await printUrl(url);
}
