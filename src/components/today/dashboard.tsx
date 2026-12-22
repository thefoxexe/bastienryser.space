import Link from "next/link";
import { ArrowUpRight, BookOpen, ChevronRight, FileText, MapPin, Mic } from "lucide-react";
import { BusinessMark } from "@/components/business-mark";
import { Sparkline } from "@/components/charts/sparkline";
import { AutomationIcon } from "@/components/shell/automation-icon";
import { Card } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import type { ActivityItem, AutomationState, DayCourse, DayPause, NextCourse } from "@/lib/dashboard";
import { formatRelative } from "@/lib/format";
import { WEEKDAYS } from "@/lib/pocket-shared";

// Les blocs de l'accueil. Monochrome ; la couleur ne sert qu'aux statuts (vert actif, rouge erreur).

export function Panel({ title, action, children, className }: { title: string; action?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <Card className={cn("animate-rise overflow-hidden", className)}>
      <div className="flex items-center gap-2 px-5 pb-1 pt-5 sm:px-6">
        <h2 className="text-[17px] font-semibold">{title}</h2>
        <span className="ml-auto">{action}</span>
      </div>
      {children}
    </Card>
  );
}

function MoreLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link href={href} className="flex items-center gap-0.5 text-[13px] text-muted transition-colors hover:text-text">
      {children} <ChevronRight className="size-4" />
    </Link>
  );
}

// --- Ta journée -----------------------------------------------------------------------------------

function inLabel(min: number) {
  if (min <= 0) return "Maintenant";
  if (min < 60) return `Dans ${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return `Dans ${h} h${m ? ` ${String(m).padStart(2, "0")}` : ""}`;
}

function CourseState({ c }: { c: DayCourse }) {
  if (c.phase === "now") {
    return (
      <span className="mt-2 flex items-center gap-2.5">
        <span className="h-1 flex-1 overflow-hidden rounded-full bg-fill-strong">
          <span className="block h-full rounded-full bg-ink" style={{ width: `${Math.round(c.progress * 100)}%` }} />
        </span>
        <span className="tabular shrink-0 text-[12px] text-muted">{Math.round(c.progress * 100)} %</span>
      </span>
    );
  }
  if (c.phase === "next" || c.phase === "later") return <span className="mt-1 block text-[12px] text-muted">{inLabel(c.startsIn)}</span>;
  const r = c.recording;
  if (r?.status === "done" && r.notionUrl) {
    return (
      <a href={r.notionUrl} target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-1 text-[12px] font-medium text-success hover:underline">
        Fiche dans Notion <ArrowUpRight className="size-3" />
      </a>
    );
  }
  const label = !r
    ? "Enregistrement Pocket pas encore reçu"
    : r.status === "error"
      ? "Fiche en erreur"
      : r.status === "needs_review"
        ? "Enregistrement à ranger"
        : r.status === "done"
          ? "Traité"
          : "Fiche en préparation";
  return <span className={cn("mt-1 block text-[12px]", r?.status === "error" ? "text-danger" : "text-muted")}>{label}</span>;
}

const DAY_FMT = new Intl.DateTimeFormat("fr-CH", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const SHORT_FMT = new Intl.DateTimeFormat("fr-CH", { day: "numeric", month: "long", timeZone: "UTC" });
const dayLabel = (iso: string) => DAY_FMT.format(new Date(`${iso}T12:00:00Z`));

/** « lundi à 08:15 » cette semaine, « lundi 11 janvier à 08:15 » plus loin. */
function nextLabel(n: NonNullable<NextCourse>) {
  return `${n.soon ? WEEKDAYS[n.weekday - 1].toLowerCase() : dayLabel(n.date)} à ${n.starts}`;
}

export function DayCard({ courses, next, weekday, pause }: { courses: DayCourse[]; next: NextCourse; weekday: number; pause: DayPause }) {
  const left = courses.filter((c) => c.phase !== "past").length;
  return (
    <Panel title="Ta journée" action={<MoreLink href="/automatisations/ecole/horaire">Horaire</MoreLink>}>
      <p className="px-5 text-[13px] text-muted sm:px-6">
        {courses.length
          ? `${WEEKDAYS[weekday - 1]} · ${courses.length} cours${left && left < courses.length ? `, encore ${left}` : !left ? ", tous terminés" : ""}`
          : pause
            ? `${WEEKDAYS[weekday - 1]} · ${pause.label}${pause.ends ? ` jusqu'au ${SHORT_FMT.format(new Date(`${pause.ends}T12:00:00Z`))}` : ""}`
            : `${WEEKDAYS[weekday - 1]} · pas de cours aujourd'hui`}
      </p>
      {courses.length ? (
        <ol className="flex flex-col px-5 pb-5 pt-4 sm:px-6">
          {courses.map((c, i) => {
            const last = i === courses.length - 1;
            return (
              <li key={c.id} className="flex gap-3 sm:gap-4">
                <span className="tabular w-11 shrink-0 pt-[11px] text-right text-[12px] leading-tight text-muted">
                  <span className={cn("block", c.phase === "now" && "font-semibold text-text")}>{c.starts}</span>
                  <span className="block text-faint">{c.ends}</span>
                </span>
                {/* Fil du temps : point plein pour le cours en cours, cerclé pour le prochain. */}
                <span className="relative flex w-3 shrink-0 justify-center">
                  {!last ? <span className="absolute bottom-0 top-[22px] w-px bg-border" /> : null}
                  <span
                    className={cn(
                      "relative mt-[14px] size-2.5 rounded-full",
                      c.phase === "now" ? "bg-ink ring-4 ring-[color-mix(in_oklab,var(--ink)_15%,transparent)]" : c.phase === "next" ? "border-2 border-ink bg-surface" : c.phase === "past" ? "bg-fill-strong" : "border border-border-strong bg-surface",
                    )}
                  />
                </span>
                <div className={cn("mb-2.5 min-w-0 flex-1 rounded-[14px] px-3.5 py-2.5", c.phase === "now" ? "bg-fill" : "", !last && "mb-2.5")}>
                  <div className="flex items-start gap-2">
                    <p className={cn("min-w-0 flex-1 text-[14px] font-medium [overflow-wrap:anywhere]", c.phase === "past" && "text-muted")}>{c.name}</p>
                    {c.phase === "now" ? <span className="shrink-0 rounded-full bg-ink px-2 py-0.5 text-[11px] font-semibold text-ink-text">En cours</span> : null}
                  </div>
                  {c.location ? (
                    <p className="mt-0.5 flex items-center gap-1 text-[12px] text-faint">
                      <MapPin className="size-3 shrink-0" /> <span className="truncate">{c.location}</span>
                    </p>
                  ) : null}
                  <CourseState c={c} />
                </div>
              </li>
            );
          })}
        </ol>
      ) : (
        <div className="flex items-center gap-3 px-5 pb-5 pt-4 sm:px-6">
          <span className="grid size-10 shrink-0 place-items-center rounded-full bg-fill">
            <BookOpen className="size-[18px] text-muted" />
          </span>
          <p className="text-[13px] text-muted">
            {next ? (
              <>
                Prochain cours : <span className="font-medium text-text">{next.name}</span>, {nextLabel(next)}.
              </>
            ) : (
              pause
                ? "Pas de cours prévu : Pocket ne range rien dans l'école pendant cette période."
                : "Ton horaire est vide : ajoute tes cours pour que Pocket et Cyberlearn travaillent autour."
            )}
          </p>
        </div>
      )}
      {courses.length && next ? (
        <p className="border-t border-border px-5 py-3 text-[12px] text-muted sm:px-6">
          Ensuite : {next.name}, {nextLabel(next)}
        </p>
      ) : null}
    </Panel>
  );
}

