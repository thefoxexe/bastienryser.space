// Pocket → classement → fiche → Notion pour les cours, l'app pour tout le reste (rangé par business et par sujet).
// - pg_cron (toutes les 15 minutes) : nouveaux enregistrements chez Pocket, puis traitement de la file.
// - Webhook Pocket (?hook=<jeton>, signature X-HeyPocket-Signature vérifiée) : traitement dès que la transcription est prête.
// - Admin (panel) : connexion des clés (testées puis rangées dans Vault), lancer maintenant, simuler un enregistrement,
//   retraiter, chercher et créer des pages Notion, lire un horaire depuis une photo ou un PDF.
// - École : jeton Cyberlearn (Moodle), liste des cours et des fichiers la nuit, téléchargement et lecture des PDF
//   par petits paquets, supports joints aux fiches de cours, préparations d'examen écrites dans Notion.
// Les clés Pocket, Notion, Mistral et Cyberlearn ne quittent jamais cette fonction.

import type { SupabaseClient } from "npm:@supabase/supabase-js@2.118.0";
import { bullet, callout, code, createPage, divider, equation, getPage, h2, longText, NotionError, notionTest, para, searchPages, todo, toggle, trashPage, childPages, appendBlocks, clearPage } from "../_shared/notion.ts";
import { MoodleError, parseMoodleToken, siteInfo } from "../_shared/moodle.ts";
import { allSupports, cyberlearnList, downloadPending, normsFor, scanBranch, supportsFor } from "../_shared/school.ts";
import { getRecording, listRecordings, pocketTest, verifyPocketSignature, webhookRecordingId, type PocketRecording } from "../_shared/pocket-api.ts";
import { classify, type Context, type ExamKind, type Kind, MODELS, mistralTest, type Provider, readSchedule, type Sheet, type Support, writeCards, writeCourseSummary, writeExam, writeSheet } from "../_shared/pocket-ai.ts";
import { sendAll } from "../_shared/push.ts";
import { adminClient, heartbeat, isAdminRequest, isCronRequest, json, readToken, storeToken } from "../_shared/supabase.ts";

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void };

type Settings = {
  enabled: boolean;
  pocket_key_ref: string | null;
  webhook_secret_ref: string | null;
  notion_key_ref: string | null;
  mistral_key_ref: string | null;
  ai_provider: "anthropic" | "mistral";
  ai_model: string;
  notion_inbox_page_id: string | null;
  notion_courses_page_id: string | null;
  notion_courses_by_app: boolean;
  notion_branches_page_id: string | null;
  webhook_token: string;
  last_polled_at: string | null;
  cyberlearn_token_ref: string | null;
  cyberlearn_user_id: number | null;
  cyberlearn_synced_at: string | null;
};

type Row = {
  id: string;
  pocket_id: string | null;
  source: "pocket" | "test" | "note";
  title: string | null;
  recorded_at: string | null;
  duration_s: number | null;
  transcript: string | null;
  pocket_summary: string | null;
  pocket_actions: { title: string; due: string | null }[];
  kind: Kind | null;
  course_id: string | null;
  business_id: string | null;
  classified_by: "horaire" | "ia" | "toi" | null;
  topic: string | null;
  attempts: number;
};

const LABEL: Record<Kind, string> = { cours: "Cours", reunion: "Réunion", idee: "Idée", autre: "Note" };
const TZ = "Europe/Zurich";
const MAX_PER_RUN = 3;

async function settings(db: SupabaseClient): Promise<Settings> {
  const { data } = await db.from("pocket_settings").select("*").eq("id", true).maybeSingle();
  if (!data) throw new Error("Table pocket_settings absente : applique la migration Pocket.");
  return data as Settings;
}

async function provider(db: SupabaseClient, s: Settings): Promise<Provider> {
  if (s.ai_provider === "mistral") {
    const key = await readToken(db, s.mistral_key_ref);
    if (!key) throw new Error("Mistral choisi, mais aucune clé Mistral n'est enregistrée.");
    return { kind: "mistral", model: (MODELS.mistral as readonly string[]).includes(s.ai_model) ? s.ai_model : "mistral-medium-latest", key };
  }
  return { kind: "anthropic", model: (MODELS.anthropic as readonly string[]).includes(s.ai_model) ? s.ai_model : "claude-sonnet-5-5" };
}

// --- Récupération chez Pocket ------------------------------------------------------------------

/** Prêt à traiter : un résumé Pocket, ou une transcription d'un enregistrement fini depuis 20 minutes. */
function ready(r: PocketRecording) {
  if (r.summary) return true;
  if (!r.transcript) return false;
  const done = r.state && /complet|done|ready|finish|summar/i.test(r.state);
  const old = r.recordedAt && Date.now() - new Date(r.recordedAt).getTime() > 20 * 60_000 + (r.durationS ?? 0) * 1000;
  return Boolean(done || old);
}

async function upsertRecording(db: SupabaseClient, r: PocketRecording) {
  const { data: cur } = await db.from("pocket_recordings").select("id, status").eq("pocket_id", r.pocketId).maybeSingle();
  // Déjà traité ou en cours : on ne touche à rien (une modification chez Pocket ne refait pas la fiche toute seule).
  if (cur && !["waiting", "error"].includes(cur.status)) return;
  const row = {
    pocket_id: r.pocketId,
    source: "pocket",
    title: r.title,
    recorded_at: r.recordedAt,
    duration_s: r.durationS,
    language: r.language,
    transcript: r.transcript,
    pocket_summary: r.summary,
    pocket_actions: r.actions,
    status: ready(r) ? "queued" : "waiting",
    error: null,
    updated_at: new Date().toISOString(),
  };
  if (cur) await db.from("pocket_recordings").update(row).eq("id", cur.id);
  else await db.from("pocket_recordings").insert(row);
}

async function poll(db: SupabaseClient, s: Settings) {
  const key = await readToken(db, s.pocket_key_ref);
  if (!key) return { polled: false, found: 0 };
  // Deux jours de recouvrement : un enregistrement synchronisé en retard depuis l'appareil n'est pas manqué.
  const since = new Date(new Date(s.last_polled_at ?? Date.now() - 7 * 86400_000).getTime() - 2 * 86400_000).toISOString().slice(0, 10);
  const list = await listRecordings(key, since);
  const ids = list.map((r) => r.id);
  const { data: known } = ids.length ? await db.from("pocket_recordings").select("pocket_id, status").in("pocket_id", ids) : { data: [] };
  const status = new Map((known ?? []).map((k) => [k.pocket_id as string, k.status as string]));
  const todo = ids.filter((id) => !status.has(id) || status.get(id) === "waiting").slice(0, 12);
  for (const id of todo) await upsertRecording(db, await getRecording(key, id));
  await db.from("pocket_settings").update({ last_polled_at: new Date().toISOString(), last_error: null }).eq("id", true);
  return { polled: true, found: todo.length };
}

// --- Classement --------------------------------------------------------------------------------

function zurichParts(iso: string) {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(iso));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  const weekday = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(get("weekday")) + 1;
  return { weekday, minutes: Number(get("hour")) * 60 + Number(get("minute")) };
}

const toMin = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + (m || 0);
};

const zurichDate = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date(iso));

/**
 * La période sans cours (vacances, fin de semestre) qui contient ce jour, s'il y en a une : l'horaire ne compte pas.
 * Table absente (migration pas appliquée) : comme s'il n'y en avait pas.
 */
