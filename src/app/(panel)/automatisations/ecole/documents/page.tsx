import type { Metadata } from "next";
import { ExternalLink, FileText } from "lucide-react";
import { Badge, Card, CardHeader, EmptyState } from "@/components/ui";
import { listCourses } from "@/lib/pocket";
import { cyberlearnState, DOC_STATUS, listDocuments, type CourseDoc } from "@/lib/school";
import { DocActions, DocDrop, ReadNowButton, RetryErrorsButton } from "../client";

export const metadata: Metadata = { title: "Documents · École" };

const size = (b: number) => (b > 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} Mo` : `${Math.max(1, Math.round(b / 1024))} Ko`);
const day = (iso: string) => new Date(iso).toLocaleDateString("fr-CH", { timeZone: "Europe/Zurich", day: "numeric", month: "short", year: "numeric" });

function DocRow({ d }: { d: CourseDoc }) {
  const st = DOC_STATUS[d.status];
  return (
    <li className="group flex items-center gap-3 py-2.5">
      <FileText className="size-4 shrink-0 text-muted" />
      <span className="min-w-0 flex-1">
        {d.url ? (
          <a href={d.url} target="_blank" rel="noreferrer" className="inline-flex max-w-full items-center gap-1 text-[14px] hover:underline">
            <span className="truncate">{d.filename}</span>
            <ExternalLink className="size-3 shrink-0 text-faint" />
          </a>
        ) : (
          <span className="block truncate text-[14px]">{d.filename}</span>
        )}
        <span className="block truncate text-[12px] text-faint">
          {[d.source === "cyberlearn" ? "Cyberlearn" : "Déposé", d.section, d.pages ? `${d.pages} p.` : null, d.size ? size(d.size) : null, day(d.modified_at ?? d.created_at)].filter(Boolean).join(" · ")}
        </span>
        {d.error ? <span className="block truncate text-[12px] text-danger">{d.error}</span> : null}
      </span>
      <Badge tone={st.tone}>{st.label}</Badge>
      <DocActions id={d.id} status={d.status} />
    </li>
  );
}

export default async function DocumentsPage() {
  const cyber = await cyberlearnState();
  if (!cyber) return null;
  const [courses, docs] = await Promise.all([listCourses(), listDocuments()]);
  const groups = [
    ...courses.map((c) => ({ id: c.id, name: c.name, docs: docs.filter((d) => d.course_id === c.id) })),
    { id: "none", name: "Sans branche", docs: docs.filter((d) => !d.course_id) },
  ].filter((g) => g.docs.length);
  const pending = docs.filter((d) => d.status === "pending").length;
  const errors = docs.filter((d) => d.status === "error").length;

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader
          title="Déposer des supports"
          description="Les PDF du prof, tes notes, des séries d'exercices : l'IA lit leur texte et s'en sert pour les fiches de séance (formules et termes exacts) et pour préparer tes examens."
        />
        <div className="p-5 pt-4 sm:p-6 sm:pt-4">
          <DocDrop courses={courses.map((c) => ({ id: c.id, name: c.name }))} />
        </div>
      </Card>

      <Card>
        <CardHeader
          title="Tous les documents"
          description={`${docs.filter((d) => d.status === "ready").length} lus${pending ? `, ${pending} en attente (lus par paquets toutes les 15 minutes)` : ""}${errors ? `, ${errors} en erreur` : ""}. Les PDF scannés sans texte, les présentations et les vidéos sont listés, mais pas lus.`}
          action={
            <div className="flex flex-wrap gap-2">
              {pending ? <ReadNowButton /> : null}
              {errors ? <RetryErrorsButton /> : null}
            </div>
          }
        />
        <div className="p-5 pt-2 sm:p-6 sm:pt-2">
          {groups.length ? (
            <div className="flex flex-col gap-6">
              {groups.map((g) => (
                <section key={g.id}>
                  <h3 className="text-[13px] font-medium text-muted">
                    {g.name} · {g.docs.length}
                  </h3>
                  <ul className="flex flex-col divide-y divide-border">
                    {g.docs.map((d) => (
                      <DocRow key={d.id} d={d} />
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          ) : (
            <EmptyState icon={<FileText />} title="Aucun document" description={cyber.connected ? "Rien de Cyberlearn pour l'instant : relie tes cours dans l'onglet Cyberlearn." : "Dépose des PDF ci-dessus, ou connecte Cyberlearn pour les récupérer chaque nuit."} />
          )}
        </div>
      </Card>
    </div>
  );
}
