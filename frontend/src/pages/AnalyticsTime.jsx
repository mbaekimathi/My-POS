import { CalendarDays, Table2, Timer } from "lucide-react";
import {
  AnalyticsShell,
  ColChart,
  Empty,
  fmtNum,
  Heatmap,
  Panel,
  RawTable,
  WEEKDAYS,
} from "../components/analytics";
import { useAuth } from "../context/AuthContext";

const hourLabel = (h) => `${String(h).padStart(2, "0")}:00`;

function TimeVisual({ time }) {
  if (!time) return null;
  return (
    <>
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel
          icon={CalendarDays}
          title="By day of week"
          sub="Receipt value per weekday"
          tone="from-indigo-600 to-violet-600"
        >
          <ColChart
            data={(time?.weekdays ?? []).map((d) => ({
              label: WEEKDAYS[d.weekday],
              title: `${WEEKDAYS[d.weekday]} · ${d.receipts} receipts`,
              value: d.total,
            }))}
            tone="from-violet-500 to-purple-500"
          />
        </Panel>

        <Panel
          icon={Timer}
          title="By hour of day"
          sub="Receipt value per hour"
          tone="from-indigo-600 to-violet-600"
        >
          <ColChart
            data={(time?.hours ?? []).map((d) => ({
              label: String(d.hour).padStart(2, "0"),
              title: `${hourLabel(d.hour)} · ${d.receipts} receipts`,
              value: d.total,
            }))}
          />
        </Panel>
      </div>

      <Panel
        icon={Timer}
        title="Trading heatmap"
        sub="Receipt value by weekday × hour"
        tone="from-violet-500 to-purple-600"
      >
        {time ? (
          <Heatmap matrix={time.matrix} />
        ) : (
          <Empty text="No activity in this range." />
        )}
      </Panel>
    </>
  );
}

function TimeRaw({ time }) {
  if (!time) return null;
  return (
    <>
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel
          icon={Table2}
          title="By day of week"
          sub="Receipt value per weekday"
          tone="from-indigo-600 to-violet-600"
        >
          <RawTable
            minWidth="20rem"
            columns={[
              { key: "day", label: "Weekday" },
              {
                key: "receipts",
                label: "Receipts",
                right: true,
                render: (r) => fmtNum(r.receipts),
              },
              {
                key: "total",
                label: "Value",
                right: true,
                render: (r) => fmtNum(r.total),
              },
            ]}
            rows={(time?.weekdays ?? []).map((d) => ({
              _key: d.weekday,
              day: WEEKDAYS[d.weekday],
              receipts: d.receipts,
              total: d.total,
            }))}
          />
        </Panel>

        <Panel
          icon={Table2}
          title="By hour of day"
          sub="Receipt value per hour"
          tone="from-indigo-600 to-violet-600"
        >
          <RawTable
            minWidth="20rem"
            columns={[
              { key: "hour", label: "Hour" },
              {
                key: "receipts",
                label: "Receipts",
                right: true,
                render: (r) => fmtNum(r.receipts),
              },
              {
                key: "total",
                label: "Value",
                right: true,
                render: (r) => fmtNum(r.total),
              },
            ]}
            rows={(time?.hours ?? []).map((d) => ({
              _key: d.hour,
              hour: hourLabel(d.hour),
              receipts: d.receipts,
              total: d.total,
            }))}
          />
        </Panel>
      </div>

      <Panel
        icon={Table2}
        title="Trading heatmap"
        sub="Receipt value by weekday × hour"
        tone="from-violet-500 to-purple-600"
      >
        <RawTable
          minWidth="60rem"
          empty="No activity in this range."
          columns={[
            { key: "day", label: "Day" },
            ...Array.from({ length: 24 }, (_, h) => ({
              key: `h${h}`,
              label: String(h).padStart(2, "0"),
              right: true,
              render: (r) => (
                <span
                  className={
                    Number(r[`h${h}`])
                      ? ""
                      : "text-slate-300 dark:text-slate-600"
                  }
                >
                  {fmtNum(r[`h${h}`])}
                </span>
              ),
            })),
          ]}
          rows={(time?.matrix ?? []).map((row, w) => ({
            _key: w,
            day: WEEKDAYS[w],
            ...Object.fromEntries(row.map((v, h) => [`h${h}`, v])),
          }))}
        />
      </Panel>
    </>
  );
}

export default function AnalyticsTime() {
  const { user } = useAuth();
  const selfOnly = user?.role === "BRANCH_EMPLOYEE";
  return (
    <AnalyticsShell
      icon={Timer}
      title="Day & Time Analytics"
      blurb={
        selfOnly
          ? "When the receipts you've served were issued."
          : "Trading performance by weekday and hour of day."
      }
      tone="from-amber-500 to-orange-600 shadow-amber-600/25"
      visual={(d) => <TimeVisual time={d.time} />}
      raw={(d) => <TimeRaw time={d.time} />}
    />
  );
}
