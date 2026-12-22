// IA de Pocket : classe un enregistrement (cours, réunion, idée…) puis écrit sa fiche.
// Deux fournisseurs au choix dans le panel : Claude (clé ANTHROPIC_API_KEY, déjà utilisée par les agents)
// ou Mistral (clé rangée dans Vault). Sorties JSON contraintes par un schéma dans les deux cas.

export type Provider = { kind: "anthropic"; model: string } | { kind: "mistral"; model: string; key: string };

type Content = string | ({ type: "text"; text: string } | { type: "image"; mediaType: string; data: string })[];

/** Modèles proposés dans le panel (prix par million de jetons, entrée / sortie, en dollars). */
export const MODELS = {
  anthropic: ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"],
  mistral: ["mistral-medium-latest", "mistral-small-latest", "mistral-large-latest"],
} as const;

async function anthropicJson<T>(model: string, system: string, content: Content, schema: Record<string, unknown>, maxTokens: number, timeout = 140_000): Promise<T> {
  const key = Deno.env.get("ANTHROPIC_API_KEY");
  if (!key) throw new Error("ANTHROPIC_API_KEY absente des secrets Supabase.");
  const parts = typeof content === "string"
    ? content
    : content.map((c) => (c.type === "text" ? c : { type: "image", source: { type: "base64", media_type: c.mediaType, data: c.data } }));
  // Opus 5.5 et Sonnet 5.5 : en cas de refus de sécurité, l'API relance d'elle-même sur un autre modèle.
  const fallback = model === "claude-opus-5-5" || model === "claude-sonnet-5-5";
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "x-api-key": key,
      "anthropic-version": "2023-06-01",
      "content-type": "application/json",
      ...(fallback ? { "anthropic-beta": "server-side-fallback-2026-07-01" } : {}),
    },
    body: JSON.stringify({
      model,
      max_tokens: maxTokens,
      ...(fallback ? { fallbacks: "default" } : {}),
      system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
      output_config: { effort: "medium", format: { type: "json_schema", schema } },
      messages: [{ role: "user", content: parts }],
    }),
    signal: AbortSignal.timeout(timeout),
  });
  const data = (await res.json().catch(() => ({}))) as { content?: { type: string; text?: string }[]; error?: { message?: string }; stop_reason?: string };
  if (!res.ok) throw new Error(`Claude : ${data.error?.message ?? `erreur ${res.status}`}`);
  if (data.stop_reason === "refusal") throw new Error("Claude a refusé de traiter cet enregistrement.");
  if (data.stop_reason === "max_tokens") throw new Error("Fiche trop longue pour une seule réponse : réessaie, ou découpe l'enregistrement.");
  const text = (data.content ?? []).filter((b) => b.type === "text").map((b) => b.text).join("");
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error("Réponse de Claude illisible.");
  }
}

async function mistralJson<T>(model: string, key: string, system: string, content: Content, schema: Record<string, unknown>, maxTokens: number, timeout = 140_000): Promise<T> {
  const user = typeof content === "string"
    ? content
    : content.map((c) => (c.type === "text" ? { type: "text", text: c.text } : { type: "image_url", image_url: `data:${c.mediaType};base64,${c.data}` }));
  const res = await fetch("https://api.mistral.ai/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      model,
      max_tokens: maxTokens,
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
      response_format: { type: "json_schema", json_schema: { name: "reponse", schema, strict: true } },
    }),
    signal: AbortSignal.timeout(timeout),
  });
  const data = (await res.json().catch(() => ({}))) as { choices?: { message?: { content?: string }; finish_reason?: string }[]; message?: string; detail?: unknown };
  if (res.status === 401) throw new Error("Clé Mistral refusée.");
  if (res.status === 429) throw new Error("Mistral : limite de l'offre gratuite atteinte, réessaie plus tard.");
  if (!res.ok) throw new Error(`Mistral : ${data.message ?? `erreur ${res.status}`}`);
  const choice = data.choices?.[0];
  if (choice?.finish_reason === "length") throw new Error("Fiche trop longue pour une seule réponse.");
  try {
    return JSON.parse(choice?.message?.content ?? "") as T;
  } catch {
    throw new Error("Réponse de Mistral illisible.");
  }
}

