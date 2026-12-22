"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth";
import { callEdgeFunction } from "@/lib/edge";

export type FormState = { ok?: boolean; error?: string; message?: string; nonce?: number; id?: string };

const schema = z.object({ text: z.string().trim().min(3, "Écris au moins quelques mots.").max(20_000, "Texte trop long.") });

/** Une note tapée ou dictée : rangée par l'IA comme un enregistrement (business, sujet, tâches), fiche dans l'app. */
export async function saveNote(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireAdmin();
  const parsed = schema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Note invalide." };
  const res = await callEdgeFunction<{ ok?: boolean; error?: string; id?: string }>("pocket", { action: "note", text: parsed.data.text }, 15_000);
  if (!res) return { error: "Le serveur ne répond pas : ta note n'est pas enregistrée, réessaie." };
  if (!res.ok) return { error: res.error ?? "Note impossible à enregistrer." };
  revalidatePath("/noter");
  revalidatePath("/automatisations/pocket");
  return { ok: true, message: "Noté. L'IA la range (quelques secondes).", nonce: Date.now(), id: res.id };
}
