import { visitorSeries } from "@/components/kpi-strip";
import { appStats } from "@/lib/app-stats";
import { cashOverview } from "@/lib/cash";
import { listBusinesses, metricsLast30Days } from "@/lib/data";
import { metricSeries } from "@/lib/metrics";
import { officeState } from "@/lib/office";
import type { BusinessWithLogo } from "@/lib/types";
import { wallBoards } from "./boards";
import { Office3D, OfficePreview } from "./office-3d";

/** Logos complets, version claire pour le mur sombre (fichiers du panel). */
const WORDMARKS: Record<string, string> = { cantia: "/brands/cantia-light.png" };

/** Données du bureau d'un business : état des agents, argent net, tableaux muraux, enseigne. */
export async function loadOffice(business: BusinessWithLogo) {
  const businesses = await listBusinesses();
  const [office, cash, metrics, visits, clicks, impressions, app] = await Promise.all([
    officeState(business.slug),
    cashOverview(businesses, { businessId: business.id }),
    metricsLast30Days(business.id),
    visitorSeries([business], 30),
    metricSeries({ businessId: business.id, metric: "search_clicks", trimTrailing: true, days: 30 }),
    metricSeries({ businessId: business.id, metric: "search_impressions", trimTrailing: true, days: 30 }),
    appStats(business.id, 30),
  ]);
  const total = (vals: (number | null)[]) => (vals.some((v) => v !== null) ? vals.reduce<number>((a, v) => a + (v ?? 0), 0) : null);
  const sumOf = (s: { value: number }[] | null) => (s ? s.reduce((a, p) => a + p.value, 0) : null);
  const boards = wallBoards(
    {
      social: {
        posts: metrics.reduce((a, m) => a + m.posts, 0),
        reach: total(metrics.map((m) => m.reach)),
        interactions: total(metrics.map((m) => m.interactions)),
        followers: total(metrics.map((m) => m.followers)),
      },
      search: { clicks: sumOf(clicks), impressions: sumOf(impressions), visits: sumOf(visits), spark: (clicks ?? []).map((p) => p.value) },
    },
    office.stats,
    app && {
      organizations: app.totals.organizations,
      users: app.totals.users,
      paying: app.totals.paying,
      onboarded: app.totals.onboarded,
      active30: app.totals.active_30d,
      new30: sumOf(app.series.signups),
    },
  );
  return {
    office,
    boards,
    // Argent net (encaissé moins frais et charges) de ce business seulement.
    money: { allTime: cash.windows.allTime.net, month: cash.windows.month.net, mrr: cash.mrr, cumulative: cash.cumulative.map((p) => p.value), business: business.name },
    brand: { name: business.name, color: business.color, logoUrl: business.logo_url, wordmarkUrl: WORDMARKS[business.slug] ?? null },
  };
}

/**
 * Le bureau 3D d'un business : son argent net, sa prospection, ses posts et ses recherches Google,
 * et l'équipe d'agents qui travaille pour lui. Tous les chiffres sont ceux de ce business uniquement.
 */
export async function OfficeSection({ business }: { business: BusinessWithLogo }) {
  const d = await loadOffice(business);
  return <Office3D initial={d.office} boards={d.boards} money={d.money} brand={d.brand} />;
}

/** Aperçu du bureau (accueil) : vue rapprochée du CEO au travail ; un clic ouvre le vrai bureau. */
export async function OfficePreviewSection({ business }: { business: BusinessWithLogo }) {
  const d = await loadOffice(business);
  return <OfficePreview href={`/b/${business.slug}`} initial={d.office} boards={d.boards} money={d.money} brand={d.brand} />;
}
