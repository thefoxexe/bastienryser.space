// Agents « Commercial » et « Tri des réponses » : Claude rédige la séquence et classe les réponses reçues.

const MODEL = "claude-sonnet-5-5";

async function claudeJson<T>(system: string, user: string, schema: Record<string, unknown>, maxTokens = 2000, think = false): Promise<T> {
  const key = Deno.env.get("ANTHROPIC_API_KEY");
  if (!key) throw new Error("ANTHROPIC_API_KEY absente des secrets Supabase.");
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: maxTokens,
      // Réflexion réglable par agent depuis la page Équipe (coupée par défaut : facturée, rarement utile ici).
      // Les consignes et la fiche produit, identiques d'un appel à l'autre, sont mises en cache (lues ~10× moins cher).
      thinking: think ? { type: "adaptive" } : { type: "between_tools" },
      system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
      output_config: { effort: "low", format: { type: "json_schema", schema } },
      messages: [{ role: "user", content: user }],
    }),
    signal: AbortSignal.timeout(90_000),
  });
  const data = (await res.json().catch(() => ({}))) as { content?: { type: string; text?: string }[]; error?: { message?: string }; stop_reason?: string };
  if (!res.ok) throw new Error(`Claude : ${data.error?.message ?? `erreur ${res.status}`}`);
  if (data.stop_reason === "refusal") throw new Error("Claude a refusé de rédiger ce message.");
  const text = (data.content ?? []).filter((b) => b.type === "text").map((b) => b.text).join("");
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error("Réponse de Claude illisible.");
  }
}

const LANG = { fr: "français (Suisse romande, vouvoiement)", de: "allemand de Suisse (Hochdeutsch, « Sie », orthographe suisse avec ss)", it: "italien (Suisse italienne, « Lei »)" } as const;

export type Draft = {
  pertinent: boolean;
  score: number;
  resume: string;
  angle: string;
  emails: { subject: string; body: string }[];
};

const TARGET_TRADES =
  "false si l'entreprise n'est clairement pas une cible : pas du bâtiment, plus de ~50 personnes, groupe, chaîne, franchise, plusieurs succursales, plateforme, commerce de détail, collectivité.";
const TARGET_FIDUCIARY = "false si ce n'est pas une fiduciaire ou un bureau comptable indépendant, ou si c'est un grand réseau ou cabinet international, une banque, une assurance ou une régie.";

const draftSchema = (followups: number, target = TARGET_TRADES) => ({
  type: "object",
  additionalProperties: false,
  required: ["pertinent", "score", "resume", "angle", "emails"],
  properties: {
    pertinent: { type: "boolean", description: target },
    score: { type: "integer", description: "Pertinence de 0 à 100." },
    resume: { type: "string", description: "Ce que fait l'entreprise, en une phrase, d'après son site." },
    angle: { type: "string", description: "Le point précis de leur façon de travailler sur lequel le message s'appuie." },
    emails: {
      type: "array",
      description: followups ? `Exactement ${followups + 1} messages : le premier e-mail, puis ${followups === 1 ? "une relance courte" : `${followups} relances courtes`}.` : "Exactement 1 message : le premier e-mail.",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["subject", "body"],
        properties: { subject: { type: "string" }, body: { type: "string" } },
      },
    },
  },
});

