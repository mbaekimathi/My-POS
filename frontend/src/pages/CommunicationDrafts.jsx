import {
  FilePenLine,
  Megaphone,
  MessageSquareText,
  Pencil,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import DashboardLayout from "../components/DashboardLayout";
import PageHero from "../components/PageHero";
import {
  Badge,
  Button,
  Card,
  ErrorState,
  Spinner,
} from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { api, roleBase } from "../lib/api";
import { commsNav } from "../lib/commsNav";
import { fmtTime, TriggerBadge } from "./Communications";

export default function CommunicationDrafts() {
  const { user } = useAuth();
  const [drafts, setDrafts] = useState(null);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    const d = await api("/communications/templates/");
    setDrafts(
      (d?.templates ?? [])
        .filter((t) => t.trigger === "MANUAL" || t.status === "DRAFT")
        .sort((a, b) => new Date(b.updated_at) - new Date(a.updated_at))
    );
  }, []);

  useEffect(() => {
    load().catch((err) => setError(err.message));
  }, [load]);

  return (
    <DashboardLayout nav={commsNav(user)} title="Drafts">
      <div className="mx-auto max-w-4xl space-y-6">
        <PageHero
          icon={FilePenLine}
          title="Drafted messages"
          sub="Saved texts that haven't sent — Compose drafts and inactive trigger messages."
          actions={
            <>
              <Link to={`${roleBase(user)}/communications/compose`}>
                <Button variant="secondary" size="sm">
                  <Megaphone className="h-4 w-4" />
                  Compose
                </Button>
              </Link>
              <Link to={`${roleBase(user)}/communication-settings`}>
                <Button size="sm">
                  <MessageSquareText className="h-4 w-4" />
                  Settings
                </Button>
              </Link>
            </>
          }
        />

        <Card className="overflow-hidden">
          {drafts === null && !error ? (
            <div className="flex justify-center py-16">
              <Spinner className="h-8 w-8" />
            </div>
          ) : error ? (
            <ErrorState message={error} onRetry={() => {
              setError(null);
              load().catch((e) => setError(e.message));
            }} />
          ) : !drafts.length ? (
            <div className="flex flex-col items-center gap-2 px-6 py-16 text-center">
              <FilePenLine className="h-10 w-10 text-slate-300 dark:text-slate-600" />
              <p className="text-sm font-medium text-slate-500 dark:text-slate-400">
                No drafted messages yet — save one from Compose or Comm.
                Settings.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-white/5">
              {drafts.map((t) => (
                <li key={t.id} className="space-y-2 px-5 py-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-semibold">{t.name}</p>
                    <TriggerBadge trigger={t.trigger} event={t.event} />
                    <Badge
                      tone={t.status === "ACTIVE" ? "emerald" : "slate"}
                    >
                      {t.status === "ACTIVE" ? "Active" : "Draft"}
                    </Badge>
                    <span className="ml-auto inline-flex items-center gap-1">
                      {t.trigger === "MANUAL" && (
                        <Link
                          to={`${roleBase(user)}/communications/compose`}
                          state={{ openDraft: t.id }}
                          className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-emerald-600 transition-colors hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-500/10"
                        >
                          <Megaphone className="h-3.5 w-3.5" />
                          Resume
                        </Link>
                      )}
                      <Link
                        to={`${roleBase(user)}/communication-settings`}
                        state={{ openTemplate: t.id }}
                        className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-indigo-600 transition-colors hover:bg-indigo-50 dark:text-indigo-400 dark:hover:bg-indigo-500/10"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                        Edit
                      </Link>
                    </span>
                  </div>
                  <p className="rounded-xl bg-slate-50 p-3 text-xs leading-relaxed text-slate-600 dark:bg-white/5 dark:text-slate-300">
                    {t.message}
                  </p>
                  <p className="text-[11px] text-slate-400">
                    Updated {fmtTime(t.updated_at)}
                    {t.trigger === "MANUAL"
                      ? " · Resume restores the audience, filters and marks"
                      : " · stays silent until activated"}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </DashboardLayout>
  );
}
