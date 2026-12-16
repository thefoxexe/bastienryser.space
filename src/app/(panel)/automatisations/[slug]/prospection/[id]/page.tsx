import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ArrowLeft, ExternalLink, Mail, Star } from "lucide-react";
import { Badge, ButtonLink, Card, CardHeader } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import { getBusiness } from "@/lib/data";
import { formatDateTime } from "@/lib/format";
import { getProspect, STATUS_LABEL } from "@/lib/prospects";
import { CallLink, MarkButtons, ReplyForm } from "../client";

export const metadata: Metadata = { title: "Prospect" };

const LABEL: Record<string, string> = {
  interested: "Intéressé",
  not_now: "Pas maintenant",
  not_interested: "Pas intéressé",
  stop: "Ne plus contacter",
  auto_reply: "Réponse automatique",
  other: "Réponse",
};
const MSG_STATUS: Record<string, string> = { draft: "Brouillon", approved: "Programmé", sent: "Envoyé", failed: "Échec", cancelled: "Annulé", received: "Reçu" };

export default async function ProspectPage({ params }: PageProps<"/automatisations/[slug]/prospection/[id]">) {
  const { slug, id } = await params;
  const business = await getBusiness(slug);
  const p = await getProspect(id);
  if (!p || p.business_id !== business.id) notFound();
  const base = `/automatisations/${business.slug}/prospection`;
  const lastIn = [...p.messages].reverse().find((m) => m.direction === "in");
  const suggestion = lastIn?.error?.startsWith("Suggestion : ") ? lastIn.error.slice("Suggestion : ".length) : "";

  return (
    <div className="flex flex-col gap-6">
      <ButtonLink href={base} variant="ghost" size="sm" className="self-start">
        <ArrowLeft /> Pipeline
      </ButtonLink>
      <Card className="flex flex-col gap-4 p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-[22px] font-semibold tracking-[-0.02em]">{p.name}</h2>
            <p className="text-[13px] text-muted">
              {[p.category, p.address].filter(Boolean).join(" · ")}
              {p.rating ? (
                <span className="ml-2 inline-flex items-center gap-0.5">
                  <Star className="size-3" /> {p.rating} ({p.reviews ?? 0} avis)
                </span>
              ) : null}
            </p>
          </div>
          <Badge tone={p.status === "interested" || p.status === "customer" ? "success" : "neutral"}>{STATUS_LABEL[p.status]}</Badge>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-[13px]">
          {p.phone ? <CallLink phone={p.phone} /> : null}
          {p.email ? (
            <a href={`mailto:${p.email}`} className="inline-flex items-center gap-1.5 rounded-full bg-fill px-3 py-1.5 font-medium">
              <Mail className="size-3.5" /> {p.email}
            </a>
          ) : null}
          {p.website ? (
            <a href={p.website} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-full bg-fill px-3 py-1.5 font-medium">
              <ExternalLink className="size-3.5" /> Site
            </a>
          ) : null}
        </div>
        {p.summary ? (
          <div className="rounded-[12px] bg-fill px-3 py-2.5 text-[13px]">
            <p>{p.summary}</p>
            {p.angle ? <p className="mt-1 text-muted">Angle : {p.angle}</p> : null}
          </div>
        ) : null}
        {p.error ? <p className="text-[13px] text-danger">{p.error}</p> : null}
        <MarkButtons prospectId={p.id} slug={business.slug} />
      </Card>

      <Card>
        <CardHeader title="Conversation" description="E-mails envoyés, programmés et réponses reçues." />
        <ol className="flex flex-col gap-3 p-4 pt-4 sm:p-6 sm:pt-4">
          {p.messages.length ? (
            p.messages.map((m) => (
              <li key={m.id} className={cn("rounded-[14px] p-4", m.direction === "in" ? "bg-[color-mix(in_oklab,var(--green)_9%,var(--surface))]" : "bg-fill")}>
                <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-[12px] text-muted">
                  <span className="font-medium text-text">
                    {m.direction === "in" ? `Réponse · ${LABEL[m.label ?? "other"] ?? "Réponse"}` : m.step === 0 ? "Premier e-mail" : m.step ? `Relance ${m.step}` : "Ta réponse"}
                  </span>
                  <span>
                    {MSG_STATUS[m.status]}
                    {m.sent_at ? ` · ${formatDateTime(m.sent_at)}` : m.scheduled_at && m.status === "approved" ? ` · prévu ${formatDateTime(m.scheduled_at)}` : ""}
                  </span>
                </div>
                <p className="text-[14px] font-medium">{m.subject}</p>
                <p className="mt-1 whitespace-pre-wrap text-[14px] leading-relaxed">{m.body}</p>
                {m.status === "failed" && m.error ? <p className="mt-2 text-[12px] text-danger">{m.error}</p> : null}
              </li>
            ))
          ) : (
            <li className="text-[13px] text-muted">Aucun message pour l&apos;instant.</li>
          )}
        </ol>
      </Card>

      {p.email && !["unsubscribed", "bounced"].includes(p.status) && p.messages.some((m) => m.status === "sent") ? (
        <Card className="p-5 sm:p-6">
          <h3 className="mb-3 text-[15px] font-semibold">Répondre</h3>
          <ReplyForm prospectId={p.id} slug={business.slug} suggestion={suggestion} />
          {suggestion ? <p className="mt-2 text-[12px] text-muted">Proposition de l&apos;IA, à relire avant d&apos;envoyer.</p> : null}
        </Card>
      ) : null}
    </div>
  );
}
