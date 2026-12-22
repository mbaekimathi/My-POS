import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { api } from "../lib/api";
import { stockBranchToken, withStockBranch } from "../lib/stockBranch";
import { useAuth } from "./AuthContext";

const POLL_MS = 10000;

const StockFeedContext = createContext(null);

// Polls the cheap server-side stock version so every stock page can
// refresh when a sale, stock-in/out, trade, production run, receipt
// cancellation or movement edit lands — from this device or another.
// Pages subscribe to `version` and refetch their own data.
export function StockFeedProvider({ children }) {
  const { user } = useAuth();
  const [version, setVersion] = useState(null);
  const known = useRef(null);
  const loadingNow = useRef(false);

  const check = useCallback(async () => {
    if (!user) return;
    // Skip overlapping polls — a slow response must not stack requests.
    if (loadingNow.current) return;
    loadingNow.current = true;
    try {
      const { version: v } = await api(
        withStockBranch("/stock-version/", stockBranchToken(user))
      );
      if (known.current === null) {
        // First poll of the session: baseline, no bump.
        known.current = v;
      } else if (v !== known.current) {
        known.current = v;
        setVersion(v);
      }
    } catch {
      // keep last known state if a poll fails
    } finally {
      loadingNow.current = false;
    }
  }, [user]);

  // Call after a local stock submission so the next poll doesn't
  // trigger a redundant bump — the submitting page already refetches.
  const refresh = useCallback(() => {
    known.current = null;
    check();
  }, [check]);

  useEffect(() => {
    if (!user) {
      setVersion(null);
      known.current = null;
      return;
    }
    check();
    // Hidden tabs don't poll — the visibilitychange handler refreshes
    // as soon as the user comes back.
    const interval = setInterval(() => {
      if (!document.hidden) check();
    }, POLL_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") check();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [user, check]);

  const value = useMemo(() => ({ version, refresh }), [version, refresh]);

  return (
    <StockFeedContext.Provider value={value}>
      {children}
    </StockFeedContext.Provider>
  );
}

export function useStockFeed() {
  return useContext(StockFeedContext);
}
