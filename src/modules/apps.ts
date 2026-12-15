// Les « apps » d'un business : une icône sur sa page d'accueil, un écran dédié derrière.
// Chaque app regroupe des pages existantes sous des onglets ; aucune page n'appartient à deux apps.
import type { Business } from "@/lib/types";

export type AppIcon =
  | "prospection"
  | "equipe"
  | "bureau"
  | "inscriptions"
  | "argent"
  | "devis"
  | "trafic"
  | "reseaux"
  | "taches"
  | "projets"
  | "veille"
  | "reglages";

export type BusinessApp = {
  id: AppIcon;
  label: string;
  /** Lien de l'icône (premier onglet), relatif à /b/[slug]. */
  href: string;
  /** Onglets de l'écran, relatifs à /b/[slug]. Un seul onglet : pas de barre d'onglets. */
  tabs: { href: string; label: string }[];
  /** Pastille : ce qui attend une action dans cette app. */
  badge?: number;
};

export type AppBadges = Partial<Record<AppIcon, number>>;

/** Les apps d'un business, dans l'ordre de la grille ; Réglages est toujours la dernière (icône discrète). */
export function businessApps(business: Pick<Business, "modules" | "revenue_model">, opts: { hasApp: boolean; badges?: AppBadges }): BusinessApp[] {
  const has = (m: string) => business.modules.includes(m);
  const quotes = business.revenue_model !== "subscriptions";
  const agents = has("prospection");
  const apps: BusinessApp[] = [];
  const add = (a: Omit<BusinessApp, "href"> & { href?: string }) => apps.push({ ...a, href: a.href ?? a.tabs[0].href, badge: opts.badges?.[a.id] });

  if (agents) {
    add({
      id: "prospection",
      label: "Prospection",
      tabs: [
        { href: "/prospection", label: "À valider" },
        { href: "/prospection/suivi", label: "En cours" },
        { href: "/prospection/a-appeler", label: "À appeler" },
        { href: "/prospection/boite", label: "Boîte mail" },
        { href: "/prospection/recherches", label: "Recherches" },
        { href: "/prospection/reglages", label: "Réglages" },
      ],
    });
    add({ id: "equipe", label: "Équipe", tabs: [{ href: "/equipe", label: "Équipe" }] });
    add({ id: "bureau", label: "Bureau", tabs: [{ href: "/bureau", label: "Bureau" }] });
  }
  if (opts.hasApp) add({ id: "inscriptions", label: "Inscriptions", tabs: [{ href: "/app", label: "Inscriptions" }] });

  // L'argent : abonnements seuls (Whop), devis seuls, ou les deux.
  if (!has("data")) {
    if (!quotes) add({ id: "argent", label: "Argent", tabs: [{ href: "/argent", label: "Argent" }] });
  } else if (business.revenue_model === "quotes") {
    add({
      id: "devis",
      label: "Devis",
      tabs: [
        { href: "/encaissements", label: "Encaissements" },
        { href: "/donnees/finances", label: "Finances" },
      ],
    });
  } else {
    add({
      id: "argent",
      label: "Argent",
      tabs: [{ href: "/donnees/finances", label: "Finances" }, ...(quotes ? [{ href: "/encaissements", label: "Encaissements" }] : [])],
    });
  }

  if (has("data")) {
    add({
      id: "trafic",
      label: "Trafic",
      tabs: [
        { href: "/donnees", label: "Vue d'ensemble" },
        { href: "/donnees/visites", label: "Visites" },
        { href: "/donnees/recherche", label: "Google" },
        { href: "/donnees/mots-cles", label: "Mots-clés" },
        { href: "/monde", label: "Carte" },
        { href: "/donnees/jalons", label: "Jalons" },
        { href: "/donnees/sites", label: "Sites web" },
      ],
    });
  }
  if (has("social")) {
    add({
      id: "reseaux",
      label: "Réseaux",
      tabs: [
        { href: "/reseaux", label: "Composer" },
        { href: "/reseaux/calendrier", label: "Calendrier" },
        { href: "/reseaux/historique", label: "Historique" },
        { href: "/reseaux/comptes", label: "Comptes" },
      ],
    });
  }
  if (has("projects")) {
    // Avec une équipe d'agents (Cantia), les projets ne sont que des listes : on parle de tâches.
    if (agents) add({ id: "taches", label: "Tâches", tabs: [{ href: "/taches", label: "Tâches" }] });
    else add({ id: "projets", label: "Projets", tabs: [{ href: "/projets", label: "Projets" }] });
  }
  if (has("veille")) add({ id: "veille", label: "Veille", tabs: [{ href: "/veille", label: "Veille" }] });

  add({
    id: "reglages",
    label: "Réglages",
    tabs: [{ href: "/reglages", label: "Infos" }, ...(has("data") || !quotes ? [{ href: "/donnees/connecteurs", label: "Connexions" }] : [])],
  });
  return apps;
}

/** L'app (et l'onglet) d'une adresse sous /b/[slug] : l'onglet dont le chemin correspond le plus longuement. */
export function appOf(apps: BusinessApp[], rest: string) {
  let best: { app: BusinessApp; tab: string; len: number } | null = null;
  for (const app of apps) {
    for (const t of app.tabs) {
      if ((rest === t.href || rest.startsWith(t.href + "/")) && (!best || t.href.length > best.len)) best = { app, tab: t.href, len: t.href.length };
    }
  }
  // Pages sans onglet propre (fiche d'un post, d'un projet, d'un prospect) : l'app de leur dossier.
  if (!best) {
    if (rest.startsWith("/projets")) best = { app: apps.find((a) => a.id === "projets" || a.id === "taches")!, tab: "", len: 0 };
  }
  return best && best.app ? { app: best.app, tab: best.tab } : null;
}
