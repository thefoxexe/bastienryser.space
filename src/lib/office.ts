import "server-only";
import { createClient } from "@/lib/supabase/server";
import { backAt, DEFAULT_SCHEDULE, describeSchedule, onDuty, presenceOf, type Presence, type Schedule } from "@/lib/schedule";

/**
 * L'équipe du bureau : les six agents qui travaillent vraiment (prospection et réseaux sociaux),
 * avec leur état réel, ce qu'ils ont fait dans les dernières 24 h et leur interrupteur.
 * Tous les chiffres viennent des tables du panel ; rien n'est simulé.
 */

export type AgentId = "chercheur" | "analyste" | "commercial" | "courrier" | "community" | "fiduciaire";
export type AgentStatus = "working" | "waiting" | "idle" | "alert" | "off";

export type Agent = {
  id: AgentId;
  name: string;
  role: string;
  color: string;
  enabled: boolean;
  /** Emploi du temps et présence à son poste en ce moment. */
  schedule: Schedule;
  onDuty: boolean;
  /** Dans le bureau 3D : à son poste, à table (pause de midi) ou absent (soir, nuit, jours non travaillés). */
  presence: Presence;
  status: AgentStatus;
  /** Ce qu'il fait en ce moment, ou pourquoi il ne fait rien. */
  today: string;
  lastAt: string | null;
  href: string;
  /** À qui il passe son travail (déplacement animé quand il vient de produire quelque chose). */
  handoff: AgentId | "ceo" | null;
};

export type OfficeEvent = { agent: AgentId | "ceo"; text: string; at: string };

export type OfficeStats = {
  found30: number;
  emails30: number;
  contacted30: number;
  replies30: number;
  interested: number;
  scheduledPosts: number;
  published30: number;
};

export type OfficeState = { agents: Agent[]; events: OfficeEvent[]; stats: OfficeStats; generatedAt: string; /** Heure exacte du prochain e-mail de la commerciale. */ nextSendAt?: string | null };

export const AGENT_META: Record<AgentId, { name: string; role: string; color: string; job: string }> = {
  chercheur: { name: "Léa", role: "Chercheuse", color: "#5b8def", job: "Cherche chaque jour des entreprises sur Google Maps (900 recherches gratuites par mois, réparties sur tous les jours)." },
  analyste: { name: "Marc", role: "Analyste", color: "#8b6fd6", job: "Lit le site de chaque entreprise trouvée, récupère l'e-mail et écarte tes clients actuels. Gratuit, sans IA." },
  commercial: { name: "Salma", role: "Commerciale", color: "#e0864f", job: "Rédige avec l'IA un e-mail personnalisé et une relance, puis les envoie en semaine entre 8 h et 17 h 30, à des heures variées." },
  courrier: { name: "Noah", role: "Courrier", color: "#3fb59a", job: "Lit les réponses, les classe (intéressé, plus tard, stop…), arrête les relances et te prévient sur ton téléphone." },
  community: { name: "Emma", role: "Community manager", color: "#d9669b", job: "Publie tes posts programmés sur tous les réseaux, à l'heure prévue." },
  fiduciaire: {
    name: "Chloé",
    role: "Partenariats fiduciaires",
    color: "#4f9a6a",
    job: "À mi-temps : cherche des fiduciaires, lit leur site et leur propose Cantia Accounting (gratuit pour elles, 20 % sur les clients qu'elles amènent). 2 e-mails par jour au plus.",
  },
};

const WORKING_MS = 15 * 60_000;
const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;
const recent = (iso: string | null) => !!iso && Date.now() - new Date(iso).getTime() < WORKING_MS;

function officeHoursNow() {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Zurich", weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false })
      .formatToParts(new Date())
      .map((p) => [p.type, p.value]),
  );
  const minutes = (Number(parts.hour) % 24) * 60 + Number(parts.minute);
  return parts.weekday !== "Sat" && parts.weekday !== "Sun" && minutes >= 480 && minutes <= 1050;
}

