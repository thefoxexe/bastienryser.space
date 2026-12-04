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
      { label: "Intéressées (en cours)", value: s.interested },
    ],
  };
}

/** Inscriptions de l'application (relevé panel-stats) : null si le business n'a pas de connecteur « Application ». */
export type SignupStats = { organizations?: number; users?: number; paying?: number; onboarded?: number; active30?: number; new30: number | null };

export function signupBoard(a: SignupStats): BoardData {
  const bars = [
    { label: "Inscrites", value: a.organizations },
    { label: "Configurées", value: a.onboarded },
    { label: "Actives · 30 j", value: a.active30 },
    { label: "Payantes", value: a.paying },
  ].filter((b): b is { label: string; value: number } => typeof b.value === "number");
  return {
    id: "inscrits",
    title: "Inscriptions",
    kpis: [
      { label: "Entreprises", value: n(a.organizations) },
      { label: "Utilisateurs", value: n(a.users) },
      { label: "Payantes", value: n(a.paying) },
      { label: "Nouvelles · 30 j", value: n(a.new30) },
    ],
    bars,
  };
}

export type WallStats = {
  social: { posts: number; reach: number | null; interactions: number | null; followers: number | null };
  search: { clicks: number | null; impressions: number | null; visits: number | null; spark: number[] };
};

export function wallBoards(w: WallStats, office: OfficeStats, signups: SignupStats | null = null): BoardData[] {
  return [
    ...(signups ? [signupBoard(signups)] : []),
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
