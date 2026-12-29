import {
  ChevronDown,
  ChevronRight,
  ExternalLink,
  FileDown,
  FileText,
  Printer,
  Share2,
} from "lucide-react";
import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import DashboardLayout from "../components/DashboardLayout";
import DateFilter from "../components/DateFilter";
import StockBranchPicker from "../components/StockBranchPicker";
import {
  dayLabel,
  EMPTY_RANGE,
  iso,
  useDateRange,
} from "../lib/dateRange";
import { useStockBranch } from "../lib/stockBranch";
import PageHero from "../components/PageHero";
import {
  Badge,
  Button,
  Card,
  ErrorState,
  Spinner,
} from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { api, roleBase } from "../lib/api";
import { downloadPdf, openPdf, printPdf, sharePdf } from "../lib/pdf";
import {
  featureEnabled,
  useFeatureSections,
} from "../lib/sections";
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

const TabStrip = ({ tabs, value, onChange }) => (
  <div className="flex w-fit flex-wrap gap-1 rounded-xl border border-slate-200 p-1 dark:border-white/10">
    {tabs.map((t) => (
      <button
        key={t.key}
        type="button"
        onClick={() => onChange(t.key)}
        className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
          value === t.key
            ? "bg-gradient-to-r from-indigo-600 to-violet-600 text-white shadow-md shadow-indigo-600/30"
            : "text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-white/10"
        }`}
      >
        {t.label}
      </button>
    ))}
  </div>
);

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
  typeOptions = null,
  rowFilter = null,
  rowClickable = null,
  defaultDateMode = "all",
  groupByDay = false,
  groupSummary = null,
  selectable = null,
  selectAllLabel = "Select all",
  selectionActions = null,
}) {
  const { user } = useAuth();
  const toast = useToast();
  const base = roleBase(user);
  const nav = reportNav(base);
  const feats = useFeatureSections();
  const [busy, setBusy] = useState(null);
  const [section, setSection] = useState("");
  const [type, setType] = useState("");
  const [initialRange] = useState(() =>
    defaultDateMode === "day"
      ? { from: iso(new Date()), to: iso(new Date()) }
      : EMPTY_RANGE
  );
  const { range, onRange } = useDateRange(initialRange);
  const [stockBranch, setStockBranch] = useStockBranch(user);
  const [rowsRaw, setRows] = useState([]);
  // Rows a switched-off company feature makes irrelevant drop out —
  // totals, grouping and selection all follow the filtered view.
  const rows = useMemo(
    () => (rowFilter ? rowsRaw.filter(rowFilter) : rowsRaw),
    [rowsRaw, rowFilter]
  );
  const [loading, setLoading] = useState(Boolean(listEndpoint));
  const [loadError, setLoadError] = useState(null);
  const [selected, setSelected] = useState(() => new Set()); // rowKey values

  // Row selection — pages opt in per row via `selectable(row)`; picks
  // auto-prune when a reload drops or un-qualifies a row (derived at
  // render — `selKeys` is the live subset of `selected`).
  const selectableRows = useMemo(
    () => (selectable ? rows.filter(selectable) : []),
    [rows, selectable]
  );
  const selKeys = useMemo(() => {
    if (!selectable) return selected;
    const live = new Set(selectableRows.map((r) => rowKey(r)));
    const next = new Set([...selected].filter((k) => live.has(k)));
    return next.size === selected.size ? selected : next;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectable, selectableRows, selected]);

  const selectedRows = useMemo(
    () => rows.filter((r) => selKeys.has(rowKey(r))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows, selKeys]
  );
  const allSelected =
    selectableRows.length > 0 &&
    selectableRows.every((r) => selKeys.has(rowKey(r)));
  const toggleRow = (r) =>
    setSelected((prev) => {
      const next = new Set(prev);
      const k = rowKey(r);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });
  const toggleAll = () =>
    setSelected(
      allSelected ? new Set() : new Set(selectableRows.map((r) => rowKey(r)))
    );
  const rowCheck = (r, cls = "h-3.5 w-3.5 accent-indigo-600") => (
    <input
      type="checkbox"
      checked={selKeys.has(rowKey(r))}
      onChange={() => toggleRow(r)}
      onClick={(e) => e.stopPropagation()}
      aria-label="Select row"
      className={cls}
    />
  );

  const load = useCallback(async () => {
    if (!listEndpoint) return;
    setLoading(true);
    try {
      let path = withParam(
        withParam(listEndpoint, "section", section),
        "limit",
        listLimit
      );
      path = withParam(path, "type", type);
      path = withParam(path, "branch", stockBranch || "main");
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
  }, [listEndpoint, section, type, listLimit, range, toast, refreshKey, stockBranch]);

  useEffect(() => {
    load();
  }, [load]);

  // A store half switched off can't stay selected on the section tabs —
  // fall back to the enabled one (or keep the pick when both are off;
  // the route guard handles that case).
  useEffect(() => {
    if (!section) return;
    const key = section === "SHELF" ? "store_shelf" : "store_counter";
    if (!featureEnabled(feats, key)) {
      setSection(featureEnabled(feats, "store_shelf") ? "SHELF" : "COUNTER");
    }
  }, [feats, section]);

  // Day-categorised view — rows grouped under the UTC day they were
  // recorded (the same day basis `?from/&to=` filter on), first-seen
  // order preserved (the API returns newest-first).
  const groups = useMemo(() => {
    if (!rows.length) return [];
    if (!groupByDay) return [{ key: null, rows }];
    const map = new Map();
    for (const r of rows) {
      const key = String(r.created_at ?? "").slice(0, 10);
      let g = map.get(key);
      if (!g) {
        g = { key, rows: [] };
        map.set(key, g);
      }
      g.rows.push(r);
    }
    return [...map.values()];
  }, [rows, groupByDay]);

  const pdfPath = () =>
    withParam(
      withParam(
        withParam(
          withParam(withParam(endpoint, "type", type), "section", section),
          "branch",
          stockBranch || "main"
        ),
        "from",
        range.from
      ),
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
    <PageHero icon={Icon} title={title} sub={blurb}>
      {listEndpoint && actions}
    </PageHero>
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

  const renderGroupHeader = (g) =>
    g.key ? (
      <div className="flex items-center gap-2">
        <Badge tone="indigo">{dayLabel(g.key)}</Badge>
        <span className="text-xs text-slate-400">
          {g.rows.length} {g.rows.length === 1 ? "entry" : "entries"}
        </span>
        {groupSummary && (
          <span className="ml-auto text-xs font-semibold tabular-nums text-slate-500 dark:text-slate-400">
            {groupSummary(g.rows)}
          </span>
        )}
      </div>
    ) : null;

  return (
    <DashboardLayout nav={nav} title={title}>
      <div className="mx-auto max-w-6xl">
        {heading}

        <div className="mb-4 flex flex-wrap items-center gap-4">
          <StockBranchPicker
            branch={stockBranch}
            onChange={setStockBranch}
          />
          <TabStrip
            tabs={SECTION_TABS.filter(
              (t) =>
                !t.key ||
                featureEnabled(
                  feats,
                  t.key === "SHELF" ? "store_shelf" : "store_counter"
                )
            )}
            value={section}
            onChange={setSection}
          />
          {typeOptions?.length > 0 && (
            <div className="relative w-full sm:w-auto">
              <select
                value={type}
                onChange={(e) => setType(e.target.value)}
                className="w-full appearance-none rounded-xl border border-slate-200 bg-white py-1.5 pl-3 pr-8 text-xs font-semibold text-slate-600 shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-4 focus:ring-indigo-500/15 sm:w-auto dark:border-white/10 dark:bg-white/5 dark:text-slate-300"
                aria-label="Filter by movement type"
              >
                {typeOptions.map((t) => (
                  <option key={t.key} value={t.key}>
                    {t.label}
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            </div>
          )}
          <DateFilter onChange={onRange} defaultMode={defaultDateMode} />
        </div>

        {selectable && selectableRows.length > 0 && (
          <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2">
            <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 shadow-sm dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-300">
              <input
                type="checkbox"
                checked={allSelected}
                onChange={toggleAll}
                className="h-3.5 w-3.5 accent-indigo-600"
              />
              {selectAllLabel}
            </label>
            {selectionActions?.(selectedRows)}
          </div>
        )}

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
            {/* Mobile: stacked cards — fits the screen, no sideways scroll.
                Column `card` hints: title = bold headline, badge = top-right,
                meta = dot-joined footer line, span/order = body grid. */}
            <ul className="divide-y divide-slate-100 sm:hidden dark:divide-white/5">
              {groups.map((g, gi) => (
              <Fragment key={g.key ?? "all"}>
                {g.key && (
                  <li
                    className={`bg-slate-50/70 px-4 py-2.5 dark:bg-white/[0.03] ${
                      gi > 0
                        ? "border-t-2 border-slate-200/80 dark:border-white/10"
                        : ""
                    }`}
                  >
                    {renderGroupHeader(g)}
                  </li>
                )}
              {g.rows.map((row, i) => {
                const titleCol = columns.find((c) => c.card?.title);
                const badgeCol = columns.find((c) => c.card?.badge);
                const bodyCells = columns
                  .map((c, ci) => ({ c, ci }))
                  .filter(
                    ({ c }) =>
                      c.label &&
                      !c.card?.title &&
                      !c.card?.badge &&
                      !c.card?.meta
                  )
                  .sort(
                    (a, b) =>
                      (a.c.card?.order ?? a.ci) - (b.c.card?.order ?? b.ci)
                  )
                  .map(({ c }) => ({ c, v: c.render(row) }))
                  .filter(({ v }) => v !== "" && v != null);
                const metaVals = columns
                  .filter((c) => c.card?.meta)
                  .map((c) => c.render(row))
                  .filter((v) => v !== "" && v != null);
                const clickable =
                  Boolean(onRowClick) && (!rowClickable || rowClickable(row));
                return (
                  <li
                    key={rowKey(row, i)}
                    onClick={
                      clickable ? () => onRowClick(row) : undefined
                    }
                    className={`px-4 py-3 ${
                      clickable
                        ? "cursor-pointer transition-colors active:bg-slate-50 dark:active:bg-white/[0.04]"
                        : ""
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      {selectable?.(row) && (
                        <span className="shrink-0">{rowCheck(row, "h-4 w-4 accent-indigo-600")}</span>
                      )}
                      <div className="min-w-0 flex-1">
                        {(titleCol || badgeCol) && (
                          <div className="flex items-center justify-between gap-2">
                            <p className="min-w-0 truncate text-sm font-semibold text-slate-900 dark:text-slate-100">
                              {titleCol?.render(row)}
                            </p>
                            {badgeCol && (
                              <div className="shrink-0">
                                {badgeCol.render(row)}
                              </div>
                            )}
                          </div>
                        )}
                        {bodyCells.length > 0 && (
                          <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-2.5">
                            {bodyCells.map(({ c, v }) => (
                              <div
                                key={c.label}
                                className={`min-w-0 ${
                                  (c.card?.span ?? 1) > 1 ? "col-span-2" : ""
                                } ${CELL_ALIGN[c.align] ?? ""}`}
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
                        )}
                        {metaVals.length > 0 && (
                          <div className="mt-2.5 flex flex-wrap items-center gap-x-1.5 border-t border-slate-100 pt-2 text-[11px] text-slate-400 dark:border-white/5 dark:text-slate-500">
                            {metaVals.map((v, mi) => (
                              <Fragment key={mi}>
                                {mi > 0 && (
                                  <span className="text-slate-300 dark:text-slate-600">
                                    ·
                                  </span>
                                )}
                                {v}
                              </Fragment>
                            ))}
                          </div>
                        )}
                      </div>
                      {clickable && (
                        <ChevronRight className="h-4 w-4 shrink-0 text-slate-300 dark:text-slate-600" />
                      )}
                    </div>
                  </li>
                );
              })}
              </Fragment>
              ))}
            </ul>

            {/* Tablet / desktop: table */}
            <div className="hidden overflow-x-auto scroll-slim sm:block">
              <table className="w-full min-w-[56rem] text-sm">
                <thead>
                  <tr className="border-b border-slate-200/80 bg-slate-50/60 text-left text-[10px] font-bold uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                    {selectable && (
                      <th className="w-8 py-3 pl-5 pr-0">
                        {selectableRows.length > 0 && (
                          <input
                            type="checkbox"
                            checked={allSelected}
                            onChange={toggleAll}
                            aria-label="Select all"
                            className="h-3.5 w-3.5 accent-indigo-600"
                          />
                        )}
                      </th>
                    )}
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
                {groups.map((g, gi) => (
                <tbody
                  key={g.key ?? "all"}
                  className="divide-y divide-slate-100 dark:divide-white/5"
                >
                  {g.key && (
                    <tr
                      className={`bg-slate-50/70 dark:bg-white/[0.03] ${
                        gi > 0
                          ? "border-t-2 border-slate-200/80 dark:border-white/10"
                          : ""
                      }`}
                    >
                      <td
                        colSpan={columns.length + (selectable ? 1 : 0)}
                        className="px-5 py-2.5"
                      >
                        {renderGroupHeader(g)}
                      </td>
                    </tr>
                  )}
                  {g.rows.map((row, i) => {
                    const clickable =
                      Boolean(onRowClick) &&
                      (!rowClickable || rowClickable(row));
                    return (
                    <tr
                      key={rowKey(row, i)}
                      onClick={
                        clickable ? () => onRowClick(row) : undefined
                      }
                      className={`transition-colors hover:bg-slate-50/70 dark:hover:bg-white/[0.03] ${
                        clickable ? "cursor-pointer" : ""
                      }`}
                    >
                      {selectable && (
                        <td className="py-3 pl-5 pr-0">
                          {selectable(row) && rowCheck(row)}
                        </td>
                      )}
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
                    );
                  })}
                </tbody>
                ))}
                {footerCells && (
                  <tfoot>
                    <tr className="border-t-2 border-slate-200 bg-slate-50/60 font-display font-bold dark:border-white/10 dark:bg-white/[0.03]">
                      {selectable && <td className="px-4 py-3" />}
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
