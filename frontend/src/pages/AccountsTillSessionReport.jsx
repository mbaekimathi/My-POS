import {
  ArrowLeft,
  FileDown,
  Printer,
  Share2,
  SlidersHorizontal,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import {
  TillSessionBody,
  TillSessionTitle,
  fmtD,
  fmtDT,
} from "../components/TillSession";
import TillReportOptions, {
  visibleTillSections,
} from "../components/TillReportOptions";
import { Button, Card, ErrorState, Spinner } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { api, roleBase } from "../lib/api";
import { iso } from "../lib/dateRange";
import { downloadPdf, sharePdf } from "../lib/pdf";
import { posSettingsOf } from "../lib/posSettings";
import {
  featureEnabled,
  useFeatureSections,
} from "../lib/sections";
import { withStockBranch } from "../lib/stockBranch";

// Till-session report preview — the same components the session page
// uses, so what is on screen is the printout. Print goes through
// window.print() on the .till-report DOM (@page till-report +
// @media print rules in index.css); Share / Download fetch the
// server-side reportlab PDF (`/till/sessions/<id>/pdf/`), which is
// built to mirror this page's layout. Always
// rendered light; `?act=print|pdf|share` runs an action as soon as
// the data is ready. `?sections=a,b,c` limits the report to those
// blocks (the picker's checked boxes — absent means everything) and
// `?paper=80|58` narrows the preview + printout to a continuous
// roll-width slip (the mobile layout takes over under 640px).
export default function AccountsTillSessionReport() {
  const { user } = useAuth();
  const toast = useToast();
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const base = roleBase(user);
  const feats = useFeatureSections();
  // The shelf store ledger only exists while shelf management is on.
  const shelfOn = featureEnabled(feats, "store_shelf");
  const from = params.get("from") ?? "";
  const to = params.get("to") ?? "";
  const act = params.get("act");
  const sectionsParam = params.get("sections");
  const only = sectionsParam
    ? new Set(sectionsParam.split(",").filter(Boolean))
    : null;
  const paperParam = params.get("paper");
  const paper = ["80", "58"].includes(paperParam) ? paperParam : "a4";
  const narrow = paper !== "a4";

  const [data, setData] = useState(null);
  const [stock, setStock] = useState(null);
  const [company, setCompany] = useState({});
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [flowView, setFlowView] = useState("expected");
  const [busy, setBusy] = useState(null);
  const [optAction, setOptAction] = useState(null);
  const [pendingAct, setPendingAct] = useState(null);
  const acted = useRef(false);

  // Paper is white — drop dark mode while the report is mounted and
  // put it back when leaving.
  useEffect(() => {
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
      const [sessionData, defaults] = await Promise.all([
        api(`/till/sessions/${id}/${s ? `?${s}` : ""}`),
        api("/branches/pos-defaults/").catch(() => null),
      ]);
      setData(sessionData);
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

  // Same shelf stock ledger as the session page — skipped entirely
  // when the picker excluded the store section, and roles without
  // store access get a 403 (the section then just hides).
  useEffect(() => {
    if ((only && !only.has("store")) || !shelfOn) {
      setStock(null);
      return;
    }
    if (!data?.session) return;
    const qs = new URLSearchParams();
    if (from) qs.set("from", from);
    if (to) qs.set("to", to);
    const s = qs.toString();
    api(
      withStockBranch(`/stock-report/${s ? `?${s}` : ""}`, data.session.branch)
    )
      .then((rows) =>
        setStock(rows?.filter((i) => i.section === "SHELF") ?? null)
      )
      .catch(() => setStock(null));
  }, [id, from, to, sectionsParam, data, shelfOn]); // eslint-disable-line react-hooks/exhaustive-deps

  const session = data?.session;
  const day = session
    ? iso(new Date(session.closed_at ?? Date.now()))
    : iso(new Date());
  const filename = `till-session-${id}-${day}.pdf`;
  const title = `Till session #${id}`;
  // The downloadable/shareable PDF is generated server-side (reportlab)
  // and mirrors this page's print layout — same sections, same tables —
  // with real text instead of a rasterized screenshot. `sections` is
  // forwarded so the PDF drops the same unticked blocks.
  const pdfPath = () => {
    const qs = new URLSearchParams();
    if (from) qs.set("from", from);
    if (to) qs.set("to", to);
    if (sectionsParam) qs.set("sections", sectionsParam);
    const s = qs.toString();
    return `/till/sessions/${id}/pdf/${s ? `?${s}` : ""}`;
  };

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
      await downloadPdf(pdfPath(), filename);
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
      const result = await sharePdf(pdfPath(), filename, { title });
      if (result === "downloaded") {
        toast.success(
          "Sharing isn't available on this device — the PDF was downloaded instead."
        );
      } else if (result === "copied") {
        toast.success("Report details copied to clipboard.");
      }
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };

  // Print = the browser prints this page's .till-report DOM directly
  // (window.print + @page till-report / @media print rules in
  // index.css) — the on-screen rows and columns are the printout.
  // Roll widths get one continuous slip: an injected @page sizes the
  // named till-report page to the measured content height (the same
  // approach the POS receipt uses), and the mobile layout takes over
  // because the page box is under 640px wide.
  const onPrint = () => {
    if (!data) return;
    let tag = document.getElementById("till-report-page-style");
    if (!tag) {
      tag = document.createElement("style");
      tag.id = "till-report-page-style";
      document.head.appendChild(tag);
    }
    const el = document.querySelector(".till-report");
    if (narrow && el) {
      const hMm = Math.max(
        (el.scrollHeight * 25.4) / 96 + 2,
        Number(paper)
      ).toFixed(1);
      tag.textContent = `@page till-report { size: ${paper}mm ${hMm}mm; margin: 0; }`;
    } else {
      tag.textContent = "";
    }
    window.print();
  };

  const runAction = (a) => {
    if (a === "print") onPrint();
    else if (a === "pdf") onDownload();
    else if (a === "share") onShare();
  };

  // One-tap actions linked from the session page (`?act=`). Cleared
  // from the URL so a refresh doesn't repeat them.
  useEffect(() => {
    if (!data || acted.current) return;
    acted.current = true;
    const next = new URLSearchParams(params);
    next.delete("act");
    setParams(next, { replace: true });
    runAction(act);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  // Actions confirmed in the options modal — run after the URL change
  // (and the re-render it causes) so a new paper size / section set is
  // already reflected in the DOM when we measure or fetch.
  useEffect(() => {
    if (!pendingAct || !data) return;
    setPendingAct(null);
    runAction(pendingAct);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingAct, params]);

  // The options modal on the toolbar — confirm persists the choice in
  // the URL (preview follows live) and runs the picked action.
  const onOptions = ({ sections: chosen, paper: p }) => {
    const a = optAction;
    setOptAction(null);
    const available = visibleTillSections(data?.kinds).filter(
      (k) => stock != null || k !== "store"
    );
    const next = new URLSearchParams(params);
    if (chosen.length >= available.length) next.delete("sections");
    else next.set("sections", chosen.join(","));
    if (p && p !== "a4") next.set("paper", p);
    else next.delete("paper");
    setParams(next, { replace: true });
    if (a && a !== "view") setPendingAct(a);
  };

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
            onClick={() => setOptAction("view")}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            Sections
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setOptAction("print")}
          >
            <Printer className="h-3.5 w-3.5" />
            Print
          </Button>
          <Button
            variant="secondary"
            size="sm"
            loading={busy === "share"}
            onClick={() => setOptAction("share")}
          >
            <Share2 className="h-3.5 w-3.5" />
            Share
          </Button>
          <Button
            size="sm"
            loading={busy === "pdf"}
            onClick={() => setOptAction("pdf")}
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
            className={`till-report mx-auto w-full max-w-4xl bg-white p-5 shadow-md shadow-slate-900/5 sm:p-8 print:max-w-none print:p-0 print:shadow-none ${
              narrow ? "tr-narrow" : ""
            }`}
            style={
              narrow
                ? {
                    width: `${paper}mm`,
                    maxWidth: "100%",
                    padding:
                      paper === "58"
                        ? "2mm 10mm 2mm 4mm"
                        : "2mm 8mm 2mm 4mm",
                  }
                : undefined
            }
          >
            {/* Company letterhead */}
            <div className="flex flex-wrap items-end justify-between gap-4 border-b-2 border-slate-900 pb-4">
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
            <div className="mt-6 flex flex-wrap items-center gap-3.5">
              <TillSessionTitle session={session} data={data} />
            </div>

            <div className="mt-5">
              <TillSessionBody
                sessionId={id}
                data={data}
                storeReport={stock}
                flowView={flowView}
                onFlowView={setFlowView}
                sections={only}
              />
            </div>

            <div className="mt-6 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-3 text-[10px] text-slate-400">
              <span>MY-ACCOUNTANT · Till session report</span>
              <span>{rangeLabel}</span>
            </div>
          </div>
        </div>
      ) : null}

      <TillReportOptions
        open={optAction != null}
        action={optAction ?? "open"}
        showStore={stock != null}
        kinds={data?.kinds}
        initialSections={only ? [...only] : null}
        initialPaper={paper}
        onClose={() => setOptAction(null)}
        onConfirm={onOptions}
      />
    </div>
  );
}
