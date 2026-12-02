import "server-only";
import { createClient } from "@/lib/supabase/server";

export type ProspectStatus =
  | "new"
  | "no_email"
  | "not_relevant"
  | "to_review"
  | "approved"
  | "contacted"
  | "replied"
  | "interested"
  | "not_interested"
  | "unsubscribed"
  | "bounced"
  | "skipped"
  | "customer"
  | "error";

export type Prospect = {
  id: string;
  name: string;
  category: string | null;
  address: string | null;
  city: string | null;
  website: string | null;
  phone: string | null;
  email: string | null;
  rating: number | null;
  reviews: number | null;
  language: "fr" | "de" | "it";
  score: number | null;
  summary: string | null;
  angle: string | null;
  status: ProspectStatus;
  error: string | null;
  last_contact_at: string | null;
  created_at: string;
  /** Artisan (Léa, Marc, Salma) ou fiduciaire (Chloé). */
  segment: "metier" | "fiduciaire";
};

export type ProspectMessage = {
  id: string;
  prospect_id: string;
  step: number | null;
  direction: "out" | "in";
  subject: string;
  body: string;
  status: "draft" | "approved" | "sent" | "failed" | "cancelled" | "received";
  scheduled_at: string | null;
  sent_at: string | null;
  label: string | null;
  error: string | null;
  created_at: string;
};

export type ProspectSettings = {
  business_id: string;
  enabled: boolean;
  mode: "review" | "auto";
  daily_limit: number;
  followup_days: number[];
  pitch: string;
  signature: string;
  signature_html: string;
  /** Démo en ligne envoyée dans les e-mails (le prospect regarde et s'inscrit seul). */
  demo_url: string | null;
  /** Heure exacte du prochain e-mail (compte à rebours). */
  next_send_at: string | null;
  places_connected: boolean;
  mail_email: string | null;
  mail_from_name: string | null;
  mail_username: string | null;
  smtp_host: string | null;
  smtp_port: number | null;
  imap_host: string | null;
  imap_port: number | null;
  mail_status: "none" | "connected" | "error";
  mail_error: string | null;
  /** Recherches Google Maps faites ce mois (plafonnées pour rester dans la part gratuite). */
  places_calls_month: number;
  /** Chloé : e-mails par jour aux fiduciaires, lien donné, fiche de l'offre et prochain envoi. */
  fiduciary_daily_limit: number;
  fiduciary_url: string | null;
  fiduciary_knowledge: string;
  fiduciary_next_send_at: string | null;
};

export type ProspectSearch = { id: string; query: string; language: "fr" | "de" | "it"; enabled: boolean; exhausted: boolean; found: number; last_run_at: string | null };

export const STATUS_LABEL: Record<ProspectStatus, string> = {
  new: "À analyser",
  no_email: "Sans e-mail",
  not_relevant: "Hors cible",
  to_review: "À valider",
  approved: "Validé",
  contacted: "Contacté",
  replied: "A répondu",
  interested: "Intéressé",
  not_interested: "Pas intéressé",
  unsubscribed: "Ne plus contacter",
  bounced: "Adresse invalide",
  skipped: "Écarté",
  customer: "Client",
  error: "Erreur",
};

const SETTINGS_COLUMNS =
  "business_id, enabled, mode, daily_limit, followup_days, pitch, signature, signature_html, demo_url, next_send_at, places_key_ref, mail_email, mail_from_name, mail_username, smtp_host, smtp_port, imap_host, imap_port, mail_status, mail_error, places_month, places_calls, fiduciary_daily_limit, fiduciary_url, fiduciary_knowledge, fiduciary_next_send_at";

