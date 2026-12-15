"use client";

import { useActionState, useOptimistic, useTransition } from "react";
import { Loader2, Plus, RotateCcw, Trash2 } from "lucide-react";
import { addFreeTask, deleteTask, updateTask } from "../projets/actions";
import { Button, Input, Select } from "@/components/ui";
import type { OpenTask } from "@/lib/projects";

/** Ajout rapide d'une tâche libre : un titre, une échéance si besoin, une priorité. */
export function NewTask({ businessId, slug }: { businessId: string; slug: string }) {
  const [state, action, pending] = useActionState(addFreeTask, {});
  return (
    <form key={state.nonce ?? 0} action={action} className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 p-4 sm:grid-cols-[minmax(0,1fr)_150px_120px_auto] sm:p-5">
      <input type="hidden" name="businessId" value={businessId} />
      <input type="hidden" name="slug" value={slug} />
      <Input name="title" placeholder="Nouvelle tâche…" required className="col-span-2 min-w-0 sm:col-span-1" aria-label="Nouvelle tâche" />
      <Input name="dueDate" type="date" className="min-w-0" aria-label="Échéance" />
      <Select name="priority" defaultValue="normal" className="min-w-0" aria-label="Priorité">
        <option value="low">Basse</option>
        <option value="normal">Normale</option>
        <option value="high">Haute</option>
      </Select>
      <Button type="submit" size="sm" disabled={pending}>
        {pending ? <Loader2 className="animate-spin" /> : <Plus />} Ajouter
      </Button>
      {state.error ? <p className="col-span-full text-[13px] text-danger">{state.error}</p> : null}
    </form>
  );
}

/** Tâches faites récemment : on peut les rétablir ou les supprimer. */
export function DoneTasks({ tasks, slug }: { tasks: OpenTask[]; slug: string }) {
  const [, start] = useTransition();
  const [list, drop] = useOptimistic(tasks, (all, id: string) => all.filter((t) => t.id !== id));
  if (!list.length) return null;
  return (
    <ul className="divide-y divide-border">
      {list.map((t) => (
        <li key={t.id} className="flex items-center gap-3 px-5 py-2.5 sm:px-6">
          <span className="min-w-0 flex-1 truncate text-[14px] text-muted line-through">{t.title}</span>
          <button
            type="button"
            onClick={() =>
              start(async () => {
                drop(t.id);
                await updateTask({ id: t.id, slug, status: "todo" });
              })
            }
            className="grid size-8 place-items-center rounded-full text-faint transition hover:bg-fill hover:text-text"
            aria-label={`Rétablir « ${t.title} »`}
            title="Rétablir"
          >
            <RotateCcw className="size-3.5" />
          </button>
          <button
            type="button"
            onClick={() =>
              start(async () => {
                drop(t.id);
                await deleteTask(t.id, slug);
              })
            }
            className="grid size-8 place-items-center rounded-full text-faint transition hover:bg-fill hover:text-danger"
            aria-label={`Supprimer « ${t.title} »`}
            title="Supprimer"
          >
            <Trash2 className="size-3.5" />
          </button>
        </li>
      ))}
    </ul>
  );
}
