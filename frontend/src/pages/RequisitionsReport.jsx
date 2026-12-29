import {
  ChevronRight,
  ExternalLink,
  FileDown,
  FileText,
  Loader2,
  Printer,
  Share2,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import DashboardLayout from "../components/DashboardLayout";
import DateFilter from "../components/DateFilter";
import { useDateRange, withRange } from "../lib/dateRange";
import PageHero from "../components/PageHero";
import { Badge, Button, Card, ErrorState, Spinner } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import StockBranchPicker from "../components/StockBranchPicker";
import { api, roleBase } from "../lib/api";
import { downloadPdf, openPdf, printPdf, sharePdf } from "../lib/pdf";
import {
  featureEnabled,
  useFeatureSections,
} from "../lib/sections";
import { useStockBranch, withStockBranch } from "../lib/stockBranch";
import { reportNav } from "../lib/storeNav";

const fmtNum = (v) =>
  Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 });

const fmtDT = (v) =>
  new Date(v).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });

const fmtD = (v) =>
  v
    ? new Date(`${v}T00:00:00`).toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : "—";

const STATUS_TONES = {
  PENDING: "amber",
  APPROVED: "emerald",
  REJECTED: "rose",
};

const reqNo = (id) => `REQ-${String(id).padStart(4, "0")}`;
const reqTotal = (req) =>
  req.lines.reduce((s, l) => s + Number(l.line_total ?? 0), 0);

const REPORT_ENDPOINT = "/reports/requisitions/pdf/";
const REPORT_FILENAME = "requisitions-report.pdf";

const iconBtnCls =
  "flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 disabled:opacity-50 dark:hover:bg-white/10 dark:hover:text-slate-200";

function RowAction({ busy, title, onClick, icon: Icon }) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      disabled={busy}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      className={iconBtnCls}
    >
      {busy ? (
        <Loader2 className="h-4 w-4 animate-spin" />
      ) : (
        <Icon className="h-4 w-4" />
      )}
    </button>
  );
}

