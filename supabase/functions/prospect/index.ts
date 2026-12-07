// Prospection automatique. Toutes les 10 minutes (pg_cron), pour chaque business où elle est active :
//   1. Réponses : lit la boîte mail (IMAP), classe chaque réponse (Claude), arrête les relances, prévient sur l'app.
//   2. Envoi : envoie les e-mails validés et dus, en heures de bureau, sans dépasser le plafond du jour.
//   3. Recherche : trouve de nouvelles entreprises sur Google Maps quand la réserve baisse.
//   4. Analyse : lit le site de chaque entreprise, trouve l'e-mail, rédige la séquence (premier e-mail + 2 relances).
// Depuis le panel (admin) : places_connect, mail_connect, run, reply.
// Public : ?stop=<jeton> (lien « ne plus me contacter », aussi en un clic depuis Gmail/Outlook).
// La clé Google Maps et le mot de passe de la boîte restent dans Vault et ne quittent jamais cette fonction.

import type { SupabaseClient } from "npm:@supabase/supabase-js@2.118.0";
import { SUPABASE_URL } from "../_shared/env.ts";
import { classifyReply, type Draft, draftPartnerSequence, draftSequence, obviousAutoReply } from "../_shared/prospect-ai.ts";
import { domainOf, PlacesError, placesTest, readSite, searchPlaces, tooLarge } from "../_shared/prospect-find.ts";
import { defaultSearches, fiduciarySearches } from "../_shared/prospect-searches.ts";
import { addWorkMinutes, DEFAULT_SCHEDULE, nextWorkStart, onDuty, type Schedule, workdaysLeftInMonth, workdayProgress } from "../_shared/schedule.ts";
import { fetchReplies, htmlEmail, htmlToText, type MailBox, sendMail, testMailBox } from "../_shared/prospect-mail.ts";
import { sendAll } from "../_shared/push.ts";
import { adminClient, authorize, heartbeat, isAdminRequest, json, logActivity, readToken, storeToken } from "../_shared/supabase.ts";

type Settings = {
  business_id: string;
  enabled: boolean;
  mode: "review" | "auto";
  daily_limit: number;
  followup_days: number[];
  pitch: string;
  signature: string;
  places_key_ref: string | null;
  mail_email: string | null;
  mail_from_name: string | null;
  mail_username: string | null;
  smtp_host: string | null;
  smtp_port: number | null;
  imap_host: string | null;
  imap_port: number | null;
  mail_secret_ref: string | null;
  mail_status: string;
  imap_last_uid: number | null;
  last_discovery_on: string | null;
  places_month: string | null;
  places_calls: number;
  places_day: string | null;
  places_day_calls: number;
  knowledge: string;
  signature_html: string | null;
  demo_url: string | null;
  next_send_at: string | null;
  fiduciary_daily_limit: number;
  fiduciary_url: string | null;
  fiduciary_knowledge: string;
  fiduciary_next_send_at: string | null;
};

/** Signature en texte brut : la signature texte, sinon celle tirée de la signature HTML. */
const textSignature = (s: Settings) => s.signature.trim() || (s.signature_html ? htmlToText(s.signature_html) : "");

type AgentId = "chercheur" | "analyste" | "commercial" | "courrier" | "fiduciaire";

/**
 * Deux prospections en parallèle, sur la même boîte mail :
 *   metier : les artisans, par Léa, Marc et Salma (lien de la démo) ;
 *   fiduciaire : les fiduciaires, par Chloé seule, à mi-temps (lien de Cantia Accounting, 2 e-mails par jour).
 */
type Segment = "metier" | "fiduciaire";
type Seg = { segment: Segment; limit: number; nextCol: "next_send_at" | "fiduciary_next_send_at"; next: string | null; searcher: AgentId; reader: AgentId; writer: AgentId };
const metier = (s: Settings): Seg => ({ segment: "metier", limit: s.daily_limit, nextCol: "next_send_at", next: s.next_send_at, searcher: "chercheur", reader: "analyste", writer: "commercial" });
const fiduciary = (s: Settings): Seg => ({
  segment: "fiduciaire",
  limit: s.fiduciary_daily_limit ?? 0,
  nextCol: "fiduciary_next_send_at",
  next: s.fiduciary_next_send_at,
  searcher: "fiduciaire",
  reader: "fiduciaire",
  writer: "fiduciaire",
});
const segOf = (s: Settings, segment: string | null | undefined) => (segment === "fiduciaire" ? fiduciary(s) : metier(s));

/** Lien de notre site (cantia.ch), glissé dans les e-mails aux artisans. */
async function ourSiteOf(db: SupabaseClient, businessId: string) {
  const { data: biz } = await db.from("businesses").select("websites").eq("id", businessId).maybeSingle();
  const raw = ((biz?.websites as string[] | null) ?? [])[0] ?? null;
  return raw ? (raw.startsWith("http") ? raw : `https://${raw}`) : null;
}

type DraftTarget = { name: string; category: string | null; city: string | null; rating: number | null; reviews: number | null; website: string | null; language: string; site_text: string | null };

/** Rédaction selon le segment : Salma pour les artisans, Chloé pour les fiduciaires. */
function draftFor(g: Seg, s: Settings, p: DraftTarget, opts: { think: boolean; followups: number; ourSite: string | null }): Promise<Draft> {
  const company = { name: p.name, category: p.category, city: p.city, rating: p.rating, reviews: p.reviews, website: p.website };
  if (g.segment === "fiduciaire") {
    return draftPartnerSequence({
      knowledge: s.fiduciary_knowledge,
      url: s.fiduciary_url || "https://accounting.cantia.ch",
      company,
      siteText: p.site_text ?? "",
      followups: opts.followups,
      think: opts.think,
    });
  }
  return draftSequence({
    think: opts.think,
    language: p.language as Lang,
    pitch: s.pitch,
    knowledge: s.knowledge,
    signature: s.signature,
    senderName: s.mail_from_name || "",
    ourSite: opts.ourSite,
    demoUrl: s.demo_url,
    followups: opts.followups,
    company,
    siteText: p.site_text ?? "",
  });
}

/** Journal visible dans le panel (page Équipe), par agent. */
async function log(db: SupabaseClient, agent: AgentId, businessId: string, message: string, level: "info" | "warn" | "error" = "info") {
  await db.from("agent_logs").insert({ agent, business_id: businessId, level, message: message.slice(0, 1000) });
}

/**
 * Agents allumés (page Équipe) et à leur poste selon leur emploi du temps, même pour un lancement manuel :
 * hors de leurs heures, ils ne font rien (aucune lecture de boîte, aucune recherche, aucun crédit d'IA).
 */
async function agentsOn(db: SupabaseClient, _manual: boolean): Promise<{ on: Set<string>; schedules: Map<string, Schedule> }> {
  const { data } = await db.from("agents").select("id, enabled, schedule");
  const schedules = new Map((data ?? []).map((a) => [a.id as string, (a.schedule as Schedule | null) ?? DEFAULT_SCHEDULE]));
  return { on: new Set((data ?? []).filter((a) => a.enabled && onDuty(schedules.get(a.id))).map((a) => a.id)), schedules };
}

/** Réflexion activée pour cet agent (interrupteur de la page Équipe). */
async function thinks(db: SupabaseClient, id: string) {
  const { data } = await db.from("agents").select("think").eq("id", id).maybeSingle();
  return !!data?.think;
}