async function breakOn(db: SupabaseClient, iso: string | null): Promise<string | null> {
  if (!iso) return null;
  const day = zurichDate(iso);
  const { data, error } = await db.from("school_breaks").select("label").lte("starts", day).or(`ends.is.null,ends.gte.${day}`).limit(1);
  if (error) return null;
  return (data?.[0]?.label as string | undefined) ?? null;
}

/**
 * Le cours dont le créneau contient le DÉBUT de l'enregistrement : de 10 minutes avant le début du cours jusqu'à sa fin.
 * Un enregistrement lancé après la fin d'un cours n'est plus ce cours. Si deux créneaux se touchent,
 * c'est celui qui commence le plus près du début de l'enregistrement qui gagne.
 */
async function slotCourse(db: SupabaseClient, startedAt: string | null) {
  if (!startedAt) return null;
  const { weekday, minutes } = zurichParts(startedAt);
  const { data } = await db.from("schedule_slots").select("course_id, starts, ends").eq("weekday", weekday);
  const hits = (data ?? []).filter((s) => minutes >= toMin(s.starts as string) - 10 && minutes < toMin(s.ends as string));
  hits.sort((a, b) => Math.abs(minutes - toMin(a.starts as string)) - Math.abs(minutes - toMin(b.starts as string)));
  return (hits[0]?.course_id as string | undefined) ?? null;
}

async function context(db: SupabaseClient): Promise<Context & { bySlug: Map<string, string>; byCourse: Map<string, string> }> {
  const [{ data: biz }, { data: projects }, { data: courses }, { data: used }] = await Promise.all([
    db.from("businesses").select("id, slug, name, description, websites").is("archived_at", null),
    db.from("projects").select("business_id, name, status").neq("status", "done"),
    db.from("courses").select("id, name"),
    db.from("pocket_recordings").select("topic").not("topic", "is", null).neq("kind", "cours").order("created_at", { ascending: false }).limit(200),
  ]);
  return {
    businesses: (biz ?? []).map((b) => ({
      slug: b.slug as string,
      name: b.name as string,
      description: (b.description as string | null) ?? null,
      websites: (b.websites as string[] | null) ?? [],
      projects: (projects ?? []).filter((p) => p.business_id === b.id).map((p) => p.name as string).slice(0, 15),
    })),
    courses: (courses ?? []).map((c) => c.name as string),
    topics: [...new Set((used ?? []).map((u) => u.topic as string))].slice(0, 40),
    bySlug: new Map((biz ?? []).map((b) => [b.slug as string, b.id as string])),
    byCourse: new Map((courses ?? []).map((c) => [(c.name as string).toLowerCase(), c.id as string])),
  };
}

// --- Traitement --------------------------------------------------------------------------------

function sheetBlocks(sheet: Sheet, row: Row, where: string, supports: Support[] = []) {
  const blocks: Record<string, unknown>[] = [callout(sheet.summary)];
  if (sheet.decisions.length) blocks.push(h2("Décisions"), ...sheet.decisions.map(bullet));
  for (const s of sheet.sections) blocks.push(h2(s.heading), ...s.points.map(bullet));
  if (sheet.terms.length) blocks.push(h2("Définitions"), ...sheet.terms.map((t) => bullet(`**${t.term}** : ${t.definition}`)));
  if (sheet.diagram.trim()) blocks.push(h2("Schéma"), code(sheet.diagram.trim()));
  if (sheet.questions.length) blocks.push(h2("Questions de révision"), ...sheet.questions.map((q) => todo(q)));
  if (sheet.tasks.length) blocks.push(h2("À faire"), ...sheet.tasks.map((t) => todo(t.due ? `${t.title} (pour le ${t.due})` : t.title)));
  const when = row.recorded_at
    ? new Intl.DateTimeFormat("fr-CH", { timeZone: TZ, weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }).format(new Date(row.recorded_at))
    : "date inconnue";
  const length = row.duration_s ? ` · ${Math.round(row.duration_s / 60)} min` : "";
  const from = supports.length ? ` · supports : ${supports.map((d) => d.name).join(", ")}` : "";
  blocks.push(divider(), para(`Enregistré ${when}${length} · ${where}${from}`));
  if (row.transcript) blocks.push(toggle("Retranscription complète", longText(row.transcript)));
  return blocks;
}

