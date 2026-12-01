"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth";
import { callEdgeFunction } from "@/lib/edge";
import { createClient } from "@/lib/supabase/server";

export type FormState = { ok?: boolean; error?: string; nonce?: number };
type EdgeResult = { ok?: boolean; error?: string; code?: string; message?: string };

const refresh = (slug: string) => revalidatePath(`/b/${slug}/prospection`, "layout");
const uuid = z.string().uuid();

function edgeError(res: EdgeResult | null, fallback: string) {
  if (!res) return "Le serveur ne répond pas : réessaie dans un instant.";
  if (res.code === "NOT_FOUND" || /not found/i.test(res.message ?? "")) return "La fonction « prospect » n'est pas encore déployée sur Supabase.";
  return res.error ?? fallback;
}

// ---------------------------------------------------------------------------
// Réglages
// ---------------------------------------------------------------------------

const settingsSchema = z.object({
  businessId: uuid,
  slug: z.string().min(1),
  mode: z.enum(["review", "auto"]),
  dailyLimit: z.coerce.number().int().min(1, "Au moins 1 e-mail par jour.").max(60, "60 e-mails par jour au plus (au-delà, la boîte finit en spam)."),
  followup1: z.coerce.number().int().min(1).max(30),
  followup2: z.coerce.number().int().min(2).max(45),
  pitch: z.string().max(4000, "Proposition trop longue (4000 caractères au plus)."),
  signature: z.string().max(1000, "Signature trop longue."),
});

export async function saveSettings(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireAdmin();
  const parsed = settingsSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Données invalides." };
  const d = parsed.data;
  if (d.followup2 <= d.followup1) return { error: "La deuxième relance doit venir après la première." };
  const enabled = formData.get("enabled") === "on";
  if (enabled && d.pitch.trim().length < 40) return { error: "Décris ce que tu proposes (au moins quelques phrases) avant d'activer les agents." };
  const supabase = await createClient();
  const { error } = await supabase.from("prospect_settings").upsert({
    business_id: d.businessId,
    enabled,
    mode: d.mode,
    daily_limit: d.dailyLimit,
    followup_days: [d.followup1, d.followup2],
    pitch: d.pitch.trim(),
    signature: d.signature.trim(),
    updated_at: new Date().toISOString(),
  });
  if (error) return { error: "Enregistrement impossible." };
  refresh(d.slug);
  return { ok: true, nonce: Date.now() };
}

/** La clé part directement à l'Edge Function, qui la teste chez Google puis la range dans Vault. */
export async function connectPlaces(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireAdmin();
  const res = await callEdgeFunction<EdgeResult>("prospect", { action: "places_connect", business_id: formData.get("businessId"), key: formData.get("key") }, 25_000);
  if (!res?.ok) return { error: edgeError(res, "Clé refusée.") };
  refresh(String(formData.get("slug")));
  return { ok: true, nonce: Date.now() };
}

/** Le mot de passe part directement à l'Edge Function : test SMTP + IMAP, puis rangement dans Vault. */
export async function connectMail(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireAdmin();
  const get = (k: string) => String(formData.get(k) ?? "").trim();
  const res = await callEdgeFunction<EdgeResult>(
    "prospect",
    {
      action: "mail_connect",
      business_id: get("businessId"),
      email: get("email"),
      from_name: get("fromName"),
      username: get("username"),
      password: String(formData.get("password") ?? ""),
      smtp_host: get("smtpHost"),
      smtp_port: Number(get("smtpPort") || 465),
      imap_host: get("imapHost"),
      imap_port: Number(get("imapPort") || 993),
    },
    45_000,
  );
  if (!res?.ok) return { error: edgeError(res, "Connexion à la boîte impossible.") };
  refresh(get("slug"));
  return { ok: true, nonce: Date.now() };
}

// ---------------------------------------------------------------------------
// Recherches Google Maps
// ---------------------------------------------------------------------------

const searchSchema = z.object({
  businessId: uuid,
  slug: z.string().min(1),
  query: z.string().trim().min(2, "Recherche trop courte.").max(200),
  language: z.enum(["fr", "de", "it"]),
});