export async function draftSequence(input: {
  language: "fr" | "de" | "it";
  pitch: string;
  knowledge: string;
  signature: string;
  senderName: string;
  /** Site de l'entreprise qui écrit (ex. https://cantia.ch) : un lien dans chaque e-mail pour rendre curieux. */
  ourSite?: string | null;
  /** Démo en ligne (ex. https://demo.cantia.ch) : là où le prospect voit tout et s'inscrit seul. */
  demoUrl?: string | null;
  company: { name: string; category: string | null; city: string | null; rating: number | null; reviews: number | null; website: string | null };
  siteText: string;
  followups: number;
  /** Réflexion avant d'écrire (réglage de Salma dans la page Équipe). */
  think?: boolean;
}): Promise<Draft> {
  const system = [
    `Tu es le commercial d'une petite entreprise suisse. Tu écris en ${LANG[input.language]}.`,
    `Tu rédiges un premier e-mail de prise de contact à une entreprise précise${input.followups ? `, puis ${input.followups === 1 ? "une relance" : `${input.followups} relances`}` : ""}, comme une vraie personne qui a regardé leur site.`,
    "Ce que tu proposes (en ses mots) :",
    input.pitch.trim() || "(non précisé)",
    "",
    input.knowledge.trim() ? `Fiche complète du produit (seule source autorisée pour les fonctionnalités, prix et offres) :\n${input.knowledge.trim().slice(0, 9000)}\n` : "",
    "Choisis dans la fiche les 1 ou 2 éléments qui répondent le mieux à ce que fait cette entreprise (son métier, sa taille, ce qu'on voit sur son site) ; ne récite pas toute la fiche.",
    "",
    "Règles strictes :",
    "- Personnel et précis : une phrase qui montre que tu connais leur entreprise (métier, ville, un détail réel tiré de leur site). Jamais de flatterie creuse.",
    "- N'invente rien : aucun fait, chiffre, client ou résultat qui n'est ni dans leur site ni dans la proposition. Pas de faux prénom de destinataire.",
    "- Très court et simple : 40 à 70 mots pour le premier e-mail, 25 à 45 pour une relance. 3 ou 4 phrases, pas plus. Texte brut, pas de liste à puces, pas de gras, pas d'emoji.",
    "- Structure du premier e-mail : une phrase personnelle sur leur entreprise, une phrase sur ce que le logiciel leur éviterait concrètement, puis une invitation à essayer par eux-mêmes.",
    input.demoUrl
      ? `- Le lien à mettre, en clair, dans chaque message (premier e-mail et relances) : ${input.demoUrl} (la démo en ligne, où l'on voit tout le logiciel). Le but : qu'ils cliquent, regardent et s'inscrivent seuls. Aucun autre lien${input.ourSite ? `, sauf ${input.ourSite} si c'est vraiment utile` : ""}.`
      : input.ourSite
        ? `- Mets le lien ${input.ourSite} en clair dans chaque message, pour qu'ils aillent voir et s'inscrivent seuls. Aucun autre lien.`
        : "- Aucun lien.",
    "- Interdit : proposer de montrer, de faire une démonstration, un appel, une visio, un rendez-vous ou « 10 minutes ». Personne ne leur présente le logiciel : ils l'essaient eux-mêmes en ligne.",
    "- Appel à l'action léger, sous forme de question courte : aller voir la démo, puis s'inscrire (avec l'offre de la fiche produit s'il y en a une). Ils peuvent aussi simplement répondre à l'e-mail s'ils ont une question.",
    "- Objet court (3 à 7 mots), naturel, sans majuscules partout ni point d'exclamation, pas trompeur (pas de « Re: »).",
    "- Relance : se rattache au premier message sans le répéter, apporte un angle ou un bénéfice différent ; la dernière est polie et donne une porte de sortie.",
    "- Ne signe pas : aucun nom, aucun prénom, aucun nom d'entreprise ni adresse de site en bas. La signature de l'équipe et le lien de désinscription sont ajoutés automatiquement.",
    "- Formule d'appel neutre (« Bonjour, ») et termine par une formule de politesse courte seule (ex. « Belle journée, » ou « Bien à vous, »), sans rien après.",
    "- Cible : uniquement des petites entreprises, souvent familiales (artisans, PME de 1 à 50 personnes environ). Une entreprise de plus de 50 personnes, un groupe, une chaîne, une franchise, une enseigne avec plusieurs succursales ou une collectivité n'est pas une cible.",
    "- Si l'entreprise n'est clairement pas une cible, mets pertinent à false (rédige quand même les messages).",
  ].join("\n");
  const c = input.company;
  const user = [
    `Entreprise : ${c.name}`,
    `Catégorie Google Maps : ${c.category ?? "?"}`,
    `Ville : ${c.city ?? "?"}`,
    `Note Google : ${c.rating ?? "?"} (${c.reviews ?? 0} avis)`,
    `Site : ${c.website ?? "?"}`,
    "",
    "Contenu de leur site (extrait) :",
    input.siteText.slice(0, 7000) || "(site illisible)",
  ].join("\n");
  const draft = await claudeJson<Draft>(system, user, draftSchema(input.followups), input.think ? 8000 : 2500, input.think);
  draft.emails = (draft.emails ?? []).slice(0, input.followups + 1).map((e) => ({ subject: e.subject.trim().slice(0, 150), body: e.body.trim() }));
  if (!draft.emails.length) throw new Error("Claude n'a rédigé aucun message.");
  draft.score = Math.max(0, Math.min(100, Math.round(draft.score)));
  return draft;
}

