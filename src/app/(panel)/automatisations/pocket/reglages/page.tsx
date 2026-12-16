import type { Metadata } from "next";
import { Check } from "lucide-react";
import { Card, CardHeader } from "@/components/ui";
import { callEdgeFunction } from "@/lib/edge";
import { pocketSettings } from "@/lib/pocket";
import { supabaseUrl } from "@/lib/supabase/config";
import { AiForm, CopyField, KeyForm } from "../client";
import { NotInstalled } from "../not-installed";

export const metadata: Metadata = { title: "Réglages · Pocket" };

const ok = (on: boolean, label = "Connecté") =>
  on ? (
    <span className="inline-flex items-center gap-1 text-[12px] font-medium text-success">
      <Check className="size-3.5" /> {label}
    </span>
  ) : null;

function Steps({ children }: { children: React.ReactNode }) {
  return <ol className="mb-3 flex list-decimal flex-col gap-1 pl-5 text-[13px] text-muted">{children}</ol>;
}

export default async function PocketSettingsPage() {
  const settings = await pocketSettings();
  if (!settings) return <NotInstalled />;
  const status = await callEdgeFunction<{ ok?: boolean; claude?: boolean }>("pocket", { action: "status" }, 6000);
  const deployed = !!status?.ok;
  const hook = `${supabaseUrl}/functions/v1/pocket?hook=${settings.webhook_token}`;

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      {!deployed ? (
        <p className="rounded-[14px] bg-fill px-4 py-3 text-[13px] text-muted lg:col-span-2">
          La fonction « pocket » ne répond pas encore : elle doit être déployée sur Supabase avant de pouvoir connecter les clés.
        </p>
      ) : null}

      <Card>
        <CardHeader title="Pocket" description="La clé qui permet de relever tes enregistrements : tout seul après chaque cours, sinon quand tu lances." action={ok(settings.pocket)} />
        <div className="p-5 pt-4 sm:p-6 sm:pt-4">
          <Steps>
            <li>Dans l&apos;app Pocket : Réglages → Developer → API Keys.</li>
            <li>Crée une clé (elle commence par « pk_ ») et colle-la ici.</li>
          </Steps>
          <KeyForm which="pocket" connected={settings.pocket} placeholder="Clé d'API Pocket (pk_…)" />
        </div>
      </Card>

      <Card>
        <CardHeader title="Webhook (instantané)" description="Facultatif : Pocket prévient l'app dès qu'une retranscription est prête, sans attendre la fin du cours ni ton clic (tous les enregistrements, pas seulement les cours)." action={ok(settings.webhookSecret, "Signé")} />
        <div className="flex flex-col gap-3 p-5 pt-4 sm:p-6 sm:pt-4">
          <Steps>
            <li>Dans Pocket : Réglages → Developer → Webhooks → ajouter.</li>
            <li>Colle cette adresse, coche « summary.completed » (et « transcription.completed »).</li>
            <li>Pocket affiche un secret de signature : colle-le en dessous.</li>
          </Steps>
          <CopyField value={hook} />
          <KeyForm which="webhook" connected={settings.webhookSecret} placeholder="Secret de signature du webhook" />
        </div>
      </Card>

      <Card>
        <CardHeader title="Notion" description="Les fiches sont créées dans tes pages. Le plan gratuit suffit." action={ok(settings.notion)} />
        <div className="p-5 pt-4 sm:p-6 sm:pt-4">
          <Steps>
            <li>notion.so/profile/integrations → Nouvelle intégration interne (« Bastien&apos;s Space »).</li>
            <li>Copie le « jeton d&apos;intégration interne » (ntn_…).</li>
            <li>Dans Notion, sur ta page du haut (ex. « GC3 ») : « … » → Connexions → ajoute l&apos;intégration. Toutes ses sous-pages suivent.</li>
            <li>Colle le jeton ici : l&apos;app regarde ton Notion, met les cours dans le semestre en cours et crée un dossier par cours.</li>
          </Steps>
          <KeyForm which="notion" connected={settings.notion} placeholder="Jeton d'intégration Notion (ntn_…)" />
        </div>
      </Card>

      <Card className="lg:row-span-2">
        <CardHeader
          title="Intelligence artificielle"
          description="Range les enregistrements hors horaire et écrit les fiches."
          action={status?.claude ? ok(true, "Clé Claude prête") : null}
        />
        <div className="p-5 pt-4 sm:p-6 sm:pt-4">
          <AiForm model={settings.ai_model} enabled={settings.enabled} />
          <p className="mt-4 text-[12px] leading-relaxed text-muted">
            Prix estimés pour un cours d&apos;une heure (environ 20 000 jetons lus, 3 000 écrits), d&apos;après le tarif public d&apos;Anthropic. Avec Sonnet et deux cours par
            jour : environ 3 $ par mois. Claude utilise la même clé que tes agents (secret ANTHROPIC_API_KEY sur Supabase).
          </p>
        </div>
      </Card>

      <Card>
        <CardHeader title="Mistral" description="Seulement si tu choisis un modèle Mistral. Clé sur console.mistral.ai → API Keys." action={ok(settings.mistral)} />
        <div className="p-5 pt-4 sm:p-6 sm:pt-4">
          <KeyForm which="mistral" connected={settings.mistral} placeholder="Clé d'API Mistral" />
        </div>
      </Card>
    </div>
  );
}
