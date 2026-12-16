// Les onglets d'un business (après « Aperçu ») : chacun regroupe des pages sous des sous-onglets ; aucune page n'appartient à deux onglets.
// Le travail des agents (prospection, office) vit à part, dans Automatisations : ici, seulement les résultats.
import type { Business } from "@/lib/types";

export type AppIcon =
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

/** Les onglets d'un business, dans l'ordre ; Réglages est toujours le dernier. */
export function businessApps(business: Pick<Business, "modules" | "revenue_model">, opts: { hasApp: boolean; badges?: AppBadges }): BusinessApp[] {
  const has = (m: string) => business.modules.includes(m);
  const quotes = business.revenue_model !== "subscriptions";
  const agents = has("prospection");
  const apps: BusinessApp[] = [];
  const add = (a: Omit<BusinessApp, "href"> & { href?: string }) => apps.push({ ...a, href: a.href ?? a.tabs[0].href, badge: opts.badges?.[a.id] });

  if (opts.hasApp) add({ id: "inscriptions", label: "Inscriptions", tabs: [{ href: "/app", label: "Inscriptions" }] });

  // L'argent : abonnements seuls (Whop), devis seuls, ou les deux.
  // Sans module données (Golden Bulls), l'argent est déjà sur l'Aperçu.
  if (!has("data")) {
    /* rien de plus */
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