function askJson<T>(p: Provider, system: string, content: Content, schema: Record<string, unknown>, maxTokens: number, timeout?: number) {
  return p.kind === "anthropic" ? anthropicJson<T>(p.model, system, content, schema, maxTokens, timeout) : mistralJson<T>(p.model, p.key, system, content, schema, maxTokens, timeout);
}

export async function mistralTest(key: string) {
  const res = await fetch("https://api.mistral.ai/v1/models", { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(15_000) });
  if (res.status === 401) throw new Error("Clé Mistral refusée.");
  if (!res.ok) throw new Error(`Mistral : erreur ${res.status}`);
}

// --- Classement --------------------------------------------------------------------------------

export type Kind = "cours" | "reunion" | "idee" | "autre";
export type Classification = { kind: Kind; business: string; course: string; topic: string; confidence: number; reason: string; title: string };

const classifySchema = {
  type: "object",
  additionalProperties: false,
  required: ["kind", "business", "course", "topic", "confidence", "reason", "title"],
  properties: {
    kind: { type: "string", enum: ["cours", "reunion", "idee", "autre"] },
    business: { type: "string", description: "Identifiant (slug) du business concerné, ou chaîne vide." },
    course: { type: "string", description: "Nom exact du cours concerné, ou chaîne vide." },
    topic: { type: "string", description: "Le sujet en 1 à 3 mots, avec une majuscule (ex. « Prospection », « Site client », « Finances perso », « Sport »)." },
    confidence: { type: "number", description: "Certitude de 0 à 1." },
    reason: { type: "string", description: "Pourquoi, en une phrase." },
    title: { type: "string", description: "Titre court et parlant pour la fiche (sans date)." },
  },
};

export type Context = {
  businesses: { slug: string; name: string; description: string | null; websites: string[]; projects: string[] }[];
  courses: string[];
  /** Sujets déjà employés, pour ne pas en inventer un nouveau à chaque fois. */
  topics?: string[];
};

export function classify(p: Provider, ctx: Context, rec: { title: string | null; recordedAt: string | null; text: string; scheduled?: string | null; pause?: string | null; note?: boolean }) {
  const system = [
    "Tu ranges les enregistrements audio de Bastien (étudiant et entrepreneur en Suisse romande).",
    "Types : « cours » (un cours ou une formation), « reunion » (échange avec un client, un associé, un fournisseur), « idee » (Bastien qui parle seul d'une idée, d'un plan), « autre ».",
    "Business : uniquement si l'enregistrement concerne clairement l'un d'eux (indice : le sujet, le client, les mots-clés, les projets en cours). Un site web pour un client relève de l'agence web.",
    "Cours : uniquement un nom de la liste, s'il correspond clairement.",
    "Sujet : de quoi ça parle vraiment, en 1 à 3 mots, toujours rempli (même sans business) ; réutilise un sujet déjà employé s'il convient.",
    "Confiance basse (< 0.6) quand tu hésites.",
    "Si l'horaire indique un cours à ce moment, vérifie d'après le contenu que c'est bien ce cours (enseignant, matière, notions). Un appel, une discussion privée ou une idée enregistrés pendant ce créneau ne sont pas un cours : donne alors le vrai type.",
  ].join("\n");
  const list = ctx.businesses
    .map((b) => `- ${b.slug} : ${b.name}${b.description ? ` (${b.description})` : ""}${b.websites.length ? ` · ${b.websites.join(", ")}` : ""}${b.projects.length ? ` · projets : ${b.projects.join(", ")}` : ""}`)
    .join("\n");
  const user = [
    `Business :\n${list || "(aucun)"}`,
    `Cours : ${ctx.courses.length ? ctx.courses.join(", ") : "(aucun)"}`,
    ctx.topics?.length ? `Sujets déjà employés : ${ctx.topics.join(", ")}` : "",
    `Titre Pocket : ${rec.title ?? "(aucun)"}`,
    `Enregistré le : ${rec.recordedAt ?? "inconnu"}`,
    rec.note
      ? "C'est une note écrite par Bastien (idée, tâche, rappel), pas un enregistrement : ce n'est jamais un cours."
      : rec.pause
      ? `D'après le calendrier : pas d'école ce jour-là (${rec.pause}). Un cours est très peu probable : ne réponds « cours » que si le contenu le montre sans aucun doute (un enseignant qui donne un cours).`
      : `D'après l'horaire : ${rec.scheduled ? `cours « ${rec.scheduled} » à ce moment` : "aucun cours à ce moment"}`,
    `Contenu (début) :\n${rec.text.slice(0, 12_000)}`,
  ]
    .filter(Boolean)
    .join("\n\n");
  return askJson<Classification>(p, system, user, classifySchema, 1500);
}

