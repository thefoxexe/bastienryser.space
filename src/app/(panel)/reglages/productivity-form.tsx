"use client";

import { useState, useTransition } from "react";
import { Loader2, Send } from "lucide-react";
import { Button, FormError, FormSuccess, Select } from "@/components/ui";
import { saveProductivity, testMorning } from "./push-actions";

type Settings = { morning_enabled: boolean; morning_hour: number; weekly_enabled: boolean };

function Toggle({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint: string }) {
  return (
    <label className="flex cursor-pointer items-start gap-3">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-[var(--ink)]" />
      <span className="min-w-0">
        <span className="block text-[14px] font-medium">{label}</span>
        <span className="block text-[13px] text-muted">{hint}</span>
      </span>
    </label>
  );
}

export function ProductivityForm({ initial }: { initial: Settings }) {
  const [s, setS] = useState(initial);
  const [saving, startSave] = useTransition();
  const [testing, startTest] = useTransition();
  const [msg, setMsg] = useState<{ error?: string; ok?: string }>({});

  const save = (next: Settings) => {
    setS(next);
    startSave(async () => {
      const res = await saveProductivity(next).catch(() => ({ ok: false as const, error: "Panel mis à jour : recharge la page." }));
      setMsg(res.ok ? { ok: "Enregistré." } : { error: res.error });
    });
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1 basis-64">
          <Toggle
            checked={s.morning_enabled}
            onChange={(v) => save({ ...s, morning_enabled: v })}
            label="Le point du matin"
            hint="Tes cours, tes tâches du jour, les cartes à réviser, un examen proche et ce qui attend d'être rangé."
          />
        </div>
        <Select
          value={s.morning_hour}
          disabled={!s.morning_enabled}
          onChange={(e) => save({ ...s, morning_hour: Number(e.target.value) })}
          className="!w-28"
          aria-label="Heure du point du matin"
        >
          {[5, 6, 7, 8, 9, 10, 11].map((h) => (
            <option key={h} value={h}>
              {String(h).padStart(2, "0")}:00
            </option>
          ))}
        </Select>
      </div>
      <Toggle
        checked={s.weekly_enabled}
        onChange={(v) => save({ ...s, weekly_enabled: v })}
        label="Le bilan du dimanche"
        hint="Dimanche à 19 h : un rappel pour faire le point dans « Ma semaine » et choisir tes trois priorités."
      />
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={testing}
          onClick={() =>
            startTest(async () => {
              const res = await testMorning().catch(() => ({ ok: false as const, error: "Panel mis à jour : recharge la page." }));
              setMsg(res.ok ? { ok: "Envoyé : regarde ton téléphone." } : { error: res.error });
            })
          }
        >
          {testing ? <Loader2 className="animate-spin" /> : <Send />} Recevoir le point du matin maintenant
        </Button>
        {saving ? <Loader2 className="size-4 animate-spin text-muted" /> : null}
      </div>
      <FormError message={msg.error} />
      <FormSuccess message={msg.ok} />
    </div>
  );
}