/** Nom d'entreprise comparable : minuscules, sans accents, sans forme juridique ni ponctuation. */
function normName(name: string) {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\b(sarl|sàrl|sa|ag|gmbh|kig|klg|sagl|snc|ltd|inc|cie|co|et fils|und söhne|& co)\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Clients actuels de l'entreprise (comptes de son application branchée) : jamais prospectés. */
async function customerNames(db: SupabaseClient, businessId: string): Promise<string[]> {
  const { data } = await db.from("connectors").select("snapshot").eq("business_id", businessId).eq("kind", "app").maybeSingle();
  const orgs = ((data?.snapshot as { organizations?: { name?: string }[] } | null)?.organizations ?? []).map((o) => normName(o.name ?? "")).filter((n) => n.length >= 4);
  // Entreprises exclues à la main (« nom:editech ») : jamais contactées, quel que soit leur nom complet.
  const { data: blocked } = await db.from("prospect_suppressions").select("value").eq("business_id", businessId).like("value", "nom:%");
  const names = (blocked ?? []).map((b) => `!${normName(String(b.value).slice(4))}`).filter((n) => n.length >= 4);
  return [...new Set([...orgs, ...names])];
}

function isCustomer(name: string, customers: string[]) {
  const n = normName(name);
  if (n.length < 4) return false;
  if (customers.some((c) => c.startsWith("!") && ` ${n} `.includes(` ${c.slice(1)} `))) return true;
  // Égalité, ou nom contenu dans l'autre s'il est assez distinctif (au moins deux mots, 8 caractères).
  const distinctive = (x: string) => x.length >= 8 && x.includes(" ");
  return customers.some((c) => c === n || (distinctive(c) && ` ${n} `.includes(` ${c} `)) || (distinctive(n) && ` ${c} `.includes(` ${n} `)));
}

type Lang = "fr" | "de" | "it";

/**
 * Plafond mensuel d'appels Google Maps : Google offre 1 000 recherches « Enterprise » par mois (site et téléphone).
 * On s'arrête avant, pour que la prospection ne coûte jamais rien.
 */
const PLACES_MONTHLY_CAP = 900;
/** Réserve visée : de quoi envoyer pendant 5 jours. Au-delà, la recherche s'arrête d'elle-même. */
const STOCK_DAYS = 5;

/** Temps maximum d'un passage (la fonction est coupée vers 150 s). */
const BUDGET_MS = 110_000;

const STOP_LINE: Record<Lang, string> = {
  fr: "Si vous ne souhaitez plus recevoir de message de ma part :",
  de: "Falls Sie keine weiteren Nachrichten von mir wünschen:",
  it: "Se non desidera ricevere altri messaggi da parte mia:",
};

const stopUrl = (token: string) => `${SUPABASE_URL}/functions/v1/prospect?stop=${token}`;

// ---------------------------------------------------------------------------
// Heure de Zurich
// ---------------------------------------------------------------------------

function zurich(d = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Zurich", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", weekday: "short", hour12: false })
      .formatToParts(d)
      .map((p) => [p.type, p.value]),
  );
  return { day: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) % 24, minute: Number(parts.minute), weekday: parts.weekday as string };
}

/** Envois du lundi au vendredi, de 8 h à 17 h 30 (heure de Zurich). */
function officeHours(d = new Date()) {
  const z = zurich(d);
  if (z.weekday === "Sat" || z.weekday === "Sun") return false;
  const minutes = z.hour * 60 + z.minute;
  return minutes >= 8 * 60 && minutes <= 17 * 60 + 30;
}

/** Date d'une relance : N jours après l'envoi ; un samedi ou un dimanche glisse au lundi, à la même heure. */
function followupAt(from: Date, days: number) {
  const d = new Date(from.getTime() + days * 86400_000);
  const wd = zurich(d).weekday;
  return new Date(d.getTime() + (wd === "Sat" ? 2 : wd === "Sun" ? 1 : 0) * 86400_000);
}

/** Début de la journée de Zurich, en UTC (pour compter les envois du jour). */
function zurichMidnightIso() {
  const now = new Date();
  const z = zurich(now);
  const elapsed = (z.hour * 60 + z.minute) * 60_000 + now.getUTCSeconds() * 1000;
  return new Date(now.getTime() - elapsed).toISOString();
}

// ---------------------------------------------------------------------------
// Boîte mail
// ---------------------------------------------------------------------------

async function mailBox(db: SupabaseClient, s: Settings): Promise<MailBox | null> {
  if (s.mail_status !== "connected" || !s.mail_secret_ref || !s.mail_email || !s.smtp_host || !s.imap_host) return null;
  const password = await readToken(db, s.mail_secret_ref);
  if (!password) return null;
  return {
    email: s.mail_email,
    fromName: s.mail_from_name || s.mail_email,
    username: s.mail_username || s.mail_email,
    password,
    smtpHost: s.smtp_host,
    smtpPort: s.smtp_port ?? 465,
    imapHost: s.imap_host,
    imapPort: s.imap_port ?? 993,
  };
}

async function suppressed(db: SupabaseClient, businessId: string, email: string | null, domain: string | null) {
  const values = [email, domain].filter((v): v is string => !!v).map((v) => v.toLowerCase());
  if (!values.length) return false;
  const { count } = await db.from("prospect_suppressions").select("value", { count: "exact", head: true }).eq("business_id", businessId).in("value", values);
  return (count ?? 0) > 0;
}

async function stopProspect(db: SupabaseClient, prospect: { id: string; business_id: string; email: string | null; domain: string | null }, reason: string) {
  await db.from("prospects").update({ status: "unsubscribed", updated_at: new Date().toISOString() }).eq("id", prospect.id);
  await db.from("prospect_messages").update({ status: "cancelled" }).eq("prospect_id", prospect.id).in("status", ["draft", "approved"]);
  const rows = [prospect.email, prospect.domain].filter((v): v is string => !!v).map((value) => ({ business_id: prospect.business_id, value: value.toLowerCase(), reason }));
  if (rows.length) await db.from("prospect_suppressions").upsert(rows, { onConflict: "business_id,value", ignoreDuplicates: true });
}

// ---------------------------------------------------------------------------
// 1. Réponses
// ---------------------------------------------------------------------------

