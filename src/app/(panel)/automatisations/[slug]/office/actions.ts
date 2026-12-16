"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

const AGENTS = ["chercheur", "analyste", "commercial", "courrier", "community", "fiduciaire"] as const;

/** Allume ou éteint un agent (les fonctions automatiques le lisent à chaque passage). */
export async function setAgentEnabled(input: { id: string; enabled: boolean }) {
  await requireAdmin();
  if (!(AGENTS as readonly string[]).includes(input.id)) return { error: "Agent inconnu." };
  const supabase = await createClient();
  const { error } = await supabase.from("agents").upsert({ id: input.id, enabled: input.enabled, updated_at: new Date().toISOString() });
  if (error) return { error: "Enregistrement impossible." };
  revalidatePath("/automatisations/[slug]/office", "page");
  revalidatePath("/");
  return {};
}

export type KnowledgeState = { ok?: boolean; error?: string };

const knowledgeSchema = z.object({ businessId: z.string().uuid(), knowledge: z.string().max(15000, "Fiche trop longue (15 000 caractères au plus).") });

/** Fiche de ce que l'entreprise propose : la seule source autorisée pour la commerciale. */
export async function saveKnowledge(_prev: KnowledgeState, formData: FormData): Promise<KnowledgeState> {
  await requireAdmin();
  const parsed = knowledgeSchema.safeParse({ businessId: formData.get("businessId"), knowledge: formData.get("knowledge") ?? "" });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Données invalides." };
  const supabase = await createClient();
  const { error } = await supabase
    .from("prospect_settings")
    .upsert({ business_id: parsed.data.businessId, knowledge: parsed.data.knowledge.trim(), updated_at: new Date().toISOString() });
  if (error) return { error: "Enregistrement impossible." };
  revalidatePath("/automatisations/[slug]/office", "page");
  return { ok: true };
}

/** Prénom affiché de l'agent (bureau, journaux, page Équipe). */
export async function renameAgent(input: { id: string; name: string }) {
  await requireAdmin();
  const name = input.name.trim();
  if (!(AGENTS as readonly string[]).includes(input.id)) return { error: "Agent inconnu." };
  if (!name || name.length > 40) return { error: "Prénom entre 1 et 40 caractères." };
  const supabase = await createClient();
  const { error } = await supabase.from("agents").upsert({ id: input.id, name, updated_at: new Date().toISOString() });
  if (error) return { error: "Enregistrement impossible." };
  revalidatePath("/automatisations/[slug]/office", "page");
  revalidatePath("/", "layout");
  return {};
}

const scheduleSchema = z.object({
  id: z.enum(AGENTS),
  always: z.boolean(),
  days: z.array(z.number().int().min(1).max(7)).max(7),
  start: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  end: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  pause: z.object({ start: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/), end: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/) }).nullable(),
});

/** Emploi du temps d'un agent : en dehors, il ne fait rien (aucune requête, aucun crédit). */
export async function setAgentSchedule(raw: z.infer<typeof scheduleSchema>) {
  await requireAdmin();
  const parsed = scheduleSchema.safeParse(raw);
  if (!parsed.success) return { error: "Horaires invalides." };
  const { id, always, days, start, end, pause } = parsed.data;
  if (!always && !days.length) return { error: "Choisis au moins un jour." };
  if (!always && start >= end) return { error: "L'heure de fin doit venir après l'heure de début." };
  if (pause && pause.start >= pause.end) return { error: "La fin de la pause doit venir après son début." };
  const supabase = await createClient();
  const { error } = await supabase
    .from("agents")
    .upsert({ id, schedule: { always, days: [...new Set(days)].sort(), start, end, pause }, updated_at: new Date().toISOString() });
  if (error) return { error: "Enregistrement impossible." };
  revalidatePath("/automatisations/[slug]/office", "page");
  revalidatePath("/", "layout");
  return {};
}

/** Réflexion avant de répondre (Salma, Noah) : plus soigné, mais plus cher. */
export async function setAgentThink(input: { id: string; think: boolean }) {
  await requireAdmin();
  if (!["commercial", "courrier", "fiduciaire"].includes(input.id)) return { error: "Cet agent n'utilise pas l'IA." };
  const supabase = await createClient();
  const { error } = await supabase.from("agents").upsert({ id: input.id, think: !!input.think, updated_at: new Date().toISOString() });
  if (error) return { error: "Enregistrement impossible." };
  revalidatePath("/automatisations/[slug]/office", "page");
  return {};
}

const fiduciarySchema = z.object({
  businessId: z.string().uuid(),
  limit: z.coerce.number().int().min(0, "0 au moins (0 = pause).").max(10, "10 e-mails par jour au plus."),
  url: z
    .string()
    .trim()
    .max(300)
    .refine((v) => /^https:\/\/[^\s]+$/.test(v), "Le lien doit commencer par https://"),
  knowledge: z.string().max(15000, "Fiche trop longue (15 000 caractères au plus)."),
});

/** Réglages de Chloé : rythme d'envoi aux fiduciaires, lien de Cantia Accounting et ce qu'elle sait de l'offre. */
export async function saveFiduciary(_prev: KnowledgeState, formData: FormData): Promise<KnowledgeState> {
  await requireAdmin();
  const parsed = fiduciarySchema.safeParse({
    businessId: formData.get("businessId"),
    limit: formData.get("limit"),
    url: formData.get("url") ?? "",
    knowledge: formData.get("knowledge") ?? "",
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Données invalides." };
  const supabase = await createClient();
  const { error } = await supabase
    .from("prospect_settings")
    .update({
      fiduciary_daily_limit: parsed.data.limit,
      fiduciary_url: parsed.data.url,
      fiduciary_knowledge: parsed.data.knowledge.trim(),
      updated_at: new Date().toISOString(),
    })
    .eq("business_id", parsed.data.businessId);
  if (error) return { error: "Enregistrement impossible." };
  revalidatePath("/automatisations/[slug]/office", "page");
  return { ok: true };
}
