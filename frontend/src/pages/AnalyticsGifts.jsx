import { useMemo, useState } from "react";
import {
  ArrowLeft,
  ChevronRight,
  Gift,
  PackageOpen,
  ReceiptText,
  Search,
  ShoppingBasket,
  UsersRound,
} from "lucide-react";
import { Link } from "react-router-dom";
import {
  AnalyticsShell,
  Empty,
  fmtNum,
  Panel,
  RawTable,
} from "../components/analytics";
import { Badge, StatCard } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { canAccessSection, roleBase } from "../lib/api";
import { receiptLabel } from "../lib/receiptNo";

const fmtDT = (v) =>
  new Date(v).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });

const lineQty = (r) =>
  (r.lines ?? []).reduce((a, l) => a + Number(l.qty), 0);
const linesText = (r) =>
  (r.lines ?? [])
    .map((l) => `${l.item_name} ×${fmtNum(l.qty)}`)
    .join(", ");

// Group the flat gift-receipt list by client — key is the client id,
// 0 for the rare gift issued with no client on record. Totals count
// live receipts only; cancelled vouchers stay listed (flagged) so the
// audit trail shows they were issued then voided.
function groupByClient(receipts) {
  const map = new Map();
  for (const r of receipts ?? []) {
    const key = r.client ?? 0;
    let g = map.get(key);
    if (!g) {
      g = {
        key,
        id: r.client,
        name: r.client_name || "No client recorded",
        phone: r.client_phone || "",
        receipts: [],
        cancelled: 0,
        qty: 0,
        total: 0,
      };
      map.set(key, g);
    }
    g.receipts.push(r);
    if (r.is_cancelled) g.cancelled += 1;
    else {
      g.total += Number(r.total);
      g.qty += lineQty(r);
    }
  }
  return [...map.values()].sort(
    (a, b) => b.total - a.total || a.name.localeCompare(b.name)
  );
}

// Same list grouped by gifted item — one row per (receipt, line) pair
// kept on the group so the item portal can show who it was given to.
function groupByItem(receipts) {
  const map = new Map();
  for (const r of receipts ?? []) {
    for (const l of r.lines ?? []) {
      const key = l.item ?? l.item_name;
      let g = map.get(key);
      if (!g) {
        g = {
          key,
          name: l.item_name,
          uom: l.unit_of_measure,
          rows: [],
          qty: 0,
          total: 0,
          receipts: new Set(),
          recipients: new Set(),
        };
        map.set(key, g);
      }
      g.rows.push({ receipt: r, line: l });
      if (!r.is_cancelled) {
        g.qty += Number(l.qty);
        g.total += Number(l.line_total);
      }
      g.receipts.add(r.id);
      g.recipients.add(r.client ?? 0);
    }
  }
  return [...map.values()].sort(
    (a, b) => b.total - a.total || a.name.localeCompare(b.name)
  );
}

function GiftStats({ receipts }) {
  const live = (receipts ?? []).filter((r) => !r.is_cancelled);
  const cancelled = (receipts ?? []).length - live.length;
  const value = live.reduce((a, r) => a + Number(r.total), 0);
  const qty = live.reduce((a, r) => a + lineQty(r), 0);
  const clients = new Set(live.map((r) => r.client ?? 0)).size;
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <StatCard
        icon={Gift}
        label="Gift value"
        value={fmtNum(value)}
        sub={
          cancelled
            ? `${cancelled} receipt${cancelled === 1 ? "" : "s"} cancelled`
            : "Value of gifts given"
        }
        tone="rose"
      />
      <StatCard
        icon={ReceiptText}
        label="Gift receipts"
        value={fmtNum(live.length)}
        sub="Issued in range"
        tone="violet"
      />
      <StatCard
        icon={UsersRound}
        label="Clients gifted"
        value={fmtNum(clients)}
        sub="Distinct recipients"
        tone="indigo"
      />
      <StatCard
        icon={ShoppingBasket}
        label="Items given"
        value={fmtNum(qty)}
        sub="Units handed out"
        tone="amber"
      />
    </div>
  );
}

