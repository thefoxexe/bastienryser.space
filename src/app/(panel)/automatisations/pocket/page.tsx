import type { Metadata } from "next";
import Link from "next/link";
import { ExternalLink, Mic } from "lucide-react";
import { Badge, Card, CardHeader, EmptyState } from "@/components/ui";
import { listBusinesses } from "@/lib/data";
import { KIND_LABEL, listCourses, listRecordings, pocketSettings, type PocketStatus, type Recording } from "@/lib/pocket";
import { ClassifyForm, RecordingActions, RunNowButton, SimulateForm, type Target } from "./client";
import { NotInstalled } from "./not-installed";

export const metadata: Metadata = { title: "Pocket" };

const STATUS: Record<PocketStatus, { label: string; tone: "neutral" | "success" | "warning" | "danger" | "info" }> = {
  waiting: { label: "Retranscription en cours", tone: "neutral" },
  queued: { label: "En file", tone: "neutral" },
  processing: { label: "Fiche en cours", tone: "info" },
  needs_review: { label: "À ranger", tone: "warning" },
  done: { label: "Dans Notion", tone: "success" },
  error: { label: "Erreur", tone: "danger" },
  ignored: { label: "Ignoré", tone: "neutral" },
};

const BY = { horaire: "d'après l'horaire", ia: "par l'IA", toi: "par toi" } as const;

function when(r: Recording) {
  const d = new Date(r.recorded_at ?? r.created_at);
  return d.toLocaleString("fr-CH", { timeZone: "Europe/Zurich", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

export default async function PocketPage() {
  const settings = await pocketSettings();
  if (!settings) return <NotInstalled />;
  const [recordings, courses, businesses] = await Promise.all([listRecordings(), listCourses(), listBusinesses()]);
  const courseName = new Map(courses.map((c) => [c.id, c.name]));
  const bizName = new Map(businesses.map((b) => [b.id, b.name]));
  const courseTargets: Target[] = courses.map((c) => ({ value: `course:${c.id}`, label: c.name }));
  const bizTargets: Target[] = businesses.map((b) => ({ value: `business:${b.id}`, label: b.name }));
  const toSort = recordings.filter((r) => r.status === "needs_review");
  const rest = recordings.filter((r) => r.status !== "needs_review");
  const ready = settings.pocket && settings.notion;

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader
          title="Enregistrements"
          description={
            ready
              ? settings.enabled
                ? `Relevé tout seul après chaque cours de ton horaire, et une fois par heure pour le reste${settings.last_polled_at ? `, dernier passage ${new Date(settings.last_polled_at).toLocaleTimeString("fr-CH", { timeZone: "Europe/Zurich", hour: "2-digit", minute: "2-digit" })}` : ""}. Les cours deviennent une fiche dans Notion ; le reste est rangé par business et par sujet, avec sa fiche ici.`
                : "Relevé automatique en pause (Réglages)."
              : "Il manque des clés : connecte Pocket et Notion dans les réglages."
          }
          action={<RunNowButton disabled={!settings.pocket} />}
        />
        <div className="p-5 pt-4 sm:p-6 sm:pt-4">
          {!ready ? (
            <p className="mb-4 text-[13px] text-muted">
              <Link href="/automatisations/pocket/reglages" className="font-medium text-text underline-offset-2 hover:underline">
                Ouvrir les réglages
              </Link>{" "}
              · {settings.pocket ? "Pocket connecté" : "Pocket à connecter"} · {settings.notion ? "Notion connecté" : "Notion à connecter"}
            </p>
          ) : null}
          {settings.last_error ? <p className="mb-4 text-[13px] text-danger">Dernière erreur : {settings.last_error}</p> : null}

          {toSort.length ? (
            <div className="mb-6 flex flex-col gap-3">
              <h3 className="text-[13px] font-medium text-muted">À ranger ({toSort.length})</h3>
              {toSort.map((r) => (
                <div key={r.id} className="flex flex-col gap-3 rounded-[16px] bg-fill p-4">
                  <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                    <div className="min-w-0 flex-1 basis-56">
                      <Link href={`/automatisations/pocket/${r.id}`} className="line-clamp-2 text-[15px] font-medium hover:underline">
                        {r.title || "Sans titre"}
                      </Link>
                      <p className="text-[12px] text-muted">
                        {when(r)}
                        {r.reason ? ` · ${r.reason}` : ""}
                      </p>
                    </div>
                    <RecordingActions id={r.id} status={r.status} />
                  </div>
                  <ClassifyForm
                    id={r.id}
                    kind={r.kind ?? (r.course_id ? "cours" : r.business_id ? "reunion" : null)}
                    target={r.course_id ? `course:${r.course_id}` : r.business_id ? `business:${r.business_id}` : ""}
                    courses={courseTargets}
                    businesses={bizTargets}
                  />
                </div>
              ))}
            </div>
          ) : null}

          {rest.length ? (
            <ul className="flex flex-col divide-y divide-border">
              {rest.map((r) => {
                const s = r.status === "done" && !r.notion_url ? { label: "Fiche dans l'app", tone: "neutral" as const } : STATUS[r.status];
                const where = r.course_id ? courseName.get(r.course_id) : r.business_id ? bizName.get(r.business_id) : null;
                return (
                  <li key={r.id} className="flex flex-col gap-1.5 py-3 sm:flex-row sm:items-center sm:gap-4">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link href={`/automatisations/pocket/${r.id}`} className="min-w-0 text-[14px] font-medium [overflow-wrap:anywhere] hover:underline">
                          {r.title || "Sans titre"}
                        </Link>
                        <Badge tone={s.tone}>{s.label}</Badge>
                        {r.source === "test" ? <Badge>Test</Badge> : r.source === "note" ? <Badge>Note</Badge> : null}
                      </div>
                      <p className="text-[12px] text-muted">
                        {when(r)}
                        {r.duration_s ? ` · ${Math.round(r.duration_s / 60)} min` : ""}
                        {r.kind ? ` · ${KIND_LABEL[r.kind]}` : ""}
                        {where ? ` · ${where}` : ""}
                        {r.topic ? ` · ${r.topic}` : ""}
                        {r.classified_by ? ` (${BY[r.classified_by]})` : ""}
                        {r.tasks_created ? ` · ${r.tasks_created} tâche${r.tasks_created > 1 ? "s" : ""} créée${r.tasks_created > 1 ? "s" : ""}` : ""}
                      </p>
                      {r.error ? <p className="text-[12px] text-danger">{r.error}</p> : null}
                      {r.result?.summary ? <p className="mt-1 line-clamp-2 text-[13px] text-muted">{r.result.summary.replace(/\*\*/g, "")}</p> : null}
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {r.notion_url ? (
                        <a href={r.notion_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[13px] font-medium text-muted hover:text-text">
                          Notion <ExternalLink className="size-3.5" />
                        </a>
                      ) : null}
                      <RecordingActions id={r.id} status={r.status} />
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : !toSort.length ? (
            <EmptyState icon={<Mic />} title="Aucun enregistrement" description="Ils arriveront ici dès que le Pocket sera connecté. En attendant, essaie le circuit avec une simulation." />
          ) : null}
        </div>
      </Card>

      <Card>
        <CardHeader title="Simuler un enregistrement" description="Pour tout essayer avant d'avoir le Pocket : colle un texte, il est rangé et mis en fiche comme un vrai." />
        <div className="p-5 pt-4 sm:p-6 sm:pt-4">
          <SimulateForm />
        </div>
      </Card>
    </div>
  );
}
