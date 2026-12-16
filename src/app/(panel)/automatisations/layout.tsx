import { Workflow } from "lucide-react";
import { SectionFrame, type FrameSection } from "@/components/shell/section-frame";
import { listBusinesses } from "@/lib/data";

/** Ce qui travaille pour toi : l'office des agents, leur prospection et le Pocket. Les résultats, eux, restent dans chaque business. */
export default async function AutomationsLayout({ children }: LayoutProps<"/automatisations">) {
  const agents = (await listBusinesses()).filter((b) => b.modules.includes("prospection"));
  const many = agents.length > 1;
  const sections: FrameSection[] = agents.flatMap((b) => {
    const p = `/automatisations/${b.slug}/prospection`;
    return [
      { label: many ? `Office · ${b.name}` : "Office", href: `/automatisations/${b.slug}/office`, tabs: [{ href: `/automatisations/${b.slug}/office`, label: "Office" }] },
      {
        label: many ? `Prospection · ${b.name}` : "Prospection",
        href: p,
        tabs: [
          { href: p, label: "À valider" },
          { href: `${p}/suivi`, label: "En cours" },
          { href: `${p}/boite`, label: "Boîte mail" },
          { href: `${p}/recherches`, label: "Recherches" },
          { href: `${p}/reglages`, label: "Réglages" },
        ],
      },
    ];
  });
  const pocket = "/automatisations/pocket";
  sections.push({
    label: "Pocket",
    href: pocket,
    tabs: [
      { href: pocket, label: "Enregistrements" },
      { href: `${pocket}/horaire`, label: "Horaire" },
      { href: `${pocket}/notion`, label: "Notion" },
      { href: `${pocket}/recettes`, label: "Recettes" },
      { href: `${pocket}/reglages`, label: "Réglages" },
    ],
  });

  return (
    <SectionFrame
      sections={sections}
      header={
        <div className="animate-rise flex items-center gap-4">
          <span className="grid size-12 shrink-0 place-items-center rounded-[14px] bg-ink text-ink-text">
            <Workflow className="size-[22px] stroke-[1.75]" />
          </span>
          <div className="min-w-0">
            <h1 className="text-[32px] font-semibold leading-tight tracking-[-0.03em]">Automatisations</h1>
            <p className="text-[13px] text-muted">Ce qui travaille pour toi, à part de tes business.</p>
          </div>
        </div>
      }
    >
      {children}
    </SectionFrame>
  );
}
