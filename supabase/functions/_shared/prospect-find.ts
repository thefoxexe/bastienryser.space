// Agents « Chercheur » et « Analyste » : Google Maps (Places API, New), puis lecture du site de l'entreprise.

const PLACES = "https://places.googleapis.com/v1/places:searchText";
// Champs demandés (la facture suit le champ le plus cher : site et téléphone sont au palier Enterprise).
const FIELDS = [
  "places.id",
  "places.displayName",
  "places.formattedAddress",
  "places.addressComponents",
  "places.websiteUri",
  "places.nationalPhoneNumber",
  "places.rating",
  "places.userRatingCount",
  "places.primaryTypeDisplayName",
  "places.businessStatus",
  "nextPageToken",
].join(",");

export type Place = {
  placeId: string;
  name: string;
  category: string | null;
  address: string | null;
  city: string | null;
  website: string | null;
  phone: string | null;
  rating: number | null;
  reviews: number | null;
};

type RawPlace = {
  id: string;
  displayName?: { text?: string };
  formattedAddress?: string;
  addressComponents?: { longText?: string; types?: string[] }[];
  websiteUri?: string;
  nationalPhoneNumber?: string;
  rating?: number;
  userRatingCount?: number;
  primaryTypeDisplayName?: { text?: string };
  businessStatus?: string;
};

export class PlacesError extends Error {}

export async function placesTest(key: string) {
  await searchPlaces(key, "menuisier Lausanne", "fr", null, 1);
}

export async function searchPlaces(key: string, query: string, language: string, pageToken: string | null, pageSize = 20) {
  const res = await fetch(PLACES, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Goog-Api-Key": key, "X-Goog-FieldMask": FIELDS },
    body: JSON.stringify({ textQuery: query, languageCode: language, regionCode: "CH", pageSize, ...(pageToken ? { pageToken } : {}) }),
    signal: AbortSignal.timeout(20_000),
  });
  const body = (await res.json().catch(() => ({}))) as { places?: RawPlace[]; nextPageToken?: string; error?: { message?: string; status?: string } };
  if (!res.ok) {
    const msg = body.error?.message ?? `erreur ${res.status}`;
    if (res.status === 403 || res.status === 400) throw new PlacesError(`Google Maps refuse la clé : ${msg}`);
    throw new PlacesError(`Google Maps : ${msg}`);
  }
  const places: Place[] = (body.places ?? [])
    .filter((p) => p.businessStatus !== "CLOSED_PERMANENTLY")
    .map((p) => ({
      placeId: p.id,
      name: p.displayName?.text ?? "Entreprise",
      category: p.primaryTypeDisplayName?.text ?? null,
      address: p.formattedAddress ?? null,
      city: p.addressComponents?.find((c) => c.types?.includes("locality"))?.longText ?? null,
      website: p.websiteUri ?? null,
      phone: p.nationalPhoneNumber ?? null,
      rating: p.rating ?? null,
      reviews: p.userRatingCount ?? null,
    }));
  return { places, nextPageToken: body.nextPageToken ?? null };
}

/** Domaine sans www, pour ne jamais contacter deux fois la même entreprise. */
export function domainOf(url: string | null): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
}

// Sites de plateformes : l'e-mail trouvé n'appartiendrait pas à l'entreprise.
const PLATFORM = /(facebook|instagram|linkedin|google|local\.ch|search\.ch|yelp|wix\.com|jimdo|houzz|renovero|ofri|tutti|anibis)\./i;
const EMAIL = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,24}/gi;
const BAD_EMAIL = /(\.(png|jpe?g|gif|svg|webp)$|^(no-?reply|noreply|donotreply|example|test|sentry|wordpress|webmaster)@|@(example|sentry|wixpress|sentry-next|domain)\.)/i;
const CONTACT_LINK = /href=["']([^"']*(contact|kontakt|impressum|contatti|contatto|mentions|imprint|about|a-propos|ueber-uns)[^"']*)["']/gi;

async function fetchPage(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; CantiaBot/1.0)", Accept: "text/html" },
      redirect: "follow",
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok || !(res.headers.get("content-type") ?? "").includes("text/html")) return null;
    const text = await res.text();
    return text.slice(0, 250_000);
  } catch {
    return null;
  }
}

