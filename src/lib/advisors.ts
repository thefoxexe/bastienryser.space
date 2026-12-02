import "server-only";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { claude, friendlyError, MODEL, NO_KEY } from "@/lib/ai/claude";
import { businessDigest, DIGEST_GUIDE } from "@/lib/ai/insights";
import { auditPage } from "@/lib/ai/site-audit";
import { appStats } from "@/lib/app-stats";
import { cashOverview } from "@/lib/cash";
import { keywordRankings, opportunities } from "@/lib/keywords";
import type { SeriesPoint } from "@/lib/metrics";
import { pipelineStats } from "@/lib/prospects";
import { createClient } from "@/lib/supabase/server";
import type { Business } from "@/lib/types";

export type AdvisorId = "conseil_web" | "conseil_business";
export const ADVISORS: AdvisorId[] = ["conseil_web", "conseil_business"];

export type Verdict = "bien" | "correct" | "a_surveiller";
export const VERDICT_LABEL: Record<Verdict, string> = { bien: "Ça va bien", correct: "Correct, à pousser", a_surveiller: "À surveiller" };

export type AdviceContent = {
  titre: string;
  etat: string;
  points_forts: string[];
  priorites: { titre: string; pourquoi: string; action: string }[];
  a_eviter: string | null;
  donnees_manquantes: string[];
};

export type AdvisorNote = { id: string; agent: AdvisorId; verdict: Verdict; content: AdviceContent; created_at: string };

const schema = z.object({
  verdict: z.enum(["bien", "correct", "a_surveiller"]),
  titre: z.string().describe("Une phrase : le constat principal, avec un chiffre réel."),
  etat: z.string().describe("Où ça en est, en 2 à 4 phrases, chiffres réels à l'appui, comparés à la période précédente."),
  points_forts: z.array(z.string()).describe("Ce qui marche (0 à 3), chacun appuyé par un chiffre."),
  priorites: z
    .array(z.object({ titre: z.string(), pourquoi: z.string().describe("Le chiffre ou le constat qui justifie."), action: z.string().describe("Quoi faire concrètement cette semaine, prêt à appliquer.") }))
    .describe("Exactement 3 priorités, de la plus importante à la moins importante."),
  a_eviter: z.string().nullable().describe("Ce sur quoi il ne faut pas perdre de temps maintenant, ou null."),
  donnees_manquantes: z.array(z.string()).describe("Les données absentes qui empêchent de juger (connecteur non branché…)."),
});

const sum = (s: SeriesPoint[] | null | undefined, from: string, to: string) => (s ? s.filter((p) => p.day >= from && p.day <= to).reduce((a, p) => a + p.value, 0) : null);
const isoDay = (daysAgo: number) => new Date(Date.now() - daysAgo * 86400_000).toISOString().slice(0, 10);

const ROLE: Record<AdvisorId, string> = {
  conseil_web: `Tu es le conseiller croissance de l'équipe : site web, référencement Google (surtout local, en Suisse romande), visites, réseaux sociaux et conversion des visiteurs en inscriptions.
Tu regardes la page d'accueil telle que Google la voit, les requêtes Search Console et les visites, et tu dis à Bastien si c'est bien, où ça coince et sur quoi pousser.
Tes actions sont précises : le titre et la description exacts à mettre, la page à créer et son sujet, le texte ou l'appel à l'action à ajouter, la fiche Google Business Profile à compléter, le type de post qui marche.`,
  conseil_business: `Tu es le conseiller business de l'équipe : argent encaissé et net, abonnés, inscriptions et essais de l'application, activations, résiliations, et prospection (e-mails envoyés, réponses, intéressés).
Tu dis à Bastien si l'entreprise avance, où ça fuit (essais non convertis, résiliations, prospection qui ne répond pas) et sur quoi pousser pour gagner des clients payants.
Tes actions sont précises : qui relancer, quoi changer dans l'offre ou l'essai, quoi tester dans la prospection, quel chiffre suivre la semaine prochaine.`,
};

async function webContext(biz: Business) {
  const home = biz.websites[0];
  const [audit, rankings] = await Promise.all([
    home ? auditPage(home, biz.websites).catch((e) => ({ erreur: e instanceof Error ? e.message : "page illisible" })) : Promise.resolve(null),
    keywordRankings(biz.id, 28).catch(() => []),
  ]);
  return {
    page_accueil: audit,
    mots_cles_28j: rankings.slice(0, 25).map((k) => ({ requete: k.query, clics: k.clicks, impressions: k.impressions, position: k.position, position_avant: k.prev_position })),
    opportunites: opportunities(rankings),
  };
}

