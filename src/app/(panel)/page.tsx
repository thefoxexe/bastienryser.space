import type { Metadata } from "next";
import Link from "next/link";
import { AlertTriangle, ArrowUpRight, CheckCircle2, Clock, PenSquare, RotateCw } from "lucide-react";
import { ActivityFeed } from "@/components/activity-feed";
import { BusinessMark } from "@/components/business-mark";
import { NetworkIcon } from "@/components/network-icon";
import { PostRow, postTitle } from "@/components/posts/post-row";
import { Page } from "@/components/shell/page";
import { Button, ButtonLink, Card, CardHeader, EmptyState, PageHeader } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import { listAlerts } from "@/lib/alerts";
import { listActivity, listBusinesses, listPosts, metricsLast30Days, type PostSummary } from "@/lib/data";
import { siteStatuses } from "@/lib/metrics";
import { TodoCard } from "@/components/todo-card";
import { listOpenTasks } from "@/lib/projects";
import { CashSection } from "@/components/cash/cash-section";
import { Office3D } from "@/components/office/office-3d";
import { wallBoards } from "@/components/office/boards";
import { visitorSeries } from "@/components/kpi-strip";
import { metricSeries } from "@/lib/metrics";
import { officeState } from "@/lib/office";
import { cashOverview } from "@/lib/cash";
import { formatDate, formatTime, TIME_ZONE, zurichDayKey } from "@/lib/format";
import { NETWORKS } from "@/lib/social/networks";
import { retryTarget } from "./b/[slug]/reseaux/actions";

export const metadata: Metadata = { title: "Tableau de bord" };