function SearchBox({ value, onChange, placeholder }) {
  return (
    <span className="relative">
      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-40 rounded-lg border border-slate-200 bg-white py-1.5 pl-8 pr-3 text-xs font-medium shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-4 focus:ring-indigo-500/15 sm:w-52 dark:border-white/10 dark:bg-white/5 dark:text-slate-200"
      />
    </span>
  );
}

function BackLink({ onClick, children }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex items-center gap-1.5 text-xs font-bold text-indigo-600 underline-offset-2 hover:underline dark:text-indigo-400"
    >
      <ArrowLeft className="h-3.5 w-3.5" />
      {children}
    </button>
  );
}

function StatusBadge({ r }) {
  return (
    <Badge tone={r.is_cancelled ? "rose" : "emerald"}>
      {r.is_cancelled ? "Cancelled" : "Given"}
    </Badge>
  );
}

// Receipt-number cell — links into the accounts receipt page for roles
// that can open it, plain text otherwise.
function ReceiptCell({ r, base, canSee }) {
  const no = (
    <span className="font-mono text-xs font-semibold">
      {receiptLabel(r)}
    </span>
  );
  return canSee ? (
    <Link
      to={`${base}/accounts/receipts/${r.id}`}
      className="text-indigo-600 underline-offset-2 hover:underline dark:text-indigo-400"
    >
      {no}
    </Link>
  ) : (
    no
  );
}

// One client's portal — every gift receipt issued to them in range.
function ClientPortal({ group, onBack }) {
  const { user } = useAuth();
  const base = roleBase(user);
  const canSee = canAccessSection(user, "accounts");
  const live = group.receipts.filter((r) => !r.is_cancelled).length;
  return (
    <div className="space-y-4">
      <BackLink onClick={onBack}>All clients</BackLink>
      <Panel
        icon={UsersRound}
        title={group.name}
        sub={`${group.phone || "No phone recorded"} · ${live} gift receipt${
          live === 1 ? "" : "s"
        }${group.cancelled ? ` · ${group.cancelled} cancelled` : ""} · ${fmtNum(
          group.qty
        )} items · ${fmtNum(group.total)}`}
        tone="from-rose-500 to-pink-600"
      >
        <RawTable
          minWidth="56rem"
          empty="No gift receipts in this range."
          columns={[
            {
              key: "receipt_no",
              label: "Receipt",
              render: (r) => (
                <ReceiptCell r={r} base={base} canSee={canSee} />
              ),
            },
            {
              key: "created_at",
              label: "Date",
              render: (r) => (
                <span className="whitespace-nowrap text-slate-500 dark:text-slate-400">
                  {fmtDT(r.created_at)}
                </span>
              ),
            },
            { key: "branch_name", label: "Branch" },
            {
              key: "served_by_name",
              label: "Served by",
              render: (r) => r.served_by_name || "—",
            },
            {
              key: "items",
              label: "Items",
              render: (r) => (
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  {linesText(r)}
                </span>
              ),
            },
            {
              key: "status",
              label: "Status",
              render: (r) => <StatusBadge r={r} />,
            },
            {
              key: "total",
              label: "Value",
              right: true,
              className: "text-rose-600 dark:text-rose-400",
              render: (r) => fmtNum(r.total),
            },
          ]}
          rows={group.receipts.map((r) => ({ ...r, _key: r.id }))}
        />
      </Panel>
    </div>
  );
}

