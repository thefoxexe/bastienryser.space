import "server-only";
import { createClient } from "@/lib/supabase/server";
import type { DocStatus, ExamKind } from "@/lib/school-shared";

export { DOC_STATUS, EXAM_KINDS, type DocStatus, type ExamKind } from "@/lib/school-shared";

export type CyberlearnState = { connected: boolean; syncedAt: string | null; error: string | null } | null;
export type CyberlearnCourse = { id: number; name: string; short_name: string | null; course_id: string | null; ignored: boolean };
export type CourseDoc = {
  id: string;
  course_id: string | null;
  cyberlearn_course_id: number | null;
  /** « normes » : l'étagère commune (SIA…), hors branches. */
  shelf: "normes" | null;
  source: "cyberlearn" | "depot";
  section: string | null;
  filename: string;
  size: number;
  pages: number | null;
  status: DocStatus;
  error: string | null;
  modified_at: string | null;
  created_at: string;
  /** Le fichier est gardé dans le stockage du panel. */
  stored: boolean;
  /** La page Cyberlearn du fichier (ouverte avec ta session du navigateur). */
  url: string | null;
};
export type ExamPrep = { id: string; course_id: string; kind: ExamKind; focus: string | null; status: "queued" | "processing" | "done" | "error"; notion_url: string | null; error: string | null; created_at: string };

const MOODLE = "https://cyberlearn.hes-so.ch";

/** Null tant que la migration « school » n'est pas appliquée. */
export async function cyberlearnState(): Promise<CyberlearnState> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("pocket_settings").select("cyberlearn_token_ref, cyberlearn_synced_at, cyberlearn_error").eq("id", true).maybeSingle();
  if (error || !data) return null;
  return { connected: !!data.cyberlearn_token_ref, syncedAt: data.cyberlearn_synced_at, error: data.cyberlearn_error };
}

export async function listCyberlearnCourses(): Promise<CyberlearnCourse[]> {
  const supabase = await createClient();
  const { data } = await supabase.from("cyberlearn_courses").select("id, name, short_name, course_id, ignored").order("name");
  return (data ?? []) as CyberlearnCourse[];
}

/** Les supports. Le fichier gardé s'ouvre par un lien signé demandé au clic (openDoc) ; sinon, la page Cyberlearn. */
export async function listDocuments(courseId?: string): Promise<CourseDoc[]> {
  const supabase = await createClient();
  let q = supabase
    .from("course_documents")
    .select("id, course_id, cyberlearn_course_id, shelf, source, section, filename, size, pages, status, error, modified_at, created_at, storage_path, file_url")
    .order("filename")
    .limit(3000);
  if (courseId) q = q.eq("course_id", courseId);
  const { data } = await q;
  const rows = (data ?? []) as (Omit<CourseDoc, "url" | "stored"> & { storage_path: string | null; file_url: string | null })[];
  return rows.map(({ file_url, storage_path, ...r }) => ({
    ...r,
    size: Number(r.size),
    stored: !!storage_path,
    url: file_url ? file_url.replace(`${MOODLE}/webservice/pluginfile.php`, `${MOODLE}/pluginfile.php`) : null,
  }));
}

export async function listExamPreps(): Promise<ExamPrep[]> {
  const supabase = await createClient();
  const { data } = await supabase.from("exam_preps").select("id, course_id, kind, focus, status, notion_url, error, created_at").order("created_at", { ascending: false }).limit(100);
  return (data ?? []) as ExamPrep[];
}

/** Nombre de fiches de séance par cours. */
export async function sheetCounts(): Promise<Map<string, number>> {
  const supabase = await createClient();
  const { data } = await supabase.from("pocket_recordings").select("course_id").eq("status", "done").not("course_id", "is", null).limit(5000);
  const out = new Map<string, number>();
  for (const r of (data ?? []) as { course_id: string }[]) out.set(r.course_id, (out.get(r.course_id) ?? 0) + 1);
  return out;
}