async function businessContext(biz: Business) {
  const [cash, app, pipeline] = await Promise.all([cashOverview([biz], { businessId: biz.id }), appStats(biz.id, 90).catch(() => null), pipelineStats(biz.id)]);
  const now = isoDay(0);
  const d30 = isoDay(30);
  const d31 = isoDay(31);
  const d60 = isoDay(60);
  const period = (s: SeriesPoint[] | null | undefined) => ({ derniers_30j: sum(s, d30, now), "30j_precedents": sum(s, d60, d31) });
  return {
    argent: cash.hasData
      ? {
          devise: "CHF",
          net_depuis_toujours: cash.windows.allTime.net,
          ce_mois: cash.windows.month,
          mois_dernier: cash.windows.lastMonth,
          derniers_30j: cash.windows.last30,
          "30j_precedents": cash.windows.prev30,
          mrr: cash.mrr,
          abonnes: cash.subscribers,
        }
      : null,
    application: app
      ? {
          totaux: app.totals,
          inscriptions: period(app.series.signups),
          essais: period(app.series.trials),
          activations: period(app.series.activations),
          resiliations: period(app.series.cancellations),
          organisations_recentes: app.organizations
            .slice()
            .sort((a, b) => b.created_at.localeCompare(a.created_at))
            .slice(0, 15)
            .map((o) => ({ nom: o.name, metier: o.trade, statut: o.status, offre: o.plan_name, inscrit_le: o.created_at.slice(0, 10), fin_essai: o.trial_ends_at?.slice(0, 10) ?? null, configure: o.onboarded, jours_actifs_30j: o.active_days_30, source: o.source })),
        }
      : null,
    prospection: pipeline,
  };
}

/** Avis d'un conseiller sur un business : uniquement à partir des chiffres lus dans la base et du vrai site. */
export async function writeAdvice(agent: AdvisorId, biz: Business): Promise<{ note: AdvisorNote } | { error: string }> {
  const anthropic = claude();
  if (!anthropic) return { error: NO_KEY };
  const supabase = await createClient();
  const [{ data: team }, { data: settings }, digest, extra] = await Promise.all([
    supabase.from("agents").select("id, name").in("id", ADVISORS),
    supabase.from("prospect_settings").select("knowledge").eq("business_id", biz.id).maybeSingle(),
    businessDigest(biz, 28),
    agent === "conseil_web" ? webContext(biz) : businessContext(biz),
  ]);
  const name = team?.find((a) => a.id === agent)?.name ?? (agent === "conseil_web" ? "Prab" : "Enzo");
  const today = new Intl.DateTimeFormat("fr-CH", { timeZone: "Europe/Zurich", dateStyle: "full" }).format(new Date());

  try {
    const response = await anthropic.beta.messages.parse({
      model: MODEL,
      max_tokens: 6000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "medium", format: betaZodOutputFormat(schema) },
      system: `Tu t'appelles ${name}. Tu fais partie de l'équipe de Bastien, fondateur de ${biz.name}. ${ROLE[agent]}

Règles :
- Uniquement les chiffres fournis. N'invente jamais un chiffre, une tendance ni une donnée. Si une donnée manque, dis-le dans donnees_manquantes au lieu de deviner.
- Compare toujours à la période précédente pour dire si c'est bien. Peu de données = conclusions prudentes.
- Français, tutoiement, direct, concret, comme un jeune conseiller motivé qui parle à son patron. Pas d'emoji. Phrases courtes.
- Verdict : « bien » si ça progresse nettement, « correct » si ça tient mais doit être poussé, « a_surveiller » si un chiffre clé baisse ou bloque.

${DIGEST_GUIDE}`,
      messages: [
        {
          role: "user",
          content: `Nous sommes le ${today}. Donne ton avis sur ${biz.name}.

Ce que l'entreprise propose :
${(settings?.knowledge ?? "").slice(0, 6000) || "(fiche produit vide)"}

Tableau de bord (28 derniers jours contre les 28 précédents) :
${JSON.stringify(digest)}

Tes données détaillées :
${JSON.stringify(extra)}`,
        },
      ],
    });
    const parsed = response.parsed_output;
    if (!parsed) return { error: "L'avis n'a pas pu être rédigé." };
    const { verdict, ...content } = parsed;
    content.priorites = content.priorites.slice(0, 3);
    const { data, error } = await supabase
      .from("advisor_notes")
      .insert({ agent, business_id: biz.id, verdict, content })
      .select("id, agent, verdict, content, created_at")
      .single();
    if (error || !data) return { error: "Avis rédigé mais pas enregistré." };
    await supabase.from("agent_logs").insert({ agent, business_id: biz.id, message: `Avis rendu : ${content.titre}`.slice(0, 1000) });
    return { note: data as AdvisorNote };
  } catch (e) {
    return { error: friendlyError(e) };
  }
}

/** Dernier avis de chaque conseiller, plus les précédents pour l'historique. */
export async function advisorNotes(limit = 6): Promise<Map<AdvisorId, AdvisorNote[]>> {
  const supabase = await createClient();
  const { data } = await supabase.from("advisor_notes").select("id, agent, verdict, content, created_at").order("created_at", { ascending: false }).limit(limit * 2);
  const out = new Map<AdvisorId, AdvisorNote[]>(ADVISORS.map((a) => [a, []]));
  for (const n of (data ?? []) as AdvisorNote[]) out.get(n.agent)?.push(n);
  return out;
}