export async function prospectSettings(businessId: string): Promise<ProspectSettings> {
  const supabase = await createClient();
  const { data } = await supabase.from("prospect_settings").select(SETTINGS_COLUMNS).eq("business_id", businessId).maybeSingle();
  const { places_key_ref, places_month, places_calls, ...rest } = (data ?? {}) as Record<string, unknown>;
  const month = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Zurich", year: "numeric", month: "2-digit" }).format(new Date()).slice(0, 7);
  return {
    business_id: businessId,
    enabled: false,
    mode: "review",
    daily_limit: 15,
    followup_days: [4],
    pitch: "",
    signature: "",
    signature_html: "",
    demo_url: null,
    next_send_at: null,
    mail_email: null,
    mail_from_name: null,
    mail_username: null,
    smtp_host: null,
    smtp_port: 465,
    imap_host: null,
    imap_port: 993,
    mail_status: "none",
    mail_error: null,
    fiduciary_daily_limit: 2,
    fiduciary_url: "https://accounting.cantia.ch",
    fiduciary_knowledge: "",
    fiduciary_next_send_at: null,
    ...(rest as Partial<ProspectSettings>),
    places_connected: !!places_key_ref,
    places_calls_month: places_month === month ? Number(places_calls ?? 0) : 0,
  };
}

const PROSPECT_COLUMNS = "id, name, category, address, city, website, phone, email, rating, reviews, language, score, summary, angle, status, error, last_contact_at, created_at, segment";

export async function listProspects(businessId: string, statuses?: ProspectStatus[], limit = 300, segment?: Prospect["segment"]): Promise<Prospect[]> {
  const supabase = await createClient();
  let q = supabase.from("prospects").select(PROSPECT_COLUMNS).eq("business_id", businessId).order("updated_at", { ascending: false }).limit(limit);
  if (statuses?.length) q = q.in("status", statuses);
  if (segment) q = q.eq("segment", segment);
  const { data } = await q;
  return (data ?? []) as Prospect[];
}

export async function getProspect(id: string): Promise<(Prospect & { business_id: string; messages: ProspectMessage[] }) | null> {
  const supabase = await createClient();
  const { data } = await supabase.from("prospects").select(`${PROSPECT_COLUMNS}, business_id`).eq("id", id).maybeSingle();
  if (!data) return null;
  const { data: messages } = await supabase.from("prospect_messages").select("*").eq("prospect_id", id).order("step", { ascending: true, nullsFirst: false }).order("created_at");
  return { ...(data as Prospect & { business_id: string }), messages: (messages ?? []) as ProspectMessage[] };
}

/** File de validation : prospects « à valider » avec leur séquence de messages. */
export async function reviewQueue(businessId: string, limit = 20) {
  const supabase = await createClient();
  const { data: prospects } = await supabase
    .from("prospects")
    .select(PROSPECT_COLUMNS)
    .eq("business_id", businessId)
    .eq("status", "to_review")
    .order("score", { ascending: false })
    .limit(limit);
  const list = (prospects ?? []) as Prospect[];
  if (!list.length) return [];
  const { data: messages } = await supabase
    .from("prospect_messages")
    .select("*")
    .in(
      "prospect_id",
      list.map((p) => p.id),
    )
    .eq("status", "draft")
    .order("step");
  const byProspect = new Map<string, ProspectMessage[]>();
  for (const m of (messages ?? []) as ProspectMessage[]) byProspect.set(m.prospect_id, [...(byProspect.get(m.prospect_id) ?? []), m]);
  return list.map((p) => ({ ...p, messages: byProspect.get(p.id) ?? [] }));
}

