"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

export type FormState = { ok?: boolean; error?: string; nonce?: number };

const uuid = z.string().uuid();
const refresh = () => {
  revalidatePath("/semaine");
  revalidatePath("/");
};

const prioritySchema = z.object({
  week: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  title: z.string().trim().min(1, "Écris la priorité.").max(200, "200 caractères au plus."),
  business: z.union([z.literal(""), uuid]).default(""),
});

export async function addPriority(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireAdmin();
  const parsed = prioritySchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Priorité invalide." };
  const d = parsed.data;
  if (new Date(`${d.week}T12:00:00Z`).getUTCDay() !== 1) return { error: "Semaine invalide." };
  const supabase = await createClient();
  const { count } = await supabase.from("week_priorities").select("id", { count: "exact", head: true }).eq("week", d.week);
  if ((count ?? 0) >= 5) return { error: "Cinq priorités au plus : garde l'essentiel." };
  const { error } = await supabase.from("week_priorities").insert({ week: d.week, title: d.title, business_id: d.business || null, position: (count ?? 0) + 1 });
  if (error) return { error: "Priorité impossible à ajouter." };
  refresh();
  return { ok: true, nonce: Date.now() };
}

export async function togglePriority(id: string, done: boolean): Promise<FormState> {
  await requireAdmin();
  if (!uuid.safeParse(id).success) return { error: "Priorité inconnue." };
  const supabase = await createClient();
  await supabase.from("week_priorities").update({ done }).eq("id", id);
  refresh();
  return { ok: true };
}

export async function deletePriority(id: string): Promise<FormState> {
  await requireAdmin();
  if (!uuid.safeParse(id).success) return { error: "Priorité inconnue." };
  const supabase = await createClient();
  await supabase.from("week_priorities").delete().eq("id", id);
  refresh();
  return { ok: true };
}
