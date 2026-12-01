import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { listBusinesses } from "@/lib/data";

/** Point d'arrivée de l'app (connexion, icône sur l'écran d'accueil) : le business qui a son équipe d'agents. */
export default async function StartPage() {
  await requireAdmin();
  const businesses = await listBusinesses();
  const home = businesses.find((b) => b.modules.includes("prospection"));
  redirect(home ? `/b/${home.slug}` : "/");
}
