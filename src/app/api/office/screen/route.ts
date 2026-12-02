import { NextResponse } from "next/server";
import { isAdmin } from "@/lib/auth";
import { listBusinesses } from "@/lib/data";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const AGENTS = ["chercheur", "analyste", "commercial", "courrier", "community", "conseil_web", "conseil_business"] as const;
type AgentId = (typeof AGENTS)[number];

/** Ce qu'affiche l'ordinateur d'un agent dans le bureau 3D : ses vraies données, relues toutes les quelques secondes. */
export async function GET(req: Request) {
  if (!(await isAdmin())) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const agent = new URL(req.url).searchParams.get("agent") as AgentId | null;
  if (!agent || !AGENTS.includes(agent)) return NextResponse.json({ error: "agent inconnu" }, { status: 400 });
  const businesses = await listBusinesses();
  const biz = businesses.find((b) => b.modules.includes("prospection")) ?? businesses[0];
  if (!biz) return NextResponse.json({ error: "aucun business" }, { status: 404 });
  const db = await createClient();
  const id = biz.id;
  const headers = { "Cache-Control": "no-store" };

  if (agent === "chercheur") {
    const [searches, places, settings] = await Promise.all([
      db.from("prospect_searches").select("query, found, exhausted, last_run_at").eq("business_id", id).not("last_run_at", "is", null).order("last_run_at", { ascending: false }).limit(8),
      db.from("prospects").select("id, name, category, city, rating, reviews, website, created_at").eq("business_id", id).order("created_at", { ascending: false }).limit(30),
      db.from("prospect_settings").select("places_calls, places_month, places_day, places_day_calls").eq("business_id", id).maybeSingle(),
    ]);
    const month = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Zurich" }).format(new Date());
    const s = settings.data;
    return NextResponse.json(
      {
        searches: searches.data ?? [],
        places: places.data ?? [],
        monthCalls: s?.places_month === month.slice(0, 7) ? (s?.places_calls ?? 0) : 0,
        todayCalls: s?.places_day === month ? (s?.places_day_calls ?? 0) : 0,
      },
      { headers },
    );
  }

  if (agent === "analyste") {
    const [queue, queueCount, done] = await Promise.all([
      db.from("prospects").select("id, name, website, city, created_at").eq("business_id", id).eq("status", "new").order("reviews", { ascending: false, nullsFirst: false }).limit(15),
      db.from("prospects").select("id", { count: "exact", head: true }).eq("business_id", id).eq("status", "new"),
      db
        .from("prospects")
        .select("id, name, website, email, status, updated_at")
        .eq("business_id", id)
        .in("status", ["qualified", "no_email", "not_relevant", "customer", "to_review", "approved", "contacted"])
        .order("updated_at", { ascending: false })
        .limit(20),
    ]);
    return NextResponse.json({ queue: queue.data ?? [], queueCount: queueCount.count ?? 0, done: done.data ?? [] }, { headers });
  }

  if (agent === "commercial") {
    const [settings, queue, review, sent] = await Promise.all([
      db.from("prospect_settings").select("next_send_at, daily_limit, mail_email, mode").eq("business_id", id).maybeSingle(),
      db
        .from("prospect_messages")
        .select("id, step, subject, scheduled_at, prospect:prospects(name, email)")
        .eq("business_id", id)
        .eq("direction", "out")
        .eq("status", "approved")
        .order("scheduled_at", { ascending: true, nullsFirst: false })
        .limit(20),
      db.from("prospect_messages").select("id, step, subject, body, prospect:prospects(name, email)").eq("business_id", id).eq("direction", "out").eq("status", "draft").eq("step", 0).order("created_at", { ascending: false }).limit(12),
      db.from("prospect_messages").select("id, step, subject, sent_at, prospect:prospects(name, email)").eq("business_id", id).eq("direction", "out").eq("status", "sent").order("sent_at", { ascending: false }).limit(15),
    ]);
    return NextResponse.json({ settings: settings.data, queue: queue.data ?? [], review: review.data ?? [], sent: sent.data ?? [] }, { headers });
  }

  if (agent === "courrier") {
    const [inbox, settings] = await Promise.all([
      db.from("prospect_messages").select("id, subject, body, label, sent_at, prospect:prospects(id, name, email)").eq("business_id", id).eq("direction", "in").order("sent_at", { ascending: false }).limit(25),
      db.from("prospect_settings").select("mail_email, mail_status").eq("business_id", id).maybeSingle(),
    ]);
    return NextResponse.json({ inbox: inbox.data ?? [], mailbox: settings.data?.mail_email ?? null, status: settings.data?.mail_status ?? null }, { headers });
  }

  if (agent === "community") {
    const ids = businesses.map((b) => b.id);
    const [scheduled, published] = await Promise.all([
      db.from("posts").select("id, title, scheduled_at, business_id, post_targets(network, caption, status)").in("business_id", ids).eq("status", "scheduled").order("scheduled_at").limit(12),
      db.from("posts").select("id, title, published_at, business_id, post_targets(network, caption, status, permalink)").in("business_id", ids).eq("status", "published").order("published_at", { ascending: false }).limit(8),
    ]);
    const names = Object.fromEntries(businesses.map((b) => [b.id, b.name]));
    return NextResponse.json({ scheduled: scheduled.data ?? [], published: published.data ?? [], names }, { headers });
  }

  const { data } = await db.from("advisor_notes").select("verdict, content, created_at").eq("agent", agent).order("created_at", { ascending: false }).limit(1).maybeSingle();
  return NextResponse.json({ note: data ?? null }, { headers });
}
