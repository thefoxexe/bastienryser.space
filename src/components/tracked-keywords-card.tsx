import Link from "next/link";
import { ArrowDown, ArrowUp } from "lucide-react";
import { PositionSparkline } from "@/components/charts/position-chart";
import { Card, CardHeader } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import type { KeywordPoint } from "@/lib/keywords";

export type TrackedHistory = { query: string; points: KeywordPoint[] };

/** Position hebdomadaire (pondérée par les impressions) pour une mini-courbe lisible sur plusieurs mois. */
function weeklyPositions(points: KeywordPoint[]) {
  const out: (number | null)[] = [];
  for (let i = points.length; i > 0; i -= 7) {
    const chunk = points.slice(Math.max(0, i - 7), i).filter((p) => p.position !== null && p.impressions > 0);
    const imp = chunk.reduce((a, p) => a + p.impressions, 0);
    out.unshift(imp ? Math.round((chunk.reduce((a, p) => a + p.position! * p.impressions, 0) / imp) * 10) / 10 : null);
  }
  return out;
}

/** Les mots-clés suivis (étoile) : position de chacun sur les 6 derniers mois, en petits graphiques côte à côte. */
export function TrackedKeywordsCard({ items, base }: { items: TrackedHistory[]; base: string }) {
  if (!items.length) return null;
  return (
    <Card>
      <CardHeader title="Mots-clés suivis" description="Position semaine après semaine sur 6 mois. Plus la courbe monte, mieux tu es classé." />
      <ul className="grid gap-px p-2 pt-3 sm:grid-cols-2 lg:grid-cols-3">
        {items.map(({ query, points }) => {
          const weeks = weeklyPositions(points);
          const known = weeks.filter((v): v is number => v !== null);
          const now = known.at(-1) ?? null;
          const gain = known.length >= 2 ? Math.round((known[0] - known.at(-1)!) * 10) / 10 : null;
          return (
            <li key={query}>
              <Link href={`${base}/mots-cles/${encodeURIComponent(query)}`} className="flex flex-col gap-2 rounded-[12px] px-3 py-3 transition hover:bg-fill">
                <span className="flex items-baseline justify-between gap-3">
                  <span className="truncate text-[14px] font-medium">{query}</span>
                  <span className="tabular flex shrink-0 items-baseline gap-1.5">
                    <span className="text-[15px] font-semibold">{now !== null ? now.toLocaleString("fr-CH") : "—"}</span>
                    {gain !== null && Math.abs(gain) >= 0.5 ? (
                      <span className={cn("flex items-center text-[12px]", gain > 0 ? "text-glow" : "text-faint")}>
                        {gain > 0 ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />}
                        {Math.abs(gain).toLocaleString("fr-CH")}
                      </span>
                    ) : null}
                  </span>
                </span>
                {known.length >= 2 ? (
                  <PositionSparkline values={weeks} className="h-10 w-full" />
                ) : (
                  <span className="text-[12px] text-faint">Pas encore assez d&apos;historique.</span>
                )}
              </Link>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
