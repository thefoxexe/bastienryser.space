import type { Metadata } from "next";
import Link from "next/link";
import { ArrowUpRight, Check, X } from "lucide-react";
import { Card } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import { getBusiness, listAccounts, listBusinesses } from "@/lib/data";
import { formatDateTime } from "@/lib/format";
import { AGENT_META, officeState, type Agent, type AgentId } from "@/lib/office";
import { prospectSettings } from "@/lib/prospects";
import { supabaseKey, supabaseUrl } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";
import { MailForm, PlacesForm, SettingsForm } from "../prospection/client";
import { AgentName, AgentSwitch, FiduciaryForm, KnowledgeForm, ScheduleForm, ThinkSwitch } from "./client";
import { describeSchedule } from "@/lib/schedule";
import { OfficeSection } from "@/components/office/office-section";

export const metadata: Metadata = { title: "Office" };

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

/** L'office : le bureau 3D de l'équipe d'agents, puis chaque agent avec ses réglages et son journal. */
export default async function OfficePage({ params }: PageProps<"/automatisations/[slug]/office">) {
  const { slug } = await params;
  const [businesses, biz] = await Promise.all([listBusinesses(), getBusiness(slug)]);
  const supabase = await createClient();
  const [office, settings, secrets, logsRes, accounts] = await Promise.all([
    officeState(biz?.slug ?? null),
    biz ? prospectSettings(biz.id) : Promise.resolve(null),
    edgeSecrets(),
    supabase.from("agent_logs").select("agent, level, message, created_at").order("created_at", { ascending: false }).limit(400),
    Promise.all(businesses.map((b) => listAccounts(b.id))).then((l) => l.flat()),
  ]);
  const logs = new Map<string, { level: string; message: string; created_at: string }[]>();
  for (const l of logsRes.data ?? []) logs.set(l.agent, [...(logs.get(l.agent) ?? []), l].slice(0, 25));
  const claude = secrets ? !!secrets.ANTHROPIC_API_KEY : null;
  const connected = accounts.filter((a) => a.status !== "expired").length;
  const { data: thinkRows } = await supabase.from("agents").select("id, think");
  const thinks = new Map((thinkRows ?? []).map((r) => [r.id as string, !!r.think]));
  const knowledge = settings ? ((await supabase.from("prospect_settings").select("knowledge").eq("business_id", settings.business_id).maybeSingle()).data?.knowledge ?? "") : "";
  const base = biz ? `/automatisations/${biz.slug}/prospection` : null;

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
    fiduciaire: [
      { label: "Prospection activée", ok: !!settings?.enabled },
      { label: "IA Claude (rédaction)", ok: claude },
      { label: "Clé Google Maps (partagée avec Léa)", ok: !!settings?.places_connected },
      { label: settings?.mail_email ? `Boîte d'envoi : ${settings.mail_email} (partagée)` : "Boîte mail d'envoi", ok: settings?.mail_status === "connected" },
      { label: "Fiche Cantia Accounting", ok: (settings?.fiduciary_knowledge ?? "").trim().length > 200 },
    ],
    community: [{ label: `${connected} compte${connected > 1 ? "s" : ""} de réseaux connecté${connected > 1 ? "s" : ""}`, ok: connected > 0 }],
  };

  return (
    <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-5 px-4 pb-16 pt-6 sm:px-10 sm:pt-8">
      {biz ? <OfficeSection business={biz} /> : null}
      <div id="equipe" className="mt-4 scroll-mt-6">
        <h2 className="text-[20px] font-semibold tracking-[-0.02em]">L&apos;équipe</h2>
        <p className="mt-1 max-w-2xl text-[13px] text-muted">
          Chaque agent travaille tout seul. Ici tu les allumes ou les éteins, tu vois ce qui leur manque, tu règles leur travail et tu lis leur journal.
        </p>
      </div>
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

              {a.id === "commercial" || a.id === "courrier" || a.id === "fiduciaire" ? (
                <div className="border-t border-border px-5 py-4 sm:px-6">
                  <ThinkSwitch id={a.id} think={thinks.get(a.id) ?? false} name={a.name} />
                </div>
              ) : null}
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
              {biz && settings && a.id === "fiduciaire" ? (
                <Section
                  title={`Fiduciaires · ${settings.fiduciary_daily_limit} e-mail${settings.fiduciary_daily_limit > 1 ? "s" : ""} par jour`}
                  hint="Chloé utilise la même boîte mail et la même clé Google Maps que l'équipe. Elle donne ce lien au lieu de la démo, et ne dit rien qui n'est pas dans la fiche. 0 = en pause."
                >
                  <FiduciaryForm businessId={biz.id} limit={settings.fiduciary_daily_limit} url={settings.fiduciary_url ?? "https://accounting.cantia.ch"} knowledge={settings.fiduciary_knowledge} />
                </Section>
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
            Le détail des entreprises et la boîte mail sont dans{" "}
            <Link href={base} className="underline underline-offset-2">
              Prospection
            </Link>
            .
          </p>
        ) : null}
    </div>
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