export default async function DashboardPage() {
  const now = new Date();
  const in14 = new Date(now.getTime() + 14 * 86400_000);
  const [businesses, alerts, upcoming, recent, metrics, activity] = await Promise.all([
    listBusinesses(),
    listAlerts(),
    listPosts({ statuses: ["scheduled", "publishing"], from: new Date(now.getTime() - 3600_000).toISOString(), to: in14.toISOString(), order: "scheduled_asc", limit: 200 }),
    listPosts({ statuses: ["published", "partial", "failed"], limit: 30 }),
    metricsLast30Days(),
    listActivity({ limit: 15 }),
  ]);
  const [sites, cash, tasks, office] = await Promise.all([
    siteStatuses(businesses),
    cashOverview(businesses),
    listOpenTasks({ limit: 6 }),
    officeState(businesses.find((b) => b.modules.includes("prospection"))?.slug ?? null),
  ]);
  const [visits, clicks] = await Promise.all([visitorSeries(businesses, 30), metricSeries({ metric: "search_clicks", trimTrailing: true, days: 30 })]);
  const total = (vals: (number | null)[]) => (vals.some((v) => v !== null) ? vals.reduce<number>((a, v) => a + (v ?? 0), 0) : null);
  const boards = wallBoards(
    {
      social: {
        posts: metrics.reduce((a, m) => a + m.posts, 0),
        reach: total(metrics.map((m) => m.reach)),
        interactions: total(metrics.map((m) => m.interactions)),
        followers: total(metrics.map((m) => m.followers)),
      },
      web: {
        visits: visits ? visits.reduce((a, p) => a + p.value, 0) : null,
        clicks: clicks ? clicks.reduce((a, p) => a + p.value, 0) : null,
        sitesUp: sites.filter((x) => x.last?.ok).length,
        sites: sites.length,
        spark: (visits ?? []).map((p) => p.value),
      },
      money: {
        year: cash.windows.year.income,
        lastMonth: cash.windows.lastMonth.income,
        best: cash.bestMonth?.value ?? null,
        avg12: cash.avgMonth12,
        monthly: cash.monthly.slice(-12).map((m) => m.income),
      },
    },
    office.stats,
  );
  const brandBiz = businesses.find((b) => b.modules.includes("prospection")) ?? businesses[0];

  const byId = new Map(businesses.map((b) => [b.id, b]));
  const bizMap = new Map(businesses.map((b) => [b.id, { name: b.name, color: b.color }]));
  const helloRaw = new Intl.DateTimeFormat("fr-CH", { timeZone: TIME_ZONE, weekday: "long", day: "numeric", month: "long" }).format(now);
  const hello = helloRaw.charAt(0).toUpperCase() + helloRaw.slice(1);
  const hour = Number(new Intl.DateTimeFormat("fr-CH", { timeZone: TIME_ZONE, hour: "numeric", hourCycle: "h23" }).format(now));

  return (
    <Page>
      <PageHeader
        eyebrow={hello}
        title={hour < 18 ? "Bonjour Bastien" : "Bonsoir Bastien"}
        description={
          alerts.length
            ? `${alerts.length} point${alerts.length > 1 ? "s" : ""} à traiter · ${upcoming.length} post${upcoming.length > 1 ? "s" : ""} prévu${upcoming.length > 1 ? "s" : ""} sur 14 jours`
            : `Tout est en ordre · ${upcoming.length} post${upcoming.length > 1 ? "s" : ""} prévu${upcoming.length > 1 ? "s" : ""} sur 14 jours`
        }
        actions={
          businesses[0] ? (
            <ButtonLink href={`/b/${businesses[0].slug}/reseaux`} variant="brand">
              <PenSquare /> Nouveau post
            </ButtonLink>
          ) : null
        }
      />

      {/* Le bureau : toi et tes agents, en direct */}
      <Office3D
        initial={office}
        boards={boards}
        brand={{ name: brandBiz?.name ?? "Bastien's Space", color: brandBiz?.color ?? "#5b8def", logoUrl: brandBiz?.logo_url ?? null }}
        money={{ allTime: cash.windows.allTime.income, month: cash.windows.month.income, mrr: cash.mrr, cumulative: cash.cumulative.map((p) => p.value) }}
      />

      {/* L'argent d'abord : tous business, en CHF */}
      <CashSection cash={cash} businesses={businesses} />

      {/* Tâches et journal, en un coup d'œil */}
      <div className="grid gap-6 lg:grid-cols-2 [&>*:only-child]:lg:col-span-2">
        <TodoCard tasks={tasks} href={"/projets"} />
        <Card>
          <CardHeader title="Journal d'activité" />
          <div className="max-h-[360px] overflow-y-auto p-5 pt-4">
            <ActivityFeed entries={activity.slice(0, 8)} businesses={bizMap} />
          </div>
        </Card>
      </div>

      {/* À traiter */}
      {alerts.length ? (
        <Card className="animate-rise overflow-hidden [animation-delay:60ms]">
          <div className="flex items-center gap-2.5 px-5 pb-2 pt-5 sm:px-6">
            <h2 className="text-[17px] font-semibold">À traiter</h2>
            <span className="grid h-5 min-w-5 place-items-center rounded-full bg-ink px-1.5 text-[11px] font-semibold text-ink-text">{alerts.length}</span>
          </div>
          <ul className="divide-y divide-border px-1 pb-1">
            {alerts.map((a) => {
              const b = byId.get(a.business_id);
              if (!b) return null;
              if (a.kind === "failed_post") {
                return (
                  <li key={a.target_id} className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:px-5">
                    <div className="flex min-w-0 flex-1 items-start gap-3">
                      <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-full bg-[color-mix(in_oklab,var(--danger)_11%,transparent)] text-danger"><AlertTriangle className="size-3.5" /></span>
                      <div className="min-w-0">
                        <Link href={`/b/${b.slug}/reseaux/posts/${a.post_id}`} className="text-sm font-medium hover:underline">
                          Échec sur {NETWORKS[a.network].label} · {a.title}
                        </Link>
                        <p className="mt-0.5 text-[13px] text-muted">
                          {b.name} · {a.message ?? "Erreur inconnue"}
                        </p>
                      </div>
                    </div>
                    <form action={retryTarget}>
                      <input type="hidden" name="targetId" value={a.target_id} />
                      <Button type="submit" size="sm" variant="secondary">
                        <RotateCw /> Relancer
                      </Button>
                    </form>
                  </li>
                );
              }
              const expired = a.account.status === "expired" || (a.account.token_expires_at && new Date(a.account.token_expires_at) < now);
              return (
                <li key={a.account.id} className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:px-5">
                  <div className="flex min-w-0 flex-1 items-start gap-3">
                    <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-full bg-fill text-text"><NetworkIcon network={a.account.network} className="size-3.5" /></span>
                    <div className="min-w-0">
                      <p className="text-sm font-medium">
                        {a.account.status === "error"
                          ? `Problème de connexion : ${a.account.display_name}`
                          : expired
                            ? `Connexion expirée : ${a.account.display_name}`
                            : `Connexion à renouveler : ${a.account.display_name}`}
                      </p>
                      <p className="mt-0.5 text-[13px] text-muted">
                        {b.name} · {NETWORKS[a.account.network].label}
                        {a.account.token_expires_at ? ` · ${expired ? "expirée le" : "expire le"} ${formatDate(a.account.token_expires_at)}` : ""}
                        {a.account.last_error ? ` · ${a.account.last_error}` : ""}
                      </p>
                    </div>
                  </div>
                  <ButtonLink href={`/b/${b.slug}/reseaux/comptes`} size="sm" variant="secondary">
                    Reconnecter
                  </ButtonLink>
                </li>
              );
            })}
          </ul>
        </Card>
      ) : null}

      {/* Cartes par business */}
      <section className="flex flex-col gap-4">
        <h2 className="text-[22px] font-semibold">Business</h2>
        {businesses.length ? (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {businesses.map((b) => {
              const next = upcoming.filter((p) => p.business_id === b.id).slice(0, 2);
              const last = recent.filter((p) => p.business_id === b.id).slice(0, 2);
              const bAlerts = alerts.filter((a) => a.business_id === b.id).length;
              return (
                <Card key={b.id} className="group flex flex-col overflow-hidden transition-shadow duration-300 hover:shadow-pop">
                  <Link href={`/b/${b.slug}`} className="flex items-center gap-3 px-5 pb-3 pt-5">
                    <BusinessMark name={b.name} color={b.color} logoUrl={b.logo_url} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[17px] font-semibold tracking-[-0.02em]">{b.name}</p>
                      <p className="truncate text-[12px] text-muted">{b.websites[0]?.replace(/^https?:\/\//, "") ?? b.description ?? ""}</p>
                    </div>
                    {bAlerts ? (
                      <span className="rounded-full bg-[color-mix(in_oklab,var(--danger)_11%,transparent)] px-2.5 py-0.5 text-[12px] font-medium text-danger">{bAlerts} alerte{bAlerts > 1 ? "s" : ""}</span>
                    ) : (
                      <ArrowUpRight className="size-4 text-faint transition group-hover:text-text" />
                    )}
                  </Link>
                  <div className="flex flex-1 flex-col gap-3 px-5 pb-5">
                    <MiniList title="Prochains" icon={<Clock />} posts={next} slug={b.slug} empty="Rien de programmé" />
                    <MiniList title="Derniers publiés" icon={<CheckCircle2 />} posts={last} slug={b.slug} empty="Aucune publication" />
                  </div>
                </Card>
              );
            })}
          </div>
        ) : (
          <Card>
            <EmptyState title="Aucun business" description="Crée ton premier business pour commencer." action={<ButtonLink href="/reglages/business/nouveau" size="sm">Créer un business</ButtonLink>} />
          </Card>
        )}
      </section>

      {/* Calendrier 14 jours */}
      <Card>
        <CardHeader title="14 prochains jours" description="Tous business confondus" />
        <span id="calendrier" className="sr-only" />
        <FourteenDays posts={upcoming} businesses={byId} start={now} />
      </Card>

    </Page>
  );
}

function MiniList({
  title,
  icon,
  posts,
  slug,
  empty,
}: {
  title: string;
  icon: React.ReactNode;
  posts: PostSummary[];
  slug: string;
  empty: string;
}) {
  return (
    <div>
      <p className="mb-1 flex items-center gap-1.5 text-[13px] text-muted [&_svg]:size-3.5">
        {icon}
        {title}
      </p>
      {posts.length ? (
        <ul className="-mx-3">
          {posts.map((p) => (
            <li key={p.id}>
              <PostRow post={p} href={`/b/${slug}/reseaux/posts/${p.id}`} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[13px] text-muted">{empty}</p>
      )}
    </div>
  );
}

function FourteenDays({
  posts,
  businesses,
  start,
}: {
  posts: PostSummary[];
  businesses: Map<string, { slug: string; name: string; color: string }>;
  start: Date;
}) {
  const days = Array.from({ length: 14 }, (_, i) => new Date(start.getTime() + i * 86400_000));
  const today = zurichDayKey(start);
  const fmt = new Intl.DateTimeFormat("fr-CH", { timeZone: TIME_ZONE, weekday: "short" });
  const dayNum = new Intl.DateTimeFormat("fr-CH", { timeZone: TIME_ZONE, day: "numeric" });

  return (
    <div className="scrollbar-none overflow-x-auto p-5 pt-4">
      <div className="grid min-w-[980px] gap-1.5" style={{ gridTemplateColumns: "repeat(14, minmax(0, 1fr))" }}>
        {days.map((d) => {
          const key = zurichDayKey(d);
          const list = posts.filter((p) => p.scheduled_at && zurichDayKey(p.scheduled_at) === key);
          const weekend = ["sam.", "dim."].includes(fmt.format(d));
          return (
            <div key={key} className={cn("flex min-h-36 flex-col gap-1.5 rounded-[14px] p-1.5", weekend ? "bg-[color-mix(in_oklab,var(--text)_2.5%,transparent)]" : "bg-fill")}>
              <div className="flex items-center justify-between px-1 pt-0.5">
                <span className="text-[12px] text-muted">{fmt.format(d).replace(".", "")}</span>
                <span className={cn("tabular grid size-6 place-items-center rounded-full text-[13px] font-semibold", key === today ? "bg-ink text-ink-text" : "text-text")}>{dayNum.format(d)}</span>
              </div>
              {list.map((p) => {
                const b = businesses.get(p.business_id);
                return (
                  <Link
                    key={p.id}
                    href={b ? `/b/${b.slug}/reseaux/posts/${p.id}` : "#"}
                    className="flex flex-col gap-1 rounded-[10px] bg-surface p-1.5 text-[11px] shadow-card transition-shadow hover:shadow-pop"
                  >
                    <span className="tabular flex items-center gap-1 text-muted"><span className="size-1.5 rounded-full bg-faint" />{formatTime(p.scheduled_at!)}</span>
                    <span className="line-clamp-2 font-medium leading-tight">{postTitle(p)}</span>
                    <span className="flex gap-0.5 text-muted">
                      {[...new Set(p.targets.map((t) => t.network))].map((n) => (
                        <NetworkIcon key={n} network={n} className="size-3" />
                      ))}
                    </span>
                  </Link>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}
