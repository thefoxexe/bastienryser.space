/** Constantes Pocket utilisables côté client comme côté serveur. */
export type PocketKind = "cours" | "reunion" | "idee" | "autre";
export type PocketStatus = "waiting" | "queued" | "processing" | "needs_review" | "done" | "error" | "ignored";

export const KIND_LABEL: Record<PocketKind, string> = { cours: "Cours", reunion: "Réunion", idee: "Idée", autre: "Autre" };
export const WEEKDAYS = ["Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi", "Dimanche"];

/** Modèles proposés, avec leur prix public (dollars par million de jetons, entrée / sortie). */
export const AI_MODELS = [
  { provider: "anthropic", id: "claude-opus-5-5", label: "Claude Opus 5.5", price: "4 $ / 20 $", hint: "le plus soigné" },
  { provider: "anthropic", id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", price: "2 $ / 10 $", hint: "très bon, deux fois moins cher" },
  { provider: "anthropic", id: "claude-haiku-5-5", label: "Claude Haiku 5.5", price: "0,10 $ / 0,50 $", hint: "presque gratuit, plus simple" },
  { provider: "mistral", id: "mistral-medium-latest", label: "Mistral Medium", price: "offre gratuite (limites)", hint: "gratuit, données possiblement utilisées pour l'entraînement" },
  { provider: "mistral", id: "mistral-small-latest", label: "Mistral Small", price: "offre gratuite (limites)", hint: "plus rapide, plus simple" },
  { provider: "mistral", id: "mistral-large-latest", label: "Mistral Large", price: "selon l'offre", hint: "peut demander une offre payante" },
] as const;
