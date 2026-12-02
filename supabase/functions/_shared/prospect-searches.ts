// Recherches Google Maps générées automatiquement : métiers du bâtiment × villes de Suisse romande (en français pour l'instant).

export type Lang = "fr" | "de" | "it";

const TRADES: Record<Lang, string[]> = {
  fr: [
    "menuisier", "menuiserie", "charpentier", "charpente", "ébéniste", "électricien", "entreprise d'électricité", "installateur sanitaire", "plombier",
    "chauffagiste", "installateur chauffage", "ventilation climatisation", "peintre en bâtiment", "plâtrier peintre", "carreleur", "maçon", "maçonnerie",
    "entreprise de construction", "entreprise générale", "entreprise de rénovation", "couvreur", "ferblantier", "étancheur", "façadier", "paysagiste",
    "jardinier paysagiste", "parqueteur", "poseur de sols", "vitrier", "serrurier", "constructeur métallique", "store et volets", "cuisiniste",
    "terrassement", "génie civil", "démolition", "échafaudage", "isolation", "poêlier fumiste", "nettoyage de chantier", "architecte",
  ],
  de: ["Schreinerei", "Zimmerei", "Elektroinstallationen", "Sanitär", "Heizungsinstallateur", "Malergeschäft", "Plattenleger", "Bauunternehmung", "Dachdecker", "Gartenbau", "Gipsergeschäft", "Spenglerei", "Renovationen", "Metallbau"],
  it: ["falegnameria", "elettricista", "impianti sanitari", "riscaldamento", "pittore edile", "piastrellista", "impresa edile", "giardiniere", "lattoniere", "ristrutturazioni"],
};

const CITIES: Record<Lang, string[]> = {
  fr: [
    "Lausanne", "Genève", "Sion", "Fribourg", "Neuchâtel", "Yverdon-les-Bains", "Montreux", "Vevey", "Martigny", "Monthey", "Sierre", "Bulle",
    "Delémont", "Porrentruy", "Nyon", "Morges", "Renens", "Carouge", "Meyrin", "Vernier", "Lancy", "Onex", "La Chaux-de-Fonds", "Le Locle",
    "Payerne", "Estavayer-le-Lac", "Aigle", "Bex", "Romont", "Châtel-Saint-Denis", "Gland", "Rolle", "Échallens", "Moudon", "Orbe", "Villars-sur-Glâne",
    "Conthey", "Fully", "Crans-Montana", "Bagnes", "Saint-Maurice", "Marly",
  ],
  de: ["Zürich", "Bern", "Basel", "Luzern", "St. Gallen", "Winterthur", "Aarau", "Zug", "Thun", "Biel", "Chur", "Olten", "Baden", "Schaffhausen", "Solothurn", "Frauenfeld"],
  it: ["Lugano", "Bellinzona", "Locarno", "Mendrisio", "Chiasso"],
};

/** Toutes les combinaisons métier × ville, mélangées pour couvrir vite toutes les régions et tous les métiers. */
export function defaultSearches(languages: Lang[] = ["fr"]) {
  const rows = languages.flatMap((language) => TRADES[language].flatMap((t) => CITIES[language].map((c) => ({ query: `${t} ${c}`, language }))));
  for (let i = rows.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [rows[i], rows[j]] = [rows[j], rows[i]];
  }
  return rows;
}

/** Recherches de Chloé : fiduciaires et bureaux comptables des villes romandes (en français). */
export function fiduciarySearches() {
  const rows = ["fiduciaire", "bureau comptable"].flatMap((t) => CITIES.fr.map((c) => ({ query: `${t} ${c}`, language: "fr" as Lang, segment: "fiduciaire" as const })));
  for (let i = rows.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [rows[i], rows[j]] = [rows[j], rows[i]];
  }
  return rows;
}
