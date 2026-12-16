import {
  ArrowLeft,
  FileDown,
  Printer,
  Share2,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import {
  TillSessionBody,
  TillSessionTitle,
  fmtD,
  fmtDT,
} from "../components/TillSession";
import { Button, Card, ErrorState, Spinner } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { api, roleBase } from "../lib/api";
import { iso } from "../lib/dateRange";
import { posSettingsOf } from "../lib/posSettings";
import {
  downloadDocPdf,
  shareDocPdf,
  warmReportPdfLibs,
} from "../lib/reportPdf";

// Printable till-session report — the same components the session page
// uses, so the printout is identical to what the user saw on screen.
// Always rendered light (paper is white), responsive on any device;
// `?act=print|pdf|share` runs an action as soon as the data is ready.
export default function AccountsTillSessionReport() {
  const { user } = useAuth();
  const toast = useToast();
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const base = roleBase(user);
  const from = params.get("from") ?? "";
  const to = params.get("to") ?? "";
  const act = params.get("act");

  const [data, setData] = useState(null);
  const [stock, setStock] = useState(null);
  const [company, setCompany] = useState({});
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [flowView, setFlowView] = useState("expected");
  const [busy, setBusy] = useState(null);
  const docRef = useRef(null);
  const acted = useRef(false);

  // Paper is white — drop dark mode while the report is mounted and
  // put it back when leaving. Also warm the PDF chunk in the
  // background so the first Download doesn't stall on it.
  useEffect(() => {
    warmReportPdfLibs();
    const el = document.documentElement;
    const had = el.classList.contains("dark");
    el.classList.remove("dark");
    return () => {
      if (had) el.classList.add("dark");
    };
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (from) qs.set("from", from);
      if (to) qs.set("to", to);
      const s = qs.toString();
      const [sessionData, defaults, stockRows] = await Promise.all([
        api(`/till/sessions/${id}/${s ? `?${s}` : ""}`),
        api("/branches/pos-defaults/").catch(() => null),
        // Same shelf stock ledger as the session page — hidden for
        // roles without store access (the fetch 403s and we hide it).
        api(`/stock-report/${s ? `?${s}` : ""}`).catch(() => null),
      ]);
      setData(sessionData);
      setStock(stockRows?.filter((i) => i.section === "SHELF") ?? null);
      setCompany(posSettingsOf({ settings: defaults?.settings }).company);
      setError(null);
    } catch (err) {
      setError(err.message);
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [id, from, to, toast]);

  useEffect(() => {
    load();
  }, [load]);

  const session = data?.session;
  const day = session
    ? iso(new Date(session.closed_at ?? Date.now()))
    : iso(new Date());
  const filename = `till-session-${id}-${day}.pdf`;
  const title = `Till session #${id}`;

  useEffect(() => {
    const prev = document.title;
    document.title = `${title} — MY-ACCOUNTANT`;
    return () => {
      document.title = prev;
    };
  }, [title]);

  const rangeLabel =
    from || to
      ? `Showing ${from ? fmtD(from) : "the start"} — ${to ? fmtD(to) : "now"}`
      : "All activity";

  const onDownload = async () => {
    setBusy("pdf");
    try {
      await downloadDocPdf(docRef.current, filename, title);
      toast.success("Report downloaded.");
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };

  const onShare = async () => {
    setBusy("share");
    try {
      const result = await shareDocPdf(docRef.current, filename, {
        title,
      });
      if (result === "downloaded") {
        toast.success(
          "Sharing isn't available on this device — the PDF was downloaded instead."
        );
      }
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };

  // One-tap actions linked from the session page (`?act=`). Cleared
  // from the URL so a refresh doesn't repeat them.
  useEffect(() => {
    if (!data || acted.current) return;
    acted.current = true;
    const next = new URLSearchParams(params);
    next.delete("act");
    setParams(next, { replace: true });
    if (act === "print") {
      // Hold the dialog until the web fonts land so the printout uses
      // Inter/Space Grotesk like the page does.
      Promise.race([
        document.fonts?.ready ?? Promise.resolve(),
        new Promise((r) => setTimeout(r, 2000)),
      ]).then(() => window.print());
    } else if (act === "pdf") {
      onDownload();
    } else if (act === "share") {
      onShare();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  const sub = [company.tagline, company.address].filter(Boolean).join(" · ");
  const bits = [
    company.phone,
    company.email,
    company.kra_pin ? `PIN ${company.kra_pin}` : "",
    company.website,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className="till-report-page min-h-screen bg-slate-100 text-slate-900 print:bg-white">
      {/* Toolbar — screen only */}
      <div className="sticky top-0 z-10 border-b border-slate-200 bg-white/90 backdrop-blur print:hidden">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-2 px-4 py-3">
          <Link to={`${base}/accounts/till/${id}`}>
            <Button variant="secondary" size="sm">
              <ArrowLeft className="h-4 w-4" />
              Till session
            </Button>
          </Link>
          <p className="ml-1 mr-auto hidden font-display text-sm font-bold sm:block">
            Till session report
          </p>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => window.print()}
          >
            <Printer className="h-3.5 w-3.5" />
            Print
          </Button>
          <Button
            variant="secondary"
            size="sm"
            loading={busy === "share"}
            onClick={onShare}
          >
            <Share2 className="h-3.5 w-3.5" />
            Share
          </Button>
          <Button
            size="sm"
            loading={busy === "pdf"}
            onClick={onDownload}
          >
            <FileDown className="h-3.5 w-3.5" />
            Download PDF
          </Button>
        </div>
      </div>

      {loading && !data ? (
        <div className="flex justify-center py-24">
          <Spinner />
        </div>
      ) : error && !data ? (
        <div className="mx-auto max-w-5xl px-4 py-10">
          <Card>
            <ErrorState message={error} onRetry={load} />
          </Card>
        </div>
      ) : data ? (
        <div className="mx-auto max-w-5xl px-3 py-6 sm:px-6 print:max-w-none print:p-0">
          <div
            ref={docRef}
            className="till-report mx-auto w-full max-w-4xl bg-white p-5 shadow-md shadow-slate-900/5 sm:p-8 print:max-w-none print:p-0 print:shadow-none"
          >
            {/* Company letterhead */}
            <div
              data-pdf-section
              className="flex flex-wrap items-end justify-between gap-4 border-b-2 border-slate-900 pb-4"
            >
              <div>
                <p className="font-display text-lg font-bold uppercase tracking-wide">
                  {company.name || "MY-ACCOUNTANT"}
                </p>
                {sub && (
                  <p className="mt-0.5 text-xs text-slate-500">{sub}</p>
                )}
                {bits && (
                  <p className="mt-0.5 text-xs text-slate-500">{bits}</p>
                )}
              </div>
              <div className="text-right">
                <p className="font-display text-xl font-bold">
                  Till session
                </p>
                <p className="mt-0.5 text-xs text-slate-500">
                  Generated {fmtDT(Date.now())}
                </p>
                <p className="text-xs text-slate-500">{rangeLabel}</p>
              </div>
            </div>

            {/* Session header — identical to the page */}
            <div
              data-pdf-section
              className="mt-6 flex flex-wrap items-center gap-3.5"
            >
              <TillSessionTitle session={session} data={data} />
            </div>

            <div className="mt-5">
              <TillSessionBody
                sessionId={id}
                data={data}
                storeReport={stock}
                flowView={flowView}
                onFlowView={setFlowView}
              />
            </div>

            <div
              data-pdf-section
              className="mt-6 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-3 text-[10px] text-slate-400"
            >
              <span>MY-ACCOUNTANT · Till session report</span>
              <span>{rangeLabel}</span>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
