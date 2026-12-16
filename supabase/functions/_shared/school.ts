// École : les supports de cours (Cyberlearn la nuit, ou déposés dans le panel), leur texte, et leur usage
// dans les fiches et les préparations d'examen.

import type { SupabaseClient } from "npm:@supabase/supabase-js@2.118.0";
import { extractText, getDocumentProxy } from "npm:unpdf@2.2.3";
import { courseFiles, download, MOODLE, myCourses } from "./moodle.ts";
import type { Support } from "./pocket-ai.ts";

const BUCKET = "course-docs";
const MAX_PDF = 40 * 1024 * 1024;
const MAX_TEXT = 400_000;
// Une norme se garde en entier : on n'en envoie à l'IA que les pages utiles.
const MAX_NORM = 3_000_000;

export async function pdfText(bytes: Uint8Array, max = MAX_TEXT) {
  const pdf = await getDocumentProxy(bytes);
  const { totalPages, text } = await extractText(pdf, { mergePages: false });
  const pages = (Array.isArray(text) ? text : [text]).map((t, i) => `[page ${i + 1}]\n${t.trim()}`);
  return { pages: totalPages, text: pages.join("\n\n").slice(0, max) };
}

const isPdf = (name: string, mime: string | null) => mime === "application/pdf" || /\.pdf$/i.test(name);

// --- Relier les cours Cyberlearn aux cours de l'horaire ------------------------------------------

const STOP = new Set(["des", "les", "pour", "and", "the", "cours", "module", "hepia", "hes", "heso", "sem", "semestre"]);
function words(t: string) {
  return t
    .toLocaleLowerCase("fr")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .split(/[^a-z0-9]+/)
    .filter((w) => (w.length >= 3 || /^\d+$/.test(w)) && !STOP.has(w));
}

/** Le cours de l'horaire qui correspond le mieux au nom Cyberlearn (ex. « GC - Hydraulique 3 » ↔ « Hydraulique 3 »). */
function bestCourse(name: string, courses: { id: string; name: string }[]) {
  const have = new Set(words(name));
  let best: { id: string; score: number } | null = null;
  for (const c of courses) {
    const want = words(c.name);
    if (!want.length) continue;
    // Le numéro (« 3 » de Hydraulique 3) doit correspondre s'il y en a un.
    if (want.some((w) => /^\d+$/.test(w) && !have.has(w))) continue;
    const score = want.filter((w) => have.has(w)).length / want.length;
    if (score >= 0.6 && (!best || score > best.score)) best = { id: c.id, score };
  }
  return best?.id ?? null;
}

/**
 * Liste les cours Cyberlearn et leurs fichiers. Les nouveaux cours sont reliés tout seuls quand le nom colle ;
 * seuls les fichiers des cours reliés sont notés (« pending »), pour être téléchargés par petits paquets.
 */
export async function cyberlearnList(db: SupabaseClient, token: string, userId: number) {
  const remote = await myCourses(token, userId);
  const [{ data: known }, { data: courses }] = await Promise.all([
    db.from("cyberlearn_courses").select("id, course_id, ignored"),
    db.from("courses").select("id, name"),
  ]);
  const byId = new Map(((known ?? []) as { id: number; course_id: string | null; ignored: boolean }[]).map((k) => [k.id, k]));
  let mapped = 0;
  for (const c of remote) {
    const cur = byId.get(c.id);
    // Relié tout seul tant que tu ne l'as ni relié ni écarté toi-même.
    const auto = cur?.course_id || cur?.ignored ? null : bestCourse(`${c.name} ${c.shortName}`, (courses ?? []) as { id: string; name: string }[]);
    if (auto) mapped++;
    await db.from("cyberlearn_courses").upsert({
      id: c.id,
      name: c.name,
      short_name: c.shortName,
      ...(auto ? { course_id: auto } : {}),
      updated_at: new Date().toISOString(),
    });
    if (auto) await db.from("course_documents").update({ course_id: auto }).eq("cyberlearn_course_id", c.id);
    byId.set(c.id, { id: c.id, course_id: auto ?? cur?.course_id ?? null, ignored: cur?.ignored ?? false });
  }

  let found = 0;
  for (const k of byId.values()) {
    if (!k.course_id || k.ignored || !remote.some((r) => r.id === k.id)) continue;
    found += await scanFiles(db, token, { id: k.id, course_id: k.course_id });
  }
  return { courses: remote.length, mapped, found };
}

