import {
  ArrowUpRight,
  Check,
  Download,
  Loader2,
  Radar,
  Share2,
} from "lucide-react";
import { useEffect, useState } from "react";
import PulseChat from "../components/PulseChat";
import { useAuth } from "../context/AuthContext";
import { api } from "../lib/api";
import {
  canPromptInstall,
  isInstalled,
  onInstallStateChange,
  promptInstall,
} from "../lib/pwa";

const DOT = {
  ok: "bg-emerald-500",
  amber: "bg-amber-500",
  rose: "bg-rose-500",
};

function SignIn() {
  const { login } = useAuth();
  const [form, setForm] = useState({ login_code: "", password: "" });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await login(form.login_code, form.password);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-1 items-center justify-center p-6">
      <form
        onSubmit={submit}
        className="w-full max-w-xs space-y-4 rounded-3xl border border-white/10 bg-white/[0.04] p-6"
      >
        <div className="text-center">
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-600 via-violet-600 to-fuchsia-500 text-white shadow-lg shadow-indigo-600/30">
            <Radar className="h-6 w-6" />
          </span>
          <h1 className="mt-3 font-display text-lg font-bold">Pulse</h1>
          <p className="text-xs text-slate-400">
            Admin sign-in — your 6-digit code and password.
          </p>
        </div>
        <input
          className="w-full rounded-xl border border-white/10 bg-white/5 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-indigo-400 focus:outline-none"
          placeholder="6-digit login code"
          inputMode="numeric"
          maxLength={6}
          value={form.login_code}
          onChange={(e) =>
            setForm((f) => ({ ...f, login_code: e.target.value }))
          }
        />
        <input
          className="w-full rounded-xl border border-white/10 bg-white/5 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-indigo-400 focus:outline-none"
          placeholder="6-digit password"
          type="password"
          inputMode="numeric"
          maxLength={6}
          value={form.password}
          onChange={(e) =>
            setForm((f) => ({ ...f, password: e.target.value }))
          }
        />
        {error && <p className="text-xs text-rose-400">{error}</p>}
        <button
          type="submit"
          disabled={busy}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 py-2.5 text-sm font-semibold text-white shadow-md shadow-indigo-600/30 disabled:opacity-60"
        >
          {busy && <Loader2 className="h-4 w-4 animate-spin" />}
          Sign in
        </button>
      </form>
    </div>
  );
}

export default function ChatApp() {
  const { user, loading } = useAuth();
  const [tone, setTone] = useState("ok");
  const [installable, setInstallable] = useState(canPromptInstall());
  const [copied, setCopied] = useState(false);

  // Hand the install link to another admin — Web Share where it
  // exists (phones, installed PWAs), clipboard everywhere else.
  const shareApp = async () => {
    const url = `${window.location.origin}/chat.html`;
    const text =
      "Pulse — the business overview chat. Install it, then sign in " +
      "with your 6-digit admin code + password.";
    try {
      if (navigator.share) {
        await navigator.share({ title: "Pulse", text, url });
        return;
      }
      throw new Error("unsupported");
    } catch (err) {
      if (err?.name === "AbortError") return; // sheet dismissed
      try {
        await navigator.clipboard.writeText(`${text}\n${url}`);
      } catch {
        window.prompt("Copy the Pulse link:", url);
      }
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  // Header status dot — the same light feed the in-app button polls.
  useEffect(() => {
    if (!user) return undefined;
    let live = true;
    const check = async () => {
      try {
        const d = await api("/pulse/?light=1");
        if (live) setTone(d.tone ?? "ok");
      } catch {
        /* keep the last dot */
      }
    };
    check();
    const id = setInterval(() => {
      if (!document.hidden) check();
    }, 90000);
    return () => {
      live = false;
      clearInterval(id);
    };
  }, [user]);

  useEffect(
    () => onInstallStateChange(() => setInstallable(canPromptInstall())),
    []
  );

  let body;
  if (loading) {
    body = (
      <div className="flex flex-1 items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-indigo-500" />
      </div>
    );
  } else if (!user) {
    body = <SignIn />;
  } else if (user.role !== "ADMIN" && user.role !== "IT_SUPPORT") {
    body = (
      <div className="flex flex-1 items-center justify-center p-6 text-center">
        <p className="max-w-xs text-sm text-slate-400">
          Pulse answers for admins — your account doesn't have access.
          Sign in with an admin or IT support account.
        </p>
      </div>
    );
  } else {
    body = <PulseChat />;
  }

  return (
    <div className="flex h-dvh flex-col bg-[#0a0f1e] text-slate-100">
      <header className="flex items-center gap-3 border-b border-white/5 bg-[#0a0f1e]/95 px-4 py-3 backdrop-blur">
        <span className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-600 via-violet-600 to-fuchsia-500 text-white shadow-lg shadow-indigo-600/25">
          <Radar className="h-5 w-5" />
          <span
            className={`absolute -right-0.5 -top-0.5 h-3 w-3 rounded-full ring-2 ring-[#0a0f1e] ${DOT[tone]}`}
            title="Company health"
          />
        </span>
        <div className="min-w-0 flex-1">
          <h1 className="font-display font-bold leading-tight">Pulse</h1>
          <p className="truncate text-xs text-slate-400">
            Ask about every shop — or one.
          </p>
        </div>
        <button
          type="button"
          onClick={shareApp}
          className="flex items-center gap-1.5 rounded-full border border-white/10 px-3 py-1.5 text-xs font-semibold text-slate-300 hover:bg-white/5"
          title="Share the app link with another admin"
        >
          {copied ? (
            <Check className="h-3.5 w-3.5 text-emerald-400" />
          ) : (
            <Share2 className="h-3.5 w-3.5" />
          )}
          {copied ? "Copied" : "Share"}
        </button>
        {installable && !isInstalled() && (
          <button
            type="button"
            onClick={() => promptInstall()}
            className="flex items-center gap-1.5 rounded-full border border-white/10 px-3 py-1.5 text-xs font-semibold text-slate-300 hover:bg-white/5"
          >
            <Download className="h-3.5 w-3.5" />
            Install
          </button>
        )}
        <a
          href="/"
          className="flex items-center gap-1 rounded-full border border-white/10 px-3 py-1.5 text-xs font-semibold text-slate-300 hover:bg-white/5"
        >
          Full app
          <ArrowUpRight className="h-3.5 w-3.5" />
        </a>
      </header>
      {body}
    </div>
  );
}
