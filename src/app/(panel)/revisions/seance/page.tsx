import type { Metadata } from "next";
import { ArrowLeft, Layers } from "lucide-react";
import { Page } from "@/components/shell/page";
import { ButtonLink, EmptyState } from "@/components/ui";
import { dueCards } from "@/lib/revisions";
import { Session } from "../client";

export const metadata: Metadata = { title: "Séance de révision" };
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function SessionPage({ searchParams }: PageProps<"/revisions/seance">) {
  const raw = (await searchParams).cours;
  const course = typeof raw === "string" && UUID.test(raw) ? raw : null;
  const cards = await dueCards(course);

  return (
    <Page className="max-w-[720px]">
      <ButtonLink href="/revisions" variant="ghost" size="sm" className="self-start">
        <ArrowLeft /> Révisions
      </ButtonLink>
      {cards.length ? (
        <Session key={cards.map((c) => c.id).join()} cards={cards.map((c) => ({ id: c.id, course: c.course, front: c.front, back: c.back, source: c.source }))} back="/revisions" />
      ) : (
        <EmptyState
          icon={<Layers />}
          title="Rien à revoir maintenant"
          description={course ? "Toutes les cartes de ce cours sont à jour : elles reviendront les jours suivants." : "Les cartes du jour sont faites. Reviens demain, ou révise un cours précis."}
          action={<ButtonLink href="/revisions">Retour</ButtonLink>}
        />
      )}
    </Page>
  );
}
