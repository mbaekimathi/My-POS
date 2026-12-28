import { CheckCircle2, MapPin, MoveRight, Phone, User } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Empty, Panel } from "../components/analytics";
import DashboardLayout from "../components/DashboardLayout";
import { Badge, Spinner } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { api } from "../lib/api";
import { fmtDuration } from "../lib/gmaps";
import { mainNav } from "../lib/mainNav";
import { useFeatureSections } from "../lib/sections";
import { PAYMENT_METHOD_MODES } from "../lib/posSettings";

const MODE_LABEL = Object.fromEntries(PAYMENT_METHOD_MODES);

const fmtTime = (iso) =>
  iso
    ? new Date(iso).toLocaleString("en-GB", {
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "—";

export default function RiderDelivered() {
  const { user } = useAuth();
  const feats = useFeatureSections();
  const toast = useToast();
  const [data, setData] = useState(null);

  const load = useCallback(
    async ({ silent = false } = {}) => {
      try {
        setData(await api("/deliveries/"));
      } catch (err) {
        if (!silent) toast.error(err.message);
      }
    },
    [toast]
  );

  useEffect(() => {
    load();
  }, [load]);

  // Keep the history fresh — runs land here as they close.
  useEffect(() => {
    const tick = () => {
      if (!document.hidden) load({ silent: true });
    };
    const id = setInterval(tick, 10000);
    document.addEventListener("visibilitychange", tick);
    window.addEventListener("focus", tick);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
      window.removeEventListener("focus", tick);
    };
  }, [load]);

  const done = (data?.deliveries ?? []).filter(
    (d) =>
      (d.status === "DELIVERED" || d.status === "PENDING") &&
      d.rider === user?.id
  );

  return (
    <DashboardLayout nav={mainNav(user, feats)} title="Delivered">
      <div className="mx-auto max-w-4xl">
        <Panel
          icon={CheckCircle2}
          title="Delivered"
          sub="your completed runs — Google estimate vs actual time"
          tone="from-emerald-600 to-teal-600"
          right={
            done.length > 0 && <Badge tone="emerald">{done.length}</Badge>
          }
        >
          {data === null ? (
            <div className="flex justify-center py-8">
              <Spinner />
            </div>
          ) : done.length === 0 ? (
            <Empty text="No completed deliveries yet." />
          ) : (
            <ul className="max-h-[70dvh] divide-y divide-slate-100 overflow-y-auto scroll-slim dark:divide-white/5">
              {done.map((d) => {
                const delta = d.eta_delta_seconds;
                const modes = d.paid_modes ?? [];
                return (
                  <li key={d.id} className="px-4 py-3.5 sm:px-5 sm:py-4">
                    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
                      <div className="min-w-0 flex-1 basis-52">
                        <p className="font-display font-bold">
                          {d.receipt_no}
                        </p>
                        <p className="mt-0.5 flex items-center gap-1.5 text-sm text-slate-500 dark:text-slate-400">
                          <MapPin className="h-3.5 w-3.5 shrink-0" />
                          <span className="truncate">{d.address}</span>
                        </p>
                        {(d.client_name || d.client_phone) && (
                          <p className="mt-0.5 flex items-center gap-1.5 text-sm text-slate-500 dark:text-slate-400">
                            <User className="h-3.5 w-3.5 shrink-0" />
                            <span className="truncate">
                              {d.client_name ?? "—"}
                            </span>
                            {d.client_phone && (
                              <a
                                href={`tel:${d.client_phone}`}
                                className="flex shrink-0 items-center gap-1 text-xs font-semibold text-sky-600 hover:underline dark:text-sky-400"
                              >
                                <Phone className="h-3 w-3" />
                                {d.client_phone}
                              </a>
                            )}
                          </p>
                        )}
                        <p className="mt-0.5 text-xs text-slate-400">
                          {fmtTime(d.started_at)} → {fmtTime(d.delivered_at)}
                        </p>
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                          {d.status === "PENDING" ? (
                            <Badge tone="violet">awaiting confirmation</Badge>
                          ) : (
                            d.confirmed_by_name && (
                              <Badge tone="emerald">
                                confirmed by {d.confirmed_by_name}
                              </Badge>
                            )
                          )}
                          {modes.map((m) => (
                            <Badge key={m} tone="indigo">
                              {MODE_LABEL[m] ?? m}
                            </Badge>
                          ))}
                          {d.pay_later ? (
                            <Badge tone="amber">To be paid later</Badge>
                          ) : modes.length === 0 ? (
                            d.payment_status === "PENDING" ? (
                              <Badge tone="amber">pays later</Badge>
                            ) : (
                              <Badge tone="slate">unpaid</Badge>
                            )
                          ) : null}
                          {Number(d.amount_paid) > 0 && (
                            <span className="text-xs font-bold tabular-nums text-slate-500 dark:text-slate-400">
                              KES {Number(d.amount_paid).toLocaleString()}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="flex w-full items-center justify-between gap-3 sm:w-auto sm:justify-end sm:gap-4">
                        <div className="text-center">
                          <p className="text-[10px] font-bold uppercase tracking-widest text-slate-400">
                            Expected
                          </p>
                          <p className="mt-0.5 text-base font-bold tabular-nums">
                            {d.eta_seconds != null
                              ? fmtDuration(d.eta_seconds)
                              : "—"}
                          </p>
                        </div>
                        <MoveRight className="h-4 w-4 shrink-0 text-slate-300 dark:text-slate-600" />
                        <div className="text-center">
                          <p className="text-[10px] font-bold uppercase tracking-widest text-slate-400">
                            Used
                          </p>
                          <p className="mt-0.5 text-base font-bold tabular-nums">
                            {fmtDuration(d.actual_seconds)}
                          </p>
                        </div>
                        {delta != null && (
                          <Badge tone={delta <= 0 ? "emerald" : "rose"}>
                            {delta <= 0
                              ? `−${fmtDuration(Math.abs(delta))}`
                              : `+${fmtDuration(delta)}`}
                          </Badge>
                        )}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>
      </div>
    </DashboardLayout>
  );
}
