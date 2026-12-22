import "server-only";
import { listBusinesses } from "@/lib/data";
import { TIME_ZONE } from "@/lib/format";
import { addDays, daysBetween } from "@/lib/revisions-shared";
import { createClient } from "@/lib/supabase/server";

// « Ma semaine » : le bilan d'une semaine (lundi → dimanche) et les priorités. Que des données réelles.

export type Priority = { id: string; title: string; business_id: string | null; done: boolean };
export type WeekSheet = { id: string; title: string; kind: string | null; topic: string | null; at: string; notion_url: string | null };
export type WeekGroup = { key: string; label: string; href: string | null; items: WeekSheet[] };
export type MissedCourse = { day: string; course: string; starts: string };
export type BizNumbers = { id: string; slug: string; name: string; visitors: number | null; visitorsBefore: number | null; revenue: { unit: string; value: number }[] };
export type Suggestion = { title: string; business_id: string | null; why: string };

export type Week = {
  monday: string;
  sunday: string;
  today: string;
  current: boolean;
  priorities: Priority[];
  nextPriorities: Priority[];
  nextMonday: string;
  groups: WeekGroup[];
  sheets: number;
  tasksDone: { id: string; title: string; business: string | null }[];
  tasksLate: { id: string; title: string; business: string | null; due: string }[];
  cardsReviewed: number;
  cardsKnown: number;
  missed: MissedCourse[] | null;
  numbers: BizNumbers[];
  suggestions: Suggestion[];
  businesses: { id: string; name: string }[];
};

