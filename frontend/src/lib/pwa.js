// PWA install state: captures the browser's beforeinstallprompt event,
// tracks installed/snoozed state, and registers the service worker.

const SNOOZE_KEY = "ma_install_snooze_until";
const SNOOZE_MS = 3 * 24 * 60 * 60 * 1000; // re-prompt after 3 days

export const INSTALL_BANNER_EVENT = "ma:show-install-banner";

let deferredPrompt = null;
let initialized = false;
const listeners = new Set();

function emit() {
  listeners.forEach((cb) => cb());
}

/** Subscribe to install-state changes. Returns an unsubscribe function. */
export function onInstallStateChange(cb) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function isInstalled() {
  return (
    window.matchMedia?.("(display-mode: standalone)").matches ||
    window.matchMedia?.("(display-mode: fullscreen)").matches ||
    window.navigator.standalone === true // iOS Safari
  );
}

export function isIos() {
  const ua = window.navigator.userAgent;
  return (
    /iphone|ipad|ipod/i.test(ua) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
  );
}

/** Firefox has no install prompt API (desktop) — needs manual instructions. */
export function isFirefox() {
  return /firefox|fxios/i.test(window.navigator.userAgent);
}

/** macOS Safari installs via File → Add to Dock (Safari 17+). */
export function isMacSafari() {
  const ua = window.navigator.userAgent;
  return (
    /safari/i.test(ua) &&
    !/chrome|chromium|crios|edg|opr|opera|android/i.test(ua) &&
    !isIos()
  );
}

/** True when the browser can show its native install dialog. */
export function canPromptInstall() {
  // navigator.install (Web Install API) can prompt even before/without
  // beforeinstallprompt — e.g. Edge, where it's shipping first.
  return deferredPrompt != null || typeof navigator.install === "function";
}

/** Trigger the native install dialog. Resolves true when accepted. */
export async function promptInstall() {
  if (deferredPrompt) {
    // The event is single-use: once prompt() runs it can't be shown again, so
    // clear it either way — Chrome refires beforeinstallprompt when eligible.
    const event = deferredPrompt;
    deferredPrompt = null;
    event.prompt();
    const { outcome } = await event.userChoice;
    emit();
    return outcome === "accepted";
  }
  if (typeof navigator.install === "function") {
    try {
      await navigator.install();
      emit();
      return true;
    } catch {
      emit();
      return false;
    }
  }
  return false;
}

export function isInstallSnoozed() {
  const until = Number(localStorage.getItem(SNOOZE_KEY) || 0);
  return until > Date.now();
}

export function snoozeInstallPrompt() {
  localStorage.setItem(SNOOZE_KEY, String(Date.now() + SNOOZE_MS));
}

/** Force the install banner to reappear (clears the snooze). */
export function requestInstallBanner() {
  localStorage.removeItem(SNOOZE_KEY);
  window.dispatchEvent(new Event(INSTALL_BANNER_EVENT));
}

/** Call once at app start: captures install prompts + registers the SW. */
export function initPwa() {
  if (initialized) return;
  initialized = true;

  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferredPrompt = event;
    emit();
  });

  window.addEventListener("appinstalled", () => {
    deferredPrompt = null;
    localStorage.removeItem(SNOOZE_KEY);
    emit();
  });

  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker
        .register("/sw.js")
        .then((registration) => {
          // Pick up new deploys while the app stays open.
          window.setInterval(() => registration.update(), 60 * 60 * 1000);
        })
        .catch(() => {});
    });
  }
}
