import { AutomationFrame } from "@/components/shell/automation-frame";
import { getBusiness, listBusinesses } from "@/lib/data";

export default async function ProspectionLayout({ children, params }: LayoutProps<"/automatisations/[slug]/prospection">) {
  const { slug } = await params;
  const [business, all] = await Promise.all([getBusiness(slug), listBusinesses()]);
  const many = all.filter((b) => b.modules.includes("prospection")).length > 1;
  const p = `/automatisations/${business.slug}/prospection`;
  const tabs = [
    { href: p, label: "À valider" },
    { href: `${p}/suivi`, label: "En cours" },
    { href: `${p}/boite`, label: "Boîte mail" },
    { href: `${p}/recherches`, label: "Recherches" },
    { href: `${p}/reglages`, label: "Réglages" },
  ].map((t) => ({ ...t, tabs: [t] }));
  return (
    <AutomationFrame icon="prospection" title={many ? `Prospection · ${business.name}` : "Prospection"} description={`Les agents cherchent et écrivent aux entreprises pour ${business.name}.`} tabs={tabs}>
      <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-6 px-4 pb-16 pt-6 sm:px-10 sm:pt-8">{children}</div>
    </AutomationFrame>
  );
}
