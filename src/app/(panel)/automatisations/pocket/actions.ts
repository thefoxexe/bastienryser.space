"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth";
import { callEdgeFunction } from "@/lib/edge";
import { AI_MODELS } from "@/lib/pocket-shared";
import { createClient } from "@/lib/supabase/server";

export type FormState = { ok?: boolean; error?: string; message?: string; nonce?: number };
type Setup = { skipped?: boolean; courses?: string | null; businesses?: string[]; created?: number; linked?: number; seen?: number; sample?: string[]; hasCoursesPage?: boolean };
type EdgeResult = { ok?: boolean; error?: string; code?: string; message?: string; workspace?: string; setup?: Setup };

/** Ce que l'analyse de Notion a relié, en une phrase. */
function setupMessage(st: Setup | undefined) {
  if (!st || st.skipped) return "";
  const parts: string[] = [];
  if (st.courses) parts.push(`les cours vont dans « ${st.courses} »`);
  if (st.businesses?.length) parts.push(`dossiers reliés : ${st.businesses.join(", ")}`);
  if (st.created) parts.push(`${st.created} dossier${st.created > 1 ? "s" : ""} de cours créé${st.created > 1 ? "s" : ""}`);
  if (st.linked) parts.push(`${st.linked} dossier${st.linked > 1 ? "s" : ""} de cours existant${st.linked > 1 ? "s" : ""} repris`);
  let msg = parts.length ? `J'ai regardé ton Notion : ${parts.join(" ; ")}.` : "J'ai regardé ton Notion : rien de nouveau à relier.";
  if (!st.hasCoursesPage) {
    msg += st.seen
      ? ` Pas de page « Semestre » parmi les ${st.seen} pages que je vois (${(st.sample ?? []).join(", ")}). Si ton semestre n'y est pas, partage la page du dessus avec l'intégration ; sinon choisis-la à la main ci-contre (« Page des cours »).`
      : " Je ne vois aucune page : dans Notion, sur GC3, « … » → Connexions → ajoute l'intégration.";
  }
  return msg;
}

const refresh = () => {
  revalidatePath("/automatisations/pocket", "layout");
  revalidatePath("/automatisations/ecole", "layout");
};
const uuid = z.string().uuid();

function edgeError(res: EdgeResult | null, fallback: string) {
  if (!res) return "Le serveur ne répond pas : réessaie dans un instant.";
  if (res.code === "NOT_FOUND" || /not found/i.test(res.message ?? "")) return "La fonction « pocket » n'est pas encore déployée sur Supabase.";
  return res.error ?? fallback;
}

// ---------------------------------------------------------------------------
// Clés : testées puis rangées dans Vault par l'Edge Function, jamais stockées ici.
// ---------------------------------------------------------------------------

const KEY_ACTIONS = { pocket: "connect_pocket", notion: "connect_notion", mistral: "connect_mistral", webhook: "connect_webhook_secret" } as const;

export async function connectKey(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireAdmin();
  const which = String(formData.get("which")) as keyof typeof KEY_ACTIONS;
  if (!(which in KEY_ACTIONS)) return { error: "Clé inconnue." };
  const res = await callEdgeFunction<EdgeResult>("pocket", { action: KEY_ACTIONS[which], key: String(formData.get("key") ?? "") }, 90_000);
  if (!res?.ok) return { error: edgeError(res, "Clé refusée.") };
  refresh();
  const base = res.workspace ? `Connecté à l'espace « ${res.workspace} ».` : "Clé vérifiée et rangée dans le coffre.";
  return { ok: true, message: [base, setupMessage(res.setup)].filter(Boolean).join(" "), nonce: Date.now() };
}

/** Relit Notion : page du semestre en cours, dossiers des business, dossiers de cours manquants. */
export async function analyseNotion(): Promise<FormState> {
  await requireAdmin();
  const res = await callEdgeFunction<EdgeResult>("pocket", { action: "notion_setup" }, 90_000);
  if (!res?.ok) return { error: edgeError(res, "Analyse impossible.") };
  if (res.setup?.skipped) return { error: "Connecte d'abord Notion dans les réglages." };
  refresh();
  return { ok: true, message: setupMessage(res.setup) };
}

const aiSchema = z.object({ model: z.enum(AI_MODELS.map((m) => m.id) as [string, ...string[]]) });