/** Les fichiers d'un cours Cyberlearn relié : les nouveaux sont notés « à lire », les remplacés seront relus. */
async function scanFiles(db: SupabaseClient, token: string, k: { id: number; course_id: string }) {
  let found = 0;
  const files = await courseFiles(token, k.id);
  const ids = files.map((f) => f.id);
  const { data: have } = ids.length ? await db.from("course_documents").select("external_id, modified_at").in("external_id", ids) : { data: [] };
  const seen = new Map(((have ?? []) as { external_id: string; modified_at: string | null }[]).map((h) => [h.external_id, h.modified_at]));
  for (const f of files) {
    const pdf = isPdf(f.filename, f.mimetype);
    const row = {
      course_id: k.course_id,
      cyberlearn_course_id: k.id,
      source: "cyberlearn",
      external_id: f.id,
      section: f.section,
      filename: f.filename.slice(0, 300),
      mimetype: f.mimetype,
      size: f.size,
      file_url: f.url,
      modified_at: f.modified,
      status: !pdf ? "skipped" : f.size > MAX_PDF ? "skipped" : "pending",
      error: !pdf ? null : f.size > MAX_PDF ? "Trop gros pour être lu (plus de 40 Mo)." : null,
      updated_at: new Date().toISOString(),
    };
    if (!seen.has(f.id)) {
      await db.from("course_documents").insert(row);
      found++;
    } else if (f.modified && seen.get(f.id) && new Date(seen.get(f.id) as string).getTime() !== new Date(f.modified).getTime()) {
      // Le prof a remplacé le fichier : on le relit.
      // La branche reste celle où le fichier se trouve (tu as pu le déplacer).
      const { course_id: _keep, ...rest } = row;
      await db.from("course_documents").update(rest).eq("external_id", f.id);
      found++;
    }
  }
  await db.from("cyberlearn_courses").update({ scanned_at: new Date().toISOString() }).eq("id", k.id);
  return found;
}

/**
 * Une seule branche : les cours Cyberlearn qui y sont reliés, regardés maintenant (au milieu du cours,
 * ou quand l'enregistrement de la séance arrive). Ce qu'un prof vient de déposer est pris tout de suite.
 */
export async function scanBranch(db: SupabaseClient, token: string, courseId: string) {
  const { data } = await db.from("cyberlearn_courses").select("id, course_id").eq("course_id", courseId).eq("ignored", false);
  let found = 0;
  for (const k of (data ?? []) as { id: number; course_id: string }[]) found += await scanFiles(db, token, k);
  return found;
}

/**
 * Télécharge et lit les PDF en attente, jusqu'à l'échéance donnée (les fonctions ont un temps limité).
 * Appelé pour UNE branche au moment où on en a besoin (une séance de ce cours arrive, un examen à préparer) :
 * rien n'est lu en masse.
 */
export async function downloadPending(db: SupabaseClient, token: string | null, deadline: number, opts: { limit?: number; courseId?: string; source?: "depot" | "cyberlearn"; ids?: string[] } = {}) {
  let q = db
    .from("course_documents")
    .select("id, source, filename, file_url, storage_path, mimetype, shelf")
    .eq("status", "pending")
    // Les plus récents d'abord : la matière du moment compte plus que celle du début du semestre.
    .order("modified_at", { ascending: false, nullsFirst: false })
    .order("created_at", { ascending: false })
    .limit(opts.limit ?? 8);
  if (opts.courseId) q = q.eq("course_id", opts.courseId);
  if (opts.source) q = q.eq("source", opts.source);
  if (opts.ids?.length) q = q.in("id", opts.ids);
  const { data } = await q;
  let done = 0;
  for (const d of (data ?? []) as { id: string; source: string; filename: string; file_url: string | null; storage_path: string | null; mimetype: string | null; shelf: string | null }[]) {
    if (Date.now() > deadline) break;
    try {
      let bytes: Uint8Array;
      let path = d.storage_path;
      if (d.source === "cyberlearn") {
        if (!token || !d.file_url) throw new Error("Cyberlearn n'est plus connecté.");
        bytes = await download(token, d.file_url);
        path = `cyberlearn/${d.id}.pdf`;
        const up = await db.storage.from(BUCKET).upload(path, bytes, { contentType: "application/pdf", upsert: true });
        if (up.error) throw up.error;
      } else {
        if (!path) throw new Error("Fichier introuvable.");
        const dl = await db.storage.from(BUCKET).download(path);
        if (dl.error || !dl.data) throw dl.error ?? new Error("Fichier introuvable.");
        bytes = new Uint8Array(await dl.data.arrayBuffer());
      }
      const max = d.shelf === "normes" ? MAX_NORM : MAX_TEXT;
      const { text, pages } = isPdf(d.filename, d.mimetype) ? await pdfText(bytes, max) : { text: new TextDecoder().decode(bytes).slice(0, max), pages: null };
      await db
        .from("course_documents")
        .update({
          storage_path: path,
          text,
          pages,
          size: bytes.length,
          // Un PDF scanné (images seulement) n'a pas de texte : gardé, mais pas utilisable par l'IA.
          status: text.replace(/\[page \d+\]/g, "").trim().length > 50 ? "ready" : "skipped",
          error: text.replace(/\[page \d+\]/g, "").trim().length > 50 ? null : "Pas de texte lisible (PDF scanné ?).",
          updated_at: new Date().toISOString(),
        })
        .eq("id", d.id);
      done++;
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      await db.from("course_documents").update({ status: "error", error: message.slice(0, 500), updated_at: new Date().toISOString() }).eq("id", d.id);
      // Jeton refusé : inutile d'insister sur les autres fichiers.
      if (/reconnecte|jeton/i.test(message)) throw e;
    }
  }
  return done;
}

