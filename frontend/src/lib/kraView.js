import { useCallback, useEffect, useState } from "react";
import { api } from "./api";
import { withRange } from "./dateRange";

/** localStorage key the KRA pages share for the Actual | Generated
 *  view — persisted so the choice follows navigation between them. */
export const KRA_VIEW_KEY = "ma_kra_view";

export function useKraView() {
  const [view, setView] = useState(() =>
    localStorage.getItem(KRA_VIEW_KEY) === "sample" ? "sample" : "actual"
  );
  const selectView = useCallback((v) => {
    localStorage.setItem(KRA_VIEW_KEY, v);
    setView(v);
  }, []);
  return { view, selectView };
}

/** Fetch the labelled sample report for a range — the generated view's
 *  data source on every KRA page. `enabled` = sample view selected. */
export function useKraSample(
  range,
  { branch = null, enabled = true, target = "" } = {}
) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    if (!enabled) return;
    setLoading(true);
    try {
      const params = withRange(range);
      if (branch) params.set("branch", branch);
      if (target) params.set("target", target);
      setData(await api(`/kra/sample/?${params}`));
      setError(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [enabled, range, branch, target]);

  useEffect(() => {
    load();
  }, [load]);

  return { data, loading, error, reload: load };
}
