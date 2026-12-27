import { ArrowRight } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import DateFilter from "../../components/DateFilter";
import { Card, ErrorState, Spinner } from "../../components/ui";
import { useAuth } from "../../context/AuthContext";
import { useToast } from "../../context/ToastContext";
import { api, roleBase } from "../../lib/api";
import { iso, useDateRange } from "../../lib/dateRange";
import { CategoryVisual, ItemsPanel } from "../../components/itemAnalytics";

/** Store item analytics behind the company store manager's dashboard —
 *  the same panels /analytics/items renders, fed by the items-only
 *  payload /analytics/ returns for this role (the backend trims sales,
 *  revenue, credits, employees and time out of the response, so the
 *  dashboard stays store-scoped). */
export default function StoreItemAnalytics() {
  const { user } = useAuth();
  const toast = useToast();
  const [defaultPeriod] = useState(() => {
    const to = new Date();
    const from = new Date();
    from.setDate(from.getDate() - 29);
    return { from: iso(from), to: iso(to) };
  });
  const { range, onRange } = useDateRange(defaultPeriod);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (range.from) params.set("from", range.from);
      if (range.to) params.set("to", range.to);
      const d = await api(`/analytics/?${params}`);
      setData(d);
      setLoadError(null);
    } catch (err) {
      setLoadError(err.message);
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [range, toast]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="space-y-4">
      <Card className="flex flex-wrap items-center gap-3 p-4">
        <DateFilter
          onChange={onRange}
          defaultMode="period"
          defaultFrom={defaultPeriod.from}
          defaultTo={defaultPeriod.to}
        />
        <Link
          to={`${roleBase(user)}/analytics/items`}
          className="ml-auto flex items-center gap-1 text-xs font-bold text-violet-600 transition hover:text-violet-700 dark:text-violet-300 dark:hover:text-violet-200"
        >
          Full item analytics
          <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      </Card>

      {loading ? (
        <div className="flex justify-center py-20">
          <Spinner />
        </div>
      ) : loadError && !data ? (
        <Card>
          <ErrorState message={loadError} onRetry={load} />
        </Card>
      ) : data ? (
        <>
          <CategoryVisual
            categories={data.items?.by_category}
            items={data.items}
          />
          <ItemsPanel items={data.items} />
        </>
      ) : null}
    </div>
  );
}
