"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth";
import { callEdgeFunction } from "@/lib/edge";
import { createClient } from "@/lib/supabase/server";

export type FormState = { ok?: boolean; error?: string; message?: string; nonce?: number };
type EdgeResult = { ok?: boolean; error?: string; code?: string; message?: string; name?: string; courses?: number; mapped?: number; found?: number };

const refresh = () => revalidatePath("/automatisations/ecole", "layout");
const uuid = z.string().uuid();
const MAX_DOC = 40 * 1024 * 1024;

function edgeError(res: EdgeResult | null, fallback: string) {
  if (!res) return "Le serveur ne répond pas : réessaie dans un instant.";
  if (res.code === "NOT_FOUND" || /not found/i.test(res.message ?? "")) return "La fonction « pocket » n'est pas encore déployée sur Supabase.";
  return res.error ?? fallback;
}

const plural = (n: number, word: string) => `${n} ${word}${n > 1 ? "s" : ""}`;

// ---------------------------------------------------------------------------
// Cyberlearn : le lien de connexion de l'app mobile, testé puis rangé dans Vault par l'Edge Function.
// ---------------------------------------------------------------------------

export async function connectCyberlearn(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireAdmin();
  const key = String(formData.get("key") ?? "").trim();
  if (key.length < 20) return { error: "Colle le lien complet « moodlemobile://token=… »." };
  const res = await callEdgeFunction<EdgeResult>("pocket", { action: "connect_cyberlearn", key }, 90_000);
  if (!res?.ok) return { error: edgeError(res, "Connexion refusée.") };
  refresh();
  return {
    ok: true,
    nonce: Date.now(),
    message: `Connecté${res.name ? ` en tant que ${res.name}` : ""}. ${plural(res.courses ?? 0, "cours")} trouvé${(res.courses ?? 0) > 1 ? "s" : ""}, ${plural(res.mapped ?? 0, "relié")} à ton horaire, ${plural(res.found ?? 0, "fichier")} à récupérer.`,
  };
}

export async function syncCyberlearn(): Promise<FormState> {
  await requireAdmin();
  const res = await callEdgeFunction<EdgeResult>("pocket", { action: "cyberlearn_sync" }, 90_000);
  if (!res?.ok) return { error: edgeError(res, "Synchronisation impossible.") };
  refresh();
  return { ok: true, message: `${plural(res.courses ?? 0, "cours")}, ${plural(res.found ?? 0, "nouveau fichier")}${res.mapped ? `, ${plural(res.mapped, "cours relié")}` : ""}. Les PDF sont lus au moment où une séance de la branche arrive.` };
}

