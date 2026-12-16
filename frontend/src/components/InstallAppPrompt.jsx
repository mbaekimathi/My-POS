import { Download, Share, SquarePlus, X } from "lucide-react";
import { useEffect, useState } from "react";
import {
  canPromptInstall,
  INSTALL_BANNER_EVENT,
  isFirefox,
  isInstalled,
  isInstallSnoozed,
  isIos,
  isMacSafari,
  onInstallStateChange,
  promptInstall,
  snoozeInstallPrompt,
} from "../lib/pwa";

function instructionText() {
  if (isIos())
    return "To install: tap the Share button in Safari, then choose “Add to Home Screen”.";
  if (isMacSafari()) return "To install: in Safari, choose File → Add to Dock.";
  if (isFirefox())
    return "Firefox can't install apps — open My Accountant in Chrome or Edge to install it, or keep using it here.";
  return "To install: open your browser menu and choose “Install app” or “Add to Home screen”.";
}

export default function InstallAppPrompt() {
  const [visible, setVisible] = useState(false);
  const [native, setNative] = useState(canPromptInstall());
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const evaluate = () => {
      setNative(canPromptInstall());
      setVisible(!isInstalled() && !isInstallSnoozed());
    };
    const force = () => {
      setNative(canPromptInstall());
      setVisible(!isInstalled());
    };
    evaluate();
    const off = onInstallStateChange(evaluate);
    window.addEventListener(INSTALL_BANNER_EVENT, force);
    return () => {
      off();
      window.removeEventListener(INSTALL_BANNER_EVENT, force);
    };
  }, []);

  if (!visible) return null;

  const dismiss = () => {
    snoozeInstallPrompt();
    setVisible(false);
  };

  const install = async () => {
    setBusy(true);
    try {
      if (await promptInstall()) {
        setVisible(false);
      } else {
        dismiss();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-x-3 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] z-50 animate-fade-up sm:inset-x-auto sm:right-5 sm:w-[22rem] lg:bottom-5">
      <div className="relative overflow-hidden rounded-2xl border border-slate-200/80 bg-white p-4 shadow-2xl shadow-slate-900/15 dark:border-white/10 dark:bg-[#0d1526] dark:shadow-black/50">
        <div className="pointer-events-none absolute -top-10 -right-10 h-28 w-28 rounded-full bg-indigo-500/15 blur-2xl" />
        <button
          onClick={dismiss}
          aria-label="Dismiss"
          className="absolute right-2.5 top-2.5 rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-white/10 dark:hover:text-slate-300"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="flex items-start gap-3">
          <img
            src="/icons/icon-192.png"
            alt=""
            className="h-12 w-12 shrink-0 rounded-xl shadow-md shadow-indigo-600/25"
          />
          <div className="min-w-0 pr-5">
            <p className="font-display text-sm font-bold text-slate-900 dark:text-white">
              Install My Accountant
            </p>
            <p className="mt-0.5 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              {native
                ? "Get the app on this device for faster, one-tap access — works offline too."
                : instructionText()}
            </p>
            {isIos() && !native && (
              <p className="mt-1.5 flex items-center gap-2 text-[11px] font-medium text-indigo-600 dark:text-indigo-400">
                <Share className="h-3.5 w-3.5" />
                Share
                <span className="text-slate-300 dark:text-slate-600">→</span>
                <SquarePlus className="h-3.5 w-3.5" />
                Add to Home Screen
              </p>
            )}
          </div>
        </div>

        <div className="mt-3 flex items-center gap-2">
          {native ? (
            <button
              onClick={install}
              disabled={busy}
              className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 px-4 py-2.5 text-sm font-semibold text-white shadow-md shadow-indigo-600/25 transition-all hover:brightness-110 disabled:opacity-60"
            >
              <Download className="h-4 w-4" />
              {busy ? "Installing…" : "Install now"}
            </button>
          ) : (
            <button
              onClick={dismiss}
              className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 px-4 py-2.5 text-sm font-semibold text-white shadow-md shadow-indigo-600/25 transition-all hover:brightness-110"
            >
              Got it
            </button>
          )}
          <button
            onClick={dismiss}
            className="rounded-xl px-3.5 py-2.5 text-sm font-medium text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-700 dark:text-slate-400 dark:hover:bg-white/5 dark:hover:text-slate-200"
          >
            Not now
          </button>
        </div>
      </div>
    </div>
  );
}
