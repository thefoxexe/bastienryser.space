import type { Metadata } from "next";
import { OfficeSection } from "@/components/office/office-section";
import { getBusiness } from "@/lib/data";

export const metadata: Metadata = { title: "Bureau" };

/** Le bureau 3D de l'équipe d'agents, en vitrine. */
export default async function OfficePage({ params }: PageProps<"/b/[slug]/bureau">) {
  const { slug } = await params;
  const business = await getBusiness(slug);
  return (
    <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-6 px-4 pb-16 pt-6 sm:px-10 sm:pt-8">
      <OfficeSection business={business} />
    </div>
  );
}
