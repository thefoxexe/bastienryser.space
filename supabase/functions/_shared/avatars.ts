// Photos de profil des comptes connectés : Meta (Instagram, Facebook, Threads) et TikTok donnent des liens
// signés qui expirent au bout de quelques jours. On garde une copie dans le stockage public « avatars ».
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.118.0";
import { META_GRAPH } from "./env.ts";
import { igProfile, isInstagramLogin } from "./instagram.ts";
import { metaGet } from "./meta.ts";
import { threadsProfile } from "./threads.ts";
import { tiktokUser } from "./tiktok.ts";

const MAX_BYTES = 2 * 1024 * 1024;

/** Copie l'image dans le stockage et renvoie son adresse publique stable ; l'adresse d'origine si la copie échoue. */
export async function persistAvatar(db: SupabaseClient, network: string, externalId: string, url: string | null | undefined): Promise<string | null> {
  if (!url) return null;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    const type = res.headers.get("content-type")?.split(";")[0].trim() ?? "";
    if (!res.ok || !/^image\/(jpeg|png|webp|gif)$/.test(type)) return url;
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (!bytes.byteLength || bytes.byteLength > MAX_BYTES) return url;
    const path = `${network}/${externalId.replace(/[^\w.-]/g, "_")}`;
    const { error } = await db.storage.from("avatars").upload(path, bytes, { contentType: type, upsert: true, cacheControl: "86400" });
    if (error) return url;
    // Paramètre de version : le navigateur recharge l'image quand elle change.
    return `${db.storage.from("avatars").getPublicUrl(path).data.publicUrl}?v=${Date.now().toString(36)}`;
  } catch {
    return url;
  }
}

export const isStoredAvatar = (url: string | null | undefined) => !!url && url.includes("/storage/v1/object/public/avatars/");

/** Adresse actuelle de la photo de profil, demandée au réseau (null si le réseau n'en a pas ou refuse). */
export async function currentAvatar(network: string, externalId: string, token: string, meta: Record<string, unknown> | null): Promise<string | null> {
  try {
    if (network === "instagram" && isInstagramLogin(meta)) return (await igProfile(token)).profile_picture_url ?? null;
    if (network === "instagram") return (await metaGet<{ profile_picture_url?: string }>(externalId, token, { fields: "profile_picture_url" })).profile_picture_url ?? null;
    if (network === "facebook") {
      const res = await fetch(`${META_GRAPH}/${externalId}/picture?` + new URLSearchParams({ redirect: "false", type: "large", access_token: token }), {
        signal: AbortSignal.timeout(10_000),
      }).then((r) => r.json());
      return res?.data?.url ?? null;
    }
    if (network === "threads") return (await threadsProfile(token)).threads_profile_picture_url ?? null;
    if (network === "tiktok") return (await tiktokUser(token)).avatar_url ?? null;
  } catch {
    return null;
  }
  return null;
}

/** Réseaux dont la photo de profil expire et doit être recopiée régulièrement. */
export const EXPIRING_AVATARS = new Set(["instagram", "facebook", "threads", "tiktok"]);
