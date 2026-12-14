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

/** True when the browser can show its native install dialog. */
export function canPromptInstall() {
  return deferredPrompt != null;
}

/** Trigger the native install dialog. Resolves true when accepted. */
export async function promptInstall() {
  if (!deferredPrompt) return false;
  deferredPrompt.prompt();
  const { outcome } = await deferredPrompt.userChoice;
  if (outcome === "accepted") deferredPrompt = null;
  emit();
  return outcome === "accepted";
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