export async function officeState(prospectSlug: string | null): Promise<OfficeState> {
  const supabase = await createClient();
  const since = new Date(Date.now() - 86400_000).toISOString();
  const since30 = new Date(Date.now() - 30 * 86400_000).toISOString();
  const count = (q: PromiseLike<{ count: number | null }>) => Promise.resolve(q).then((r) => r.count ?? 0);
  const lastLog = (agent: AgentId) =>
    Promise.resolve(supabase.from("agent_logs").select("created_at, message, level").eq("agent", agent).order("created_at", { ascending: false }).limit(1).maybeSingle()).then(
      (r) => r.data as { created_at: string; message: string; level: string } | null,
    );

  const [
    agentsRes,
    settingsRes,
    logs,
    found24,
    pendingRead,
    qualified,
    toReview,
    approved,
    sent24,
    replies24,
    published24,
    publishing,
    scheduled,
    contacted30,
    replies30,
    interested,
    published30,
    recentLogs,
    found30,
    emails30,
  ] = await Promise.all([
    supabase.from("agents").select("id, enabled, name, schedule"),
    supabase
      .from("prospect_settings")
      .select("enabled, mail_status, places_key_ref, places_calls, places_month, places_day, places_day_calls, next_send_at, daily_limit, fiduciary_daily_limit, fiduciary_next_send_at")
      .eq("enabled", true),
    Promise.all((Object.keys(AGENT_META) as AgentId[]).map(lastLog)),
    count(supabase.from("prospects").select("id", { count: "exact", head: true }).gte("created_at", since)),
    count(supabase.from("prospects").select("id", { count: "exact", head: true }).eq("segment", "metier").eq("status", "new")),
    count(supabase.from("prospects").select("id", { count: "exact", head: true }).eq("segment", "metier").eq("status", "qualified")),
    count(supabase.from("prospects").select("id", { count: "exact", head: true }).eq("status", "to_review")),
    count(supabase.from("prospect_messages").select("id", { count: "exact", head: true }).eq("direction", "out").eq("status", "approved")),
    count(supabase.from("prospect_messages").select("id", { count: "exact", head: true }).eq("direction", "out").eq("status", "sent").gte("sent_at", since)),
    count(supabase.from("prospect_messages").select("id", { count: "exact", head: true }).eq("direction", "in").gte("sent_at", since)),
    count(supabase.from("post_targets").select("id", { count: "exact", head: true }).eq("status", "published").gte("published_at", since)),
    count(supabase.from("post_targets").select("id", { count: "exact", head: true }).eq("status", "publishing")),
    count(supabase.from("posts").select("id", { count: "exact", head: true }).eq("status", "scheduled").gte("scheduled_at", new Date(Date.now() - 3600_000).toISOString())),
    count(supabase.from("prospect_messages").select("id", { count: "exact", head: true }).eq("direction", "out").eq("status", "sent").eq("step", 0).gte("sent_at", since30)),
    count(supabase.from("prospect_messages").select("id", { count: "exact", head: true }).eq("direction", "in").neq("label", "auto_reply").gte("sent_at", since30)),
    count(supabase.from("prospects").select("id", { count: "exact", head: true }).eq("status", "interested")),
    count(supabase.from("post_targets").select("id", { count: "exact", head: true }).eq("status", "published").gte("published_at", since30)),
    supabase.from("agent_logs").select("agent, message, level, created_at").gte("created_at", since).order("created_at", { ascending: false }).limit(30),
    count(supabase.from("prospects").select("id", { count: "exact", head: true }).gte("created_at", since30)),
    count(supabase.from("prospects").select("id", { count: "exact", head: true }).gte("created_at", since30).not("email", "is", null)),
  ]);
  // Chloé : ses fiduciaires à elle (réserve, à valider, envoyées en 24 h).
  const [fidStock, fidReview, fidSent24, fidContacted] = await Promise.all([
    count(supabase.from("prospects").select("id", { count: "exact", head: true }).eq("segment", "fiduciaire").in("status", ["new", "qualified"])),
    count(supabase.from("prospects").select("id", { count: "exact", head: true }).eq("segment", "fiduciaire").eq("status", "to_review")),
    count(supabase.from("prospect_messages").select("id", { count: "exact", head: true }).eq("segment", "fiduciaire").eq("direction", "out").eq("status", "sent").gte("sent_at", since)),
    count(supabase.from("prospects").select("id", { count: "exact", head: true }).eq("segment", "fiduciaire").in("status", ["contacted", "replied", "interested"])),
  ]);

  const enabled = new Map((agentsRes.data ?? []).map((a) => [a.id as string, a.enabled as boolean]));
  const isOn = (id: AgentId) => enabled.get(id) ?? true;
  const schedules = new Map((agentsRes.data ?? []).map((a) => [a.id as string, (a.schedule as Schedule | null) ?? DEFAULT_SCHEDULE]));
  const names = new Map((agentsRes.data ?? []).filter((a) => a.name).map((a) => [a.id as string, a.name as string]));
  const settings = settingsRes.data ?? [];
  const prospecting = settings.length > 0;
  const mailReady = settings.some((s) => s.mail_status === "connected");
  const placesReady = settings.some((s) => !!s.places_key_ref);
  const mailError = settings.some((s) => s.mail_status === "error");
  const month = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Zurich", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const calls = settings.reduce((a, s) => a + (s.places_month === month.slice(0, 7) ? (s.places_calls ?? 0) : 0), 0);
  const callsToday = settings.reduce((a, s) => a + (s.places_day === month ? (s.places_day_calls ?? 0) : 0), 0);
  const [lea, marc, sofia, noah, emma, chloe] = logs;
  // Réserve pleine : 5 jours d'envois devant soi, Léa ne cherche plus (voir la fonction prospect).
  const dailyLimit = settings.reduce((a, x) => a + Number(x.daily_limit ?? 15), 0) || 15;
  const stockFull = pendingRead + qualified >= dailyLimit * 5;
  const readyFull = qualified >= dailyLimit * 3;
  const href = prospectSlug ? `/b/${prospectSlug}/prospection` : "/equipe";
  const office = officeHoursNow();
  const fmtNext = (iso: string | null) =>
    iso ? new Intl.DateTimeFormat("fr-CH", { timeZone: "Europe/Zurich", weekday: new Date(iso).getTime() - Date.now() > 20 * 3600_000 ? "short" : undefined, hour: "2-digit", minute: "2-digit" }).format(new Date(iso)) : null;
  const fidLimit = settings.reduce((a, x) => a + Number(x.fiduciary_daily_limit ?? 0), 0);
  const fidNext = fmtNext(settings.map((x) => x.fiduciary_next_send_at as string | null).filter(Boolean).sort()[0] ?? null);
  const nextIso = settings.map((x) => x.next_send_at as string | null).filter(Boolean).sort()[0] ?? null;
  const nextAt = nextIso ? new Intl.DateTimeFormat("fr-CH", { timeZone: "Europe/Zurich", weekday: new Date(nextIso).getTime() - Date.now() > 20 * 3600_000 ? "short" : undefined, hour: "2-digit", minute: "2-digit" }).format(new Date(nextIso)) : null;

  const agent = (id: AgentId, rest: Omit<Agent, "id" | "name" | "role" | "color" | "enabled" | "schedule" | "onDuty" | "presence">): Agent => {
    const on = isOn(id);
    const schedule = schedules.get(id) ?? DEFAULT_SCHEDULE;
    const duty = onDuty(schedule);
    const presence = presenceOf(schedule);
    return {
      id,
      ...AGENT_META[id],
      name: names.get(id) ?? AGENT_META[id].name,
      enabled: on,
      schedule,
      onDuty: duty,
      presence,
      ...rest,
      // Hors de ses horaires, il ne travaille pas (et ne coûte rien).
      status: !on || !duty ? "off" : rest.status,
      today: !on
        ? "Éteint depuis la page Équipe"
        : presence === "lunch"
          ? `Pause de midi · reprend ${backAt(schedule)}`
          : !duty
            ? `Pas au bureau · revient ${backAt(schedule)} (${describeSchedule(schedule)})`
            : rest.today,
    };
  };

  const agents: Agent[] = [
    agent("chercheur", {
      status: !prospecting || !placesReady ? "off" : lea?.level === "error" && recent(lea.created_at) ? "alert" : calls >= 900 ? "idle" : "working",
      today: !prospecting
        ? "Attend l'activation de la prospection"
        : !placesReady
          ? "Attend la clé Google Maps"
          : calls >= 900
            ? "Quota gratuit du mois atteint : reprend le 1er"
            : stockFull
              ? `Réserve pleine (${pendingRead + qualified} en attente) : elle avance tranquillement, une recherche de temps en temps`
            : `${plural(found24, "entreprise trouvée", "entreprises trouvées")} en 24 h · ${callsToday} recherche${callsToday > 1 ? "s" : ""} aujourd'hui · ${calls}/900 ce mois`,
      lastAt: lea?.created_at ?? null,
      href: `${href}/recherches`,
      handoff: "analyste",
    }),
    agent("analyste", {
      status: !prospecting ? "off" : pendingRead > 0 ? "working" : "idle",
      today: !prospecting
        ? "En pause"
        : readyFull
          ? `${qualified} entreprises prêtes pour Salma : il lit un site de temps en temps${pendingRead ? ` (${pendingRead} en file)` : ""}`
          : pendingRead
            ? `${pendingRead} site${pendingRead > 1 ? "s" : ""} à lire · ${qualified} entreprise${qualified > 1 ? "s" : ""} prête${qualified > 1 ? "s" : ""}`
            : `File vide · ${qualified} entreprises prêtes pour la commerciale`,
      lastAt: marc?.created_at ?? null,
      href,
      handoff: "commercial",
    }),
    agent("commercial", {
      status: !prospecting || !mailReady ? "off" : mailError ? "alert" : (office && approved > 0) || recent(sofia?.created_at ?? null) ? "working" : toReview > 0 ? "waiting" : "idle",
      today: !prospecting
        ? "En pause"
        : !mailReady
          ? "Attend la boîte mail d'envoi"
          : `${plural(sent24, "e-mail envoyé", "e-mails envoyés")} en 24 h${toReview ? ` · ${toReview} à ta validation` : ""}${nextAt ? ` · prochain à ${nextAt}` : !office ? " · reprend en semaine à 8 h" : ""}`,
      lastAt: sofia?.created_at ?? null,
      href: `${href}/boite`,
      handoff: "courrier",
    }),
    agent("courrier", {
      // Il surveille la boîte en continu pendant ses heures : c'est son travail.
      status: !prospecting || !mailReady ? "off" : mailError ? "alert" : "working",
      today: !prospecting || !mailReady ? "En pause" : replies24 ? `${plural(replies24, "réponse triée", "réponses triées")} en 24 h` : "Surveille la boîte : aucune réponse en 24 h",
      lastAt: noah?.created_at ?? null,
      href: `${href}/boite`,
      handoff: "ceo",
    }),
    agent("community", {
      status: emma?.level === "error" && recent(emma.created_at) ? "alert" : publishing || scheduled ? "working" : "idle",
      today: publishing ? `Publie ${plural(publishing, "post", "posts")}` : scheduled ? `${plural(scheduled, "post programmé", "posts programmés")}${published24 ? ` · ${published24} publié${published24 > 1 ? "s" : ""} en 24 h` : ""}` : "Aucun post programmé",
      lastAt: emma?.created_at ?? null,
      href: "/",
      handoff: null,
    }),
    agent("fiduciaire", {
      status:
        !prospecting || !mailReady || fidLimit <= 0
          ? "off"
          : chloe?.level === "error" && recent(chloe.created_at)
            ? "alert"
            : fidReview > 0
              ? "waiting"
              : "working",
      today: !prospecting
        ? "En pause"
        : !mailReady
          ? "Attend la boîte mail d'envoi"
          : fidLimit <= 0
            ? "En pause : 0 e-mail par jour dans ses réglages"
            : `${plural(fidSent24, "fiduciaire contactée", "fiduciaires contactées")} en 24 h · ${fidContacted} au total · ${fidStock} en réserve${fidReview ? ` · ${fidReview} à ta validation` : ""}${fidNext ? ` · prochain à ${fidNext}` : ""}`,
      lastAt: chloe?.created_at ?? null,
      href: `${href}?segment=fiduciaire`,
      handoff: "courrier",
    }),
  ];

  const events: OfficeEvent[] = ((recentLogs.data ?? []) as { agent: AgentId; message: string; created_at: string }[])
    .filter((l) => l.agent in AGENT_META)
    .map((l) => ({ agent: l.agent, text: l.message, at: l.created_at }));

  return {
    agents,
    events: events.slice(0, 20),
    stats: { found30, emails30, contacted30, replies30, interested, scheduledPosts: scheduled, published30 },
    generatedAt: new Date().toISOString(),
    nextSendAt: settings.map((x) => x.next_send_at as string | null).filter(Boolean).sort()[0] ?? null,
  };
}
