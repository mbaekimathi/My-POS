import {
  ChevronRight,
  ExternalLink,
  FileDown,
  FileText,
  Printer,
  Share2,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import DashboardLayout from "../components/DashboardLayout";
import DateFilter from "../components/DateFilter";
import { useDateRange } from "../lib/dateRange";
import { Button, Card, ErrorState, Spinner } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { api, roleBase } from "../lib/api";
import { downloadPdf, openPdf, printPdf, sharePdf } from "../lib/pdf";
import { reportNav } from "../lib/storeNav";

const SECTION_TABS = [
  { key: "", label: "All" },
  { key: "COUNTER", label: "Counter" },
  { key: "SHELF", label: "Shelf" },
];

const CELL_ALIGN = { right: "text-right", center: "text-center" };

const withParam = (path, key, value) =>
  value
    ? `${path}${path.includes("?") ? "&" : "?"}${key}=${value}`
    : path;

export default function PdfReport({
  title,
  blurb,
  endpoint,
  filename,
  icon: Icon = FileText,
  listEndpoint,
  columns = [],
  totals,
  rowKey = (row) => row.id,
  onRowClick,
  refreshKey = 0,
  emptyLabel = "No entries yet.",
  listLimit = 2000,
}) {
  const { user } = useAuth();
  const toast = useToast();
  const base = roleBase(user);
  const nav = reportNav(base);
  const [busy, setBusy] = useState(null);
  const [section, setSection] = useState("");
  const { range, onRange } = useDateRange();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(Boolean(listEndpoint));
  const [loadError, setLoadError] = useState(null);

  const load = useCallback(async () => {
    if (!listEndpoint) return;
    setLoading(true);
    try {
      let path = withParam(
        withParam(listEndpoint, "section", section),
        "limit",
        listLimit
      );
      path = withParam(withParam(path, "from", range.from), "to", range.to);
      setRows(await api(path));
      setLoadError(null);
    } catch (err) {
      setLoadError(err.message);
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listEndpoint, section, listLimit, range, toast, refreshKey]);

  useEffect(() => {
    load();
  }, [load]);

  const pdfPath = () =>
    withParam(
      withParam(withParam(endpoint, "section", section), "from", range.from),
      "to",
      range.to
    );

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

  const actions = (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        size="sm"
        loading={busy === "open"}
        onClick={run("open", () => openPdf(pdfPath(), filename), {
          downloaded:
            "Couldn't open a preview tab — the report was downloaded instead.",
        })}
      >
        <ExternalLink className="h-3.5 w-3.5" />
        Open Report
      </Button>
      <Button
        variant="secondary"
        size="sm"
        loading={busy === "share"}
        onClick={run("share", () =>
          sharePdf(pdfPath(), filename, { title }), {
          copied: "Report details copied to clipboard.",
          downloaded:
            "Sharing isn't available on this browser — the PDF was downloaded instead.",
        })}
      >
        <Share2 className="h-3.5 w-3.5" />
        Share
      </Button>
      <Button
        variant="secondary"
        size="sm"
        loading={busy === "download"}
        onClick={run("download", () =>
          downloadPdf(pdfPath(), filename), {
          downloaded: "Report downloaded.",
        })}
      >
        <FileDown className="h-3.5 w-3.5" />
        Download
      </Button>
      <Button
        variant="secondary"
        size="sm"
        loading={busy === "print"}
        onClick={run("print", () => printPdf(pdfPath(), filename), {
          printed: "Report sent to the printer.",
          shared: "Use the share sheet to print or save the report.",
          downloaded:
            "Printing isn't available on this browser — the PDF was downloaded instead.",
        })}
      >
        <Printer className="h-3.5 w-3.5" />
        Print
      </Button>
    </div>
  );

  const heading = (
    <div className="mb-6 flex flex-wrap items-start gap-3.5">
      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-600 to-violet-600 text-white shadow-md shadow-indigo-600/25">
        <Icon className="h-5.5 w-5.5" />
      </span>
      <div className="min-w-0 flex-1">
        <h2 className="font-display text-xl font-bold sm:text-2xl">
          {title}
        </h2>
        <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
          {blurb}
        </p>
      </div>
      {listEndpoint && actions}
    </div>
  );

  if (!listEndpoint) {
    return (
      <DashboardLayout nav={nav} title={title}>
        <div className="mx-auto max-w-3xl">
          {heading}
          <Card className="flex flex-col items-center gap-4 px-6 py-14 text-center">
            <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-600 to-violet-600 text-white shadow-md shadow-indigo-600/25">
              <Icon className="h-7 w-7" />
            </span>
            <div>
              <h3 className="font-display text-lg font-bold">{title}</h3>
              <p className="mx-auto mt-1 max-w-md text-sm text-slate-400">
                {blurb} The report opens as a PDF — it can be viewed,
                shared, downloaded and printed.
              </p>
            </div>
            {actions}
          </Card>
        </div>
      </DashboardLayout>
    );
  }

  const footerCells = totals && rows.length ? totals(rows) : null;

  return (
    <DashboardLayout nav={nav} title={title}>
      <div className="mx-auto max-w-6xl">
        {heading}

        <div className="mb-4 flex flex-wrap items-center gap-4">
          <div className="flex w-fit gap-1 rounded-xl border border-slate-200 p-1 dark:border-white/10">
            {SECTION_TABS.map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => setSection(t.key)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                  section === t.key
                    ? "bg-gradient-to-r from-indigo-600 to-violet-600 text-white shadow-md shadow-indigo-600/30"
                    : "text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-white/10"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
          <DateFilter onChange={onRange} />
        </div>

        {loading ? (
          <div className="flex justify-center py-16">
            <Spinner />
          </div>
        ) : loadError && rows.length === 0 ? (
          <Card>
            <ErrorState message={loadError} onRetry={load} />
          </Card>
        ) : rows.length === 0 ? (
          <Card className="flex flex-col items-center gap-2 px-6 py-16 text-center">
            <Icon className="h-10 w-10 text-slate-300 dark:text-slate-600" />
            <p className="text-sm font-medium text-slate-500 dark:text-slate-400">
              {emptyLabel}
            </p>
          </Card>
        ) : (
          <Card className="overflow-hidden p-0">
            {/* Mobile: stacked cards — fits the screen, no sideways scroll */}
            <ul className="divide-y divide-slate-100 sm:hidden dark:divide-white/5">
              {rows.map((row, i) => (
                <li
                  key={rowKey(row, i)}
                  onClick={
                    onRowClick ? () => onRowClick(row) : undefined
                  }
                  className={`px-4 py-3 ${
                    onRowClick
                      ? "cursor-pointer transition-colors active:bg-slate-50 dark:active:bg-white/[0.04]"
                      : ""
                  }`}
                >
                  <div className="flex items-start gap-2">
                    <div className="grid min-w-0 flex-1 grid-cols-2 gap-x-3 gap-y-2">
                      {columns
                        .filter((c) => c.label)
                        .map((c) => ({ c, v: c.render(row) }))
                        .filter(({ v }) => v !== "" && v != null)
                        .map(({ c, v }) => (
                          <div
                            key={c.label}
                            className={`min-w-0 ${
                              CELL_ALIGN[c.align] ?? ""
                            }`}
                          >
                            <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400 dark:text-slate-500">
                              {c.label}
                            </p>
                            <div
                              className={`mt-0.5 text-xs leading-snug ${c.tdCls ?? ""}`}
                            >
                              {v}
                            </div>
                          </div>
                        ))}
                    </div>
                    {onRowClick && (
                      <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-slate-300 dark:text-slate-600" />
                    )}
                  </div>
                </li>
              ))}
            </ul>

            {/* Tablet / desktop: table */}
            <div className="hidden overflow-x-auto scroll-slim sm:block">
              <table className="w-full min-w-[56rem] text-sm">
                <thead>
                  <tr className="border-b border-slate-200/80 bg-slate-50/60 text-left text-[10px] font-bold uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                    {columns.map((c, i) => (
                      <th
                        key={c.label}
                        className={`py-3 ${i === 0 ? "px-5" : "px-4"} ${
                          CELL_ALIGN[c.align] ?? ""
                        } ${c.thCls ?? ""}`}
                      >
                        {c.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                  {rows.map((row, i) => (
                    <tr
                      key={rowKey(row, i)}
                      onClick={
                        onRowClick ? () => onRowClick(row) : undefined
                      }
                      className={`transition-colors hover:bg-slate-50/70 dark:hover:bg-white/[0.03] ${
                        onRowClick ? "cursor-pointer" : ""
                      }`}
                    >
                      {columns.map((c, ci) => (
                        <td
                          key={c.label}
                          className={`py-3 ${
                            ci === 0 ? "px-5" : "px-4"
                          } ${CELL_ALIGN[c.align] ?? ""} ${c.tdCls ?? ""}`}
                        >
                          {c.render(row)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
                {footerCells && (
                  <tfoot>
                    <tr className="border-t-2 border-slate-200 bg-slate-50/60 font-display font-bold dark:border-white/10 dark:bg-white/[0.03]">
                      {(() => {
                        let col = 0;
                        return footerCells.map((cell, i) => {
                          const isObj =
                            cell &&
                            typeof cell === "object" &&
                            "content" in cell;
                          const span = isObj ? (cell.span ?? 1) : 1;
                          const el = (
                            <td
                              key={i}
                              colSpan={span}
                              className={`px-4 py-3 ${
                                CELL_ALIGN[columns[col]?.align] ?? ""
                              }`}
                            >
                              {isObj ? cell.content : cell}
                            </td>
                          );
                          col += span;
                          return el;
                        });
                      })()}
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
            {footerCells && (
              <div className="border-t-2 border-slate-200 px-4 py-3 sm:hidden dark:border-white/10">
                {(() => {
                  let col = 0;
                  return footerCells.map((cell, i) => {
                    const isObj =
                      cell && typeof cell === "object" && "content" in cell;
                    const span = isObj ? (cell.span ?? 1) : 1;
                    const content = isObj ? cell.content : cell;
                    const label = span > 1 ? null : columns[col]?.label;
                    col += span;
                    if (content === "" || content == null) return null;
                    return span > 1 || !label ? (
                      <p
                        key={i}
                        className="font-display text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400"
                      >
                        {content}
                      </p>
                    ) : (
                      <div
                        key={i}
                        className="flex items-center justify-between gap-3"
                      >
                        <span className="text-[10px] font-bold uppercase tracking-wide text-slate-400 dark:text-slate-500">
                          {label}
                        </span>
                        <span className="font-display text-xs font-bold tabular-nums">
                          {content}
                        </span>
                      </div>
                    );
                  });
                })()}
              </div>
            )}
            {rows.length >= listLimit && (
              <p className="border-t border-slate-200/80 px-5 py-2.5 text-xs text-slate-400 dark:border-white/5">
                Showing the latest {listLimit.toLocaleString()} entries —
                open the PDF for the full report.
              </p>
            )}
          </Card>
        )}
      </div>
    </DashboardLayout>
  );
}
