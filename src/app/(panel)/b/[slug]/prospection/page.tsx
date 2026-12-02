import type { Metadata } from "next";
import Link from "next/link";
import { AlertTriangle, Crosshair, Download } from "lucide-react";
import { Badge, ButtonLink, Card, CardHeader, EmptyState, Stat } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import { getBusiness } from "@/lib/data";
import { formatDateTime } from "@/lib/format";
import { listProspects, pipelineStats, prospectSettings, reviewQueue, STATUS_LABEL, type ProspectStatus } from "@/lib/prospects";
import { ReviewCard, RunButton } from "./client";
import { NextSendTimer } from "./timer";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Prospection" };

const FILTERS: { value: string; label: string; statuses?: ProspectStatus[]; segment?: "fiduciaire" }[] = [
  { value: "tous", label: "Tous" },
  { value: "fiduciaires", label: "Fiduciaires", segment: "fiduciaire" },
  { value: "reponses", label: "Réponses", statuses: ["replied", "interested"] },
  { value: "contactes", label: "Contactés", statuses: ["contacted"] },
  { value: "valides", label: "En file", statuses: ["approved"] },
  { value: "analyse", label: "À analyser", statuses: ["new"] },
  { value: "clients", label: "Clients", statuses: ["customer"] },
  { value: "fermes", label: "Fermés", statuses: ["not_interested", "unsubscribed", "bounced", "skipped", "not_relevant"] },
];

const TONE: Partial<Record<ProspectStatus, "success" | "warning" | "danger" | "info">> = {
  interested: "success",
  customer: "success",
  replied: "info",
  to_review: "warning",
  error: "danger",
  bounced: "danger",
};