async function processInbox(db: SupabaseClient, s: Settings, box: MailBox) {
  const { messages, lastUid } = await fetchReplies(box, s.imap_last_uid);
  let handled = 0;
  for (const m of messages) {
    if (m.from === box.email.toLowerCase()) continue;

    // Retour « adresse inexistante » : l'adresse du prospect figure dans le texte du rejet.
    if (m.bounce) {
      const emails = [...new Set((m.text.match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,24}/gi) ?? []).map((e) => e.toLowerCase()))];
      if (!emails.length) continue;
      const { data: hit } = await db.from("prospects").select("id, business_id, email, domain").eq("business_id", s.business_id).in("email", emails).limit(1).maybeSingle();
      if (hit) {
        await db.from("prospects").update({ status: "bounced", error: "Adresse e-mail refusée par le serveur du destinataire.", updated_at: new Date().toISOString() }).eq("id", hit.id);
        await db.from("prospect_messages").update({ status: "cancelled" }).eq("prospect_id", hit.id).in("status", ["draft", "approved"]);
        handled++;
      }
      continue;
    }

    // Rattachement : en-têtes de réponse d'abord, sinon l'adresse de l'expéditeur.
    const ids = [m.inReplyTo, ...m.references].filter((v): v is string => !!v);
    let prospectId: string | null = null;
    let sent: { subject: string; body: string } | null = null;
    if (ids.length) {
      const { data } = await db.from("prospect_messages").select("prospect_id, subject, body").eq("business_id", s.business_id).in("message_id", ids).limit(1).maybeSingle();
      if (data) {
        prospectId = data.prospect_id;
        sent = data;
      }
    }
    if (!prospectId && m.from) {
      const { data } = await db.from("prospects").select("id").eq("business_id", s.business_id).eq("email", m.from).limit(1).maybeSingle();
      prospectId = data?.id ?? null;
    }
    if (!prospectId) {
      // Pas un prospect (par exemple un e-mail de Bastien) : gardé dans la boîte de Noah, sans IA.
      const { error } = await db.from("inbox_messages").insert({
        business_id: s.business_id,
        message_id: m.messageId,
        from_email: m.from,
        from_name: m.fromName,
        subject: m.subject.slice(0, 300),
        body: m.text.slice(0, 20000),
      });
      if (!error) {
        handled++;
        await log(db, "courrier", s.business_id, `E-mail de ${m.fromName || m.from} : « ${m.subject.slice(0, 120) || "sans objet"} »`);
        const preview = m.text.replace(/\s+/g, " ").trim().slice(0, 140);
        await sendAll(db, {
          title: `E-mail de ${m.fromName || m.from}`,
          body: [m.subject.slice(0, 120) || "Sans objet", preview].filter(Boolean).join("\n"),
          url: "/",
          tag: `mail-${m.messageId ?? Date.now()}`,
        }).catch(() => {});
      }
      continue;
    }
    // Déjà enregistré (boîte relue) : on ne le traite pas deux fois.
    if (m.messageId) {
      const { count: dup } = await db.from("prospect_messages").select("id", { count: "exact", head: true }).eq("business_id", s.business_id).eq("message_id", m.messageId);
      if (dup) continue;
    }
    const { data: prospect } = await db.from("prospects").select("id, business_id, name, email, domain, status, segment").eq("id", prospectId).single();
    if (!prospect) continue;
    if (!sent) {
      const { data } = await db.from("prospect_messages").select("subject, body").eq("prospect_id", prospectId).eq("status", "sent").order("sent_at", { ascending: false }).limit(1).maybeSingle();
      sent = data ?? { subject: "", body: "" };
    }

    let verdict: Awaited<ReturnType<typeof classifyReply>>;
    try {
      verdict = obviousAutoReply(m.subject, m.text)
        ? { label: "auto_reply", resume: "Réponse automatique (absence ou accusé de réception).", suggestion: "" }
        : await classifyReply({
            sent: sent.body,
            reply: m.text,
            pitch: prospect.segment === "fiduciaire" ? `Partenariat avec les fiduciaires (Cantia Accounting).\n${s.fiduciary_knowledge}` : `${s.pitch}\n\n${s.knowledge}`,
            think: await thinks(db, "courrier"),
          });
    } catch {
      verdict = { label: "other", resume: "Réponse reçue (classement impossible).", suggestion: "" };
    }
    await db.from("prospect_messages").insert({
      prospect_id: prospect.id,
      business_id: s.business_id,
      direction: "in",
      subject: m.subject.slice(0, 300),
      body: m.text,
      status: "received",
      sent_at: new Date().toISOString(),
      message_id: m.messageId,
      label: verdict.label,
      error: verdict.suggestion ? `Suggestion : ${verdict.suggestion}` : null,
    });
    handled++;
    await log(db, "courrier", s.business_id, `Réponse de ${prospect.name} classée « ${verdict.label} » : ${verdict.resume}`);

    if (verdict.label === "auto_reply") continue;
    const page = `/b/${await slugOf(db, s.business_id)}/prospection/${prospect.id}`;
    if (verdict.label === "stop") {
      await stopProspect(db, prospect, "Demande de la personne (réponse)");
      await sendAll(db, { title: `Désinscription : ${prospect.name}`, body: `${verdict.resume}\nPlus aucun e-mail ne lui sera envoyé.`, url: page, tag: `prospect-${prospect.id}` }).catch(() => {});
      continue;
    }
    // Une vraie réponse arrête les relances automatiques.
    await db.from("prospect_messages").update({ status: "cancelled" }).eq("prospect_id", prospect.id).in("status", ["draft", "approved"]);
    const status = verdict.label === "interested" ? "interested" : verdict.label === "not_interested" ? "not_interested" : "replied";
    await db.from("prospects").update({ status, updated_at: new Date().toISOString() }).eq("id", prospect.id);
    // Chaque vraie réponse traitée par Noah part en notification sur l'app (les réponses automatiques non).
    await sendAll(db, {
      title:
        verdict.label === "interested"
          ? `${prospect.segment === "fiduciaire" ? "Fiduciaire intéressée" : "Prospect intéressé"} : ${prospect.name}`
          : verdict.label === "not_interested"
            ? `Pas intéressé : ${prospect.name}`
            : `Réponse de ${prospect.name}`,
      body: verdict.resume,
      url: page,
      tag: `prospect-${prospect.id}`,
    }).catch(() => {});
    if (verdict.label !== "not_interested") {
      await logActivity(db, { business_id: s.business_id, kind: "prospect.reply", message: `${prospect.name} : ${verdict.resume}` });
    }
  }
  await db.from("prospect_settings").update({ imap_last_uid: lastUid, inbox_checked_at: new Date().toISOString() }).eq("business_id", s.business_id);
  return handled;
}

const slugs = new Map<string, string>();
async function slugOf(db: SupabaseClient, businessId: string) {
  if (!slugs.has(businessId)) {
    const { data } = await db.from("businesses").select("slug").eq("id", businessId).single();
    slugs.set(businessId, data?.slug ?? "");
  }
  return slugs.get(businessId)!;
}

// ---------------------------------------------------------------------------
// 2. Envoi
// ---------------------------------------------------------------------------

type ProspectRow = { id: string; business_id: string; name: string; email: string | null; domain: string | null; language: Lang; status: string; stop_token: string };

/** E-mails déjà partis aujourd'hui pour ce segment (chacun son plafond). */
async function sentToday(db: SupabaseClient, s: Settings, g: Seg) {
  const { count } = await db
    .from("prospect_messages")
    .select("id", { count: "exact", head: true })
    .eq("business_id", s.business_id)
    .eq("segment", g.segment)
    .eq("direction", "out")
    .eq("status", "sent")
    .gte("sent_at", zurichMidnightIso());
  return count ?? 0;
}