export default function RequisitionsReport() {
  const { user } = useAuth();
  const toast = useToast();
  const base = roleBase(user);
  const nav = reportNav(base);
  const feats = useFeatureSections();
  // Production requisitions vanish from the report while the company
  // has the production section switched off.
  const productionOn = featureEnabled(feats, "production_management");
  const [stockBranch, setStockBranch] = useStockBranch(user);

  const { range, onRange } = useDateRange();
  const [requisitions, setRequisitions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [busy, setBusy] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = withRange(range).toString();
      setRequisitions(
        await api(
          withStockBranch(
            `/requisitions/${qs ? `?${qs}` : ""}`,
            stockBranch
          )
        )
      );
      setLoadError(null);
    } catch (err) {
      setLoadError(err.message);
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [range, toast, stockBranch]);

  useEffect(() => {
    load();
  }, [load]);

  const visible = productionOn
    ? requisitions
    : requisitions.filter((r) => !r.is_production);

  const run = (key, fn, messages = {}) => async () => {
    setBusy(key);
    try {
      const msg = messages[await fn()];
      if (msg) toast.success(msg);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };

  const pdfMsgs = {
    copied: "Details copied to clipboard.",
    downloaded:
      "Couldn't open a preview — the PDF was downloaded instead.",
  };
  const shareMsgs = {
    copied: "Details copied to clipboard.",
    downloaded:
      "Sharing isn't available on this browser — the PDF was downloaded instead.",
  };
  const printMsgs = {
    printed: "Sent to the printer.",
    shared: "Use the share sheet to print or save the PDF.",
    downloaded:
      "Printing isn't available on this browser — the PDF was downloaded instead.",
  };

  const reqPath = (req) =>
    withStockBranch(`/requisitions/${req.id}/pdf/`, stockBranch);
  const reqFile = (req) => `${reqNo(req.id)}.pdf`;
  const reportPath = () => {
    const qs = withRange(range).toString();
    return withStockBranch(
      `${REPORT_ENDPOINT}${qs ? `?${qs}` : ""}`,
      stockBranch
    );
  };

  return (
    <DashboardLayout nav={nav} title="Requisitions Report">
      <div className="mx-auto max-w-5xl">
        <PageHero
          icon={FileText}
          title="Requisitions Report"
          sub="All store requisitions — click one to open its signed PDF."
        >
            <Button
              size="sm"
              loading={busy === "report-open"}
              onClick={run(
                "report-open",
                () => openPdf(reportPath(), REPORT_FILENAME),
                pdfMsgs
              )}
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Open Report
            </Button>
            <Button
              variant="secondary"
              size="sm"
              loading={busy === "report-share"}
              onClick={run(
                "report-share",
                () =>
                  sharePdf(reportPath(), REPORT_FILENAME, {
                    title: "Requisitions Report",
                  }),
                shareMsgs
              )}
            >
              <Share2 className="h-3.5 w-3.5" />
              Share
            </Button>
            <Button
              variant="secondary"
              size="sm"
              loading={busy === "report-download"}
              onClick={run(
                "report-download",
                () => downloadPdf(reportPath(), REPORT_FILENAME),
                { downloaded: "Report downloaded." }
              )}
            >
              <FileDown className="h-3.5 w-3.5" />
              Download
            </Button>
            <Button
              variant="secondary"
              size="sm"
              loading={busy === "report-print"}
              onClick={run(
                "report-print",
                () => printPdf(reportPath(), REPORT_FILENAME),
                printMsgs
              )}
            >
              <Printer className="h-3.5 w-3.5" />
              Print
            </Button>
        </PageHero>

        <div className="mb-4 flex flex-wrap items-center gap-3">
          <StockBranchPicker
            branch={stockBranch}
            onChange={setStockBranch}
          />
          <DateFilter onChange={onRange} />
        </div>

        {loading ? (
          <div className="flex justify-center py-16">
            <Spinner />
          </div>
        ) : loadError && requisitions.length === 0 ? (
          <Card>
            <ErrorState message={loadError} onRetry={load} />
          </Card>
        ) : visible.length === 0 ? (
          <Card className="flex flex-col items-center gap-2 px-6 py-16 text-center">
            <FileText className="h-10 w-10 text-slate-300 dark:text-slate-600" />
            <p className="text-sm font-medium text-slate-500 dark:text-slate-400">
              No requisitions yet.
            </p>
          </Card>
        ) : (
          <Card className="overflow-hidden p-0">
            <div className="overflow-x-auto scroll-slim">
              <table className="w-full min-w-[56rem] text-sm">
                <thead>
                  <tr className="border-b border-slate-200/80 bg-slate-50/60 text-left text-[10px] font-bold uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                    <th className="px-5 py-3">Requisition</th>
                    <th className="px-4 py-3">Department</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Items</th>
                    <th className="px-4 py-3 text-right">Amount</th>
                    <th className="px-4 py-3">Generated</th>
                    <th className="px-4 py-3">Supply date</th>
                    <th className="w-32 px-3 py-3 text-right">PDF</th>
                    <th className="w-8 px-3 py-3" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                  {visible.map((req) => (
                    <tr
                      key={req.id}
                      onClick={() =>
                        run(
                          `open-${req.id}`,
                          () => openPdf(reqPath(req), reqFile(req)),
                          pdfMsgs
                        )()
                      }
                      className="cursor-pointer transition-colors hover:bg-indigo-50/60 dark:hover:bg-indigo-500/5"
                    >
                      <td className="px-5 py-3.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-display font-bold">
                            {reqNo(req.id)}
                          </span>
                          <Badge tone={req.is_production ? "violet" : "sky"}>
                            {req.is_production ? "PRODUCTION" : "STORE"}
                          </Badge>
                        </div>
                      </td>
                      <td className="px-4 py-3.5 text-slate-500 dark:text-slate-400">
                        {req.department || "—"}
                      </td>
                      <td className="px-4 py-3.5">
                        <Badge tone={STATUS_TONES[req.status] ?? "slate"}>
                          {req.status}
                        </Badge>
                      </td>
                      <td className="px-4 py-3.5 text-right tabular-nums">
                        {req.lines.length}
                      </td>
                      <td className="px-4 py-3.5 text-right font-semibold tabular-nums">
                        {req.is_production ? "—" : fmtNum(reqTotal(req))}
                      </td>
                      <td className="px-4 py-3.5 tabular-nums text-slate-500 dark:text-slate-400">
                        {fmtDT(req.created_at)}
                      </td>
                      <td className="px-4 py-3.5 tabular-nums text-slate-500 dark:text-slate-400">
                        {fmtD(req.supply_date)}
                      </td>
                      <td className="px-3 py-3.5">
                        <div className="flex items-center justify-end gap-0.5">
                          <RowAction
                            busy={busy === `share-${req.id}`}
                            title={`Share ${reqNo(req.id)} PDF`}
                            icon={Share2}
                            onClick={run(
                              `share-${req.id}`,
                              () =>
                                sharePdf(reqPath(req), reqFile(req), {
                                  title: reqNo(req.id),
                                  text: `${reqNo(req.id)} · ${
                                    req.department || "—"
                                  } · ${req.status}${
                                    req.is_production
                                      ? ""
                                      : ` · Total ${fmtNum(reqTotal(req))}`
                                  }`,
                                }),
                              shareMsgs
                            )}
                          />
                          <RowAction
                            busy={busy === `download-${req.id}`}
                            title={`Download ${reqNo(req.id)} PDF`}
                            icon={FileDown}
                            onClick={run(
                              `download-${req.id}`,
                              () => downloadPdf(reqPath(req), reqFile(req)),
                              { downloaded: `${reqNo(req.id)} downloaded.` }
                            )}
                          />
                          <RowAction
                            busy={busy === `print-${req.id}`}
                            title={`Print ${reqNo(req.id)} PDF`}
                            icon={Printer}
                            onClick={run(
                              `print-${req.id}`,
                              () => printPdf(reqPath(req), reqFile(req)),
                              printMsgs
                            )}
                          />
                        </div>
                      </td>
                      <td className="px-3 py-3.5 text-slate-300 dark:text-slate-600">
                        {busy === `open-${req.id}` ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <ChevronRight className="h-4 w-4" />
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )}
      </div>
    </DashboardLayout>
  );
}