async function processOne(db: SupabaseClient, s: Settings, ai: Provider, ctx: Awaited<ReturnType<typeof context>>, row: Row) {
  const text = row.transcript ?? row.pocket_summary ?? "";
  if (!text.trim()) throw new Error("Ni transcription ni résumé : rien à mettre en forme.");

  // 1. Classement : ton choix ; sinon l'horaire, vérifié par l'IA sur le contenu ; sinon l'IA seule.
  //    Tout ce qui touche à l'école sans coller à l'horaire t'attend dans « À ranger » (avec une notification).
  let { kind, course_id: courseId, business_id: businessId, classified_by: by } = row;
  let title = row.title;
  let topic = row.topic;
  if (!kind) {
    // Vacances ou semestre fini : l'horaire ne compte pas, et un « cours » t'attend dans « À ranger ».
    // Une note écrite (« Noter ») n'est jamais un cours : l'horaire ne compte pas.
    const note = row.source === "note";
    const pause = note ? null : await breakOn(db, row.recorded_at);
    const slot = pause || note ? null : await slotCourse(db, row.recorded_at);
    const slotName = slot ? (ctx.courses.find((n) => ctx.byCourse.get(n.toLowerCase()) === slot) ?? null) : null;
    const c = await classify(ai, ctx, { title: row.title, recordedAt: row.recorded_at, text, scheduled: slotName, pause, note });
    if (note && c.kind === "cours") c.kind = "idee";
    const aiCourse = c.course ? (ctx.byCourse.get(c.course.toLowerCase()) ?? null) : null;
    title = title ?? c.title;
    let review: string | null = null;
    if (slot) {
      if (c.kind === "cours" && (!aiCourse || aiCourse === slot || c.confidence < 0.6)) {
        // Le contenu colle à l'horaire.
        kind = "cours";
        courseId = slot;
        by = "horaire";
      } else if (c.kind === "cours") {
        review = `enregistré pendant ${slotName ?? "un cours"}, mais ça ressemble à ${c.course}.`;
      } else if (c.confidence >= 0.6) {
        // Un appel, une réunion, une idée pendant le créneau : rangé d'après le contenu, fiche dans l'app.
      } else {
        // L'IA n'est pas sûre que ce ne soit pas le cours : l'horaire l'emporte.
        kind = "cours";
        courseId = slot;
        by = "horaire";
      }
    } else if (c.kind === "cours") {
      review = pause
        ? `ça ressemble à un cours${c.course ? ` (${c.course})` : ""}, mais tu n'as pas cours ce jour-là (${pause}).`
        : `ça ressemble à un cours${c.course ? ` (${c.course})` : ""}, mais aucun créneau de l'horaire à cette heure.`;
    }
    // Tout le reste (réunion, idée, note) est rangé d'office par sujet ; le business seulement si l'IA en est sûre.
    if (!review) {
      if (by !== "horaire") {
        kind = c.kind;
        businessId = c.business && c.confidence >= 0.6 ? (ctx.bySlug.get(c.business) ?? null) : null;
        by = "ia";
      }
    }
    topic = kind === "cours" ? null : c.topic.trim().slice(0, 40) || null;
    await db
      .from("pocket_recordings")
      .update({
        // En attente : on garde la proposition de l'IA pour pré-remplir ton choix, sans la considérer comme décidée.
        kind: review ? null : kind,
        course_id: review ? (aiCourse ?? slot) : courseId,
        business_id: review ? (c.business ? (ctx.bySlug.get(c.business) ?? null) : null) : businessId,
        classified_by: review ? null : by,
        confidence: c.confidence,
        reason: review ?? c.reason,
        topic,
        title,
        updated_at: new Date().toISOString(),
      })
      .eq("id", row.id);
    if (review) {
      await db.from("pocket_recordings").update({ status: "needs_review" }).eq("id", row.id);
      await sendAll(db, { title: "Pocket : à ranger", body: `${title ?? "Un enregistrement"} : ${review}`, url: "/automatisations/pocket", tag: `pocket-${row.id}` }).catch(() => {});
      return;
    }
  }

  if (!kind) throw new Error("Type d'enregistrement inconnu.");

  // 2. Où ça va.
  const [{ data: course }, { data: biz }] = await Promise.all([
    courseId ? db.from("courses").select("name, notion_page_id").eq("id", courseId).maybeSingle() : Promise.resolve({ data: null }),
    businessId ? db.from("businesses").select("name, notion_page_id").eq("id", businessId).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const where = course ? `Cours de ${course.name}` : biz ? `${biz.name}${topic ? ` · ${topic}` : ""}` : (topic ?? LABEL[kind]);
  // Seuls les cours vont dans Notion ; le reste (business, idées, notes) reste dans l'app.
  const school = kind === "cours";
  const target = school ? ((course?.notion_page_id as string | null) ?? null) : null;
  const token = school ? await readToken(db, s.notion_key_ref) : null;
  // Un cours sans dossier Notion : ça attend dans l'app, sauf si c'est toi qui as choisi (la fiche reste alors dans l'app).
  if (token && !target && by !== "toi") {
    const why = "pas de dossier Notion pour ça : choisis où le ranger.";
    await db.from("pocket_recordings").update({ status: "needs_review", kind: null, course_id: courseId, business_id: businessId, classified_by: null, reason: why, title, updated_at: new Date().toISOString() }).eq("id", row.id);
    await sendAll(db, { title: "Pocket : à ranger", body: `${title ?? "Un enregistrement"} : ${why}`, url: "/automatisations/pocket", tag: `pocket-${row.id}` }).catch(() => {});
    return;
  }

  // 3. La fiche.
  const { data: recipe } = await db.from("pocket_recipes").select("instructions").eq("kind", kind).maybeSingle();
  // Un cours : les PDF du prof les plus proches de la séance partent avec la transcription.
  // Les PDF de CE cours sont lus maintenant (45 secondes au plus, les plus récents d'abord), pas avant.
  if (kind === "cours" && courseId) await readCourse(db, s, courseId, 45).catch((e) => console.error("supports", e));
  // Plus les pages des normes (SIA…) qui parlent de la même chose.
  const supports =
    kind === "cours" && courseId ? [...(await supportsFor(db, courseId, text).catch(() => [])), ...(await normsFor(db, text.slice(0, 60_000)).catch(() => []))] : [];
  const sheet = await writeSheet(ai, (recipe?.instructions as string) ?? "Résumé clair et structuré.", {
    title: title ?? LABEL[kind],
    where,
    recordedAt: row.recorded_at,
    transcript: text,
    pocketSummary: row.transcript ? row.pocket_summary : null,
    supports,
  });

  // 4. Notion (si branché).
  let notion: { id: string; url: string } | null = null;
  if (token && target) {
    const day = row.recorded_at ? new Intl.DateTimeFormat("fr-CH", { timeZone: TZ, day: "numeric", month: "short" }).format(new Date(row.recorded_at)) : null;
    const page = await createPage(token, target, `${day ? `${day} · ` : ""}${sheet.title}`, sheetBlocks(sheet, { ...row, kind, course_id: courseId, business_id: businessId }, where, supports));
    notion = { id: page.id, url: page.url };
  }

  // 4 bis. Le résumé total du cours, réécrit avec cette nouvelle séance (sans bloquer la fiche s'il échoue).
  if (token && notion && kind === "cours" && courseId) {
    await db.from("pocket_recordings").update({ result: sheet, status: "done" }).eq("id", row.id);
    await updateCourseSummary(db, ai, token, courseId).catch((e) => console.error("résumé du cours", e));
  }
  // 4 ter. Les définitions de la séance deviennent des cartes de révision (sans IA).
  if (kind === "cours" && courseId) await termCards(db, courseId, [{ id: row.id, sheet }]).catch((e) => console.error("cartes", e));

  // 5. Tâches d'une réunion ou d'une idée : dans le business concerné.
  let tasks = 0;
  if (businessId && (kind === "reunion" || kind === "idee") && sheet.tasks.length) {
    const { data: last } = await db.from("project_tasks").select("position").eq("business_id", businessId).order("position", { ascending: false }).limit(1).maybeSingle();
    const rows = sheet.tasks.slice(0, 20).map((t, i) => ({
      business_id: businessId,
      title: t.title.slice(0, 200),
      due_date: /^\d{4}-\d{2}-\d{2}$/.test(t.due) ? t.due : null,
      notes: `Depuis l'enregistrement « ${sheet.title} »${notion ? ` : ${notion.url}` : ""}`.slice(0, 4000),
      position: ((last?.position as number | undefined) ?? 0) + i + 1,
    }));
    const { error } = await db.from("project_tasks").insert(rows);
    if (!error) tasks = rows.length;
  }

  await db
    .from("pocket_recordings")
    .update({
      status: "done",
      kind,
      course_id: courseId,
      business_id: businessId,
      classified_by: by,
      title: sheet.title,
      result: sheet,
      notion_page_id: notion?.id ?? null,
      notion_url: notion?.url ?? null,
      tasks_created: tasks,
      topic: school ? null : topic,
      error: token && !target ? "Pas encore de dossier Notion pour ça : relie la page du semestre (onglet Notion), puis « Refaire »." : null,
      processed_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", row.id);
  await sendAll(db, {
    title: `Pocket · ${LABEL[kind]}`,
    body: `${sheet.title} : ${notion ? `rangé dans ${where}` : `fiche prête dans l'app${!school && (biz || topic) ? ` (${biz?.name ?? topic})` : ""}`}${tasks ? `, ${tasks} tâche${tasks > 1 ? "s" : ""} ajoutée${tasks > 1 ? "s" : ""}` : ""}.`,
    url: notion?.url ?? `/automatisations/pocket/${row.id}`,
    tag: `pocket-${row.id}`,
  }).catch(() => {});
}

async function processQueue(db: SupabaseClient, only?: string) {
  const s = await settings(db);
  // Un traitement coupé net (délai dépassé) repart après 20 minutes.
  await db
    .from("pocket_recordings")
    .update({ status: "queued" })
    .eq("status", "processing")
    .lt("updated_at", new Date(Date.now() - 20 * 60_000).toISOString());
  let q = db.from("pocket_recordings").select("*").eq("status", "queued").order("created_at").limit(MAX_PER_RUN);
  if (only) q = db.from("pocket_recordings").select("*").eq("id", only).limit(1);
  const { data: rows } = await q;
  if (!rows?.length) return 0;
  const ai = await provider(db, s);
  const ctx = await context(db);
  let done = 0;
  for (const row of rows as Row[]) {
    await db.from("pocket_recordings").update({ status: "processing", attempts: row.attempts + 1, updated_at: new Date().toISOString() }).eq("id", row.id);
    try {
      await processOne(db, s, ai, ctx, row);
      done++;
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      // Erreur passagère : nouvel essai au prochain passage (3 essais en tout).
      const again = row.attempts + 1 < 3 && !(e instanceof NotionError && e.status === 404);
      await db.from("pocket_recordings").update({ status: again ? "queued" : "error", error: message, updated_at: new Date().toISOString() }).eq("id", row.id);
    }
  }
  return done;
}

/**
 * Un dossier Notion pour chaque cours qui n'en a pas, dans la page des cours (ex. « Semestre 5 »).
 * Une sous-page du même nom qui existe déjà est reprise telle quelle : rien n'est créé en double.
 */
const DAYS = ["Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi", "Dimanche"];

/** L'encadré d'horaire en tête d'une page de cours. */
function scheduleCallout(slots: { weekday: number; starts: string; ends: string; location: string | null }[]) {
  const lines = slots
    .sort((a, b) => a.weekday - b.weekday || a.starts.localeCompare(b.starts))
    .map((x) => `${DAYS[x.weekday - 1]} · ${x.starts.slice(0, 5)} – ${x.ends.slice(0, 5)}${x.location ? ` · ${x.location}` : ""}`);
  return {
    object: "block",
    type: "callout",
    callout: { rich_text: [{ type: "text", text: { content: lines.length ? lines.join("\n") : "Pas encore de créneau." } }], icon: { type: "emoji", emoji: "🗓️" }, color: "gray_background" },
  };
}

const SUMMARY_TITLE = "Résumé du cours";

/**
 * Où vont les pages de cours dans un semestre : sa sous-page « Branches » (ou « Cours », « Matières ») si elle existe,
 * sinon le semestre lui-même. Ainsi « Semestre 5 » garde sa structure (Branches, Notes récentes…).
 */
async function branchesOf(token: string, semesterId: string) {
  const kids = await childPages(token, semesterId);
  const pick = kids.find((k) => /branche/i.test(k.title)) ?? kids.find((k) => /^(cours|mati[eè]res?)\b/i.test(k.title.trim()));
  return pick?.id ?? null;
}

/**
 * Une page Notion pour chaque cours qui n'en a pas, dans les branches du semestre. Une page : l'horaire en encadré,
 * la sous-page « Résumé du cours » (réécrite après chaque séance), puis l'historique des enregistrements, par date.
 * Une page du même nom qui existe déjà est reprise telle quelle : rien n'est créé en double.
 */
async function courseFolders(db: SupabaseClient, s: Settings) {
  const parent = s.notion_branches_page_id ?? s.notion_courses_page_id;
  const token = await readToken(db, s.notion_key_ref);
  if (!parent || !token) return { created: 0, linked: 0, skipped: true };
  const [{ data }, { data: slots }] = await Promise.all([
    db.from("courses").select("id, name").is("notion_page_id", null).order("name"),
    db.from("schedule_slots").select("course_id, weekday, starts, ends, location"),
  ]);
  const bare = (id: string | null) => (id ?? "").replace(/-/g, "");
  const norm = (t: string) => t.trim().toLocaleLowerCase("fr");
  let created = 0;
  let linked = 0;
  for (const c of (data ?? []) as { id: string; name: string }[]) {
    const existing = (await searchPages(token, c.name, 20)).find((p) => bare(p.parent) === bare(parent) && norm(p.title) === norm(c.name));
    const mine = ((slots ?? []) as { course_id: string; weekday: number; starts: string; ends: string; location: string | null }[]).filter((x) => x.course_id === c.id);
    let summaryId: string | null = null;
    let page;
    if (existing) {
      page = existing;
      summaryId = (await childPages(token, page.id)).find((k) => norm(k.title) === norm(SUMMARY_TITLE))?.id ?? (await createPage(token, page.id, SUMMARY_TITLE, [para("Se remplit après la première séance enregistrée.")])).id;
      linked++;
    } else {
      page = await createPage(token, parent, c.name, [scheduleCallout(mine)]);
      summaryId = (await createPage(token, page.id, SUMMARY_TITLE, [para("Se remplit après la première séance enregistrée.")])).id;
      await appendBlocks(token, page.id, [h2("Enregistrements")]);
      created++;
    }
    await db.from("courses").update({ notion_page_id: page.id, notion_url: page.url, notion_by_app: !existing, notion_summary_page_id: summaryId }).eq("id", c.id);
  }
  return { created, linked, skipped: false };
}

/** Réécrit « Résumé du cours » à partir de toutes les fiches de ce cours. */
// --- Cartes de révision -----------------------------------------------------------------------

/** Une carte par définition des fiches (recto : le terme). Les doublons sont ignorés. Renvoie le nombre de nouvelles. */
async function termCards(db: SupabaseClient, courseId: string, sheets: { id: string; sheet: Sheet }[]) {
  const rows = sheets.flatMap(({ id, sheet }) =>
    (sheet.terms ?? [])
      .filter((t) => t.term?.trim() && t.definition?.trim())
      .map((t) => ({ course_id: courseId, front: t.term.trim().slice(0, 600), back: t.definition.trim().slice(0, 2000), source: "terme", recording_id: id })),
  );
  const unique = [...new Map(rows.map((x) => [x.front.toLowerCase(), x])).values()];
  if (!unique.length) return 0;
  const { data } = await db.from("review_cards").upsert(unique, { onConflict: "course_id,front", ignoreDuplicates: true }).select("id");
  return data?.length ?? 0;
}

/** Toutes les cartes d'un cours : définitions de chaque fiche, puis questions d'examen écrites par l'IA d'après les fiches. */
async function makeCards(db: SupabaseClient, courseId: string) {
  const { data: course } = await db.from("courses").select("name").eq("id", courseId).maybeSingle();
  if (!course) throw new Error("Cours introuvable.");
  const { data: rows } = await db
    .from("pocket_recordings")
    .select("id, recorded_at, created_at, result")
    .eq("course_id", courseId)
    .eq("kind", "cours")
    .eq("status", "done")
    .not("result", "is", null)
    .order("recorded_at", { ascending: true });
  const sheets = ((rows ?? []) as { id: string; recorded_at: string | null; created_at: string; result: Sheet }[]).filter((r) => r.result?.sections);
  if (!sheets.length) throw new Error("Pas encore de fiche pour ce cours : les cartes se créent à partir des fiches de séance.");
  const terms = await termCards(db, courseId, sheets.map((r) => ({ id: r.id, sheet: r.result })));
  const { data: existing } = await db.from("review_cards").select("front").eq("course_id", courseId).eq("source", "question");
  const ai = await provider(db, await settings(db));
  const day = (iso: string) => new Intl.DateTimeFormat("fr-CH", { timeZone: TZ, day: "numeric", month: "long" }).format(new Date(iso));
  const drafts = await writeCards(
    ai,
    course.name as string,
    sheets.map((r) => ({ date: day(r.recorded_at ?? r.created_at), sheet: r.result })),
    (existing ?? []).map((e) => e.front as string),
  );
  const cards = drafts.cards
    .filter((c) => c.front?.trim() && c.back?.trim())
    .slice(0, 60)
    .map((c) => ({ course_id: courseId, front: c.front.trim().slice(0, 600), back: c.back.trim().slice(0, 2000), source: "question" }));
  const unique = [...new Map(cards.map((x) => [x.front.toLowerCase(), x])).values()];
  const { data } = unique.length ? await db.from("review_cards").upsert(unique, { onConflict: "course_id,front", ignoreDuplicates: true }).select("id") : { data: [] };
  return { terms, questions: data?.length ?? 0 };
}

async function updateCourseSummary(db: SupabaseClient, ai: Provider, token: string, courseId: string) {
  const { data: course } = await db.from("courses").select("name, notion_summary_page_id").eq("id", courseId).maybeSingle();
  if (!course?.notion_summary_page_id) return;
  const { data: rows } = await db
    .from("pocket_recordings")
    .select("title, recorded_at, created_at, result")
    .eq("course_id", courseId)
    .eq("status", "done")
    .not("result", "is", null)
    .order("recorded_at", { ascending: true });
  const day = (iso: string) => new Intl.DateTimeFormat("fr-CH", { timeZone: TZ, day: "numeric", month: "long" }).format(new Date(iso));
  const sessions = ((rows ?? []) as { title: string | null; recorded_at: string | null; created_at: string; result: Sheet }[]).map((r) => ({
    date: day(r.recorded_at ?? r.created_at),
    sheet: r.result,
  }));
  if (!sessions.length) return;
  const sum = await writeCourseSummary(ai, course.name as string, sessions);
  const blocks: Record<string, unknown>[] = [callout(sum.summary)];
  for (const x of sum.sections) blocks.push(h2(x.heading), ...x.points.map(bullet));
  if (sum.terms.length) blocks.push(h2("Définitions"), ...sum.terms.map((t) => bullet(`**${t.term}** : ${t.definition}`)));
  if (sum.diagram.trim()) blocks.push(h2("Schéma"), code(sum.diagram.trim()));
  if (sum.questions.length) blocks.push(h2("Questions d'examen probables"), ...sum.questions.map((q) => todo(q)));
  blocks.push(divider(), para(`Mis à jour après ${sessions.length} séance${sessions.length > 1 ? "s" : ""} · dernière : ${sessions[sessions.length - 1].date}`));
  await clearPage(token, course.notion_summary_page_id as string);
  await appendBlocks(token, course.notion_summary_page_id as string, blocks);
}

/**
 * À la connexion de Notion : regarde ce qui existe déjà. La page « Semestre N » du semestre en cours devient la page
 * des cours (impair d'août à janvier, pair de février à juillet), et une page au nom exact d'un business devient son dossier.
 * Rien n'est remplacé : seulement ce qui n'est pas encore relié.
 */
async function notionSetup(db: SupabaseClient, s: Settings) {
  const token = await readToken(db, s.notion_key_ref);
  if (!token) return { skipped: true, courses: null as string | null, businesses: [] as string[], created: 0, linked: 0, seen: 0, sample: [] as string[] };
  const pages = await searchPages(token, "", 100);
  const norm = (t: string) => t.trim().toLocaleLowerCase("fr");
  let courses: string | null = null;
  if (!s.notion_courses_page_id) {
    const month = Number(new Intl.DateTimeFormat("en-GB", { timeZone: TZ, month: "numeric" }).format(new Date()));
    const odd = month >= 8 || month === 1;
    const pick = pages
      .map((p) => ({ p, n: Number(/semestre\s*(\d+)/i.exec(p.title)?.[1] ?? NaN) }))
      .filter((x) => Number.isFinite(x.n) && x.n % 2 === (odd ? 1 : 0))
      .sort((a, b) => b.n - a.n)[0];
    if (pick) {
      const branches = await branchesOf(token, pick.p.id);
      await db.from("pocket_settings").update({ notion_courses_page_id: pick.p.id, notion_courses_url: pick.p.url, notion_branches_page_id: branches }).eq("id", true);
      s.notion_courses_page_id = pick.p.id;
      s.notion_branches_page_id = branches;
      courses = pick.p.title;
    }
  }
  const businesses: string[] = [];
  const { data: biz } = await db.from("businesses").select("id, name").is("archived_at", null).is("notion_page_id", null);
  for (const b of (biz ?? []) as { id: string; name: string }[]) {
    const page = pages.find((p) => norm(p.title) === norm(b.name));
    if (!page) continue;
    await db.from("businesses").update({ notion_page_id: page.id, notion_url: page.url }).eq("id", b.id);
    businesses.push(b.name);
  }
  const folders = await courseFolders(db, s);
  // Pour comprendre ce que l'intégration voit quand rien n'est trouvé.
  const sample = pages.filter((p) => !p.parent).map((p) => p.title).concat(pages.filter((p) => p.parent).map((p) => p.title)).slice(0, 12);
  return { skipped: false, courses, businesses, created: folders.created, linked: folders.linked, seen: pages.length, sample, hasCoursesPage: !!s.notion_courses_page_id };
}

// --- École ---------------------------------------------------------------------------------------

/**
 * Cyberlearn, au rythme de l'horaire : au milieu de chaque cours, l'app regarde les fichiers de CETTE branche
 * (les profs déposent souvent juste avant ou pendant le cours). Rien n'est lu ici : les PDF le sont quand
 * l'enregistrement de la séance arrive. La liste complète des cours ne se refait qu'à la demande.
 */
async function school(db: SupabaseClient, s: Settings, opts: { list?: boolean; seconds?: number } = {}) {
  const token = await readToken(db, s.cyberlearn_token_ref);
  const deadline = Date.now() + (opts.seconds ?? 60) * 1000;
  let found = 0;
  if (token && s.cyberlearn_user_id) {
    try {
      if (opts.list) found += (await cyberlearnList(db, token, s.cyberlearn_user_id)).found;
      found += await midCourseScan(db, token);
      await db.from("pocket_settings").update({ cyberlearn_error: null }).eq("id", true);
    } catch (e) {
      await db.from("pocket_settings").update({ cyberlearn_error: e instanceof Error ? e.message : String(e) }).eq("id", true);
      if (e instanceof MoodleError && e.code === "invalidtoken") {
        await sendAll(db, { title: "École : Cyberlearn déconnecté", body: "Le jeton Cyberlearn ne marche plus : reconnecte-toi dans École → Cyberlearn.", url: "/automatisations/ecole/cyberlearn", tag: "cyberlearn" }).catch(() => {});
      }
    }
  }
  // En arrière-plan, seulement ce que tu as déposé toi-même ; Cyberlearn est lu branche par branche, à la demande.
  let read = 0;
  try {
    read = await downloadPending(db, token, deadline, { source: "depot" });
  } catch (e) {
    console.error("dépôts", e);
  }
  // Une préparation coupée net (délai dépassé) est marquée en erreur après 15 minutes.
  await db
    .from("exam_preps")
    .update({ status: "error", error: "Trop long pour une seule passe : relance-la avec un sujet plus ciblé.", updated_at: new Date().toISOString() })
    .eq("status", "processing")
    .lt("updated_at", new Date(Date.now() - 15 * 60_000).toISOString());
  return { found, read };
}

/** Les cours en train de se dérouler, passé leur moitié : leur branche est regardée une fois par séance. */
async function midCourseScan(db: SupabaseClient, token: string) {
  if (await breakOn(db, new Date().toISOString())) return 0;
  const { weekday, minutes } = zurichParts(new Date().toISOString());
  const { data } = await db.from("schedule_slots").select("course_id, starts, ends").eq("weekday", weekday);
  let found = 0;
  for (const slot of (data ?? []) as { course_id: string; starts: string; ends: string }[]) {
    const start = toMin(slot.starts);
    const end = toMin(slot.ends);
    if (minutes < start + (end - start) / 2 || minutes > end + 15) continue;
    // Déjà regardée depuis le début de cette séance ?
    const since = new Date(Date.now() - (minutes - start) * 60_000).toISOString();
    const { data: links } = await db.from("cyberlearn_courses").select("id, scanned_at").eq("course_id", slot.course_id).eq("ignored", false);
    if (!links?.length || links.every((l) => l.scanned_at && (l.scanned_at as string) >= since)) continue;
    found += await scanBranch(db, token, slot.course_id);
  }
  return found;
}

/** Regarde la branche sur Cyberlearn (un fichier déposé à l'instant compte), puis lit ses supports en attente. */
async function readCourse(db: SupabaseClient, s: Settings, courseId: string, seconds: number, ids?: string[] | null) {
  const token = await readToken(db, s.cyberlearn_token_ref);
  if (token && !ids?.length) await scanBranch(db, token, courseId).catch((e) => console.error("cyberlearn", e));
  try {
    return await downloadPending(db, token, Date.now() + seconds * 1000, ids?.length ? { ids, limit: 40 } : { courseId, limit: 40 });
  } catch (e) {
    await db.from("pocket_settings").update({ cyberlearn_error: e instanceof Error ? e.message : String(e) }).eq("id", true);
    return 0;
  }
}

const EXAM_TITLE: Record<ExamKind, string> = { resume: "Résumé d'examen", formulaire: "Formulaire", questions: "Questions d'entraînement" };

/** Une préparation d'examen : toutes les fiches du cours et ses supports, une page Notion sous la page du cours. */
async function processExam(db: SupabaseClient, id: string) {
  const { data: prep } = await db.from("exam_preps").select("id, course_id, kind, focus, doc_ids").eq("id", id).maybeSingle();
  if (!prep) return;
  await db.from("exam_preps").update({ status: "processing", error: null, updated_at: new Date().toISOString() }).eq("id", id);
  try {
    const s = await settings(db);
    const { data: course } = await db.from("courses").select("name, notion_page_id").eq("id", prep.course_id).maybeSingle();
    if (!course) throw new Error("Cours introuvable.");
    const token = await readToken(db, s.notion_key_ref);
    if (!token || !course.notion_page_id) throw new Error("Ce cours n'a pas de page Notion : synchronise l'horaire d'abord.");
    const { data: rows } = await db
      .from("pocket_recordings")
      .select("recorded_at, created_at, result")
      .eq("course_id", prep.course_id)
      .eq("status", "done")
      .not("result", "is", null)
      .order("recorded_at", { ascending: true });
    const day = (iso: string) => new Intl.DateTimeFormat("fr-CH", { timeZone: TZ, day: "numeric", month: "long" }).format(new Date(iso));
    const sessions = ((rows ?? []) as { recorded_at: string | null; created_at: string; result: Sheet }[]).map((r) => ({ date: day(r.recorded_at ?? r.created_at), sheet: r.result }));
    const ids = (prep.doc_ids as string[] | null) ?? null;
    await readCourse(db, s, prep.course_id as string, 60, ids);
    const own = await allSupports(db, prep.course_id as string, 400_000, ids);
    // Les normes utiles : cherchées d'après la matière (fiches de séance, sujet ciblé, titres des supports).
    const subject = [prep.focus ?? "", course.name, ...sessions.map((x) => [x.sheet.title, x.sheet.summary, ...x.sheet.sections.flatMap((sec) => [sec.heading, ...sec.points])].join(" ")), ...own.map((d) => d.text.slice(0, 20_000))].join(" ");
    const docs = [...own, ...(await normsFor(db, subject.slice(0, 200_000), 80_000).catch(() => []))];
    if (ids?.length && !own.length) throw new Error("Aucun des PDF choisis n'a pu être lu (scanné, trop lourd ou pas un PDF).");
    if (!sessions.length && !docs.length) throw new Error("Rien à réviser pour ce cours : aucune fiche de séance ni aucun support lu.");
    const kind = prep.kind as ExamKind;
    const exam = await writeExam(await provider(db, s), { course: course.name as string, kind, focus: (prep.focus as string | null) ?? null, sessions, docs });

    const blocks: Record<string, unknown>[] = [callout(exam.intro)];
    for (const sec of exam.sections) {
      blocks.push(h2(sec.heading), ...sec.points.map(bullet));
      for (const f of sec.formulas) blocks.push(para(`**${f.name}**`), equation(f.latex), para(f.meaning));
    }
    if (exam.terms.length) blocks.push(h2("Définitions"), ...exam.terms.map((t) => bullet(`**${t.term}** : ${t.definition}`)));
    if (exam.questions.length) blocks.push(h2("Questions"), ...exam.questions.map((q) => toggle(q.question, longText(q.answer))));
    const today = new Intl.DateTimeFormat("fr-CH", { timeZone: TZ, day: "numeric", month: "long", year: "numeric" }).format(new Date());
    blocks.push(
      divider(),
      para(`Préparé le ${today} à partir de ${sessions.length} séance${sessions.length > 1 ? "s" : ""} et ${docs.length} support${docs.length > 1 ? "s" : ""}${docs.length ? ` (${docs.map((d) => d.name).join(", ")})` : ""}.`),
    );
    const page = await createPage(token, course.notion_page_id as string, `${EXAM_TITLE[kind]}${prep.focus ? ` · ${String(prep.focus).slice(0, 60)}` : ""}`, blocks);
    await db.from("exam_preps").update({ status: "done", notion_url: page.url, updated_at: new Date().toISOString() }).eq("id", id);
    await sendAll(db, { title: `École · ${EXAM_TITLE[kind]}`, body: `${course.name} : prêt dans Notion.`, url: page.url, tag: `exam-${id}` }).catch(() => {});
  } catch (e) {
    await db.from("exam_preps").update({ status: "error", error: (e instanceof Error ? e.message : String(e)).slice(0, 500), updated_at: new Date().toISOString() }).eq("id", id);
  }
}

/**
 * Juste après un cours de l'horaire (de la fin du cours à 2 heures après) : c'est là que la retranscription
 * de la séance arrive chez Pocket. En dehors (et pendant les vacances), un passage par heure suffit pour le reste
 * (réunions, idées) ; le webhook, lui, les amène tout de suite.
 */
async function afterCourse(db: SupabaseClient) {
  if (await breakOn(db, new Date().toISOString())) return false;
  const { weekday, minutes } = zurichParts(new Date().toISOString());
  const { data } = await db.from("schedule_slots").select("ends").eq("weekday", weekday);
  return (data ?? []).some((x) => minutes >= toMin(x.ends as string) && minutes <= toMin(x.ends as string) + 120);
}

async function run(db: SupabaseClient, force = false) {
  try {
    const s = await settings(db);
    if (!s.enabled && !force) return;
    let polled = { polled: false, found: 0 };
    try {
      const hourly = zurichParts(new Date().toISOString()).minutes % 60 < 15;
      if (force || hourly || (await afterCourse(db))) polled = await poll(db, s);
    } catch (e) {
      await db.from("pocket_settings").update({ last_error: e instanceof Error ? e.message : String(e) }).eq("id", true);
    }
    const done = await processQueue(db);
    const docs = await school(db, s).catch(() => ({ found: 0, read: 0 }));
    await heartbeat(db, "pocket", true, `${polled.found} nouveau${polled.found > 1 ? "x" : ""}, ${done} rangé${done > 1 ? "s" : ""}, ${docs.read} support${docs.read > 1 ? "s" : ""} lu${docs.read > 1 ? "s" : ""}`);
  } catch (e) {
    await heartbeat(db, "pocket", false, e instanceof Error ? e.message : String(e));
  }
}

// --- Entrée ------------------------------------------------------------------------------------

const later = (p: Promise<unknown>) => EdgeRuntime.waitUntil(p.catch((e) => console.error("pocket", e)));

async function connectKey(db: SupabaseClient, field: "pocket_key_ref" | "notion_key_ref" | "mistral_key_ref" | "webhook_secret_ref", value: string, name: string) {
  const s = await settings(db);
  const ref = await storeToken(db, value, `pocket:${name}`, s[field]);
  await db.from("pocket_settings").update({ [field]: ref, updated_at: new Date().toISOString() }).eq("id", true);
}

Deno.serve(async (req) => {
  const db = adminClient();
  const url = new URL(req.url);

  // Webhook Pocket : le jeton de l'adresse, puis la signature si un secret est enregistré.
  const hook = url.searchParams.get("hook");
  if (hook) {
    const raw = await req.text();
    const s = await settings(db).catch(() => null);
    if (!s || hook !== s.webhook_token) return json({ error: "unknown hook" }, 404);
    const secret = await readToken(db, s.webhook_secret_ref);
    if (secret && !(await verifyPocketSignature(secret, req.headers, raw))) return json({ error: "bad signature" }, 401);
    let payload: Record<string, unknown> = {};
    try {
      payload = JSON.parse(raw);
    } catch {
      return json({ ok: true });
    }
    const event = String(payload.event ?? "");
    const id = webhookRecordingId(payload);
    if (id && s.enabled && ["transcription.completed", "summary.completed", "summary.regenerated", "recording.created"].includes(event)) {
      later(
        (async () => {
          const key = await readToken(db, s.pocket_key_ref);
          if (!key) return;
          await upsertRecording(db, await getRecording(key, id));
          await processQueue(db);
        })(),
      );
    }
    return json({ ok: true });
  }

  const cron = await isCronRequest(req);
  const admin = !cron && (await isAdminRequest(req));
  if (!cron && !admin) return json({ error: "unauthorized" }, 401);
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const action = String(body.action ?? "");

  if (cron || action === "run") {
    later(run(db, !cron));
    return json({ ok: true, started: true });
  }

  try {
    switch (action) {
      case "connect_pocket": {
        const key = String(body.key ?? "").trim();
        if (key.length < 10) return json({ ok: false, error: "Clé Pocket invalide." });
        await pocketTest(key);
        await connectKey(db, "pocket_key_ref", key, "api");
        later(run(db));
        return json({ ok: true });
      }
      case "connect_webhook_secret": {
        const secret = String(body.key ?? "").trim();
        if (secret.length < 8) return json({ ok: false, error: "Secret trop court." });
        await connectKey(db, "webhook_secret_ref", secret, "webhook");
        return json({ ok: true });
      }
      case "connect_notion": {
        const key = String(body.key ?? "").trim();
        if (key.length < 10) return json({ ok: false, error: "Jeton Notion invalide." });
        const me = await notionTest(key);
        await connectKey(db, "notion_key_ref", key, "notion");
        return json({ ok: true, workspace: me.workspace, setup: await notionSetup(db, await settings(db)) });
      }
      case "connect_mistral": {
        const key = String(body.key ?? "").trim();
        if (key.length < 10) return json({ ok: false, error: "Clé Mistral invalide." });
        await mistralTest(key);
        await connectKey(db, "mistral_key_ref", key, "mistral");
        return json({ ok: true });
      }
      case "connect_cyberlearn": {
        const token = parseMoodleToken(String(body.key ?? ""));
        if (!token) return json({ ok: false, error: "Je ne trouve pas de jeton là-dedans : colle le lien complet « moodlemobile://token=… »." });
        const me = await siteInfo(token);
        const s = await settings(db);
        const ref = await storeToken(db, token, "pocket:cyberlearn", s.cyberlearn_token_ref);
        await db.from("pocket_settings").update({ cyberlearn_token_ref: ref, cyberlearn_user_id: me.userId, cyberlearn_error: null, updated_at: new Date().toISOString() }).eq("id", true);
        const list = await cyberlearnList(db, token, me.userId);
        await db.from("pocket_settings").update({ cyberlearn_synced_at: new Date().toISOString() }).eq("id", true);
        later(school(db, await settings(db), { seconds: 120 }));
        return json({ ok: true, name: me.name, ...list });
      }
      case "cyberlearn_sync": {
        const s = await settings(db);
        if (!s.cyberlearn_token_ref) return json({ ok: false, error: "Cyberlearn n'est pas encore connecté." });
        const token = await readToken(db, s.cyberlearn_token_ref);
        if (!token || !s.cyberlearn_user_id) return json({ ok: false, error: "Cyberlearn n'est pas encore connecté." });
        const list = await cyberlearnList(db, token, s.cyberlearn_user_id);
        await db.from("pocket_settings").update({ cyberlearn_synced_at: new Date().toISOString(), cyberlearn_error: null }).eq("id", true);
        later(school(db, await settings(db), { seconds: 120 }));
        return json({ ok: true, ...list });
      }
      case "school_read": {
        // Un dépôt ou une relecture : les fichiers en attente sont lus tout de suite.
        later(school(db, await settings(db), { seconds: 120 }));
        return json({ ok: true });
      }
      case "exam": {
        const id = String(body.id ?? "");
        later(processExam(db, id));
        return json({ ok: true });
      }
      case "status": {
        const s = await settings(db);
        return json({
          ok: true,
          pocket: !!s.pocket_key_ref,
          notion: !!s.notion_key_ref,
          mistral: !!s.mistral_key_ref,
          webhookSecret: !!s.webhook_secret_ref,
          claude: !!Deno.env.get("ANTHROPIC_API_KEY"),
        });
      }
      case "simulate": {
        const text = String(body.text ?? "").trim();
        if (text.length < 40) return json({ ok: false, error: "Colle au moins quelques phrases." });
        const at = typeof body.recorded_at === "string" && body.recorded_at ? new Date(body.recorded_at).toISOString() : new Date().toISOString();
        const { data, error } = await db
          .from("pocket_recordings")
          .insert({ source: "test", title: String(body.title ?? "").trim() || null, recorded_at: at, transcript: text, status: "queued" })
          .select("id")
          .single();
        if (error) throw error;
        later(processQueue(db, data.id as string));
        return json({ ok: true, id: data.id });
      }
      case "note": {
        // « Noter » : une phrase tapée ou dictée, rangée comme un enregistrement (business, sujet, tâches).
        const text = String(body.text ?? "").trim().slice(0, 20_000);
        if (text.length < 3) return json({ ok: false, error: "Écris au moins quelques mots." });
        const { data, error } = await db
          .from("pocket_recordings")
          .insert({ source: "note", title: null, recorded_at: new Date().toISOString(), transcript: text, status: "queued" })
          .select("id")
          .single();
        if (error) throw error;
        later(processQueue(db, data.id as string));
        return json({ ok: true, id: data.id });
      }
      case "cards": {
        const id = String(body.course_id ?? "");
        if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ ok: false, error: "Cours inconnu." });
        return json({ ok: true, ...(await makeCards(db, id)) });
      }
      case "process": {
        const id = String(body.id ?? "");
        await db.from("pocket_recordings").update({ status: "queued", attempts: 0, error: null }).eq("id", id);
        later(processQueue(db, id));
        return json({ ok: true });
      }
      case "notion_search": {
        const token = await readToken(db, (await settings(db)).notion_key_ref);
        if (!token) return json({ ok: false, error: "Notion n'est pas encore connecté." });
        return json({ ok: true, pages: await searchPages(token, String(body.query ?? "").slice(0, 200)) });
      }
      case "notion_page": {
        const token = await readToken(db, (await settings(db)).notion_key_ref);
        if (!token) return json({ ok: false, error: "Notion n'est pas encore connecté." });
        return json({ ok: true, page: await getPage(token, String(body.id ?? "")) });
      }
      case "notion_create": {
        const token = await readToken(db, (await settings(db)).notion_key_ref);
        if (!token) return json({ ok: false, error: "Notion n'est pas encore connecté." });
        const title = String(body.title ?? "").trim();
        if (!title) return json({ ok: false, error: "Donne un nom à la page." });
        const page = await createPage(token, String(body.parent_id ?? ""), title, [], undefined);
        return json({ ok: true, page });
      }
      case "notion_setup": {
        return json({ ok: true, setup: await notionSetup(db, await settings(db)) });
      }
      case "notion_semesters": {
        // Ce que l'intégration voit : les pages « Semestre » (avec leur page parente, ex. « GC3 / Semestre 5 »),
        // et les pages du haut où en créer une si elle n'existe pas encore.
        const token = await readToken(db, (await settings(db)).notion_key_ref);
        if (!token) return json({ ok: false, error: "Notion n'est pas encore connecté." });
        const [all, sem, me] = await Promise.all([searchPages(token, "", 100), searchPages(token, "semestre", 50), notionTest(token).catch(() => null)]);
        const bare = (id: string | null) => (id ?? "").replace(/-/g, "");
        const titles = new Map([...all, ...sem].map((p) => [bare(p.id), p.title]));
        const path = (p: { parent: string | null; title: string }) => {
          const up = p.parent ? titles.get(bare(p.parent)) : null;
          return up ? `${up} / ${p.title}` : p.title;
        };
        const month = Number(new Intl.DateTimeFormat("en-GB", { timeZone: TZ, month: "numeric" }).format(new Date()));
        const odd = month >= 8 || month === 1;
        const num = (t: string) => Number(/semestre\s*(\d+)/i.exec(t)?.[1] ?? NaN);
        const semesters = sem
          .filter((p) => /semestre/i.test(p.title))
          // Le semestre en cours d'abord (impair d'août à janvier), puis les autres.
          .sort((a, b) => Number(num(b.title) % 2 === (odd ? 1 : 0)) - Number(num(a.title) % 2 === (odd ? 1 : 0)) || (num(b.title) || 0) - (num(a.title) || 0))
          .map((p) => ({ id: p.id, title: path(p), url: p.url }));
        // Où créer un semestre : les pages sans parent visible (ex. « GC3 »), en premier celles qui contiennent déjà un semestre.
        // Jamais un semestre comme parent d'un autre ; en premier, la page qui contient déjà des semestres (ex. HEPIA GC3).
        const withSem = new Set(sem.map((p) => bare(p.parent)));
        const parents = [...all, ...sem]
          .filter((p, i, arr) => !/semestre/i.test(p.title) && arr.findIndex((q) => bare(q.id) === bare(p.id)) === i)
          .filter((p) => withSem.has(bare(p.id)) || !p.parent || !titles.has(bare(p.parent)))
          .sort((a, b) => Number(withSem.has(bare(b.id))) - Number(withSem.has(bare(a.id))))
          .map((p) => ({ id: p.id, title: p.title, url: p.url }));
        // Des semestres visibles dont la page du dessus ne l'est pas : il faut la partager pour pouvoir y créer.
        const hiddenParent = sem.some((p) => /semestre/i.test(p.title) && p.parent && !titles.has(bare(p.parent)));
        return json({ ok: true, semesters, parents, hiddenParent, workspace: me?.workspace ?? null, seen: all.length });
      }
      case "schedule_sync": {
        const s = await settings(db);
        const token = await readToken(db, s.notion_key_ref);
        if (!token) return json({ ok: false, error: "Notion n'est pas encore connecté." });
        const pageId = String(body.page_id ?? "").trim();
        const create = body.create as { parent_id?: string; title?: string } | undefined;
        const bare = (id: string | null) => (id ?? "").replace(/-/g, "");
        let next: { id: string; url: string; byApp: boolean } | null = null;
        if (create?.parent_id && create.title?.trim()) {
          // Tu as dit oui : la page de semestre est créée sous la page choisie (ex. HEPIA GC3).
          const parent = await getPage(token, create.parent_id);
          if (/semestre/i.test(parent.title)) return json({ ok: false, error: "Un semestre ne se range pas dans un autre semestre : choisis la page du dessus (ex. HEPIA GC3)." });
          const page = await createPage(token, parent.id, create.title.trim().slice(0, 120), []);
          next = { id: page.id, url: page.url, byApp: true };
        } else if (pageId) {
          const page = await getPage(token, pageId);
          next = { id: page.id, url: page.url, byApp: false };
        }
        let moved = 0;
        if (next && bare(next.id) !== bare(s.notion_courses_page_id)) {
          // Changement de semestre : les pages de cours que l'app avait créées partent à la corbeille de Notion
          // (récupérables 30 jours) et sont recréées dans le nouveau semestre. Tes propres pages ne sont jamais touchées.
          const { data: old } = await db.from("courses").select("id, notion_page_id, notion_by_app").not("notion_page_id", "is", null);
          for (const c of (old ?? []) as { id: string; notion_page_id: string; notion_by_app: boolean }[]) {
            if (c.notion_by_app) {
              await trashPage(token, c.notion_page_id);
              moved++;
            }
            await db.from("courses").update({ notion_page_id: null, notion_url: null, notion_by_app: false }).eq("id", c.id);
          }
          if (s.notion_courses_by_app && s.notion_courses_page_id) await trashPage(token, s.notion_courses_page_id);
          await db.from("pocket_settings").update({ notion_courses_page_id: next.id, notion_courses_url: next.url, notion_courses_by_app: next.byApp }).eq("id", true);
          s.notion_courses_page_id = next.id;
          s.notion_courses_by_app = next.byApp;
        }
        // À chaque synchro : relire la structure du semestre (une page « Branches » a pu être ajoutée).
        if (s.notion_courses_page_id) {
          const branches = await branchesOf(token, s.notion_courses_page_id);
          if (branches !== s.notion_branches_page_id) {
            await db.from("pocket_settings").update({ notion_branches_page_id: branches }).eq("id", true);
            s.notion_branches_page_id = branches;
          }
        }
        if (!s.notion_courses_page_id) return json({ ok: false, error: "Choisis d'abord ta page de semestre." });
        return json({ ok: true, moved, ...(await courseFolders(db, s)) });
      }
      case "course_folders": {
        return json({ ok: true, ...(await courseFolders(db, await settings(db))) });
      }
      case "schedule_read": {
        const s = await settings(db);
        const media = String(body.media_type ?? "");
        const data = String(body.data ?? "");
        if (!/^(image\/(png|jpeg|webp|gif)|application\/pdf)$/.test(media) || !data) return json({ ok: false, error: "Envoie une image (PNG, JPEG) ou un PDF." });
        const slots = await readSchedule(await provider(db, s), { mediaType: media, data });
        return json({ ok: true, slots });
      }
      default:
        return json({ ok: false, error: "Action inconnue." }, 400);
    }
  } catch (e) {
    return json({ ok: false, error: e instanceof Error ? e.message : String(e) });
  }
});
