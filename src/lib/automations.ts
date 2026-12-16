import "server-only";
import { listBusinesses } from "@/lib/data";

export type AutomationIcon = "office" | "prospection" | "pocket" | "ecole";
export type Automation = { href: string; label: string; icon: AutomationIcon; description: string };

/** Les automatisations de la barre de gauche, rangées comme les business : un nom, une page, ses onglets. */
export async function listAutomations(): Promise<Automation[]> {
  const agents = (await listBusinesses()).filter((b) => b.modules.includes("prospection"));
  const many = agents.length > 1;
  return [
    ...agents.flatMap((b): Automation[] => [
      { href: `/automatisations/${b.slug}/office`, label: many ? `Office · ${b.name}` : "Office", icon: "office", description: `L'équipe d'agents de ${b.name}, au travail.` },
      { href: `/automatisations/${b.slug}/prospection`, label: many ? `Prospection · ${b.name}` : "Prospection", icon: "prospection", description: `Les agents cherchent et écrivent aux entreprises pour ${b.name}.` },
    ]),
    { href: "/automatisations/pocket", label: "Pocket", icon: "pocket", description: "Tes enregistrements, rangés et mis en fiche dans Notion." },
    { href: "/automatisations/ecole", label: "École", icon: "ecole", description: "Tes branches : cours enregistrés, supports du prof, résumés et préparation d'examen." },
  ];
}
