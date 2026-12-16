import { apiBlob } from "./api";

const REVOKE_OPEN_MS = 5 * 60_000;
const REVOKE_DOWNLOAD_MS = 10_000;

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
    const blob = await apiBlob(path);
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
    throw err;
  }
}

export async function downloadPdf(path, filename) {
  downloadBlob(await apiBlob(path), filename);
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
  const blob = await apiBlob(path);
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
    blob = await apiBlob(path);
  } catch (err) {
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