/** Lien à ouvrir dans le navigateur (session Cyberlearn) plutôt que l'adresse de l'API. */
export function browserUrl(fileUrl: string | null) {
  return fileUrl ? fileUrl.replace(`${MOODLE}/webservice/pluginfile.php`, `${MOODLE}/pluginfile.php`) : null;
}

/**
 * Les supports d'un cours les plus proches d'une séance (mots en commun avec la transcription), dans un budget
 * de texte : ce qui part à l'IA en plus de l'enregistrement.
 */
export async function supportsFor(db: SupabaseClient, courseId: string, transcript: string, budget = 120_000): Promise<Support[]> {
  const { data } = await db.from("course_documents").select("filename, text, modified_at, created_at").eq("course_id", courseId).eq("status", "ready").limit(200);
  const docs = (data ?? []) as { filename: string; text: string; modified_at: string | null; created_at: string }[];
  if (!docs.length) return [];
  const spoken = new Set(words(transcript).filter((w) => w.length >= 5));
  if (!spoken.size) return [];
  const scored = docs
    .map((d) => {
      const own = new Set(words(d.text));
      const hits = [...spoken].filter((w) => own.has(w)).length;
      return { d, score: hits / spoken.size };
    })
    .filter((x) => x.score >= 0.12)
    .sort((a, b) => b.score - a.score)
    .slice(0, 4);
  const out: Support[] = [];
  let left = budget;
  for (const { d } of scored) {
    if (left < 5000) break;
    const text = d.text.slice(0, Math.min(60_000, left));
    out.push({ name: d.filename, text });
    left -= text.length;
  }
  return out;
}

/** Les supports lus d'un cours (ou seulement ceux choisis), dans un budget (préparation d'examen). */
export async function allSupports(db: SupabaseClient, courseId: string, budget = 400_000, ids?: string[] | null): Promise<Support[]> {
  let q = db.from("course_documents").select("filename, text");
  q = ids?.length ? q.in("id", ids) : q.eq("course_id", courseId);
  const { data } = await q
    .eq("status", "ready")
    .order("modified_at", { ascending: true, nullsFirst: false })
    .limit(200);
  const out: Support[] = [];
  let left = budget;
  for (const d of (data ?? []) as { filename: string; text: string }[]) {
    if (left < 5000) break;
    const text = d.text.slice(0, Math.min(80_000, left));
    out.push({ name: d.filename, text });
    left -= text.length;
  }
  return out;
}

/**
 * Les normes (étagère « Normes ») : les pages les plus proches du sujet (mots en commun), dans un budget.
 * Une norme fait des centaines de pages : seules celles qui parlent de la même chose partent à l'IA.
 */
export async function normsFor(db: SupabaseClient, subject: string, budget = 50_000): Promise<Support[]> {
  const { data } = await db.from("course_documents").select("filename, text").eq("shelf", "normes").eq("status", "ready").limit(100);
  const norms = (data ?? []) as { filename: string; text: string }[];
  if (!norms.length) return [];
  const want = new Set(words(subject).filter((w) => w.length >= 5 || /^\d+$/.test(w)));
  if (!want.size) return [];
  const pages: { norm: string; page: number; text: string; score: number }[] = [];
  for (const n of norms) {
    for (const chunk of n.text.split(/(?=\[page \d+\])/)) {
      const page = Number(/^\[page (\d+)\]/.exec(chunk)?.[1] ?? 0);
      const own = words(chunk);
      if (own.length < 20) continue;
      const hits = new Set(own.filter((w) => want.has(w))).size;
      if (hits >= 3) pages.push({ norm: n.filename, page, text: chunk.trim(), score: hits / Math.sqrt(own.length) });
    }
  }
  pages.sort((a, b) => b.score - a.score);
  // Regroupées par norme, dans l'ordre des pages, pour que l'IA lise des passages suivis.
  const picked: typeof pages = [];
  let left = budget;
  for (const p of pages) {
    if (left < 1500) break;
    if (p.text.length > left) continue;
    picked.push(p);
    left -= p.text.length;
  }
  const byNorm = new Map<string, typeof pages>();
  for (const p of picked) byNorm.set(p.norm, [...(byNorm.get(p.norm) ?? []), p]);
  return [...byNorm.entries()].map(([norm, ps]) => {
    ps.sort((a, b) => a.page - b.page);
    return { name: `Norme ${norm.replace(/\.pdf$/i, "")} (p. ${ps.map((p) => p.page).join(", ")})`, text: ps.map((p) => p.text).join("\n\n") };
  });
}