async function sendDue(db: SupabaseClient, s: Settings, g: Seg, box: MailBox, manual: boolean, schedule: Schedule, exactly?: number) {
  if (!officeHours()) return 0;
  const remaining = g.limit - (await sentToday(db, s, g));
  if (remaining <= 0) return 0;
  // Envois répartis au hasard sur la journée de bureau : à chaque passage, la part qui reste à faire
  // divisée par le nombre de passages restants de sa journée (coupure de midi déduite).
  const ticksLeft = Math.max(1, Math.floor(workdayProgress(schedule).left / 10));
  const expected = remaining / ticksLeft;
  let room = exactly !== undefined ? Math.min(remaining, exactly) : manual ? Math.min(remaining, 3) : Math.min(2, Math.floor(expected) + (Math.random() < expected % 1 ? 1 : 0));
  if (room <= 0) return 0;

  // Relances et premiers e-mails se partagent la journée : la moitié du plafond au moins reste aux premiers e-mails,
  // sinon une vague de relances bloquerait pendant des jours les e-mails déjà validés.
  const dueOf = (followups: boolean) => {
    const q = db
      .from("prospect_messages")
      .select("id, prospect_id, step, subject, body")
      .eq("business_id", s.business_id)
      .eq("segment", g.segment)
      .eq("direction", "out")
      .eq("status", "approved")
      .lte("scheduled_at", new Date().toISOString());
    return (followups ? q.gt("step", 0) : q.eq("step", 0)).order("scheduled_at").limit(room * 3);
  };
  const [{ data: follow }, { data: firsts }, { count: followToday }] = await Promise.all([
    dueOf(true),
    dueOf(false),
    db
      .from("prospect_messages")
      .select("id", { count: "exact", head: true })
      .eq("business_id", s.business_id)
      .eq("segment", g.segment)
      .eq("direction", "out")
      .eq("status", "sent")
      .gt("step", 0)
      .gte("sent_at", zurichMidnightIso()),
  ]);
  const share = Math.ceil(g.limit / 2);
  const firstToday = g.limit - remaining - (followToday ?? 0);
  const F = follow ?? [];
  const P = firsts ?? [];
  const due: typeof F = [];
  // Relances d'abord tant qu'elles sont sous leur moitié et en retard sur les premiers e-mails, puis en alternance.
  let turnFollow = (followToday ?? 0) < share && (followToday ?? 0) <= firstToday;
  if ((followToday ?? 0) >= share) due.push(...P, ...F);
  else {
    while (F.length || P.length) {
      const next = (turnFollow && F.length) || !P.length ? F.shift() : P.shift();
      if (next) due.push(next);
      turnFollow = !turnFollow;
    }
  }

  let sent = 0;
  for (const msg of due ?? []) {
    if (room <= 0) break;
    const { data: p } = await db.from("prospects").select("id, business_id, name, email, domain, language, status, stop_token").eq("id", msg.prospect_id).single<ProspectRow>();
    if (!p?.email || !["approved", "contacted"].includes(p.status)) {
      await db.from("prospect_messages").update({ status: "cancelled" }).eq("id", msg.id);
      continue;
    }
    if (await suppressed(db, s.business_id, p.email, p.domain)) {
      await stopProspect(db, p, "Liste d'exclusion");
      continue;
    }
    // Les relances partent dans le même fil que le premier e-mail.
    let subject = msg.subject;
    let inReplyTo: string | null = null;
    if (msg.step && msg.step > 0) {
      const { data: first } = await db.from("prospect_messages").select("subject, message_id").eq("prospect_id", p.id).eq("step", 0).eq("status", "sent").maybeSingle();
      if (!first?.message_id) {
        await db.from("prospect_messages").update({ status: "cancelled", error: "Premier e-mail jamais parti." }).eq("id", msg.id);
        continue;
      }
      inReplyTo = first.message_id;
      subject = /^re:/i.test(first.subject) ? first.subject : `Re: ${first.subject}`;
    }
    const text = [msg.body.trim(), textSignature(s), `--\n${STOP_LINE[p.language] ?? STOP_LINE.fr} ${stopUrl(p.stop_token)}`].filter(Boolean).join("\n\n");
    const html = s.signature_html?.trim() ? htmlEmail(msg.body, s.signature_html, { label: STOP_LINE[p.language] ?? STOP_LINE.fr, url: stopUrl(p.stop_token) }) : null;
    try {
      const messageId = await sendMail(box, { to: p.email, subject, text, html, inReplyTo, unsubscribeUrl: stopUrl(p.stop_token) });
      const now = new Date();
      await db.from("prospect_messages").update({ status: "sent", sent_at: now.toISOString(), message_id: messageId || null, subject, error: null }).eq("id", msg.id);
      await db.from("prospects").update({ status: "contacted", last_contact_at: now.toISOString(), updated_at: now.toISOString() }).eq("id", p.id);
      if (!msg.step) {
        // Relances programmées à partir du premier envoi.
        const { data: next } = await db.from("prospect_messages").select("id, step").eq("prospect_id", p.id).eq("direction", "out").gt("step", 0).in("status", ["approved", "draft"]);
        for (const f of next ?? []) {
          const days = s.followup_days[(f.step ?? 1) - 1];
          // Relance en trop (réglage réduit depuis la rédaction) : annulée.
          if (!days) await db.from("prospect_messages").update({ status: "cancelled" }).eq("id", f.id);
          else await db.from("prospect_messages").update({ scheduled_at: followupAt(now, days).toISOString() }).eq("id", f.id);
        }
      }
      await log(db, g.writer, s.business_id, `${msg.step ? "Relance envoyée" : "E-mail envoyé"} à ${p.name} (${p.email})`);
      sent++;
      room--;
    } catch (e) {
      const error = e instanceof Error ? e.message.slice(0, 300) : "Envoi impossible";
      await db.from("prospect_messages").update({ status: "failed", error }).eq("id", msg.id);
      await log(db, g.writer, s.business_id, `Envoi à ${p.name} impossible : ${error}`, "error");
      // Refus d'authentification : la boîte est à reconnecter, on arrête là.
      if (/auth|login|credentials|535|534/i.test(error)) {
        await db.from("prospect_settings").update({ mail_status: "error", mail_error: error }).eq("business_id", s.business_id);
        break;
      }
    }
  }
  return sent;
}

/** Relances pas encore parties des entreprises déjà contactées : rédigées à nouveau avec les consignes actuelles. */
async function rewriteFollowups(db: SupabaseClient, s: Settings) {
  const { data: pending } = await db
    .from("prospect_messages")
    .select("id, prospect_id, step")
    .eq("business_id", s.business_id)
    .eq("direction", "out")
    .gt("step", 0)
    .in("status", ["approved", "draft"]);
  const byProspect = new Map<string, { id: string; step: number }[]>();
  for (const m of pending ?? []) byProspect.set(m.prospect_id, [...(byProspect.get(m.prospect_id) ?? []), { id: m.id, step: m.step ?? 1 }]);
  const ourSite = await ourSiteOf(db, s.business_id);
  let n = 0;
  for (const [prospectId, msgs] of byProspect) {
    const { data: p } = await db.from("prospects").select("name, category, city, website, rating, reviews, language, site_text, status, segment").eq("id", prospectId).single();
    if (!p || p.status !== "contacted") continue;
    const g = segOf(s, p.segment);
    try {
      const draft = await draftFor(g, s, p, { think: await thinks(db, g.writer), followups: Math.max(...msgs.map((m) => m.step)), ourSite });
      for (const m of msgs) {
        const e = draft.emails[m.step];
        if (e) await db.from("prospect_messages").update({ subject: e.subject, body: e.body }).eq("id", m.id);
      }
      n++;
    } catch (e) {
      await log(db, g.writer, s.business_id, `Relance de ${p.name} non réécrite : ${e instanceof Error ? e.message : "erreur"}`, "warn");
    }
  }
  return n;
}

/**
 * Heure exacte du prochain e-mail (affichée en compte à rebours dans le panel) : le reste du quota du jour
 * réparti au hasard sur les minutes de travail qui restent, pause de midi exclue ; sinon le prochain matin.
 */
async function planNext(db: SupabaseClient, s: Settings, g: Seg, schedule: Schedule) {
  const remaining = g.limit - (await sentToday(db, s, g));
  const now = new Date();
  const left = onDuty(schedule, now) && officeHours(now) ? workdayProgress(schedule, now).left : 0;
  let at: Date;
  if (remaining > 0 && left > 5) {
    at = addWorkMinutes(schedule, now, Math.max(4, (left / remaining) * (0.5 + Math.random())));
  } else {
    const start = nextWorkStart(schedule, new Date(now.getTime() + Math.max(1, left + 1) * 60_000));
    at = addWorkMinutes(schedule, start, 5 + Math.random() * 40);
  }
  await db.from("prospect_settings").update({ [g.nextCol]: at.toISOString() }).eq("business_id", s.business_id);
  return at;
}

/** L'heure est venue : un seul e-mail part, puis le suivant est programmé. */
async function sendNext(db: SupabaseClient, s: Settings, g: Seg) {
  // Réservation atomique : un seul passage envoie, même si deux appels arrivent ensemble.
  const { data: claimed } = await db
    .from("prospect_settings")
    .update({ [g.nextCol]: null })
    .eq("business_id", s.business_id)
    .lte(g.nextCol, new Date().toISOString())
    .select("business_id");
  if (!claimed?.length) return { skipped: "pas encore l'heure" };
  const { on, schedules } = await agentsOn(db, false);
  const schedule = schedules.get(g.writer) ?? DEFAULT_SCHEDULE;
  const box = await mailBox(db, s);
  let sent = 0;
  if (box && on.has(g.writer)) sent = await sendDue(db, s, g, box, false, schedule, 1);
  const next = await planNext(db, s, g, schedule);
  return { sent, next: next.toISOString() };
}

