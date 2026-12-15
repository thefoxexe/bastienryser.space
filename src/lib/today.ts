import "server-only";
import { listAlerts, type Alert } from "@/lib/alerts";
import { listBusinesses } from "@/lib/data";
import { countDueTasks, listOpenTasks, type OpenTask } from "@/lib/projects";
import { createClient } from "@/lib/supabase/server";

// « Aujourd'hui » : tout ce qui attend une action, tous business confondus, au même endroit.
// Chaque élément vient de sa vraie source (prospects, tâches, alertes) : le traiter ici ou dans son app revient au même.

const zurichDay = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Zurich" }).format(new Date());
type Biz = { id: string; slug: string; name: string };

export type ReplyItem = { id: string; business: Biz; name: string; status: "interested" | "replied"; excerpt: string; at: string };
export type ReviewItem = { id: string; business: Biz; name: string; detail: string; score: number | null; messages: { id: string; subject: string; body: string }[] };
export type CallItem = { business: Biz; count: number };

export type Today = {
  replies: ReplyItem[];
  reviews: ReviewItem[];
  reviewTotal: number;
  tasks: OpenTask[];
  calls: CallItem[];
  alerts: Alert[];
  businesses: Map<string, Biz>;
};

/** Réponses de prospects restées sans suite : le dernier message du fil vient d'eux. */
async function pendingReplies(businesses: Biz[]): Promise<ReplyItem[]> {
  const supabase = await createClient();
  const { data: prospects } = await supabase
    .from("prospects")
    .select("id, business_id, name, status")
    .in("status", ["interested", "replied"])
    .order("updated_at", { ascending: false })
    .limit(60);
  if (!prospects?.length) return [];
  const { data: msgs } = await supabase
    .from("prospect_messages")
    .select("prospect_id, direction, body, sent_at, created_at")
    .in(
      "prospect_id",
      prospects.map((p) => p.id),
    )
    .in("status", ["sent", "received"])
    .order("sent_at", { ascending: false, nullsFirst: false });
  const last = new Map<string, { direction: string; body: string; at: string }>();
  for (const m of msgs ?? []) if (!last.has(m.prospect_id)) last.set(m.prospect_id, { direction: m.direction, body: m.body, at: m.sent_at ?? m.created_at });
  const byId = new Map(businesses.map((b) => [b.id, b]));
  return prospects.flatMap((p) => {
    const m = last.get(p.id);
    const b = byId.get(p.business_id);
    if (!m || m.direction !== "in" || !b) return [];
    const excerpt = m.body.replace(/\s+/g, " ").trim().slice(0, 160);
    return [{ id: p.id, business: b, name: p.name, status: p.status as ReplyItem["status"], excerpt, at: m.at }];
  });
}

/** Séquences à valider (les mieux notées d'abord), avec leurs e-mails pour valider en un geste. */
async function pendingReviews(businesses: Biz[], limit: number): Promise<{ items: ReviewItem[]; total: number }> {
  const supabase = await createClient();
  const { data: prospects, count } = await supabase
    .from("prospects")
    .select("id, business_id, name, category, city, score", { count: "exact" })
    .eq("status", "to_review")
    .order("score", { ascending: false, nullsFirst: false })
    .limit(limit);
  if (!prospects?.length) return { items: [], total: count ?? 0 };
  const { data: msgs } = await supabase
    .from("prospect_messages")
    .select("id, prospect_id, step, subject, body")
    .in(
      "prospect_id",
      prospects.map((p) => p.id),
    )
    .eq("status", "draft")
    .order("step");
  const byId = new Map(businesses.map((b) => [b.id, b]));
  const items = prospects.flatMap((p) => {
    const b = byId.get(p.business_id);
    const messages = (msgs ?? []).filter((m) => m.prospect_id === p.id).map((m) => ({ id: m.id, subject: m.subject, body: m.body }));
    if (!b || !messages.length) return [];
    return [{ id: p.id, business: b, name: p.name, detail: [p.category, p.city].filter(Boolean).join(" · "), score: p.score, messages }];
  });
  return { items, total: count ?? items.length };
}

/** Entreprises sans e-mail, avec un téléphone : à appeler. */
async function toCall(businesses: Biz[]): Promise<CallItem[]> {
  const supabase = await createClient();
  const rows = await Promise.all(
    businesses.map(async (b) => {
      const { count } = await supabase.from("prospects").select("id", { count: "exact", head: true }).eq("business_id", b.id).eq("status", "no_email").not("phone", "is", null);
      return { business: b, count: count ?? 0 };
    }),
  );
  return rows.filter((r) => r.count > 0);
}

export async function loadToday(): Promise<Today> {
  const all = await listBusinesses();
  const businesses = all.map((b) => ({ id: b.id, slug: b.slug, name: b.name }));
  const prospecting = businesses.filter((b) => all.find((x) => x.id === b.id)?.modules.includes("prospection"));
  const day = zurichDay();
  const [replies, reviews, tasks, calls, alerts] = await Promise.all([
    pendingReplies(businesses),
    pendingReviews(businesses, 8),
    listOpenTasks(),
    toCall(prospecting),
    listAlerts(),
  ]);
  return {
    replies,
    reviews: reviews.items,
    reviewTotal: reviews.total,
    tasks: tasks.filter((t) => t.due_date && t.due_date <= day),
    calls,
    alerts,
    businesses: new Map(businesses.map((b) => [b.id, b])),
  };
}

/** Pastille de « Aujourd'hui » dans le menu : réponses, validations, tâches dues et alertes (les appels n'urgent pas). */
export async function todayCount(): Promise<number> {
  const supabase = await createClient();
  const all = await listBusinesses();
  const businesses = all.map((b) => ({ id: b.id, slug: b.slug, name: b.name }));
  const [replies, review, due, alerts] = await Promise.all([
    pendingReplies(businesses),
    supabase.from("prospects").select("id", { count: "exact", head: true }).eq("status", "to_review"),
    countDueTasks(),
    listAlerts(),
  ]);
  return replies.length + (review.count ?? 0) + due + alerts.length;
}
