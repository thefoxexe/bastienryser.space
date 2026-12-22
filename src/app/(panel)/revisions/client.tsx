"use client";

import { useActionState, useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, Loader2, Plus, Sparkles, Trash2, X } from "lucide-react";
import { Button, ButtonLink, FormError, FormSuccess, Input, Select } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import { addExam, answerCard, deleteCard, deleteExam, finishSession, generateCards, type FormState } from "./actions";

export function ExamForm({ courses }: { courses: { id: string; name: string }[] }) {
  const [state, action, pending] = useActionState(addExam, {});
  return (
    <form key={state.nonce ?? 0} action={action} className="flex flex-col gap-2">
      <div className="grid gap-2 sm:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1fr)_auto]">
        <Select name="course" required defaultValue="" aria-label="Cours">
          <option value="" disabled>
            Choisir le cours
          </option>
          {courses.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
        <Input name="day" type="date" required aria-label="Date de l'examen" />
        <Input name="label" placeholder="Écrit, oral… (facultatif)" maxLength={80} />
        <Button type="submit" disabled={pending}>
          {pending ? <Loader2 className="animate-spin" /> : <Plus />} Ajouter
        </Button>
      </div>
      <FormError message={state.error} />
    </form>
  );
}

function Act({ run, children, title, confirm, variant = "ghost" }: { run: () => Promise<FormState>; children: React.ReactNode; title?: string; confirm?: string; variant?: "ghost" | "secondary" }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<FormState>({});
  return (
    <span className="inline-flex flex-col items-start gap-1">
      <Button
        type="button"
        size="sm"
        variant={variant}
        title={title}
        disabled={pending}
        onClick={() => {
          if (confirm && !window.confirm(confirm)) return;
          start(async () => {
            const res = await run().catch(() => ({ error: "Panel mis à jour : recharge la page." }) as FormState);
            setMsg(res);
            router.refresh();
          });
        }}
      >
        {pending ? <Loader2 className="animate-spin" /> : null}
        {children}
      </Button>
      <FormError message={msg.error} />
      <FormSuccess message={msg.message} />
    </span>
  );
}

export function DeleteExamButton({ id }: { id: string }) {
  return (
    <Act run={() => deleteExam(id)} title="Retirer cet examen">
      <X />
    </Act>
  );
}

export function MakeCardsButton({ courseId, has }: { courseId: string; has: boolean }) {
  return (
    <Act run={() => generateCards(courseId)} variant="secondary" title="Lit les fiches du cours et écrit des questions d'examen avec leur réponse (utilise l'IA)">
      <Sparkles /> {has ? "Compléter les cartes" : "Créer les cartes"}
    </Act>
  );
}

type SessionCard = { id: string; course: string; front: string; back: string; source: "terme" | "question" };

/**
 * Une séance : la question, puis la réponse, puis « Su » ou « Pas su ».
 * Une carte pas sue revient une fois en fin de séance. Clavier : espace pour retourner, 1 pas su, 2 su.
 */
export function Session({ cards, back }: { cards: SessionCard[]; back: string }) {
  const [queue, setQueue] = useState(cards);
  const [shown, setShown] = useState(false);
  // La première réponse de chaque carte : c'est elle qui compte (boîte, bilan de la séance).
  const [first, setFirst] = useState<Map<string, boolean>>(() => new Map());
  const [error, setError] = useState<string | null>(null);
  const total = cards.length;
  const card = queue[0];
  const done = first.size;
  const known = [...first.values()].filter(Boolean).length;
  const missed = first.size - known;

  const answer = (ok: boolean) => {
    if (!card || !shown) return;
    const isFirst = !first.has(card.id);
    // Pas sue la première fois : elle revient une fois en fin de séance.
    setQueue((q) => (!ok && isFirst ? [...q.slice(1), q[0]] : q.slice(1)));
    setShown(false);
    if (isFirst) {
      setFirst((m) => new Map(m).set(card.id, ok));
      answerCard(card.id, ok).catch(() => setError("Réponse non enregistrée : vérifie ta connexion."));
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest("input, textarea, select")) return;
      if (e.key === " ") {
        e.preventDefault();
        setShown(true);
      } else if (e.key === "1") answer(false);
      else if (e.key === "2") answer(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  useEffect(() => {
    // Pas de rafraîchissement ici : la séance suivante ne doit pas remplacer l'écran de fin.
    if (!card) finishSession().catch(() => {});
  }, [card]);

  if (!card) {
    return (
      <div className="flex flex-col items-center gap-4 py-10 text-center">
        <span className="grid size-14 place-items-center rounded-full bg-fill">
          <Check className="size-6" />
        </span>
        <div>
          <p className="text-[20px] font-semibold">Séance terminée</p>
          <p className="mt-1 text-[14px] text-muted">
            {known} sue{known > 1 ? "s" : ""}, {missed} à revoir. Les cartes pas sues reviennent demain.
          </p>
        </div>
        <ButtonLink href={back}>Retour aux révisions</ButtonLink>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center gap-3">
        <span className="h-1 flex-1 overflow-hidden rounded-full bg-fill-strong">
          <span className="block h-full rounded-full bg-ink transition-[width] duration-300" style={{ width: `${Math.min(100, Math.round((done / Math.max(1, total)) * 100))}%` }} />
        </span>
        <span className="tabular shrink-0 text-[12px] text-muted">
          {Math.min(done + (first.has(card.id) ? 0 : 1), total)} / {total}
        </span>
      </div>

      <button
        type="button"
        onClick={() => setShown(true)}
        className={cn("flex min-h-[300px] w-full flex-col gap-4 rounded-[22px] bg-fill p-6 text-left transition-colors sm:min-h-[340px] sm:p-8", !shown && "cursor-pointer hover:bg-fill-strong")}
      >
        <span className="text-[12px] font-medium text-muted">
          {card.course} · {card.source === "terme" ? "Définition" : "Question"}
        </span>
        <span className="text-[20px] font-semibold leading-snug [overflow-wrap:anywhere] sm:text-[24px]">{card.front}</span>
        {shown ? (
          <span className="mt-auto border-t border-border pt-4 text-[15px] leading-relaxed [overflow-wrap:anywhere]">{card.back}</span>
        ) : (
          <span className="mt-auto text-[13px] text-faint">Réfléchis à la réponse, puis touche la carte pour la voir.</span>
        )}
      </button>

      {shown ? (
        <div className="grid grid-cols-2 gap-3">
          <Button size="lg" variant="secondary" onClick={() => answer(false)}>
            <X /> Pas su
          </Button>
          <Button size="lg" onClick={() => answer(true)}>
            <Check /> Su
          </Button>
        </div>
      ) : (
        <Button size="lg" variant="secondary" onClick={() => setShown(true)}>
          Voir la réponse
        </Button>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-faint">
        <span className="hidden desk:inline">Espace : voir la réponse · 1 : pas su · 2 : su</span>
        <span className="flex items-center gap-1">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            title="Cette carte ne sert à rien : la supprimer"
            onClick={() => {
              if (!window.confirm("Supprimer cette carte pour de bon ?")) return;
              deleteCard(card.id).catch(() => setError("Carte non supprimée : vérifie ta connexion."));
              setQueue((q) => q.filter((c) => c.id !== card.id));
              setShown(false);
            }}
          >
            <Trash2 /> Supprimer la carte
          </Button>
          <Link href={back} className="px-2 text-muted hover:text-text">
            Arrêter
          </Link>
        </span>
      </div>
      <FormError message={error} />
    </div>
  );
}