export async function addSearch(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireAdmin();
  const parsed = searchSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Données invalides." };
  const supabase = await createClient();
  const { error } = await supabase
    .from("prospect_searches")
    .upsert({ business_id: parsed.data.businessId, query: parsed.data.query, language: parsed.data.language }, { onConflict: "business_id,query", ignoreDuplicates: true });
  if (error) return { error: "Ajout impossible." };
  refresh(parsed.data.slug);
  return { ok: true, nonce: Date.now() };
}

const TRADES: Record<"fr" | "de" | "it", string[]> = {
  fr: ["menuisier", "charpentier", "électricien", "installateur sanitaire", "chauffagiste", "peintre en bâtiment", "carreleur", "maçonnerie", "couvreur", "paysagiste", "plâtrier peintre", "ferblantier", "entreprise de construction", "entreprise de rénovation"],
  de: ["Schreinerei", "Zimmerei", "Elektroinstallationen", "Sanitär", "Heizungsinstallateur", "Malergeschäft", "Plattenleger", "Bauunternehmung", "Dachdecker", "Gartenbau", "Gipsergeschäft", "Spenglerei", "Renovationen", "Metallbau"],
  it: ["falegnameria", "elettricista", "impianti sanitari", "riscaldamento", "pittore edile", "piastrellista", "impresa edile", "giardiniere", "lattoniere", "ristrutturazioni"],
};
const CITIES: Record<"fr" | "de" | "it", string[]> = {
  fr: ["Lausanne", "Genève", "Sion", "Fribourg", "Neuchâtel", "Yverdon-les-Bains", "Montreux", "Martigny", "Bulle", "Delémont", "Nyon", "Morges", "Monthey", "La Chaux-de-Fonds"],
  de: ["Zürich", "Bern", "Basel", "Luzern", "St. Gallen", "Winterthur", "Aarau", "Zug", "Thun", "Biel", "Chur", "Olten", "Baden", "Schaffhausen", "Solothurn"],
  it: ["Lugano", "Bellinzona", "Locarno", "Mendrisio", "Chiasso"],
};

/** Ajoute toutes les combinaisons métier × ville pour les régions choisies (sans doublon). */
export async function addDefaultSearches(input: { businessId: string; slug: string; languages: ("fr" | "de" | "it")[] }) {
  await requireAdmin();
  if (!uuid.safeParse(input.businessId).success) return { error: "Business invalide." };
  const rows = input.languages
    .filter((l) => l in TRADES)
    .flatMap((language) => TRADES[language].flatMap((t) => CITIES[language].map((c) => ({ business_id: input.businessId, query: `${t} ${c}`, language }))));
  // Ordre mélangé : les premières recherches couvrent toutes les villes et tous les métiers.
  rows.sort(() => Math.random() - 0.5);
  const supabase = await createClient();
  for (let i = 0; i < rows.length; i += 200) {
    const { error } = await supabase.from("prospect_searches").upsert(rows.slice(i, i + 200), { onConflict: "business_id,query", ignoreDuplicates: true });
    if (error) return { error: "Ajout impossible." };
  }
  refresh(input.slug);
  return { added: rows.length };
}

export async function toggleSearch(input: { id: string; slug: string; enabled: boolean }) {
  await requireAdmin();
  if (!uuid.safeParse(input.id).success) return;
  const supabase = await createClient();
  await supabase.from("prospect_searches").update({ enabled: input.enabled }).eq("id", input.id);
  refresh(input.slug);
}

export async function deleteSearch(input: { id: string; slug: string }) {
  await requireAdmin();
  if (!uuid.safeParse(input.id).success) return;
  const supabase = await createClient();
  await supabase.from("prospect_searches").delete().eq("id", input.id);
  refresh(input.slug);
}

// ---------------------------------------------------------------------------
// Validation et suivi des prospects
// ---------------------------------------------------------------------------

