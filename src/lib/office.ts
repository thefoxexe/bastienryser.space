import "server-only";
import { createClient } from "@/lib/supabase/server";

/**
 * Le « bureau » de l'accueil : chaque automatisation du panel est un employé, avec son état réel
 * (au travail, en attente, en pause, en alerte) et ce qu'il a fait dans les dernières 24 heures.
 * Tous les chiffres viennent des tables du panel ; rien n'est simulé.
 */

export type AgentStatus = "working" | "waiting" | "idle" | "alert" | "off";

export type Agent = {
  id: string;
  name: string;
  role: string;
  color: string;
  status: AgentStatus;
  /** Ce que l'agent a fait dans les dernières 24 h (ou pourquoi il ne fait rien). */
  today: string;
  /** Dernière action réelle. */
  lastAt: string | null;
  href: string;
  /** Agent à qui il passe son travail (déplacement animé quand il produit quelque chose). */
  handoff: string | null;
};

export type OfficeEvent = { agent: string; text: string; at: string };

export type OfficeState = { agents: Agent[]; events: OfficeEvent[]; generatedAt: string };

const WORKING_MS = 12 * 60_000;
const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;

function statusOf(lastAt: string | null, opts: { off?: boolean; alert?: boolean; waiting?: boolean } = {}): AgentStatus {
  if (opts.off) return "off";
  if (opts.alert) return "alert";
  if (lastAt && Date.now() - new Date(lastAt).getTime() < WORKING_MS) return "working";
  if (opts.waiting) return "waiting";
  return "idle";
}

const latest = (...dates: (string | null | undefined)[]) => dates.filter((d): d is string => !!d).sort().at(-1) ?? null;

