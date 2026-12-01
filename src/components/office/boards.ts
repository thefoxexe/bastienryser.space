// Contenu des tableaux muraux du bureau 3D (fonctions pures, utilisées côté serveur et dans le navigateur).
import type { OfficeStats } from "@/lib/office";
import type { BoardData } from "./engine";

const n = (v: number | null | undefined) => (v === null || v === undefined ? "—" : Math.round(v).toLocaleString("fr-CH"));
export const chf = (v: number | null | undefined) => (v === null || v === undefined ? "—" : `CHF ${Math.round(v).toLocaleString("fr-CH")}`);

export function prospectionBoard(s: OfficeStats): BoardData {
  return {
    id: "prospection",
    title: "Prospection · 30 jours",
    kpis: [
      { label: "Contactées", value: n(s.contacted30) },
      { label: "Réponses", value: n(s.replies30) },
      { label: "Intéressées (en cours)", value: n(s.interested) },
      { label: "Trouvées", value: n(s.found30) },
    ],
    bars: [
      { label: "Trouvées", value: s.found30 },
      { label: "Avec e-mail", value: s.emails30 },
      { label: "Contactées", value: s.contacted30 },
      { label: "Réponses", value: s.replies30 },
      { label: "Intéressées (en cours)", value: s.interested },
    ],
  };
}

export type WallStats = {
  social: { posts: number; reach: number | null; interactions: number | null; followers: number | null };
  search: { clicks: number | null; impressions: number | null; visits: number | null; spark: number[] };
};

export function wallBoards(w: WallStats, office: OfficeStats): BoardData[] {
  return [
    prospectionBoard(office),
    {
      id: "reseaux",
      title: "Posts · 30 jours",
      kpis: [
        { label: "Posts publiés", value: n(w.social.posts) },
        { label: "Portée", value: n(w.social.reach) },
        { label: "Interactions", value: n(w.social.interactions) },
        { label: "Abonnés", value: n(w.social.followers) },
      ],
    },
    {
      id: "web",
      title: "Recherches Google · 30 jours",
      kpis: [
        { label: "Clics", value: n(w.search.clicks) },
        { label: "Impressions", value: n(w.search.impressions) },
        { label: "Visites des sites", value: n(w.search.visits) },
      ],
      spark: w.search.spark,
    },
  ];
}
