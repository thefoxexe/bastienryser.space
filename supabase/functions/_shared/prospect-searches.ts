// Recherches Google Maps générées automatiquement : métiers du bâtiment × villes, dans la langue de la région.

export type Lang = "fr" | "de" | "it";

const TRADES: Record<Lang, string[]> = {
  fr: ["menuisier", "charpentier", "électricien", "installateur sanitaire", "chauffagiste", "peintre en bâtiment", "carreleur", "maçonnerie", "couvreur", "paysagiste", "plâtrier peintre", "ferblantier", "entreprise de construction", "entreprise de rénovation"],
  de: ["Schreinerei", "Zimmerei", "Elektroinstallationen", "Sanitär", "Heizungsinstallateur", "Malergeschäft", "Plattenleger", "Bauunternehmung", "Dachdecker", "Gartenbau", "Gipsergeschäft", "Spenglerei", "Renovationen", "Metallbau"],
  it: ["falegnameria", "elettricista", "impianti sanitari", "riscaldamento", "pittore edile", "piastrellista", "impresa edile", "giardiniere", "lattoniere", "ristrutturazioni"],
};

const CITIES: Record<Lang, string[]> = {
  fr: ["Lausanne", "Genève", "Sion", "Fribourg", "Neuchâtel", "Yverdon-les-Bains", "Montreux", "Martigny", "Bulle", "Delémont", "Nyon", "Morges", "Monthey", "La Chaux-de-Fonds", "Vevey", "Sierre"],
  de: ["Zürich", "Bern", "Basel", "Luzern", "St. Gallen", "Winterthur", "Aarau", "Zug", "Thun", "Biel", "Chur", "Olten", "Baden", "Schaffhausen", "Solothurn", "Frauenfeld"],
  it: ["Lugano", "Bellinzona", "Locarno", "Mendrisio", "Chiasso"],
};

/** Toutes les combinaisons métier × ville, mélangées pour couvrir vite toutes les régions et tous les métiers. */
export function defaultSearches(languages: Lang[] = ["fr", "de", "it"]) {
  const rows = languages.flatMap((language) => TRADES[language].flatMap((t) => CITIES[language].map((c) => ({ query: `${t} ${c}`, language }))));
  for (let i = rows.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [rows[i], rows[j]] = [rows[j], rows[i]];
  }
  return rows;
}
