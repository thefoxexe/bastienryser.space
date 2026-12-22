"use client";

import { useActionState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Loader2, Plus, X } from "lucide-react";
import { Button, FormError, Input, Select } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import { addPriority, deletePriority, togglePriority } from "./actions";

export function PriorityRow({ id, title, done, business }: { id: string; title: string; done: boolean; business: string | null }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const run = (fn: () => Promise<unknown>) =>
    start(async () => {
      await fn().catch(() => {});
      router.refresh();
    });
  return (
    <li className="group flex items-center gap-3 py-2.5">
      <button
        type="button"
        aria-label={done ? "Marquer comme pas faite" : "Marquer comme faite"}
        disabled={pending}
        onClick={() => run(() => togglePriority(id, !done))}
        className={cn("grid size-[22px] shrink-0 place-items-center rounded-full border transition-colors", done ? "border-ink bg-ink text-ink-text" : "border-border-strong hover:border-text")}
      >
        {pending ? <Loader2 className="size-3 animate-spin" /> : done ? <Check className="size-3.5" /> : null}
      </button>
      <span className={cn("min-w-0 flex-1 text-[15px] [overflow-wrap:anywhere]", done && "text-muted line-through")}>
        {title}
        {business ? <span className="text-[12px] text-muted"> · {business}</span> : null}
      </span>
      <button type="button" aria-label="Retirer" disabled={pending} onClick={() => run(() => deletePriority(id))} className="rounded-full p-1 text-faint opacity-100 hover:text-text desk:opacity-0 desk:group-hover:opacity-100">
        <X className="size-4" />
      </button>
    </li>
  );
}

export function PriorityForm({ week, businesses }: { week: string; businesses: { id: string; name: string }[] }) {
  const [state, action, pending] = useActionState(addPriority, {});
  return (
    <form key={state.nonce ?? 0} action={action} className="flex flex-col gap-2">
      <input type="hidden" name="week" value={week} />
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input name="title" required maxLength={200} placeholder="Une priorité (ex. Finir le devis Golden Bulls)" className="min-w-0 sm:flex-1" />
        <Select name="business" defaultValue="" className="sm:w-44" aria-label="Business (facultatif)">
          <option value="">Aucun business</option>
          {businesses.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </Select>
        <Button type="submit" disabled={pending}>
          {pending ? <Loader2 className="animate-spin" /> : <Plus />} Ajouter
        </Button>
      </div>
      <FormError message={state.error} />
    </form>
  );
}

/** Une idée de priorité : un geste pour l'ajouter. */
export function SuggestionChip({ week, title, business, why }: { week: string; title: string; business: string | null; why: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const f = new FormData();
          f.set("week", week);
          f.set("title", title.slice(0, 200));
          f.set("business", business ?? "");
          await addPriority({}, f).catch(() => {});
          router.refresh();
        })
      }
      className="flex max-w-full items-center gap-2 rounded-full bg-fill px-3 py-1.5 text-left text-[13px] transition-colors hover:bg-fill-strong"
    >
      {pending ? <Loader2 className="size-3.5 shrink-0 animate-spin" /> : <Plus className="size-3.5 shrink-0 text-muted" />}
      <span className="min-w-0 truncate">{title}</span>
      <span className="shrink-0 text-[12px] text-muted">{why}</span>
    </button>
  );
}
