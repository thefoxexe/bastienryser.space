import type { LucideIcon } from "lucide-react";
import { Activity, Crosshair, FolderKanban, Megaphone, Radar } from "lucide-react";

export type ModuleTab = { href: string; label: string };

export type ModuleDefinition = {
  id: string;
  label: string;
  description: string;
  icon: LucideIcon;
  /** Chemin relatif à /b/[slug]. */
  basePath: string;
  tabs: ModuleTab[];
};

// Pour ajouter un module : le déclarer ici, créer ses tables (avec RLS is_admin())
// et ses pages sous src/app/(panel)/b/[slug]/<basePath>.
export const MODULES: ModuleDefinition[] = [
  {
    id: "social",
    label: "Réseaux sociaux",
    description: "Publier sur tous les réseaux en une fois et suivre les résultats.",
    icon: Megaphone,
    basePath: "reseaux",
    tabs: [
      { href: "", label: "Composer" },
      { href: "/calendrier", label: "Calendrier" },
      { href: "/historique", label: "Historique" },
      { href: "/comptes", label: "Comptes connectés" },
    ],
  },
  {
    id: "data",
    label: "Données",
    description: "Disponibilité des sites, visiteurs, finances et mots-clés, à partir des vraies sources.",
    icon: Activity,
    basePath: "donnees",
    tabs: [
      { href: "", label: "Vue d'ensemble" },
      { href: "/finances", label: "Finances" },
      { href: "/visites", label: "Visites" },
      { href: "/recherche", label: "Recherche" },
      { href: "/mots-cles", label: "Mots-clés" },
      { href: "/jalons", label: "Jalons" },
      { href: "/sites", label: "Sites web" },
      { href: "/connecteurs", label: "Connecteurs" },
    ],
  },
  {
    id: "projects",
    label: "Projets",
    description: "Projets internes avec leurs tâches, échéances, pièces jointes et factures liées.",
    icon: FolderKanban,
    basePath: "projets",
    tabs: [{ href: "", label: "Projets" }],
  },
  {
    id: "veille",
    label: "Veille",
    description: "Comptes TikTok surveillés : chaque nouvelle vidéo retranscrite, expliquée et envoyée sur Telegram.",
    icon: Radar,
    basePath: "veille",
    tabs: [{ href: "", label: "Veille" }],
  },
  {
    id: "prospection",
    label: "Prospection",
    description: "Agents qui trouvent des entreprises sur Google Maps, lisent leur site, écrivent un e-mail personnalisé avec relances et trient les réponses.",
    icon: Crosshair,
    basePath: "prospection",
    tabs: [
      { href: "", label: "Pipeline" },
      { href: "/boite", label: "Boîte mail" },
      { href: "/a-appeler", label: "À appeler" },
      { href: "/recherches", label: "Recherches" },
      { href: "/reglages", label: "Réglages" },
    ],
  },
];

export function modulesFor(enabled: string[]) {
  return MODULES.filter((m) => enabled.includes(m.id));
}
