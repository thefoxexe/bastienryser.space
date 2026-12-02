"use client";

import { useActionState, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Loader2, Pencil } from "lucide-react";
import { Button, FormError, FormSuccess, Input, Textarea } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import { renameAgent, saveKnowledge, setAgentEnabled } from "./actions";

export function AgentSwitch({ id, enabled, name }: { id: string; enabled: boolean; name: string }) {
  const router = useRouter();
  const [on, setOn] = useState(enabled);
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={`${on ? "Éteindre" : "Allumer"} ${name}`}
      disabled={pending}
      onClick={() =>
        start(async () => {
          const next = !on;
          setOn(next);
          const res = await setAgentEnabled({ id, enabled: next });
          if (res.error) setOn(!next);
          router.refresh();
        })
      }
      className={cn("relative h-[26px] w-[44px] shrink-0 rounded-full transition-colors", on ? "bg-[var(--green)]" : "bg-[color-mix(in_oklab,var(--text)_18%,transparent)]")}
    >
      <span className={cn("absolute top-[3px] size-5 rounded-full bg-white shadow transition-[left]", on ? "left-[21px]" : "left-[3px]")} />
    </button>
  );
}

export function KnowledgeForm({ businessId, knowledge }: { businessId: string; knowledge: string }) {
  const [state, action, pending] = useActionState(saveKnowledge, {});
  return (
    <form action={action} className="flex flex-col gap-2">
      <input type="hidden" name="businessId" value={businessId} />
      <Textarea name="knowledge" defaultValue={knowledge} maxLength={15000} className="min-h-64 font-mono text-[12px] leading-relaxed" />
      <FormError message={state.error} />
      {state.ok ? <FormSuccess message="Fiche enregistrée : utilisée dès le prochain e-mail rédigé." /> : null}
      <Button type="submit" size="sm" disabled={pending} className="self-start">
        {pending ? <Loader2 className="animate-spin" /> : null} Enregistrer la fiche
      </Button>
    </form>
  );
}

/** Prénom de l'agent, modifiable sur place. */
export function AgentName({ id, name }: { id: string; name: string }) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(name);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (!editing) {
    return (
      <button type="button" onClick={() => setEditing(true)} className="group inline-flex items-center gap-1.5 text-[18px] font-semibold" aria-label={`Renommer ${name}`}>
        {name}
        <Pencil className="size-3.5 text-faint opacity-0 transition group-hover:opacity-100 max-sm:opacity-100" />
      </button>
    );
  }
  return (
    <form
      className="flex items-center gap-1.5"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const res = await renameAgent({ id, name: value });
          if (res.error) return setError(res.error);
          setEditing(false);
          router.refresh();
        });
      }}
    >
      <Input value={value} onChange={(e) => setValue(e.target.value)} maxLength={40} autoFocus className="h-8 w-36" aria-label="Prénom" />
      <Button type="submit" size="sm" disabled={pending}>
        {pending ? <Loader2 className="animate-spin" /> : <Check />}
      </Button>
      {error ? <span className="text-[12px] text-danger">{error}</span> : null}
    </form>
  );
}
