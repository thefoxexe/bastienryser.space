import type { Metadata } from "next";
import Link from "next/link";
import { Settings } from "lucide-react";
import { PreloadOfficeEngine } from "@/components/office/preload-engine";
import { APP_ICONS } from "@/components/shell/app-icon";
import { listAlerts } from "@/lib/alerts";
import { appConnector } from "@/lib/app-stats";
import { getBusiness } from "@/lib/data";
import { countDueTasks } from "@/lib/projects";
import { createClient } from "@/lib/supabase/server";
import { businessApps, type AppBadges } from "@/modules/apps";

export async function generateMetadata({ params }: PageProps<"/b/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  const business = await getBusiness(slug);
  return { title: business.name };
}

/** Accueil d'un business : une icône par outil, avec une pastille quand quelque chose attend. */
export default async function BusinessHome({ params }: PageProps<"/b/[slug]">) {
  const { slug } = await params;
  const business = await getBusiness(slug);
  const supabase = await createClient();
  const [app, alerts, due, review] = await Promise.all([
    appConnector(business.id),
    listAlerts(),
    countDueTasks(business.id).catch(() => 0),
    business.modules.includes("prospection")
      ? supabase.from("prospects").select("id", { count: "exact", head: true }).eq("business_id", business.id).eq("status", "to_review")
      : Promise.resolve({ count: 0 }),
  ]);
  const badges: AppBadges = {
    prospection: review.count ?? 0,
    taches: due,
    projets: due,
    reseaux: alerts.filter((a) => a.business_id === business.id).length,
  };
  const apps = businessApps(business, { hasApp: !!app, badges });
  const base = `/b/${business.slug}`;
  const grid = apps.filter((a) => a.id !== "reglages");
  const settings = apps.find((a) => a.id === "reglages")!;

  return (
    <main className="mx-auto flex w-full max-w-[1200px] flex-1 flex-col px-4 pb-16 pt-10 sm:px-10 sm:pt-16">
      <ul className="mx-auto grid w-full max-w-[760px] grid-cols-3 gap-x-4 gap-y-8 sm:grid-cols-4 sm:gap-x-8 sm:gap-y-10">
        {grid.map((a, i) => {
          const Icon = APP_ICONS[a.id];
          return (
            <li key={a.id} className="animate-rise" style={{ animationDelay: `${i * 30}ms` }}>
              <Link href={base + a.href} className="group flex flex-col items-center gap-2.5 rounded-[22px] p-1 outline-none">
                <span className="relative grid size-[72px] place-items-center rounded-[22px] bg-surface shadow-card transition duration-300 ease-[var(--ease-apple)] group-hover:-translate-y-0.5 group-hover:shadow-pop group-active:scale-95 sm:size-[88px] sm:rounded-[26px]">
                  <Icon className="size-[28px] stroke-[1.6] sm:size-[32px]" />
                  {a.badge ? (
                    <span className="tabular absolute -right-1.5 -top-1.5 grid h-6 min-w-6 place-items-center rounded-full bg-ink px-1.5 text-[12px] font-semibold text-ink-text shadow-card">
                      {a.badge > 99 ? "99+" : a.badge}
                    </span>
                  ) : null}
                </span>
                <span className="text-center text-[13px] font-medium leading-tight sm:text-[14px]">{a.label}</span>
              </Link>
            </li>
          );
        })}
      </ul>
      <Link href={base + settings.href} className="mx-auto mt-14 inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[13px] text-muted transition hover:bg-fill hover:text-text">
        <Settings className="size-3.5" /> Réglages du business
      </Link>
      {grid.some((a) => a.id === "bureau") ? <PreloadOfficeEngine /> : null}
    </main>
  );
}
