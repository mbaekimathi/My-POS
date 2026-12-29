import {
  ArrowLeft,
  BadgeCheck,
  ChevronRight,
  ClipboardList,
  ClipboardPlus,
  FileDown,
  Pencil,
  Printer,
  Share2,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import CodePromptModal from "../components/CodePromptModal";
import DashboardLayout from "../components/DashboardLayout";
import DateFilter from "../components/DateFilter";
import { useDateRange, withRange } from "../lib/dateRange";
import PageHero from "../components/PageHero";
import RequisitionModal from "../components/RequisitionModal";
import StockBranchPicker from "../components/StockBranchPicker";
import { Badge, Button, Card, ErrorState, Spinner } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { api } from "../lib/api";
import { downloadPdf, printPdf, sharePdf } from "../lib/pdf";
import {
  featureEnabled,
  preferredStoreSection,
  useFeatureSections,
} from "../lib/sections";
import { useStockBranch, withStockBranch } from "../lib/stockBranch";
import { LAST_STORE_SECTION_KEY } from "../lib/storeNav";

const fmtNum = (v) =>
  Number(v).toLocaleString(undefined, { maximumFractionDigits: 6 });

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
  DRAFT: "slate",
  PENDING: "amber",
  APPROVED: "emerald",
  REJECTED: "rose",
};

const reqNo = (id) => `REQ-${String(id).padStart(4, "0")}`;
const reqTotal = (req) =>
  req.lines.reduce((s, l) => s + Number(l.line_total ?? 0), 0);
const reqShort = (line) =>
  line.item != null &&
  line.in_stock != null &&
  Number(line.in_stock) < Number(line.qty);

const lineGridCols = (production) =>
  production
    ? "sm:grid-cols-[2rem_minmax(0,1fr)_4.5rem_5.5rem_4.5rem]"
    : "sm:grid-cols-[2rem_minmax(0,1fr)_4.5rem_5.5rem_4.5rem_5rem_6rem]";

const STAMP_TONES = {
  indigo:
    "border-indigo-600/80 text-indigo-700 bg-indigo-50/50 dark:border-indigo-400/70 dark:text-indigo-300 dark:bg-indigo-500/10",
  emerald:
    "border-emerald-600/80 text-emerald-700 bg-emerald-50/50 dark:border-emerald-400/70 dark:text-emerald-300 dark:bg-emerald-500/10",
  violet:
    "border-violet-600/80 text-violet-700 bg-violet-50/50 dark:border-violet-400/70 dark:text-violet-300 dark:bg-violet-500/10",
};

function SigBlock({ label, name, at, tone, tilt, className = "flex-1" }) {
  const signed = Boolean(name);
  return (
    <div className={`${className} ${signed ? tilt : ""}`}>
      <div
        className={`h-full rounded-lg px-3 py-2.5 text-center ${
          signed
            ? `border-[3px] border-double ${STAMP_TONES[tone]}`
            : "border border-dashed border-slate-300 text-slate-400 dark:border-white/15 dark:text-slate-500"
        }`}
      >
        <p className="text-[9px] font-bold uppercase tracking-[0.22em] opacity-80">
          {label}
        </p>
        <div className="mx-auto my-1.5 h-px w-3/4 bg-current opacity-40" />
        {signed ? (
          <>
            <p className="truncate font-display text-sm font-bold uppercase tracking-wide">
              {name}
            </p>
            <p className="mt-0.5 text-[10px] tabular-nums opacity-80">
              {at ? fmtDT(at) : ""}
            </p>
          </>
        ) : (
          <p className="py-1.5 text-[10px] font-semibold uppercase tracking-[0.2em]">
            Awaiting signature
          </p>
        )}
      </div>
    </div>
  );
}

