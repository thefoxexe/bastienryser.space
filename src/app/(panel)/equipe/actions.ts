"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

const AGENTS = ["chercheur", "analyste", "commercial", "courrier", "community"] as const;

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
