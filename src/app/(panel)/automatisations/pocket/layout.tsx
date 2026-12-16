import { AutomationFrame } from "@/components/shell/automation-frame";

const P = "/automatisations/pocket";

export default function PocketLayout({ children }: LayoutProps<"/automatisations/pocket">) {
  const tabs = [
    { href: P, label: "Enregistrements" },
    { href: `${P}/horaire`, label: "Horaire" },
    { href: `${P}/notion`, label: "Notion" },
    { href: `${P}/recettes`, label: "Recettes" },
    { href: `${P}/reglages`, label: "Réglages" },
  ].map((t) => ({ ...t, tabs: [t] }));
  return (
    <AutomationFrame icon="pocket" title="Pocket" description="Tes enregistrements, rangés et mis en fiche dans Notion." tabs={tabs}>
      <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-6 px-4 pb-16 pt-6 sm:px-10 sm:pt-8">{children}</div>
    </AutomationFrame>
  );
}