// --- Fiche -------------------------------------------------------------------------------------

export type Sheet = {
  title: string;
  summary: string;
  sections: { heading: string; points: string[] }[];
  terms: { term: string; definition: string }[];
  diagram: string;
  questions: string[];
  decisions: string[];
  tasks: { title: string; due: string }[];
};

const sheetSchema = {
  type: "object",
  additionalProperties: false,
  required: ["title", "summary", "sections", "terms", "diagram", "questions", "decisions", "tasks"],
  properties: {
    title: { type: "string" },
    summary: { type: "string", description: "L'essentiel en quelques phrases." },
    sections: {
      type: "array",
      items: { type: "object", additionalProperties: false, required: ["heading", "points"], properties: { heading: { type: "string" }, points: { type: "array", items: { type: "string" } } } },
    },
    terms: {
      type: "array",
      description: "Termes importants et leur définition (vide si sans objet).",
      items: { type: "object", additionalProperties: false, required: ["term", "definition"], properties: { term: { type: "string" }, definition: { type: "string" } } },
    },
    diagram: { type: "string", description: "Schéma Mermaid valide (flowchart, mindmap…) s'il aide vraiment, sinon chaîne vide." },
    questions: { type: "array", items: { type: "string" }, description: "Questions de révision (cours), sinon vide." },
    decisions: { type: "array", items: { type: "string" }, description: "Décisions prises (réunion), sinon vide." },
    tasks: {
      type: "array",
      description: "Choses à faire, avec échéance AAAA-MM-JJ si elle a été dite, sinon chaîne vide.",
      items: { type: "object", additionalProperties: false, required: ["title", "due"], properties: { title: { type: "string" }, due: { type: "string" } } },
    },
  },
};

/**
 * Le résumé total d'un cours, réécrit après chaque nouvelle séance à partir de toutes les fiches :
 * ce qu'il faut savoir pour l'examen, notion par notion, sans répéter les séances une à une.
 */
export function writeCourseSummary(p: Provider, course: string, sessions: { date: string; sheet: Sheet }[]) {
  const system = [
    "Tu tiens à jour le résumé complet d'un cours de Bastien, étudiant ingénieur en génie civil (HEPIA, Genève), en français.",
    "Tu reçois toutes les fiches de séance du cours. Fusionne-les en un seul résumé de révision : regroupe par notion (pas par séance),",
    "garde les formules, les ordres de grandeur et les définitions exactes, supprime les répétitions. Phrases courtes, **gras** sur l'essentiel.",
    "N'invente rien. « summary » : l'essentiel du cours en 4 à 6 phrases. « questions » : les questions d'examen probables.",
    "« decisions » et « tasks » restent vides.",
  ].join("\n");
  const user = [
    `Cours : ${course}`,
    ...sessions.map(({ date, sheet }) =>
      [
        `--- Séance du ${date} : ${sheet.title}`,
        sheet.summary,
        ...sheet.sections.map((x) => `${x.heading}\n${x.points.map((pt) => `- ${pt}`).join("\n")}`),
        sheet.terms.length ? `Définitions :\n${sheet.terms.map((t) => `- ${t.term} : ${t.definition}`).join("\n")}` : "",
      ]
        .filter(Boolean)
        .join("\n"),
    ),
  ]
    .join("\n\n")
    .slice(0, 300_000);
  return askJson<Sheet>(p, system, user, sheetSchema, 16000);
}

