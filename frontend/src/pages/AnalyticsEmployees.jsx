import { Table2, UsersRound } from "lucide-react";
import {
  AnalyticsShell,
  CLS_COLLECTED,
  fmtNum,
  Panel,
  RawTable,
} from "../components/analytics";
import { useAuth } from "../context/AuthContext";

function EmployeesVisual({ employees, selfOnly }) {
  const maxEmp = Math.max(...employees.map((e) => Number(e.total)), 0);
  return (
    <Panel
      icon={UsersRound}
      title={selfOnly ? "Your performance" : "Employee performance"}
      sub="Receipts served per employee"
      tone="from-indigo-600 to-violet-600"
    >
      <RawTable
        minWidth="50rem"
        empty="No employee activity in this range."
        columns={[
          {
            key: "rank",
            label: "#",
            render: (r, i) => (
              <span className="text-slate-400 tabular-nums">{i + 1}</span>
            ),
          },
          {
            key: "name",
            label: "Employee",
            className: "font-semibold",
          },
          {
            key: "receipts",
            label: "Receipts",
            right: true,
            render: (r) => (
              <span className="text-slate-500 dark:text-slate-400">
                {fmtNum(r.receipts)}
              </span>
            ),
          },
          {
            key: "items_qty",
            label: "Items",
            right: true,
            render: (r) => (
              <span className="text-slate-500 dark:text-slate-400">
                {fmtNum(r.items_qty)}
              </span>
            ),
          },
          {
            key: "total",
            label: "Sales value",
            right: true,
            render: (r) => fmtNum(r.total),
          },
          {
            key: "collected",
            label: "Collected",
            right: true,
            render: (r) => (
              <span className="text-emerald-600 dark:text-emerald-400">
                {fmtNum(r.collected)}
              </span>
            ),
          },
          {
            key: "avg_basket",
            label: "Avg. basket",
            right: true,
            render: (r) => (
              <span className="text-slate-500 dark:text-slate-400">
                {fmtNum(r.avg_basket)}
              </span>
            ),
          },
          {
            key: "share",
            label: "Share",
            render: (r) => (
              <div className="h-2 w-56 overflow-hidden rounded-full bg-slate-100 dark:bg-white/5">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-violet-500"
                  style={{
                    width: `${
                      maxEmp > 0 ? (Number(r.total) / maxEmp) * 100 : 0
                    }%`,
                  }}
                />
              </div>
            ),
          },
        ]}
        rows={employees.map((e) => ({ ...e, _key: e.id ?? "none" }))}
      />
    </Panel>
  );
}

function EmployeesRaw({ employees, selfOnly }) {
  const totalValue = employees.reduce(
    (sum, e) => sum + Number(e.total),
    0
  );
  return (
    <Panel
      icon={Table2}
      title={selfOnly ? "Your performance" : "Employee performance"}
      sub="Receipts served per employee"
      tone="from-indigo-600 to-violet-600"
    >
      <RawTable
        minWidth="50rem"
        empty="No employee activity in this range."
        columns={[
          { key: "rank", label: "#", render: (r, i) => i + 1 },
          { key: "name", label: "Employee", className: "font-semibold" },
          {
            key: "receipts",
            label: "Receipts",
            right: true,
            render: (r) => fmtNum(r.receipts),
          },
          {
            key: "items_qty",
            label: "Items",
            right: true,
            render: (r) => fmtNum(r.items_qty),
          },
          {
            key: "total",
            label: "Sales value",
            right: true,
            render: (r) => fmtNum(r.total),
          },
          {
            key: "collected",
            label: "Collected",
            right: true,
            className: CLS_COLLECTED,
            render: (r) => fmtNum(r.collected),
          },
          {
            key: "avg_basket",
            label: "Avg. basket",
            right: true,
            render: (r) => fmtNum(r.avg_basket),
          },
          {
            key: "share",
            label: "Share",
            right: true,
            render: (r) =>
              `${
                totalValue > 0
                  ? ((Number(r.total) / totalValue) * 100).toFixed(1)
                  : "0.0"
              }%`,
          },
        ]}
        rows={employees.map((e) => ({ ...e, _key: e.id ?? "none" }))}
      />
    </Panel>
  );
}

export default function AnalyticsEmployees() {
  const { user } = useAuth();
  const selfOnly = user?.role === "BRANCH_EMPLOYEE";
  return (
    <AnalyticsShell
      icon={UsersRound}
      title={selfOnly ? "Your Performance" : "Employee Performance"}
      blurb={
        selfOnly
          ? "Receipts, items and collections on sales you've served."
          : "Receipts served, items sold and money collected per employee."
      }
      visual={(d) => (
        <EmployeesVisual employees={d.employees ?? []} selfOnly={selfOnly} />
      )}
      raw={(d) => (
        <EmployeesRaw employees={d.employees ?? []} selfOnly={selfOnly} />
      )}
    />
  );
}
