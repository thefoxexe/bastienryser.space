import Link from "next/link";
import { ChevronRight, Mic } from "lucide-react";
import { KIND_LABEL } from "@/lib/pocket-shared";
import type { PocketSheet, Recording } from "@/lib/pocket";

// Une fiche Pocket lue dans l'app (réunions, idées, notes : elles ne vont plus dans Notion).

/** Le **gras** des fiches, sans autre mise en forme. */
export function Rich({ text }: { text: string }) {
  const parts = text.split(/\*\*(.+?)\*\*/g);
  return <>{parts.map((p, i) => (i % 2 ? <strong key={i} className="font-semibold text-text">{p}</strong> : p))}</>;
}

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-[15px] font-semibold">{title}</h3>
      {children}
    </section>
  );
}

function Points({ items }: { items: string[] }) {
  return (
    <ul className="flex flex-col gap-1.5 text-[14px] leading-relaxed text-muted">
      {items.map((p, i) => (
        <li key={i} className="flex gap-2.5">
          <span className="mt-[9px] size-1 shrink-0 rounded-full bg-faint" />
          <span className="min-w-0 [overflow-wrap:anywhere]">
            <Rich text={p} />
          </span>
        </li>
      ))}
    </ul>
  );
}

export function SheetView({ sheet, transcript }: { sheet: Partial<PocketSheet>; transcript: string | null }) {
  const tasks = sheet.tasks ?? [];
  return (
    <div className="flex flex-col gap-6">
      {sheet.summary ? (
        <p className="rounded-[16px] bg-fill px-4 py-3.5 text-[14px] leading-relaxed sm:px-5">
          <Rich text={sheet.summary} />
        </p>
      ) : null}
      {sheet.decisions?.length ? (
        <Block title="Décisions">
          <Points items={sheet.decisions} />
        </Block>
      ) : null}
      {tasks.length ? (
        <Block title="À faire">
          <ul className="flex flex-col gap-1.5 text-[14px]">
            {tasks.map((t, i) => (
              <li key={i} className="flex items-start gap-2.5">
                <span className="mt-[3px] size-3.5 shrink-0 rounded-[4px] border border-border-strong" />
                <span className="min-w-0 flex-1">
                  <Rich text={t.title} />
                  {t.due ? <span className="text-muted"> · pour le {t.due.split("-").reverse().join(".")}</span> : null}
                </span>
              </li>
            ))}
          </ul>
        </Block>
      ) : null}
      {(sheet.sections ?? []).map((s, i) => (
        <Block key={i} title={s.heading}>
          <Points items={s.points} />
        </Block>
      ))}
      {sheet.terms?.length ? (
        <Block title="Définitions">
          <Points items={sheet.terms.map((t) => `**${t.term}** : ${t.definition}`)} />
        </Block>
      ) : null}
      {sheet.questions?.length ? (
        <Block title="Questions">
          <Points items={sheet.questions} />
        </Block>
      ) : null}
      {transcript ? (
        <details className="group rounded-[16px] border border-border">
          <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 text-[14px] font-medium">
            <ChevronRight className="size-4 text-muted transition-transform group-open:rotate-90" /> Retranscription complète
          </summary>
          <p className="max-h-[60vh] overflow-y-auto whitespace-pre-wrap px-4 pb-4 text-[13px] leading-relaxed text-muted">{transcript}</p>
        </details>
      ) : null}
    </div>
  );
}

function when(r: Recording) {
  return new Date(r.recorded_at ?? r.created_at).toLocaleString("fr-CH", { timeZone: "Europe/Zurich", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

/** Liste compacte de fiches (page d'un business). */
export function RecordingList({ items }: { items: Recording[] }) {
  return (
    <ul className="flex flex-col">
      {items.map((r) => (
        <li key={r.id}>
          <Link href={`/automatisations/pocket/${r.id}`} className="-mx-2 flex items-start gap-3 rounded-[12px] px-2 py-2.5 transition-colors hover:bg-fill">
            <span className="grid size-8 shrink-0 place-items-center rounded-full bg-fill">
              <Mic className="size-4 text-muted" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[14px] font-medium">{r.title || "Sans titre"}</span>
              <span className="block text-[12px] text-muted">
                {when(r)}
                {r.kind ? ` · ${KIND_LABEL[r.kind]}` : ""}
                {r.topic ? ` · ${r.topic}` : ""}
              </span>
              {r.result?.summary ? <span className="mt-0.5 line-clamp-2 block text-[13px] text-muted">{r.result.summary.replace(/\*\*/g, "")}</span> : null}
            </span>
            <ChevronRight className="mt-2 size-4 shrink-0 text-faint" />
          </Link>
        </li>
      ))}
    </ul>
  );
}