export const zurichDay = (d = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE }).format(d);
/** 1 = lundi … 7 = dimanche, pour une date AAAA-MM-JJ. */
export const isoWeekday = (day: string) => ((new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7) + 1;
export const mondayOf = (day: string) => addDays(day, 1 - isoWeekday(day));

/** Minuit à Zurich d'un jour, en ISO UTC. */
function zurichStart(day: string) {
  const guess = new Date(`${day}T00:00:00Z`);
  const shown = new Date(guess.toLocaleString("en-US", { timeZone: TIME_ZONE }));
  const utc = new Date(guess.toLocaleString("en-US", { timeZone: "UTC" }));
  return new Date(guess.getTime() - (shown.getTime() - utc.getTime())).toISOString();
}

const KIND: Record<string, string> = { cours: "Cours", reunion: "Réunions", idee: "Idées", autre: "Notes" };

export async function loadWeek(mondayParam?: string | null): Promise<Week> {
  const supabase = await createClient();
  const today = zurichDay();
  const monday = mondayParam && /^\d{4}-\d{2}-\d{2}$/.test(mondayParam) && isoWeekday(mondayParam) === 1 && mondayParam <= today ? mondayParam : mondayOf(today);
  const sunday = addDays(monday, 6);
  const nextMonday = addDays(monday, 7);
  const from = zurichStart(monday);
  const to = zurichStart(nextMonday);
  const last = sunday < today ? sunday : today;

  const [businesses, prio, recs, done, late, events, slots, breaks, courses, settings, points, exams, openTasks] = await Promise.all([
    listBusinesses(),
    supabase.from("week_priorities").select("id, week, title, business_id, done, position").in("week", [monday, nextMonday]).order("position").order("created_at"),
    supabase
      .from("pocket_recordings")
      .select("id, title, kind, topic, business_id, course_id, recorded_at, created_at, notion_url, status")
      .eq("status", "done")
      .gte("recorded_at", from)
      .lt("recorded_at", to)
      .order("recorded_at", { ascending: false }),
    supabase.from("project_tasks").select("id, title, business_id").eq("status", "done").gte("done_at", from).lt("done_at", to).order("done_at", { ascending: false }).limit(50),
    supabase.from("project_tasks").select("id, title, business_id, due_date").neq("status", "done").lt("due_date", today).order("due_date").limit(30),
    supabase.from("review_events").select("known").gte("at", from).lt("at", to),
    supabase.from("schedule_slots").select("course_id, weekday, starts"),
    supabase.from("school_breaks").select("starts, ends"),
    supabase.from("courses").select("id, name"),
    supabase.from("pocket_settings").select("pocket_key_ref").eq("id", true).maybeSingle(),
    supabase.from("metric_points").select("business_id, metric, day, unit, value").in("metric", ["visitors", "ga_users", "revenue"]).gte("day", addDays(monday, -7)).lte("day", sunday),
    supabase.from("exams").select("course_id, day").gte("day", today).order("day").limit(10),
    supabase.from("project_tasks").select("title, business_id, priority, due_date").neq("status", "done").order("due_date", { ascending: true, nullsFirst: false }).limit(60),
  ]);

  const biz = new Map(businesses.map((b) => [b.id, b]));
  const courseName = new Map((courses.data ?? []).map((c) => [c.id as string, c.name as string]));
  const toPrio = (p: { id: string; title: string; business_id: string | null; done: boolean }) => ({ id: p.id, title: p.title, business_id: p.business_id, done: p.done });
  const prios = (prio.error ? [] : prio.data) ?? [];

  // Fiches : par business, puis par cours, puis par type.
  const groups = new Map<string, WeekGroup>();
  for (const r of recs.data ?? []) {
    const b = r.business_id ? biz.get(r.business_id) : null;
    const key = b ? `b:${b.id}` : r.course_id ? "cours" : `k:${r.kind ?? "autre"}`;
    const label = b ? b.name : r.course_id ? "École" : (KIND[r.kind ?? "autre"] ?? "Notes");
    const g = groups.get(key) ?? { key, label, href: b ? `/b/${b.slug}` : r.course_id ? "/revisions" : null, items: [] };
    g.items.push({
      id: r.id,
      title: r.title || "Sans titre",
      kind: r.kind,
      topic: r.course_id ? (courseName.get(r.course_id) ?? null) : r.topic,
      at: r.recorded_at ?? r.created_at,
      notion_url: r.notion_url,
    });
    groups.set(key, g);
  }

  // Cours sans enregistrement : chaque créneau passé de la semaine, hors vacances, sans fiche de ce cours ce jour-là.
  let missed: MissedCourse[] | null = null;
  if (settings.data?.pocket_key_ref) {
    const pauses = ((breaks.error ? [] : breaks.data) ?? []) as { starts: string; ends: string | null }[];
    const recorded = new Set((recs.data ?? []).filter((r) => r.course_id && r.recorded_at).map((r) => `${r.course_id}|${zurichDay(new Date(r.recorded_at!))}`));
    missed = [];
    for (let d = monday; d <= last && d < today; d = addDays(d, 1)) {
      if (pauses.some((p) => p.starts <= d && (!p.ends || p.ends >= d))) continue;
      for (const s of (slots.data ?? []).filter((x) => x.weekday === isoWeekday(d))) {
        if (!recorded.has(`${s.course_id}|${d}`) && courseName.has(s.course_id)) missed.push({ day: d, course: courseName.get(s.course_id)!, starts: String(s.starts).slice(0, 5) });
      }
    }
  }

  // Chiffres par business : visiteurs (Plausible, sinon Analytics) cette semaine et la précédente, encaissements par devise.
  const pts = (points.data ?? []).map((p) => ({ ...p, value: Number(p.value) }));
  const numbers: BizNumbers[] = businesses
    .map((b) => {
      const mine = pts.filter((p) => p.business_id === b.id);
      const metric = mine.some((p) => p.metric === "visitors") ? "visitors" : "ga_users";
      const v = mine.filter((p) => p.metric === metric);
      const now = v.filter((p) => p.day >= monday && p.day <= last);
      const before = v.filter((p) => p.day >= addDays(monday, -7) && p.day <= addDays(last, -7));
      const rev = new Map<string, number>();
      for (const p of mine.filter((p) => p.metric === "revenue" && p.day >= monday)) rev.set(p.unit || "", (rev.get(p.unit || "") ?? 0) + p.value);
      return {
        id: b.id,
        slug: b.slug,
        name: b.name,
        visitors: now.length ? now.reduce((a, p) => a + p.value, 0) : null,
        visitorsBefore: before.length ? before.reduce((a, p) => a + p.value, 0) : null,
        revenue: [...rev.entries()].filter(([, val]) => val > 0).map(([unit, value]) => ({ unit, value })),
      };
    })
    .filter((n) => n.visitors !== null || n.revenue.length);

  // Idées de priorités pour la semaine suivante, tirées de ce qui attend vraiment.
  const suggestions: Suggestion[] = [];
  for (const e of exams.data ?? []) {
    const left = daysBetween(today, e.day);
    if (left <= 21 && courseName.has(e.course_id)) suggestions.push({ title: `Réviser ${courseName.get(e.course_id)}`, business_id: null, why: `examen dans ${left} jour${left > 1 ? "s" : ""}` });
  }
  for (const t of late.data ?? []) suggestions.push({ title: t.title, business_id: t.business_id, why: `en retard depuis le ${t.due_date.split("-").reverse().slice(0, 2).join(".")}` });
  for (const t of (openTasks.data ?? []).filter((t) => t.priority === "high")) suggestions.push({ title: t.title, business_id: t.business_id, why: "priorité haute" });
  for (const t of (openTasks.data ?? []).filter((t) => t.due_date && t.due_date >= today && t.due_date <= addDays(nextMonday, 6))) {
    suggestions.push({ title: t.title, business_id: t.business_id, why: `pour le ${t.due_date!.split("-").reverse().slice(0, 2).join(".")}` });
  }
  const taken = new Set(prios.map((p) => p.title.toLowerCase()));
  const seen = new Set<string>();
  const uniqueSuggestions = suggestions.filter((s) => {
    const k = s.title.toLowerCase();
    if (seen.has(k) || taken.has(k)) return false;
    seen.add(k);
    return true;
  });

  const ev = (events.error ? [] : events.data) ?? [];
  return {
    monday,
    sunday,
    today,
    current: monday === mondayOf(today),
    priorities: prios.filter((p) => p.week === monday).map(toPrio),
    nextPriorities: prios.filter((p) => p.week === nextMonday).map(toPrio),
    nextMonday,
    groups: [...groups.values()].sort((a, b) => b.items.length - a.items.length),
    sheets: (recs.data ?? []).length,
    tasksDone: (done.data ?? []).map((t) => ({ id: t.id, title: t.title, business: biz.get(t.business_id)?.name ?? null })),
    tasksLate: (late.data ?? []).map((t) => ({ id: t.id, title: t.title, business: biz.get(t.business_id)?.name ?? null, due: t.due_date })),
    cardsReviewed: ev.length,
    cardsKnown: ev.filter((e) => e.known).length,
    missed,
    numbers,
    suggestions: uniqueSuggestions.slice(0, 6),
    businesses: businesses.map((b) => ({ id: b.id, name: b.name })),
  };
}