export async function saveAi(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireAdmin();
  const parsed = aiSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "Modèle inconnu." };
  const model = AI_MODELS.find((m) => m.id === parsed.data.model)!;
  const supabase = await createClient();
  const { error } = await supabase
    .from("pocket_settings")
    .update({ ai_provider: model.provider, ai_model: model.id, enabled: formData.get("enabled") === "on", updated_at: new Date().toISOString() })
    .eq("id", true);
  if (error) return { error: "Enregistrement impossible." };
  refresh();
  return { ok: true, message: "Enregistré.", nonce: Date.now() };
}

// ---------------------------------------------------------------------------
// Enregistrements
// ---------------------------------------------------------------------------

export async function runNow(): Promise<FormState> {
  await requireAdmin();
  const res = await callEdgeFunction<EdgeResult>("pocket", { action: "run" }, 15_000);
  if (!res?.ok) return { error: edgeError(res, "Lancement impossible.") };
  refresh();
  return { ok: true, message: "C'est parti : les nouveautés arrivent dans une minute environ.", nonce: Date.now() };
}

const simulateSchema = z.object({
  title: z.string().trim().max(200).default(""),
  recordedAt: z.string().trim().max(40).default(""),
  text: z.string().trim().min(40, "Colle au moins quelques phrases.").max(400_000, "Texte trop long."),
});

/** Un faux enregistrement, traité pour de vrai (horaire, IA, Notion) : pour tout essayer avant d'avoir le Pocket. */
export async function simulate(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireAdmin();
  const parsed = simulateSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Données invalides." };
  const d = parsed.data;
  // L'heure saisie est celle de Zurich : on la convertit avant l'envoi.
  const recordedAt = d.recordedAt ? zurichToIso(d.recordedAt) : "";
  const res = await callEdgeFunction<EdgeResult>("pocket", { action: "simulate", title: d.title, recorded_at: recordedAt, text: d.text }, 20_000);
  if (!res?.ok) return { error: edgeError(res, "Simulation impossible.") };
  refresh();
  return { ok: true, message: "Enregistrement ajouté : la fiche s'écrit (une à deux minutes).", nonce: Date.now() };
}

/** « 2026-12-17T08:25 » (heure de Zurich) → ISO UTC. */
function zurichToIso(local: string) {
  const guess = new Date(`${local}:00Z`);
  const shown = new Date(guess.toLocaleString("en-US", { timeZone: "Europe/Zurich" }));
  const utc = new Date(guess.toLocaleString("en-US", { timeZone: "UTC" }));
  return new Date(guess.getTime() - (shown.getTime() - utc.getTime())).toISOString();
}

export async function reprocess(id: string): Promise<FormState> {
  await requireAdmin();
  if (!uuid.safeParse(id).success) return { error: "Enregistrement inconnu." };
  const res = await callEdgeFunction<EdgeResult>("pocket", { action: "process", id }, 15_000);
  if (!res?.ok) return { error: edgeError(res, "Relance impossible.") };
  refresh();
  return { ok: true };
}

const classifySchema = z.object({
  id: uuid,
  kind: z.enum(["cours", "reunion", "idee", "autre"]),
  target: z.string().default(""),
});

/** Tu choisis toi-même : type et dossier, puis la fiche s'écrit. */
export async function classifyRecording(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireAdmin();
  const parsed = classifySchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "Choix invalide." };
  const { id, kind, target } = parsed.data;
  const [type, ref] = target.split(":");
  const courseId = type === "course" && uuid.safeParse(ref).success ? ref : null;
  const businessId = type === "business" && uuid.safeParse(ref).success ? ref : null;
  const supabase = await createClient();
  const { error } = await supabase
    .from("pocket_recordings")
    .update({ kind, course_id: courseId, business_id: businessId, classified_by: "toi", status: "queued", attempts: 0, error: null, updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) return { error: "Enregistrement impossible." };
  await callEdgeFunction("pocket", { action: "process", id }, 15_000);
  refresh();
  revalidatePath("/");
  return { ok: true, nonce: Date.now() };
}

export async function ignoreRecording(id: string): Promise<FormState> {
  await requireAdmin();
  if (!uuid.safeParse(id).success) return { error: "Enregistrement inconnu." };
  const supabase = await createClient();
  await supabase.from("pocket_recordings").update({ status: "ignored", updated_at: new Date().toISOString() }).eq("id", id);
  refresh();
  revalidatePath("/");
  return { ok: true };
}

