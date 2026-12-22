import type { Metadata } from "next";
import Link from "next/link";
import { ArrowUpRight, ChevronLeft, ChevronRight, Mic, Target } from "lucide-react";
import { Page } from "@/components/shell/page";
import { ButtonLink, Card, CardHeader, EmptyState, PageHeader, Stat } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import { addDays } from "@/lib/revisions-shared";
import { isoWeekday, loadWeek } from "@/lib/week";
import { PriorityForm, PriorityRow, SuggestionChip } from "./client";

export const metadata: Metadata = { title: "Ma semaine" };

const SHORT = new Intl.DateTimeFormat("fr-CH", { day: "numeric", month: "long", timeZone: "UTC" });
const DAY = new Intl.DateTimeFormat("fr-CH", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const d = (iso: string) => new Date(`${iso}T12:00:00Z`);
const nf = new Intl.NumberFormat("fr-CH", { maximumFractionDigits: 0 });
const time = (iso: string) => new Date(iso).toLocaleString("fr-CH", { timeZone: "Europe/Zurich", weekday: "short", hour: "2-digit", minute: "2-digit" });

export default async function WeekPage({ searchParams }: PageProps<"/semaine">) {
  const raw = (await searchParams).semaine;
  const w = await loadWeek(typeof raw === "string" ? raw : null);
  const bizName = new Map(w.businesses.map((b) => [b.id, b.name]));
  const weekend = w.current && isoWeekday(w.today) >= 6;
  const prev = addDays(w.monday, -7);
  const range = `Du ${SHORT.format(d(w.monday))} au ${SHORT.format(d(w.sunday))}`;
  const donePrio = w.priorities.filter((p) => p.done).length;

  return (
    <Page>
      <PageHeader
        eyebrow={range}
        title={w.current ? "Ma semaine" : "Semaine passée"}
        description={
          weekend
            ? "Fais le point sur la semaine, puis choisis tes trois priorités pour la suivante (tout en bas)."
            : w.current
              ? "Tes priorités, et le bilan de la semaine au fil des jours."
              : "Le bilan de cette semaine-là."
        }
        actions={
          <>
            <ButtonLink href={`/semaine?semaine=${prev}`} variant="secondary" size="sm" aria-label="Semaine précédente">
              <ChevronLeft /> Précédente
            </ButtonLink>
            {!w.current ? (
              <ButtonLink href={w.nextMonday <= w.today ? `/semaine?semaine=${w.nextMonday}` : "/semaine"} variant="secondary" size="sm" aria-label="Semaine suivante">
                Suivante <ChevronRight />
              </ButtonLink>
            ) : null}
          </>
        }
      />

      {/* 1. Les priorités de cette semaine. */}
      <Card>
        <CardHeader
          title="Priorités de la semaine"
          description={w.priorities.length ? `${donePrio} sur ${w.priorities.length} faite${donePrio > 1 ? "s" : ""}.` : "Trois choses qui comptent vraiment cette semaine."}
        />
        <div className="flex flex-col gap-3 px-5 pb-5 pt-3 sm:px-6">
          {w.priorities.length ? (
            <ul className="flex flex-col divide-y divide-border">
              {w.priorities.map((p) => (
                <PriorityRow key={p.id} id={p.id} title={p.title} done={p.done} business={p.business_id ? (bizName.get(p.business_id) ?? null) : null} />
              ))}
            </ul>
          ) : null}
          {w.current && w.priorities.length < 5 ? <PriorityForm week={w.monday} businesses={w.businesses} /> : null}
          {!w.current && !w.priorities.length ? <p className="text-[13px] text-muted">Aucune priorité notée cette semaine-là.</p> : null}
        </div>
      </Card>

      {/* 2. Le bilan en quatre chiffres. */}
      <Card className="grid grid-cols-2 gap-6 p-5 sm:grid-cols-4 sm:p-6">
        <Stat label="Fiches Pocket" value={w.sheets} hint="cours, réunions, idées" />
        <Stat label="Tâches faites" value={w.tasksDone.length} hint="tous business" />
        <Stat label="En retard" value={w.tasksLate.length} hint="date dépassée" />
        <Stat label="Cartes révisées" value={w.cardsReviewed} hint={w.cardsReviewed ? `${Math.round((w.cardsKnown / w.cardsReviewed) * 100)} % sues` : "aucune"} />
      </Card>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        {/* 3. Les fiches, rangées. */}
        <Card>
          <CardHeader title="Fiches de la semaine" description="Par business, puis l'école et le reste." />
          <div className="flex flex-col gap-5 px-5 pb-5 pt-4 sm:px-6">
            {w.groups.length ? (
              w.groups.map((g) => (
                <section key={g.key} className="flex flex-col gap-1">
                  <h3 className="flex items-center gap-2 text-[13px] font-medium text-muted">
                    {g.href ? (
                      <Link href={g.href} className="hover:text-text">
                        {g.label}
                      </Link>
                    ) : (
                      g.label
                    )}
                    <span className="text-faint">{g.items.length}</span>
                  </h3>
                  <ul className="flex flex-col">
                    {g.items.map((s) => (
                      <li key={s.id}>
                        <Link href={`/automatisations/pocket/${s.id}`} className="-mx-2 flex items-baseline gap-2 rounded-[10px] px-2 py-1.5 hover:bg-fill">
                          <span className="min-w-0 flex-1 truncate text-[14px]">{s.title}</span>
                          {s.topic ? <span className="hidden shrink-0 text-[12px] text-muted sm:inline">{s.topic}</span> : null}
                          <span className="shrink-0 text-[12px] text-faint">{time(s.at)}</span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </section>
              ))
            ) : (
              <EmptyState icon={<Mic />} title="Aucune fiche cette semaine" description="Tes enregistrements Pocket et tes notes rapides apparaîtront ici, rangés." />
            )}
          </div>
        </Card>

        <div className="flex min-w-0 flex-col gap-6">
          {/* 4. Tâches. */}
          <Card>
            <CardHeader title="Tâches" />
            <div className="flex flex-col gap-4 px-5 pb-5 pt-4 sm:px-6">
              {w.tasksLate.length ? (
                <section>
                  <h3 className="mb-1 text-[13px] font-medium text-danger">En retard</h3>
                  <ul className="flex flex-col gap-1 text-[14px]">
                    {w.tasksLate.slice(0, 8).map((t) => (
                      <li key={t.id} className="flex items-baseline gap-2">
                        <span className="min-w-0 flex-1 truncate">{t.title}</span>
                        <span className="shrink-0 text-[12px] text-muted">
                          {t.business ? `${t.business} · ` : ""}
                          {DAY.format(d(t.due))}
                        </span>
                      </li>
                    ))}
                  </ul>
                </section>
              ) : null}
              <section>
                <h3 className="mb-1 text-[13px] font-medium text-muted">Faites</h3>
                {w.tasksDone.length ? (
                  <ul className="flex flex-col gap-1 text-[14px]">
                    {w.tasksDone.slice(0, 10).map((t) => (
                      <li key={t.id} className="flex items-baseline gap-2">
                        <span className="min-w-0 flex-1 truncate text-muted line-through decoration-faint">{t.title}</span>
                        {t.business ? <span className="shrink-0 text-[12px] text-faint">{t.business}</span> : null}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-[13px] text-faint">Aucune tâche cochée cette semaine.</p>
                )}
              </section>
            </div>
          </Card>

          {/* 5. Cours manqués. */}
          <Card>
            <CardHeader title="Cours sans enregistrement" description="Créneaux passés de l'horaire, vacances exclues." />
            <div className="px-5 pb-5 pt-4 sm:px-6">
              {w.missed === null ? (
                <p className="text-[13px] text-muted">Le Pocket n&apos;est pas encore connecté : impossible de savoir.</p>
              ) : w.missed.length ? (
                <ul className="flex flex-col gap-1 text-[14px]">
                  {w.missed.map((m, i) => (
                    <li key={i} className="flex items-baseline gap-2">
                      <span className="min-w-0 flex-1 truncate">{m.course}</span>
                      <span className="shrink-0 text-[12px] text-muted">
                        {DAY.format(d(m.day))} · {m.starts}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-[13px] text-muted">Aucun : tous les cours de la semaine ont leur fiche (ou il n&apos;y en avait pas).</p>
              )}
            </div>
          </Card>
        </div>
      </div>

      {/* 6. Chiffres des business. */}
      {w.numbers.length ? (
        <Card>
          <CardHeader title="Tes business cette semaine" description="Chiffres relevés par les connecteurs, comparés à la même période la semaine d'avant." />
          <ul className="flex flex-col divide-y divide-border px-5 pb-3 pt-2 sm:px-6">
            {w.numbers.map((n) => {
              const change = n.visitors !== null && n.visitorsBefore ? Math.round(((n.visitors - n.visitorsBefore) / n.visitorsBefore) * 100) : null;
              return (
                <li key={n.id} className="flex flex-wrap items-baseline gap-x-4 gap-y-1 py-3">
                  <Link href={`/b/${n.slug}`} className="min-w-0 flex-1 basis-40 text-[15px] font-medium hover:underline">
                    {n.name}
                  </Link>
                  {n.visitors !== null ? (
                    <span className="tabular text-[14px]">
                      {nf.format(n.visitors)} visiteurs
                      {change !== null ? <span className={cn("ml-1.5 text-[12px]", change >= 0 ? "text-success" : "text-danger")}>{`${change >= 0 ? "+" : ""}${change} %`}</span> : null}
                    </span>
                  ) : null}
                  {n.revenue.map((r) => (
                    <span key={r.unit} className="tabular text-[14px]">
                      {nf.format(r.value)} {r.unit.toUpperCase()} encaissés
                    </span>
                  ))}
                </li>
              );
            })}
          </ul>
        </Card>
      ) : null}

      {/* 7. La semaine suivante. */}
      {w.current ? (
        <Card className={cn(weekend && "ring-1 ring-border-strong")}>
          <CardHeader
            title="Semaine prochaine"
            description={`Trois priorités pour la semaine du ${SHORT.format(d(w.nextMonday))}. Touche une idée pour l'ajouter, ou écris la tienne.`}
          />
          <div className="flex flex-col gap-4 px-5 pb-5 pt-4 sm:px-6">
            {w.nextPriorities.length ? (
              <ul className="flex flex-col divide-y divide-border">
                {w.nextPriorities.map((p) => (
                  <PriorityRow key={p.id} id={p.id} title={p.title} done={p.done} business={p.business_id ? (bizName.get(p.business_id) ?? null) : null} />
                ))}
              </ul>
            ) : null}
            {w.nextPriorities.length < 5 ? (
              <>
                {w.suggestions.length ? (
                  <div className="flex flex-col gap-2">
                    <p className="flex items-center gap-1.5 text-[12px] font-medium text-muted">
                      <Target className="size-3.5" /> Idées, d&apos;après ce qui t&apos;attend
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {w.suggestions.map((s) => (
                        <SuggestionChip key={s.title} week={w.nextMonday} title={s.title} business={s.business_id} why={s.why} />
                      ))}
                    </div>
                  </div>
                ) : null}
                <PriorityForm week={w.nextMonday} businesses={w.businesses} />
              </>
            ) : null}
          </div>
        </Card>
      ) : (
        <Link href="/semaine" className="flex items-center gap-1 self-start text-[13px] font-medium text-muted hover:text-text">
          Revenir à cette semaine <ArrowUpRight className="size-3.5" />
        </Link>
      )}
    </Page>
  );
}
