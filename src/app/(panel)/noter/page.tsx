import type { Metadata } from "next";
import Link from "next/link";
import { ChevronRight, Loader2 } from "lucide-react";
import { Page } from "@/components/shell/page";
import { Badge, Card, PageHeader } from "@/components/ui";
import { listBusinesses } from "@/lib/data";
import { KIND_LABEL } from "@/lib/pocket";
import { createClient } from "@/lib/supabase/server";
import { NoteForm } from "./client";

export const metadata: Metadata = { title: "Noter" };
export const dynamic = "force-dynamic";

/** Texte partagé depuis une autre app (Android : « Partager vers Bastien's Space »). */
function shared(sp: Record<string, string | string[] | undefined>) {
  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string).trim() : "");
  return [one("title"), one("text"), one("url")].filter(Boolean).join("\n").slice(0, 20_000);
}

export default async function NotePage({ searchParams }: PageProps<"/noter">) {
  const initial = shared(await searchParams);
  const supabase = await createClient();
  const [{ data: notes }, businesses] = await Promise.all([
    supabase.from("pocket_recordings").select("id, title, transcript, status, kind, topic, business_id, created_at, tasks_created").eq("source", "note").order("created_at", { ascending: false }).limit(8),
    listBusinesses(),
  ]);
  const biz = new Map(businesses.map((b) => [b.id, b.name]));

  return (
    <Page className="max-w-[720px]">
      <PageHeader title="Noter" description="Écris ou dicte en une phrase. L'IA range la note dans le bon business, avec un sujet, et crée les tâches qu'elle contient." />
      <Card className="p-4 sm:p-5">
        <NoteForm initial={initial} />
      </Card>

      {notes?.length ? (
        <section className="flex flex-col gap-2">
          <h2 className="px-1 text-[13px] font-medium text-muted">Dernières notes</h2>
          <Card className="p-2">
            <ul className="flex flex-col">
              {notes.map((n) => {
                const pending = ["queued", "processing", "waiting"].includes(n.status);
                const where = [n.business_id ? biz.get(n.business_id) : null, n.topic].filter(Boolean).join(" · ");
                return (
                  <li key={n.id}>
                    <Link href={`/automatisations/pocket/${n.id}`} className="flex items-center gap-3 rounded-[12px] px-3 py-2.5 hover:bg-fill">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[14px]">{n.title || (n.transcript ?? "").slice(0, 90)}</span>
                        <span className="flex items-center gap-1.5 text-[12px] text-muted">
                          {pending ? (
                            <>
                              <Loader2 className="size-3 animate-spin" /> Rangement en cours
                            </>
                          ) : n.status === "done" ? (
                            <>
                              {n.kind ? KIND_LABEL[n.kind as keyof typeof KIND_LABEL] : "Note"}
                              {where ? ` · ${where}` : ""}
                              {n.tasks_created ? ` · ${n.tasks_created} tâche${n.tasks_created > 1 ? "s" : ""} créée${n.tasks_created > 1 ? "s" : ""}` : ""}
                            </>
                          ) : null}
                        </span>
                      </span>
                      {n.status === "needs_review" ? <Badge tone="warning">À ranger</Badge> : n.status === "error" ? <Badge tone="danger">Erreur</Badge> : null}
                      <ChevronRight className="size-4 shrink-0 text-faint" />
                    </Link>
                  </li>
                );
              })}
            </ul>
          </Card>
        </section>
      ) : null}
    </Page>
  );
}