export type Support = { name: string; text: string };

/** Les extraits de normes suisses (SIA…) arrivent comme supports nommés « Norme … ». */
const NORMS =
  "Les supports dont le nom commence par « Norme » sont des extraits de normes suisses (SIA, etc.). Pour un calcul, une vérification, un coefficient ou une valeur limite, appuie-toi sur eux et cite la norme, l'article ou la page (ex. « SIA 262, 4.3.2 »). Ne cite jamais une norme qui n'est pas dans les supports.";

export function writeSheet(
  p: Provider,
  recipe: string,
  rec: { title: string; where: string; recordedAt: string | null; transcript: string; pocketSummary: string | null; supports?: Support[] },
) {
  const supports = rec.supports ?? [];
  const system = [
    "Tu écris des fiches en français (Suisse romande), claires, bien structurées, agréables à relire.",
    "Phrases courtes, pas de remplissage. Mets en **gras** les mots essentiels. N'invente jamais rien qui ne soit pas dans l'enregistrement.",
    "Le texte vient d'une transcription automatique : corrige les mots mal transcrits quand le sens est évident.",
    supports.length
      ? "Tu reçois aussi les supports du cours (PDF du professeur). La fiche suit ce qui a été dit pendant la séance ; sers-toi des supports pour écrire les formules exactes, les bons termes et les valeurs, et pour compléter ce que l'oral survole. Cite le support entre parenthèses quand une info en vient (ex. « (support : Chapitre 3.pdf) »)."
      : "",
    NORMS,
    `Consignes pour ce type d'enregistrement : ${recipe}`,
  ]
    .filter(Boolean)
    .join("\n");
  const user = [
    `Titre provisoire : ${rec.title}`,
    `Rangé dans : ${rec.where}`,
    `Enregistré le : ${rec.recordedAt ?? "inconnu"}`,
    rec.pocketSummary ? `Résumé déjà fait par Pocket (à améliorer, pas à recopier) :\n${rec.pocketSummary.slice(0, 8000)}` : "",
    ...supports.map((d) => `--- Support du cours : ${d.name}\n${d.text}`),
    `Transcription :\n${rec.transcript.slice(0, 400_000)}`,
  ]
    .filter(Boolean)
    .join("\n\n");
  return askJson<Sheet>(p, system, user, sheetSchema, 16_000);
}

// --- Cartes de révision -----------------------------------------------------------------------

export type CardDraft = { front: string; back: string };

const cardsSchema = {
  type: "object",
  additionalProperties: false,
  required: ["cards"],
  properties: {
    cards: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["front", "back"],
        properties: {
          front: { type: "string", description: "La question, courte et précise." },
          back: { type: "string", description: "La réponse attendue, en 1 à 4 phrases (formule, valeur, unité si besoin)." },
        },
      },
    },
  },
};

