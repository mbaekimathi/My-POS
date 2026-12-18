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
import { useAuth } from "./AuthContext";
import { useToast } from "./ToastContext";

const POLL_MS = 15000;
const RING_MS = 4000;

const StoreRequestsContext = createContext(null);

export const reqNo = (id) => `STR-${String(id).padStart(4, "0")}`;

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
  const [pending, setPending] = useState([]);
  const [ringing, setRinging] = useState(false);
  const [popupOpen, setPopupOpen] = useState(false);
  const knownIds = useRef(null);
  const popupShownIds = useRef(new Set());
  const wasInStore = useRef(false);
  const ringTimer = useRef(null);
  const loadingNow = useRef(false);

  const canSeeStore = user && canAccessSection(user, "store-management");

  const load = useCallback(async () => {
    if (!user || !canAccessSection(user, "store-management")) return;
    // Skip overlapping polls — a slow response must not stack requests.
    if (loadingNow.current) return;
    loadingNow.current = true;
    try {
      const list = await api("/store-requests/?status=PENDING");
      const known = knownIds.current;
      const fresh = known ? list.filter((r) => !known.has(r.id)) : [];
      knownIds.current = new Set(list.map((r) => r.id));
      setPending(list);
      // First poll of the session: a pre-existing backlog still deserves one
      // alert — otherwise a manager signing in after requests arrived gets no
      // chime/toast at all (only the quiet bell badge).
      const backlog = known === null && list.length > 0;
      if (fresh.length > 0 || backlog) {
        setRinging(true);
        clearTimeout(ringTimer.current);
        ringTimer.current = setTimeout(() => setRinging(false), RING_MS);
        chime();
        toast.info(
          backlog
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
    } catch {
      // keep last known state if a poll fails
    } finally {
      loadingNow.current = false;
    }
  }, [user, toast]);

  useEffect(() => {
    if (!canSeeStore) {
      setPending([]);
      setPopupOpen(false);
      setRinging(false);
      knownIds.current = null;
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

  // Pop up when a store page is opened with requests waiting, and whenever a
  // new request lands while the user is already inside the store section.
  const inStore = location.pathname.includes("/store-management");
  const onRequests = /\/store-management\/requests\/?$/.test(location.pathname);
  useEffect(() => {
    const entered = inStore && !wasInStore.current;
    wasInStore.current = inStore;
    if (!inStore || onRequests || pending.length === 0) return;
    const unseen = pending.some((r) => !popupShownIds.current.has(r.id));
    if (entered || unseen) {
      popupShownIds.current = new Set(pending.map((r) => r.id));
      setPopupOpen(true);
    }
  }, [inStore, onRequests, pending]);

  const closePopup = useCallback(() => setPopupOpen(false), []);

  const value = useMemo(
    () => ({
      pending,
      count: pending.length,
      ringing,
      refresh: load,
      popupOpen,
      closePopup,
    }),
    [pending, ringing, load, popupOpen, closePopup]
  );

  return (
    <StoreRequestsContext.Provider value={value}>
      {children}
      {canSeeStore && (
        <StoreRequestPopup
          open={popupOpen}
          requests={pending}
          onClose={closePopup}
        />
      )}
    </StoreRequestsContext.Provider>
  );
}

export function useStoreRequests() {
  return useContext(StoreRequestsContext);
}
