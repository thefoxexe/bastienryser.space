import { AutomationFrame } from "@/components/shell/automation-frame";
import { getBusiness, listBusinesses } from "@/lib/data";

export default async function OfficeLayout({ children, params }: LayoutProps<"/automatisations/[slug]/office">) {
  const { slug } = await params;
  const [business, all] = await Promise.all([getBusiness(slug), listBusinesses()]);
  const many = all.filter((b) => b.modules.includes("prospection")).length > 1;
  return (
    <AutomationFrame icon="office" title={many ? `Office · ${business.name}` : "Office"} description={`L'équipe d'agents de ${business.name}, au travail.`} tabs={[]}>
      {children}
    </AutomationFrame>
  );
}
