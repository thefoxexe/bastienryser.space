import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ArrowLeft, ExternalLink } from "lucide-react";
import { SheetView } from "@/components/pocket/sheet";
import { Badge, ButtonLink, Card } from "@/components/ui";
import { listBusinesses } from "@/lib/data";
import { getRecording, KIND_LABEL, listCourses } from "@/lib/pocket";
import { ClassifyForm, RecordingActions, type Target } from "../client";

export const metadata: Metadata = { title: "Fiche Pocket" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BY = { horaire: "d'après l'horaire", ia: "par l'IA", toi: "par toi" } as const;

export default async function RecordingPage({ params }: PageProps<"/automatisations/pocket/[id]">) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const [r, courses, businesses] = await Promise.all([getRecording(id), listCourses(), listBusinesses()]);
  if (!r) notFound();
  const course = r.course_id ? courses.find((c) => c.id === r.course_id) : null;
  const biz = r.business_id ? businesses.find((b) => b.id === r.business_id) : null;
  const when = new Date(r.recorded_at ?? r.created_at).toLocaleString("fr-CH", {
    timeZone: "Europe/Zurich",
    weekday: "long",
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
  });
  const courseTargets: Target[] = courses.map((c) => ({ value: `course:${c.id}`, label: c.name }));
  const bizTargets: Target[] = businesses.map((b) => ({ value: `business:${b.id}`, label: b.name }));

  return (
    <div className="flex flex-col gap-6">
      <ButtonLink href="/automatisations/pocket" variant="ghost" size="sm" className="self-start">
        <ArrowLeft /> Enregistrements
      </ButtonLink>
      <Card className="flex flex-col gap-6 p-5 sm:p-8">
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {r.kind ? <Badge>{KIND_LABEL[r.kind]}</Badge> : null}
            {biz ? <Badge>{biz.name}</Badge> : null}
            {course ? <Badge>{course.name}</Badge> : null}
            {r.topic ? <Badge>{r.topic}</Badge> : null}
            {r.status === "needs_review" ? <Badge tone="warning">À ranger</Badge> : r.status === "error" ? <Badge tone="danger">Erreur</Badge> : null}
          </div>
          <h2 className="text-[24px] font-semibold leading-tight tracking-[-0.02em] [overflow-wrap:anywhere] sm:text-[28px]">{r.result?.title || r.title || "Sans titre"}</h2>
          <p className="text-[13px] text-muted">
            {when}
            {r.duration_s ? ` · ${Math.round(r.duration_s / 60)} min` : ""}
            {r.classified_by ? ` · rangé ${BY[r.classified_by]}` : ""}
            {r.tasks_created ? ` · ${r.tasks_created} tâche${r.tasks_created > 1 ? "s" : ""} ajoutée${r.tasks_created > 1 ? "s" : ""}` : ""}
          </p>
          <div className="flex flex-wrap items-center gap-3">
            {r.notion_url ? (
              <a href={r.notion_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[13px] font-medium text-muted hover:text-text">
                Ouvrir dans Notion <ExternalLink className="size-3.5" />
              </a>
            ) : null}
            <RecordingActions id={r.id} status={r.status} />
          </div>
          {r.error ? <p className="text-[13px] text-danger">{r.error}</p> : null}
        </div>

        {r.result && r.status === "done" ? (
          <SheetView sheet={r.result} transcript={r.transcript} />
        ) : (
          <p className="text-[14px] text-muted">
            {r.status === "needs_review"
              ? `Pas encore de fiche : ${r.reason ?? "choisis où le ranger"}`
              : r.status === "error"
                ? "La fiche n'a pas pu être écrite. Réessaie, ou range-le toi-même ci-dessous."
                : "La fiche s'écrit, reviens dans un instant."}
          </p>
        )}
      </Card>

      <Card className="flex flex-col gap-3 p-5 sm:p-6">
        <div>
          <h3 className="text-[15px] font-semibold">{r.status === "needs_review" ? "Ranger" : "Mal rangé ?"}</h3>
          <p className="text-[13px] text-muted">Choisis le type et le dossier : la fiche se réécrit. Un cours va dans Notion, le reste reste ici.</p>
        </div>
        <ClassifyForm
          id={r.id}
          kind={r.kind ?? (r.course_id ? "cours" : r.business_id ? "reunion" : null)}
          target={r.course_id ? `course:${r.course_id}` : r.business_id ? `business:${r.business_id}` : ""}
          courses={courseTargets}
          businesses={bizTargets}
        />
      </Card>
    </div>
  );
}
