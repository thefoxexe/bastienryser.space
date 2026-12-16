// API publique de Pocket (enregistreur à IA) : https://public.heypocketai.com/api/v1/public/…
// Clé « pk_… » en Bearer. Réponses enveloppées : { success, data, pagination: { has_more } }.
// Webhooks signés : X-HeyPocket-Signature = HMAC-SHA256 hex de « {X-HeyPocket-Timestamp}.{corps brut} ».
// Formes relevées sur le connecteur open source n8n-nodes-pocket (vérifié contre l'API en 2026-12) :
// à confirmer sur la documentation officielle dès que l'appareil est branché.

const BASE = "https://public.heypocketai.com/api/v1";

export class PocketError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

type Envelope = { success?: boolean; data?: unknown; error?: string; pagination?: { has_more?: boolean } };
type Obj = Record<string, unknown>;

const obj = (v: unknown): Obj | undefined => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : undefined);

async function call(key: string, path: string, qs: Record<string, string | number | boolean> = {}): Promise<Envelope> {
  const url = new URL(BASE + path);
  for (const [k, v] of Object.entries(qs)) url.searchParams.set(k, String(v));
  const res = await fetch(url, { headers: { Authorization: `Bearer ${key}`, Accept: "application/json" }, signal: AbortSignal.timeout(25_000) });
  const body = (await res.json().catch(() => ({}))) as Envelope;
  if (res.status === 401 || res.status === 403) throw new PocketError("Clé Pocket refusée (vérifie-la dans Pocket → Réglages → Développeur).", res.status);
  if (!res.ok || body.success === false) throw new PocketError(`Pocket : ${body.error ?? `erreur ${res.status}`}`, res.status);
  return body;
}

export type PocketRecording = {
  pocketId: string;
  title: string | null;
  recordedAt: string | null;
  durationS: number | null;
  language: string | null;
  state: string | null;
  transcript: string | null;
  summary: string | null;
  actions: { title: string; due: string | null }[];
  raw: Obj;
};

/** Transcription en texte : une ligne par segment, « [mm:ss] Personne : texte ». */
function transcriptText(t: unknown): string | null {
  const segments = Array.isArray(t) ? t : Array.isArray(obj(t)?.segments) ? (obj(t)!.segments as unknown[]) : null;
  if (!segments) return typeof t === "string" && t.trim() ? t : null;
  const lines = segments.map((seg) => {
    const s = obj(seg) ?? {};
    const start = Number(s.start ?? 0);
    const stamp = `${String(Math.floor(start / 60)).padStart(2, "0")}:${String(Math.floor(start % 60)).padStart(2, "0")}`;
    const who = String(s.speakerName || s.speaker || "").trim();
    return `[${stamp}]${who ? ` ${who} :` : ""} ${String(s.text ?? "").trim()}`;
  });
  return lines.length ? lines.join("\n") : null;
}

/** Résumés de Pocket : { <id>: { v2: { summary: { markdown }, actionItems: { actions[] | actionItems[] } } } }. */
function summaryParts(s: unknown) {
  const summaries: string[] = [];
  const actions: { title: string; due: string | null }[] = [];
  for (const entry of Object.values(obj(s) ?? {})) {
    const v2 = obj(obj(entry)?.v2);
    if (!v2) continue;
    const md = obj(v2.summary)?.markdown;
    if (typeof md === "string" && md.trim()) summaries.push(md.trim());
    const container = obj(v2.actionItems);
    const list = container?.actions ?? container?.actionItems;
    for (const item of Array.isArray(list) ? list : []) {
      const i = obj(item);
      const title = String(i?.title ?? i?.label ?? "").trim();
      if (title) actions.push({ title, due: typeof i?.dueDate === "string" ? i.dueDate.slice(0, 10) : null });
    }
  }
  return { summary: summaries.length ? summaries.join("\n\n") : null, actions };
}

export function toRecording(r: Obj): PocketRecording {
  const { summary, actions } = summaryParts(r.summarizations);
  const duration = Number(r.duration);
  const seconds = Number.isFinite(duration) && duration > 0 ? Math.round(duration) : null;
  // L'heure de DÉBUT : `recording_at` ; à défaut, la date d'envoi (`created_at`, prise en fin d'enregistrement) moins la durée.
  const createdAt = typeof r.created_at === "string" ? r.created_at : null;
  const startedAt =
    typeof r.recording_at === "string"
      ? r.recording_at
      : createdAt
        ? new Date(new Date(createdAt).getTime() - (seconds ?? 0) * 1000).toISOString()
        : null;
  return {
    pocketId: String(r.id),
    title: typeof r.title === "string" && r.title.trim() ? r.title.trim() : null,
    recordedAt: startedAt,
    durationS: seconds,
    language: typeof r.language === "string" ? r.language : null,
    state: typeof r.state === "string" ? r.state : null,
    transcript: transcriptText(r.transcript),
    summary,
    actions,
    raw: r,
  };
}

/** Teste une clé : une seule ligne demandée. */
export async function pocketTest(key: string) {
  await call(key, "/public/recordings", { page: 1, limit: 1 });
}

/** Enregistrements depuis une date (AAAA-MM-JJ, UTC), les plus récents d'abord, 200 au plus. */
export async function listRecordings(key: string, since: string): Promise<{ id: string; title: string | null; recordedAt: string | null }[]> {
  const out: { id: string; title: string | null; recordedAt: string | null }[] = [];
  for (let page = 1; page <= 4; page++) {
    const env = await call(key, "/public/recordings", { start_date: since, page, limit: 50 });
    const data = Array.isArray(env.data) ? env.data : [];
    for (const d of data) {
      const r = obj(d);
      if (r?.id) out.push({ id: String(r.id), title: typeof r.title === "string" ? r.title : null, recordedAt: typeof r.recording_at === "string" ? r.recording_at : null });
    }
    if (!env.pagination?.has_more || !data.length) break;
  }
  return out;
}

/** Un enregistrement complet : transcription et résumés compris. */
export async function getRecording(key: string, id: string): Promise<PocketRecording> {
  const env = await call(key, `/public/recordings/${encodeURIComponent(id)}`, { include_transcript: true, include_summarizations: true });
  const r = obj(env.data);
  if (!r) throw new PocketError("Enregistrement introuvable chez Pocket.", 404);
  return toRecording(r);
}

/** Signature d'un webhook Pocket (5 minutes de tolérance, pour qu'un ancien envoi ne puisse pas être rejoué). */
export async function verifyPocketSignature(secret: string, headers: Headers, rawBody: string): Promise<boolean> {
  const ts = headers.get("x-heypocket-timestamp");
  const sig = headers.get("x-heypocket-signature")?.trim().toLowerCase();
  if (!secret || !ts || !sig) return false;
  const sent = Number(ts);
  if (!Number.isFinite(sent) || Math.abs(Date.now() - sent) > 5 * 60_000) return false;
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(`${ts}.${rawBody}`)));
  const expected = Array.from(mac, (b) => b.toString(16).padStart(2, "0")).join("");
  if (expected.length !== sig.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ sig.charCodeAt(i);
  return diff === 0;
}

/** Identifiant d'enregistrement d'un webhook : { event, recording: { id } } (ou recording_id selon l'événement). */
export function webhookRecordingId(payload: Obj): string | null {
  const id = obj(payload.recording)?.id ?? payload.recording_id ?? obj(payload.data)?.id;
  return id ? String(id) : null;
}
