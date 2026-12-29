import {
  CalendarDays,
  ChevronRight,
  FileText,
  Gift,
  Globe,
  HandCoins,
  Lock,
  Mail,
  MapPin,
  Phone,
  Printer,
  ReceiptText,
  ShieldCheck,
  ShoppingBag,
  Wallet,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api } from "../lib/api";
import { FullPageLoader } from "../components/ui";

// Public client account — opened from the {portal} link in checkout
// texts. The URL token is the credential; everything rendered comes
// from the client's own sales only.

const KIND_META = {
  SALE: { label: "Receipt", chip: "bg-emerald-500/15 text-emerald-300 ring-emerald-400/30", icon: ReceiptText },
  CREDIT: { label: "Credit", chip: "bg-amber-500/15 text-amber-300 ring-amber-400/30", icon: HandCoins },
  QUOTATION: { label: "Quotation", chip: "bg-sky-500/15 text-sky-300 ring-sky-400/30", icon: FileText },
  GIFT: { label: "Gift", chip: "bg-violet-500/15 text-violet-300 ring-violet-400/30", icon: Gift },
};

const KIND_BADGE = {
  SALE: "bg-emerald-100 text-emerald-700 ring-emerald-600/20",
  CREDIT: "bg-amber-100 text-amber-700 ring-amber-600/20",
  QUOTATION: "bg-sky-100 text-sky-700 ring-sky-600/20",
  GIFT: "bg-violet-100 text-violet-700 ring-violet-600/20",
};

const STATUS_BADGE = {
  CONFIRMED: "bg-emerald-100 text-emerald-700 ring-emerald-600/20",
  PARTIAL: "bg-amber-100 text-amber-700 ring-amber-600/20",
  PENDING: "bg-slate-100 text-slate-600 ring-slate-500/15",
};

const money = (v) =>
  Number(v ?? 0).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
const qty = (v) => Number(v ?? 0).toLocaleString("en-US", { maximumFractionDigits: 6 });
const fmtDate = (iso) =>
  new Date(iso).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
const fmtDateTime = (iso) =>
  `${fmtDate(iso)} · ${new Date(iso).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
  })}`;

