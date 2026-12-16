"use client";

import Link from "next/link";
import { useOptimistic, useState, useTransition } from "react";
import { Check, ChevronDown } from "lucide-react";
import { approveProspect } from "@/app/(panel)/automatisations/[slug]/prospection/actions";
import { Button } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import type { ReviewItem } from "@/lib/today";

/** Séquences à valider : un coup d'œil au premier e-mail, puis « Valider » sans quitter la page. */
export function QuickReview({ items }: { items: ReviewItem[] }) {
  const [, start] = useTransition();
  const [list, drop] = useOptimistic(items, (all, id: string) => all.filter((i) => i.id !== id));
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  return (
    <ul className="divide-y divide-border">
      {list.map((p) => {
        const first = p.messages[0];
        const shown = open === p.id;
        return (
          <li key={p.id} className="px-5 py-3 sm:px-6">
            <div className="flex items-center gap-3">
              <button type="button" onClick={() => setOpen(shown ? null : p.id)} className="flex min-w-0 flex-1 items-center gap-2 text-left" aria-expanded={shown}>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14px] font-medium">{p.name}</span>
                  <span className="block truncate text-[12px] text-muted">{first.subject}</span>
                </span>
                <ChevronDown className={cn("size-4 shrink-0 text-faint transition-transform", shown ? "rotate-180" : "")} />
              </button>
              <Button
                size="sm"
                onClick={() =>
                  start(async () => {
                    setError(null);
                    drop(p.id);
                    const res = await approveProspect({ prospectId: p.id, slug: p.business.slug, messages: p.messages });
                    if (res.error) setError(`${p.name} : ${res.error}`);
                  })
                }
              >
                <Check /> Valider
              </Button>
            </div>
            {shown ? (
              <div className="mt-3 rounded-[14px] bg-fill p-4">
                <p className="text-[12px] text-muted">{[p.detail, p.score !== null ? `score ${p.score}` : null].filter(Boolean).join(" · ")}</p>
                <p className="mt-2 whitespace-pre-line text-[13px] leading-relaxed">{first.body}</p>
                {p.messages.length > 1 ? <p className="mt-3 text-[12px] text-muted">+ {p.messages.length - 1} relance{p.messages.length > 2 ? "s" : ""} prête{p.messages.length > 2 ? "s" : ""}</p> : null}
                <Link href={`/automatisations/${p.business.slug}/prospection`} className="mt-3 inline-block text-[13px] font-medium underline underline-offset-2">
                  Retoucher avant de valider
                </Link>
              </div>
            ) : null}
          </li>
        );
      })}
      {error ? <li className="px-5 py-3 text-[13px] text-danger sm:px-6">{error}</li> : null}
    </ul>
  );
}