/**
 * Chloé : e-mail à une fiduciaire, en partenaire et non en vendeur. Cantia Accounting est gratuit pour elle ;
 * on l'invite à l'essayer, à dire ce dont elle a besoin, et on lui explique ce qu'elle gagne à y amener ses clients.
 */
export async function draftPartnerSequence(input: {
  knowledge: string;
  url: string;
  company: { name: string; category: string | null; city: string | null; rating: number | null; reviews: number | null; website: string | null };
  siteText: string;
  followups: number;
  think?: boolean;
}): Promise<Draft> {
  const system = [
    "Tu t'occupes des partenariats avec les fiduciaires pour Cantia, un logiciel de gestion suisse pour les PME (surtout les métiers du bâtiment). Tu écris en français (Suisse romande, vouvoiement).",
    `Tu rédiges un premier e-mail à une fiduciaire précise${input.followups ? `, puis ${input.followups === 1 ? "une relance" : `${input.followups} relances`}` : ""}, comme une vraie personne qui a regardé son site.`,
    "",
    `Fiche de Cantia Accounting (contexte : seule source autorisée sur ce que fait l'outil, ne la récite pas) :\n${input.knowledge.trim().slice(0, 9000) || "(vide)"}`,
    "",
    "Ce que le message doit faire passer, simplement, comme on en parlerait entre collègues :",
    "- On a développé un outil pour les fiduciaires, gratuit pour elles, et on aimerait qu'elles le testent.",
    "- Leur avis nous intéresse vraiment : ce qui leur manque, ce qui les embête au quotidien avec leurs clients. On veut le construire avec elles.",
    "",
    "Règles strictes :",
    "- Ton informel et humain, comme un message écrit à la main à un confrère : simple, direct, un peu décontracté tout en restant poli (vouvoiement). Surtout pas commercial : pas d'argumentaire, pas de liste d'avantages, pas de formules marketing (« solution », « optimiser », « booster », « n'hésitez pas »).",
    "- Ne parle pas d'argent : pas de commission, pas de pourcentage, pas de programme partenaire, pas de prix. Si elles sont intéressées, on en parlera après. Une seule chose à retenir : c'est gratuit pour elles.",
    "- Une phrase personnelle qui montre que tu as regardé leur bureau (ville, spécialités, un détail réel de leur site). Pas de flatterie.",
    "- N'invente rien : aucun fait, chiffre ou client qui n'est ni dans la fiche ni sur leur site. Pas de faux prénom de destinataire.",
    "- Court : 40 à 80 mots pour le premier e-mail, 20 à 45 pour une relance. Texte brut, pas de liste, pas de gras, pas d'emoji.",
    `- Le lien à mettre, en clair, dans chaque message : ${input.url}. Aucun autre lien, jamais le lien de la démo.`,
    "- Fin ouverte et légère : jeter un œil si ça leur dit, ou simplement répondre pour dire ce qu'elles en pensent ou ce dont elles auraient besoin. Pas de rendez-vous, pas d'appel, pas de « 10 minutes ».",
    "- Objet court (2 à 6 mots), simple, comme entre collègues, sans point d'exclamation ni « Re: ».",
    "- Relance : courte, naturelle, sans répéter le premier message (par exemple une seule chose concrète de l'outil, comme les pièces que leurs clients envoient directement) ; la dernière est polie et donne une porte de sortie.",
    "- Ne signe pas : aucun nom, aucune adresse en bas. La signature de l'équipe et le lien de désinscription sont ajoutés automatiquement.",
    "- « Bonjour, » au début, et une formule de politesse courte seule à la fin (ex. « Belle journée, »).",
    "- Cible : petites et moyennes fiduciaires indépendantes (bureaux de 1 à 50 personnes environ). Pas une cible : un grand réseau ou cabinet international (Big Four, BDO, etc.), une banque, une assurance, une régie immobilière, ou une entreprise qui n'est pas une fiduciaire ou un bureau comptable. Dans ce cas, pertinent = false (rédige quand même).",
  ].join("\n");
  const c = input.company;
  const user = [
    `Fiduciaire : ${c.name}`,
    `Catégorie Google Maps : ${c.category ?? "?"}`,
    `Ville : ${c.city ?? "?"}`,
    `Note Google : ${c.rating ?? "?"} (${c.reviews ?? 0} avis)`,
    `Site : ${c.website ?? "?"}`,
    "",
    "Contenu de leur site (extrait) :",
    input.siteText.slice(0, 7000) || "(site illisible)",
  ].join("\n");
  const draft = await claudeJson<Draft>(system, user, draftSchema(input.followups, TARGET_FIDUCIARY), input.think ? 8000 : 2500, input.think);
  draft.emails = (draft.emails ?? []).slice(0, input.followups + 1).map((e) => ({ subject: e.subject.trim().slice(0, 150), body: e.body.trim() }));
  if (!draft.emails.length) throw new Error("Claude n'a rédigé aucun message.");
  draft.score = Math.max(0, Math.min(100, Math.round(draft.score)));
  return draft;
}

