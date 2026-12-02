import type { Metadata } from "next";
import Link from "next/link";
import { ArrowUpRight, Check, X } from "lucide-react";
import { Page } from "@/components/shell/page";
import { Card, PageHeader } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import { listAccounts, listBusinesses } from "@/lib/data";
import { formatDateTime } from "@/lib/format";
import { AGENT_META, officeState, type Agent, type AgentId } from "@/lib/office";
import { prospectSettings } from "@/lib/prospects";
import { supabaseKey, supabaseUrl } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";
import { MailForm, PlacesForm, SettingsForm } from "../b/[slug]/prospection/client";
import { AgentName, AgentSwitch, AskAdvisorButton, KnowledgeForm, ScheduleForm } from "./client";
import { advisorNotes, VERDICT_LABEL, type AdvisorNote } from "@/lib/advisors";
import { describeSchedule } from "@/lib/schedule";

export const metadata: Metadata = { title: "Équipe" };
// Un avis de conseiller prend jusqu'à une minute (lecture des chiffres, du site, puis rédaction).
export const maxDuration = 120;

const STATUS: Record<Agent["status"], { label: string; dot: string }> = {
  working: { label: "Au travail", dot: "bg-[var(--green)]" },
  waiting: { label: "Attend ta validation", dot: "bg-[#e0a23c]" },
  idle: { label: "Disponible", dot: "bg-[var(--faint)]" },
  alert: { label: "Problème", dot: "bg-[var(--danger)]" },
  off: { label: "Éteint", dot: "bg-[var(--faint)]" },
};

/** Secrets des Edge Functions (oui ou non, jamais la valeur), via la fonction `health`. */
async function edgeSecrets(): Promise<Record<string, boolean> | null> {
  const supabase = await createClient();
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) return null;
  try {
    const res = await fetch(`${supabaseUrl}/functions/v1/health`, { headers: { Authorization: `Bearer ${token}`, apikey: supabaseKey }, signal: AbortSignal.timeout(8000), cache: "no-store" });
    return res.ok ? ((await res.json()) as { secrets: Record<string, boolean> }).secrets : null;
  } catch {
    return null;
  }
}

