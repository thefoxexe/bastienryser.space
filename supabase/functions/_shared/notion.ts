// API Notion (intégration interne, jeton « ntn_… » rangé dans Vault). Version 2025-09-03, celle du SDK officiel.
// Pages créées comme sous-pages d'une page choisie dans le panel (un dossier par cours, par business, et une page « à classer »).

const API = "https://api.notion.com/v1";
const VERSION = "2025-09-03";

export class NotionError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

type Obj = Record<string, unknown>;

async function notion<T>(token: string, method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(API + path, {
    method,
    headers: { Authorization: `Bearer ${token}`, "Notion-Version": VERSION, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(25_000),
  });
  const data = (await res.json().catch(() => ({}))) as Obj;
  if (res.status === 401) throw new NotionError("Jeton Notion refusé : recrée-le dans Notion → Paramètres → Connexions → Développer des intégrations.", 401);
  if (res.status === 404) throw new NotionError("Page Notion introuvable : partage-la avec ton intégration (menu ··· de la page → Connexions).", 404);
  if (!res.ok) throw new NotionError(`Notion : ${String(data.message ?? `erreur ${res.status}`)}`, res.status);
  return data as T;
}

export async function notionTest(token: string) {
  const me = await notion<{ name?: string; bot?: { workspace_name?: string } }>(token, "GET", "/users/me");
  return { workspace: me.bot?.workspace_name ?? me.name ?? "Notion" };
}

export type NotionPage = { id: string; title: string; url: string; icon: string | null; edited: string | null; parent: string | null };

function pageTitle(p: Obj): string {
  for (const prop of Object.values((p.properties as Obj) ?? {})) {
    const pr = prop as Obj;
    if (pr?.type === "title" && Array.isArray(pr.title)) return (pr.title as Obj[]).map((t) => String(t.plain_text ?? "")).join("") || "Sans titre";
  }
  return "Sans titre";
}

function toPage(p: Obj): NotionPage {
  const icon = p.icon as Obj | null;
  const parent = p.parent as Obj | undefined;
  return {
    id: String(p.id),
    title: pageTitle(p),
    url: String(p.url ?? ""),
    icon: icon?.type === "emoji" ? String(icon.emoji) : null,
    edited: typeof p.last_edited_time === "string" ? p.last_edited_time : null,
    parent: parent?.type === "page_id" ? String(parent.page_id) : null,
  };
}

/** Pages partagées avec l'intégration ; sans recherche, les dernières modifiées. */
export async function searchPages(token: string, query: string, limit = 30): Promise<NotionPage[]> {
  const data = await notion<{ results: Obj[] }>(token, "POST", "/search", {
    query: query || undefined,
    filter: { property: "object", value: "page" },
    sort: { direction: "descending", timestamp: "last_edited_time" },
    page_size: Math.min(limit, 100),
  });
  return (data.results ?? []).filter((p) => !p.in_trash && !p.archived).map(toPage);
}

export async function getPage(token: string, id: string): Promise<NotionPage> {
  return toPage(await notion<Obj>(token, "GET", `/pages/${id}`));
}

// --- Blocs -------------------------------------------------------------------------------------

/** Texte riche : Notion limite chaque morceau à 2000 caractères ; **gras** reconnu. */
function rich(text: string): Obj[] {
  const out: Obj[] = [];
  const parts = text.split(/(\*\*[^*]+\*\*)/g).filter(Boolean);
  for (const part of parts) {
    const bold = /^\*\*[^*]+\*\*$/.test(part);
    const content = bold ? part.slice(2, -2) : part;
    for (let i = 0; i < content.length; i += 2000) out.push({ type: "text", text: { content: content.slice(i, i + 2000) }, annotations: bold ? { bold: true } : undefined });
  }
  return out.length ? out.slice(0, 100) : [{ type: "text", text: { content: "" } }];
}

const block = (type: string, text: string, extra: Obj = {}) => ({ object: "block", type, [type]: { rich_text: rich(text), ...extra } });
export const h2 = (t: string) => block("heading_2", t);
export const h3 = (t: string) => block("heading_3", t);
export const para = (t: string) => block("paragraph", t);
export const bullet = (t: string) => block("bulleted_list_item", t);
export const todo = (t: string, checked = false) => block("to_do", t, { checked });
export const callout = (t: string) => block("callout", t, { icon: { type: "emoji", emoji: "💡" }, color: "gray_background" });
export const divider = () => ({ object: "block", type: "divider", divider: {} });
export const code = (t: string, language = "mermaid") => ({ object: "block", type: "code", code: { rich_text: rich(t), language } });
/** Formule en LaTeX (bloc « équation » de Notion). */
export const equation = (latex: string) => ({ object: "block", type: "equation", equation: { expression: latex.slice(0, 1000) } });
export const toggle = (t: string, children: Obj[]) => ({ object: "block", type: "toggle", toggle: { rich_text: rich(t), children: children.slice(0, 100) } });

/** Un long texte en paragraphes (un bloc par tranche de ~1800 caractères, coupée en fin de ligne). */
export function longText(text: string): Obj[] {
  const out: Obj[] = [];
  let chunk = "";
  for (const line of text.split("\n")) {
    if ((chunk + "\n" + line).length > 1800 && chunk) {
      out.push(para(chunk));
      chunk = line;
    } else chunk = chunk ? `${chunk}\n${line}` : line;
  }
  if (chunk) out.push(para(chunk));
  return out;
}

/** Les sous-pages directes d'une page (ex. « Branches », « Notes récentes » dans « Semestre 5 »). */
export async function childPages(token: string, id: string): Promise<{ id: string; title: string }[]> {
  const out: { id: string; title: string }[] = [];
  let cursor: string | undefined;
  for (let i = 0; i < 5; i++) {
    const data = await notion<{ results: Obj[]; has_more?: boolean; next_cursor?: string }>(token, "GET", `/blocks/${id}/children?page_size=100${cursor ? `&start_cursor=${cursor}` : ""}`);
    for (const b of data.results ?? []) {
      if (b.type === "child_page") out.push({ id: String(b.id), title: String((b.child_page as Obj)?.title ?? "") });
    }
    if (!data.has_more || !data.next_cursor) break;
    cursor = data.next_cursor;
  }
  return out;
}

/** Ajoute des blocs à la fin d'une page, par paquets de 100. */
export async function appendBlocks(token: string, id: string, children: Obj[]) {
  for (let i = 0; i < children.length; i += 100) await notion(token, "PATCH", `/blocks/${id}/children`, { children: children.slice(i, i + 100) });
}

/** Vide une page de ses blocs (pour réécrire un résumé qui évolue). Les sous-pages restent. */
export async function clearPage(token: string, id: string) {
  for (let round = 0; round < 10; round++) {
    const data = await notion<{ results: Obj[]; has_more?: boolean }>(token, "GET", `/blocks/${id}/children?page_size=100`);
    const blocks = (data.results ?? []).filter((b) => b.type !== "child_page" && b.type !== "child_database");
    if (!blocks.length) return;
    for (const b of blocks) await notion(token, "DELETE", `/blocks/${String(b.id)}`);
    if (!data.has_more) return;
  }
}

/** Met une page à la corbeille de Notion (récupérable 30 jours). Déjà absente : rien à faire. */
export async function trashPage(token: string, id: string) {
  try {
    await notion(token, "PATCH", `/pages/${id}`, { in_trash: true });
  } catch (e) {
    if (!(e instanceof NotionError && e.status === 404)) throw e;
  }
}

/** Crée une sous-page puis y ajoute les blocs par paquets de 100 (limite de Notion). */
export async function createPage(token: string, parentId: string, title: string, children: Obj[], emoji?: string): Promise<NotionPage> {
  const page = await notion<Obj>(token, "POST", "/pages", {
    parent: { page_id: parentId },
    icon: emoji ? { type: "emoji", emoji } : undefined,
    properties: { title: { title: [{ type: "text", text: { content: title.slice(0, 200) } }] } },
    children: children.slice(0, 100),
  });
  for (let i = 100; i < children.length; i += 100) await notion(token, "PATCH", `/blocks/${page.id}/children`, { children: children.slice(i, i + 100) });
  return toPage(page);
}