/** Questions d'examen avec leur réponse, tirées des fiches d'un cours (rien d'inventé). */
export function writeCards(p: Provider, course: string, sheets: { date: string; sheet: Sheet }[], avoid: string[]) {
  const system = [
    "Tu prépares des cartes de révision pour Bastien, étudiant ingénieur en génie civil (HEPIA), en français.",
    "Une carte = une question d'examen probable au recto, la réponse exacte au verso. Uniquement d'après les fiches reçues : n'invente rien.",
    "Couvre toutes les notions importantes : définitions, formules (avec les variables et unités), ordres de grandeur, méthodes, pièges.",
    "Réponses courtes et justes. 15 à 40 cartes. Ne répète pas une question déjà existante.",
  ].join("\n");
  const user = [
    `Cours : ${course}`,
    avoid.length ? `Questions déjà existantes :\n${avoid.slice(0, 200).map((q) => `- ${q}`).join("\n")}` : "",
    ...sheets.map(({ date, sheet }) =>
      [
        `--- Séance du ${date} : ${sheet.title}`,
        sheet.summary,
        ...sheet.sections.map((x) => `${x.heading}\n${x.points.map((pt) => `- ${pt}`).join("\n")}`),
        sheet.terms.length ? `Définitions :\n${sheet.terms.map((t) => `- ${t.term} : ${t.definition}`).join("\n")}` : "",
        sheet.questions.length ? `Questions de révision :\n${sheet.questions.map((q) => `- ${q}`).join("\n")}` : "",
      ]
        .filter(Boolean)
        .join("\n"),
    ),
  ]
    .filter(Boolean)
    .join("\n\n")
    .slice(0, 300_000);
  return askJson<{ cards: CardDraft[] }>(p, system, user, cardsSchema, 12_000);
}

// --- Préparer un examen ------------------------------------------------------------------------

export type ExamKind = "resume" | "formulaire" | "questions";

export type ExamSheet = {
  title: string;
  intro: string;
  sections: { heading: string; points: string[]; formulas: { name: string; latex: string; meaning: string }[] }[];
  terms: { term: string; definition: string }[];
  questions: { question: string; answer: string }[];
};

const examSchema = {
  type: "object",
  additionalProperties: false,
  required: ["title", "intro", "sections", "terms", "questions"],
  properties: {
    title: { type: "string" },
    intro: { type: "string", description: "Deux ou trois phrases : ce que couvre la page et comment s'en servir." },
    sections: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["heading", "points", "formulas"],
        properties: {
          heading: { type: "string" },
          points: { type: "array", items: { type: "string" } },
          formulas: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["name", "latex", "meaning"],
              properties: {
                name: { type: "string", description: "Nom de la formule." },
                latex: { type: "string", description: "La formule en LaTeX, sans $ autour." },
                meaning: { type: "string", description: "Les variables, leurs unités, et quand l'utiliser." },
              },
            },
          },
        },
      },
    },
    terms: {
      type: "array",
      items: { type: "object", additionalProperties: false, required: ["term", "definition"], properties: { term: { type: "string" }, definition: { type: "string" } } },
    },
    questions: {
      type: "array",
      items: { type: "object", additionalProperties: false, required: ["question", "answer"], properties: { question: { type: "string" }, answer: { type: "string" } } },
    },
  },
};

const EXAM_BRIEF: Record<ExamKind, string> = {
  resume:
    "Écris le résumé d'examen : toute la matière à connaître, regroupée par notion dans l'ordre logique du cours, avec les formules clés (en LaTeX) et les définitions exactes. 5 à 10 questions d'entraînement avec leur réponse à la fin.",
  formulaire:
    "Écris le formulaire d'examen : toutes les formules du cours, regroupées par thème, chacune en LaTeX avec ses variables, leurs unités et quand l'utiliser. Les « points » se limitent aux hypothèses, valeurs usuelles et pièges. Pas de questions.",
  questions:
    "Écris 20 à 30 questions d'entraînement du niveau de l'examen (théorie et petits exercices chiffrés), chacune avec une réponse rédigée et la démarche. Les sections se limitent à un rappel très court des notions testées.",
};

