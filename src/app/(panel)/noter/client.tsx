"use client";

import { useActionState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { ArrowUp, Loader2 } from "lucide-react";
import { Button, FormError, FormSuccess, Textarea } from "@/components/ui";
import { saveNote } from "./actions";

export function NoteForm({ initial }: { initial: string }) {
  const router = useRouter();
  const [state, action, pending] = useActionState(saveNote, {});
  const ref = useRef<HTMLFormElement>(null);

  // Après l'envoi : la liste se met à jour, puis encore une fois quand l'IA a eu le temps de ranger.
  useEffect(() => {
    if (!state.nonce) return;
    router.refresh();
    const t = setTimeout(() => router.refresh(), 12_000);
    return () => clearTimeout(t);
  }, [state.nonce, router]);

  return (
    <form ref={ref} key={state.nonce ?? 0} action={action} className="flex flex-col gap-3">
      <Textarea
        name="text"
        required
        autoFocus
        rows={5}
        maxLength={20_000}
        defaultValue={state.nonce ? "" : initial}
        placeholder="Une idée, une tâche, un rappel… (dicte avec le micro du clavier)"
        className="min-h-36 text-[16px]"
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) ref.current?.requestSubmit();
        }}
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="hidden text-[12px] text-faint desk:inline">⌘ + Entrée pour envoyer</span>
        <Button type="submit" size="lg" disabled={pending} className="ml-auto">
          {pending ? <Loader2 className="animate-spin" /> : <ArrowUp />} Noter
        </Button>
      </div>
      <FormError message={state.error} />
      <FormSuccess message={state.message} />
    </form>
  );
}
