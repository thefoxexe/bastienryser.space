import { ArrowDown, ArrowUp } from "lucide-react";
import { RankTiersChart } from "@/components/charts/rank-tiers-chart";
import { Card, CardHeader } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import type { RankWeek } from "@/lib/keywords";

/** Écart entre la dernière semaine et celle d'il y a ~3 mois (ou la plus ancienne connue). */
function compare(weeks: RankWeek[], pick: (w: RankWeek) => number) {
  if (weeks.length < 2) return null;
  const now = weeks.at(-1)!;
  const then = weeks[Math.max(0, weeks.length - 1 - 12)];
  return { now: pick(now), delta: pick(now) - pick(then), weeksAgo: weeks.length - 1 - Math.max(0, weeks.length - 1 - 12) };
}

export function RankProgressCard({ weeks, action }: { weeks: RankWeek[]; action?: React.ReactNode }) {
  const stats: { label: string; c: ReturnType<typeof compare>; neutral?: boolean }[] = [
    { label: "Dans le top 3", c: compare(weeks, (w) => w.top3) },
    { label: "Dans le top 10", c: compare(weeks, (w) => w.top3 + w.top10) },
    { label: "En page 2 (11 à 20)", c: compare(weeks, (w) => w.top20), neutral: true },
    { label: "Mots-clés positionnés", c: compare(weeks, (w) => w.top3 + w.top10 + w.top20 + w.top50 + w.beyond) },
  ];
  const span = stats[0].c?.weeksAgo;

  return (
    <Card>
      <CardHeader
        title="Progression du classement"
        description={`Combien de tes mots-clés Google classe dans chaque tranche de position, semaine après semaine${span ? ` · écart sur ${span} semaines` : ""}.`}
        action={action}
      />
      <div className="flex flex-col gap-6 p-5 pt-5 sm:p-6">
        {stats[0].c ? (
          <div className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">
            {stats.map(({ label, c, neutral }) => (
              <div key={label} className="flex flex-col gap-1">
                <span className="text-[13px] text-muted">{label}</span>
                <span className="flex items-baseline gap-2">
                  <span className="tabular font-[family-name:var(--font-display)] text-[26px] font-semibold leading-none tracking-[-0.03em]">{c!.now}</span>
                  {c!.delta !== 0 ? (
                    <span className={cn("tabular flex items-center text-[13px] font-medium", c!.delta > 0 && !neutral ? "text-glow" : "text-faint")}>
                      {c!.delta > 0 ? <ArrowUp className="size-3.5" /> : <ArrowDown className="size-3.5" />}
                      {Math.abs(c!.delta)}
                    </span>
                  ) : (
                    <span className="text-[13px] text-faint">=</span>
                  )}
                </span>
              </div>
            ))}
          </div>
        ) : null}
        <RankTiersChart weeks={weeks} />
        <p className="text-[12px] text-faint">
          Position moyenne de la semaine, pondérée par les impressions (comme la Search Console). Un mot-clé n&apos;est compté que les semaines où il est apparu
          dans Google. L&apos;historique remonte jusqu&apos;à 16 mois, récupéré par tranches de 3 mois à chaque synchronisation.
        </p>
      </div>
    </Card>
  );
}
