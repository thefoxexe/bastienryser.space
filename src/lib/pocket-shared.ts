/** Constantes Pocket utilisables côté client comme côté serveur. */
export type PocketKind = "cours" | "reunion" | "idee" | "autre";
export type PocketStatus = "waiting" | "queued" | "processing" | "needs_review" | "done" | "error" | "ignored";

export const KIND_LABEL: Record<PocketKind, string> = { cours: "Cours", reunion: "Réunion", idee: "Idée", autre: "Autre" };
export const WEEKDAYS = ["Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi", "Dimanche"];

/**
 * Modèles proposés. Le prix affiché est une estimation pour un cours d'une heure (environ 20 000 jetons lus,
 * 3 000 écrits), calculée sur le tarif public par million de jetons indiqué dans `rate`.
 */
export const AI_MODELS = [
  { provider: "anthropic", id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", price: "≈ 0,07 $ par cours", rate: "2 $ / 10 $", hint: "recommandé : fiches soignées, prix raisonnable" },
  { provider: "anthropic", id: "claude-haiku-5-5", label: "Claude Haiku 5.5", price: "≈ 0,004 $ par cours", rate: "0,10 $ / 0,50 $", hint: "presque gratuit, fiches plus simples" },
  { provider: "anthropic", id: "claude-opus-5-5", label: "Claude Opus 5.5", price: "≈ 0,14 $ par cours", rate: "4 $ / 20 $", hint: "le plus soigné, deux fois plus cher" },
  { provider: "mistral", id: "mistral-medium-latest", label: "Mistral Medium", price: "offre gratuite (limites)", rate: "", hint: "données possiblement utilisées pour l'entraînement" },
  { provider: "mistral", id: "mistral-small-latest", label: "Mistral Small", price: "offre gratuite (limites)", rate: "", hint: "plus rapide, plus simple" },
  { provider: "mistral", id: "mistral-large-latest", label: "Mistral Large", price: "selon l'offre", rate: "", hint: "peut demander une offre payante" },
] as const;
