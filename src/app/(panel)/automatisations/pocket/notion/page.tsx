import type { Metadata } from "next";
import { ExternalLink } from "lucide-react";
import { Card, CardHeader } from "@/components/ui";
import { listBusinesses } from "@/lib/data";
import { listCourses, pocketSettings } from "@/lib/pocket";
import { NotionBrowser, SyncFoldersButton, UnlinkButton, type Target } from "../client";
import { NotInstalled } from "../not-installed";

export const metadata: Metadata = { title: "Notion · Pocket" };

type Row = { target: string; label: string; hint: string; url: string | null };

export default async function NotionPage() {
  const settings = await pocketSettings();
  if (!settings) return <NotInstalled />;
  const [courses, businesses] = await Promise.all([listCourses(), listBusinesses()]);
  const rows: Row[] = [
    { target: "courses", label: "Page des cours", hint: "Chaque cours y reçoit son dossier (ex. Semestre 5)", url: settings.notion_courses_url },
    { target: "inbox", label: "À classer", hint: "Tout ce qui n'a pas de dossier", url: settings.notion_inbox_url },
    ...courses.map((c) => ({ target: `course:${c.id}`, label: c.name, hint: "Cours", url: c.notion_url })),
    ...businesses.map((b) => ({ target: `business:${b.id}`, label: b.name, hint: "Réunions et idées", url: b.notion_url ?? null })),
  ];
  const targets: Target[] = rows.map((r) => ({
    value: r.target,
    label: r.target === "courses" ? "Page des cours (semestre)" : r.target === "inbox" ? "À classer" : r.target.startsWith("course:") ? `Cours · ${r.label}` : `Business · ${r.label}`,
  }));

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
      <Card>
        <CardHeader
          title="Dossiers"
          description="Où chaque fiche atterrit dans Notion. Relie ta page de semestre à « Page des cours » : chaque cours de ton horaire y reçoit son dossier, et une sous-page du même nom déjà présente est reprise."
        />
        {settings.notion_courses_url ? (
          <div className="px-5 pt-3 sm:px-6">
            <SyncFoldersButton />
          </div>
        ) : null}
        <ul className="flex flex-col divide-y divide-border p-5 pt-2 sm:p-6 sm:pt-2">
          {rows.map((r) => (
            <li key={r.target} className="flex items-center justify-between gap-3 py-2.5">
              <div className="min-w-0">
                <p className="truncate text-[14px] font-medium">{r.label}</p>
                <p className="text-[12px] text-faint">{r.hint}</p>
              </div>
              {r.url ? (
                <div className="flex shrink-0 items-center gap-1">
                  <a href={r.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[13px] font-medium text-muted hover:text-text">
                    Ouvrir <ExternalLink className="size-3.5" />
                  </a>
                  <UnlinkButton target={r.target} />
                </div>
              ) : (
                <span className="shrink-0 text-[13px] text-faint">Non relié</span>
              )}
            </li>
          ))}
        </ul>
      </Card>

      <Card>
        <CardHeader
          title="Chercher dans Notion"
          description={settings.notion ? "Trouve une page, ouvre-la, ou fais-en le dossier d'un cours ou d'un business." : "Connecte d'abord Notion dans les réglages."}
        />
        <div className="p-5 pt-4 sm:p-6 sm:pt-4">
          <NotionBrowser targets={targets} connected={settings.notion} />
        </div>
      </Card>
    </div>
  );
}
