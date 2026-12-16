import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { Card, CardHeader, Stat } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";

const REACHED = ["contacted", "replied", "interested", "not_interested", "unsubscribed", "customer"];
const ANSWERED = ["replied", "interested", "not_interested", "customer"];

/** Ce que la prospection rapporte à ce business : seulement les résultats, le travail des agents est dans Automatisations. */
export async function ProspectionResults({ businessId, slug }: { businessId: string; slug: string }) {
  const supabase = await createClient();
  const count = (statuses: string[]) =>
    supabase
      .from("prospects")
      .select("id", { count: "exact", head: true })
      .eq("business_id", businessId)
      .in("status", statuses)
      .then((r) => r.count ?? 0);
  const [reached, answered, interested, customers] = await Promise.all([count(REACHED), count(ANSWERED), count(["interested"]), count(["customer"])]);
  if (!reached) return null;
  const rate = Math.round((answered / reached) * 100);
  return (
    <Card className="animate-rise">
      <CardHeader
        title="Prospection"
        action={
          <Link href={`/automatisations/${slug}/prospection/suivi`} className="flex items-center gap-0.5 text-[13px] text-muted hover:text-text">
            Détail <ChevronRight className="size-4" />
          </Link>
        }
      />
      <div className="grid grid-cols-2 gap-6 p-5 pt-4 sm:grid-cols-4 sm:p-6 sm:pt-4">
        <Stat label="Entreprises contactées" value={reached} hint="depuis le début" />
        <Stat label="Réponses" value={answered} hint={`${rate} % des contactées`} />
        <Stat label="Intéressées" value={interested} hint="à relancer toi-même" />
        <Stat label="Clientes" value={customers} hint="gagnées par la prospection" />
      </div>
    </Card>
  );
}