// ---------------------------------------------------------------------------
// 3. Recherche Google Maps
// ---------------------------------------------------------------------------

async function seedSearches(db: SupabaseClient, businessId: string, segment: Segment = "metier") {
  const rows = (segment === "fiduciaire" ? fiduciarySearches() : defaultSearches()).map((r) => ({ business_id: businessId, ...r }));
  for (let i = 0; i < rows.length; i += 200) {
    await db.from("prospect_searches").upsert(rows.slice(i, i + 200), { onConflict: "business_id,query", ignoreDuplicates: true });
  }
  return rows.length;
}

async function discover(db: SupabaseClient, s: Settings, g: Seg, key: string, customers: string[], manual: boolean, schedule: Schedule) {
  // Aucune recherche : le chercheur prépare lui-même la liste (métiers du bâtiment × villes, ou fiduciaires × villes).
  const { count: searchCount } = await db.from("prospect_searches").select("id", { count: "exact", head: true }).eq("business_id", s.business_id).eq("segment", g.segment);
  if (!searchCount) {
    const n = await seedSearches(db, s.business_id, g.segment);
    await log(db, g.searcher, s.business_id, `Liste de recherches préparée : ${n} ${g.segment === "fiduciaire" ? "fiduciaires" : "métiers"} × villes.`);
  }

  // Réserve suffisante (5 jours d'envois devant soi) : Léa ralentit, une recherche toutes les 2 heures de travail au plus.
  const { count: stock } = await db.from("prospects").select("id", { count: "exact", head: true }).eq("business_id", s.business_id).eq("segment", g.segment).in("status", ["new", "qualified"]);
  const slow = (stock ?? 0) >= g.limit * STOCK_DAYS;
  if (g.segment === "fiduciaire") {
    // Chloé, à mi-temps : rien tant que sa réserve est pleine, sinon une recherche toutes les 2 heures au plus.
    if (!manual && slow) return 0;
    const { data: last } = await db.from("prospect_searches").select("last_run_at").eq("business_id", s.business_id).eq("segment", g.segment).not("last_run_at", "is", null).order("last_run_at", { ascending: false }).limit(1).maybeSingle();
    if (!manual && last?.last_run_at && Date.now() - new Date(last.last_run_at).getTime() < 2 * 3600_000) return 0;
  }

  // Budget : 900 recherches par mois (part gratuite de Google).
  const day = zurich().day;
  const month = day.slice(0, 7);
  const monthCalls = s.places_month === month ? s.places_calls : 0;
  if (monthCalls >= PLACES_MONTHLY_CAP) return 0;
  const dayCalls = s.places_day === day ? s.places_day_calls : 0;
  // Budget réparti sur les jours de travail de Léa restant dans le mois, puis sur ses heures de travail.
  const dailyBudget = Math.max(1, Math.floor((PLACES_MONTHLY_CAP - monthCalls + dayCalls) / workdaysLeftInMonth(schedule)));
  const progress = workdayProgress(schedule);
  const allowedSoFar = schedule.always ? Math.ceil((dailyBudget * (zurich().hour * 60 + zurich().minute + 10)) / 1440) : Math.ceil((dailyBudget * (progress.done + 10)) / progress.total);
  if (!manual && g.segment === "metier" && dayCalls >= allowedSoFar) return 0;
  if (!manual && slow && g.segment === "metier" && dayCalls >= Math.ceil((progress.done + 1) / 120)) return 0;
  if (dayCalls >= dailyBudget) return 0;

  const { data: q } = await db
    .from("prospect_searches")
    .select("id, query, language, page_token, found")
    .eq("business_id", s.business_id)
    .eq("segment", g.segment)
    .eq("enabled", true)
    .eq("exhausted", false)
    .order("last_run_at", { ascending: true, nullsFirst: true })
    .limit(1)
    .maybeSingle();
  if (!q) {
    await log(db, g.searcher, s.business_id, "Toutes les recherches sont épuisées : régénère la liste dans Prospection → Recherches.", "warn");
    return 0;
  }
  await db
    .from("prospect_settings")
    .update({ places_month: month, places_calls: monthCalls + 1, places_day: day, places_day_calls: dayCalls + 1 })
    .eq("business_id", s.business_id);
  const { places, nextPageToken } = await searchPlaces(key, q.query, q.language, q.page_token);
  let fresh = 0;
  let known = 0;
  for (const pl of places) {
    const domain = domainOf(pl.website);
    if (domain && (await suppressed(db, s.business_id, null, domain))) continue;
    const customer = isCustomer(pl.name, customers);
    const { error, data } = await db
      .from("prospects")
      .insert({
        business_id: s.business_id,
        search_id: q.id,
        place_id: pl.placeId,
        name: pl.name,
        category: pl.category,
        address: pl.address,
        city: pl.city,
        website: pl.website,
        domain,
        phone: pl.phone,
        rating: pl.rating,
        reviews: pl.reviews,
        language: q.language,
        segment: g.segment,
        // Déjà client : gardé pour ne jamais le contacter. Sans site : liste « à appeler ».
        status: customer ? "customer" : pl.website ? "new" : "no_email",
      })
      .select("id")
      .maybeSingle();
    if (!error && data) fresh++;
    else known++;
  }
  await db
    .from("prospect_searches")
    .update({ page_token: nextPageToken, exhausted: !nextPageToken, found: (q.found ?? 0) + fresh, last_run_at: new Date().toISOString() })
    .eq("id", q.id);
  await log(
    db,
    g.searcher,
    s.business_id,
    `« ${q.query} » : ${fresh} nouvelle${fresh > 1 ? "s" : ""} entreprise${fresh > 1 ? "s" : ""}${known ? `, ${known} déjà connue${known > 1 ? "s" : ""}` : ""} (recherche ${monthCalls + 1}/${PLACES_MONTHLY_CAP} du mois).`,
  );
  return fresh;
}

// ---------------------------------------------------------------------------
// 4. Analyse et rédaction
// ---------------------------------------------------------------------------

/** Analyste (gratuit) : lit le site, trouve l'e-mail, garde un extrait pour le commercial. */
async function readSites(db: SupabaseClient, s: Settings, g: Seg, customers: string[], deadline: number, max: number, manual = false) {
  // Assez d'entreprises prêtes pour Salma (3 jours d'envois) : Marc ralentit, un site par passage.
  const { count: ready } = await db.from("prospects").select("id", { count: "exact", head: true }).eq("business_id", s.business_id).eq("segment", g.segment).eq("status", "qualified");
  if (!manual && (ready ?? 0) >= g.limit * 3) max = g.segment === "fiduciaire" ? 0 : 1;
  if (max <= 0) return 0;
  const { data: list } = await db
    .from("prospects")
    .select("id, name, website, domain, reviews")
    .eq("business_id", s.business_id)
    .eq("segment", g.segment)
    .eq("status", "new")
    .order("created_at")
    .limit(max);
  let qualified = 0;
  for (const p of list ?? []) {
    if (Date.now() > deadline) break;
    const now = new Date().toISOString();
    if (isCustomer(p.name, customers)) {
      await db.from("prospects").update({ status: "customer", updated_at: now }).eq("id", p.id);
      await log(db, g.reader, s.business_id, `${p.name} est déjà client : jamais contacté.`);
      continue;
    }
    // Marqué avant la lecture : si la fonction est coupée en pleine lecture (site trop lourd), l'entreprise
    // n'est pas reprise au passage suivant et ne bloque plus toute la file.
    await db.from("prospects").update({ status: "error", error: "Lecture du site interrompue (site trop lourd).", updated_at: now }).eq("id", p.id);
    try {
      const site = await readSite(p.website ?? "");
      if (!site.email) {
        await db.from("prospects").update({ status: "no_email", updated_at: now }).eq("id", p.id);
        await log(db, g.reader, s.business_id, `${p.name} : pas d'e-mail public, ajouté à la liste à appeler.`);
        continue;
      }
      if (await suppressed(db, s.business_id, site.email, p.domain)) {
        await db.from("prospects").update({ email: site.email, status: "unsubscribed", updated_at: now }).eq("id", p.id);
        continue;
      }
      // Trop grande pour Cantia (effectif, succursales, groupe) : écartée sans appel à l'IA.
      const big = tooLarge({ name: p.name, reviews: p.reviews, siteText: site.text });
      if (big) {
        await db.from("prospects").update({ email: site.email, site_text: site.text, status: "not_relevant", error: `Trop grande : ${big}`, updated_at: now }).eq("id", p.id);
        await log(db, g.reader, s.business_id, `${p.name} écartée : trop grande (${big}).`);
        continue;
      }
      await db.from("prospects").update({ email: site.email, site_text: site.text, status: "qualified", error: null, updated_at: now }).eq("id", p.id);
      await log(db, g.reader, s.business_id, `${p.name} : site lu, e-mail ${site.email}.`);
      qualified++;
    } catch (e) {
      const error = e instanceof Error ? e.message.slice(0, 300) : "Lecture impossible";
      await db.from("prospects").update({ status: "error", error, updated_at: now }).eq("id", p.id);
    }
  }
  return qualified;
}

