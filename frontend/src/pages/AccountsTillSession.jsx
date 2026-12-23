import {
  ArrowLeft,
  ExternalLink,
  FileDown,
  Pencil,
  Printer,
  Share2,
  Target,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import DashboardLayout from "../components/DashboardLayout";
import DateFilter from "../components/DateFilter";
import {
  EMPTY_RANGE,
  iso,
  useDateRange,
  withRange,
} from "../lib/dateRange";
import DrawingModal from "../components/DrawingModal";
import ExpenseModal from "../components/ExpenseModal";
import PrepaymentModal from "../components/PrepaymentModal";
import TillCloseModal from "../components/TillCloseModal";
import TillEditModal from "../components/TillEditModal";
import TillEditsModal from "../components/TillEditsModal";
import TillTargetModal from "../components/TillTargetModal";
import TillReportOptions from "../components/TillReportOptions";
import {
  TillSessionBody,
  TillSessionTitle,
} from "../components/TillSession";
import {
  Button,
  Card,
  ErrorState,
  Spinner,
} from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { tillActionsNav } from "../lib/accountsNav";
import { api, roleBase } from "../lib/api";
import { withStockBranch } from "../lib/stockBranch";

export default function AccountsTillSession() {
  const { user } = useAuth();
  const toast = useToast();
  const { id } = useParams();
  const location = useLocation();
  const base = roleBase(user);

  // The till list hands over the session's opened day via router state
  // so the first fetch is already scoped to it; a direct visit learns
  // it from the loaded session instead.
  const navDay = location.state?.opened
    ? iso(new Date(location.state.opened))
    : null;
  const { range, onRange } = useDateRange(
    navDay ? { from: navDay, to: navDay } : EMPTY_RANGE
  );
  const [modal, setModal] = useState(null);
  const [data, setData] = useState(null);
  const [stock, setStock] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [closeOpen, setCloseOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [editsOpen, setEditsOpen] = useState(false);
  const [targetOpen, setTargetOpen] = useState(false);
  const [flowView, setFlowView] = useState("expected");
  const [reportAct, setReportAct] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = withRange(range).toString();
      const sessionData = await api(
        `/till/sessions/${id}/${qs ? `?${qs}` : ""}`
      );
      // Shelf stock ledger over the same effective window _session_flow
      // used — window_start is already max(coverage start, filter-from);
      // the end is the till's close (unbounded while open) capped by the
      // filter's to-day. Day-precision bounds would leak edge-of-day
      // movements outside the session. Roles without store access 403
      // here, so a failure just hides the section.
      const sess = sessionData?.session;
      const sp = new URLSearchParams();
      if (sessionData?.window_start)
        sp.set("from", sessionData.window_start);
      let winTo = range.to || "";
      if (sess?.closed_at) {
        const filterEnd = range.to
          ? new Date(
              range.to.includes("T") ? range.to : `${range.to}T23:59:59.999`
            )
          : null;
        if (!filterEnd || new Date(sess.closed_at) < filterEnd)
          winTo = sess.closed_at;
      }
      if (winTo) sp.set("to", winTo);
      const sQs = sp.toString();
      const stockRows = await api(
        withStockBranch(
          `/stock-report/${sQs ? `?${sQs}` : ""}`,
          sess?.branch
        )
      ).catch(() => null);
      setData(sessionData);
      setStock(
        stockRows?.filter((i) => i.section === "SHELF") ?? null
      );
      setError(null);
    } catch (err) {
      setError(err.message);
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [id, range, toast]);

  useEffect(() => {
    load();
  }, [load]);

  const session = data?.session;
  // The default filter spans the till's whole coverage — activity since
  // the previous till closed is carried into this one, so restricting
  // to the opened day would hide carried money (e.g. payments recorded
  // overnight between the two tills).
  const coverStart = data?.window_start
    ? iso(new Date(data.window_start))
    : null;
  const coverEnd = session
    ? iso(new Date(session.closed_at ?? Date.now()))
    : null;
  const spanDay =
    coverStart && coverStart === coverEnd ? coverStart : null;
  const filterKey =
    coverStart || coverEnd
      ? `${coverStart ?? "all"}>${coverEnd}`
      : navDay
        ? `day>${navDay}`
        : "all";
  const hasTarget = Number(session?.target) > 0;

  // The printable report mirrors this page — same components, same
  // data — so what you see is what prints. It honours the active date
  // filter and `act=` runs an action as soon as the report is ready;
  // `sections=`/`paper=` carry the picker's choices.
  const reportUrl = (act, { sections, paper } = {}) => {
    const q = withRange(range);
    if (act) q.set("act", act);
    if (sections?.length) q.set("sections", sections.join(","));
    if (paper && paper !== "a4") q.set("paper", paper);
    const s = q.toString();
    return `${base}/accounts/till/${id}/report${s ? `?${s}` : ""}`;
  };
  const confirmReport = ({ sections, paper }) => {
    const act = reportAct;
    setReportAct(null);
    window.open(
      reportUrl(act === "open" ? null : act, { sections, paper }),
      "_blank"
    );
  };

  const nav = tillActionsNav({
    onExpense: () => setModal("expense"),
    onPrepayment: () => setModal("prepayment"),
    onDrawing: () => setModal("drawing"),
    locked: !session?.is_open,
  });
  const saved = (kind) => () => {
    toast.success(
      kind === "expense"
        ? "Expense recorded."
        : kind === "drawing"
          ? "Drawing registered."
          : "Prepayment recorded."
    );
    load();
  };

  return (
    <DashboardLayout nav={nav} title="Till session">
      <div className="mx-auto max-w-6xl">
        <div className="mb-6">
          <TillSessionTitle
            session={session}
            data={data}
            onEdits={() => setEditsOpen(true)}
            actions={
              <>
                {session &&
                  user?.can_edit_till &&
                  (session.is_open
                    ? session.opened_by === user?.id
                    : true) && (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => setEditOpen(true)}
                    >
                      <Pencil className="h-4 w-4" />
                      Edit till
                    </Button>
                  )}
                {session?.is_open && (
                  <Button
                    variant="danger"
                    size="sm"
                    onClick={() => setCloseOpen(true)}
                  >
                    Close till
                  </Button>
                )}
                {session && (
                  <>
                    <span className="mx-0.5 hidden h-6 w-px bg-slate-200 sm:block dark:bg-white/10" />
                    {/* The four report actions as one joined pill group —
                        tidier than four separate buttons. */}
                    <div
                      role="group"
                      aria-label="Till report actions"
                      className="inline-flex divide-x divide-slate-200 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm dark:divide-white/10 dark:border-white/10 dark:bg-white/5"
                    >
                      {[
                        {
                          icon: ExternalLink,
                          label: "Open",
                          act: "open",
                          tip: "Open the printable report view",
                        },
                        { icon: Share2, label: "Share", act: "share" },
                        { icon: FileDown, label: "Download", act: "pdf" },
                        { icon: Printer, label: "Print", act: "print" },
                      ].map(({ icon: Icon, label, act, tip }) => (
                        <button
                          key={label}
                          type="button"
                          title={tip ?? label}
                          onClick={() => setReportAct(act)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-semibold text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900 active:bg-slate-100 dark:text-slate-300 dark:hover:bg-white/10 dark:hover:text-white"
                        >
                          <Icon className="h-4 w-4" />
                          <span className="hidden sm:inline">{label}</span>
                        </button>
                      ))}
                    </div>
                    <span className="mx-0.5 hidden h-6 w-px bg-slate-200 sm:block dark:bg-white/10" />
                  </>
                )}
                <Link to={`${base}/accounts/till`}>
                  <Button variant="secondary" size="sm">
                    <ArrowLeft className="h-4 w-4" />
                    Back to till
                  </Button>
                </Link>
              </>
            }
          />
        </div>

        <DateFilter
          key={filterKey}
          defaultMode={
            spanDay ? "day" : coverStart ? "period" : navDay ? "day" : "all"
          }
          defaultDay={spanDay ?? navDay}
          defaultFrom={coverStart}
          defaultTo={coverEnd}
          onChange={onRange}
          className="mb-5"
        />

        {loading && !data ? (
          <div className="flex justify-center py-16">
            <Spinner />
          </div>
        ) : error && !data ? (
          <Card>
            <ErrorState message={error} onRetry={load} />
          </Card>
        ) : data ? (
          <TillSessionBody
            sessionId={id}
            data={data}
            storeReport={stock}
            flowView={flowView}
            onFlowView={setFlowView}
            targetAction={
              user?.can_edit_till && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setTargetOpen(true)}
                >
                  <Target className="h-4 w-4" />
                  {hasTarget ? "Change target" : "Set target"}
                </Button>
              )
            }
          />
        ) : null}
      </div>

      <ExpenseModal
        open={modal === "expense"}
        onClose={() => setModal(null)}
        onSaved={saved("expense")}
        lockedBranch={session?.branch ?? null}
      />
      <PrepaymentModal
        open={modal === "prepayment"}
        onClose={() => setModal(null)}
        onSaved={saved("prepayment")}
        lockedBranch={session?.branch ?? null}
      />
      <DrawingModal
        open={modal === "drawing"}
        onClose={() => setModal(null)}
        onSaved={saved("drawing")}
        lockedBranch={session?.branch ?? null}
      />
      <TillCloseModal
        sessionId={closeOpen ? id : null}
        expected={data?.rows?.expected}
        modes={data?.modes ?? []}
        branch={session?.branch}
        onClose={() => setCloseOpen(false)}
        onSaved={() => {
          toast.success("Till closed.");
          load();
        }}
      />
      <TillEditModal
        open={editOpen}
        session={session}
        modes={data?.edit_modes ?? []}
        drawings={data?.lists?.banking}
        onClose={() => setEditOpen(false)}
        onSaved={() => {
          toast.success("Till updated.");
          load();
        }}
      />
      <TillEditsModal
        open={editsOpen}
        session={session}
        onClose={() => setEditsOpen(false)}
      />
      <TillTargetModal
        open={targetOpen}
        session={session}
        onClose={() => setTargetOpen(false)}
        onSaved={() => {
          toast.success("Daily target saved.");
          load();
        }}
      />
      <TillReportOptions
        open={reportAct != null}
        action={reportAct ?? "open"}
        showStore={stock != null}
        onClose={() => setReportAct(null)}
        onConfirm={confirmReport}
      />
    </DashboardLayout>
  );
}
