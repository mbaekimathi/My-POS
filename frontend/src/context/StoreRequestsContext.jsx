import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useLocation } from "react-router-dom";
import StoreRequestPopup from "../components/StoreRequestPopup";
import { api, canAccessSection } from "../lib/api";
import {
  featureEnabled,
  useFeatureSections,
} from "../lib/sections";
import { stockBranchToken, withStockBranch } from "../lib/stockBranch";
import { useAuth } from "./AuthContext";
import { useToast } from "./ToastContext";

const POLL_MS = 15000;
const RING_MS = 4000;

const StoreRequestsContext = createContext(null);

export const reqNo = (id) => `STR-${String(id).padStart(4, "0")}`;
export const rtnNo = (id) => `RTN-${String(id).padStart(4, "0")}`;

let audioCtx;
function chime() {
  try {
    audioCtx ??= new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === "suspended") audioCtx.resume();
    const t = audioCtx.currentTime;
    [880, 1174.66].forEach((freq, i) => {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0, t + i * 0.12);
      gain.gain.linearRampToValueAtTime(0.16, t + i * 0.12 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, t + i * 0.12 + 0.55);
      osc.connect(gain).connect(audioCtx.destination);
      osc.start(t + i * 0.12);
      osc.stop(t + i * 0.12 + 0.6);
    });
  } catch {
    // audio unavailable or blocked — visual notification still applies
  }
}