/** Commercial (IA) : rédige seulement ce qu'il faut pour les envois à venir (réserve = 2 jours d'envoi). */
async function writeSequences(db: SupabaseClient, s: Settings, g: Seg, deadline: number, max: number) {
  const { count: pool } = await db.from("prospects").select("id", { count: "exact", head: true }).eq("business_id", s.business_id).eq("segment", g.segment).in("status", ["to_review", "approved"]);
  // Réserve d'une journée d'envois : on ne rédige (et on ne paie) que ce qui partira bientôt.
  const need = Math.min(max, g.limit - (pool ?? 0));
  if (need <= 0) return 0;
  const { data: list } = await db
    .from("prospects")
    .select("id, name, category, city, website, rating, reviews, language, site_text")
    .eq("business_id", s.business_id)
    .eq("segment", g.segment)
    .eq("status", "qualified")
    .order("reviews", { ascending: false, nullsFirst: false })
    .order("created_at")
    .limit(need);
  // Lien du site de l'entreprise (cantia.ch) : glissé dans l'e-mail pour donner envie d'aller voir.
  const ourSite = await ourSiteOf(db, s.business_id);
  let drafted = 0;
  const think = await thinks(db, g.writer);
  for (const p of list ?? []) {
    if (Date.now() > deadline) break;
    const big = tooLarge({ name: p.name, reviews: p.reviews, siteText: p.site_text });
    if (big) {
      await db.from("prospects").update({ status: "not_relevant", error: `Trop grande : ${big}`, updated_at: new Date().toISOString() }).eq("id", p.id);
      continue;
    }
    try {
      const draft = await draftFor(g, s, p, { think, followups: Math.min(2, s.followup_days.length), ourSite });
      const relevant = draft.pertinent && draft.score >= 40;
      await db
        .from("prospects")
        .update({
          score: draft.score,
          summary: draft.resume.slice(0, 500),
          angle: draft.angle.slice(0, 500),
          status: relevant ? (s.mode === "auto" ? "approved" : "to_review") : "not_relevant",
          updated_at: new Date().toISOString(),
        })
        .eq("id", p.id);
      if (!relevant) {
        await log(db, g.writer, s.business_id, `${p.name} écarté : hors cible (${draft.resume.slice(0, 160)}).`);
        continue;
      }
      await db.from("prospect_messages").insert(
        draft.emails.map((e, step) => ({
          prospect_id: p.id,
          business_id: s.business_id,
          step,
          segment: g.segment,
          direction: "out",
          subject: e.subject,
          body: e.body,
          status: s.mode === "auto" ? "approved" : "draft",
          // Le premier e-mail part dès que possible ; les relances sont datées après son envoi.
          scheduled_at: step === 0 && s.mode === "auto" ? new Date().toISOString() : null,
        })),
      );
      await log(db, g.writer, s.business_id, `E-mail rédigé pour ${p.name} (score ${draft.score})${s.mode === "auto" ? "" : " : à valider"}.`);
      drafted++;
    } catch (e) {
      const error = e instanceof Error ? e.message.slice(0, 300) : "Rédaction impossible";
      await log(db, g.writer, s.business_id, `Rédaction pour ${p.name} impossible : ${error}`, "error");
      // Erreur passagère de l'IA : le prospect reste « qualifié » et sera repris au prochain passage.
      if (/ANTHROPIC|clé|key|401|403/i.test(error)) break;
    }
  }
  return drafted;
}

/** Un prospect devenu client entre-temps : plus aucun envoi. */
async function stopNewCustomers(db: SupabaseClient, s: Settings, customers: string[]) {
  if (!customers.length) return;
  const { data } = await db.from("prospects").select("id, name").eq("business_id", s.business_id).in("status", ["qualified", "to_review", "approved", "contacted"]).limit(2000);
  for (const p of data ?? []) {
    if (!isCustomer(p.name, customers)) continue;
    await db.from("prospects").update({ status: "customer", updated_at: new Date().toISOString() }).eq("id", p.id);
    await db.from("prospect_messages").update({ status: "cancelled" }).eq("prospect_id", p.id).in("status", ["draft", "approved"]);
    await log(db, "commercial", s.business_id, `${p.name} est devenu client : envois arrêtés.`);
  }
}

// ---------------------------------------------------------------------------
// Passage complet
// ---------------------------------------------------------------------------

async function tick(db: SupabaseClient, s: Settings, only?: string) {
  const deadline = Date.now() + BUDGET_MS;
  const report: Record<string, number | string> = {};
  const manual = !!only;
  const { on, schedules } = await agentsOn(db, manual);
  // Personne à son poste (nuit, week-end…) : rien ne tourne, aucune requête, aucun crédit.
  if (!["chercheur", "analyste", "commercial", "courrier", "fiduciaire"].some((a) => on.has(a))) return { skipped: "hors horaires" };
  const box = await mailBox(db, s);
  const customers = await customerNames(db, s.business_id);
  await stopNewCustomers(db, s, customers);

  if (box && on.has("courrier") && (!only || only === "inbox")) {
    try {
      report.replies = await processInbox(db, s, box);
    } catch {
      // Le serveur coupe parfois la connexion (« Unexpected close ») : un second essai avant de signaler un problème.
      await new Promise((r) => setTimeout(r, 3000));
      try {
        report.replies = await processInbox(db, s, box);
      } catch (e) {
        report.inbox_error = e instanceof Error ? e.message : "Lecture impossible";
        await log(db, "courrier", s.business_id, `Lecture de la boîte impossible : ${report.inbox_error}`, "error");
      }
    }
  }
  // Envois : à l'heure exacte affichée dans le panel (action send_next) ; ici on programme seulement le prochain.
  const M = metier(s);
  const F = fiduciary(s);
  if (box && on.has("commercial") && only === "send") report.sent = await sendDue(db, s, M, box, manual, schedules.get("commercial") ?? DEFAULT_SCHEDULE);
  for (const g of [M, F]) {
    if (!box || g.limit <= 0) continue;
    if (!g.next || new Date(g.next).getTime() < Date.now() - 15 * 60_000) {
      report[g.segment === "fiduciaire" ? "next_send_fiduciaire" : "next_send"] = (await planNext(db, s, g, schedules.get(g.writer) ?? DEFAULT_SCHEDULE)).toISOString();
    }
  }

  if (on.has("chercheur") && (!only || only === "discover")) {
    const key = s.places_key_ref ? await readToken(db, s.places_key_ref) : null;
    if (key) {
      try {
        report.found = await discover(db, s, M, key, customers, manual, schedules.get("chercheur") ?? DEFAULT_SCHEDULE);
      } catch (e) {
        report.discover_error = e instanceof Error ? e.message : "Recherche impossible";
        await log(db, "chercheur", s.business_id, String(report.discover_error), "error");
        if (e instanceof PlacesError) await logActivity(db, { business_id: s.business_id, kind: "prospect.error", message: String(report.discover_error) });
      }
    }
  }
  if (on.has("analyste") && (!only || only === "analyse")) report.qualified = await readSites(db, s, M, customers, deadline - 40_000, only ? 12 : 6, manual);
  if (on.has("commercial") && (!only || only === "analyse" || only === "write")) report.drafted = await writeSequences(db, s, M, deadline, only ? 6 : 3);

  // Chloé (fiduciaires, mi-temps) : cherche, lit et rédige elle-même, à petite dose.
  if (on.has("fiduciaire") && F.limit > 0 && (!only || only === "fiduciaire")) {
    const sched = schedules.get("fiduciaire") ?? DEFAULT_SCHEDULE;
    const key = s.places_key_ref ? await readToken(db, s.places_key_ref) : null;
    if (key) {
      try {
        report.fiduciaires_found = await discover(db, s, F, key, customers, manual, sched);
      } catch (e) {
        await log(db, "fiduciaire", s.business_id, e instanceof Error ? e.message : "Recherche impossible", "error");
      }
    }
    if (Date.now() < deadline - 30_000) report.fiduciaires_read = await readSites(db, s, F, customers, deadline - 30_000, manual ? 6 : 2, manual);
    if (Date.now() < deadline) report.fiduciaires_drafted = await writeSequences(db, s, F, deadline, manual ? 3 : 1);
  }

  // Journal : on garde 30 jours.
  if (Math.random() < 0.02) await db.from("agent_logs").delete().lt("created_at", new Date(Date.now() - 30 * 86400_000).toISOString());
  return report;
}