export async function pipelineStats(businessId: string) {
  const supabase = await createClient();
  const { data } = await supabase.from("prospects").select("status").eq("business_id", businessId).limit(10000);
  const counts = new Map<string, number>();
  for (const r of data ?? []) counts.set(r.status, (counts.get(r.status) ?? 0) + 1);
  const since = new Date(Date.now() - 30 * 86400_000).toISOString();
  const { count: sent30 } = await supabase
    .from("prospect_messages")
    .select("id", { count: "exact", head: true })
    .eq("business_id", businessId)
    .eq("direction", "out")
    .eq("status", "sent")
    .gte("sent_at", since);
  const { count: replies30 } = await supabase
    .from("prospect_messages")
    .select("id", { count: "exact", head: true })
    .eq("business_id", businessId)
    .eq("direction", "in")
    .neq("label", "auto_reply")
    .gte("sent_at", since);
  const midnight = new Date(`${new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Zurich" }).format(new Date())}T00:00:00`);
  const offset = new Date(midnight.toLocaleString("en-US", { timeZone: "Europe/Zurich" })).getTime() - midnight.getTime();
  // Envoyés aujourd'hui et prêts à partir (validés, heure venue), par segment : chacun son compte à rebours.
  const today = (segment: string) =>
    supabase
      .from("prospect_messages")
      .select("id", { count: "exact", head: true })
      .eq("business_id", businessId)
      .eq("segment", segment)
      .eq("direction", "out")
      .eq("status", "sent")
      .gte("sent_at", new Date(midnight.getTime() - offset).toISOString());
  const due = (segment: string) =>
    supabase
      .from("prospect_messages")
      .select("id", { count: "exact", head: true })
      .eq("business_id", businessId)
      .eq("segment", segment)
      .eq("direction", "out")
      .eq("status", "approved")
      .lte("scheduled_at", new Date().toISOString());
  const [{ count: sentToday }, { count: ready }, { count: fidSentToday }, { count: fidReady }] = await Promise.all([today("metier"), due("metier"), today("fiduciaire"), due("fiduciaire")]);
  const c = (...s: string[]) => s.reduce((a, k) => a + (counts.get(k) ?? 0), 0);
  return {
    total: data?.length ?? 0,
    toReview: c("to_review"),
    contacted: c("contacted", "replied", "interested", "not_interested", "unsubscribed", "bounced", "customer"),
    interested: c("interested"),
    customers: c("customer"),
    toCall: c("no_email"),
    queued: c("new"),
    sent30: sent30 ?? 0,
    replies30: replies30 ?? 0,
    sentToday: sentToday ?? 0,
    ready: ready ?? 0,
    fidSentToday: fidSentToday ?? 0,
    fidReady: fidReady ?? 0,
  };
}

export type InboxThread = {
  prospect: Pick<Prospect, "id" | "name" | "city" | "email" | "status">;
  last: Pick<ProspectMessage, "direction" | "subject" | "body" | "label" | "status"> & { at: string };
  count: number;
  replies: number;
};

/** Conversations comme dans une boîte mail : dernier message en tête, réponses reçues d'abord. */
export async function inbox(businessId: string, filter: "all" | "replies" = "all"): Promise<InboxThread[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("prospect_messages")
    .select("prospect_id, direction, subject, body, label, status, sent_at, created_at, prospects(id, name, city, email, status)")
    .eq("business_id", businessId)
    .in("status", ["sent", "received", "failed"])
    .order("sent_at", { ascending: false, nullsFirst: false })
    .limit(800);
  const threads = new Map<string, InboxThread>();
  for (const m of (data ?? []) as unknown as (ProspectMessage & { sent_at: string | null; prospects: InboxThread["prospect"] | null })[]) {
    if (!m.prospects) continue;
    const t = threads.get(m.prospect_id);
    if (t) {
      t.count++;
      if (m.direction === "in") t.replies++;
      continue;
    }
    threads.set(m.prospect_id, {
      prospect: m.prospects,
      last: { direction: m.direction, subject: m.subject, body: m.body, label: m.label, status: m.status, at: m.sent_at ?? m.created_at },
      count: 1,
      replies: m.direction === "in" ? 1 : 0,
    });
  }
  const list = [...threads.values()];
  return filter === "replies" ? list.filter((t) => t.replies > 0) : list;
}

export async function listSearches(businessId: string): Promise<ProspectSearch[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("prospect_searches")
    .select("id, query, language, enabled, exhausted, found, last_run_at")
    .eq("business_id", businessId)
    .order("language")
    .order("query");
  return (data ?? []) as ProspectSearch[];
}
