import type { Metadata } from "next";
import { GraduationCap } from "lucide-react";
import { Card, EmptyState } from "@/components/ui";
import { listCourses, pocketSettings } from "@/lib/pocket";
import { cyberlearnState, listDocuments, listExamPreps, sheetCounts } from "@/lib/school";
import { NotInstalled } from "../pocket/not-installed";
import { Finder } from "./finder";

export const metadata: Metadata = { title: "École" };

/** Les branches, façon Finder : dans chacune, trois dossiers pour préparer un examen, ses documents et sa page Notion. */
export default async function SchoolPage() {
  const [settings, cyber] = await Promise.all([pocketSettings(), cyberlearnState()]);
  if (!settings) return <NotInstalled />;
  if (!cyber) {
    return (
      <Card>
        <EmptyState icon={<GraduationCap />} title="École n'est pas encore installée" description="Il reste à appliquer la migration « school » sur Supabase et à redéployer la fonction « pocket »." />
      </Card>
    );
  }
  const [courses, docs, preps, sheets] = await Promise.all([listCourses(), listDocuments(), listExamPreps(), sheetCounts()]);
  return <Finder branches={courses.map((c) => ({ id: c.id, name: c.name, notionUrl: c.notion_url, sessions: sheets.get(c.id) ?? 0 }))} docs={docs} preps={preps} />;
}