// One item's portal — every receipt line that sent it out, i.e. who it
// was given to.
function ItemPortal({ group, onBack }) {
  const { user } = useAuth();
  const base = roleBase(user);
  const canSee = canAccessSection(user, "accounts");
  const rows = group.rows.map(({ receipt: r, line: l }) => ({
    ...r,
    _key: `${r.id}-${l.id}`,
    line_qty: l.qty,
    line_total: l.line_total,
  }));
  return (
    <div className="space-y-4">
      <BackLink onClick={onBack}>All items</BackLink>
      <Panel
        icon={PackageOpen}
        title={group.name}
        sub={`${group.uom} · ${group.recipients.size} recipient${
          group.recipients.size === 1 ? "" : "s"
        } · ${group.receipts.size} receipt${
          group.receipts.size === 1 ? "" : "s"
        } · ${fmtNum(group.qty)} units · ${fmtNum(group.total)}`}
        tone="from-violet-500 to-purple-600"
      >
        <RawTable
          minWidth="60rem"
          empty="Nobody received this item in this range."
          columns={[
            {
              key: "created_at",
              label: "Date",
              render: (r) => (
                <span className="whitespace-nowrap text-slate-500 dark:text-slate-400">
                  {fmtDT(r.created_at)}
                </span>
              ),
            },
            {
              key: "client_name",
              label: "Given to",
              render: (r) => (
                <>
                  <p className="font-semibold">
                    {r.client_name || "No client recorded"}
                  </p>
                  <p className="text-xs text-slate-400">
                    {r.client_phone || "—"}
                  </p>
                </>
              ),
            },
            {
              key: "receipt_no",
              label: "Receipt",
              render: (r) => (
                <ReceiptCell r={r} base={base} canSee={canSee} />
              ),
            },
            { key: "branch_name", label: "Branch" },
            {
              key: "served_by_name",
              label: "Served by",
              render: (r) => r.served_by_name || "—",
            },
            {
              key: "line_qty",
              label: "Qty",
              right: true,
              render: (r) => fmtNum(r.line_qty),
            },
            {
              key: "status",
              label: "Status",
              render: (r) => <StatusBadge r={r} />,
            },
            {
              key: "line_total",
              label: "Value",
              right: true,
              className: "text-rose-600 dark:text-rose-400",
              render: (r) => fmtNum(r.line_total),
            },
          ]}
          rows={rows}
        />
      </Panel>
    </div>
  );
}

// The Clients tab (the page default): everyone who received a gift in
// range — tap a row for that client's portal.
function GiftClients({ receipts }) {
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(null);
  const groups = useMemo(() => groupByClient(receipts), [receipts]);
  const group = sel == null ? null : groups.find((g) => g.key === sel);
  if (group)
    return <ClientPortal group={group} onBack={() => setSel(null)} />;
  const needle = q.trim().toLowerCase();
  const filtered = needle
    ? groups.filter((g) =>
        `${g.name} ${g.phone}`.toLowerCase().includes(needle)
      )
    : groups;
  return (
    <Panel
      icon={UsersRound}
      title="Clients gifted"
      sub={`${groups.length} recipient${
        groups.length === 1 ? "" : "s"
      } in range — tap one for their gift receipts`}
      tone="from-rose-500 to-pink-600"
      right={
        <SearchBox value={q} onChange={setQ} placeholder="Search clients" />
      }
    >
      {filtered.length === 0 ? (
        <Empty
          text={
            needle
              ? "No clients match that search."
              : "No gifts issued in this range."
          }
        />
      ) : (
        <div className="max-h-[calc(100dvh-16rem)] divide-y divide-slate-100 overflow-auto scroll-slim dark:divide-white/5">
          {filtered.map((g) => (
            <button
              key={g.key}
              type="button"
              onClick={() => setSel(g.key)}
              className="flex w-full items-center gap-3 px-5 py-3.5 text-left transition-colors hover:bg-slate-50 dark:hover:bg-white/5"
            >
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-rose-500 to-pink-600 font-display text-xs font-bold text-white">
                {g.name.slice(0, 2).toUpperCase()}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold">
                  {g.name}
                </span>
                <span className="block truncate text-xs text-slate-400">
                  {g.phone || "No phone recorded"} · {g.receipts.length}{" "}
                  receipt{g.receipts.length === 1 ? "" : "s"}
                  {g.cancelled ? ` · ${g.cancelled} cancelled` : ""}
                </span>
              </span>
              <span className="shrink-0 text-right">
                <span className="block font-bold tabular-nums">
                  {fmtNum(g.total)}
                </span>
                <span className="block text-xs text-slate-400">
                  {fmtNum(g.qty)} items
                </span>
              </span>
              <ChevronRight className="h-4 w-4 shrink-0 text-slate-300 dark:text-slate-600" />
            </button>
          ))}
        </div>
      )}
    </Panel>
  );
}

