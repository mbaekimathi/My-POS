import { Badge, Card } from "./ui";

const fmt = (v) =>
  Number(v ?? 0).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const fmtWhen = (at) =>
  at && at.includes("T")
    ? new Date(at).toLocaleString("en-GB", {
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      })
    : at || "—";

/** Per-category sample tables — each `data.categories` card shows the
 *  picked rows and how close the tally landed to the target. `keys`
 *  optionally limits which categories render. */
export default function SampleReport({ data, keys = null, onRowClick }) {
  const categories = (data?.categories ?? []).filter(
    (c) => !keys || keys.includes(c.key)
  );
  return (
    <div className="space-y-6">
      {categories.map((c) => (
          <Card key={c.key} className="overflow-hidden p-0">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 bg-gradient-to-r from-indigo-500/[0.05] to-violet-500/[0.06] px-5 py-3.5 dark:border-white/5 dark:from-indigo-500/10 dark:to-violet-500/10">
              <h3 className="font-display font-semibold">{c.label}</h3>
              <div className="flex items-center gap-2">
                <Badge tone="slate">
                  {c.count} record{c.count === 1 ? "" : "s"}
                </Badge>
              </div>
            </div>
            {c.rows.length === 0 ? (
              <p className="px-5 py-8 text-center text-sm text-slate-400">
                No records found in this range.
              </p>
            ) : (
              <div className="overflow-x-auto scroll-slim">
                <table className="w-full min-w-[56rem] text-sm">
                  <thead>
                    <tr className="border-b border-slate-200/80 bg-slate-50/60 text-left text-[10px] font-bold uppercase tracking-wide text-slate-400 dark:border-white/5 dark:bg-white/[0.02]">
                      <th className="px-5 py-3">When</th>
                      <th className="px-4 py-3">Ref</th>
                      <th className="px-4 py-3">Party</th>
                      <th className="px-4 py-3">Detail</th>
                      <th className="px-4 py-3">Branch</th>
                      <th className="px-5 py-3 text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                    {c.rows.map((r, i) => (
                      <tr
                        key={`${r.ref}-${i}`}
                        onClick={
                          onRowClick && r.id ? () => onRowClick(r) : undefined
                        }
                        className={`transition-colors hover:bg-indigo-50/60 dark:hover:bg-indigo-500/5 ${
                          onRowClick && r.id ? "cursor-pointer" : ""
                        }`}
                      >
                        <td className="px-5 py-2.5 text-xs text-slate-500">
                          {fmtWhen(r.at)}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-xs font-semibold">
                          {r.ref}
                        </td>
                        <td className="px-4 py-2.5 font-medium">
                          {r.party}
                        </td>
                        <td className="px-4 py-2.5 text-xs text-slate-500">
                          {r.detail}
                        </td>
                        <td className="px-4 py-2.5 text-xs text-slate-500">
                          {r.branch}
                        </td>
                        <td className="px-5 py-2.5 text-right font-semibold tabular-nums">
                          {fmt(r.amount)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t-2 border-slate-200 bg-slate-50/60 text-xs font-bold dark:border-white/10 dark:bg-white/[0.02]">
                      <td className="px-5 py-3" colSpan={5}>
                        Total
                      </td>
                      <td className="px-5 py-3 text-right tabular-nums">
                        {fmt(c.achieved)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </Card>
      ))}
    </div>
  );
}