// --- Automatisations ------------------------------------------------------------------------------

export function AutomationsCard({ items }: { items: AutomationState[] }) {
  if (!items.length) return null;
  return (
    <Panel title="Automatisations">
      <ul className="flex flex-col py-2">
        {items.map((a) => (
          <li key={a.key}>
            <Link href={a.href} className="flex items-center gap-3 px-5 py-2.5 transition-colors hover:bg-fill sm:px-6">
              <span className="relative grid size-9 shrink-0 place-items-center rounded-[10px] bg-ink text-ink-text">
                <AutomationIcon icon={a.icon} className="size-4 stroke-[1.75]" />
                <span
                  className={cn(
                    "absolute -bottom-0.5 -right-0.5 size-3 rounded-full border-2 border-surface",
                    a.tone === "on" ? "bg-success" : a.tone === "error" ? "bg-danger" : "bg-fill-strong",
                  )}
                  aria-hidden
                />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14px] font-medium">{a.label}</span>
                <span className={cn("line-clamp-2 block text-[12px]", a.tone === "error" ? "text-danger" : "text-muted")}>
                  {a.status}
                  {a.detail ? ` · ${a.detail}` : ""}
                </span>
              </span>
              <ChevronRight className="size-4 shrink-0 text-faint" />
            </Link>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

// --- Activité récente -----------------------------------------------------------------------------

const KIND_ICON = { recording: Mic, exam: BookOpen, docs: FileText } as const;

export function ActivityCard({ items }: { items: ActivityItem[] }) {
  return (
    <Panel title="Activité récente">
      {items.length ? (
        <ul className="flex flex-col pb-2 pt-1">
          {items.map((a) => {
            const Icon = KIND_ICON[a.kind];
            const inner = (
              <>
                <span className="relative mt-0.5 grid size-8 shrink-0 place-items-center rounded-full bg-fill">
                  <Icon className="size-3.5 text-muted" />
                  {a.tone !== "neutral" ? (
                    <span
                      className={cn("absolute -right-0.5 -top-0.5 size-2.5 rounded-full border-2 border-surface", a.tone === "success" ? "bg-success" : a.tone === "danger" ? "bg-danger" : "bg-warning")}
                      aria-hidden
                    />
                  ) : null}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline gap-2">
                    <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{a.title}</span>
                    <span className="shrink-0 text-[11px] text-faint">{formatRelative(a.at)}</span>
                  </span>
                  <span className="block truncate text-[12px] text-muted">{a.detail}</span>
                </span>
              </>
            );
            const cls = "flex items-start gap-3 px-5 py-2 transition-colors hover:bg-fill sm:px-6";
            return (
              <li key={a.id}>
                {a.external ? (
                  <a href={a.href} target="_blank" rel="noreferrer" className={cls}>
                    {inner}
                  </a>
                ) : (
                  <Link href={a.href} className={cls}>
                    {inner}
                  </Link>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="px-5 pb-5 pt-2 text-[13px] text-muted sm:px-6">Rien cette semaine : les fiches Pocket, les préparations d&apos;examen et les nouveaux fichiers de cours apparaîtront ici.</p>
      )}
    </Panel>
  );
}

// --- Business -------------------------------------------------------------------------------------

export type BizTile = { slug: string; name: string; logoUrl: string | null; last30: number | null; trend: number[]; alerts: number };

const chf = new Intl.NumberFormat("fr-CH", { style: "currency", currency: "CHF", maximumFractionDigits: 0 });

export function BusinessStrip({ items }: { items: BizTile[] }) {
  if (!items.length) return null;
  return (
    <section className="animate-rise flex flex-col gap-3">
      <h2 className="px-1 text-[17px] font-semibold">Tes business</h2>
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        {items.map((b) => (
          <Link key={b.slug} href={`/b/${b.slug}`} className="group">
            <Card className="flex h-full min-w-0 flex-col gap-3 p-4 transition-[box-shadow,transform] duration-300 ease-[var(--ease-apple)] group-hover:shadow-pop group-active:scale-[0.98] sm:p-5">
              <span className="flex items-center gap-2.5">
                <BusinessMark name={b.name} logoUrl={b.logoUrl} size="sm" />
                <span className="min-w-0 flex-1 truncate text-[14px] font-medium">{b.name}</span>
                {b.alerts ? <span className="tabular grid h-5 min-w-5 place-items-center rounded-full bg-danger px-1.5 text-[11px] font-semibold text-white">{b.alerts}</span> : null}
              </span>
              <span className="flex items-end justify-between gap-2">
                <span className="min-w-0">
                  <span className="block text-[11px] text-muted">Encaissé · 30 j</span>
                  {b.last30 !== null ? (
                    <span className="tabular block truncate text-[18px] font-semibold tracking-[-0.02em] sm:text-[20px]">{chf.format(b.last30)}</span>
                  ) : (
                    <span className="block text-[13px] text-faint">Pas encore branché</span>
                  )}
                </span>
                {b.trend.some((v) => v > 0) ? <Sparkline values={b.trend} className="h-8 w-16 shrink-0 sm:w-20" /> : null}
              </span>
            </Card>
          </Link>
        ))}
      </div>
    </section>
  );
}

// --- Révisions ------------------------------------------------------------------------------------

export function RevisionCard({
  due,
  doneToday,
  courses,
  exam,
}: {
  due: number;
  doneToday: number;
  courses: string[];
  exam: { course: string; daysLeft: number } | null;
}) {
  return (
    <Panel title="À réviser aujourd'hui" action={<MoreLink href="/revisions">Révisions</MoreLink>}>
      <div className="flex flex-col gap-3 px-5 pb-5 pt-2 sm:px-6">
        <p className="text-[14px]">
          {due ? (
            <>
              <span className="font-semibold">
                {due} carte{due > 1 ? "s" : ""}
              </span>
              {courses.length ? <span className="text-muted"> · {courses.join(", ")}</span> : null}
            </>
          ) : doneToday ? (
            <span className="text-muted">C&apos;est fait pour aujourd&apos;hui ({doneToday} carte{doneToday > 1 ? "s" : ""}).</span>
          ) : (
            <span className="text-muted">{courses.length ? `Au programme : ${courses.join(", ")}.` : "Rien à revoir aujourd'hui."}</span>
          )}
        </p>
        {exam ? (
          <p className="text-[12px] text-muted">
            Prochain examen : <span className="font-medium text-text">{exam.course}</span>, {exam.daysLeft === 0 ? "aujourd'hui" : exam.daysLeft === 1 ? "demain" : `dans ${exam.daysLeft} jours`}
          </p>
        ) : null}
        {due ? (
          <Link href="/revisions/seance" className="self-start rounded-full bg-ink px-4 py-1.5 text-[13px] font-medium text-ink-text hover:opacity-85">
            Commencer
          </Link>
        ) : null}
      </div>
    </Panel>
  );
}
