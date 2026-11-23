"use client";

import { useRef, useState } from "react";
import { cn } from "@/components/ui/cn";
import { useCloseOnOutsideTap } from "./area-chart";
import { formatDay, niceMax } from "./format";

export type RankWeekPoint = { week_end: string; top3: number; top10: number; top20: number; top50: number; beyond: number };

type TierKey = "top3" | "top10" | "top20" | "top50" | "beyond";

/** Du meilleur au moins bon, empilés depuis la base : le vert ne sert qu'au top 3, le reste en encre de plus en plus claire. */
const TIERS: { key: TierKey; label: string; color: string }[] = [
  { key: "top3", label: "Top 3", color: "var(--green)" },
  { key: "top10", label: "4 à 10", color: "color-mix(in oklab, var(--text) 78%, var(--surface))" },
  { key: "top20", label: "11 à 20", color: "color-mix(in oklab, var(--text) 45%, var(--surface))" },
  { key: "top50", label: "21 à 50", color: "color-mix(in oklab, var(--text) 24%, var(--surface))" },
  { key: "beyond", label: "Au-delà de 50", color: "color-mix(in oklab, var(--text) 11%, var(--surface))" },
];

const weekStart = (end: string) => new Date(new Date(`${end}T00:00:00Z`).getTime() - 6 * 86400_000).toISOString().slice(0, 10);

/**
 * Progression du classement : chaque barre est une semaine, découpée en tranches de position.
 * Plus il y a de vert et d'encre foncée en bas, mieux le site est classé. Survol : le détail de la semaine.
 */
export function RankTiersChart({ weeks, height = 220 }: { weeks: RankWeekPoint[]; height?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [scope, setScope] = useState<"all" | "top20">("top20");
  useCloseOnOutsideTap(ref, hover !== null, () => setHover(null));
  if (!weeks.length) return <p className="text-[13px] text-muted">Pas encore assez d&apos;historique : il faut au moins une semaine complète de données.</p>;

  const tiers = scope === "all" ? TIERS : TIERS.slice(0, 3);
  const total = (w: RankWeekPoint) => tiers.reduce((a, t) => a + w[t.key], 0);
  const max = niceMax(Math.max(...weeks.map(total), 1));
  const last = weeks.length - 1;
  const shown = hover ?? last;
  const w = weeks[shown];

  function onMove(e: React.PointerEvent) {
    const rect = ref.current!.getBoundingClientRect();
    const ratio = Math.min(0.9999, Math.max(0, (e.clientX - rect.left) / rect.width));
    setHover(Math.floor(ratio * weeks.length));
  }

  return (
    <figure className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-muted">
          {tiers.map((t) => (
            <span key={t.key} className="flex items-center gap-1.5">
              <span className="size-2.5 rounded-[3px]" style={{ background: t.color }} /> {t.label}
            </span>
          ))}
        </div>
        <div className="flex gap-0.5 rounded-[10px] bg-fill p-[3px]">
          {(
            [
              ["top20", "Top 20"],
              ["all", "Toutes les positions"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              onClick={() => setScope(value)}
              className={cn("rounded-[8px] px-2.5 py-1 text-[12px] font-medium transition", scope === value ? "bg-surface shadow-[0_1px_3px_rgb(0_0_0/0.12)]" : "text-muted hover:text-text")}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Détail de la semaine survolée (ou de la dernière). */}
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-[13px]">
        <span className="text-muted">
          {hover === null ? "Dernière semaine · " : ""}
          {formatDay(weekStart(w.week_end))} – {formatDay(w.week_end)}
        </span>
        {tiers.map((t) => (
          <span key={t.key} className="tabular">
            <span className="text-muted">{t.label} </span>
            <span className="font-semibold">{w[t.key]}</span>
          </span>
        ))}
      </div>

      <div className="flex gap-2">
        <div className="tabular flex flex-col justify-between text-right text-[11px] text-faint" style={{ height }} aria-hidden>
          <span>{max}</span>
          <span>{max / 2}</span>
          <span>0</span>
        </div>
        <div
          ref={ref}
          className="relative flex flex-1 touch-pan-y select-none items-end gap-[2px]"
          style={{ height }}
          onPointerMove={onMove}
          onPointerDown={onMove}
          onPointerLeave={(e) => e.pointerType === "mouse" && setHover(null)}
          role="img"
          aria-label={`Mots-clés par tranche de position, dernière semaine : ${tiers.map((t) => `${t.label} ${weeks[last][t.key]}`).join(", ")}`}
        >
          <div className="pointer-events-none absolute inset-x-0 top-0 border-t border-border" />
          <div className="pointer-events-none absolute inset-x-0 top-1/2 border-t border-border" />
          {weeks.map((week, i) => (
            <div
              key={week.week_end}
              className={cn("flex min-w-0 flex-1 flex-col-reverse gap-[2px] transition-opacity", hover !== null && hover !== i && "opacity-45")}
              style={{ height: `${(total(week) / max) * 100}%` }}
            >
              {tiers.map((t, ti) =>
                week[t.key] > 0 ? (
                  <div
                    key={t.key}
                    className={cn("min-h-[2px] w-full", ti === tiers.length - 1 || tiers.slice(ti + 1).every((n) => week[n.key] === 0) ? "rounded-t-[4px]" : "")}
                    style={{ background: t.color, flexGrow: week[t.key], flexBasis: 0 }}
                  />
                ) : null,
              )}
            </div>
          ))}
        </div>
      </div>
      <div className="flex justify-between pl-8 text-[11px] text-faint">
        <span>{formatDay(weekStart(weeks[0].week_end))}</span>
        <span>{formatDay(weeks[last].week_end)}</span>
      </div>

      <table className="sr-only">
        <thead>
          <tr>
            <th>Semaine</th>
            {TIERS.map((t) => (
              <th key={t.key}>{t.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {weeks.map((week) => (
            <tr key={week.week_end}>
              <td>{week.week_end}</td>
              {TIERS.map((t) => (
                <td key={t.key}>{week[t.key]}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}