export function StoreRequestsProvider({ children }) {
  const { user } = useAuth();
  const toast = useToast();
  const location = useLocation();
  const feats = useFeatureSections();
  const [pending, setPending] = useState([]);
  const [pendingReturns, setPendingReturns] = useState([]);
  const [transfers, setTransfers] = useState({
    incoming: 0,
    outcomes: 0,
  });
  const [ringing, setRinging] = useState(false);
  const [popupOpen, setPopupOpen] = useState(false);
  const knownIds = useRef(null);
  const knownReturnIds = useRef(null);
  const knownTransferCount = useRef(null);
  const popupShownIds = useRef(new Set());
  const wasInStore = useRef(false);
  const ringTimer = useRef(null);
  const loadingNow = useRef(false);

  const canSeeStore =
    user &&
    canAccessSection(user, "store-management") &&
    featureEnabled(feats, "store_management");

  const load = useCallback(async () => {
    if (
      !user ||
      !canAccessSection(user, "store-management") ||
      !featureEnabled(feats, "store_management")
    )
      return;
    // Only poll the feeds whose features are still on — a switched-off
    // section can neither create nor clear its queue.
    const wantReq = featureEnabled(feats, "store_requests");
    const wantRet = featureEnabled(feats, "store_returns");
    const wantTrf =
      featureEnabled(feats, "counter_stock") ||
      featureEnabled(feats, "shelf_stock");
    if (!wantReq && !wantRet && !wantTrf) return;
    // Skip overlapping polls — a slow response must not stack requests.
    if (loadingNow.current) return;
    loadingNow.current = true;
    try {
      const scope = stockBranchToken(user);
      const [list, retList, trf] = await Promise.all([
        wantReq
          ? api(
              withStockBranch("/store-requests/?status=PENDING", scope)
            )
          : Promise.resolve([]),
        wantRet
          ? api(
              withStockBranch("/store-returns/?status=PENDING", scope)
            )
          : Promise.resolve([]),
        wantTrf
          ? api(withStockBranch("/transfers/summary/", scope)).catch(
              () => null
            )
          : Promise.resolve(null),
      ]);
      const trfSummary = {
        incoming: trf?.incoming ?? 0,
        outcomes: trf?.outcomes ?? 0,
      };
      const knownTrf = knownTransferCount.current;
      const trfBacklog = knownTrf === null && trfSummary.incoming > 0;
      const trfGrew =
        knownTrf !== null && trfSummary.incoming > knownTrf;
      knownTransferCount.current = trfSummary.incoming;
      setTransfers(trfSummary);
      const known = knownIds.current;
      const fresh = known ? list.filter((r) => !known.has(r.id)) : [];
      knownIds.current = new Set(list.map((r) => r.id));
      setPending(list);
      const knownRet = knownReturnIds.current;
      const freshRet = knownRet
        ? retList.filter((r) => !knownRet.has(r.id))
        : [];
      knownReturnIds.current = new Set(retList.map((r) => r.id));
      setPendingReturns(retList);
      // First poll of the session: a pre-existing backlog still deserves one
      // alert — otherwise a manager signing in after requests arrived gets no
      // chime/toast at all (only the quiet bell badge).
      const reqBacklog = known === null && list.length > 0;
      const retBacklog = knownRet === null && retList.length > 0;
      const alert =
        fresh.length > 0 ||
        freshRet.length > 0 ||
        reqBacklog ||
        retBacklog ||
        trfGrew ||
        trfBacklog;
      if (alert) {
        setRinging(true);
        clearTimeout(ringTimer.current);
        ringTimer.current = setTimeout(() => setRinging(false), RING_MS);
        chime();
      }
      if (fresh.length > 0 || reqBacklog) {
        toast.info(
          reqBacklog
            ? list.length === 1
              ? `Store request ${reqNo(list[0].id)} from ${
                  list[0].requested_by_name ?? "production"
                } is waiting for approval.`
              : `${list.length} store requests are waiting for approval.`
            : fresh.length === 1
              ? `New store request ${reqNo(fresh[0].id)} from ${
                  fresh[0].requested_by_name ?? "production"
                }.`
              : `${fresh.length} new store requests received (${fresh
                  .map((r) => reqNo(r.id))
                  .join(", ")}).`,
          { title: "Store request", duration: 8000 }
        );
      }
      if (freshRet.length > 0 || retBacklog) {
        toast.info(
          retBacklog
            ? retList.length === 1
              ? `Store return ${rtnNo(retList[0].id)} from ${
                  retList[0].returned_by_name ?? "production"
                } is waiting to be received.`
              : `${retList.length} store returns are waiting to be received.`
            : freshRet.length === 1
              ? `New store return ${rtnNo(freshRet[0].id)} from ${
                  freshRet[0].returned_by_name ?? "production"
                }.`
              : `${freshRet.length} new store returns received (${freshRet
                  .map((r) => rtnNo(r.id))
                  .join(", ")}).`,
          { title: "Store return", duration: 8000 }
        );
      }
      if (trfGrew || trfBacklog) {
        toast.info(
          trfSummary.incoming === 1
            ? "A stock transfer is on its way to this store — confirm it on the Transfer page."
            : `${trfSummary.incoming} stock transfers are on their way to this store.`,
          { title: "Stock transfer", duration: 8000 }
        );
      }
    } catch {
      // keep last known state if a poll fails
    } finally {
      loadingNow.current = false;
    }
  }, [user, toast, feats]);

  useEffect(() => {
    if (!canSeeStore) {
      setPending([]);
      setPendingReturns([]);
      setTransfers({ incoming: 0, outcomes: 0 });
      setPopupOpen(false);
      setRinging(false);
      knownIds.current = null;
      knownReturnIds.current = null;
      knownTransferCount.current = null;
      popupShownIds.current = new Set();
      return;
    }
    load();
    // Hidden tabs don't poll — the visibilitychange handler refreshes
    // as soon as the user comes back.
    const interval = setInterval(() => {
      if (!document.hidden) load();
    }, POLL_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") load();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(interval);
      clearTimeout(ringTimer.current);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [canSeeStore, load]);

  // Pop up when a store page is opened with requests or returns waiting,
  // and whenever a new one lands while the user is already inside the
  // store section.
  const inStore = location.pathname.includes("/store-management");
  const onRequests =
    /\/store-management\/(requests|returns)\/?$/.test(location.pathname) ||
    /\/store-management\/(counter|shelf)-transfer\/?$/.test(
      location.pathname
    );
  useEffect(() => {
    const entered = inStore && !wasInStore.current;
    wasInStore.current = inStore;
    if (!inStore || onRequests) return;
    const key = (kind, r) => `${kind}-${r.id}`;
    const waiting = [
      ...pending.map((r) => key("req", r)),
      ...pendingReturns.map((r) => key("ret", r)),
      ...(transfers.incoming > 0 ? [`trf-${transfers.incoming}`] : []),
    ];
    if (waiting.length === 0) return;
    const unseen = waiting.some((k) => !popupShownIds.current.has(k));
    if (entered || unseen) {
      popupShownIds.current = new Set(waiting);
      setPopupOpen(true);
    }
  }, [inStore, onRequests, pending, pendingReturns, transfers]);

  const closePopup = useCallback(() => setPopupOpen(false), []);

  const value = useMemo(
    () => ({
      pending,
      pendingReturns,
      transfers,
      count:
        pending.length +
        pendingReturns.length +
        transfers.incoming +
        transfers.outcomes,
      ringing,
      refresh: load,
      popupOpen,
      closePopup,
    }),
    [
      pending,
      pendingReturns,
      transfers,
      ringing,
      load,
      popupOpen,
      closePopup,
    ]
  );

  return (
    <StoreRequestsContext.Provider value={value}>
      {children}
      {canSeeStore && (
        <StoreRequestPopup
          open={popupOpen}
          requests={pending}
          returns={pendingReturns}
          transfers={transfers}
          onClose={closePopup}
        />
      )}
    </StoreRequestsContext.Provider>
  );
}

export function useStoreRequests() {
  return useContext(StoreRequestsContext);
}
