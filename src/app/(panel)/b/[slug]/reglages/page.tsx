import type { Metadata } from "next";
import { getBusiness } from "@/lib/data";
import { BusinessForm } from "@/app/(panel)/reglages/business/business-form";

export const metadata: Metadata = { title: "Réglages du business" };

/** Nom, sites, modules et modèle de revenus du business. */
export default async function BusinessSettingsPage({ params }: PageProps<"/b/[slug]/reglages">) {
  const { slug } = await params;
  const business = await getBusiness(slug);
  return (
    <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-6 px-4 pb-16 pt-6 sm:px-10 sm:pt-8">
      <BusinessForm business={business} />
    </div>
  );
}