export async function deleteRecording(id: string): Promise<FormState> {
  await requireAdmin();
  if (!uuid.safeParse(id).success) return { error: "Enregistrement inconnu." };
  const supabase = await createClient();
  await supabase.from("pocket_recordings").delete().eq("id", id);
  refresh();
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Dossiers de cours dans Notion
// ---------------------------------------------------------------------------

/** Crée (ou retrouve) dans la page des cours un dossier Notion pour chaque cours qui n'en a pas. */
async function courseFolders(explicit = false): Promise<FormState> {
  const res = await callEdgeFunction<EdgeResult & { created?: number; linked?: number; skipped?: boolean }>("pocket", { action: "course_folders" }, 60_000);
  if (!res?.ok) return { error: edgeError(res, "Dossiers Notion impossibles à créer.") };
  if (res.skipped) return explicit ? { error: "Connecte Notion et choisis d'abord la page des cours (ex. « Semestre 5 »)." } : { ok: true };
  const parts = [];
  if (res.created) parts.push(`${res.created} dossier${res.created > 1 ? "s" : ""} créé${res.created > 1 ? "s" : ""}`);
  if (res.linked) parts.push(`${res.linked} déjà existant${res.linked > 1 ? "s" : ""} relié${res.linked > 1 ? "s" : ""}`);
  return { ok: true, message: parts.length ? `Notion : ${parts.join(", ")}.` : "Tous les cours ont déjà leur dossier." };
}

export async function syncCourseFolders(): Promise<FormState> {
  await requireAdmin();
  const res = await courseFolders(true);
  refresh();
  return res;
}

export type NotionChoice = { id: string; title: string; url: string };

/** Les pages « Semestre » de ton Notion (ex. « GC3 / Semestre 5 ») et les pages où en créer une. */
export async function listSemesters(): Promise<{ semesters?: NotionChoice[]; parents?: NotionChoice[]; hiddenParent?: boolean; workspace?: string | null; error?: string }> {
  await requireAdmin();
  const res = await callEdgeFunction<EdgeResult & { semesters?: NotionChoice[]; parents?: NotionChoice[]; hiddenParent?: boolean }>("pocket", { action: "notion_semesters" }, 25_000);
  if (!res?.ok) return { error: edgeError(res, "Notion ne répond pas.") };
  return { semesters: res.semesters ?? [], parents: res.parents ?? [], hiddenParent: !!res.hiddenParent, workspace: res.workspace ?? null };
}

const idRe = /^[0-9a-f-]{32,36}$/i;

/**
 * Met les cours de l'horaire dans la page de semestre : celle choisie, une nouvelle (créée sous `create.parentId`
 * quand tu as dit oui), sinon l'actuelle. Une page détaillée par cours.
 */
export async function syncSchedule(pageId: string | null, create?: { parentId: string; title: string }): Promise<FormState> {
  await requireAdmin();
  if (pageId && !idRe.test(pageId)) return { error: "Page invalide." };
  if (create && (!idRe.test(create.parentId) || !create.title.trim())) return { error: "Choisis où créer la page et donne-lui un nom." };
  const res = await callEdgeFunction<EdgeResult & { created?: number; linked?: number; moved?: number }>(
    "pocket",
    { action: "schedule_sync", page_id: pageId, create: create ? { parent_id: create.parentId, title: create.title.trim().slice(0, 120) } : undefined },
    120_000,
  );
  if (!res?.ok) return { error: edgeError(res, "Synchronisation impossible.") };
  refresh();
  const parts = [];
  if (create) parts.push(`page « ${create.title.trim()} » créée`);
  if (res.moved) parts.push(`${res.moved} ancienne${res.moved > 1 ? "s" : ""} page${res.moved > 1 ? "s" : ""} de cours mise${res.moved > 1 ? "s" : ""} à la corbeille`);
  if (res.created) parts.push(`${res.created} page${res.created > 1 ? "s" : ""} de cours créée${res.created > 1 ? "s" : ""}`);
  if (res.linked) parts.push(`${res.linked} déjà présente${res.linked > 1 ? "s" : ""} reprise${res.linked > 1 ? "s" : ""}`);
  return { ok: true, message: parts.length ? `Notion : ${parts.join(", ")}.` : "Tous les cours ont déjà leur page dans Notion." };
}

// ---------------------------------------------------------------------------
// Horaire
// ---------------------------------------------------------------------------

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Heure au format HH:MM.");

const slotSchema = z.object({
  course: z.string().trim().min(1, "Nom du cours manquant.").max(80),
  weekday: z.coerce.number().int().min(1).max(7),
  starts: time,
  ends: time,
  location: z.string().trim().max(80).default(""),
});

async function courseIdFor(name: string) {
  const supabase = await createClient();
  const { data: found } = await supabase.from("courses").select("id").ilike("name", name).maybeSingle();
  if (found) return found.id as string;
  const { data, error } = await supabase.from("courses").insert({ name }).select("id").single();
  if (error) throw new Error("Cours impossible à créer.");
  return data.id as string;
}

export async function addSlot(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireAdmin();
  const parsed = slotSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Données invalides." };
  const d = parsed.data;
  if (d.ends <= d.starts) return { error: "La fin doit venir après le début." };
  const supabase = await createClient();
  const { error } = await supabase
    .from("schedule_slots")
    .insert({ course_id: await courseIdFor(d.course), weekday: d.weekday, starts: d.starts, ends: d.ends, location: d.location || null });
  if (error) return { error: "Créneau impossible à ajouter." };
  const folders = await courseFolders();
  refresh();
  return { ok: true, nonce: Date.now(), message: folders.message, error: folders.error };
}

const breakSchema = z.object({
  label: z.string().trim().min(1, "Donne un nom à la période (ex. Vacances de Noël).").max(80),
  starts: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date de début invalide."),
  ends: z.union([z.literal(""), z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date de fin invalide.")]),
});

/** Vacances ou fin de semestre : pendant ces jours, l'horaire ne déclenche rien (classement, scan Cyberlearn, relevé Pocket). */
export async function addBreak(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireAdmin();
  const parsed = breakSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Données invalides." };
  const d = parsed.data;
  if (d.ends && d.ends < d.starts) return { error: "La fin doit venir après le début." };
  const supabase = await createClient();
  const { error } = await supabase.from("school_breaks").insert({ label: d.label, starts: d.starts, ends: d.ends || null });
  if (error) return { error: "Période impossible à ajouter (la migration « school_breaks » est-elle appliquée ?)." };
  refresh();
  revalidatePath("/");
  return { ok: true, nonce: Date.now() };
}

export async function deleteBreak(id: string): Promise<FormState> {
  await requireAdmin();
  if (!uuid.safeParse(id).success) return { error: "Période inconnue." };
  const supabase = await createClient();
  await supabase.from("school_breaks").delete().eq("id", id);
  refresh();
  revalidatePath("/");
  return { ok: true };
}

export async function deleteSlot(id: string): Promise<FormState> {
  await requireAdmin();
  if (!uuid.safeParse(id).success) return { error: "Créneau inconnu." };
  const supabase = await createClient();
  await supabase.from("schedule_slots").delete().eq("id", id);
  refresh();
  return { ok: true };
}

export async function deleteCourse(id: string): Promise<FormState> {
  await requireAdmin();
  if (!uuid.safeParse(id).success) return { error: "Cours inconnu." };
  const supabase = await createClient();
  await supabase.from("courses").delete().eq("id", id);
  refresh();
  return { ok: true };
}

export type ReadSlot = { course: string; weekday: number; starts: string; ends: string; location: string };

/** Photo ou PDF de l'horaire → créneaux proposés (rien n'est enregistré avant ta validation). */
export async function readScheduleFile(_prev: FormState & { slots?: ReadSlot[] }, formData: FormData): Promise<FormState & { slots?: ReadSlot[] }> {
  await requireAdmin();
  const file = formData.get("file");
  if (!(file instanceof File) || !file.size) return { error: "Choisis une image ou un PDF." };
  if (file.size > 3_500_000) return { error: "Fichier trop lourd (3,5 Mo au plus) : envoie une capture plus légère." };
  const data = Buffer.from(await file.arrayBuffer()).toString("base64");
  const res = await callEdgeFunction<EdgeResult & { slots?: ReadSlot[] }>("pocket", { action: "schedule_read", media_type: file.type, data }, 150_000);
  if (!res?.ok || !res.slots) return { error: edgeError(res, "Horaire illisible.") };
  if (!res.slots.length) return { error: "Aucun créneau trouvé sur ce fichier." };
  return { ok: true, slots: res.slots, nonce: Date.now() };
}

export async function importSlots(slots: ReadSlot[], replace: boolean): Promise<FormState> {
  await requireAdmin();
  const parsed = z.array(slotSchema).max(80).safeParse(slots);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Créneaux invalides." };
  const supabase = await createClient();
  if (replace) await supabase.from("schedule_slots").delete().not("id", "is", null);
  const rows = [];
  for (const s of parsed.data) {
    if (s.ends <= s.starts) continue;
    rows.push({ course_id: await courseIdFor(s.course), weekday: s.weekday, starts: s.starts, ends: s.ends, location: s.location || null });
  }
  const { error } = await supabase.from("schedule_slots").insert(rows);
  if (error) return { error: "Import impossible." };
  const folders = await courseFolders();
  refresh();
  const done = `${rows.length} créneau${rows.length > 1 ? "x" : ""} importé${rows.length > 1 ? "s" : ""}.`;
  return { ok: true, message: folders.message ? `${done} ${folders.message}` : done, error: folders.error };
}

// ---------------------------------------------------------------------------
// Notion
// ---------------------------------------------------------------------------

export type NotionPage = { id: string; title: string; url: string; icon: string | null; edited: string | null; parent: string | null };

export async function searchNotion(query: string): Promise<{ pages?: NotionPage[]; error?: string }> {
  await requireAdmin();
  const res = await callEdgeFunction<EdgeResult & { pages?: NotionPage[] }>("pocket", { action: "notion_search", query: query.slice(0, 200) }, 20_000);
  if (!res?.ok) return { error: edgeError(res, "Recherche impossible.") };
  return { pages: res.pages ?? [] };
}

const targetSchema = z.object({ target: z.string().min(1), pageId: z.string().min(10).max(64), url: z.string().url().max(500) });

/** Une page Notion devient le dossier d'un cours, d'un business, ou la page « à classer ». */
export async function linkNotionPage(target: string, pageId: string, url: string): Promise<FormState> {
  await requireAdmin();
  const parsed = targetSchema.safeParse({ target, pageId, url });
  if (!parsed.success || !/^https:\/\/(www\.)?notion\.(so|site)\//.test(url)) return { error: "Page invalide." };
  const supabase = await createClient();
  const [type, ref] = target.split(":");
  let error: unknown = null;
  if (type === "inbox") ({ error } = await supabase.from("pocket_settings").update({ notion_inbox_page_id: pageId, notion_inbox_url: url }).eq("id", true));
  else if (type === "courses") {
    ({ error } = await supabase.from("pocket_settings").update({ notion_courses_page_id: pageId, notion_courses_url: url }).eq("id", true));
    if (!error) {
      const res = await courseFolders();
      refresh();
      return res;
    }
  }
  else if (type === "course" && uuid.safeParse(ref).success) ({ error } = await supabase.from("courses").update({ notion_page_id: pageId, notion_url: url }).eq("id", ref));
  else if (type === "business" && uuid.safeParse(ref).success) ({ error } = await supabase.from("businesses").update({ notion_page_id: pageId, notion_url: url }).eq("id", ref));
  else return { error: "Destination inconnue." };
  if (error) return { error: "Enregistrement impossible." };
  refresh();
  return { ok: true };
}

export async function unlinkNotionPage(target: string): Promise<FormState> {
  await requireAdmin();
  const supabase = await createClient();
  const [type, ref] = target.split(":");
  if (type === "inbox") await supabase.from("pocket_settings").update({ notion_inbox_page_id: null, notion_inbox_url: null }).eq("id", true);
  else if (type === "courses") await supabase.from("pocket_settings").update({ notion_courses_page_id: null, notion_courses_url: null }).eq("id", true);
  else if (type === "course" && uuid.safeParse(ref).success) await supabase.from("courses").update({ notion_page_id: null, notion_url: null }).eq("id", ref);
  else if (type === "business" && uuid.safeParse(ref).success) await supabase.from("businesses").update({ notion_page_id: null, notion_url: null }).eq("id", ref);
  refresh();
  return { ok: true };
}

/** Crée une sous-page dans Notion (un dossier de cours, par exemple) et la relie tout de suite. */
export async function createNotionFolder(parentId: string, title: string, target: string): Promise<FormState> {
  await requireAdmin();
  if (!title.trim() || parentId.length < 10) return { error: "Choisis une page parente et un nom." };
  const res = await callEdgeFunction<EdgeResult & { page?: NotionPage }>("pocket", { action: "notion_create", parent_id: parentId, title: title.trim().slice(0, 120) }, 20_000);
  if (!res?.ok || !res.page) return { error: edgeError(res, "Création impossible.") };
  if (target) return linkNotionPage(target, res.page.id, res.page.url);
  refresh();
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Recettes
// ---------------------------------------------------------------------------

const recipeSchema = z.object({ kind: z.enum(["cours", "reunion", "idee", "autre"]), instructions: z.string().trim().min(20, "Consigne trop courte.").max(4000, "Consigne trop longue.") });

export async function saveRecipe(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireAdmin();
  const parsed = recipeSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Données invalides." };
  const supabase = await createClient();
  const { error } = await supabase.from("pocket_recipes").update({ instructions: parsed.data.instructions, updated_at: new Date().toISOString() }).eq("kind", parsed.data.kind);
  if (error) return { error: "Enregistrement impossible." };
  refresh();
  return { ok: true, message: "Recette enregistrée.", nonce: Date.now() };
}
