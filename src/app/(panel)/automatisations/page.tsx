import { redirect } from "next/navigation";
import { listBusinesses } from "@/lib/data";

/** L'entrée des automatisations ouvre l'office de l'équipe d'agents. */
export default async function AutomationsHome() {
  const biz = (await listBusinesses()).find((b) => b.modules.includes("prospection"));
  redirect(biz ? `/automatisations/${biz.slug}/office` : "/");
}