export default async function ProspectionPage({ params, searchParams }: PageProps<"/b/[slug]/prospection">) {
  const { slug } = await params;
  const query = await searchParams;
  const business = await getBusiness(slug);
  const base = `/b/${business.slug}/prospection`;
  const filter = FILTERS.find((f) => f.value === query.filtre) ?? (query.segment === "fiduciaire" ? FILTERS[1] : FILTERS[0]);
  const [settings, stats, queue, prospects] = await Promise.all([
    prospectSettings(business.id),
    pipelineStats(business.id),
    reviewQueue(business.id),
    listProspects(business.id, filter.statuses ?? ["new", "approved", "contacted", "replied", "interested", "not_interested", "unsubscribed", "bounced", "skipped", "not_relevant", "customer", "error"], 150, filter.segment),
  ]);

  const { data: team } = await (await createClient()).from("agents").select("id, name").in("id", ["commercial", "fiduciaire"]);
  const nameOf = (id: string, fallback: string) => ((team ?? []).find((a) => a.id === id)?.name as string | undefined) ?? fallback;
  const salma = nameOf("commercial", "Salma");
  const chloe = nameOf("fiduciaire", "Chloé");
  const missing = [
    !settings.places_connected ? "la clé Google Maps" : null,
    settings.mail_status !== "connected" ? "la boîte mail d'envoi" : null,
    settings.pitch.trim().length < 40 ? "ce que tu proposes" : null,
  ].filter(Boolean);

  return (
    <div className="flex flex-col gap-6">
      {missing.length || !settings.enabled ? (
        <Card className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:p-6">
          <span className="grid size-10 shrink-0 place-items-center rounded-full bg-fill">
            <AlertTriangle className="size-4" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[15px] font-medium">{missing.length ? "Agents pas encore prêts" : "Agents en pause"}</p>
            <p className="text-[13px] text-muted">{missing.length ? `Il manque ${missing.join(", ")}.` : "Active-les dans les réglages pour qu'ils tournent toutes les 10 minutes."}</p>
          </div>
          <ButtonLink href={`${base}/reglages`} size="sm">
            Réglages
          </ButtonLink>
        </Card>
      ) : null}

      <Card>
        <NextSendTimer at={settings.enabled ? settings.next_send_at : null} sentToday={stats.sentToday} limit={settings.daily_limit} ready={stats.ready} name={salma} />
      </Card>
      {settings.fiduciary_daily_limit > 0 ? (
        <Card>
          <NextSendTimer
            at={settings.enabled ? settings.fiduciary_next_send_at : null}
            sentToday={stats.fidSentToday}
            limit={settings.fiduciary_daily_limit}
            ready={stats.fidReady}
            name={`${chloe} (fiduciaires)`}
          />
        </Card>
      ) : null}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Card className="p-4 sm:p-5">
          <Stat label="À valider" value={stats.toReview} hint={`${stats.queued} en analyse`} />
        </Card>
        <Card className="p-4 sm:p-5">
          <Stat label="E-mails envoyés" value={stats.sent30} hint="30 derniers jours" />
        </Card>
        <Card className="p-4 sm:p-5">
          <Stat label="Réponses" value={stats.replies30} hint={stats.sent30 ? `${Math.round((stats.replies30 / stats.sent30) * 100)} % des envois · 30 j` : "30 derniers jours"} />
        </Card>
        <Card className="p-4 sm:p-5">
          <Stat label="Intéressés" value={<span className={stats.interested ? "text-glow" : undefined}>{stats.interested}</span>} hint={`${stats.contacted} contactés au total`} />
        </Card>
        <Card className="col-span-2 p-4 sm:p-5 lg:col-span-1">
          <Stat label="Clients signés" value={<span className={stats.customers ? "text-glow" : undefined}>{stats.customers}</span>} hint={`${stats.toCall} à appeler (sans e-mail)`} />
        </Card>
      </div>

      <Card>
        <CardHeader
          title="À valider"
          description={settings.mode === "auto" ? "Mode automatique : les séquences partent sans validation." : "Relis, retouche si besoin, puis valide : le premier e-mail part au prochain passage, les relances suivent seules."}
          action={<RunButton businessId={business.id} slug={business.slug} label="Lancer les agents" />}
        />
        <div className="flex flex-col gap-4 p-4 pt-4 sm:p-6 sm:pt-4">
          {queue.length ? (
            queue.map((p) => <ReviewCard key={p.id} prospect={p} messages={p.messages} slug={business.slug} followupDays={settings.followup_days} />)
          ) : (
            <EmptyState
              icon={<Crosshair />}
              title="Rien à valider"
              description={settings.enabled ? "Les agents cherchent et rédigent toutes les 10 minutes. Les nouvelles séquences arrivent ici." : "Termine les réglages et active les agents."}
            />
          )}
        </div>
      </Card>

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-2 px-5 pt-5 sm:px-6 sm:pt-6">
          <h2 className="text-[17px] font-semibold">Toutes les entreprises</h2>
          <a href={`/api/prospects/export?business=${business.id}`} className="inline-flex items-center gap-1.5 rounded-full bg-fill px-3 py-1.5 text-[12px] font-medium hover:bg-fill-strong">
            <Download className="size-3.5" /> Exporter (Excel)
          </a>
        </div>
        <div className="scrollbar-none flex gap-1.5 overflow-x-auto p-5 pb-3 pt-3 sm:p-6 sm:pb-3 sm:pt-3">
          {FILTERS.map((f) => (
            <Link
              key={f.value}
              href={`?filtre=${f.value}`}
              scroll={false}
              className={cn("whitespace-nowrap rounded-full px-3 py-1 text-[13px] transition", f.value === filter.value ? "bg-ink text-ink-text" : "bg-fill text-muted hover:text-text")}
            >
              {f.label}
            </Link>
          ))}
        </div>
        {prospects.length ? (
          <ul className="divide-y divide-border px-2 pb-2">
            {prospects.map((p) => (
              <li key={p.id}>
                <Link href={`${base}/${p.id}`} className="flex items-center gap-3 rounded-[12px] px-3 py-2.5 transition hover:bg-fill">
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2 truncate text-[14px] font-medium">
                      <span className="truncate">{p.name}</span>
                      {p.segment === "fiduciaire" ? <Badge>Fiduciaire</Badge> : null}
                    </span>
                    <span className="block truncate text-[12px] text-muted">{[p.category, p.city, p.email].filter(Boolean).join(" · ")}</span>
                  </span>
                  <span className="hidden text-[12px] text-muted sm:inline">{p.last_contact_at ? formatDateTime(p.last_contact_at) : ""}</span>
                  <Badge tone={TONE[p.status] ?? "neutral"}>{STATUS_LABEL[p.status]}</Badge>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="px-6 pb-6 text-[13px] text-muted">Aucun prospect pour ce filtre.</p>
        )}
      </Card>
    </div>
  );
}
