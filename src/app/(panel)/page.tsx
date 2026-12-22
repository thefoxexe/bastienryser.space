import type { Metadata } from "next";
import Link from "next/link";
import { AlertTriangle, ChevronRight, MessageSquareReply, RotateCw } from "lucide-react";
import { KpiTile } from "@/components/kpi-tile";
import { appConnector } from "@/lib/app-stats";
import { NetworkIcon } from "@/components/network-icon";
import { Page } from "@/components/shell/page";
import { QuickReview } from "@/components/today/quick-review";
import { TodoList } from "@/components/todo-list";
import { Badge, Button, ButtonLink, Card, PageHeader } from "@/components/ui";
import { ActivityCard, AutomationsCard, BusinessStrip, DayCard, RevisionCard } from "@/components/today/dashboard";
import { loadRevisions } from "@/lib/revisions";
import { cashOverview } from "@/lib/cash";
import { loadDashboard } from "@/lib/dashboard";
import { listBusinesses } from "@/lib/data";
import { formatDate, formatRelative, TIME_ZONE } from "@/lib/format";
import { lastDays } from "@/lib/metrics";
import { NETWORKS } from "@/lib/social/networks";
import { createClient } from "@/lib/supabase/server";
import { loadToday } from "@/lib/today";
import { retryTarget } from "./b/[slug]/reseaux/actions";

export const metadata: Metadata = { title: "Aujourd'hui" };

const CHF = { kind: "currency", currency: "CHF" } as const;

/** Nouvelles inscriptions du mois (applications branchées), chiffres réels relevés par le connecteur. */
async function signupsThisMonth() {
  const supabase = await createClient();
  const start = `${new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE }).format(new Date()).slice(0, 7)}-01`;
  const { data } = await supabase.from("metric_points").select("value").eq("metric", "app_signups").gte("day", start);
  return data?.length ? data.reduce((a, r) => a + Number(r.value), 0) : null;
}

/**
 * Aujourd'hui : une seule liste de ce qui attend une action, tous business confondus, triée par urgence.
 * Traiter un élément ici ou dans son app revient au même : c'est la même donnée.
 */
