"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/components/ui/cn";

export type FrameSection = {
  label: string;
  /** Lien de l'onglet (première sous-page). */
  href: string;
  /** Sous-pages : un sélecteur apparaît quand il y en a plusieurs. */
  tabs?: { href: string; label: string }[];
  badge?: number;
};

/** L'onglet dont un chemin correspond le plus longuement (une page n'appartient qu'à un onglet). */
function match(sections: FrameSection[], pathname: string) {
  let best: { section: FrameSection; tab: string; len: number } | null = null;
  for (const s of sections) {
    for (const t of s.tabs ?? [{ href: s.href, label: s.label }]) {
      if ((pathname === t.href || pathname.startsWith(t.href + "/")) && (!best || t.href.length > best.len)) best = { section: s, tab: t.href, len: t.href.length };
    }
  }
  return best;
}

/**
 * Cadre d'une zone du panel (un business, les automatisations) : un en-tête, des onglets, et pour l'onglet ouvert,
 * ses sous-pages. Pas de grille d'icônes : tout est à un clic depuis le haut de la page.
 */
export function SectionFrame({ header, sections, children }: { header: React.ReactNode; sections: FrameSection[]; children: React.ReactNode }) {
  const pathname = usePathname();
  const current = match(sections, pathname);
  const sub = current?.section.tabs && current.section.tabs.length > 1 ? current.section.tabs : null;

  return (
    <div className="flex min-h-full flex-col">
      <header className="mx-auto flex w-full max-w-[1200px] flex-col gap-6 px-4 pt-7 sm:px-10 sm:pt-11">
        {header}
        {sections.length > 1 ? (
        <nav className="scrollbar-none -mx-4 flex gap-1 overflow-x-auto border-b border-border px-4 sm:mx-0 sm:px-0">
          {sections.map((s) => {
            const active = current?.section === s;
            return (
              <Link
                key={s.href}
                href={s.href}
                className={cn(
                  "relative flex items-center gap-1.5 whitespace-nowrap px-3 pb-3 pt-1 text-[14px] transition-colors",
                  active ? "font-medium text-text after:absolute after:inset-x-3 after:-bottom-px after:h-[2px] after:rounded-full after:bg-text" : "text-muted hover:text-text",
                )}
              >
                {s.label}
                {s.badge ? <span className="tabular rounded-full bg-ink px-1.5 text-[11px] font-semibold leading-[18px] text-ink-text">{s.badge > 99 ? "99+" : s.badge}</span> : null}
              </Link>
            );
          })}
        </nav>
        ) : null}
        {sub ? (
          <div className="-mt-2 w-fit max-w-full rounded-[12px] bg-[color-mix(in_oklab,var(--text)_6%,transparent)] p-[3px]">
            <nav className="scrollbar-none flex gap-1 overflow-x-auto">
              {sub.map((t) => (
                <Link
                  key={t.href}
                  href={t.href}
                  className={cn(
                    "whitespace-nowrap rounded-[9px] px-3.5 py-1.5 text-[13px] font-medium transition-all duration-200",
                    current?.tab === t.href ? "bg-surface text-text shadow-[0_1px_3px_rgb(0_0_0/0.1),0_0_0_0.5px_rgb(0_0_0/0.04)]" : "text-muted hover:text-text",
                  )}
                >
                  {t.label}
                </Link>
              ))}
            </nav>
          </div>
        ) : null}
      </header>
      {children}
    </div>
  );
}
