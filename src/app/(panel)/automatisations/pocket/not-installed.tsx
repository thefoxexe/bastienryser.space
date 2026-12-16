import { Mic } from "lucide-react";
import { Card, EmptyState } from "@/components/ui";

/** Tant que la migration Pocket n'est pas appliquée sur Supabase. */
export function NotInstalled() {
  return (
    <Card>
      <EmptyState
        icon={<Mic />}
        title="Pocket n'est pas encore installé"
        description="Il reste à appliquer la migration « pocket » sur Supabase (supabase/migrations/20261025004400_pocket.sql) et à déployer la fonction « pocket »."
      />
    </Card>
  );
}
