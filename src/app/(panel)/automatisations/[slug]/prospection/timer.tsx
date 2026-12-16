"use client";

import { useEffect } from "react";
import { countdown, useNow } from "@/components/countdown";
import { useRouter } from "next/navigation";
import { Send } from "lucide-react";

/**
 * Prochain e-mail de la commerciale : compte à rebours jusqu'à l'heure réellement programmée.
 * À zéro, l'envoi part pour de vrai (dans les 20 secondes) ; la page se met ensuite à jour.
 */
export function NextSendTimer({ at, sentToday, limit, ready, name }: { at: string | null; sentToday: number; limit: number; ready: number; name: string }) {
  const router = useRouter();
  const now = useNow();
  const target = at ? new Date(at).getTime() : null;
  const left = target ? target - now : null;
  const sending = left !== null && left <= 0;
  useEffect(() => {
    if (!sending) return;
    // L'envoi part dans les 20 secondes : on recharge les chiffres toutes les 6 secondes jusqu'au compte à rebours suivant.
    const t = window.setInterval(() => router.refresh(), 6000);
    return () => window.clearInterval(t);
  }, [sending, router]);
  const time = target ? new Intl.DateTimeFormat("fr-CH", { timeZone: "Europe/Zurich", weekday: left! > 20 * 3600_000 ? "short" : undefined, hour: "2-digit", minute: "2-digit" }).format(target) : null;

  return (
    <div className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
      <div className="flex items-center gap-4">
        <span className="relative grid size-12 shrink-0 place-items-center rounded-full bg-ink text-ink-text">
          <Send className="size-5" />
          {left !== null && left < 60_000 ? <span className="absolute inset-0 animate-ping rounded-full bg-ink/30" /> : null}
        </span>
        <div>
          <p className="text-[13px] text-muted">Prochain e-mail de {name}</p>
          <p className="tabular text-[28px] font-semibold leading-tight tracking-tight">
            {left === null ? "—" : sending ? "Envoi en cours…" : countdown(left)}
          </p>
          <p className="text-[12px] text-muted">
            {time && !sending ? `Part à ${time}` : sending ? "Il part maintenant, pour de vrai." : "Programmé au prochain passage des agents"}
            {ready === 0 && !sending ? " · aucun e-mail prêt pour l'instant" : ""}
          </p>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-6 sm:flex sm:gap-8">
        <div>
          <p className="text-[12px] text-muted">Envoyés aujourd&apos;hui</p>
          <p className="tabular text-[22px] font-semibold">
            {sentToday}
            <span className="text-[14px] font-medium text-muted"> / {limit}</span>
          </p>
        </div>
        <div>
          <p className="text-[12px] text-muted">Prêts à partir</p>
          <p className="tabular text-[22px] font-semibold">{ready}</p>
        </div>
      </div>
    </div>
  );
}
