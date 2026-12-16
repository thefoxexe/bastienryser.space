import { redirect } from "next/navigation";
import { listBusinesses } from "@/lib/data";

/** Ancienne adresse : l'équipe d'agents vit dans le business qui l'emploie. */
export default async function TeamRedirect() {
  const biz = (await listBusinesses()).find((b) => b.modules.includes("prospection"));
  redirect(biz ? `/automatisations/${biz.slug}/office` : "/");
}
