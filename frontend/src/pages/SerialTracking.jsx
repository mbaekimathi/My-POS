import {
  ArrowLeft,
  ChevronRight,
  Gift,
  PackageMinus,
  PackagePlus,
  ReceiptText,
  RotateCcw,
  ScanBarcode,
  Search,
  ScrollText,
  Truck,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import {
  Link,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import DashboardLayout from "../components/DashboardLayout";
import PageHero from "../components/PageHero";
import StockBranchPicker from "../components/StockBranchPicker";
import { Badge, Card, ErrorState, Spinner } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useStockFeed } from "../context/StockFeedContext";
import { useToast } from "../context/ToastContext";
import { api, roleBase } from "../lib/api";
import { useStockBranch, withStockBranch } from "../lib/stockBranch";
import { LAST_STORE_SECTION_KEY, reportNav } from "../lib/storeNav";

const fmtDateTime = (v) =>
  v
    ? new Date(v).toLocaleString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "";

// Event kinds the serial-history endpoint can emit — badge tone + icon
// per row of the movement timeline.
const KIND_META = {
  STOCK_IN: { label: "Stock In", tone: "emerald", icon: PackagePlus },
  TRANSFER_OUT: { label: "Transferred Out", tone: "indigo", icon: Truck },
  TRANSFER_IN: { label: "Transferred In", tone: "sky", icon: Truck },
  RETURN: { label: "Returned", tone: "amber", icon: RotateCcw },
  SALE: { label: "Sold", tone: "violet", icon: ReceiptText },
  CREDIT: { label: "Credit Sale", tone: "violet", icon: ReceiptText },
  GIFT: { label: "Gifted", tone: "rose", icon: Gift },
  QUOTATION: { label: "Quotation", tone: "slate", icon: ScrollText },
  STOCK_OUT: { label: "Removed", tone: "rose", icon: PackageMinus },
};

const kindMeta = (kind) =>
  KIND_META[kind] ?? {
    label: kind,
    tone: "slate",
    icon: ScanBarcode,
  };

const STATUS_META = {
  IN_STOCK: { label: "IN STOCK", tone: "emerald" },
  IN_TRANSIT: { label: "IN TRANSIT", tone: "amber" },
  GONE: { label: "OUT OF STOCK", tone: "slate" },
};

export default function SerialTracking({ section = "COUNTER" }) {
  const { user } = useAuth();
  const base = roleBase(user);
  const sectionName = section === "SHELF" ? "Shelf" : "Counter";
  const sectionSlug = section === "SHELF" ? "shelf" : "counter";
  const nav = reportNav(base, section);
  const { itemId } = useParams();
  const [searchParams] = useSearchParams();
  const serial = searchParams.get("serial");

  useEffect(() => {
    sessionStorage.setItem(LAST_STORE_SECTION_KEY, section);
  }, [section]);

  return (
    <DashboardLayout
      nav={nav}
      title={`${sectionName} Serial Tracking`}
    >
      <div className="mx-auto max-w-5xl">
        {itemId ? (
          <SerialItemView
            itemId={itemId}
            serial={serial}
            base={base}
            sectionSlug={sectionSlug}
          />
        ) : (
          <SerialItemList
            section={section}
            sectionName={sectionName}
            sectionSlug={sectionSlug}
            base={base}
          />
        )}
      </div>
    </DashboardLayout>
  );
}

/* ---------------- view 1: serial-tracked items ---------------- */

function SerialItemList({ section, sectionName, sectionSlug, base }) {
  const toast = useToast();
  const { user } = useAuth();
  const [stockBranch, setStockBranch] = useStockBranch(user);
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [search, setSearch] = useState("");

  const load = useCallback(
    async ({ silent = false } = {}) => {
      if (!silent) setLoading(true);
      try {
        const data = await api(
          withStockBranch(
            `/items/?section=${section}&include_suspended=1`,
            stockBranch
          )
        );
        setItems(data.filter((i) => i.track_serials));
        setLoadError(null);
      } catch (err) {
        setLoadError(err.message);
        if (!silent) toast.error(err.message);
      } finally {
        setLoading(false);
      }
    },
    [section, stockBranch, toast]
  );

  useEffect(() => {
    load();
  }, [load]);

  const feed = useStockFeed();
  useEffect(() => {
    if (feed?.version != null) load({ silent: true });
  }, [feed?.version, load]);

  const query = search.trim().toUpperCase();
  const visible = items.filter(
    (i) =>
      !query ||
      i.name.includes(query) ||
      (i.category?.name ?? "").includes(query)
  );

  return (
    <>
      <PageHero
        icon={ScanBarcode}
        tone="bg-gradient-to-br from-indigo-600 to-violet-600 shadow-indigo-600/25"
        title={`${sectionName} Serial Tracking`}
        sub="Every item tracked by serial numbers — open one to see its units and their movement."
        className="mb-5"
      />

      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center gap-3 border-b border-slate-200/80 px-4 py-3.5 sm:px-5 dark:border-white/5">
          <StockBranchPicker
            branch={stockBranch}
            onChange={setStockBranch}
          />
          <div className="relative min-w-44 flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value.toUpperCase())}
              placeholder="SEARCH ITEMS"
              autoComplete="off"
              className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2 pl-9 text-sm uppercase text-slate-900 shadow-sm transition-all placeholder:text-slate-400 hover:border-slate-300 focus:border-indigo-500 focus:outline-none focus:ring-4 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:placeholder:text-slate-500 dark:hover:border-white/20 dark:focus:border-indigo-400"
            />
          </div>
          <Badge tone="indigo">{visible.length}</Badge>
        </div>

        {loading ? (
          <div className="flex justify-center py-16">
            <Spinner />
          </div>
        ) : loadError && items.length === 0 ? (
          <ErrorState message={loadError} onRetry={load} />
        ) : visible.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-6 py-16 text-center">
            <ScanBarcode className="h-10 w-10 text-slate-300 dark:text-slate-600" />
            <p className="text-sm font-medium text-slate-500 dark:text-slate-400">
              {items.length === 0
                ? "No serial-tracked items in this store."
                : `No items match “${search.trim()}”.`}
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-white/5">
            {visible.map((item) => {
              const inTransit =
                (item.serials?.length ?? 0) -
                (item.available_serials?.length ?? 0);
              return (
                <li key={item.id}>
                  <Link
                    to={`${base}/store-management/${sectionSlug}-serial-tracking/${item.id}`}
                    className={`flex items-center gap-3 px-4 py-3.5 transition-colors hover:bg-slate-50 sm:px-5 dark:hover:bg-white/[0.03] ${
                      item.is_suspended ? "opacity-50" : ""
                    }`}
                  >
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-indigo-500/10 to-violet-500/10 text-indigo-500 dark:from-indigo-500/15 dark:to-violet-500/15 dark:text-indigo-400">
                      <ScanBarcode className="h-5 w-5" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2">
                        <span className="truncate text-sm font-semibold">
                          {item.name}
                        </span>
                        {item.is_suspended && (
                          <Badge tone="rose">SUSPENDED</Badge>
                        )}
                      </span>
                      <span className="mt-0.5 block truncate text-xs text-slate-400">
                        {item.category?.name ?? "UNCATEGORIZED"} ·{" "}
                        {item.unit_of_measure}
                        {inTransit > 0 && ` · ${inTransit} in transit`}
                      </span>
                    </span>
                    <Badge tone="indigo">
                      {item.serials?.length ?? 0} serial
                      {(item.serials?.length ?? 0) !== 1 && "s"}
                    </Badge>
                    <ChevronRight className="h-4 w-4 shrink-0 text-slate-300 dark:text-slate-600" />
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </>
  );
}

/* -------- view 2: one item's serials — view 3: a serial's movement -------- */

function SerialItemView({ itemId, serial, base, sectionSlug }) {
  const toast = useToast();
  const navigate = useNavigate();
  const listPath = `${base}/store-management/${sectionSlug}-serial-tracking`;
  const [item, setItem] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [history, setHistory] = useState(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState(null);
  const [search, setSearch] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setItem(await api(`/items/${itemId}/`));
      setLoadError(null);
    } catch (err) {
      setLoadError(err.message);
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [itemId, toast]);

  useEffect(() => {
    load();
  }, [load]);

  const loadHistory = useCallback(async () => {
    if (!serial) return;
    setHistoryLoading(true);
    setHistoryError(null);
    try {
      setHistory(
        await api(
          `/items/${itemId}/serial-history/?serial=${encodeURIComponent(serial)}`
        )
      );
    } catch (err) {
      setHistoryError(err.message);
      toast.error(err.message);
    } finally {
      setHistoryLoading(false);
    }
  }, [itemId, serial, toast]);

  useEffect(() => {
    if (!serial) {
      setHistory(null);
      setHistoryError(null);
      return;
    }
    loadHistory();
  }, [serial, loadHistory]);

  if (loading) {
    return (
      <div className="flex justify-center py-16">
        <Spinner />
      </div>
    );
  }
  if (loadError) {
    return (
      <Card>
        <ErrorState message={loadError} onRetry={load} />
      </Card>
    );
  }
  if (!item) return null;

  const available = new Set(item.available_serials ?? []);
  const serials = item.serials ?? [];

  /* ---- view 3: movement timeline for one serial ---- */
  if (serial) {
    const status =
      STATUS_META[history?.serial?.status] ??
      (available.has(serial)
        ? STATUS_META.IN_STOCK
        : serials.includes(serial)
          ? STATUS_META.IN_TRANSIT
          : STATUS_META.GONE);
    return (
      <>
        <PageHero
          icon={ScanBarcode}
          tone="bg-gradient-to-br from-indigo-600 to-violet-600 shadow-indigo-600/25"
          title={serial}
          sub={`${item.name} — every recorded movement of this unit.`}
          className="mb-5"
        >
          <button
            type="button"
            onClick={() => navigate(`${listPath}/${itemId}`)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 shadow-sm transition-colors hover:border-indigo-300 hover:text-indigo-600 dark:border-white/10 dark:bg-white/5 dark:text-slate-300 dark:hover:border-indigo-400/40 dark:hover:text-indigo-300"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            All serials
          </button>
        </PageHero>

        <Card className="overflow-hidden">
          <div className="flex flex-wrap items-center gap-3 border-b border-slate-200/80 px-5 py-4 dark:border-white/5">
            <Badge tone={status.tone}>{status.label}</Badge>
            {history?.serial?.branch && (
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                {history.serial.branch}
              </span>
            )}
            {historyLoading && <Spinner className="h-4 w-4" />}
          </div>

          {historyLoading ? (
            <div className="flex justify-center py-16">
              <Spinner />
            </div>
          ) : historyError ? (
            <ErrorState message={historyError} onRetry={loadHistory} />
          ) : history?.events?.length ? (
            <ol className="divide-y divide-slate-100 dark:divide-white/5">
              {history.events.map((ev, i) => {
                const meta = kindMeta(ev.kind);
                const Icon = meta.icon;
                return (
                  <li key={i} className="flex items-start gap-3 px-4 py-3 sm:px-5">
                    <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-500 dark:bg-white/5 dark:text-slate-400">
                      <Icon className="h-4 w-4" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-2">
                        <Badge tone={meta.tone}>{meta.label}</Badge>
                        {ev.ref && (
                          <span className="text-xs font-semibold tabular-nums text-slate-500 dark:text-slate-400">
                            {ev.ref}
                          </span>
                        )}
                      </span>
                      <span className="mt-1 block text-xs text-slate-400">
                        {fmtDateTime(ev.at)}
                        {ev.branch ? ` · ${ev.branch}` : ""}
                        {ev.detail ? ` · ${ev.detail}` : ""}
                        {ev.by ? ` · by ${ev.by}` : ""}
                      </span>
                    </span>
                  </li>
                );
              })}
            </ol>
          ) : (
            <p className="px-6 py-12 text-center text-sm text-slate-400">
              No recorded movement for this serial yet.
            </p>
          )}
        </Card>
      </>
    );
  }

  /* ---- view 2: the item's serial numbers ---- */
  const query = search.trim().toUpperCase();
  const visible = serials.filter((sn) => !query || sn.includes(query));
  return (
    <>
      <PageHero
        icon={ScanBarcode}
        tone="bg-gradient-to-br from-indigo-600 to-violet-600 shadow-indigo-600/25"
        title={item.name}
        sub={`${item.category?.name ?? "UNCATEGORIZED"} · ${item.unit_of_measure} · ${serials.length} serial${serials.length === 1 ? "" : "s"} in stock`}
        className="mb-5"
      >
        <button
          type="button"
          onClick={() => navigate(listPath)}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 shadow-sm transition-colors hover:border-indigo-300 hover:text-indigo-600 dark:border-white/10 dark:bg-white/5 dark:text-slate-300 dark:hover:border-indigo-400/40 dark:hover:text-indigo-300"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Serial items
        </button>
      </PageHero>

      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center gap-3 border-b border-slate-200/80 px-4 py-3.5 sm:px-5 dark:border-white/5">
          <div className="relative min-w-44 flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value.toUpperCase())}
              placeholder="SEARCH SERIALS"
              autoComplete="off"
              className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2 pl-9 text-sm uppercase text-slate-900 shadow-sm transition-all placeholder:text-slate-400 hover:border-slate-300 focus:border-indigo-500 focus:outline-none focus:ring-4 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:placeholder:text-slate-500 dark:hover:border-white/20 dark:focus:border-indigo-400"
            />
          </div>
          <Badge tone="indigo">{visible.length}</Badge>
        </div>

        {visible.length === 0 ? (
          <p className="px-6 py-16 text-center text-sm text-slate-400">
            {serials.length === 0
              ? "No serial numbers registered for this item."
              : `No serials match “${search.trim()}”.`}
          </p>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-white/5">
            {visible.map((sn, i) => {
              const transit = !available.has(sn);
              return (
                <li key={sn}>
                  <Link
                    to={`${listPath}/${itemId}?serial=${encodeURIComponent(sn)}`}
                    className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-slate-50 sm:px-5 dark:hover:bg-white/[0.03]"
                  >
                    <span className="w-6 shrink-0 text-right text-xs tabular-nums text-slate-400">
                      {i + 1}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-sm font-semibold tracking-wide">
                      {sn}
                    </span>
                    <Badge tone={transit ? "amber" : "emerald"}>
                      {transit ? "IN TRANSIT" : "IN STOCK"}
                    </Badge>
                    <ChevronRight className="h-4 w-4 shrink-0 text-slate-300 dark:text-slate-600" />
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </>
  );
}