// The Items tab: everything given out as a gift — tap a row for the
// item's portal showing who it was given to.
function GiftItems({ receipts }) {
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(null);
  const groups = useMemo(() => groupByItem(receipts), [receipts]);
  const group = sel == null ? null : groups.find((g) => g.key === sel);
  if (group)
    return <ItemPortal group={group} onBack={() => setSel(null)} />;
  const needle = q.trim().toLowerCase();
  const filtered = needle
    ? groups.filter((g) => g.name.toLowerCase().includes(needle))
    : groups;
  return (
    <Panel
      icon={PackageOpen}
      title="Gifted items"
      sub={`${groups.length} item${
        groups.length === 1 ? "" : "s"
      } given out in range — tap one for its recipients`}
      tone="from-violet-500 to-purple-600"
      right={
        <SearchBox value={q} onChange={setQ} placeholder="Search items" />
      }
    >
      {filtered.length === 0 ? (
        <Empty
          text={
            needle
              ? "No items match that search."
              : "No items gifted in this range."
          }
        />
      ) : (
        <div className="max-h-[calc(100dvh-16rem)] divide-y divide-slate-100 overflow-auto scroll-slim dark:divide-white/5">
          {filtered.map((g) => (
            <button
              key={g.key}
              type="button"
              onClick={() => setSel(g.key)}
              className="flex w-full items-center gap-3 px-5 py-3.5 text-left transition-colors hover:bg-slate-50 dark:hover:bg-white/5"
            >
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-violet-500 to-purple-600 text-white">
                <PackageOpen className="h-4 w-4" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold">
                  {g.name}
                </span>
                <span className="block truncate text-xs text-slate-400">
                  {g.uom} · {g.recipients.size} recipient
                  {g.recipients.size === 1 ? "" : "s"} ·{" "}
                  {g.receipts.size} receipt
                  {g.receipts.size === 1 ? "" : "s"}
                </span>
              </span>
              <span className="shrink-0 text-right">
                <span className="block font-bold tabular-nums">
                  {fmtNum(g.total)}
                </span>
                <span className="block text-xs text-slate-400">
                  ×{fmtNum(g.qty)}
                </span>
              </span>
              <ChevronRight className="h-4 w-4 shrink-0 text-slate-300 dark:text-slate-600" />
            </button>
          ))}
        </div>
      )}
    </Panel>
  );
}

const GIFT_TABS = [
  { key: "clients", label: "Clients", icon: UsersRound },
  { key: "items", label: "Items", icon: PackageOpen },
];

export default function AnalyticsGifts() {
  const { user } = useAuth();
  const selfOnly = user?.role === "BRANCH_EMPLOYEE";
  return (
    <AnalyticsShell
      icon={Gift}
      title="Gifts"
      blurb={
        selfOnly
          ? "Gift receipts you've served — who received them and what went out."
          : "Gift vouchers issued in the period — who received them and which items went out."
      }
      tone="from-rose-500 to-pink-600 shadow-rose-600/25"
      endpoint="/analytics/gifts/"
      tabs={GIFT_TABS}
      statusFilter={false}
      renderTab={(tab, d) => (
        <>
          <GiftStats receipts={d.receipts} />
          {d.kinds && !d.kinds.includes("GIFT") ? (
            <Panel
              icon={Gift}
              title="Gifts"
              sub="Gift receipts"
              tone="from-rose-500 to-pink-600"
            >
              <Empty text="Gift receipts are switched off in the POS settings for this scope." />
            </Panel>
          ) : tab === "items" ? (
            <GiftItems receipts={d.receipts} />
          ) : (
            <GiftClients receipts={d.receipts} />
          )}
        </>
      )}
    />
  );
}