/** Texte lisible d'une page HTML (scripts, styles et balises retirés). */
export function pageText(html: string) {
  return html
    .replace(/<(script|style|noscript|svg)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>|<\/(p|div|li|h\d|tr)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim();
}

function emailsIn(html: string): string[] {
  // Adresses masquées en entités HTML (&#105;nfo&#064;…) : décodées avant la recherche.
  // Images et polices intégrées (base64) et longs blocs sans espace : retirés d'abord, en une passe linéaire.
  // Sans ça, la recherche d'adresses repart de chaque caractère de ces blocs et la fonction dépasse son temps de calcul.
  const decoded = html
    .replace(/data:[a-z0-9.+\/-]+;base64,[a-z0-9+\/=]*/gi, " ")
    .replace(/[a-z0-9._%+\/=-]{300,}/gi, " ")
    .replace(/\s+/g, " ")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/ ?(&#64;|&#x40;|\[at\]|\(at\)|\{at\}) ?/gi, "@")
    .replace(/ ?(\[dot\]|\(dot\)|\{dot\}) ?/gi, ".")
    .replace(/%40/g, "@");
  const found = new Set<string>();
  for (const m of decoded.matchAll(/mailto:([^"'?>\s]+)/gi)) found.add(decodeURIComponent(m[1]).toLowerCase());
  for (const m of decoded.matchAll(EMAIL)) found.add(m[0].toLowerCase());
  return [...found].filter((e) => !BAD_EMAIL.test(e) && e.length <= 120);
}

/** Meilleure adresse : celle du domaine du site, en préférant info@, contact@, office@… */
function bestEmail(emails: string[], domain: string | null): string | null {
  if (!emails.length) return null;
  const own = domain ? emails.filter((e) => e.endsWith(`@${domain}`) || e.split("@")[1]?.endsWith(`.${domain}`)) : [];
  const pool = own.length ? own : emails;
  const generic = pool.find((e) => /^(info|contact|office|kontakt|mail|hello|bonjour|admin|bureau|buero|ufficio)@/.test(e));
  return generic ?? pool[0];
}

export type SiteInfo = { email: string | null; text: string; pages: number };

/** Lit l'accueil du site puis jusqu'à deux pages de contact ou mentions légales. */
export async function readSite(website: string): Promise<SiteInfo> {
  const domain = domainOf(website);
  if (!domain || PLATFORM.test(domain + ".")) return { email: null, text: "", pages: 0 };
  const home = await fetchPage(website);
  if (!home) return { email: null, text: "", pages: 0 };
  let emails = emailsIn(home);
  const texts = [pageText(home).slice(0, 5000)];
  let pages = 1;

  const links = new Set<string>();
  for (const m of home.matchAll(CONTACT_LINK)) {
    try {
      const u = new URL(m[1], website);
      if (domainOf(u.href) === domain) links.add(u.href.split("#")[0]);
    } catch {
      // lien invalide
    }
  }
  for (const link of [...links].slice(0, 2)) {
    const html = await fetchPage(link);
    if (!html) continue;
    pages++;
    emails = emails.concat(emailsIn(html));
    texts.push(pageText(html).slice(0, 2000));
  }
  return { email: bestEmail([...new Set(emails)], domain), text: texts.join("\n---\n").slice(0, 8000), pages };
}

// Grands groupes du bâtiment et chaînes suisses : jamais une cible (Cantia vise les petites entreprises).
const BIG_NAMES = /\b(implenia|losinger|marazzi|induni|karl steiner|steiner ag|hrs real estate|frutiger|batigroup|walo|marti ag|strabag|porr|eiffage|vinci|bouygues|colas|hornbach|jumbo|bauhaus|coop|migros|landi|ikea|sanitas troesch|richner|debrunner|würth|wurth|hilti|swisscom|post|cff|sbb|kpmg|pwc|pricewaterhouse\w*|deloitte|ernst & young|bdo|grant thornton|mazars|forvis|baker tilly|ubs|raiffeisen|banque cantonale)\b/i;

/**
 * Entreprise trop grande pour Cantia (petites PME et entreprises familiales, moins de ~50 personnes) :
 * repérée sans IA par son nom, son nombre d'avis Google, ou ce que dit son site (effectif, succursales, groupe).
 * Renvoie la raison, ou null.
 */
export function tooLarge(p: { name: string; reviews: number | null; siteText?: string | null }): string | null {
  if (BIG_NAMES.test(p.name)) return "grand groupe ou chaîne";
  if ((p.reviews ?? 0) >= 500) return `${p.reviews} avis Google (enseigne trop grande)`;
  const text = (p.siteText ?? "").slice(0, 8000);
  for (const m of text.matchAll(/(\d[\d'’ .]{0,6}\d|\d+)\s*(?:\+\s*)?(collaborat|employ|salari|personnes|mitarbeit|dipendent|professionnels)/gi)) {
    const n = Number(m[1].replace(/[^\d]/g, ""));
    if (n >= 60 && n < 1_000_000) return `${n} ${m[2].toLowerCase()}… sur son site`;
  }
  if (/(filiales|succursales dans|nos \d+ (agences|succursales|sites)|leader (suisse|européen|mondial)|groupe international|multinationale|coté en bourse|cotée en bourse|holding)/i.test(text)) return "groupe avec plusieurs sites";
  return null;
}
