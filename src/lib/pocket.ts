import "server-only";
import { createClient } from "@/lib/supabase/server";

import type { PocketKind, PocketStatus } from "@/lib/pocket-shared";

export { AI_MODELS, KIND_LABEL, WEEKDAYS, type PocketKind, type PocketStatus } from "@/lib/pocket-shared";

export type PocketSettings = {
  enabled: boolean;
  pocket: boolean;
  notion: boolean;
  mistral: boolean;
  webhookSecret: boolean;
  ai_provider: "anthropic" | "mistral";
  ai_model: string;
  notion_inbox_page_id: string | null;
  notion_inbox_url: string | null;
  notion_courses_page_id: string | null;
  notion_courses_url: string | null;
  webhook_token: string;
  last_polled_at: string | null;
  last_error: string | null;
};

export type Recording = {
  id: string;
  source: "pocket" | "test" | "note";
  title: string | null;
  recorded_at: string | null;
  duration_s: number | null;
  kind: PocketKind | null;
  course_id: string | null;
  business_id: string | null;
  status: PocketStatus;
  classified_by: "horaire" | "ia" | "toi" | null;
  confidence: number | null;
  reason: string | null;
  notion_url: string | null;
  tasks_created: number;
  error: string | null;
  created_at: string;
  result: Partial<PocketSheet> | null;
  transcript: string | null;
  /** Sujet d'un enregistrement hors cours (« Prospection », « Finances perso »…). */
  topic: string | null;
};

/** La fiche écrite par l'IA (même forme que dans la fonction Pocket). */
export type PocketSheet = {
  title: string;
  summary: string;
  sections: { heading: string; points: string[] }[];
  terms: { term: string; definition: string }[];
  diagram: string;
  questions: string[];
  decisions: string[];
  tasks: { title: string; due: string }[];
};

const RECORDING_FIELDS =
  "id, source, title, recorded_at, duration_s, kind, course_id, business_id, status, classified_by, confidence, reason, notion_url, tasks_created, error, created_at, result, transcript, topic";

export type Course = { id: string; name: string; notion_page_id: string | null; notion_url: string | null };
export type Slot = { id: string; course_id: string; weekday: number; starts: string; ends: string; location: string | null };
/** Période sans cours (vacances, fin de semestre) ; sans fin = jusqu'à nouvel ordre. */
export type SchoolBreak = { id: string; label: string; starts: string; ends: string | null };
export type Recipe = { kind: PocketKind; label: string; instructions: string };

/** Réglages, sans jamais lire une clé : seulement si elle existe. Null tant que la migration n'est pas appliquée. */
export async function pocketSettings(): Promise<PocketSettings | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("pocket_settings").select("*").eq("id", true).maybeSingle();
  if (error || !data) return null;
  return {
    enabled: data.enabled,
    pocket: !!data.pocket_key_ref,
    notion: !!data.notion_key_ref,
    mistral: !!data.mistral_key_ref,
    webhookSecret: !!data.webhook_secret_ref,
    ai_provider: data.ai_provider,
    ai_model: data.ai_model,
    notion_inbox_page_id: data.notion_inbox_page_id,
    notion_inbox_url: data.notion_inbox_url,
    notion_courses_page_id: data.notion_courses_page_id ?? null,
    notion_courses_url: data.notion_courses_url ?? null,
    webhook_token: data.webhook_token,
    last_polled_at: data.last_polled_at,
    last_error: data.last_error,
  };
}

export async function listRecordings(limit = 60): Promise<Recording[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("pocket_recordings")
    .select(RECORDING_FIELDS)
    .order("created_at", { ascending: false })
    .limit(limit);
  return (data ?? []) as Recording[];
}

export async function getRecording(id: string): Promise<Recording | null> {
  const supabase = await createClient();
  const { data } = await supabase.from("pocket_recordings").select(RECORDING_FIELDS).eq("id", id).maybeSingle();
  return (data as Recording | null) ?? null;
}

/** Les fiches d'un business (réunions, idées, notes), les plus récentes d'abord. */
export async function listBusinessRecordings(businessId: string, limit = 6): Promise<Recording[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("pocket_recordings")
    .select(RECORDING_FIELDS)
    .eq("business_id", businessId)
    .eq("status", "done")
    .order("recorded_at", { ascending: false, nullsFirst: false })
    .limit(limit);
  return error ? [] : ((data ?? []) as Recording[]);
}

export async function listCourses(): Promise<Course[]> {
  const supabase = await createClient();
  const { data } = await supabase.from("courses").select("id, name, notion_page_id, notion_url").order("name");
  return (data ?? []) as Course[];
}

export async function listSlots(): Promise<Slot[]> {
  const supabase = await createClient();
  const { data } = await supabase.from("schedule_slots").select("id, course_id, weekday, starts, ends, location").order("weekday").order("starts");
  return (data ?? []) as Slot[];
}

export async function listBreaks(): Promise<SchoolBreak[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("school_breaks").select("id, label, starts, ends").order("starts");
  return error ? [] : ((data ?? []) as SchoolBreak[]);
}

export async function listRecipes(): Promise<Recipe[]> {
  const supabase = await createClient();
  const { data } = await supabase.from("pocket_recipes").select("kind, label, instructions");
  const order: PocketKind[] = ["cours", "reunion", "idee", "autre"];
  return ((data ?? []) as Recipe[]).sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
}

/** Enregistrements que l'IA n'a pas su ranger (pour « Aujourd'hui »). */
export async function recordingsToSort(): Promise<{ id: string; title: string | null; recorded_at: string | null }[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("pocket_recordings").select("id, title, recorded_at").eq("status", "needs_review").order("created_at", { ascending: false }).limit(10);
  return error ? [] : (data ?? []);
}