export default function Requisitions({ production = false }) {
  const { user } = useAuth();
  const toast = useToast();
  const feats = useFeatureSections();
  const [stockBranch, setStockBranch] = useStockBranch(user);
  const [requisitions, setRequisitions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);

  const { range, onRange } = useDateRange();
  const [selected, setSelected] = useState(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [prompt, setPrompt] = useState(null); // requisition awaiting approval
  const [pdfAction, setPdfAction] = useState(null); // download | print | share

  // Production requisitions draw on shelf (raw-material) items; the store
  // page follows the last-used store section.
  const section = production
    ? "SHELF"
    : preferredStoreSection(
        feats,
        sessionStorage.getItem(LAST_STORE_SECTION_KEY)
      );
  // A requisition renders as its own kind: production-page rows are always
  // production docs; on the store page each row follows its flag, so a
  // submitted production requisition still shows as one (qty-only, no money).
  const isProdReq = (req) => production || req.is_production;
  // With the production section switched off, production requisitions
  // drop out of the store list entirely.
  const productionOn = featureEnabled(feats, "production_management");
  const visible =
    production || productionOn
      ? requisitions
      : requisitions.filter((r) => !r.is_production);

  const nav = [
    {
      icon: ClipboardPlus,
      label: "New Requisition",
      active: modalOpen && !editing,
      onClick: () => {
        setEditing(null);
        setModalOpen(true);
      },
    },
  ];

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

  const patchLocal = (updated) => {
    setRequisitions((prev) =>
      prev.map((r) => (r.id === updated.id ? updated : r))
    );
    setSelected((prev) => (prev?.id === updated.id ? updated : prev));
  };

  const runPdf = async (action, fn, messages = {}) => {
    setPdfAction(action);
    try {
      const msg = messages[await fn()];
      if (msg) toast.success(msg);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setPdfAction(null);
    }
  };

  const reqPath = (req) =>
    withStockBranch(
      `/requisitions/${req.id}/pdf/${isProdReq(req) ? "?production=1" : ""}`,
      stockBranch
    );
  const reqFile = (req) => `${reqNo(req.id)}.pdf`;

  const downloadReq = (req) =>
    runPdf("download", () => downloadPdf(reqPath(req), reqFile(req)), {
      downloaded: `${reqNo(req.id)} downloaded.`,
    });

  const printReq = (req) =>
    runPdf("print", () => printPdf(reqPath(req), reqFile(req)), {
      printed: "Sent to the printer.",
      shared: "Use the share sheet to print or save the PDF.",
      downloaded:
        "Printing isn't available on this browser — the PDF was downloaded instead.",
    });

  const shareReq = (req) => {
    const no = reqNo(req.id);
    const text = `${no} · ${req.department || "—"} · ${req.status}${
      isProdReq(req) ? "" : ` · Total ${fmtNum(reqTotal(req))}`
    } · Generated ${fmtDT(req.created_at)}`;
    return runPdf(
      "share",
      () => sharePdf(reqPath(req), reqFile(req), { title: no, text }),
      {
        copied: `${no} details copied to clipboard.`,
        downloaded:
          "Sharing isn't available on this browser — the PDF was downloaded instead.",
      }
    );
  };

  /* ---------- detail view ---------- */

  const renderDetail = (req) => {
    const total = reqTotal(req);
    const isProd = isProdReq(req);
    const lineGrid = lineGridCols(isProd);
    return (
      <div className="mx-auto max-w-3xl">
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setSelected(null)}
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            All requisitions
          </Button>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {(req.status === "PENDING" || req.status === "DRAFT") && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setEditing(req);
                  setModalOpen(true);
                }}
              >
                <Pencil className="h-3.5 w-3.5" />
                Edit
              </Button>
            )}
            <Button
              variant="secondary"
              size="sm"
              loading={pdfAction === "share"}
              onClick={() => shareReq(req)}
            >
              <Share2 className="h-3.5 w-3.5" />
              Share
            </Button>
            <Button
              variant="secondary"
              size="sm"
              loading={pdfAction === "download"}
              onClick={() => downloadReq(req)}
            >
              <FileDown className="h-3.5 w-3.5" />
              Download
            </Button>
            <Button
              variant="secondary"
              size="sm"
              loading={pdfAction === "print"}
              onClick={() => printReq(req)}
            >
              <Printer className="h-3.5 w-3.5" />
              Print
            </Button>
            {req.status === "PENDING" && (
              <Button size="sm" onClick={() => setPrompt(req)}>
                <BadgeCheck className="h-3.5 w-3.5" />
                Approve
              </Button>
            )}
          </div>
        </div>

        <Card className="overflow-hidden">
          {/* Header band */}
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 bg-gradient-to-r from-indigo-600 to-violet-600 px-4 py-4 text-white sm:px-6 sm:py-5">
            <div>
              <p className="font-display text-lg font-bold tracking-wide">
                {isProd ? "PRODUCTION REQUISITION" : "STORE REQUISITION"}
              </p>
              <p className="text-xs text-indigo-100">
                MY-ACCOUNTANT · Store Management System
              </p>
            </div>
            <div className="text-right">
              <p className="font-display text-2xl font-bold">{reqNo(req.id)}</p>
              <p className="text-xs font-bold uppercase tracking-wider">
                {req.status}
              </p>
            </div>
          </div>

          {/* Meta */}
          <div className="grid grid-cols-2 gap-x-6 gap-y-3 border-b border-slate-200/80 px-4 py-4 sm:grid-cols-4 sm:px-6 dark:border-white/5">
            {[
              ["Date generated", fmtDT(req.created_at)],
              ["Date to be used", fmtD(req.supply_date)],
              ["Department", req.department || "—"],
              ["Requested by", req.requested_by_name ?? "—"],
            ].map(([label, value]) => (
              <div key={label}>
                <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">
                  {label}
                </p>
                <p className="mt-0.5 truncate text-sm font-semibold">{value}</p>
              </div>
            ))}
          </div>

          {/* Lines */}
          <div className="px-4 py-4 sm:px-6">
            <div className="overflow-hidden rounded-xl border border-slate-200 dark:border-white/10">
              <div className={`hidden ${lineGrid} gap-2 bg-gradient-to-r from-indigo-600 to-violet-600 px-3 py-2 text-[10px] font-bold uppercase tracking-wide text-white sm:grid`}>
                <span>#</span>
                <span>Item</span>
                <span className="text-center">UOM</span>
                <span className="text-right">Current in stock</span>
                <span className="text-right">Qty</span>
                {!isProd && (
                  <>
                    <span className="text-right">Price</span>
                    <span className="text-right">Total</span>
                  </>
                )}
              </div>
              <ul className="divide-y divide-slate-100 dark:divide-white/5">
                {req.lines.map((line, i) => (
                  <li key={line.id} className="px-3 py-2.5">
                    {/* Mobile: stacked line */}
                    <div className="sm:hidden">
                      <div className="flex items-baseline justify-between gap-3">
                        <p className="min-w-0 break-words text-sm font-semibold">
                          <span className="mr-1.5 text-xs font-normal text-slate-400">
                            {i + 1}.
                          </span>
                          {line.item_name}
                          {!line.item && (
                            <Badge tone="amber" className="ml-1.5">
                              CUSTOM
                            </Badge>
                          )}
                        </p>
                        <p className="shrink-0 text-sm font-semibold tabular-nums">
                          {isProd
                            ? `×${fmtNum(line.qty)}`
                            : fmtNum(line.line_total ?? 0)}
                        </p>
                      </div>
                      <p className="mt-0.5 text-xs tabular-nums text-slate-400">
                        {line.unit_of_measure || "—"}
                        {" · in stock "}
                        <span
                          className={
                            reqShort(line)
                              ? "font-semibold text-rose-500"
                              : undefined
                          }
                        >
                          {line.in_stock == null
                            ? "—"
                            : fmtNum(line.in_stock)}
                        </span>
                        {!isProd && (
                          <>
                            {" · "}
                            {fmtNum(line.qty)} ×{" "}
                            {fmtNum(line.buying_price ?? 0)}
                          </>
                        )}
                      </p>
                    </div>
                    {/* sm+: table row */}
                    <div className={`hidden ${lineGrid} items-center gap-2 text-sm sm:grid`}>
                      <span className="text-xs text-slate-400">{i + 1}</span>
                      <span className="min-w-0 truncate font-semibold">
                        {line.item_name}
                        {!line.item && (
                          <Badge tone="amber" className="ml-1.5">
                            CUSTOM
                          </Badge>
                        )}
                      </span>
                      <span className="text-center text-xs text-slate-500 dark:text-slate-400">
                        {line.unit_of_measure || "—"}
                      </span>
                      <span
                        className={`text-right tabular-nums ${
                          reqShort(line)
                            ? "font-semibold text-rose-500"
                            : "text-slate-500 dark:text-slate-400"
                        }`}
                      >
                        {line.in_stock == null ? "—" : fmtNum(line.in_stock)}
                      </span>
                      <span className="text-right tabular-nums">
                        {fmtNum(line.qty)}
                      </span>
                      {!isProd && (
                        <>
                          <span className="text-right tabular-nums">
                            {fmtNum(line.buying_price ?? 0)}
                          </span>
                          <span className="text-right font-semibold tabular-nums">
                            {fmtNum(line.line_total ?? 0)}
                          </span>
                        </>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
              {!isProd && (
                <div className="flex items-center justify-between border-t border-slate-200/80 bg-indigo-50/60 px-3 py-2.5 dark:border-white/5 dark:bg-indigo-500/10">
                  <span className="text-xs font-bold uppercase tracking-wide text-slate-400">
                    Grand total
                  </span>
                  <span className="font-display text-base font-bold tabular-nums text-indigo-600 dark:text-indigo-400">
                    {fmtNum(total)}
                  </span>
                </div>
              )}
            </div>

            {req.notes && (
              <div className="mt-4">
                <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">
                  Notes
                </p>
                <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                  {req.notes}
                </p>
              </div>
            )}

            {/* Signatures */}
            <div className="mt-6 border-t border-slate-200/80 pt-5 dark:border-white/5">
              <p className="mb-3 text-[10px] font-bold uppercase tracking-wide text-slate-400">
                Authorised signatures
              </p>
              <div className="flex flex-col gap-4 sm:flex-row sm:gap-5">
                <SigBlock
                  label="Requested by"
                  name={req.requested_by_name}
                  at={req.created_at}
                  tone="indigo"
                  tilt="-rotate-[0.8deg]"
                />
                <SigBlock
                  label="Approved by"
                  name={req.approved_by_name}
                  at={req.approved_at}
                  tone="emerald"
                  tilt="rotate-[0.6deg]"
                />
              </div>
            </div>
          </div>
        </Card>
      </div>
    );
  };

  /* ---------- list view ---------- */

  const renderList = () => (
    <div className="mx-auto max-w-4xl">
      <PageHero
        icon={ClipboardList}
        title={production ? "Production Requisition" : "Requisitions"}
        sub="Signed item requests — click a requisition to view, edit, share, download or print it."
      />

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <StockBranchPicker
          branch={stockBranch}
          onChange={setStockBranch}
        />
        <DateFilter onChange={onRange} />
      </div>

      {visible.length === 0 ? (
        <Card className="flex flex-col items-center gap-2 px-6 py-16 text-center">
          <ClipboardList className="h-10 w-10 text-slate-300 dark:text-slate-600" />
          <p className="text-sm font-medium text-slate-500 dark:text-slate-400">
            No requisitions yet.
          </p>
          <p className="text-xs text-slate-400 dark:text-slate-500">
            Use “New Requisition” in the sidebar to request items from the
            store.
          </p>
        </Card>
      ) : (
        <Card className="overflow-hidden p-0">
          {/* Mobile: cards */}
          <ul className="divide-y divide-slate-100 md:hidden dark:divide-white/5">
            {visible.map((req) => (
              <li key={req.id}>
                <button
                  type="button"
                  onClick={() => setSelected(req)}
                  className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-indigo-50/60 dark:hover:bg-indigo-500/5"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <p className="font-display font-bold">{reqNo(req.id)}</p>
                      <Badge tone={STATUS_TONES[req.status] ?? "slate"}>
                        {req.status}
                      </Badge>
                      <Badge tone={req.is_production ? "violet" : "sky"}>
                        {req.is_production ? "PRODUCTION" : "STORE"}
                      </Badge>
                    </div>
                    <p className="mt-1 text-xs tabular-nums text-slate-500 dark:text-slate-400">
                      {fmtDT(req.created_at)} · To be used{" "}
                      {fmtD(req.supply_date)}
                    </p>
                  </div>
                  {!isProdReq(req) && (
                    <p className="shrink-0 text-sm font-semibold tabular-nums">
                      {fmtNum(reqTotal(req))}
                    </p>
                  )}
                  <ChevronRight className="h-4 w-4 shrink-0 text-slate-300 dark:text-slate-600" />
                </button>
              </li>
            ))}
          </ul>
          {/* md+: table */}
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200/80 bg-slate-50/60 text-left text-[10px] font-bold uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                  <th className="px-5 py-3">Requisition</th>
                  {!production && (
                    <th className="px-5 py-3 text-right">Amount</th>
                  )}
                  <th className="px-5 py-3">Status</th>
                  <th className="px-5 py-3">Date generated</th>
                  <th className="px-5 py-3">Date to be used</th>
                  <th className="w-8 px-3 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                {visible.map((req) => (
                  <tr
                    key={req.id}
                    onClick={() => setSelected(req)}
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
                    {!production && (
                      <td className="px-5 py-3.5 text-right font-semibold tabular-nums">
                        {isProdReq(req) ? "—" : fmtNum(reqTotal(req))}
                      </td>
                    )}
                    <td className="px-5 py-3.5">
                      <Badge tone={STATUS_TONES[req.status] ?? "slate"}>
                        {req.status}
                      </Badge>
                    </td>
                    <td className="px-5 py-3.5 tabular-nums text-slate-500 dark:text-slate-400">
                      {fmtDT(req.created_at)}
                    </td>
                    <td className="px-5 py-3.5 tabular-nums text-slate-500 dark:text-slate-400">
                      {fmtD(req.supply_date)}
                    </td>
                    <td className="px-3 py-3.5 text-slate-300 dark:text-slate-600">
                      <ChevronRight className="h-4 w-4" />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );

  return (
    <DashboardLayout nav={nav} title="Requisitions">
      <div className="px-1">
        {loading ? (
          <div className="flex justify-center py-16">
            <Spinner />
          </div>
        ) : loadError && requisitions.length === 0 ? (
          <div className="mx-auto max-w-4xl">
            <Card>
              <ErrorState message={loadError} onRetry={load} />
            </Card>
          </div>
        ) : selected ? (
          renderDetail(selected)
        ) : (
          renderList()
        )}
      </div>

      <RequisitionModal
        section={editing?.is_production ? "SHELF" : section}
        production={production || Boolean(editing?.is_production)}
        stockBranch={stockBranch}
        open={modalOpen}
        editing={editing}
        onClose={() => {
          setModalOpen(false);
          setEditing(null);
        }}
        onCreated={async (saved) => {
          setModalOpen(false);
          if (editing) {
            patchLocal(saved);
            toast.success(
              saved.status === "DRAFT"
                ? `${reqNo(saved.id)} saved as draft.`
                : `${reqNo(saved.id)} updated successfully.`
            );
          } else {
            toast.success(
              saved.status === "DRAFT"
                ? `${reqNo(saved.id)} saved as draft — submit it when ready.`
                : "Requisition submitted and signed successfully."
            );
            await load();
          }
          setEditing(null);
        }}
      />
      <CodePromptModal
        open={!!prompt}
        title={`Approve ${reqNo(prompt?.id)}`}
        hint="Enter your 6-digit code to sign the approval. The approver must be different from the requester."
        endpoint={
          prompt
            ? withStockBranch(
                `/requisitions/${prompt.id}/approve/`,
                stockBranch
              )
            : "/"
        }
        onClose={() => setPrompt(null)}
        onDone={(updated) => {
          setPrompt(null);
          patchLocal(updated);
          toast.success(
            `${reqNo(updated.id)} approved by ${updated.approved_by_name}.`
          );
        }}
      />
    </DashboardLayout>
  );
}