/** Relie un cours Cyberlearn à un cours de l'horaire (ou l'écarte) ; ses fichiers suivent. */
export async function mapCyberlearn(id: number, value: string): Promise<FormState> {
  await requireAdmin();
  if (!Number.isInteger(id)) return { error: "Cours inconnu." };
  const ignored = value === "ignore";
  const courseId = ignored || !value ? null : value;
  if (courseId && !uuid.safeParse(courseId).success) return { error: "Cours inconnu." };
  const supabase = await createClient();
  const { data: before } = await supabase.from("cyberlearn_courses").select("course_id").eq("id", id).maybeSingle();
  const { error } = await supabase.from("cyberlearn_courses").update({ course_id: courseId, ignored, updated_at: new Date().toISOString() }).eq("id", id);
  if (error) return { error: "Enregistrement impossible." };
  // Les fichiers suivent, sauf ceux que tu as déplacés toi-même dans une autre branche.
  const old = (before?.course_id as string | null) ?? null;
  const docs = supabase.from("course_documents").update({ course_id: courseId }).eq("cyberlearn_course_id", id);
  await (old ? docs.or(`course_id.eq.${old},course_id.is.null`) : docs.is("course_id", null));
  refresh();
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Dépôt de PDF : envoi direct vers le stockage privé, puis lecture par l'Edge Function.
// ---------------------------------------------------------------------------

/** Où va un fichier déposé : une branche (son id) ou l'étagère commune « normes ». */
const NORMES = "normes";
const destination = (to: string) => (to === NORMES ? { course_id: null, shelf: NORMES, folder: "normes" } : uuid.safeParse(to).success ? { course_id: to, shelf: null, folder: `depot/${to}` } : null);

export async function prepareDocUpload(input: { courseId: string; name: string; size: number }) {
  await requireAdmin();
  const dest = destination(input.courseId);
  if (!dest) return { error: "Choisis une branche." } as const;
  if (!/\.(pdf|txt|md)$/i.test(input.name)) return { error: `${input.name} : seulement des PDF (ou du texte).` } as const;
  if (input.size > MAX_DOC) return { error: `${input.name} : trop lourd (40 Mo max).` } as const;
  const ext = (input.name.match(/\.([a-z0-9]{1,8})$/i)?.[1] ?? "pdf").toLowerCase();
  const path = `${dest.folder}/${randomUUID()}.${ext}`;
  const supabase = await createClient();
  const { data, error } = await supabase.storage.from("course-docs").createSignedUploadUrl(path);
  if (error || !data) return { error: "Impossible de préparer l'envoi. La migration « school » est-elle appliquée ?" } as const;
  return { path, token: data.token } as const;
}

export async function recordDoc(input: { courseId: string; path: string; name: string; size: number; mime: string }): Promise<FormState> {
  await requireAdmin();
  const dest = destination(input.courseId);
  if (!dest || !input.path.startsWith(`${dest.folder}/`)) return { error: "Fichier invalide." };
  const supabase = await createClient();
  const { error } = await supabase.from("course_documents").insert({
    course_id: dest.course_id,
    shelf: dest.shelf,
    source: "depot",
    filename: input.name.slice(0, 300),
    size: input.size,
    mimetype: input.mime || null,
    storage_path: input.path,
    status: "pending",
  });
  if (error) return { error: "Enregistrement impossible." };
  return { ok: true };
}

/** Lance la lecture des fichiers en attente, sans attendre la prochaine passe automatique. */
export async function readDocsNow(): Promise<FormState> {
  await requireAdmin();
  await callEdgeFunction("pocket", { action: "school_read" });
  refresh();
  return { ok: true, message: "Lecture lancée : actualise dans une minute." };
}

export async function retryDocs(id?: string): Promise<FormState> {
  await requireAdmin();
  const supabase = await createClient();
  let q = supabase.from("course_documents").update({ status: "pending", error: null }).eq("status", "error");
  if (id) {
    if (!uuid.safeParse(id).success) return { error: "Fichier inconnu." };
    q = supabase.from("course_documents").update({ status: "pending", error: null }).eq("id", id);
  }
  await q;
  return readDocsNow();
}

export async function deleteDoc(id: string): Promise<FormState> {
  await requireAdmin();
  if (!uuid.safeParse(id).success) return { error: "Fichier inconnu." };
  const supabase = await createClient();
  const { data } = await supabase.from("course_documents").select("source, storage_path").eq("id", id).maybeSingle();
  if (!data) return { ok: true };
  if (data.source === "cyberlearn") {
    // Supprimé, il reviendrait à la prochaine synchro : on le garde, mais l'IA ne s'en sert plus.
    await supabase.from("course_documents").update({ status: "skipped", text: null, error: "Écarté par toi." }).eq("id", id);
  } else {
    if (data.storage_path) await supabase.storage.from("course-docs").remove([data.storage_path]);
    await supabase.from("course_documents").delete().eq("id", id);
  }
  refresh();
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Préparer un examen : écrit par l'Edge Function, en arrière-plan, dans la page Notion du cours.
// ---------------------------------------------------------------------------

const examSchema = z.object({
  course: z.string().uuid(),
  kind: z.enum(["resume", "formulaire", "questions"]),
  focus: z.string().trim().max(300).optional(),
});


// ---------------------------------------------------------------------------
// Explorateur : ouvrir, déplacer, retirer.
// ---------------------------------------------------------------------------

/** Un lien d'une heure vers le fichier gardé ; sinon la page Cyberlearn. */
export async function openDoc(id: string): Promise<{ url?: string; error?: string }> {
  await requireAdmin();
  if (!uuid.safeParse(id).success) return { error: "Fichier inconnu." };
  const supabase = await createClient();
  const { data } = await supabase.from("course_documents").select("storage_path, file_url").eq("id", id).maybeSingle();
  if (!data) return { error: "Fichier introuvable." };
  if (data.storage_path) {
    const { data: signed } = await supabase.storage.from("course-docs").createSignedUrl(data.storage_path as string, 3600);
    if (signed?.signedUrl) return { url: signed.signedUrl };
  }
  if (data.file_url) return { url: String(data.file_url).replace("/webservice/pluginfile.php", "/pluginfile.php") };
  return { error: "Ce fichier n'est pas encore téléchargé." };
}

/** Déplace des fichiers dans une autre branche, dans « Normes » (« normes »), ou nulle part (null : « Sans branche »). */
export async function moveDocs(ids: string[], to: string | null): Promise<FormState> {
  await requireAdmin();
  const dest = to === null ? { course_id: null, shelf: null } : destination(to);
  if (!ids.length || ids.some((i) => !uuid.safeParse(i).success) || !dest) return { error: "Déplacement invalide." };
  const supabase = await createClient();
  const { error } = await supabase
    .from("course_documents")
    .update({ course_id: dest.course_id, shelf: dest.shelf, updated_at: new Date().toISOString() })
    .in("id", ids.slice(0, 500));
  if (error) return { error: "Déplacement impossible." };
  refresh();
  return { ok: true };
}

export async function deleteDocs(ids: string[]): Promise<FormState> {
  await requireAdmin();
  for (const id of ids.slice(0, 200)) {
    const res = await deleteDoc(id);
    if (res.error) return res;
  }
  return { ok: true };
}

/** Préparer un examen depuis l'explorateur : sujet facultatif, et des PDF précis si tu en choisis. */
export async function startExam(input: { courseId: string; kind: string; focus: string; docIds: string[] }): Promise<FormState> {
  await requireAdmin();
  const parsed = examSchema.safeParse({ course: input.courseId, kind: input.kind, focus: input.focus });
  if (!parsed.success || input.docIds.some((i) => !uuid.safeParse(i).success)) return { error: "Préparation invalide." };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("exam_preps")
    .insert({ course_id: parsed.data.course, kind: parsed.data.kind, focus: parsed.data.focus || null, doc_ids: input.docIds.length ? input.docIds.slice(0, 200) : null })
    .select("id")
    .single();
  if (error || !data) return { error: "Enregistrement impossible." };
  const res = await callEdgeFunction<EdgeResult>("pocket", { action: "exam", id: data.id });
  if (!res?.ok) {
    await supabase.from("exam_preps").update({ status: "error", error: edgeError(res, "Lancement impossible.") }).eq("id", data.id);
    return { error: edgeError(res, "Lancement impossible.") };
  }
  refresh();
  return { ok: true, message: "C'est parti : 2 à 5 minutes. Tu reçois une notification quand la page est dans Notion." };
}
