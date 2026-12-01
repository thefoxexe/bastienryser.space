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
      { label: "Intéressées", value: n(s.interested) },
      { label: "Trouvées", value: n(s.found30) },
    ],
    bars: [
      { label: "Trouvées", value: s.found30 },
      { label: "Avec e-mail", value: s.emails30 },
      { label: "Contactées", value: s.contacted30 },
      { label: "Réponses", value: s.replies30 },
      { label: "Intéressées", value: s.interested },
    ],
  };
}

export type WallStats = {
  social: { posts: number; reach: number | null; interactions: number | null; followers: number | null };
  web: { visits: number | null; clicks: number | null; sitesUp: number; sites: number; spark: number[] };
  money: { year: number; lastMonth: number; best: number | null; avg12: number | null; monthly: number[] };
};

export function wallBoards(w: WallStats, office: OfficeStats): BoardData[] {
  return [
    prospectionBoard(office),
    {
      id: "reseaux",
      title: "Réseaux sociaux · 30 jours",
      kpis: [
        { label: "Posts publiés", value: n(w.social.posts) },
        { label: "Portée", value: n(w.social.reach) },
        { label: "Interactions", value: n(w.social.interactions) },
        { label: "Abonnés", value: n(w.social.followers) },
      ],
    },
    {
      id: "web",
      title: "Sites et Google · 30 jours",
      kpis: [
        { label: "Visites", value: n(w.web.visits) },
        { label: "Clics Google", value: n(w.web.clicks) },
        { label: "Sites en ligne", value: `${w.web.sitesUp}/${w.web.sites}` },
      ],
      spark: w.web.spark,
    },
    {
      id: "finances",
      title: "Finances",
      kpis: [
        { label: "Cette année", value: chf(w.money.year) },
        { label: "Mois dernier", value: chf(w.money.lastMonth) },
        { label: "Meilleur mois", value: chf(w.money.best) },
        { label: "Moyenne / mois", value: chf(w.money.avg12) },
      ],
      spark: w.money.monthly,
    },
  ];
}
