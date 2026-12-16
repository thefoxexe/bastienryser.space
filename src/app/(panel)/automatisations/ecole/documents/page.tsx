import { redirect } from "next/navigation";

/** Les documents sont maintenant dans chaque branche (onglet Branches). */
export default function DocumentsPage() {
  redirect("/automatisations/ecole");
}
