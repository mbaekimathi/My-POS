import {
  ArrowLeft,
  BadgeCheck,
  CheckCheck,
  CircleDollarSign,
  FileDown,
  RefreshCw,
  Settings2,
  Trash2,
  UsersRound,
  Wallet,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import DashboardLayout from "../components/DashboardLayout";
import PageHero from "../components/PageHero";
import { Badge, Button, Card, ErrorState, Spinner } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { api, apiBlob, roleBase } from "../lib/api";
import { downloadBlob } from "../lib/pdf";

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const STATUS_TONES = { DRAFT: "slate", APPROVED: "indigo", PAID: "emerald" };

const EXPORTS = [
  ["eft", "Bank EFT"],
  ["mpesa", "M-Pesa B2C"],
  ["p10", "KRA P10"],
  ["p9", "KRA P9"],
];

const fmt = (v) =>
  Number(v ?? 0).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const fmtD = (v) =>
  v
    ? new Date(v).toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : "—";

export default function PayrollRunDetail() {
  const { user: me } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const { runId } = useParams();
  const base = roleBase(me);
  const canManage =
    me?.is_staff ||
    ["ADMIN", "IT_SUPPORT", "COMPANY_MANAGER", "COMPANY_ACCOUNTANT"].includes(
      me?.role
    );

  const nav = [
    {
      icon: UsersRound,
      label: "HR Management",
      to: `${base}/hr-management`,
    },
    {
      icon: Wallet,
      label: "Payroll",
      to: `${base}/hr-management/payroll/portal`,
    },
    {
      icon: Settings2,
      label: "Payroll Settings",
      to: `${base}/hr-management/payroll`,
    },
    {
      icon: CircleDollarSign,
      label: "Payroll Runs",
      to: `${base}/hr-management/payroll/runs`,
      active: true,
    },
  ];

  const [run, setRun] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [busy, setBusy] = useState(null); // approve | pay | recalculate | delete
  const [exportBusy, setExportBusy] = useState(null);
  const [pdfBusy, setPdfBusy] = useState(null);

  const load = useCallback(async () => {
    try {
      setRun(await api(`/payroll/runs/${runId}/`));
      setLoadError(null);
    } catch (err) {
      setLoadError(err.message);
      toast.error(err.message);
    }
  }, [runId, toast]);

  useEffect(() => {
    load();
  }, [load]);

  const act = async (action, done) => {
    setBusy(action);
    try {
      setRun(
        await api(`/payroll/runs/${runId}/${action}/`, { method: "POST" })
      );
      if (done) toast.success(done);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    setBusy("delete");
    try {
      await api(`/payroll/runs/${runId}/`, { method: "DELETE" });
      toast.success("Draft run deleted.");
      navigate(`${base}/hr-management/payroll/runs`);
    } catch (err) {
      toast.error(err.message);
      setBusy(null);
    }
  };

  const exportRun = async (kind, label) => {
    setExportBusy(kind);
    try {
      const blob = await apiBlob(
        `/payroll/runs/${runId}/export/${kind}/`
      );
      downloadBlob(blob, `payroll-${run.period_label}-${kind}.csv`);
      toast.success(`${label} export downloaded.`);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setExportBusy(null);
    }
  };

  const downloadSlip = async (slip) => {
    setPdfBusy(slip.id);
    try {
      const blob = await apiBlob(`/payroll/payslips/${slip.id}/pdf/`);
      downloadBlob(blob, `${slip.payslip_number}.pdf`);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setPdfBusy(null);
    }
  };

  const title = run
    ? `Payroll ${MONTHS[run.period_month - 1]} ${run.period_year}`
    : "Payroll run";

  return (
    <DashboardLayout nav={nav} title={title}>
      <div className="mx-auto max-w-6xl">
        {!run ? (
          <Card>
            {loadError ? (
              <ErrorState message={loadError} onRetry={load} />
            ) : (
              <div className="flex justify-center py-16">
                <Spinner />
              </div>
            )}
          </Card>
        ) : (
          <>
            <PageHero
              icon={CircleDollarSign}
              title={title}
              sub={
                run.status === "DRAFT"
                  ? "Draft — recalculate freely; approving locks every payslip number."
                  : run.status === "APPROVED"
                    ? `Approved by ${run.approved_by_name ?? "—"} on ${fmtD(run.approved_at)} — payslips are locked.`
                    : `Paid — approved by ${run.approved_by_name ?? "—"}, paid by ${run.paid_by_name ?? "—"} on ${fmtD(run.paid_at)}.`
              }
            >
              <Badge tone={STATUS_TONES[run.status] ?? "slate"}>
                {run.status}
              </Badge>
              <Link to={`${base}/hr-management/payroll/runs`}>
                <Button variant="secondary" size="sm">
                  <ArrowLeft className="h-4 w-4" />
                  All runs
                </Button>
              </Link>
              {canManage && run.status === "DRAFT" && (
                <>
                  <Button
                    variant="secondary"
                    size="sm"
                    loading={busy === "recalculate"}
                    onClick={() =>
                      act("recalculate", "Payslips recalculated.")
                    }
                  >
                    <RefreshCw className="h-4 w-4" />
                    Recalculate
                  </Button>
                  <Button
                    size="sm"
                    loading={busy === "approve"}
                    onClick={() =>
                      act("approve", "Payroll approved — payslips locked.")
                    }
                  >
                    <BadgeCheck className="h-4 w-4" />
                    Approve
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-500/10"
                    loading={busy === "delete"}
                    onClick={remove}
                  >
                    <Trash2 className="h-4 w-4" />
                    Delete
                  </Button>
                </>
              )}
              {canManage && run.status === "APPROVED" && (
                <Button
                  size="sm"
                  loading={busy === "pay"}
                  onClick={() => act("pay", "Payroll marked as paid.")}
                >
                  <CheckCheck className="h-4 w-4" />
                  Mark paid
                </Button>
              )}
            </PageHero>

            {/* Workflow + totals */}
            <div className="mb-5 grid gap-4 sm:grid-cols-3">
              <Card className="p-4">
                <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Gross pay
                </p>
                <p className="mt-1 font-display text-xl font-bold tabular-nums">
                  {fmt(run.total_gross)}
                </p>
              </Card>
              <Card className="p-4">
                <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Net pay
                </p>
                <p className="mt-1 font-display text-xl font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                  {fmt(run.total_net)}
                </p>
              </Card>
              <Card className="p-4">
                <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Payslips
                </p>
                <p className="mt-1 font-display text-xl font-bold tabular-nums">
                  {run.payslips.length}
                </p>
              </Card>
            </div>

            {/* Exports */}
            <Card className="mb-5 flex flex-wrap items-center gap-2.5 p-4 sm:p-5">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                <FileDown className="mr-1.5 inline h-4 w-4" />
                Exports
              </span>
              {EXPORTS.map(([kind, label]) => (
                <Button
                  key={kind}
                  variant="secondary"
                  size="sm"
                  loading={exportBusy === kind}
                  onClick={() => exportRun(kind, label)}
                >
                  {label}
                </Button>
              ))}
              <span className="text-xs text-slate-400">
                CSV files — bank bulk upload, M-Pesa B2C and KRA iTax
                (P10/P9).
              </span>
            </Card>

            {/* Payslips */}
            <Card className="overflow-hidden p-0">
              <div className="overflow-x-auto scroll-slim">
                <table className="w-full min-w-[60rem] text-sm">
                  <thead>
                    <tr className="border-b border-slate-200/80 bg-slate-50/60 text-left text-[10px] font-bold uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                      <th className="px-5 py-3">Payslip</th>
                      <th className="px-4 py-3">Employee</th>
                      <th className="px-4 py-3 text-right">Gross</th>
                      <th className="px-4 py-3 text-right">PAYE</th>
                      <th className="px-4 py-3 text-right">NSSF</th>
                      <th className="px-4 py-3 text-right">SHA</th>
                      <th className="px-4 py-3 text-right">AHL</th>
                      <th className="px-4 py-3 text-right">Other ded.</th>
                      <th className="px-4 py-3 text-right">Net pay</th>
                      <th className="w-14 px-4 py-3 text-right">PDF</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                    {run.payslips.map((slip) => (
                      <tr
                        key={slip.id}
                        className="transition-colors hover:bg-indigo-50/60 dark:hover:bg-indigo-500/5"
                      >
                        <td className="px-5 py-3 font-mono text-xs">
                          {slip.payslip_number}
                        </td>
                        <td className="px-4 py-3">
                          <p className="font-semibold">
                            {slip.employee_name}
                          </p>
                          <p className="text-xs text-slate-400">
                            {slip.employee_code}
                          </p>
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums">
                          {fmt(slip.gross)}
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums">
                          {fmt(slip.paye)}
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums">
                          {fmt(slip.nssf)}
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums">
                          {fmt(slip.sha)}
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums">
                          {fmt(slip.ahl)}
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums">
                          {fmt(slip.other_deductions)}
                        </td>
                        <td className="px-4 py-3 text-right font-semibold tabular-nums">
                          {fmt(slip.net)}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <button
                            onClick={() => downloadSlip(slip)}
                            disabled={pdfBusy === slip.id}
                            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-indigo-50 hover:text-indigo-600 dark:hover:bg-indigo-500/10"
                            aria-label={`Download ${slip.payslip_number}`}
                          >
                            <FileDown className="h-4 w-4" />
                          </button>
                        </td>
                      </tr>
                    ))}
                    {run.payslips.length === 0 && (
                      <tr>
                        <td
                          colSpan={10}
                          className="px-5 py-12 text-center text-sm text-slate-400"
                        >
                          No payslips — assign payroll profiles and pay items
                          to employees first.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </Card>
          </>
        )}
      </div>
    </DashboardLayout>
  );
}
