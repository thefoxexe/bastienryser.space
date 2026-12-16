import type { Metadata } from "next";
import { AlertTriangle, Crosshair } from "lucide-react";
import { ButtonLink, Card, CardHeader, EmptyState } from "@/components/ui";
import { getBusiness } from "@/lib/data";
import { prospectSettings, reviewQueue } from "@/lib/prospects";
import { ReviewCard, RunButton } from "./client";

export const metadata: Metadata = { title: "Prospection · À valider" };

/** Prospection : la file des séquences à relire et valider, rien d'autre. */
export default async function ProspectionPage({ params }: PageProps<"/automatisations/[slug]/prospection">) {
  const { slug } = await params;
  const business = await getBusiness(slug);
  const base = `/automatisations/${business.slug}/prospection`;
  const [settings, queue] = await Promise.all([prospectSettings(business.id), reviewQueue(business.id)]);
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
        <CardHeader
          title={queue.length ? `${queue.length} séquence${queue.length > 1 ? "s" : ""} à valider` : "À valider"}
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

    </div>
  );
}
