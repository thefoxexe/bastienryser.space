"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowUpRight, ChevronLeft } from "lucide-react";
import { BusinessMark } from "@/components/business-mark";
import { LinkTabs } from "@/components/ui/tabs";
import { appOf, type BusinessApp } from "@/modules/apps";
import { APP_ICONS } from "./app-icon";

type FrameBusiness = { name: string; logo_url: string | null; description: string | null; websites: string[]; archived: boolean };

/**
 * Cadre d'un business. Sur sa page d'accueil : son nom et ses sites, au-dessus de la grille d'icônes.
 * Dans une app : un retour vers la grille, le nom de l'app et ses onglets, rien d'autre.
 */
export function BusinessFrame({ base, business, apps, children }: { base: string; business: FrameBusiness; apps: BusinessApp[]; children: React.ReactNode }) {
  const pathname = usePathname();
  const rest = pathname.slice(base.length);
  const current = rest ? appOf(apps, rest) : null;

  if (!current) {
    return (
      <div className="flex min-h-full flex-col">
        <header className="mx-auto flex w-full max-w-[1200px] items-center gap-4 px-4 pt-8 sm:px-10 sm:pt-12">
          <BusinessMark name={business.name} logoUrl={business.logo_url} size="lg" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <h1 className="truncate text-[32px] font-semibold leading-tight tracking-[-0.03em]">{business.name}</h1>
              {business.archived ? <span className="rounded-full bg-surface-2 px-2.5 py-0.5 text-[12px] text-muted">Archivé</span> : null}
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-muted">
              {business.description ? <span className="hidden sm:inline">{business.description}</span> : null}
              {business.websites.map((w, i) => (
                <a
                  key={w}
                  href={w}
                  target="_blank"
                  rel="noreferrer noopener"
                  className={`group items-center gap-0.5 transition hover:text-text ${i === 0 ? "inline-flex" : "hidden sm:inline-flex"}`}
                >
                  {w.replace(/^https?:\/\//, "")}
                  <ArrowUpRight className="size-3 opacity-60 transition group-hover:opacity-100" />
                </a>
              ))}
            </div>
          </div>
        </header>
        {children}
      </div>
    );
  }

  const { app } = current;
  const Icon = APP_ICONS[app.id];
  const tabs = app.tabs.map((t) => ({ href: base + t.href, label: t.label }));
  return (
    <div className="flex min-h-full flex-col">
      <header className="mx-auto flex w-full max-w-[1200px] flex-col gap-4 px-4 pt-5 sm:px-10 sm:pt-8">
        <Link href={base} className="-ml-1 flex w-fit items-center gap-0.5 text-[13px] text-muted transition hover:text-text">
          <ChevronLeft className="size-4" />
          {business.name}
        </Link>
        <div className="flex items-center gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-[12px] bg-ink text-ink-text">
            <Icon className="size-[19px] stroke-[1.75]" />
          </span>
          <h1 className="text-[28px] font-semibold leading-tight tracking-[-0.03em]">{app.label}</h1>
        </div>
        {tabs.length > 1 ? (
          <div className="w-fit max-w-full rounded-[12px] bg-[color-mix(in_oklab,var(--text)_6%,transparent)] p-[3px]">
            <LinkTabs tabs={tabs} exact={tabs.filter((t) => tabs.some((o) => o.href !== t.href && o.href.startsWith(t.href + "/"))).map((t) => t.href)} variant="segment" />
          </div>
        ) : null}
      </header>
      {children}
    </div>
  );
}
