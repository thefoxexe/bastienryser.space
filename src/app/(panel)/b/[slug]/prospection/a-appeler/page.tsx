import type { Metadata } from "next";
import Link from "next/link";
import { ExternalLink, Phone, Star } from "lucide-react";
import { Card, CardHeader, EmptyState } from "@/components/ui";
import { getBusiness } from "@/lib/data";
import { listProspects } from "@/lib/prospects";
import { CallLink, MarkButtons } from "../client";

export const metadata: Metadata = { title: "À appeler" };

export default async function ToCallPage({ params }: PageProps<"/b/[slug]/prospection/a-appeler">) {
  const { slug } = await params;
  const business = await getBusiness(slug);
  const list = (await listProspects(business.id, ["no_email"], 200)).filter((p) => p.phone);
  return (
    <Card>
      <CardHeader
        title="À appeler"
        description="Entreprises trouvées sur Google Maps sans adresse e-mail publique. Un appel court convertit souvent mieux qu'un e-mail : classe-les après l'appel."
      />
      {list.length ? (
        <ul className="divide-y divide-border px-2 pb-2">
          {list.map((p) => (
            <li key={p.id} className="flex flex-col gap-2 px-3 py-3 sm:flex-row sm:items-center">
              <div className="min-w-0 flex-1">
                <Link href={`/b/${business.slug}/prospection/${p.id}`} className="block truncate text-[14px] font-medium hover:underline">
                  {p.name}
                </Link>
                <p className="truncate text-[12px] text-muted">
                  {[p.category, p.city].filter(Boolean).join(" · ")}
                  {p.rating ? (
                    <span className="ml-2 inline-flex items-center gap-0.5">
                      <Star className="size-3" /> {p.rating} ({p.reviews ?? 0})
                    </span>
                  ) : null}
                  {p.website ? (
                    <a href={p.website} target="_blank" rel="noreferrer" className="ml-2 inline-flex items-center gap-0.5 hover:text-text">
                      <ExternalLink className="size-3" /> site
                    </a>
                  ) : null}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <CallLink phone={p.phone!} />
                <MarkButtons prospectId={p.id} slug={business.slug} compact />
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <div className="p-6">
          <EmptyState icon={<Phone />} title="Personne à appeler" description="Les entreprises sans e-mail public mais avec un numéro arrivent ici." />
        </div>
      )}
    </Card>
  );
}