function Chip({ className, children }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset ${className}`}
    >
      {children}
    </span>
  );
}

function PaymentBadge({ doc }) {
  if (doc.cancelled)
    return <Chip className="bg-rose-100 text-rose-700 ring-rose-600/20">Cancelled</Chip>;
  if (doc.kind === "QUOTATION")
    return <Chip className="bg-sky-100 text-sky-700 ring-sky-600/20">Open quote</Chip>;
  return (
    <Chip className={STATUS_BADGE[doc.payment_status] ?? STATUS_BADGE.PENDING}>
      {doc.payment_status === "CONFIRMED"
        ? "Paid"
        : doc.payment_status === "PARTIAL"
          ? "Part paid"
          : "Unpaid"}
    </Chip>
  );
}

/* ---------- one itemised document (receipt / quotation / credit / gift) ---------- */

function DocCard({ doc, title }) {
  const meta = KIND_META[doc.kind] ?? KIND_META.SALE;
  const Icon = meta.icon;
  return (
    <section className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-xl shadow-indigo-950/[0.06]">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 bg-gradient-to-r from-slate-50 to-indigo-50/60 px-5 py-4 sm:px-7">
        <div className="flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-600 to-violet-600 text-white shadow-md shadow-indigo-600/30">
            <Icon className="h-5 w-5" />
          </span>
          <div>
            <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-indigo-500">
              {title ?? meta.label}
            </p>
            <p className="font-display text-lg font-bold tracking-tight text-slate-900">
              {doc.receipt_no}
            </p>
          </div>
        </div>
        <div className="flex flex-col items-end gap-1.5">
          <div className="flex items-center gap-2">
            <Chip className={KIND_BADGE[doc.kind]}>{meta.label}</Chip>
            <PaymentBadge doc={doc} />
          </div>
          <p className="text-xs text-slate-500">
            {fmtDateTime(doc.created_at)}
            {doc.branch ? ` · ${doc.branch}` : ""}
          </p>
        </div>
      </div>

      {doc.cancelled && (
        <p className="border-b border-rose-100 bg-rose-50 px-5 py-2 text-xs font-semibold text-rose-600 sm:px-7">
          This document was cancelled — amounts below are for reference only.
        </p>
      )}

      <div className="overflow-x-auto">
        <table className="w-full min-w-[480px] text-sm">
          <thead>
            <tr className="text-left text-[11px] uppercase tracking-wider text-slate-400">
              <th className="px-5 pb-2 pt-4 font-semibold sm:px-7">Item</th>
              <th className="px-3 pb-2 pt-4 text-right font-semibold">Qty</th>
              <th className="px-3 pb-2 pt-4 text-right font-semibold">Price</th>
              <th className="px-5 pb-2 pt-4 text-right font-semibold sm:px-7">Amount</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {(doc.lines ?? []).map((l, i) => (
              <tr key={i} className="text-slate-700">
                <td className="px-5 py-2.5 sm:px-7">
                  <p className="font-medium text-slate-800">{l.item_name}</p>
                  {(l.serials ?? []).length > 0 && (
                    <p className="text-xs text-slate-400">
                      Serial: {l.serials.join(", ")}
                    </p>
                  )}
                </td>
                <td className="px-3 py-2.5 text-right tabular-nums text-slate-500">
                  {qty(l.qty)} {l.unit_of_measure}
                </td>
                <td className="px-3 py-2.5 text-right tabular-nums text-slate-500">
                  {money(l.unit_price)}
                </td>
                <td className="px-5 py-2.5 text-right font-semibold tabular-nums text-slate-800 sm:px-7">
                  {money(l.line_total)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="grid gap-4 border-t border-slate-100 px-5 py-5 sm:grid-cols-2 sm:px-7">
        <div>
          {(doc.payments ?? []).length > 0 && (
            <>
              <p className="mb-2 text-[11px] font-bold uppercase tracking-[0.18em] text-slate-400">
                Payments
              </p>
              <ul className="space-y-1.5 text-sm">
                {doc.payments.map((p, i) => (
                  <li key={i} className="flex items-baseline justify-between gap-3">
                    <span className="text-slate-600">
                      {p.mode}
                      {p.mpesa_code ? (
                        <span className="ml-1.5 text-xs text-slate-400">({p.mpesa_code})</span>
                      ) : null}
                    </span>
                    <span className="tabular-nums font-medium text-slate-800">
                      {money(p.amount)}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
          {doc.delivery && (
            <p className="mt-3 flex items-center gap-1.5 text-xs text-slate-500">
              <MapPin className="h-3.5 w-3.5" />
              {doc.delivery.status} — {doc.delivery.address}
            </p>
          )}
          {doc.served_by && (
            <p className="mt-3 text-xs text-slate-400">Served by {doc.served_by}</p>
          )}
        </div>
        <dl className="space-y-1.5 text-sm">
          {doc.tax_applied && doc.tax_amount && (
            <div className="flex justify-between text-slate-500">
              <dt>VAT ({doc.tax_rate}%, included)</dt>
              <dd className="tabular-nums">{money(doc.tax_amount)}</dd>
            </div>
          )}
          <div className="flex justify-between font-semibold text-slate-900">
            <dt>Total</dt>
            <dd className="tabular-nums">KES {money(doc.total)}</dd>
          </div>
          <div className="flex justify-between text-slate-500">
            <dt>Paid</dt>
            <dd className="tabular-nums">KES {money(doc.paid)}</dd>
          </div>
          <div className="flex justify-between border-t border-dashed border-slate-200 pt-2 font-display text-base font-bold">
            <dt className="text-slate-700">Balance</dt>
            <dd
              className={`tabular-nums ${
                Number(doc.balance) > 0 ? "text-amber-600" : "text-emerald-600"
              }`}
            >
              KES {money(doc.balance)}
            </dd>
          </div>
        </dl>
      </div>

      {doc.kind === "SALE" && !doc.cancelled && (
        <div className="border-t border-slate-100 px-5 py-3 sm:px-7">
          <button
            onClick={() => window.print()}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-600 transition-colors hover:border-indigo-300 hover:text-indigo-600"
          >
            <Printer className="h-3.5 w-3.5" />
            Print receipt
          </button>
        </div>
      )}
    </section>
  );
}

/* ---------- credit statement ---------- */

function CreditSection({ credits, focusId }) {
  const live = credits.filter((c) => !c.cancelled);
  const outstanding = live.reduce((s, c) => s + Number(c.balance), 0);
  return (
    <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-amber-100 text-amber-600">
            <HandCoins className="h-5 w-5" />
          </span>
          <div>
            <h2 className="font-display text-lg font-bold tracking-tight text-slate-900">
              Credit statement
            </h2>
            <p className="text-xs text-slate-500">
              {live.length} credit {live.length === 1 ? "receipt" : "receipts"} on account
            </p>
          </div>
        </div>
        <div className="rounded-2xl bg-amber-50 px-4 py-2 text-right ring-1 ring-amber-200/60">
          <p className="text-[10px] font-bold uppercase tracking-widest text-amber-600">
            Outstanding
          </p>
          <p className="font-display text-xl font-bold tabular-nums text-amber-700">
            KES {money(outstanding)}
          </p>
        </div>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[560px] text-sm">
          <thead>
            <tr className="border-b border-slate-100 text-left text-[11px] uppercase tracking-wider text-slate-400">
              <th className="py-2 pr-3 font-semibold">Receipt</th>
              <th className="px-3 py-2 font-semibold">Date</th>
              <th className="px-3 py-2 font-semibold">Branch</th>
              <th className="px-3 py-2 text-right font-semibold">Total</th>
              <th className="px-3 py-2 text-right font-semibold">Paid</th>
              <th className="py-2 pl-3 text-right font-semibold">Balance</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {credits.map((c) => (
              <tr
                key={c.id}
                className={
                  c.id === focusId
                    ? "bg-indigo-50/70 text-slate-700"
                    : c.cancelled
                      ? "text-slate-400 line-through"
                      : "text-slate-700"
                }
              >
                <td className="py-2.5 pr-3 font-medium text-slate-800">
                  {c.receipt_no}
                  {c.id === focusId && (
                    <span className="ml-2 rounded-full bg-indigo-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-indigo-600 no-underline">
                      This one
                    </span>
                  )}
                </td>
                <td className="px-3 py-2.5 text-slate-500">{fmtDate(c.created_at)}</td>
                <td className="px-3 py-2.5 text-slate-500">{c.branch}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{money(c.total)}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{money(c.paid)}</td>
                <td className="py-2.5 pl-3 text-right font-semibold tabular-nums">
                  {money(c.balance)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/* ---------- recent activity ---------- */

function ActivityTable({ rows, token }) {
  return (
    <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
      <div className="mb-4 flex items-center gap-3">
        <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-indigo-100 text-indigo-600">
          <CalendarDays className="h-5 w-5" />
        </span>
        <div>
          <h2 className="font-display text-lg font-bold tracking-tight text-slate-900">
            Recent activity
          </h2>
          <p className="text-xs text-slate-500">
            Your latest transactions — tap a receipt or quotation to view it.
          </p>
        </div>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[560px] text-sm">
          <thead>
            <tr className="border-b border-slate-100 text-left text-[11px] uppercase tracking-wider text-slate-400">
              <th className="py-2 pr-3 font-semibold">Date</th>
              <th className="px-3 py-2 font-semibold">Reference</th>
              <th className="px-3 py-2 font-semibold">Type</th>
              <th className="px-3 py-2 text-right font-semibold">Amount</th>
              <th className="px-3 py-2 text-right font-semibold">Balance</th>
              <th className="py-2 pl-3 text-right font-semibold">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((r) => {
              const meta = KIND_META[r.kind] ?? KIND_META.SALE;
              const openable = r.kind === "SALE" || r.kind === "QUOTATION";
              return (
                <tr
                  key={r.id}
                  className={`text-slate-700 transition-colors ${
                    r.cancelled ? "opacity-50" : ""
                  } ${openable ? "hover:bg-indigo-50/50" : ""}`}
                >
                  <td className="whitespace-nowrap py-2.5 pr-3 text-slate-500">
                    {fmtDate(r.created_at)}
                  </td>
                  <td className="px-3 py-2.5 font-medium">
                    {openable ? (
                      <Link
                        to={`/portal/${token}/doc/${r.id}`}
                        className="group inline-flex items-center gap-1 text-indigo-600 hover:text-indigo-800"
                      >
                        {r.receipt_no}
                        <ChevronRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
                      </Link>
                    ) : (
                      <span className="text-slate-800">{r.receipt_no}</span>
                    )}
                  </td>
                  <td className="px-3 py-2.5">
                    <Chip className={KIND_BADGE[r.kind]}>{meta.label}</Chip>
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{money(r.total)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">
                    {Number(r.balance) > 0 ? money(r.balance) : "—"}
                  </td>
                  <td className="py-2.5 pl-3 text-right">
                    <PaymentBadge doc={r} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/* ---------- page ---------- */

export default function ClientPortal() {
  const { token, docId } = useParams();
  const [state, setState] = useState({ data: null, error: null });
  const docRef = useRef(null);

  useEffect(() => {
    let on = true;
    setState({ data: null, error: null });
    api(`/portal/${token}/${docId ? `?doc=${docId}` : ""}`, { auth: false })
      .then((d) => on && setState({ data: d, error: null }))
      .catch((e) =>
        on &&
        setState({
          data: null,
          error:
            e.status === 404
              ? "This link is invalid or has expired. Please ask the shop for a fresh one."
              : e.data?.detail ?? e.message,
        })
      );
    return () => {
      on = false;
    };
  }, [token, docId]);

  const data = state.data;

  useEffect(() => {
    const company = data?.company?.name;
    document.title = company
      ? `${company} — Client portal`
      : "Client portal";
    return () => {
      document.title = "My Accountant";
    };
  }, [data]);

  useEffect(() => {
    if (data?.focus && docRef.current) {
      docRef.current.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [data]);

  if (state.error) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-gradient-to-br from-slate-100 via-indigo-50 to-slate-100 p-4">
        <div className="w-full max-w-sm rounded-3xl border border-slate-200 bg-white p-8 text-center shadow-xl">
          <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-rose-100 text-rose-500">
            <Lock className="h-6 w-6" />
          </span>
          <h1 className="mt-4 font-display text-lg font-bold text-slate-900">
            Link unavailable
          </h1>
          <p className="mt-1.5 text-sm text-slate-500">{state.error}</p>
        </div>
      </div>
    );
  }
  if (!data) return <FullPageLoader />;

  const { client, company, summary, focus, credits, gifts, recent } = data;
  const owed = Number(summary.credit_balance) + Number(summary.unpaid_sales);
  const focusTitle = {
    SALE: "Your receipt",
    CREDIT: "Credit breakdown",
    GIFT: "This gift",
    QUOTATION: "Your quotation",
  }[focus?.kind];

  const stats = [
    {
      icon: Wallet,
      label: "Outstanding balance",
      value: `KES ${money(owed)}`,
      tone: owed > 0 ? "amber" : "emerald",
      sub: owed > 0 ? "Amount still to pay" : "Nothing owing — asante!",
    },
    {
      icon: ShoppingBag,
      label: "Total purchases",
      value: `KES ${money(summary.purchases)}`,
      sub: "Sales + credits to date",
    },
    {
      icon: ReceiptText,
      label: "Receipts",
      value: summary.receipts + summary.credits,
      sub: "Receipts & credit notes",
    },
    {
      icon: Gift,
      label: "Gifts & quotations",
      value: summary.gifts + summary.quotations,
      sub: `${summary.gifts} gifts · ${summary.quotations} quotations`,
    },
  ];

  return (
    <div className="min-h-dvh bg-gradient-to-br from-slate-100 via-indigo-50 to-violet-50 pb-16">
      {/* Hero */}
      <header className="relative overflow-hidden bg-gradient-to-br from-indigo-950 via-indigo-900 to-violet-950 px-4 pb-24 pt-10 text-white sm:px-8">
        <div className="pointer-events-none absolute -left-24 -top-24 h-72 w-72 rounded-full bg-violet-500/25 blur-3xl" />
        <div className="pointer-events-none absolute -right-16 top-10 h-64 w-64 rounded-full bg-indigo-400/20 blur-3xl" />
        <div className="relative mx-auto max-w-4xl">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-[11px] font-bold uppercase tracking-[0.24em] text-indigo-300">
              {company.name || "Client portal"}
            </p>
            <Chip className="bg-white/10 text-indigo-100 ring-white/20">
              <ShieldCheck className="h-3.5 w-3.5" />
              Private link — only you can see this
            </Chip>
          </div>
          <h1 className="mt-6 font-display text-3xl font-bold tracking-tight sm:text-4xl">
            {client.name}
          </h1>
          <p className="mt-1.5 text-sm text-indigo-200">
            {company.tagline ? `${company.tagline} · ` : ""}Customer since{" "}
            {fmtDate(client.since)}
          </p>
          {company.address && (
            <p className="mt-1 flex items-center gap-1.5 text-xs text-indigo-300">
              <MapPin className="h-3.5 w-3.5" />
              {company.address}
            </p>
          )}
        </div>
      </header>

      <main className="mx-auto -mt-16 max-w-4xl space-y-6 px-4 sm:px-6">
        {/* Stats */}
        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
          {stats.map((s) => {
            const Icon = s.icon;
            return (
              <div
                key={s.label}
                className="rounded-2xl border border-slate-200 bg-white p-4 shadow-lg shadow-indigo-950/[0.06] sm:p-5"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[10px] font-bold uppercase leading-tight tracking-wider text-slate-400">
                    {s.label}
                  </p>
                  <span
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${
                      s.tone === "amber"
                        ? "bg-amber-100 text-amber-600"
                        : s.tone === "emerald"
                          ? "bg-emerald-100 text-emerald-600"
                          : "bg-indigo-100 text-indigo-600"
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                  </span>
                </div>
                <p className="mt-2 truncate font-display text-xl font-bold tabular-nums tracking-tight text-slate-900 sm:text-2xl">
                  {s.value}
                </p>
                {s.sub && <p className="mt-1 text-xs text-slate-400">{s.sub}</p>}
              </div>
            );
          })}
        </div>

        {/* The document the link points at */}
        {focus && (
          <div ref={docRef} className="scroll-mt-6">
            <DocCard doc={focus} title={focusTitle} />
            {focus.kind === "QUOTATION" && !focus.cancelled && (
              <p className="mt-3 rounded-2xl border border-sky-200 bg-sky-50 px-4 py-3 text-xs text-sky-700">
                This is a quotation — visit or call us to confirm your order.
                Prices are as quoted on {fmtDate(focus.created_at)}.
              </p>
            )}
          </div>
        )}

        {credits.length > 0 && (
          <CreditSection credits={credits} focusId={focus?.id} />
        )}

        {gifts.length > 0 && (
          <section className="space-y-4">
            <div className="flex items-center gap-3 px-1">
              <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-violet-100 text-violet-600">
                <Gift className="h-5 w-5" />
              </span>
              <div>
                <h2 className="font-display text-lg font-bold tracking-tight text-slate-900">
                  Your gifts
                </h2>
                <p className="text-xs text-slate-500">
                  {gifts.length} {gifts.length === 1 ? "gift" : "gifts"} received — full
                  breakdown below.
                </p>
              </div>
            </div>
            {gifts.map((g) => (
              <DocCard key={g.id} doc={g} title="Gift received" />
            ))}
          </section>
        )}

        {recent.length > 0 && <ActivityTable rows={recent} token={token} />}

        {recent.length === 0 && !focus && (
          <div className="rounded-3xl border border-dashed border-slate-300 bg-white/60 p-12 text-center">
            <ReceiptText className="mx-auto h-10 w-10 text-slate-300" />
            <p className="mt-3 font-display font-bold text-slate-700">
              No transactions yet
            </p>
            <p className="mt-1 text-sm text-slate-500">
              Your receipts, credits and quotations will appear here after your
              next visit.
            </p>
          </div>
        )}

        {/* Footer */}
        <footer className="rounded-3xl border border-slate-200 bg-white/70 px-5 py-6 text-center sm:px-7">
          <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-sm text-slate-600">
            {company.phone && (
              <a href={`tel:${company.phone}`} className="inline-flex items-center gap-1.5 hover:text-indigo-600">
                <Phone className="h-3.5 w-3.5" /> {company.phone}
              </a>
            )}
            {company.email && (
              <a href={`mailto:${company.email}`} className="inline-flex items-center gap-1.5 hover:text-indigo-600">
                <Mail className="h-3.5 w-3.5" /> {company.email}
              </a>
            )}
            {company.website && (
              <a
                href={company.website}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 hover:text-indigo-600"
              >
                <Globe className="h-3.5 w-3.5" /> {company.website}
              </a>
            )}
          </div>
          <p className="mt-4 flex items-center justify-center gap-1.5 text-xs text-slate-400">
            <Lock className="h-3 w-3" />
            Secured by an encrypted link — only the holder of this link can view
            this account.
          </p>
          <p className="mt-1 text-[11px] uppercase tracking-widest text-slate-300">
            Powered by My Accountant
          </p>
        </footer>
      </main>
    </div>
  );
}
