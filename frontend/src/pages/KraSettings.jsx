import { CalendarClock, FileCheck2, Settings2, Wand2 } from "lucide-react";
import { useState } from "react";
import DashboardLayout from "../components/DashboardLayout";
import { Badge, Card } from "../components/ui";

const STORAGE_KEY = "kra_auto_generation";
const FILINGS = ["VAT 3 return", "PAYE return", "Income tax instalment"];
const FREQUENCIES = ["On statutory due dates", "Daily", "Weekly"];

function Toggle({ checked, onChange, label }) {
  return (
    <button
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={onChange}
      className={`relative h-6 w-11 shrink-0 cursor-pointer rounded-full transition-colors duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-[#060a14] ${
        checked
          ? "bg-gradient-to-r from-indigo-600 to-violet-600 shadow-md shadow-indigo-600/30"
          : "bg-slate-200 hover:bg-slate-300 dark:bg-white/10 dark:hover:bg-white/15"
      }`}
    >
      <span
        className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform duration-200 ${
          checked ? "translate-x-[22px]" : "translate-x-0.5"
        }`}
      />
    </button>
  );
}

export default function KraSettings() {
  const [autoGen, setAutoGen] = useState(
    () => localStorage.getItem(STORAGE_KEY) === "true"
  );
  const [frequency, setFrequency] = useState(FREQUENCIES[0]);
  const [filings, setFilings] = useState(() => new Set(FILINGS));

  const toggleAutoGen = () => {
    setAutoGen((v) => {
      localStorage.setItem(STORAGE_KEY, String(!v));
      return !v;
    });
  };

  const toggleFiling = (name) =>
    setFilings((s) => {
      const next = new Set(s);
      next.has(name) ? next.delete(name) : next.add(name);
      return next;
    });

  return (
    <DashboardLayout nav={[]} title="KRA Settings">
      <div className="mx-auto max-w-3xl space-y-6">
        {/* Page header */}
        <div className="flex items-center gap-4">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-500 to-violet-600 text-white shadow-lg shadow-indigo-600/25">
            <Settings2 className="h-6 w-6" />
          </span>
          <div className="min-w-0">
            <h2 className="font-display text-xl font-bold sm:text-2xl">
              KRA settings
            </h2>
            <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
              Control how returns and filings are generated.
            </p>
          </div>
        </div>

        {/* Automation */}
        <Card className="overflow-hidden">
          <div className="flex items-center justify-between gap-3 border-b border-slate-200/80 bg-gradient-to-r from-indigo-500/[0.05] to-violet-500/[0.06] px-5 py-4 dark:border-white/5 dark:from-indigo-500/10 dark:to-violet-500/10">
            <h3 className="font-display font-semibold">Automation</h3>
            <Badge tone={autoGen ? "emerald" : "slate"}>
              {autoGen ? "Enabled" : "Disabled"}
            </Badge>
          </div>

          <div className="p-4 sm:p-5">
            <div className="flex items-start gap-3.5 rounded-xl border border-slate-200/80 p-4 transition-colors hover:border-indigo-300/60 hover:bg-indigo-50/40 dark:border-white/10 dark:hover:border-indigo-400/30 dark:hover:bg-indigo-500/[0.06]">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 text-white shadow-md shadow-indigo-600/25">
                <Wand2 className="h-5 w-5" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold">Auto generation</p>
                <p className="mt-0.5 text-sm leading-relaxed text-slate-500 dark:text-slate-400">
                  Automatically generate KRA returns and filings from recorded
                  transactions.
                </p>
              </div>
              <Toggle
                checked={autoGen}
                onChange={toggleAutoGen}
                label="Toggle auto generation"
              />
            </div>

            {autoGen && (
              <div className="mt-4 animate-fade-up space-y-4 rounded-xl border border-dashed border-indigo-300/60 bg-indigo-50/40 p-4 dark:border-indigo-400/25 dark:bg-indigo-500/[0.05]">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    <CalendarClock className="h-4 w-4" /> Frequency
                  </span>
                  <select
                    value={frequency}
                    onChange={(e) => setFrequency(e.target.value)}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium dark:border-white/10 dark:bg-white/5"
                  >
                    {FREQUENCIES.map((f) => (
                      <option key={f} value={f}>
                        {f}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    <FileCheck2 className="h-4 w-4" /> Filings to generate
                  </p>
                  <div className="mt-2.5 flex flex-wrap gap-2">
                    {FILINGS.map((name) => {
                      const on = filings.has(name);
                      return (
                        <button
                          key={name}
                          onClick={() => toggleFiling(name)}
                          className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition-all ${
                            on
                              ? "bg-gradient-to-r from-indigo-600 to-violet-600 text-white shadow-md shadow-indigo-600/25"
                              : "bg-white text-slate-500 ring-1 ring-slate-200 hover:bg-slate-50 hover:text-slate-700 dark:bg-white/5 dark:text-slate-400 dark:ring-white/10 dark:hover:bg-white/10"
                          }`}
                        >
                          {name}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </div>
        </Card>
      </div>
    </DashboardLayout>
  );
}
