import type { Metadata } from "next";
import { getBusiness } from "@/lib/data";
import { VeilleOverview } from "../veille-overview";

export const metadata: Metadata = { title: "Argent" };

/** Argent d'un business à abonnements sans module Données (Golden Bulls) : revenus Whop, MRR, abonnés. */
export default async function MoneyPage({ params }: PageProps<"/b/[slug]/argent">) {
  const { slug } = await params;
  const business = await getBusiness(slug);
  return (
    <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-6 px-4 pb-16 pt-6 sm:px-10 sm:pt-8">
      <VeilleOverview business={business} />
    </div>
  );
}