export default async function TeamPage() {
  const businesses = await listBusinesses();
  const biz = businesses.find((b) => b.modules.includes("prospection")) ?? null;
  const supabase = await createClient();
  const [office, settings, secrets, logsRes, accounts, notes] = await Promise.all([
    officeState(biz?.slug ?? null),
    biz ? prospectSettings(biz.id) : Promise.resolve(null),
    edgeSecrets(),
    supabase.from("agent_logs").select("agent, level, message, created_at").order("created_at", { ascending: false }).limit(400),
    Promise.all(businesses.map((b) => listAccounts(b.id))).then((l) => l.flat()),
    advisorNotes(),
  ]);
  const logs = new Map<string, { level: string; message: string; created_at: string }[]>();
  for (const l of logsRes.data ?? []) logs.set(l.agent, [...(logs.get(l.agent) ?? []), l].slice(0, 25));
  const claude = secrets ? !!secrets.ANTHROPIC_API_KEY : null;
  const connected = accounts.filter((a) => a.status !== "expired").length;
  const knowledge = settings ? ((await supabase.from("prospect_settings").select("knowledge").eq("business_id", settings.business_id).maybeSingle()).data?.knowledge ?? "") : "";
  const base = biz ? `/b/${biz.slug}/prospection` : null;

  const needs: Record<AgentId, { label: string; ok: boolean | null; hint?: string }[]> = {
    chercheur: [
      { label: "Prospection activée", ok: !!settings?.enabled, hint: "Réglages de la commerciale ci-dessous" },
      { label: "Clé Google Maps (Places API New)", ok: !!settings?.places_connected },
      { label: `Quota gratuit : ${settings?.places_calls_month ?? 0} / 900 recherches ce mois`, ok: (settings?.places_calls_month ?? 0) < 900 },
    ],
    analyste: [{ label: "Aucune clé nécessaire (lecture des sites gratuite)", ok: true }],
    commercial: [
      { label: "IA Claude (clé ANTHROPIC_API_KEY)", ok: claude },
      { label: settings?.mail_email ? `Boîte d'envoi : ${settings.mail_email}` : "Boîte mail d'envoi", ok: settings?.mail_status === "connected" },
      { label: "Fiche produit (ce que l'entreprise propose)", ok: knowledge.trim().length > 200 },
    ],
    courrier: [
      { label: "IA Claude (tri des réponses)", ok: claude },
      { label: "Lecture de la boîte (IMAP)", ok: settings?.mail_status === "connected" },
    ],
    conseil_web: [
      { label: "IA Claude (clé ANTHROPIC_API_KEY sur Vercel)", ok: !!process.env.ANTHROPIC_API_KEY },
      { label: "Search Console et visites (Données › Connecteurs)", ok: null, hint: "sans eux, il le dira" },
    ],
    conseil_business: [
      { label: "IA Claude (clé ANTHROPIC_API_KEY sur Vercel)", ok: !!process.env.ANTHROPIC_API_KEY },
      { label: "Argent et application Cantia (Données › Connecteurs)", ok: null, hint: "sans eux, il le dira" },
    ],
    community: [{ label: `${connected} compte${connected > 1 ? "s" : ""} de réseaux connecté${connected > 1 ? "s" : ""}`, ok: connected > 0 }],
  };

  return (
    <Page>
      <PageHeader
        eyebrow="Ton équipe d'agents"
        title="Équipe"
        description="Chaque agent travaille tout seul. Ici tu les allumes ou les éteins, tu vois ce qui leur manque, tu règles leur travail et tu lis leur journal."
      />
      <div className="flex flex-col gap-5">
        {office.agents.map((a) => {
          const st = STATUS[a.status];
          const agentLogs = logs.get(a.id) ?? [];
          return (
            <Card key={a.id} className="overflow-hidden">
              <div className="flex flex-col gap-4 p-5 sm:flex-row sm:items-start sm:p-6">
                <span className="grid size-12 shrink-0 place-items-center rounded-full text-[18px] font-semibold text-white" style={{ background: a.color }}>
                  {a.name[0]}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <AgentName id={a.id} name={a.name} />
                    <span className="text-[14px] text-muted">{a.role}</span>
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-fill px-2.5 py-0.5 text-[12px] font-medium">
                      <span className={cn("size-2 rounded-full", st.dot)} /> {st.label}
                    </span>
                  </div>
                  <p className="mt-1 text-[13px] text-muted">{AGENT_META[a.id].job}</p>
                  <p className="mt-2 text-[14px]">{a.today}</p>
                  <ul className="mt-3 flex flex-col gap-1.5">
                    {needs[a.id].map((n) => (
                      <li key={n.label} className="flex items-center gap-2 text-[13px]">
                        {n.ok === null ? (
                          <span className="grid size-4 place-items-center rounded-full bg-fill text-[10px] text-muted">?</span>
                        ) : n.ok ? (
                          <Check className="size-4 text-glow" />
                        ) : (
                          <X className="size-4 text-danger" />
                        )}
                        <span className={n.ok === false ? "text-text" : "text-muted"}>{n.label}</span>
                        {n.hint && !n.ok ? <span className="text-[12px] text-faint">· {n.hint}</span> : null}
                      </li>
                    ))}
                  </ul>
                </div>
                <div className="flex items-center gap-3 sm:flex-col sm:items-end">
                  <AgentSwitch id={a.id} enabled={a.enabled} name={a.name} />
                  <Link href={a.href} className="inline-flex items-center gap-1 text-[12px] font-medium text-muted hover:text-text">
                    Son travail <ArrowUpRight className="size-3" />
                  </Link>
                </div>
              </div>

              <Section title={`Horaires · ${describeSchedule(a.schedule)}`} hint="En dehors de ses horaires, l'agent ne fait rien : aucune requête, aucun crédit d'IA. Dans le bureau, il dort à son poste.">
                <ScheduleForm id={a.id} schedule={a.schedule} />
              </Section>
              {biz && settings && a.id === "chercheur" ? (
                <Section title="Clé Google Maps">
                  <PlacesForm settings={settings} slug={biz.slug} />
                  <p className="mt-2 text-[12px] text-muted">
                    Google Cloud → API et services → activer « Places API (New) » → Identifiants → créer une clé. Ajoute aussi un plafond dans Quotas : l&apos;agent s&apos;arrête de lui-même à 900
                    recherches par mois, Google en offre 1 000.
                  </p>
                </Section>
              ) : null}
              {biz && settings && a.id === "commercial" ? (
                <>
                  <Section title="Boîte mail d'envoi (partagée avec Noah)">
                    <MailForm settings={settings} slug={biz.slug} />
                  </Section>
                  <Section title="Rythme, offre et signature">
                    <SettingsForm settings={settings} slug={biz.slug} />
                  </Section>
                  <Section title={`Fiche produit de ${biz.name}`} hint="Tout ce que l'entreprise propose : fonctionnalités, tarifs, essai, offres. La commerciale ne dit rien qui n'est pas ici.">
                    <KnowledgeForm businessId={biz.id} knowledge={knowledge} />
                  </Section>
                </>
              ) : null}
              {a.id === "conseil_web" || a.id === "conseil_business" ? (
                <AdvicePanel id={a.id} name={a.name} notes={notes.get(a.id) ?? []} />
              ) : null}
              {a.id === "community" ? (
                <Section title="Publications">
                  <p className="text-[13px] text-muted">
                    Emma publie les posts programmés depuis l&apos;onglet Réseaux sociaux de chaque business. Éteinte, les publications attendent qu&apos;elle soit rallumée.
                  </p>
                </Section>
              ) : null}

              <details className="group border-t border-border">
                <summary className="flex cursor-pointer list-none items-center justify-between px-5 py-3 text-[13px] font-medium sm:px-6">
                  Journal de {a.name} <span className="text-[12px] text-muted">{agentLogs.length ? `${agentLogs.length} dernières actions` : "rien pour l'instant"}</span>
                </summary>
                {agentLogs.length ? (
                  <ul className="flex flex-col gap-1 px-5 pb-4 sm:px-6">
                    {agentLogs.map((l, i) => (
                      <li key={i} className="flex gap-3 text-[12px]">
                        <span className="tabular w-28 shrink-0 text-faint">{formatDateTime(l.created_at)}</span>
                        <span className={l.level === "error" ? "text-danger" : l.level === "warn" ? "text-warning" : "text-muted"}>{l.message}</span>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </details>
            </Card>
          );
        })}
        {base ? (
          <p className="text-[12px] text-muted">
            Le détail des entreprises, la boîte mail et la liste à appeler sont dans{" "}
            <Link href={base} className="underline underline-offset-2">
              {biz?.name} → Prospection
            </Link>
            .
          </p>
        ) : null}
      </div>
    </Page>
  );
}

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <details className="border-t border-border">
      <summary className="flex cursor-pointer list-none items-center justify-between px-5 py-3 text-[13px] font-medium sm:px-6">
        {title}
        <span className="text-[12px] text-muted">Régler</span>
      </summary>
      <div className="px-5 pb-5 sm:px-6">
        {hint ? <p className="mb-3 text-[12px] text-muted">{hint}</p> : null}
        {children}
      </div>
    </details>
  );
}

const VERDICT_DOT: Record<AdvisorNote["verdict"], string> = { bien: "bg-[var(--green)]", correct: "bg-[var(--faint)]", a_surveiller: "bg-[#e0a23c]" };

/** Dernier avis du conseiller (état des lieux, ce qui marche, 3 priorités), plus les avis précédents. */
function AdvicePanel({ id, name, notes }: { id: string; name: string; notes: AdvisorNote[] }) {
  const [last, ...older] = notes;
  return (
    <div className="border-t border-border px-5 py-4 sm:px-6">
      {last ? (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2 text-[12px] text-muted">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-fill px-2.5 py-0.5 font-medium text-text">
              <span className={cn("size-2 rounded-full", VERDICT_DOT[last.verdict])} /> {VERDICT_LABEL[last.verdict]}
            </span>
            Avis du {formatDateTime(last.created_at)}
          </div>
          <p className="text-[15px] font-semibold">{last.content.titre}</p>
          <p className="text-[14px] text-muted">{last.content.etat}</p>
          {last.content.points_forts.length ? (
            <div>
              <p className="text-[12px] font-medium text-muted">Ce qui marche</p>
              <ul className="mt-1 flex flex-col gap-1">
                {last.content.points_forts.map((p) => (
                  <li key={p} className="flex gap-2 text-[13px]">
                    <Check className="mt-0.5 size-3.5 shrink-0 text-glow" /> {p}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <div>
            <p className="text-[12px] font-medium text-muted">Sur quoi pousser</p>
            <ol className="mt-1 flex flex-col gap-2.5">
              {last.content.priorites.map((p, i) => (
                <li key={p.titre} className="flex gap-3 rounded-[12px] bg-fill px-3 py-2.5">
                  <span className="tabular text-[13px] font-semibold text-muted">{i + 1}</span>
                  <div className="min-w-0">
                    <p className="text-[14px] font-medium">{p.titre}</p>
                    <p className="mt-0.5 text-[12px] text-muted">{p.pourquoi}</p>
                    <p className="mt-1 text-[13px]">{p.action}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
          {last.content.a_eviter ? <p className="text-[13px] text-muted">Pas maintenant : {last.content.a_eviter}</p> : null}
          {last.content.donnees_manquantes.length ? <p className="text-[12px] text-faint">Il lui manque : {last.content.donnees_manquantes.join(" · ")}</p> : null}
        </div>
      ) : (
        <p className="text-[13px] text-muted">{name} n&apos;a pas encore donné d&apos;avis. Il lit les vrais chiffres du panel (et le site), puis te dit où ça en est et sur quoi pousser.</p>
      )}
      <div className="mt-4">
        <AskAdvisorButton id={id} name={name} hasNote={!!last} />
      </div>
      {older.length ? (
        <details className="mt-3">
          <summary className="cursor-pointer list-none text-[12px] font-medium text-muted">Avis précédents ({older.length})</summary>
          <ul className="mt-2 flex flex-col gap-1">
            {older.map((n) => (
              <li key={n.id} className="flex gap-3 text-[12px]">
                <span className="tabular w-28 shrink-0 text-faint">{formatDateTime(n.created_at)}</span>
                <span className="text-muted">
                  {VERDICT_LABEL[n.verdict]} · {n.content.titre}
                </span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}
