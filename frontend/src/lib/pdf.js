import { apiBlob } from "./api";

// Report exports can require approval: PdfExportGate registers a hook
// that returns a signed ?export_grant= token once an authorised code is
// entered — null when the user may export directly, false when approval
// is declined.
let exportGate = null;
export function setPdfExportGate(fn) {
  exportGate = fn;
  lastGrant = null;
}

// A fresh grant covers the next few minutes of exports (server expires
// it at 5 min) so approving once doesn't re-prompt on every action.
const GRANT_REUSE_MS = 4 * 60_000;
let lastGrant = null; // { token, at }

async function gatedPath(path) {
  if (!exportGate) return path;
  let token = lastGrant && Date.now() - lastGrant.at < GRANT_REUSE_MS
    ? lastGrant.token
    : null;
  if (!token) {
    const grant = await exportGate(path);
    if (grant === false) return null;
    if (!grant) return path;
    token = grant;
    lastGrant = { token, at: Date.now() };
  }
  return `${path}${path.includes("?") ? "&" : "?"}export_grant=${encodeURIComponent(
    token
  )}`;
}

const isExportDenied = (err) => Boolean(err?.denied);

const REVOKE_OPEN_MS = 5 * 60_000;
const REVOKE_DOWNLOAD_MS = 10_000;

// Short-lived cache for generated PDFs. Open/Share/Download/Print on a
// report page all hit the same endpoint and generation can take seconds,
// so one fetch serves every action inside the window (same 60 s the POS
// caches use) and simultaneous clicks share the in-flight request.
const PDF_CACHE_MS = 60_000;
const pdfBlobCache = new Map(); // path -> { at, blob, promise }

export async function fetchPdfBlob(path) {
  const gated = await gatedPath(path);
  if (gated == null) {
    const err = new Error("Report export declined — approval is required.");
    err.denied = true;
    throw err;
  }
  const now = Date.now();
  const hit = pdfBlobCache.get(path);
  if (hit) {
    if (hit.blob && now - hit.at < PDF_CACHE_MS) {
      return Promise.resolve(hit.blob);
    }
    if (hit.promise) return hit.promise;
  }
  const entry = { at: now, blob: null, promise: null };
  entry.promise = apiBlob(gated).then(
    (blob) => {
      entry.at = Date.now();
      entry.blob = blob;
      entry.promise = null;
      return blob;
    },
    (err) => {
      pdfBlobCache.delete(path);
      throw err;
    }
  );
  pdfBlobCache.set(path, entry);
  return entry.promise;
}

const isIOS = () =>
  /iPad|iPhone|iPod/.test(navigator.userAgent) ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

const isAndroid = () => /Android/i.test(navigator.userAgent);

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), REVOKE_DOWNLOAD_MS);
}

async function copyText(value) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch {
    /* fall through to the legacy path */
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = value;
    ta.style.cssText =
      "position:fixed;top:0;left:0;opacity:0;pointer-events:none;";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

const LOADING_HTML = `<!doctype html><html><head><title>Preparing report…</title></head>
<body style="margin:0;display:flex;align-items:center;justify-content:center;min-height:100vh;font-family:system-ui,sans-serif;background:#f8fafc;color:#475569">
<p>Preparing your report…</p></body></html>`;

// Opens the tab synchronously inside the click handler — over a hosted
// connection the blob fetch can outlast the browser's user-activation
// window, so opening after the await gets the popup silently blocked.
// If the tab can't be opened at all, the file is downloaded instead.
export async function openPdf(path, filename = "report.pdf") {
  const w = window.open("", "_blank");
  if (w) {
    try {
      w.document.write(LOADING_HTML);
      w.document.close();
    } catch {
      /* navigation below still works */
    }
  }
  try {
    const blob = await fetchPdfBlob(path);
    if (w) {
      const url = URL.createObjectURL(blob);
      w.location.href = url;
      setTimeout(() => URL.revokeObjectURL(url), REVOKE_OPEN_MS);
      return "opened";
    }
    downloadBlob(blob, filename);
    return "downloaded";
  } catch (err) {
    w?.close();
    if (isExportDenied(err)) return "aborted";
    throw err;
  }
}

export async function downloadPdf(path, filename) {
  let blob;
  try {
    blob = await fetchPdfBlob(path);
  } catch (err) {
    if (isExportDenied(err)) return "aborted";
    throw err;
  }
  downloadBlob(blob, filename);
  return "downloaded";
}

// Prints the PDF through a hidden iframe — no popup required, so it
// can't be blocked. The frame stays alive until afterprint (or a
// generous timeout) because removing it cancels the print dialog.
function printBlobInIframe(blob) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const iframe = document.createElement("iframe");
    iframe.style.cssText =
      "position:fixed;right:0;bottom:0;width:0;height:0;border:0;";
    iframe.setAttribute("aria-hidden", "true");
    const cleanup = () => {
      iframe.remove();
      URL.revokeObjectURL(url);
    };
    const watchdog = setTimeout(() => {
      cleanup();
      resolve(false);
    }, 15_000);
    iframe.onload = () => {
      clearTimeout(watchdog);
      try {
        const win = iframe.contentWindow;
        if (!win || typeof win.print !== "function") throw new Error();
        win.addEventListener("afterprint", cleanup, { once: true });
        setTimeout(cleanup, 120_000);
        win.focus();
        win.print();
        resolve(true);
      } catch {
        cleanup();
        resolve(false);
      }
    };
    iframe.onerror = () => {
      clearTimeout(watchdog);
      cleanup();
      resolve(false);
    };
    iframe.src = url;
    document.body.appendChild(iframe);
  });
}

export async function printPdf(path, filename = "report.pdf") {
  let blob;
  try {
    blob = await fetchPdfBlob(path);
  } catch (err) {
    if (isExportDenied(err)) return "aborted";
    throw err;
  }
  // Phones/tablets can't print an embedded PDF — the native share sheet
  // offers Print / Save to Files instead.
  if (isIOS() || isAndroid()) {
    try {
      const file = new File([blob], filename, { type: "application/pdf" });
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file] });
        return "shared";
      }
    } catch (err) {
      if (err.name === "AbortError") return "aborted";
    }
  }
  if (await printBlobInIframe(blob)) return "printed";
  downloadBlob(blob, filename);
  return "downloaded";
}

// Cascade: file share → text share → clipboard → download the PDF, so
// the report always reaches the user even on HTTP deployments where
// navigator.share/clipboard don't exist, or when the fetch outlasted
// the user-activation window and share throws NotAllowedError.
export async function sharePdf(path, filename, { title, text } = {}) {
  let blob = null;
  let fetchError = null;
  try {
    blob = await fetchPdfBlob(path);
  } catch (err) {
    if (isExportDenied(err)) return "aborted";
    fetchError = err;
  }
  if (blob) {
    try {
      const file = new File([blob], filename, { type: "application/pdf" });
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title, text });
        return "shared";
      }
    } catch (err) {
      if (err.name === "AbortError") return "aborted";
    }
  }
  if (navigator.share) {
    try {
      await navigator.share({ title, text });
      return "shared";
    } catch (err) {
      if (err.name === "AbortError") return "aborted";
    }
  }
  if (await copyText(text ?? title ?? filename)) return "copied";
  if (blob) {
    downloadBlob(blob, filename);
    return "downloaded";
  }
  throw fetchError ?? new Error("Sharing isn't available on this device.");
}
