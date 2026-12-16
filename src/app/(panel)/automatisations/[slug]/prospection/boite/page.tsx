import type { Metadata } from "next";
import Link from "next/link";
import { CornerDownLeft, Inbox, Send } from "lucide-react";
import { Badge, Card, EmptyState } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import { getBusiness } from "@/lib/data";
import { formatDateTime } from "@/lib/format";
import { inbox } from "@/lib/prospects";

export const metadata: Metadata = { title: "Boîte mail" };

const LABEL: Record<string, { text: string; tone: "success" | "neutral" | "warning" | "danger" }> = {
  interested: { text: "Intéressé", tone: "success" },
  not_now: { text: "Plus tard", tone: "warning" },
  not_interested: { text: "Pas intéressé", tone: "neutral" },
  stop: { text: "Stop", tone: "danger" },
  auto_reply: { text: "Automatique", tone: "neutral" },
  other: { text: "Réponse", tone: "neutral" },
};

export default async function InboxPage({ params, searchParams }: PageProps<"/automatisations/[slug]/prospection/boite">) {
  const { slug } = await params;
  const filter = (await searchParams).vue === "reponses" ? "replies" : "all";
  const business = await getBusiness(slug);
  const threads = await inbox(business.id, filter);
  const base = `/automatisations/${business.slug}/prospection`;
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3 p-5 pb-3 sm:p-6 sm:pb-3">
        <div>
          <h2 className="text-[17px] font-semibold">Boîte mail</h2>
          <p className="text-[13px] text-muted">Chaque entreprise contactée, avec le dernier message échangé. Ouvre une conversation pour lire et répondre.</p>
        </div>
        <div className="flex gap-0.5 rounded-[10px] bg-fill p-[3px]">
          {(
            [
              ["tout", "Tout"],
              ["reponses", "Réponses"],
            ] as const
          ).map(([v, label]) => (
            <Link
              key={v}
              href={`?vue=${v}`}
              scroll={false}
              className={cn(
                "rounded-[8px] px-3 py-1 text-[13px] font-medium transition",
                (v === "reponses") === (filter === "replies") ? "bg-surface shadow-[0_1px_3px_rgb(0_0_0/0.12)]" : "text-muted hover:text-text",
              )}
            >
              {label}
            </Link>
          ))}
        </div>
      </div>
      {threads.length ? (
        <ul className="divide-y divide-border px-2 pb-2">
          {threads.map((t) => {
            const incoming = t.last.direction === "in";
            const label = incoming ? LABEL[t.last.label ?? "other"] : null;
            return (
              <li key={t.prospect.id}>
                <Link href={`${base}/${t.prospect.id}`} className="flex items-start gap-3 rounded-[12px] px-3 py-3 transition hover:bg-fill">
                  <span className={cn("mt-0.5 grid size-8 shrink-0 place-items-center rounded-full", incoming ? "bg-ink text-ink-text" : "bg-fill text-muted")}>
                    {incoming ? <CornerDownLeft className="size-3.5" /> : <Send className="size-3.5" />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline justify-between gap-3">
                      <span className={cn("truncate text-[14px]", incoming ? "font-semibold" : "font-medium")}>
                        {t.prospect.name}
                        {t.prospect.city ? <span className="font-normal text-muted"> · {t.prospect.city}</span> : null}
                      </span>
                      <span className="shrink-0 text-[12px] text-muted">{formatDateTime(t.last.at)}</span>
                    </span>
                    <span className="mt-0.5 flex items-center gap-2">
                      {label ? <Badge tone={label.tone}>{label.text}</Badge> : null}
                      {t.last.status === "failed" ? <Badge tone="danger">Échec d&apos;envoi</Badge> : null}
                      <span className="truncate text-[13px] text-muted">
                        {incoming ? "" : "Toi : "}
                        {t.last.body.replace(/\s+/g, " ").slice(0, 140)}
                      </span>
                    </span>
                  </span>
                  <span className="tabular mt-1 shrink-0 text-[11px] text-faint">{t.count}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="p-6">
          <EmptyState icon={<Inbox />} title={filter === "replies" ? "Aucune réponse pour l'instant" : "Boîte vide"} description="Les e-mails envoyés et les réponses reçues apparaissent ici." />
        </div>
      )}
    </Card>
  );
}
