import type { Metadata } from "next";
import Link from "next/link";
import { CalendarDays, GraduationCap, Layers } from "lucide-react";
import { Page } from "@/components/shell/page";
import { Badge, ButtonLink, Card, CardHeader, EmptyState, PageHeader } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import { loadRevisions } from "@/lib/revisions";
import { DAILY_CARDS } from "@/lib/revisions-shared";
import { DeleteExamButton, ExamForm, MakeCardsButton } from "./client";

export const metadata: Metadata = { title: "Révisions" };

const FMT = new Intl.DateTimeFormat("fr-CH", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const LONG = new Intl.DateTimeFormat("fr-CH", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const dayLabel = (iso: string, long = false) => (long ? LONG : FMT).format(new Date(`${iso}T12:00:00Z`));
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const inDays = (n: number) => (n === 0 ? "aujourd'hui" : n === 1 ? "demain" : `dans ${n} jours`);

export default async function RevisionsPage() {
  const r = await loadRevisions();
  const next = r.exams[0] ?? null;
  const todayCourses = r.todayPlan?.courses ?? [];
  const left = Math.max(0, DAILY_CARDS - r.doneToday);

  return (
    <Page>
      <PageHeader
        eyebrow="École"
        title="Révisions"
        description={
          next
            ? `Prochain examen : ${next.course}, ${dayLabel(next.day, true)} (${inDays(next.daysLeft)}).`
            : "Ajoute la date de tes examens : l'app répartit la révision jour par jour et te pose les bonnes cartes."
        }
      />

      {!r.ready ? <p className="text-[13px] text-danger">Les tables des révisions ne sont pas encore installées.</p> : null}

      {/* 1. Aujourd'hui : la seule chose à faire. */}
      <Card className="animate-rise flex flex-col gap-5 p-5 sm:p-7">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1 basis-64">
            <p className="text-[13px] font-medium text-muted">Aujourd&apos;hui</p>
            <p className="mt-1 text-[26px] font-semibold leading-tight tracking-[-0.02em]">
              {r.due ? `${r.due} carte${r.due > 1 ? "s" : ""} à revoir` : r.doneToday ? "C'est fait pour aujourd'hui" : "Rien à revoir"}
            </p>
            <p className="mt-1.5 text-[14px] text-muted">
              {todayCourses.length ? (
                <>
                  Au programme : <span className="font-medium text-text">{todayCourses.map((c) => c.name).join(" et ")}</span>.{" "}
                </>
              ) : null}
              {r.doneToday
                ? `${r.doneToday} carte${r.doneToday > 1 ? "s" : ""} revue${r.doneToday > 1 ? "s" : ""} aujourd'hui, ${r.knownToday} sue${r.knownToday > 1 ? "s" : ""}.`
                : r.due
                  ? `Environ ${Math.max(5, Math.round(r.due * 0.6))} minutes.`
                  : r.courses.some((c) => c.cards)
                    ? "Les prochaines cartes reviennent les jours suivants."
                    : "Pas encore de cartes : crée-les plus bas, cours par cours, à partir de tes fiches."}
            </p>
          </div>
          {r.due ? (
            <ButtonLink href="/revisions/seance" size="lg">
              Commencer
            </ButtonLink>
          ) : null}
        </div>
        {r.doneToday && left === 0 ? <p className="text-[13px] text-muted">Quota du jour atteint ({DAILY_CARDS} cartes). Tu peux encore réviser un cours précis plus bas.</p> : null}
      </Card>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        {/* 2. Examens. */}
        <Card>
          <CardHeader title="Examens" description="Une date par cours. Le planning et les cartes s'y adaptent." />
          <div className="flex flex-col gap-4 p-5 pt-4 sm:p-6 sm:pt-4">
            {r.exams.length ? (
              <ul className="flex flex-col divide-y divide-border">
                {r.exams.map((e) => (
                  <li key={e.id} className="flex items-center gap-3 py-2.5">
                    <span className="tabular grid w-12 shrink-0 place-items-center rounded-[12px] bg-fill py-1.5 text-center leading-tight">
                      <span className="text-[17px] font-semibold">{e.daysLeft}</span>
                      <span className="text-[10px] text-muted">jour{e.daysLeft > 1 ? "s" : ""}</span>
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[14px] font-medium">{e.course}</span>
                      <span className="block text-[12px] text-muted">
                        {dayLabel(e.day, true)}
                        {e.label ? ` · ${e.label}` : ""}
                      </span>
                    </span>
                    <DeleteExamButton id={e.id} />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-[13px] text-muted">Aucun examen pour l&apos;instant.</p>
            )}
            {r.allCourses.length ? (
              <ExamForm courses={r.allCourses} />
            ) : (
              <p className="text-[13px] text-muted">
                Ajoute d&apos;abord tes cours dans{" "}
                <Link href="/automatisations/ecole/horaire" className="font-medium text-text hover:underline">
                  l&apos;horaire
                </Link>
                .
              </p>
            )}
          </div>
        </Card>

        {/* 3. Planning. */}
        <Card>
          <CardHeader title="Planning" description="Deux cours au plus par jour ; la veille d'un examen, ce cours seulement." />
          <div className="p-5 pt-4 sm:p-6 sm:pt-4">
            {r.plan.length ? (
              <ol className="flex flex-col">
                {r.plan.slice(0, 14).map((d, i) => (
                  <li key={d.day} className={cn("flex items-start gap-3 py-2", i > 0 && "border-t border-border")}>
                    <span className={cn("w-24 shrink-0 text-[13px]", i === 0 ? "font-semibold" : "text-muted")}>{i === 0 ? "Aujourd'hui" : cap(dayLabel(d.day))}</span>
                    <span className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                      {d.exams.map((e) => (
                        <Badge key={e.id} tone="warning">
                          Examen · {e.name}
                        </Badge>
                      ))}
                      {d.courses.map((c) => (
                        <Link key={c.id} href={`/revisions/seance?cours=${c.id}`} className="rounded-full bg-fill px-2.5 py-0.5 text-[13px] hover:bg-fill-strong">
                          {c.name}
                        </Link>
                      ))}
                      {!d.exams.length && !d.courses.length ? <span className="text-[13px] text-faint">Repos</span> : null}
                    </span>
                  </li>
                ))}
              </ol>
            ) : (
              <EmptyState icon={<CalendarDays />} title="Pas encore de planning" description="Il se construit dès qu'un examen a une date." />
            )}
          </div>
        </Card>
      </div>

      {/* 4. Par cours. */}
      <Card>
        <CardHeader title="Par cours" description="Les cartes viennent de tes fiches de séance : les définitions telles quelles, et des questions d'examen avec leur réponse (écrites par l'IA)." />
        <div className="p-5 pt-4 sm:p-6 sm:pt-4">
          {r.courses.length ? (
            <ul className="flex flex-col divide-y divide-border">
              {r.courses.map((c) => {
                const pct = c.cards ? Math.round((c.mastered / c.cards) * 100) : 0;
                return (
                  <li key={c.id} className="flex flex-col gap-3 py-3.5 sm:flex-row sm:items-center sm:gap-5">
                    <div className="min-w-0 flex-1">
                      <p className="text-[15px] font-medium [overflow-wrap:anywhere]">{c.name}</p>
                      <p className="text-[12px] text-muted">
                        {c.examDay ? `Examen ${dayLabel(c.examDay)}` : "Pas d'examen"} · {c.sheets} fiche{c.sheets > 1 ? "s" : ""} · {c.cards} carte{c.cards > 1 ? "s" : ""}
                        {c.due ? ` · ${c.due} à revoir` : ""}
                      </p>
                      {c.cards ? (
                        <span className="mt-2 flex items-center gap-2.5">
                          <span className="h-1 max-w-56 flex-1 overflow-hidden rounded-full bg-fill-strong">
                            <span className="block h-full rounded-full bg-ink" style={{ width: `${pct}%` }} />
                          </span>
                          <span className="tabular text-[12px] text-muted">{pct} % sues</span>
                        </span>
                      ) : null}
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                      {c.cards ? (
                        <ButtonLink href={`/revisions/seance?cours=${c.id}`} size="sm" variant="secondary">
                          Réviser
                        </ButtonLink>
                      ) : null}
                      {c.sheets ? <MakeCardsButton courseId={c.id} has={c.questions > 0} /> : <span className="text-[12px] text-faint">Pas encore de fiche</span>}
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <EmptyState icon={<GraduationCap />} title="Aucun cours à réviser" description="Ajoute un examen ci-dessus : le cours apparaît ici avec ses fiches et ses cartes." />
          )}
          <p className="mt-4 flex items-center gap-1.5 text-[12px] text-faint">
            <Layers className="size-3.5" /> Une carte sue revient de plus en plus tard (1, 2, 4, 8, 16 jours), jamais après la veille de l&apos;examen. Pas sue : elle revient demain.
          </p>
        </div>
      </Card>
    </Page>
  );
}
