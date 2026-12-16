import type { Metadata } from "next";
import Link from "next/link";
import { ExternalLink, GraduationCap } from "lucide-react";
import { Badge, Card, CardHeader, EmptyState } from "@/components/ui";
import { listCourses, pocketSettings } from "@/lib/pocket";
import { cyberlearnState, EXAM_KINDS, listCyberlearnCourses, listDocuments, listExamPreps, sheetCounts } from "@/lib/school";
import { NotInstalled } from "../pocket/not-installed";
import { DocDrop, ExamForm } from "./client";

export const metadata: Metadata = { title: "École" };

const PREP = { queued: { label: "En file", tone: "neutral" }, processing: { label: "En cours", tone: "info" }, done: { label: "Dans Notion", tone: "success" }, error: { label: "Erreur", tone: "danger" } } as const;
const kindLabel = (k: string) => EXAM_KINDS.find((x) => x.id === k)?.label ?? k;
const day = (iso: string) => new Date(iso).toLocaleDateString("fr-CH", { timeZone: "Europe/Zurich", day: "numeric", month: "short" });

export default async function SchoolPage() {
  const [settings, cyber] = await Promise.all([pocketSettings(), cyberlearnState()]);
  if (!settings) return <NotInstalled />;
  if (!cyber) {
    return (
      <Card>
        <EmptyState icon={<GraduationCap />} title="École n'est pas encore installée" description="Il reste à appliquer la migration « school » sur Supabase (supabase/migrations/20261025004800_school.sql) et à redéployer la fonction « pocket »." />
      </Card>
    );
  }
  const [courses, docs, preps, sheets, remote] = await Promise.all([listCourses(), listDocuments(), listExamPreps(), sheetCounts(), listCyberlearnCourses()]);

  if (!courses.length) {
    return (
      <Card>
        <EmptyState
          icon={<GraduationCap />}
          title="Pas encore de branche"
          description="Tes branches viennent de ton horaire : importe-le (photo ou PDF) dans l'onglet Horaire, puis synchronise-le avec Notion."
          action={
            <Link href="/automatisations/ecole/horaire" className="text-[14px] font-medium underline-offset-2 hover:underline">
              Ouvrir l&apos;horaire
            </Link>
          }
        />
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {courses.map((c) => {
        const mine = docs.filter((d) => d.course_id === c.id);
        const ready = mine.filter((d) => d.status === "ready").length;
        const waiting = mine.filter((d) => d.status === "pending").length;
        const fromCyber = remote.filter((r) => r.course_id === c.id);
        const history = preps.filter((p) => p.course_id === c.id).slice(0, 5);
        const n = sheets.get(c.id) ?? 0;
        return (
          <Card key={c.id}>
            <CardHeader
              title={c.name}
              description={[
                `${n} séance${n > 1 ? "s" : ""} enregistrée${n > 1 ? "s" : ""}`,
                `${ready} support${ready > 1 ? "s" : ""} lu${ready > 1 ? "s" : ""}${waiting ? ` (${waiting} en attente)` : ""}`,
                fromCyber.length ? `Cyberlearn : ${fromCyber.map((r) => r.name).join(", ")}` : cyber.connected ? "pas relié à Cyberlearn" : null,
              ]
                .filter(Boolean)
                .join(" · ")}
              action={
                c.notion_url ? (
                  <a href={c.notion_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[13px] font-medium text-muted hover:text-text">
                    Notion <ExternalLink className="size-3.5" />
                  </a>
                ) : null
              }
            />
            <div className="grid gap-6 p-5 pt-4 sm:p-6 sm:pt-4 lg:grid-cols-[1fr_300px]">
              <div className="flex flex-col gap-3">
                <h3 className="text-[13px] font-medium text-muted">Préparer un examen</h3>
                {c.notion_page_id ? (
                  <ExamForm courseId={c.id} disabled={!n && !ready} />
                ) : (
                  <p className="text-[13px] text-muted">Ce cours n&apos;a pas encore de page Notion : synchronise l&apos;horaire (onglet Horaire).</p>
                )}
                {!n && !ready ? <p className="text-[13px] text-faint">Rien à réviser pour l&apos;instant : ni séance enregistrée, ni support lu.</p> : null}
                {history.length ? (
                  <ul className="flex flex-col divide-y divide-border">
                    {history.map((p) => (
                      <li key={p.id} className="flex items-center justify-between gap-3 py-2">
                        <span className="min-w-0">
                          <span className="block truncate text-[14px]">
                            {kindLabel(p.kind)}
                            {p.focus ? <span className="text-muted"> · {p.focus}</span> : null}
                          </span>
                          {p.error ? <span className="block text-[12px] text-danger">{p.error}</span> : <span className="block text-[12px] text-faint">{day(p.created_at)}</span>}
                        </span>
                        {p.status === "done" && p.notion_url ? (
                          <a href={p.notion_url} target="_blank" rel="noreferrer" className="inline-flex shrink-0 items-center gap-1 text-[13px] font-medium text-muted hover:text-text">
                            Ouvrir <ExternalLink className="size-3.5" />
                          </a>
                        ) : (
                          <Badge tone={PREP[p.status].tone}>{PREP[p.status].label}</Badge>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
              <div className="flex flex-col gap-3">
                <h3 className="text-[13px] font-medium text-muted">Déposer des supports</h3>
                <DocDrop courses={[{ id: c.id, name: c.name }]} courseId={c.id} />
              </div>
            </div>
          </Card>
        );
      })}
    </div>
  );
}
