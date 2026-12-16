import type { Metadata } from "next";
import { Card, CardHeader } from "@/components/ui";
import { getBusiness } from "@/lib/data";
import { listSearches } from "@/lib/prospects";
import { AddSearchForm, DefaultSearches, RunButton, SearchRow } from "../client";

export const metadata: Metadata = { title: "Recherches" };

export default async function SearchesPage({ params }: PageProps<"/automatisations/[slug]/prospection/recherches">) {
  const { slug } = await params;
  const business = await getBusiness(slug);
  const searches = await listSearches(business.id);
  const active = searches.filter((s) => s.enabled && !s.exhausted).length;
  const found = searches.reduce((a, s) => a + s.found, 0);
  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader
          title="Recherches Google Maps"
          description="Ce que le chercheur tape dans Google Maps, tour à tour, jusqu'à épuiser les résultats (60 entreprises par recherche au plus). La langue décide de celle des e-mails."
          action={<RunButton businessId={business.id} slug={business.slug} step="discover" label="Chercher maintenant" />}
        />
        <div className="flex flex-col gap-5 p-5 pt-4 sm:p-6 sm:pt-4">
          <DefaultSearches businessId={business.id} slug={business.slug} />
          <AddSearchForm businessId={business.id} slug={business.slug} />
        </div>
      </Card>
      <Card>
        <CardHeader title={`${searches.length} recherches`} description={`${active} actives · ${found} entreprises trouvées au total`} />
        {searches.length ? (
          <ul className="max-h-[560px] divide-y divide-border overflow-y-auto px-2 pb-2">
            {searches.map((s) => (
              <SearchRow key={s.id} search={s} slug={business.slug} />
            ))}
          </ul>
        ) : (
          <p className="px-6 pb-6 text-[13px] text-muted">Aucune recherche : ajoute les métiers × villes ci-dessus.</p>
        )}
      </Card>
    </div>
  );
}