// ---------------------------------------------------------------------------
// Désinscription publique
// ---------------------------------------------------------------------------

const STOP_PAGE = (ok: boolean) =>
  new Response(
    `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${ok ? "C'est noté" : "Lien invalide"}</title>
<style>body{font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;background:#f5f5f7;color:#1d1d1f}main{max-width:420px;padding:32px;text-align:center}</style></head>
<body><main>${
      ok
        ? "<h1>C'est noté.</h1><p>Vous ne recevrez plus de message de notre part.<br>Sie erhalten keine weiteren Nachrichten.<br>Non riceverà altri messaggi.</p>"
        : "<h1>Lien invalide</h1><p>Ce lien n'est plus valable.</p>"
    }</main></body></html>`,
    { status: ok ? 200 : 404, headers: { "Content-Type": "text/html; charset=utf-8" } },
  );

async function handleStop(db: SupabaseClient, token: string) {
  if (!/^[0-9a-f-]{36}$/i.test(token)) return STOP_PAGE(false);
  const { data: p } = await db.from("prospects").select("id, business_id, email, domain, name").eq("stop_token", token).maybeSingle();
  if (!p) return STOP_PAGE(false);
  await stopProspect(db, p, "Lien de désinscription");
  await logActivity(db, { business_id: p.business_id, kind: "prospect.unsubscribed", message: `${p.name} ne veut plus être contacté.` });
  return STOP_PAGE(true);
}

// ---------------------------------------------------------------------------
// Point d'entrée
// ---------------------------------------------------------------------------

