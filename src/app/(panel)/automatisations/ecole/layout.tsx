import { AutomationFrame } from "@/components/shell/automation-frame";

const E = "/automatisations/ecole";

export default function SchoolLayout({ children }: LayoutProps<"/automatisations/ecole">) {
  const tabs = [
    { href: E, label: "Branches" },
    { href: `${E}/documents`, label: "Documents" },
    { href: `${E}/cyberlearn`, label: "Cyberlearn" },
    { href: `${E}/horaire`, label: "Horaire" },
  ].map((t) => ({ ...t, tabs: [t] }));
  return (
    <AutomationFrame icon="ecole" title="École" description="Tes branches : cours enregistrés, supports du prof, résumés et préparation d'examen." tabs={tabs}>
      <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-6 px-4 pb-16 pt-6 sm:px-10 sm:pt-8">{children}</div>
    </AutomationFrame>
  );
}