export function writeExam(
  p: Provider,
  rec: { course: string; kind: ExamKind; focus: string | null; sessions: { date: string; sheet: Sheet }[]; docs: Support[] },
) {
  const system = [
    "Tu prépares les examens de Bastien, étudiant ingénieur en génie civil (HEPIA, Genève), en français.",
    "Sources : ses fiches de séance (ce qui a été dit en cours) et les supports du professeur (PDF). N'invente rien qui ne soit pas dans ces sources ;",
    "si une source se contredit, suis le support du professeur. Phrases courtes, **gras** sur l'essentiel, formules en LaTeX valide.",
    NORMS,
    EXAM_BRIEF[rec.kind],
  ].join("\n");
  const user = [
    `Cours : ${rec.course}`,
    rec.focus ? `À cibler en priorité : ${rec.focus}` : "",
    ...rec.sessions.map(({ date, sheet }) =>
      [
        `--- Séance du ${date} : ${sheet.title}`,
        sheet.summary,
        ...sheet.sections.map((x) => `${x.heading}\n${x.points.map((pt) => `- ${pt}`).join("\n")}`),
        sheet.terms.length ? `Définitions :\n${sheet.terms.map((t) => `- ${t.term} : ${t.definition}`).join("\n")}` : "",
      ]
        .filter(Boolean)
        .join("\n"),
    ),
    ...rec.docs.map((d) => `--- Support : ${d.name}\n${d.text}`),
  ]
    .filter(Boolean)
    .join("\n\n")
    .slice(0, 600_000);
  return askJson<ExamSheet>(p, system, user, examSchema, 16_000, 380_000);
}

// --- Horaire depuis une photo ou un PDF -------------------------------------------------------

export type Slot = { course: string; weekday: number; starts: string; ends: string; location: string };

const slotsSchema = {
  type: "object",
  additionalProperties: false,
  required: ["slots"],
  properties: {
    slots: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["course", "weekday", "starts", "ends", "location"],
        properties: {
          course: { type: "string", description: "Nom du cours, court et constant d'une semaine à l'autre." },
          weekday: { type: "integer", description: "1 = lundi … 7 = dimanche." },
          starts: { type: "string", description: "HH:MM" },
          ends: { type: "string", description: "HH:MM" },
          location: { type: "string", description: "Salle ou lieu, sinon chaîne vide." },
        },
      },
    },
  },
};

export async function readSchedule(p: Provider, file: { mediaType: string; data: string }) {
  const system = "Tu lis un horaire de cours (photo, capture ou PDF) et tu en sors chaque créneau hebdomadaire. Un même cours garde exactement le même nom partout.";
  if (file.mediaType === "application/pdf") {
    if (p.kind === "mistral") throw new Error("Pour un PDF, choisis Claude dans les réglages ou envoie une capture d'écran.");
    return pdfSchedule(p.model, system, file.data);
  }
  const content: Content = [
    { type: "image", mediaType: file.mediaType, data: file.data },
    { type: "text", text: "Sors tous les créneaux de cet horaire." },
  ];
  return (await askJson<{ slots: Slot[] }>(p, system, content, slotsSchema, 8000)).slots;
}

/** PDF : seulement avec Claude, qui lit les documents directement. */
async function pdfSchedule(model: string, system: string, data: string): Promise<Slot[]> {
  const key = Deno.env.get("ANTHROPIC_API_KEY");
  if (!key) throw new Error("ANTHROPIC_API_KEY absente des secrets Supabase.");
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({
      model,
      max_tokens: 8000,
      system,
      output_config: { effort: "medium", format: { type: "json_schema", schema: slotsSchema } },
      messages: [
        {
          role: "user",
          content: [
            { type: "document", source: { type: "base64", media_type: "application/pdf", data } },
            { type: "text", text: "Sors tous les créneaux de cet horaire." },
          ],
        },
      ],
    }),
    signal: AbortSignal.timeout(140_000),
  });
  const out = (await res.json().catch(() => ({}))) as { content?: { type: string; text?: string }[]; error?: { message?: string } };
  if (!res.ok) throw new Error(`Claude : ${out.error?.message ?? `erreur ${res.status}`}`);
  try {
    return (JSON.parse((out.content ?? []).filter((b) => b.type === "text").map((b) => b.text).join("")) as { slots: Slot[] }).slots;
  } catch {
    throw new Error("Horaire illisible.");
  }
}
