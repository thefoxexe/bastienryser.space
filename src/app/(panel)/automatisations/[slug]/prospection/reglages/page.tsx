import type { Metadata } from "next";
import { Check } from "lucide-react";
import { Card, CardHeader } from "@/components/ui";
import { getBusiness } from "@/lib/data";
import { prospectSettings } from "@/lib/prospects";
import { MailForm, PlacesForm, SettingsForm } from "../client";

export const metadata: Metadata = { title: "Réglages de prospection" };

export default async function ProspectSettingsPage({ params }: PageProps<"/automatisations/[slug]/prospection/reglages">) {
  const { slug } = await params;
  const business = await getBusiness(slug);
  const settings = await prospectSettings(business.id);
  const ok = (on: boolean, label: string) =>
    on ? (
      <span className="inline-flex items-center gap-1 text-[12px] font-medium text-glow">
        <Check className="size-3.5" /> {label}
      </span>
    ) : null;
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <Card className="lg:row-span-2">
        <CardHeader title="Agents" description="Ce que tu vends, ta signature, le rythme d'envoi." />
        <div className="p-5 pt-4 sm:p-6 sm:pt-4">
          <SettingsForm settings={settings} slug={business.slug} />
        </div>
      </Card>
      <Card>
        <CardHeader
          title="Boîte mail d'envoi"
          description="Une vraie boîte, idéalement sur un domaine secondaire (ex. getcantia.ch) pour protéger cantia.ch. Les réponses y sont lues par l'agent."
          action={ok(settings.mail_status === "connected", settings.mail_email ?? "Connectée")}
        />
        <div className="p-5 pt-4 sm:p-6 sm:pt-4">
          <MailForm settings={settings} slug={business.slug} />
        </div>
      </Card>
      <Card>
        <CardHeader
          title="Google Maps"
          description={`Clé d'API Google Cloud avec « Places API (New) » activée. Google offre 1 000 recherches par mois : l'agent s'arrête à 900, la prospection reste gratuite. Ce mois : ${settings.places_calls_month} / 900.`}
          action={ok(settings.places_connected, "Connectée")}
        />
        <div className="p-5 pt-4 sm:p-6 sm:pt-4">
          <PlacesForm settings={settings} slug={business.slug} />
        </div>
      </Card>
    </div>
  );
}
