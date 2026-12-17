import { FlaskConical, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import DashboardLayout from "../components/DashboardLayout";
import DateFilter from "../components/DateFilter";
import PageHero from "../components/PageHero";
import SampleReport, { SampleBanner } from "../components/SampleReport";
import {
  Button,
  Card,
  ErrorState,
  Spinner,
} from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { api } from "../lib/api";
import {
  KRA_FILTER_KEY,
  useDateRange,
  withRange,
} from "../lib/dateRange";
import { kraNav } from "../lib/kraNav";

const inputCls =
  "rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-4 focus:ring-indigo-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-200";

export default function KraSample() {
  const { user } = useAuth();
  const toast = useToast();
  const nav = kraNav(user);

  const { range, onRange } = useDateRange();
  const [target, setTarget] = useState("");
  const [data, setData] = useState(null);
  const [generatedAt, setGeneratedAt] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const seq = useRef(0);

  // Prefill the target from the saved sample settings — the backend
  // also falls back to it when no `target` param is sent.
  useEffect(() => {
    api("/branches/pos-defaults/")
      .then((d) =>
        setTarget(String(d?.settings?.sample?.target ?? 10000))
      )
      .catch(() => {});
  }, []);

  const generate = useCallback(
    async (r, t) => {
      const id = ++seq.current;
      setLoading(true);
      try {
        const params = withRange(r);
        if (t) params.set("target", t);
        const d = await api(`/kra/sample/?${params}`);
        if (id === seq.current) {
          setData(d);
          setGeneratedAt(new Date());
          setLoadError(null);
        }
      } catch (err) {
        if (id === seq.current) {
          setLoadError(err.message);
          toast.error(err.message);
        }
      } finally {
        if (id === seq.current) setLoading(false);
      }
    },
    [toast]
  );

  // Generate on mount and whenever the shared filter changes — an
  // empty target still works (backend uses the saved default).
  useEffect(() => {
    generate(range, target);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [range]);

  return (
    <DashboardLayout nav={nav} title="Sample report">
      <div className="mx-auto max-w-6xl">
        <PageHero
          icon={FlaskConical}
          title="Sample report"
          sub="A labelled sample — real records randomly picked until each category tallies to the target."
        />

        <SampleBanner />

        <Card className="mb-6 flex flex-wrap items-center gap-3 p-4">
          <DateFilter onChange={onRange} persistKey={KRA_FILTER_KEY} />
          <div className="ml-auto flex items-center gap-3">
            <label
              htmlFor="sample-target"
              className="flex items-center gap-2 text-xs font-semibold text-slate-500 dark:text-slate-400"
            >
              Target
              <input
                id="sample-target"
                type="number"
                min="1"
                step="0.01"
                value={target}
                onChange={(e) => setTarget(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") generate(range, target);
                }}
                className={`${inputCls} w-28 text-right`}
              />
              KES
            </label>
            <Button
              size="sm"
              loading={loading}
              onClick={() => generate(range, target)}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              {data ? "Regenerate" : "Generate"}
            </Button>
          </div>
        </Card>

        {loading && !data ? (
          <div className="flex justify-center py-16">
            <Spinner />
          </div>
        ) : loadError && !data ? (
          <Card>
            <ErrorState
              message={loadError}
              onRetry={() => generate(range, target)}
            />
          </Card>
        ) : (
          <>
            <SampleReport data={data} />
            {data && (
              <p className="mt-6 text-center text-[11px] text-slate-400">
                Generated{" "}
                {generatedAt?.toLocaleString("en-GB", {
                  day: "numeric",
                  month: "short",
                  hour: "2-digit",
                  minute: "2-digit",
                })}{" "}
                · tolerance ±{data.tolerance_pct}% · every regeneration
                picks a fresh random set
              </p>
            )}
          </>
        )}
      </div>
    </DashboardLayout>
  );
}
