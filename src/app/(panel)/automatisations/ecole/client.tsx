"use client";

import { useActionState, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Copy, Loader2, RotateCw } from "lucide-react";
import { Button, FormError, FormSuccess, Input, Select, Textarea } from "@/components/ui";
import { connectCyberlearn, mapCyberlearn, syncCyberlearn, type FormState } from "./actions";

/** Un bouton qui lance une action et affiche son résultat. */
export function RunAction({ run, label, disabled, icon = true }: { run: () => Promise<FormState>; label: string; disabled?: boolean; icon?: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<FormState>({});
  return (
    <div className="flex flex-col items-start gap-1">
      <Button
        type="button"
        size="sm"
        variant="secondary"
        disabled={pending || disabled}
        onClick={() =>
          start(async () => {
            setMsg(await run().catch(() => ({ error: "Panel mis à jour : recharge la page." })));
            router.refresh();
          })
        }
      >
        {pending ? <Loader2 className="animate-spin" /> : icon ? <RotateCw /> : null} {label}
      </Button>
      <FormError message={msg.error} />
      <FormSuccess message={msg.message} />
    </div>
  );
}

export function SyncCyberlearnButton({ disabled }: { disabled?: boolean }) {
  return <RunAction run={syncCyberlearn} label="Synchroniser maintenant" disabled={disabled} />;
}



// ---------------------------------------------------------------------------
// Cyberlearn
// ---------------------------------------------------------------------------

export function CyberlearnForm({ connected }: { connected: boolean }) {
  const [state, action, pending] = useActionState(connectCyberlearn, {});
  return (
    <form key={state.nonce ?? 0} action={action} className="flex flex-col gap-2">
      <Textarea name="key" required rows={3} autoComplete="off" spellCheck={false} placeholder={connected ? "Connecté — colle un nouveau lien pour remplacer le jeton" : "moodlemobile://token=…"} className="font-mono text-[12px]" />
      <Button type="submit" disabled={pending} className="self-start">
        {pending ? <Loader2 className="animate-spin" /> : null} {connected ? "Remplacer" : "Connecter Cyberlearn"}
      </Button>
      <FormError message={state.error} />
      <FormSuccess message={state.ok ? state.message : null} />
    </form>
  );
}

export function CopyLink({ value }: { value: string }) {
  const [done, setDone] = useState(false);
  return (
    <div className="flex items-center gap-2">
      <Input readOnly value={value} className="min-w-0 flex-1 font-mono text-[12px]" onFocus={(e) => e.currentTarget.select()} />
      <Button
        type="button"
        size="sm"
        variant="secondary"
        onClick={() => {
          void navigator.clipboard.writeText(value);
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        }}
      >
        {done ? <Check /> : <Copy />} Copier
      </Button>
    </div>
  );
}

/** Le cours de l'horaire où vont les fichiers d'un cours Cyberlearn. */
export function MapSelect({ id, value, courses }: { id: number; value: string; courses: { id: string; name: string }[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="flex flex-col items-end gap-1">
      <Select
        defaultValue={value}
        disabled={pending}
        aria-label="Branche"
        className="w-full sm:w-56"
        onChange={(e) => {
          const v = e.target.value;
          start(async () => {
            const res = await mapCyberlearn(id, v);
            setError(res.error ?? null);
            router.refresh();
          });
        }}
      >
        <option value="">Pas relié</option>
        {courses.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
        <option value="ignore">Ignorer ce cours</option>
      </Select>
      <FormError message={error} />
    </div>
  );
}
