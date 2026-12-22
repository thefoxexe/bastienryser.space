"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { CalendarCheck2, CalendarRange, ChevronDown, GraduationCap, LogOut, PenLine, Plus, Settings } from "lucide-react";
import { BusinessMark } from "@/components/business-mark";
import { Logo, LogoMark } from "@/components/logo";
import { cn } from "@/components/ui/cn";
import { Elapsed } from "@/components/elapsed";
import type { Automation } from "@/lib/automations";
import { AutomationIcon } from "./automation-icon";
import { ThemeToggle } from "./theme-toggle";

/** Pages personnelles, juste sous « Aujourd'hui ». */
const PERSONAL = [
  { href: "/noter", label: "Noter", icon: <PenLine /> },
  { href: "/revisions", label: "Révisions", icon: <GraduationCap /> },
  { href: "/semaine", label: "Ma semaine", icon: <CalendarRange /> },
];

export type SidebarBusiness = {
  slug: string;
  name: string;
  color: string;
  logo_url: string | null;
  alerts: number;
};

export function Sidebar({
  businesses,
  automations = [],
  email,
  theme,
  todo: todoPromise,
  timer = null,
}: {
  businesses: SidebarBusiness[];
  /** Office, Prospection, Pocket… rangés sous « Automatisations », comme les business. */
  automations?: Automation[];
  email: string | null;
  theme: "light" | "dark" | "system";
  /** Ce qui attend une action aujourd'hui (pastille de « Aujourd'hui »). Arrive après coup : le menu s'affiche sans l'attendre. */
  todo?: Promise<number>;
  /** Chrono de pointage en cours, affiché sous « Projets ». */
  timer?: { started_at: string; project_id: string; project: string; slug: string } | null;
}) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [todo, setTodo] = useState(0);
  useEffect(() => {
    let live = true;
    if (!todoPromise) return;
    // Ce qui arrive du serveur n'est pas une vraie promesse (pas de .catch) : on l'enveloppe.
    Promise.resolve(todoPromise)
      .then((n) => {
        if (live) setTodo(Number(n) || 0);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [todoPromise]);
  // L'automatisation ouverte : celle dont le lien correspond le plus longuement.
  const auto = automations
    .filter((a) => pathname === a.href || pathname.startsWith(a.href + "/"))
    .sort((a, b) => b.href.length - a.href.length)[0];
  const current = businesses.find((b) => pathname === `/b/${b.slug}` || pathname.startsWith(`/b/${b.slug}/`));

  const nav = (
    // Ferme le menu mobile dès qu'un lien est suivi.
    <div className="flex h-full flex-col" onClickCapture={(e) => (e.target as HTMLElement).closest("a") && setOpen(false)}>
      {/* Sur mobile, la barre du haut tient déjà ce rôle. */}
      <div className="hidden h-16 items-center px-5 lg:flex">
        <Link href="/" aria-label="Aujourd'hui">
          <Logo />
        </Link>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 pb-4 pt-2">
        <NavLink href="/" active={pathname === "/"} icon={<CalendarCheck2 />} badge={todo}>
          Aujourd&apos;hui
        </NavLink>
        {PERSONAL.map((p) => (
          <NavLink key={p.href} href={p.href} active={pathname === p.href || pathname.startsWith(p.href + "/")} icon={p.icon}>
            {p.label}
          </NavLink>
        ))}
        {timer ? (
          <Link
            href={`/b/${timer.slug}/projets/${timer.project_id}`}
            className="mx-1 mt-1 flex items-center gap-2 rounded-[10px] bg-[color-mix(in_oklab,var(--green)_10%,transparent)] px-3 py-2 text-[13px]"
          >
            <span className="dot-glow size-1.5 shrink-0 animate-pulse rounded-full" />
            <span className="min-w-0 flex-1 truncate text-muted">{timer.project}</span>
            <Elapsed since={timer.started_at} className="tabular shrink-0 font-medium" />
          </Link>
        ) : null}

        <div className="mb-1 mt-7 flex items-center justify-between px-3">
          <span className="text-[12px] font-medium text-faint">Business</span>
          <Link
            href="/reglages/business/nouveau"
            className="grid size-6 place-items-center rounded-full text-faint transition hover:bg-[color-mix(in_oklab,var(--text)_6%,transparent)] hover:text-text"
            aria-label="Nouveau business"
          >
            <Plus className="size-3.5" />
          </Link>
        </div>
        <ul className="flex flex-col gap-px">
          {businesses.map((b) => {
            const active = current?.slug === b.slug;
            return (
              <li key={b.slug}>
                <Link
                  href={`/b/${b.slug}`}
                  className={cn(
                    "flex items-center gap-2.5 rounded-[10px] px-3 py-[7px] text-[14px] transition-colors duration-150",
                    active ? "bg-[color-mix(in_oklab,var(--text)_8%,transparent)] font-medium text-text" : "text-muted hover:bg-[color-mix(in_oklab,var(--text)_5%,transparent)] hover:text-text",
                  )}
                >
                  <BusinessMark name={b.name} color={b.color} logoUrl={b.logo_url} size="sm" />
                  <span className="truncate">{b.name}</span>
                  {b.alerts > 0 ? <span className="ml-auto size-2 rounded-full bg-danger" aria-label={`${b.alerts} alerte(s)`} /> : null}
                </Link>
              </li>
            );
          })}
          {businesses.length === 0 ? <li className="px-3 py-1.5 text-[13px] text-faint">Aucun business</li> : null}
        </ul>

        <div className="mb-1 mt-7 px-3">
          <span className="text-[12px] font-medium text-faint">Automatisations</span>
        </div>
        <ul className="flex flex-col gap-px">
          {automations.map((a) => (
            <li key={a.href}>
              <NavLink href={a.href} active={auto?.href === a.href} icon={<AutomationIcon icon={a.icon} />}>
                {a.label}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>

      <div className="flex flex-col gap-3 p-3">
        <NavLink href="/reglages" active={pathname.startsWith("/reglages")} icon={<Settings />}>
          Réglages
        </NavLink>
        <ThemeToggle initial={theme} />
        <div className="flex items-center gap-2.5 px-2 pb-1">
          <span className="grid size-7 shrink-0 place-items-center rounded-full bg-ink text-[11px] font-semibold text-ink-text">
            {(email ?? "?")[0]?.toUpperCase()}
          </span>
          <span className="min-w-0 flex-1 truncate text-[13px] text-muted">{email}</span>
          <form action="/deconnexion" method="post">
            <button
              type="submit"
              title="Se déconnecter"
              className="grid size-7 place-items-center rounded-full text-faint transition hover:bg-[color-mix(in_oklab,var(--text)_6%,transparent)] hover:text-text"
            >
              <LogOut className="size-3.5" />
              <span className="sr-only">Se déconnecter</span>
            </button>
          </form>
        </div>
      </div>
    </div>
  );

  return (
    <>
      {/* Barre du haut sur mobile : en haut à gauche, l'endroit où l'on est ; un tap ouvre la liste pour changer de business. */}
      <div className="sticky top-0 z-30 flex h-[calc(3.5rem+env(safe-area-inset-top))] items-center gap-3 border-b border-border bg-[color-mix(in_oklab,var(--bg)_94%,transparent)] px-3 pt-[env(safe-area-inset-top)] backdrop-blur-xl backdrop-saturate-150 lg:hidden">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          className="flex min-w-0 items-center gap-2 rounded-full py-1.5 pl-1.5 pr-3 text-[15px] font-semibold transition active:bg-fill"
          aria-expanded={open}
          aria-label="Changer de business"
        >
          {current ? (
            <BusinessMark name={current.name} color={current.color} logoUrl={current.logo_url} size="sm" />
          ) : (
            <span className="grid size-[22px] place-items-center rounded-[6px] bg-ink text-ink-text">
              {auto ? <AutomationIcon icon={auto.icon} className="size-3.5" /> : <CalendarCheck2 className="size-3.5" />}
            </span>
          )}
          <span className="truncate">{current ? current.name : auto ? auto.label : pathname.startsWith("/reglages") ? "Réglages" : (PERSONAL.find((p) => pathname === p.href || pathname.startsWith(p.href + "/"))?.label ?? "Aujourd'hui")}</span>
          <ChevronDown className={cn("size-4 shrink-0 text-muted transition-transform duration-300", open ? "rotate-180" : "")} />
          {!open && todo > 0 && current ? <span className="size-2 shrink-0 rounded-full bg-text" aria-label={`${todo} à faire aujourd'hui`} /> : null}
        </button>
        <Link href="/" aria-label="Aujourd'hui" className="ml-auto">
          <LogoMark small className="size-6" />
        </Link>
      </div>

      {/* Menu déroulant mobile, sous la barre du haut */}
      <div className={cn("fixed inset-0 z-20 lg:hidden", open ? "" : "pointer-events-none")} aria-hidden={!open}>
        <div className={cn("absolute inset-0 bg-black/35 backdrop-blur-[2px] transition-opacity duration-300", open ? "opacity-100" : "opacity-0")} onClick={() => setOpen(false)} />
        <aside
          className={cn(
            "absolute inset-x-0 top-0 max-h-[88dvh] overflow-y-auto rounded-b-[24px] border-b border-border bg-bg pt-[calc(3.5rem+env(safe-area-inset-top))] shadow-pop transition-transform duration-300 ease-[var(--ease-apple)]",
            open ? "translate-y-0" : "-translate-y-full",
          )}
        >
          {nav}
        </aside>
      </div>

      {/* Barre latérale fixe sur grand écran */}
      <aside className="material sticky top-0 hidden h-dvh w-[264px] shrink-0 border-r border-border pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] lg:block">{nav}</aside>
    </>
  );
}

function NavLink({
  href,
  active,
  icon,
  badge,
  children,
}: {
  href: string;
  active: boolean;
  icon: React.ReactNode;
  badge?: number;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      className={cn(
        "flex items-center gap-2.5 rounded-[10px] px-3 py-[7px] text-[14px] transition-colors duration-150 [&_svg]:size-[17px] [&_svg]:stroke-[1.75]",
        active ? "bg-[color-mix(in_oklab,var(--text)_8%,transparent)] font-medium text-text" : "text-muted hover:bg-[color-mix(in_oklab,var(--text)_5%,transparent)] hover:text-text",
      )}
    >
      {icon}
      <span className="flex-1">{children}</span>
      {badge ? (
        <span className="grid h-5 min-w-5 place-items-center rounded-full bg-ink px-1.5 text-[11px] font-semibold text-ink-text">{badge}</span>
      ) : null}
    </Link>
  );
}
