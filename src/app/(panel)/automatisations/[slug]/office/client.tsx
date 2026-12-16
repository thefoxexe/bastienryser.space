"use client";

import { useActionState, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Loader2, Pencil } from "lucide-react";
import { Button, FormError, FormSuccess, Input, Textarea } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import { renameAgent, saveFiduciary, saveKnowledge, setAgentEnabled, setAgentSchedule, setAgentThink } from "./actions";
import type { Schedule } from "@/lib/schedule";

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

/** Réglages de Chloé : e-mails par jour aux fiduciaires, lien à donner, fiche Cantia Accounting. */
export function FiduciaryForm({ businessId, limit, url, knowledge }: { businessId: string; limit: number; url: string; knowledge: string }) {
  const [state, action, pending] = useActionState(saveFiduciary, {});
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="businessId" value={businessId} />
      <div className="grid gap-3 sm:grid-cols-[160px_1fr]">
        <label className="flex flex-col gap-1 text-[13px]">
          E-mails par jour
          <Input name="limit" type="number" min={0} max={10} defaultValue={limit} />
        </label>
        <label className="flex flex-col gap-1 text-[13px]">
          Lien donné aux fiduciaires
          <Input name="url" type="url" defaultValue={url} placeholder="https://accounting.cantia.ch" />
        </label>
      </div>
      <label className="flex flex-col gap-1 text-[13px]">
        Ce que Chloé sait de l&apos;offre (seule source autorisée)
        <Textarea name="knowledge" defaultValue={knowledge} maxLength={15000} className="min-h-64 font-mono text-[12px] leading-relaxed" />
      </label>
      <FormError message={state.error} />
      {state.ok ? <FormSuccess message="Enregistré : utilisé dès le prochain e-mail rédigé." /> : null}
      <Button type="submit" size="sm" disabled={pending} className="self-start">
        {pending ? <Loader2 className="animate-spin" /> : null} Enregistrer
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

const DAYS = ["L", "M", "M", "J", "V", "S", "D"];

/** Horaires de l'agent : jours, heure de début et de fin, ou à toute heure. */
export function ScheduleForm({ id, schedule }: { id: string; schedule: Schedule }) {
  const router = useRouter();
  const [always, setAlways] = useState(!!schedule.always);
  const [days, setDays] = useState<number[]>(schedule.days);
  const [start, setStart] = useState(schedule.start);
  const [end, setEnd] = useState(schedule.end);
  const [lunch, setLunch] = useState(!!schedule.pause);
  const [pauseStart, setPauseStart] = useState(schedule.pause?.start ?? "12:00");
  const [pauseEnd, setPauseEnd] = useState(schedule.pause?.end ?? "13:00");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, run] = useTransition();
  const toggle = (d: number) => setDays((prev) => (prev.includes(d) ? prev.filter((x) => x !== d) : [...prev, d]));
  return (
    <div className="flex flex-col gap-3">
      <label className="flex items-center gap-2 text-[13px]">
        <input type="checkbox" checked={always} onChange={(e) => setAlways(e.target.checked)} className="accent-[var(--ink)]" />
        À toute heure
      </label>
      {!always ? (
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex gap-1">
            {DAYS.map((label, i) => (
              <button
                key={i}
                type="button"
                onClick={() => toggle(i + 1)}
                className={cn("grid size-8 place-items-center rounded-full text-[12px] font-semibold transition", days.includes(i + 1) ? "bg-ink text-ink-text" : "bg-fill text-muted")}
                aria-pressed={days.includes(i + 1)}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2 text-[13px]">
            <Input type="time" value={start} onChange={(e) => setStart(e.target.value)} className="h-9 w-28" aria-label="Début" />
            <span className="text-muted">à</span>
            <Input type="time" value={end} onChange={(e) => setEnd(e.target.value)} className="h-9 w-28" aria-label="Fin" />
          </div>
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-[13px]">
          <input type="checkbox" checked={lunch} onChange={(e) => setLunch(e.target.checked)} className="accent-[var(--ink)]" />
          Pause de midi
        </label>
        {lunch ? (
          <div className="flex items-center gap-2 text-[13px]">
            <Input type="time" value={pauseStart} onChange={(e) => setPauseStart(e.target.value)} className="h-9 w-28" aria-label="Début de la pause" />
            <span className="text-muted">à</span>
            <Input type="time" value={pauseEnd} onChange={(e) => setPauseEnd(e.target.value)} className="h-9 w-28" aria-label="Fin de la pause" />
          </div>
        ) : null}
      </div>
      <div className="flex items-center gap-2">
        <Button
          type="button"
          size="sm"
          disabled={pending}
          onClick={() =>
            run(async () => {
              const res = await setAgentSchedule({ id: id as never, always, days, start, end, pause: lunch ? { start: pauseStart, end: pauseEnd } : null });
              setMsg(res.error ? { ok: false, text: res.error } : { ok: true, text: "Horaires enregistrés." });
              router.refresh();
            })
          }
        >
          {pending ? <Loader2 className="animate-spin" /> : null} Enregistrer les horaires
        </Button>
        {msg ? <span className={cn("text-[12px]", msg.ok ? "text-muted" : "text-danger")}>{msg.text}</span> : null}
      </div>
    </div>
  );
}

/** Interrupteur « Réflexion » : l'agent réfléchit avant d'écrire (plus soigné, plus cher). */
export function ThinkSwitch({ id, think, name }: { id: string; think: boolean; name: string }) {
  const router = useRouter();
  const [on, setOn] = useState(think);
  const [pending, start] = useTransition();
  return (
    <label className="flex items-start justify-between gap-4">
      <span className="min-w-0">
        <span className="block text-[14px] font-medium">Réflexion avant d&apos;écrire</span>
        <span className="block text-[12px] text-muted">
          {on
            ? `${name} réfléchit avant chaque réponse : un peu plus soigné, mais chaque appel coûte plus cher.`
            : `${name} écrit directement : moins cher. Active si tu trouves ses textes moins bons.`}
        </span>
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label={`Réflexion de ${name}`}
        disabled={pending}
        onClick={() =>
          start(async () => {
            const next = !on;
            setOn(next);
            const res = await setAgentThink({ id, think: next });
            if (res.error) setOn(!next);
            router.refresh();
          })
        }
        className={cn("relative mt-0.5 h-[26px] w-[44px] shrink-0 rounded-full transition-colors", on ? "bg-[var(--green)]" : "bg-[color-mix(in_oklab,var(--text)_18%,transparent)]")}
      >
        <span className={cn("absolute top-[3px] size-5 rounded-full bg-white shadow transition-[left]", on ? "left-[21px]" : "left-[3px]")} />
      </button>
    </label>
  );
}
