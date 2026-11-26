"use server";

import { randomUUID } from "node:crypto";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

/** Formats audio acceptés pour la bibliothèque de musiques. */
const AUDIO: Record<string, string> = {
  "audio/mpeg": "mp3",
  "audio/mp4": "m4a",
  "audio/x-m4a": "m4a",
  "audio/aac": "aac",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/ogg": "ogg",
  "audio/webm": "webm",
};
const MAX_MB = 20;

export type MusicTrack = {
  id: string;
  title: string;
  artist: string | null;
  source: string | null;
  durationMs: number | null;
  mimeType: string;
  url: string | null;
};

type Row = { id: string; title: string; artist: string | null; source: string | null; duration_ms: number | null; mime_type: string; storage_path: string };

async function withUrls(rows: Row[]): Promise<MusicTrack[]> {
  if (!rows.length) return [];
  const supabase = await createClient();
  const { data } = await supabase.storage.from("media").createSignedUrls(rows.map((r) => r.storage_path), 3600);
  const urls = new Map((data ?? []).map((u) => [u.path, u.signedUrl]));
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    artist: r.artist,
    source: r.source,
    durationMs: r.duration_ms,
    mimeType: r.mime_type,
    url: urls.get(r.storage_path) ?? null,
  }));
}

export async function listMusicTracks(): Promise<MusicTrack[]> {
  await requireAdmin();
  const supabase = await createClient();
  const { data } = await supabase.from("music_tracks").select("id, title, artist, source, duration_ms, mime_type, storage_path").order("created_at", { ascending: false }).limit(500);
  return withUrls((data ?? []) as Row[]);
}

/** Prépare l'envoi direct d'un morceau vers le stockage (URL signée à usage unique). */
export async function createMusicUpload(input: { mimeType: string; size: number }) {
  await requireAdmin();
  const ext = AUDIO[input.mimeType];
  if (!ext) return { error: "Format non pris en charge (MP3, M4A, AAC, WAV ou OGG)." } as const;
  if (input.size > MAX_MB * 1024 * 1024) return { error: `Fichier trop lourd (${MAX_MB} Mo max).` } as const;
  const supabase = await createClient();
  const path = `library/music/${randomUUID()}.${ext}`;
  const { data, error } = await supabase.storage.from("media").createSignedUploadUrl(path);
  if (error || !data) return { error: "Impossible de préparer l'envoi." } as const;
  return { path, token: data.token } as const;
}

const trackSchema = z.object({
  path: z.string().regex(/^library\/music\/[0-9a-f-]{36}\.\w{2,5}$/),
  title: z.string().trim().min(1).max(200),
  artist: z.string().trim().max(200).nullable(),
  source: z.string().trim().max(300).nullable(),
  durationMs: z.number().int().positive().nullable(),
  mimeType: z.string().refine((m) => m in AUDIO),
});

export async function saveMusicTrack(raw: z.infer<typeof trackSchema>): Promise<{ error?: string; track?: MusicTrack }> {
  await requireAdmin();
  const parsed = trackSchema.safeParse(raw);
  if (!parsed.success) return { error: "Données invalides." };
  const t = parsed.data;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("music_tracks")
    .insert({ title: t.title, artist: t.artist || null, source: t.source || null, duration_ms: t.durationMs, mime_type: t.mimeType, storage_path: t.path })
    .select("id, title, artist, source, duration_ms, mime_type, storage_path")
    .single();
  if (error || !data) return { error: "Enregistrement impossible." };
  const [track] = await withUrls([data as Row]);
  return { track };
}

export async function deleteMusicTrack(id: string): Promise<{ error?: string }> {
  await requireAdmin();
  if (!z.string().uuid().safeParse(id).success) return { error: "Morceau introuvable." };
  const supabase = await createClient();
  const { data } = await supabase.from("music_tracks").delete().eq("id", id).select("storage_path").maybeSingle();
  if (data?.storage_path) await supabase.storage.from("media").remove([data.storage_path]);
  return {};
}

/** Supprime une vidéo mixée remplacée avant d'être enregistrée (jamais un fichier utilisé par un post). */
export async function discardUpload(input: { businessId: string; path: string }) {
  await requireAdmin();
  if (!z.string().uuid().safeParse(input.businessId).success) return;
  // Seulement un fichier envoyé par le composer : <business>/<uuid>.mp4.
  if (!new RegExp(`^${input.businessId}/[0-9a-f-]{36}\\.mp4$`).test(input.path)) return;
  const supabase = await createClient();
  const { count } = await supabase
    .from("post_media")
    .select("id", { count: "exact", head: true })
    .or(`storage_path.eq.${input.path},source_path.eq.${input.path},cover_path.eq.${input.path}`);
  if (count) return;
  await supabase.storage.from("media").remove([input.path]);
}
