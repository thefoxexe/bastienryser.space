"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth";
import { callEdgeFunction } from "@/lib/edge";
import { zurichToday } from "@/lib/revisions";
import { nextReview } from "@/lib/revisions-shared";
import { createClient } from "@/lib/supabase/server";

export type FormState = { ok?: boolean; error?: string; message?: string; nonce?: number };

const uuid = z.string().uuid();
const refresh = () => {
  revalidatePath("/revisions", "layout");
  revalidatePath("/");
};

const examSchema = z.object({
  course: uuid,
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date invalide."),
  label: z.string().trim().max(80).default(""),
});

export async function addExam(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireAdmin();
  const parsed = examSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Choisis un cours et une date." };
  const d = parsed.data;
  if (d.day < zurichToday()) return { error: "Cette date est déjà passée." };
  const supabase = await createClient();
  const { error } = await supabase.from("exams").insert({ course_id: d.course, day: d.day, label: d.label || null });
  if (error) return { error: "Examen impossible à ajouter." };
  refresh();
  return { ok: true, nonce: Date.now() };
}

export async function deleteExam(id: string): Promise<FormState> {
  await requireAdmin();
  if (!uuid.safeParse(id).success) return { error: "Examen inconnu." };
  const supabase = await createClient();
  await supabase.from("exams").delete().eq("id", id);
  refresh();
  return { ok: true };
}

/** Su ou pas su : la carte change de boîte et revient plus tard (jamais après la veille de l'examen). */
export async function answerCard(id: string, known: boolean): Promise<FormState> {
  await requireAdmin();
  if (!uuid.safeParse(id).success) return { error: "Carte inconnue." };
  const supabase = await createClient();
  const { data: card } = await supabase.from("review_cards").select("course_id, box, seen").eq("id", id).maybeSingle();
  if (!card) return { error: "Carte introuvable." };
  const today = zurichToday();
  const { data: exam } = await supabase.from("exams").select("day").eq("course_id", card.course_id).gte("day", today).order("day").limit(1).maybeSingle();
  const next = nextReview(card.box, known, today, exam?.day ?? null);
  await Promise.all([
    supabase.from("review_cards").update({ box: next.box, due: next.due, seen: card.seen + 1, last_seen_at: new Date().toISOString() }).eq("id", id),
    supabase.from("review_events").insert({ card_id: id, known }),
  ]);
  return { ok: true };
}

export async function deleteCard(id: string): Promise<FormState> {
  await requireAdmin();
  if (!uuid.safeParse(id).success) return { error: "Carte inconnue." };
  const supabase = await createClient();
  await supabase.from("review_cards").delete().eq("id", id);
  return { ok: true };
}

/** Fin d'une séance : met à jour les pages (compteurs, carte de l'accueil). */
export async function finishSession(): Promise<FormState> {
  await requireAdmin();
  refresh();
  return { ok: true };
}

type CardsResult = { ok?: boolean; error?: string; terms?: number; questions?: number };

/** Cartes d'un cours, d'après ses fiches : les définitions telles quelles, et des questions d'examen écrites par l'IA. */
export async function generateCards(courseId: string): Promise<FormState> {
  await requireAdmin();
  if (!uuid.safeParse(courseId).success) return { error: "Cours inconnu." };
  const res = await callEdgeFunction<CardsResult>("pocket", { action: "cards", course_id: courseId }, 120_000);
  if (!res) return { error: "Le serveur ne répond pas : réessaie dans un instant." };
  if (!res.ok) return { error: res.error ?? "Cartes impossibles à créer." };
  refresh();
  const made = (res.terms ?? 0) + (res.questions ?? 0);
  return {
    ok: true,
    message: made ? `${made} nouvelle${made > 1 ? "s" : ""} carte${made > 1 ? "s" : ""} (${res.questions ?? 0} question${(res.questions ?? 0) > 1 ? "s" : ""}, ${res.terms ?? 0} définition${(res.terms ?? 0) > 1 ? "s" : ""}).` : "Pas de nouvelle carte : tout est déjà là.",
    nonce: Date.now(),
  };
}