Deno.serve(async (req) => {
  const db = adminClient();
  const stop = new URL(req.url).searchParams.get("stop");
  if (stop) return handleStop(db, stop);
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (!(await authorize(req))) return json({ error: "unauthorized" }, 401);
  const admin = await isAdminRequest(req);
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const action = String(body.action ?? "run");
  const businessId = typeof body.business_id === "string" ? body.business_id : null;

  try {
    if (admin && action === "places_connect") {
      const key = String(body.key ?? "").trim();
      if (!businessId || key.length < 20) return json({ ok: false, error: "Clé Google Maps invalide." });
      try {
        await placesTest(key);
      } catch (e) {
        return json({ ok: false, error: e instanceof Error ? e.message : "Clé refusée par Google." });
      }
      const { data: cur } = await db.from("prospect_settings").select("places_key_ref").eq("business_id", businessId).maybeSingle();
      const ref = await storeToken(db, key, `prospect:places:${businessId}`, cur?.places_key_ref);
      await db.from("prospect_settings").upsert({ business_id: businessId, places_key_ref: ref, updated_at: new Date().toISOString() });
      return json({ ok: true });
    }

    if (admin && action === "mail_connect") {
      if (!businessId) return json({ ok: false, error: "Business manquant." });
      const str = (k: string) => String(body[k] ?? "").trim();
      const box: MailBox = {
        email: str("email").toLowerCase(),
        fromName: str("from_name"),
        username: str("username") || str("email"),
        password: String(body.password ?? ""),
        smtpHost: str("smtp_host"),
        smtpPort: Number(body.smtp_port ?? 465),
        imapHost: str("imap_host"),
        imapPort: Number(body.imap_port ?? 993),
      };
      const { data: cur } = await db.from("prospect_settings").select("mail_secret_ref").eq("business_id", businessId).maybeSingle();
      // Mot de passe laissé vide : on garde celui déjà enregistré.
      if (!box.password && cur?.mail_secret_ref) box.password = (await readToken(db, cur.mail_secret_ref)) ?? "";
      if (!/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(box.email) || !box.smtpHost || !box.imapHost || !box.password) {
        return json({ ok: false, error: "Adresse, serveurs et mot de passe sont nécessaires." });
      }
      const problem = await testMailBox(box);
      if (problem) return json({ ok: false, error: problem });
      const ref = await storeToken(db, box.password, `prospect:mail:${businessId}`, cur?.mail_secret_ref);
      await db.from("prospect_settings").upsert({
        business_id: businessId,
        mail_email: box.email,
        mail_from_name: box.fromName || null,
        mail_username: box.username,
        smtp_host: box.smtpHost,
        smtp_port: box.smtpPort,
        imap_host: box.imapHost,
        imap_port: box.imapPort,
        mail_secret_ref: ref,
        mail_status: "connected",
        mail_error: null,
        imap_last_uid: null,
        updated_at: new Date().toISOString(),
      });
      return json({ ok: true });
    }

    // E-mail de test : envoyé depuis la boîte de prospection, rangé comme un prospect « Test d'envoi »,
    // pour vérifier la réception, la signature et le retour de la réponse dans la boîte mail du panel.
    if (action === "send_test") {
      const to = String(body.to ?? "").trim().toLowerCase();
      if (!businessId || !/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(to)) return json({ ok: false, error: "Adresse invalide." });
      const { data: s } = await db.from("prospect_settings").select("*").eq("business_id", businessId).single<Settings>();
      const box = s ? await mailBox(db, s) : null;
      if (!s || !box) return json({ ok: false, error: "Boîte mail non connectée." });
      const { data: p, error } = await db
        .from("prospects")
        .upsert(
          { business_id: businessId, place_id: `test:${to}`, name: "Test d'envoi", email: to, language: "fr", status: "contacted", summary: "E-mail de test envoyé depuis le panel." },
          { onConflict: "business_id,place_id" },
        )
        .select("id, stop_token")
        .single();
      if (error || !p) return json({ ok: false, error: "Préparation impossible." });
      const subject = "Test d'envoi depuis Bastien's Space";
      const bodyText = "Bonjour,\n\nCeci est un e-mail de test envoyé par Salma, la commerciale de ton panel, depuis la boîte de prospection.\n\nRéponds simplement à ce message : ta réponse doit apparaître dans Prospection → Boîte mail, classée par Noah, avec une notification sur ton téléphone.";
      const text = [bodyText, textSignature(s)].filter(Boolean).join("\n\n");
      const html = s.signature_html?.trim() ? htmlEmail(bodyText, s.signature_html, null) : null;
      const messageId = await sendMail(box, { to, subject, text, html, unsubscribeUrl: stopUrl(p.stop_token) });
      await db.from("prospect_messages").insert({
        prospect_id: p.id,
        business_id: businessId,
        step: 0,
        direction: "out",
        subject,
        body: bodyText,
        status: "sent",
        sent_at: new Date().toISOString(),
        message_id: messageId || null,
      });
      await log(db, "commercial", businessId, `E-mail de test envoyé à ${to}.`);
      return json({ ok: true, messageId });
    }

    if (admin && action === "seed_searches") {
      if (!businessId) return json({ ok: false, error: "Business manquant." });
      return json({ ok: true, added: await seedSearches(db, businessId, body.segment === "fiduciaire" ? "fiduciaire" : "metier") });
    }

    if (admin && action === "reply") {
      // Réponse écrite (ou validée) dans le panel, envoyée dans le fil de la conversation.
      const prospectId = String(body.prospect_id ?? "");
      const text = String(body.body ?? "").trim();
      if (!text) return json({ ok: false, error: "Message vide." });
      const { data: p } = await db.from("prospects").select("id, business_id, name, email, domain, language, status, stop_token").eq("id", prospectId).single<ProspectRow>();
      if (!p?.email) return json({ ok: false, error: "Prospect sans adresse." });
      const { data: s } = await db.from("prospect_settings").select("*").eq("business_id", p.business_id).single<Settings>();
      const box = s ? await mailBox(db, s) : null;
      if (!s || !box) return json({ ok: false, error: "Boîte mail non connectée." });
      const { data: last } = await db.from("prospect_messages").select("subject, message_id").eq("prospect_id", p.id).not("message_id", "is", null).order("created_at", { ascending: false }).limit(1).maybeSingle();
      const subject = last?.subject ? (/^re:/i.test(last.subject) ? last.subject : `Re: ${last.subject}`) : "Re:";
      const full = [text, textSignature(s)].filter(Boolean).join("\n\n");
      const html = s.signature_html?.trim() ? htmlEmail(text, s.signature_html, null) : null;
      const messageId = await sendMail(box, { to: p.email, subject, text: full, html, inReplyTo: last?.message_id ?? null, unsubscribeUrl: stopUrl(p.stop_token) });
      await db.from("prospect_messages").insert({
        prospect_id: p.id,
        business_id: p.business_id,
        direction: "out",
        subject,
        body: text,
        status: "sent",
        sent_at: new Date().toISOString(),
        message_id: messageId || null,
      });
      return json({ ok: true });
    }

    if (admin && action === "redraft") {
      // Réécriture d'une séquence avec réflexion, à la demande (bouton sur la carte « À valider »).
      const prospectId = String(body.prospect_id ?? "");
      const { data: p } = await db.from("prospects").select("id, business_id, name, category, city, website, rating, reviews, language, site_text, segment").eq("id", prospectId).maybeSingle();
      if (!p) return json({ ok: false, error: "Entreprise introuvable." });
      const { data: s } = await db.from("prospect_settings").select("*").eq("business_id", p.business_id).single<Settings>();
      if (!s) return json({ ok: false, error: "Réglages introuvables." });
      const { data: msgs } = await db.from("prospect_messages").select("id, step").eq("prospect_id", p.id).eq("direction", "out").in("status", ["draft", "approved"]).order("step");
      const g = segOf(s, p.segment);
      const draft = await draftFor(g, s, p, {
        think: true,
        followups: Math.max(0, (msgs ?? []).length - 1) || Math.min(2, s.followup_days.length),
        ourSite: await ourSiteOf(db, p.business_id),
      });
      for (const m of msgs ?? []) {
        const e = draft.emails[m.step ?? 0];
        if (e) await db.from("prospect_messages").update({ subject: e.subject, body: e.body }).eq("id", m.id);
      }
      await log(db, g.writer, s.business_id, `${p.name} : séquence réécrite avec réflexion, à ta demande.`);
      return json({ ok: true, emails: draft.emails, ids: (msgs ?? []).map((m) => m.id) });
    }

    if (action === "filter_large") {
      // Passe sur la réserve existante : écarte les entreprises trop grandes avant qu'un e-mail parte.
      const { data: rows } = await db.from("prospects").select("id, business_id, name, reviews, site_text, status").in("status", ["new", "qualified", "to_review", "approved"]);
      const removed: string[] = [];
      for (const p of rows ?? []) {
        const big = tooLarge({ name: p.name, reviews: p.reviews, siteText: p.site_text });
        if (!big) continue;
        await db.from("prospects").update({ status: "not_relevant", error: `Trop grande : ${big}`, updated_at: new Date().toISOString() }).eq("id", p.id);
        await db.from("prospect_messages").update({ status: "cancelled" }).eq("prospect_id", p.id).eq("direction", "out").in("status", ["draft", "approved"]);
        removed.push(`${p.name} (${big})`);
      }
      return json({ ok: true, removed });
    }

    if (action === "ai_check") {
      // Vérifie que l'appel à Claude passe avec les réglages d'économie (un tri de réponse minuscule).
      const v = await classifyReply({ sent: "Bonjour, découvrez notre logiciel.", reply: "Merci, pas pour le moment.", pitch: "Logiciel de gestion." });
      return json({ ok: true, verdict: v });
    }

    if (action === "send_next") {
      const now = new Date().toISOString();
      const { data: due } = await db.from("prospect_settings").select("*").eq("enabled", true).or(`next_send_at.lte.${now},fiduciary_next_send_at.lte.${now}`);
      const results: Record<string, unknown> = {};
      for (const s of (due ?? []) as Settings[]) {
        const r: Record<string, unknown> = {};
        for (const g of [metier(s), fiduciary(s)]) if (g.next && g.next <= now) r[g.segment] = await sendNext(db, s, g);
        results[s.business_id] = r;
      }
      return json({ ok: true, results });
    }

    if (action === "rewrite_pending") {
      // Nouvelles consignes d'écriture : la réserve pas encore envoyée est réécrite, et les relances
      // en attente des entreprises déjà contactées sont rédigées à nouveau (même date d'envoi).
      const results: Record<string, unknown> = {};
      const { data: all } = await db.from("prospect_settings").select("*").eq("enabled", true);
      for (const s of (all ?? []) as Settings[]) {
        const { data: reserve } = await db.from("prospects").select("id").eq("business_id", s.business_id).in("status", ["to_review", "approved"]);
        const ids = (reserve ?? []).map((r) => r.id);
        if (ids.length) {
          await db.from("prospect_messages").delete().in("prospect_id", ids).eq("direction", "out").in("status", ["approved", "draft"]);
          await db.from("prospects").update({ status: "qualified", updated_at: new Date().toISOString() }).in("id", ids);
        }
        const rewritten = await rewriteFollowups(db, s);
        results[s.business_id] = { reserve: ids.length, followups: rewritten };
      }
      return json({ ok: true, results });
    }

    // Passage des agents : tous les business actifs (cron), ou un seul avec une étape précise (panel).
    let query = db.from("prospect_settings").select("*").eq("enabled", true);
    if (businessId) query = query.eq("business_id", businessId);
    const { data: list } = await query;
    const only = typeof body.step === "string" ? body.step : undefined;
    const results: Record<string, unknown> = {};
    for (const s of (list ?? []) as Settings[]) results[s.business_id] = await tick(db, s, only);
    if (!admin) await heartbeat(db, "prospect", true, `${Object.keys(results).length} business`);
    return json({ ok: true, results });
  } catch (e) {
    console.error("prospect", e);
    return json({ ok: false, error: e instanceof Error ? e.message : "Erreur inattendue." }, 500);
  }
});
