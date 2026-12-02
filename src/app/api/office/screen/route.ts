import { NextResponse } from "next/server";
import { isAdmin } from "@/lib/auth";
import { listBusinesses } from "@/lib/data";
import { callEdgeFunction } from "@/lib/edge";
import { createClient } from "@/lib/supabase/server";
import { DEFAULT_SCHEDULE, onDuty, type Schedule } from "@/lib/schedule";

export const dynamic = "force-dynamic";

const AGENTS = ["ceo", "chercheur", "analyste", "commercial", "courrier", "community", "fiduciaire"] as const;
type AgentId = (typeof AGENTS)[number];

/** Ce qu'affiche l'ordinateur d'un agent dans le bureau 3D : ses vraies données, relues toutes les quelques secondes. */
export async function GET(req: Request) {
  try {
    return await screen(req);
  } catch (e) {
    console.error("office/screen", e);
    return NextResponse.json({ error: e instanceof Error ? e.message : "erreur" }, { status: 500 });
  }
}

async function screen(req: Request) {
  if (!(await isAdmin())) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const agent = new URL(req.url).searchParams.get("agent") as AgentId | null;
  if (!agent || !AGENTS.includes(agent)) return NextResponse.json({ error: "agent inconnu" }, { status: 400 });
  const businesses = await listBusinesses();
  const biz = businesses.find((b) => b.modules.includes("prospection")) ?? businesses[0];
  if (!biz) return NextResponse.json({ error: "aucun business" }, { status: 404 });
  const db = await createClient();
  const id = biz.id;
  const headers = { "Cache-Control": "no-store" };

  // Hors de ses horaires, l'ordinateur est en veille : rien n'est lu, rien n'est lancé. Seul le CEO reste allumé.
  if (agent !== "ceo") {
    const { data: row } = await db.from("agents").select("schedule").eq("id", agent).maybeSingle();
    if (!onDuty((row?.schedule as Schedule | null) ?? DEFAULT_SCHEDULE)) return NextResponse.json({ asleep: true }, { headers });
  }

  if (agent === "ceo") {
    // Ce que l'équipe apporte au CEO : réponses triées, e-mails à valider, nouveaux clients, avis des conseillers.
    const since = new Date(Date.now() - 7 * 86400_000).toISOString();
    const [feed, team, toReview, interested, settings] = await Promise.all([
      db
        .from("agent_logs")
        .select("id, agent, level, message, created_at")
        .gte("created_at", since)
        .order("created_at", { ascending: false })
        .limit(300),
      db.from("agents").select("id, name"),
      db.from("prospects").select("id", { count: "exact", head: true }).eq("business_id", id).eq("status", "to_review"),
      db.from("prospects").select("id", { count: "exact", head: true }).eq("business_id", id).eq("status", "interested"),
      db.from("prospect_settings").select("next_send_at").eq("business_id", id).maybeSingle(),
    ]);
    return NextResponse.json(
      {
        feed: (feed.data ?? [])
          .filter(
            (l) =>
              l.level === "error" ||
              l.agent === "courrier" ||
              ((l.agent === "commercial" || l.agent === "fiduciaire") && /valider|client/i.test(l.message)),
          )
          .slice(0, 40),
        names: Object.fromEntries((team.data ?? []).filter((a) => a.name).map((a) => [a.id, a.name])),
        toReview: toReview.count ?? 0,
        interested: interested.count ?? 0,
        nextSendAt: settings.data?.next_send_at ?? null,
      },
      { headers },
    );
  }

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

  if (agent === "commercial" || agent === "fiduciaire") {
    // Salma (artisans) et Chloé (fiduciaires) : même application d'envoi, chacune ses e-mails.
    const segment = agent === "fiduciaire" ? "fiduciaire" : "metier";
    const [settingsRes, queue, review, sent] = await Promise.all([
      db.from("prospect_settings").select("next_send_at, daily_limit, fiduciary_next_send_at, fiduciary_daily_limit, mail_email, mode").eq("business_id", id).maybeSingle(),
      db
        .from("prospect_messages")
        .select("id, step, subject, scheduled_at, prospect:prospects(name, email)")
        .eq("business_id", id)
        .eq("segment", segment)
        .eq("direction", "out")
        .eq("status", "approved")
        .order("scheduled_at", { ascending: true, nullsFirst: false })
        .limit(20),
      db.from("prospect_messages").select("id, step, subject, body, prospect:prospects(name, email)").eq("business_id", id).eq("segment", segment).eq("direction", "out").eq("status", "draft").eq("step", 0).order("created_at", { ascending: false }).limit(12),
      db.from("prospect_messages").select("id, step, subject, sent_at, prospect:prospects(name, email)").eq("business_id", id).eq("segment", segment).eq("direction", "out").eq("status", "sent").order("sent_at", { ascending: false }).limit(15),
    ]);
    const st = settingsRes.data;
    const settings = st
      ? {
          next_send_at: segment === "fiduciaire" ? st.fiduciary_next_send_at : st.next_send_at,
          daily_limit: segment === "fiduciaire" ? st.fiduciary_daily_limit : st.daily_limit,
          mail_email: st.mail_email,
          mode: st.mode,
        }
      : null;
    return NextResponse.json({ settings, queue: queue.data ?? [], review: review.data ?? [], sent: sent.data ?? [] }, { headers });
  }

  if (agent === "courrier") {
    // Écran ouvert : la boîte est relue au plus toutes les 30 secondes, pour voir un e-mail quasi en direct.
    const { data: st } = await db.from("prospect_settings").select("mail_status, inbox_checked_at").eq("business_id", id).maybeSingle();
    if (st?.mail_status === "connected" && (!st.inbox_checked_at || Date.now() - new Date(st.inbox_checked_at).getTime() > 30_000)) {
      await db.from("prospect_settings").update({ inbox_checked_at: new Date().toISOString() }).eq("business_id", id);
      await callEdgeFunction("prospect", { action: "run", step: "inbox", business_id: id }, 20_000);
    }
    const [inbox, direct, settings] = await Promise.all([
      db.from("prospect_messages").select("id, subject, body, label, sent_at, prospect:prospects(id, name, email)").eq("business_id", id).eq("direction", "in").order("sent_at", { ascending: false }).limit(25),
      db.from("inbox_messages").select("id, subject, body, received_at, from_email, from_name").eq("business_id", id).order("received_at", { ascending: false }).limit(25),
      db.from("prospect_settings").select("mail_email, mail_status").eq("business_id", id).maybeSingle(),
    ]);
    const all = [
      ...(inbox.data ?? []),
      ...(direct.data ?? []).map((m) => ({ id: m.id, subject: m.subject, body: m.body, label: "direct", sent_at: m.received_at, prospect: { id: null, name: m.from_name || m.from_email, email: m.from_email } })),
    ]
      .sort((a, b) => String(b.sent_at).localeCompare(String(a.sent_at)))
      .slice(0, 30);
    return NextResponse.json({ inbox: all, mailbox: settings.data?.mail_email ?? null, status: settings.data?.mail_status ?? null }, { headers });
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

  return NextResponse.json({ error: "agent inconnu" }, { status: 400 });
}
