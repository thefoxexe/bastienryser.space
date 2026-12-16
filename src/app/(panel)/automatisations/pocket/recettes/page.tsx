import type { Metadata } from "next";
import { Card, CardHeader } from "@/components/ui";
import { listRecipes, pocketSettings } from "@/lib/pocket";
import { RecipeForm } from "../client";
import { NotInstalled } from "../not-installed";

export const metadata: Metadata = { title: "Recettes · Pocket" };

const HINT = {
  cours: "Fiche de révision : résumé, notions, définitions, schéma, questions.",
  reunion: "Compte rendu : décisions, prochaines étapes. Les tâches vont dans le business.",
  idee: "Idée dictée : remise au propre, étapes concrètes.",
  autre: "Tout le reste.",
} as const;

export default async function RecipesPage() {
  const settings = await pocketSettings();
  if (!settings) return <NotInstalled />;
  const recipes = await listRecipes();
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      {recipes.map((r) => (
        <Card key={r.kind}>
          <CardHeader title={r.label} description={HINT[r.kind]} />
          <div className="p-5 pt-4 sm:p-6 sm:pt-4">
            <RecipeForm kind={r.kind} instructions={r.instructions} />
          </div>
        </Card>
      ))}
    </div>
  );
}
