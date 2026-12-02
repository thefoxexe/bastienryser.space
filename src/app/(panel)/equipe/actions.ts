"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth";
import { writeAdvice, type AdvisorId } from "@/lib/advisors";
import { listBusinesses } from "@/lib/data";
import { createClient } from "@/lib/supabase/server";

const AGENTS = ["chercheur", "analyste", "commercial", "courrier", "community", "conseil_web", "conseil_business"] as const;

/** Allume ou éteint un agent (les fonctions automatiques le lisent à chaque passage). */
export async function setAgentEnabled(input: { id: string; enabled: boolean }) {
  await requireAdmin();
  if (!(AGENTS as readonly string[]).includes(input.id)) return { error: "Agent inconnu." };
  const supabase = await createClient();
  const { error } = await supabase.from("agents").upsert({ id: input.id, enabled: input.enabled, updated_at: new Date().toISOString() });
  if (error) return { error: "Enregistrement impossible." };
  revalidatePath("/equipe");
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
  revalidatePath("/equipe");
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
  revalidatePath("/equipe");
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
  revalidatePath("/equipe");
  revalidatePath("/", "layout");
  return {};
}

/** Demande son avis à Prab ou Enzo, sur le business qui a la prospection (Cantia). */
export async function askAdvisor(input: { id: string }) {
  await requireAdmin();
  if (input.id !== "conseil_web" && input.id !== "conseil_business") return { error: "Conseiller inconnu." };
  const businesses = await listBusinesses();
  const biz = businesses.find((b) => b.modules.includes("prospection")) ?? businesses[0];
  if (!biz) return { error: "Aucun business." };
  const res = await writeAdvice(input.id as AdvisorId, biz);
  if ("error" in res) return { error: res.error };
  revalidatePath("/equipe");
  return {};
}
