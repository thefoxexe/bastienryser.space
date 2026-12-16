export type DocStatus = "pending" | "ready" | "error" | "skipped";
export type ExamKind = "resume" | "formulaire" | "questions";

export const DOC_STATUS: Record<DocStatus, { label: string; tone: "neutral" | "success" | "warning" | "danger" | "info" }> = {
  pending: { label: "À lire", tone: "neutral" },
  ready: { label: "Lu", tone: "success" },
  error: { label: "Erreur", tone: "danger" },
  skipped: { label: "Non lu", tone: "neutral" },
};

export const EXAM_KINDS: { id: ExamKind; label: string; hint: string }[] = [
  { id: "resume", label: "Résumé d'examen", hint: "Toute la matière par notion, formules et définitions, quelques questions corrigées." },
  { id: "formulaire", label: "Formulaire", hint: "Toutes les formules, avec variables, unités et quand les utiliser." },
  { id: "questions", label: "Questions d'entraînement", hint: "20 à 30 questions du niveau de l'examen, avec réponse et démarche." },
];