const approveSchema = z.object({
  prospectId: uuid,
  slug: z.string().min(1),
  messages: z.array(z.object({ id: uuid, subject: z.string().trim().min(1, "Objet vide.").max(150), body: z.string().trim().min(10, "Message vide.").max(5000) })).min(1).max(5),
});

/** Valide la séquence (éventuellement retouchée) : le premier e-mail part au prochain passage des agents. */
export async function approveProspect(raw: z.infer<typeof approveSchema>): Promise<{ error?: string }> {
  await requireAdmin();
  const parsed = approveSchema.safeParse(raw);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Données invalides." };
  const supabase = await createClient();
  const { data: p } = await supabase.from("prospects").select("status").eq("id", parsed.data.prospectId).single();
  if (p?.status !== "to_review") return { error: "Ce prospect n'est plus à valider." };
  for (const m of parsed.data.messages) {
    const { data: cur } = await supabase.from("prospect_messages").select("step").eq("id", m.id).eq("prospect_id", parsed.data.prospectId).single();
    if (!cur) continue;
    await supabase
      .from("prospect_messages")
      .update({ subject: m.subject, body: m.body, status: "approved", scheduled_at: cur.step === 0 ? new Date().toISOString() : null })
      .eq("id", m.id);
  }
  await supabase.from("prospects").update({ status: "approved", updated_at: new Date().toISOString() }).eq("id", parsed.data.prospectId);
  refresh(parsed.data.slug);
  return {};
}

const MARKS = ["skipped", "interested", "not_interested", "customer", "unsubscribed"] as const;

/** Classement manuel : écarter, intéressé, pas intéressé, client, ne plus contacter. */
export async function markProspect(input: { prospectId: string; slug: string; status: (typeof MARKS)[number] }) {
  await requireAdmin();
  if (!uuid.safeParse(input.prospectId).success || !MARKS.includes(input.status)) return { error: "Données invalides." };
  const supabase = await createClient();
  const { data: p } = await supabase.from("prospects").select("business_id, email, domain").eq("id", input.prospectId).single();
  if (!p) return { error: "Prospect introuvable." };
  await supabase.from("prospects").update({ status: input.status, updated_at: new Date().toISOString() }).eq("id", input.prospectId);
  // Plus aucun envoi automatique après un classement manuel.
  await supabase.from("prospect_messages").update({ status: "cancelled" }).eq("prospect_id", input.prospectId).in("status", ["draft", "approved"]);
  if (input.status === "unsubscribed") {
    const rows = [p.email, p.domain].filter((v): v is string => !!v).map((value) => ({ business_id: p.business_id, value: value.toLowerCase(), reason: "Retiré à la main" }));
    if (rows.length) await supabase.from("prospect_suppressions").upsert(rows, { onConflict: "business_id,value", ignoreDuplicates: true });
  }
  refresh(input.slug);
  return {};
}

export async function sendReply(input: { prospectId: string; slug: string; body: string }) {
  await requireAdmin();
  if (!uuid.safeParse(input.prospectId).success || !input.body.trim()) return { error: "Message vide." };
  const res = await callEdgeFunction<EdgeResult>("prospect", { action: "reply", prospect_id: input.prospectId, body: input.body }, 40_000);
  if (!res?.ok) return { error: edgeError(res, "Envoi impossible.") };
  refresh(input.slug);
  return {};
}

/** Lance un passage des agents tout de suite (une étape ou toutes). */
export async function runAgents(input: { businessId: string; slug: string; step?: "discover" | "analyse" | "send" | "inbox" }) {
  await requireAdmin();
  if (!uuid.safeParse(input.businessId).success) return { error: "Business invalide." };
  const res = await callEdgeFunction<EdgeResult & { results?: Record<string, Record<string, number | string>> }>(
    "prospect",
    { action: "run", business_id: input.businessId, step: input.step },
    140_000,
  );
  refresh(input.slug);
  if (!res?.ok) return { error: edgeError(res, "Passage impossible.") };
  const r = res.results?.[input.businessId];
  if (!r) return { error: "Agents désactivés : active-les dans les réglages." };
  return { report: r };
}