export type ReplyLabel = "interested" | "not_now" | "not_interested" | "stop" | "auto_reply" | "other";

const REPLY_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["label", "resume", "suggestion"],
  properties: {
    label: {
      type: "string",
      enum: ["interested", "not_now", "not_interested", "stop", "auto_reply", "other"],
      description:
        "interested : veut en savoir plus, un rendez-vous, un essai, pose une question d'achat. not_now : pas le moment, recontacter plus tard. not_interested : non merci. stop : demande de ne plus être contacté, se plaint, menace. auto_reply : absence, accusé automatique. other : autre.",
    },
    resume: { type: "string", description: "Ce que dit la réponse, en une phrase en français." },
    suggestion: { type: "string", description: "Proposition de réponse courte, dans la langue du message reçu (vide pour stop et auto_reply)." },
  },
};

/** Réponse automatique évidente (absence, accusé de réception) : reconnue sans IA. */
export function obviousAutoReply(subject: string, text: string) {
  // Objet typique des messageries (« Réponse automatique », « Absence du bureau », « Out of office »…) : sans ambiguïté.
  if (/(réponse automatique|r[ée]ponse auto|absence du bureau|absent du bureau|out of office|automatic reply|auto-?reply|abwesenheit|accusé de réception)/i.test(subject)) return true;
  return /(ceci est une réponse automatique|this is an automatic reply|réponse générée automatiquement)/i.test(text.slice(0, 400));
}

export async function classifyReply(input: { sent: string; reply: string; pitch: string; think?: boolean }) {
  const system = [
    "Tu tries les réponses à des e-mails de prospection d'une petite entreprise suisse.",
    "Classe la réponse, résume-la en français, et propose une réponse courte et naturelle si elle mérite une suite.",
    "Dans le doute entre not_interested et stop, choisis stop. Une demande de retrait de liste, même polie, est stop.",
    `Ce que propose l'entreprise : ${input.pitch.slice(0, 1500)}`,
  ].join("\n");
  const user = `Message envoyé :\n${input.sent.slice(0, 3000)}\n\nRéponse reçue :\n${input.reply.slice(0, 6000)}`;
  return claudeJson<{ label: ReplyLabel; resume: string; suggestion: string }>(system, user, REPLY_SCHEMA, input.think ? 6000 : 1200, input.think);
}
