import type { Metadata } from "next";
import { ExternalLink } from "lucide-react";
import { Card, CardHeader } from "@/components/ui";
import { listBreaks, listCourses, listSlots, pocketSettings, WEEKDAYS } from "@/lib/pocket";
import { TIME_ZONE } from "@/lib/format";
import { BreakForm, DeleteBreakButton, DeleteCourseButton, DeleteSlotButton, ScheduleImport, ScheduleNotionSync, SlotForm } from "../../pocket/client";
import { NotInstalled } from "../../pocket/not-installed";

export const metadata: Metadata = { title: "Horaire · École" };

const hm = (t: string) => t.slice(0, 5);
const longDate = (d: string) => new Intl.DateTimeFormat("fr-CH", { timeZone: "UTC", weekday: "short", day: "numeric", month: "long", year: "numeric" }).format(new Date(`${d}T00:00:00Z`));

/** « https://www.notion.so/Semestre-5-1a2b… » → « Semestre 5 ». */
function titleFromUrl(url: string) {
  const last = decodeURIComponent(url.split("?")[0].split("/").pop() ?? "");
  const name = last.replace(/-?[0-9a-f]{32}$/i, "").replace(/-/g, " ").trim();
  return name || "ta page de semestre";
}

export default async function SchedulePage() {
  const settings = await pocketSettings();
  if (!settings) return <NotInstalled />;
  const [courses, slots, breaks] = await Promise.all([listCourses(), listSlots(), listBreaks()]);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE }).format(new Date());
  const name = new Map(courses.map((c) => [c.id, c.name]));
  const days = WEEKDAYS.map((label, i) => ({ label, slots: slots.filter((s) => s.weekday === i + 1) })).filter((d, i) => i < 5 || d.slots.length);

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader title="Dans Notion" description="Chaque cours a sa page dans ton semestre (dans « Branches » s'il y en a une) : son horaire, un « Résumé du cours » réécrit après chaque séance, puis l'historique des enregistrements par date." />
        <div className="p-5 pt-4 sm:p-6 sm:pt-4">
          <ScheduleNotionSync
            connected={settings.notion}
            current={settings.notion_courses_url ? { title: titleFromUrl(settings.notion_courses_url), url: settings.notion_courses_url } : null}
            courses={courses.length}
            linkedCourses={courses.filter((c) => c.notion_page_id).length}
          />
        </div>
      </Card>

      <Card>
        <CardHeader
          title="Ta semaine"
          description="Un enregistrement qui commence pendant un créneau (dès 10 minutes avant le début, jusqu'à la fin) est rangé dans ce cours, sans IA. Hors créneau, l'IA devine ; si elle hésite, il t'attend dans « À ranger »."
        />
        <div className="grid gap-3 p-5 pt-4 sm:grid-cols-2 sm:p-6 sm:pt-4 lg:grid-cols-5">
          {days.map((d) => (
            <div key={d.label} className="flex flex-col gap-1.5">
              <h3 className="text-[13px] font-medium text-muted">{d.label}</h3>
              {d.slots.length ? (
                d.slots.map((s) => (
                  <div key={s.id} className="group flex items-start justify-between gap-1 rounded-[12px] bg-fill px-3 py-2">
                    <div className="min-w-0">
                      <p className="tabular text-[12px] text-muted">
                        {hm(s.starts)} – {hm(s.ends)}
                      </p>
                      <p className="truncate text-[14px] font-medium">{name.get(s.course_id) ?? "Cours"}</p>
                      {s.location ? <p className="truncate text-[12px] text-faint">{s.location}</p> : null}
                    </div>
                    <DeleteSlotButton id={s.id} />
                  </div>
                ))
              ) : (
                <p className="rounded-[12px] px-3 py-2 text-[13px] text-faint">Libre</p>
              )}
            </div>
          ))}
        </div>
        <div className="border-t border-border p-5 sm:p-6">
          <SlotForm courses={courses.map((c) => c.name)} />
        </div>
      </Card>

      <Card>
        <CardHeader
          title="Vacances et fin de semestre"
          description="Les jours sans école : l'horaire ne compte pas. Un enregistrement fait pendant ces jours n'est jamais rangé tout seul dans un cours (s'il y ressemble, il t'attend dans « À ranger »), et Pocket et Cyberlearn ne sont plus relevés autour des cours. Sans date de fin : jusqu'à nouvel ordre."
        />
        <div className="flex flex-col gap-4 p-5 pt-4 sm:p-6 sm:pt-4">
          {breaks.length ? (
            <ul className="flex flex-col divide-y divide-border">
              {breaks.map((b) => {
                const now = b.starts <= today && (!b.ends || b.ends >= today);
                const past = !!b.ends && b.ends < today;
                return (
                  <li key={b.id} className="flex items-center gap-3 py-2.5">
                    <div className="min-w-0 flex-1">
                      <p className={past ? "text-[14px] font-medium text-muted" : "text-[14px] font-medium"}>
                        {b.label}
                        {now ? <span className="ml-2 rounded-full bg-ink px-2 py-0.5 align-middle text-[11px] font-semibold text-ink-text">En ce moment</span> : null}
                      </p>
                      <p className="text-[12px] text-muted">
                        {b.ends ? `Du ${longDate(b.starts)} au ${longDate(b.ends)}` : `Dès le ${longDate(b.starts)}, jusqu'à nouvel ordre`}
                      </p>
                    </div>
                    <DeleteBreakButton id={b.id} />
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-[13px] text-muted">Aucune période : l&apos;horaire compte tous les jours.</p>
          )}
          <BreakForm />
        </div>
      </Card>

      <Card>
        <CardHeader title="Importer depuis une photo ou un PDF" description="Une capture de ton horaire suffit : l'IA en tire les créneaux, tu vérifies, puis tu enregistres. Le PDF demande Claude." />
        <div className="p-5 pt-4 sm:p-6 sm:pt-4">
          <ScheduleImport />
        </div>
      </Card>

      <Card>
        <CardHeader title="Cours" description="Chaque cours a son dossier Notion. Sans dossier, les fiches vont dans la page « à classer » (onglet Notion)." />
        <div className="p-5 pt-2 sm:p-6 sm:pt-2">
          {courses.length ? (
            <ul className="flex flex-col divide-y divide-border">
              {courses.map((c) => (
                <li key={c.id} className="flex items-center justify-between gap-3 py-2.5">
                  <p className="min-w-0 truncate text-[14px] font-medium">{c.name}</p>
                  <div className="flex shrink-0 items-center gap-2">
                    {c.notion_url ? (
                      <a href={c.notion_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[13px] font-medium text-muted hover:text-text">
                        Dossier Notion <ExternalLink className="size-3.5" />
                      </a>
                    ) : (
                      <span className="text-[13px] text-faint">Pas de dossier</span>
                    )}
                    <DeleteCourseButton id={c.id} name={c.name} />
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="py-3 text-[13px] text-muted">Les cours se créent en ajoutant un créneau.</p>
          )}
        </div>
      </Card>
    </div>
  );
}
