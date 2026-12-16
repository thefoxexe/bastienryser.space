import { redirect } from "next/navigation";

/** L'horaire a déménagé dans École. */
export default function OldSchedulePage() {
  redirect("/automatisations/ecole/horaire");
}