export async function officeState(prospectSlug: string | null): Promise<OfficeState> {
  const supabase = await createClient();
  const since = new Date(Date.now() - 86400_000).toISOString();
  const count = (q: PromiseLike<{ count: number | null }>) => Promise.resolve(q).then((r) => r.count ?? 0);
  const lastOf = (table: string, column: string, filter?: (q: ReturnType<typeof base>) => ReturnType<typeof base>) => {
    let q = base(table, column);
    if (filter) q = filter(q);
    return Promise.resolve(q.order(column, { ascending: false }).limit(1).maybeSingle()).then((r) => (r.data as Record<string, string> | null)?.[column] ?? null);
  };
  function base(table: string, column: string) {
    return supabase.from(table).select(column).not(column, "is", null);
  }

  const [
    settings,
    found24,
    foundLast,
    analysed24,
    analysedLast,
    pendingAnalyse,
    toReview,
    sent24,
    sentLast,
    replies24,
    repliesLast,
    published24,
    publishedLast,
    publishing,
    heartbeats,
    veilleOn,
    veille24,
    veilleLast,
    checksLast,
    downNow,
    activity,
  ] = await Promise.all([
    supabase.from("prospect_settings").select("enabled, mail_status, places_key_ref").eq("enabled", true),
    count(supabase.from("prospects").select("id", { count: "exact", head: true }).gte("created_at", since)),
    lastOf("prospects", "created_at"),
    count(supabase.from("prospects").select("id", { count: "exact", head: true }).neq("status", "new").gte("updated_at", since)),
    lastOf("prospects", "updated_at", (q) => q.neq("status", "new")),
    count(supabase.from("prospects").select("id", { count: "exact", head: true }).eq("status", "new")),
    count(supabase.from("prospects").select("id", { count: "exact", head: true }).eq("status", "to_review")),
    count(supabase.from("prospect_messages").select("id", { count: "exact", head: true }).eq("direction", "out").eq("status", "sent").gte("sent_at", since)),
    lastOf("prospect_messages", "sent_at", (q) => q.eq("direction", "out").eq("status", "sent")),
    count(supabase.from("prospect_messages").select("id", { count: "exact", head: true }).eq("direction", "in").gte("sent_at", since)),
    lastOf("prospect_messages", "sent_at", (q) => q.eq("direction", "in")),
    count(supabase.from("post_targets").select("id", { count: "exact", head: true }).eq("status", "published").gte("published_at", since)),
    lastOf("post_targets", "published_at", (q) => q.eq("status", "published")),
    count(supabase.from("post_targets").select("id", { count: "exact", head: true }).eq("status", "publishing")),
    supabase.from("system_heartbeats").select("job, last_run_at, last_ok, last_detail"),
    count(supabase.from("veille_settings").select("business_id", { count: "exact", head: true }).eq("enabled", true)),
    count(supabase.from("veille_items").select("id", { count: "exact", head: true }).eq("status", "sent").gte("sent_at", since)),
    lastOf("veille_items", "sent_at", (q) => q.eq("status", "sent")),
    lastOf("site_checks", "checked_at"),
    // Dernière vérification de chaque site : en panne si elle a échoué.
    supabase.from("site_checks").select("url, ok, checked_at").gte("checked_at", new Date(Date.now() - 30 * 60_000).toISOString()).order("checked_at", { ascending: false }).limit(200),
    supabase.from("activity_log").select("kind, message, created_at").gte("created_at", since).order("created_at", { ascending: false }).limit(40),
  ]);

  const prospecting = (settings.data ?? []).length > 0;
  const mailReady = (settings.data ?? []).some((s) => s.mail_status === "connected");
  const placesReady = (settings.data ?? []).some((s) => !!s.places_key_ref);
  const beat = new Map((heartbeats.data ?? []).map((h) => [h.job, h]));
  const sync = beat.get("sync-connectors");
  const latestBySite = new Map<string, boolean>();
  for (const c of downNow.data ?? []) if (!latestBySite.has(c.url)) latestBySite.set(c.url, c.ok);
  const down = [...latestBySite.values()].filter((ok) => !ok).length;
  const prospectHref = prospectSlug ? `/b/${prospectSlug}/prospection` : "/";

  const agents: Agent[] = [
    {
      id: "chercheur",
      name: "Léa",
      role: "Chercheuse",
      color: "#5b8def",
      status: statusOf(foundLast, { off: !prospecting || !placesReady }),
      today: !prospecting ? "Attend l'activation de la prospection" : !placesReady ? "Attend la clé Google Maps" : found24 ? `${plural(found24, "entreprise trouvée", "entreprises trouvées")} sur Google Maps` : "Réserve pleine, en veille",
      lastAt: foundLast,
      href: `${prospectHref}/recherches`,
      handoff: "analyste",
    },
    {
      id: "analyste",
      name: "Marc",
      role: "Analyste",
      color: "#8b6fd6",
      status: statusOf(analysedLast, { off: !prospecting, waiting: pendingAnalyse > 0 }),
      today: !prospecting ? "En pause" : analysed24 ? `${plural(analysed24, "site lu", "sites lus")} · ${pendingAnalyse} en file` : pendingAnalyse ? `${pendingAnalyse} sites à lire` : "Rien à analyser",
      lastAt: analysedLast,
      href: prospectHref,
      handoff: "commercial",
    },
    {
      id: "commercial",
      name: "Sofia",
      role: "Commerciale",
      color: "#e0864f",
      status: statusOf(sentLast, { off: !prospecting || !mailReady, waiting: toReview > 0 }),
      today: !prospecting ? "En pause" : !mailReady ? "Attend la boîte mail d'envoi" : `${plural(sent24, "e-mail envoyé", "e-mails envoyés")}${toReview ? ` · ${toReview} à ta validation` : ""}`,
      lastAt: sentLast,
      href: prospectHref,
      handoff: "courrier",
    },
    {
      id: "courrier",
      name: "Noah",
      role: "Courrier",
      color: "#3fb59a",
      status: statusOf(repliesLast, { off: !prospecting || !mailReady }),
      today: !prospecting || !mailReady ? "En pause" : replies24 ? plural(replies24, "réponse triée", "réponses triées") : "Aucune réponse à trier",
      lastAt: repliesLast,
      href: prospectHref,
      handoff: "ceo",
    },
    {
      id: "community",
      name: "Emma",
      role: "Community manager",
      color: "#d9669b",
      status: publishing ? "working" : statusOf(publishedLast),
      today: publishing ? `Publie ${plural(publishing, "post", "posts")}` : published24 ? `${plural(published24, "publication", "publications")} en ligne` : "Aucune publication aujourd'hui",
      lastAt: publishedLast,
      href: "/",
      handoff: null,
    },
    {
      id: "data",
      name: "Hugo",
      role: "Données",
      color: "#4aa3c7",
      status: statusOf(sync?.last_run_at ?? null, { alert: sync ? !sync.last_ok : false }),
      today: sync ? (sync.last_ok ? "Stripe, Whop, Google et Cloudflare à jour" : (sync.last_detail ?? "Synchronisation en erreur")) : "Jamais lancé",
      lastAt: sync?.last_run_at ?? null,
      href: "/",
      handoff: "ceo",
    },
    {
      id: "veille",
      name: "Zoé",
      role: "Veille TikTok",
      color: "#c9a23c",
      status: statusOf(veilleLast, { off: !veilleOn }),
      today: !veilleOn ? "En pause" : veille24 ? plural(veille24, "vidéo résumée sur Telegram", "vidéos résumées sur Telegram") : "Rien de nouveau",
      lastAt: veilleLast,
      href: "/",
      handoff: null,
    },
    {
      id: "vigie",
      name: "Tom",
      role: "Vigie des sites",
      color: "#7a8a99",
      status: statusOf(checksLast, { alert: down > 0 }),
      today: down ? plural(down, "site en panne", "sites en panne") : "Tous les sites répondent",
      lastAt: checksLast,
      href: "/",
      handoff: down ? "ceo" : null,
    },
  ];

  const AGENT_BY_KIND: [RegExp, string][] = [
    [/^payment\./, "ceo"],
    [/^prospect\.reply/, "courrier"],
    [/^prospect\./, "commercial"],
    [/^post\./, "community"],
    [/^(connector|account)\./, "data"],
    [/^veille\./, "veille"],
    [/^site\./, "vigie"],
  ];
  const events: OfficeEvent[] = [];
  for (const a of activity.data ?? []) {
    const agent = AGENT_BY_KIND.find(([re]) => re.test(a.kind))?.[1];
    if (agent) events.push({ agent, text: a.message, at: a.created_at });
  }

  return { agents, events: events.slice(0, 20), generatedAt: latest(new Date().toISOString())! };
}