export default async function TodayPage() {
  const now = new Date();
  const [today, businesses, signups] = await Promise.all([loadToday(), listBusinesses(), signupsThisMonth()]);
  const [cash, appBiz, dash, rev] = await Promise.all([
    cashOverview(businesses),
    Promise.all(businesses.map(async (b) => ((await appConnector(b.id).catch(() => null)) ? b : null))).then((l) => l.find(Boolean) ?? null),
    loadDashboard(businesses),
    loadRevisions().catch(() => null),
  ]);
  const showRevisions = !!rev && (rev.exams.length > 0 || rev.courses.some((c) => c.cards > 0));
  const appHref = appBiz ? `/b/${appBiz.slug}/app` : "/reglages";
  const { replies, reviews, reviewTotal, tasks, alerts } = today;
  const urgent = replies.length + reviewTotal + tasks.length + alerts.length;
  const helloRaw = new Intl.DateTimeFormat("fr-CH", { timeZone: TIME_ZONE, weekday: "long", day: "numeric", month: "long" }).format(now);
  const hello = helloRaw.charAt(0).toUpperCase() + helloRaw.slice(1);
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: TIME_ZONE, hour: "2-digit", hourCycle: "h23" }).format(now));
  const reviewBiz = reviews[0]?.business;
  const weekday = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(new Intl.DateTimeFormat("en-GB", { timeZone: TIME_ZONE, weekday: "short" }).format(now)) + 1;
  const cashBy = new Map(cash.businesses.map((b) => [b.id, b]));
  const bizTiles = businesses.map((b) => ({
    slug: b.slug,
    name: b.name,
    logoUrl: b.logo_url,
    last30: cash.hasData ? (cashBy.get(b.id)?.last30 ?? 0) : null,
    trend: cashBy.get(b.id)?.trend ?? [],
    alerts: alerts.filter((a) => a.business_id === b.id).length,
  }));

  return (
    <Page className="max-w-[1200px]">
      <PageHeader
        eyebrow={hello}
        title={hour < 18 ? "Bonjour Bastien" : "Bonsoir Bastien"}
        description={urgent ? `${urgent} chose${urgent > 1 ? "s" : ""} t'attend${urgent > 1 ? "ent" : ""} aujourd'hui.` : "Rien d'urgent. Tout est à jour."}
      />

      {/* Chiffres clés seulement quand au moins une source est branchée : jamais une rangée de tuiles vides. */}
      {cash.hasData || cash.mrr !== null || signups !== null ? (
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 sm:gap-4">
        <KpiTile label="Encaissé ce mois" amount={cash.hasData ? cash.windows.month.income : null} format={CHF} hint="tous business" empty="Aucun encaissement" href="/reglages" link="/stats/finances" trend={cash.hasData ? cash.daily90.slice(-30).map((d) => d.value) : undefined} />
        <KpiTile label="MRR" amount={cash.mrr} format={CHF} hint="abonnements en cours" empty="Aucun abonnement suivi" href="/reglages" link="/stats/mrr" />
        <KpiTile label="Inscriptions ce mois" value={signups === null ? null : String(signups)} hint="applications branchées" empty="Aucune application" href={appHref} link={appBiz ? appHref : undefined} />
      </div>
      ) : null}

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,380px)]">
      <div className="flex min-w-0 flex-col gap-6">
      <DayCard courses={dash.courses} next={dash.next} pause={dash.pause} weekday={weekday} />

      {replies.length ? (
        <Section title="Réponses à traiter" count={replies.length}>
          <ul className="divide-y divide-border">
            {replies.map((r) => (
              <li key={r.id}>
                <Link href={`/automatisations/${r.business.slug}/prospection/${r.id}`} className="flex items-start gap-3 px-5 py-3 transition hover:bg-fill sm:px-6">
                  <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-full bg-fill">
                    <MessageSquareReply className="size-3.5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2">
                      <span className="truncate text-[14px] font-medium">{r.name}</span>
                      <Badge tone={r.status === "interested" ? "success" : "info"}>{r.status === "interested" ? "Intéressé" : "Réponse"}</Badge>
                    </span>
                    <span className="mt-0.5 line-clamp-2 text-[13px] text-muted">{r.excerpt}</span>
                    <span className="mt-0.5 block text-[12px] text-faint">
                      {r.business.name} · {formatRelative(r.at)}
                    </span>
                  </span>
                  <ChevronRight className="mt-1 size-4 shrink-0 text-faint" />
                </Link>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {reviews.length ? (
        <Section
          title="E-mails à valider"
          count={reviewTotal}
          action={
            reviewBiz && reviewTotal > reviews.length ? (
              <Link href={`/automatisations/${reviewBiz.slug}/prospection`} className="flex items-center gap-0.5 text-[13px] text-muted hover:text-text">
                Tout voir <ChevronRight className="size-4" />
              </Link>
            ) : null
          }
        >
          <QuickReview items={reviews} />
        </Section>
      ) : null}

      {tasks.length ? (
        <Section title="Tâches du jour" count={tasks.length}>
          <TodoList tasks={tasks} today={lastDays(1)[0]} />
        </Section>
      ) : null}

      {alerts.length ? (
        <Section title="Alertes" count={alerts.length}>
          <ul className="divide-y divide-border">
            {alerts.map((a) => {
              const b = today.businesses.get(a.business_id);
              if (!b) return null;
              if (a.kind === "failed_post") {
                return (
                  <li key={a.target_id} className="flex flex-col gap-3 px-5 py-3 sm:flex-row sm:items-center sm:px-6">
                    <div className="flex min-w-0 flex-1 items-start gap-3">
                      <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-full bg-[color-mix(in_oklab,var(--danger)_11%,transparent)] text-danger">
                        <AlertTriangle className="size-3.5" />
                      </span>
                      <div className="min-w-0">
                        <Link href={`/b/${b.slug}/reseaux/posts/${a.post_id}`} className="text-[14px] font-medium hover:underline">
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
                <li key={a.account.id} className="flex flex-col gap-3 px-5 py-3 sm:flex-row sm:items-center sm:px-6">
                  <div className="flex min-w-0 flex-1 items-start gap-3">
                    <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-full bg-fill">
                      <NetworkIcon network={a.account.network} className="size-3.5" />
                    </span>
                    <div className="min-w-0">
                      <p className="text-[14px] font-medium">
                        {a.account.status === "error"
                          ? `Problème de connexion : ${a.account.display_name}`
                          : expired
                            ? `Connexion expirée : ${a.account.display_name}`
                            : `Connexion à renouveler : ${a.account.display_name}`}
                      </p>
                      <p className="mt-0.5 text-[13px] text-muted">
                        {b.name} · {NETWORKS[a.account.network].label}
                        {a.account.token_expires_at ? ` · ${expired ? "expirée le" : "expire le"} ${formatDate(a.account.token_expires_at)}` : ""}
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
        </Section>
      ) : null}
      </div>

      <div className="flex min-w-0 flex-col gap-6">
        {showRevisions && rev ? (
          <RevisionCard due={rev.due} doneToday={rev.doneToday} courses={rev.todayPlan?.courses.map((c) => c.name) ?? []} exam={rev.exams[0] ? { course: rev.exams[0].course, daysLeft: rev.exams[0].daysLeft } : null} />
        ) : null}
        <AutomationsCard items={dash.automations} />
        <ActivityCard items={dash.activity} />
      </div>
      </div>

      <BusinessStrip items={bizTiles} />
    </Page>
  );
}

function Section({ title, count, action, children }: { title: string; count?: number; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <Card className="animate-rise overflow-hidden">
      <div className="flex items-center gap-2.5 px-5 pb-2 pt-5 sm:px-6">
        <h2 className="text-[17px] font-semibold">{title}</h2>
        {count ? <span className="tabular grid h-5 min-w-5 place-items-center rounded-full bg-ink px-1.5 text-[11px] font-semibold text-ink-text">{count}</span> : null}
        <span className="ml-auto">{action}</span>
      </div>
      {children}
    </Card>
  );
}
