// Cyberlearn (Moodle de la HES-SO) par son API web, celle de l'application mobile Moodle.
// Le jeton vient de la connexion de l'app mobile (lien « moodlemobile://token=… ») : il reste dans Vault.

export const MOODLE = "https://cyberlearn.hes-so.ch";

export class MoodleError extends Error {
  constructor(
    message: string,
    readonly code: string | null = null,
  ) {
    super(message);
  }
}

/**
 * Le jeton depuis ce que Bastien colle : le lien complet « moodlemobile://token=… » (base64 de
 * « signature:::jeton[:::jeton privé] »), le base64 seul, ou le jeton lui-même (32 caractères hexadécimaux).
 */
export function parseMoodleToken(input: string): string | null {
  const raw = input.trim();
  if (/^[a-f0-9]{32}$/i.test(raw)) return raw.toLowerCase();
  const m = /token=([A-Za-z0-9+/=_-]+)/.exec(raw);
  const b64 = (m ? m[1] : raw).replace(/-/g, "+").replace(/_/g, "/");
  try {
    const decoded = atob(b64);
    const parts = decoded.split(":::");
    const token = parts.find((p, i) => i > 0 && /^[a-f0-9]{32}$/i.test(p)) ?? parts.find((p) => /^[a-f0-9]{32}$/i.test(p));
    return token ? token.toLowerCase() : null;
  } catch {
    return null;
  }
}

async function call<T>(token: string, fn: string, params: Record<string, string | number> = {}): Promise<T> {
  const body = new URLSearchParams({ wstoken: token, wsfunction: fn, moodlewsrestformat: "json" });
  for (const [k, v] of Object.entries(params)) body.set(k, String(v));
  const res = await fetch(`${MOODLE}/webservice/rest/server.php`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new MoodleError(`Cyberlearn : erreur ${res.status}`);
  const data = (await res.json().catch(() => null)) as (T & { exception?: string; errorcode?: string; message?: string }) | null;
  if (!data) throw new MoodleError("Cyberlearn : réponse illisible.");
  if (data && typeof data === "object" && "exception" in data && data.exception) {
    if (data.errorcode === "invalidtoken") throw new MoodleError("Jeton Cyberlearn expiré ou refusé : reconnecte-toi dans l'onglet Cyberlearn.", "invalidtoken");
    throw new MoodleError(`Cyberlearn : ${data.message ?? data.errorcode ?? "erreur"}`, data.errorcode ?? null);
  }
  return data as T;
}

export async function siteInfo(token: string) {
  const d = await call<{ userid: number; fullname: string; sitename: string }>(token, "core_webservice_get_site_info");
  return { userId: d.userid, name: d.fullname, site: d.sitename };
}

export type MoodleCourse = { id: number; name: string; shortName: string; hidden: boolean };

export async function myCourses(token: string, userId: number): Promise<MoodleCourse[]> {
  const d = await call<{ id: number; fullname: string; shortname: string; hidden?: boolean }[]>(token, "core_enrol_get_users_courses", { userid: userId });
  return (d ?? []).map((c) => ({ id: c.id, name: c.fullname, shortName: c.shortname, hidden: !!c.hidden }));
}

export type MoodleFile = { id: string; section: string; filename: string; url: string; size: number; mimetype: string | null; modified: string | null };

/** Tous les fichiers d'un cours (ressources, dossiers, devoirs avec énoncé…), avec un identifiant stable. */
export async function courseFiles(token: string, courseId: number): Promise<MoodleFile[]> {
  type Content = { type: string; filename: string; filepath?: string; fileurl: string; filesize?: number; timemodified?: number; mimetype?: string };
  type Module = { id: number; name: string; modname: string; contents?: Content[] };
  const sections = await call<{ name: string; modules: Module[] }[]>(token, "core_course_get_contents", { courseid: courseId });
  const out: MoodleFile[] = [];
  for (const s of sections ?? []) {
    for (const m of s.modules ?? []) {
      for (const c of m.contents ?? []) {
        if (c.type !== "file" || !c.fileurl) continue;
        out.push({
          id: `${courseId}:${m.id}:${c.filepath ?? "/"}${c.filename}`,
          section: [s.name, m.name].filter(Boolean).join(" · ").slice(0, 300),
          filename: c.filename,
          url: c.fileurl,
          size: c.filesize ?? 0,
          mimetype: c.mimetype ?? null,
          modified: c.timemodified ? new Date(c.timemodified * 1000).toISOString() : null,
        });
      }
    }
  }
  return out;
}

export async function download(token: string, fileUrl: string) {
  const u = new URL(fileUrl);
  u.searchParams.set("token", token);
  const res = await fetch(u, { signal: AbortSignal.timeout(90_000) });
  if (!res.ok) throw new MoodleError(`Téléchargement refusé (${res.status}).`);
  const type = res.headers.get("content-type") ?? "";
  // Moodle répond par une page JSON d'erreur au lieu du fichier quand le jeton ne vaut plus rien.
  if (type.includes("application/json")) throw new MoodleError("Cyberlearn a refusé le fichier : reconnecte-toi.", "invalidtoken");
  return new Uint8Array(await res.arrayBuffer());
}
