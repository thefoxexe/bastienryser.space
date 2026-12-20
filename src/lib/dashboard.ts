import "server-only";
import { createClient } from "@/lib/supabase/server";
import { TIME_ZONE } from "@/lib/format";
import type { Business } from "@/lib/types";

// Accueil : la journée (horaire de cours et fiches Pocket), l'état des automatisations et ce qui vient de se passer.
// Uniquement des données réelles lues en base ; une table absente (migration pas appliquée) donne simplement une section vide.

export type DayCourse = {
  id: string;
  name: string;
  starts: string;
  ends: string;
  location: string | null;
  /** Où en est le cours maintenant. */
  phase: "past" | "now" | "next" | "later";
  /** Avancement du cours en cours (0 à 1). */
  progress: number;
  /** Minutes avant le début (cours à venir). */
  startsIn: number;
  /** L'enregistrement Pocket de ce cours aujourd'hui, s'il est arrivé. */
  recording: { status: string; notionUrl: string | null } | null;
  notionUrl: string | null;
};

/** Le prochain cours, vacances sautées. `date` : AAAA-MM-JJ ; `soon` : dans les 7 prochains jours (le jour de la semaine suffit). */
export type NextCourse = { name: string; weekday: number; starts: string; date: string; soon: boolean } | null;
/** Aujourd'hui tombe dans une période sans cours. */
export type DayPause = { label: string; ends: string | null } | null;

export type AutomationState = {
  key: string;
  label: string;
  icon: "pocket" | "ecole" | "prospection";
  href: string;
  tone: "on" | "off" | "error";
  status: string;
  detail: string | null;
};

export type ActivityItem = {
  id: string;
  at: string;
  kind: "recording" | "exam" | "docs";
  title: string;
  detail: string;
  href: string;
  external: boolean;
  tone: "success" | "warning" | "danger" | "neutral";
};

export type Dashboard = { courses: DayCourse[]; next: NextCourse; pause: DayPause; automations: AutomationState[]; activity: ActivityItem[] };

function zurichNow() {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: TIME_ZONE, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date());
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "0";
  return {
    weekday: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(get("weekday")) + 1,
    minutes: Number(get("hour")) * 60 + Number(get("minute")),
    day: new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE }).format(new Date()),
  };
}
const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const hhmm = (t: string) => t.slice(0, 5);
const zurichDay = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE }).format(new Date(iso));
const timeOf = (iso: string) => new Intl.DateTimeFormat("fr-CH", { timeZone: TIME_ZONE, hour: "2-digit", minute: "2-digit" }).format(new Date(iso));

export async function loadDashboard(businesses: Business[]): Promise<Dashboard> {
  const supabase = await createClient();
  const now = zurichNow();
  const weekAgo = new Date(Date.now() - 7 * 86400e3).toISOString();
  const prospecting = businesses.filter((b) => b.modules.includes("prospection"));

  const [slots, courses, recs, pocket, cyber, preps, docs, prospect, sent, breaks] = await Promise.all([
    supabase.from("schedule_slots").select("course_id, weekday, starts, ends, location"),
    supabase.from("courses").select("id, name, notion_url"),
    supabase
      .from("pocket_recordings")
      .select("id, title, recorded_at, created_at, status, kind, course_id, business_id, notion_url")
      .order("created_at", { ascending: false })
      .limit(30),
    supabase.from("pocket_settings").select("enabled, pocket_key_ref, notion_key_ref, last_polled_at, last_error, cyberlearn_token_ref, cyberlearn_synced_at, cyberlearn_error").eq("id", true).maybeSingle(),
    supabase.from("course_documents").select("id", { count: "exact", head: true }),
    supabase.from("exam_preps").select("id, course_id, kind, focus, status, notion_url, created_at, updated_at").order("created_at", { ascending: false }).limit(6),
    supabase.from("course_documents").select("course_id, shelf, created_at").gte("created_at", weekAgo).order("created_at", { ascending: false }).limit(500),
    prospecting.length ? supabase.from("prospect_settings").select("business_id, enabled, mode").in("business_id", prospecting.map((b) => b.id)) : Promise.resolve({ data: [] }),
    prospecting.length
      ? supabase.from("prospect_messages").select("business_id, sent_at").eq("direction", "out").eq("status", "sent").gte("sent_at", weekAgo).limit(1000)
      : Promise.resolve({ data: [] }),
    supabase.from("school_breaks").select("label, starts, ends").order("starts"),
  ]);

  const courseById = new Map((courses.data ?? []).map((c) => [c.id as string, c as { id: string; name: string; notion_url: string | null }]));
  const bizById = new Map(businesses.map((b) => [b.id, b]));

  // --- La journée --------------------------------------------------------------------------------
  // Vacances, fin de semestre : l'horaire ne compte pas ces jours-là.
  const pauses = ((breaks.error ? [] : breaks.data) ?? []) as { label: string; starts: string; ends: string | null }[];
  const pauseOn = (day: string) => pauses.find((b) => b.starts <= day && (!b.ends || b.ends >= day)) ?? null;
  const today = pauseOn(now.day);
  const todays = (today ? [] : (slots.data ?? []))
    .filter((s) => s.weekday === now.weekday && courseById.has(s.course_id))
    .sort((a, b) => toMin(a.starts) - toMin(b.starts));
  const todayRecs = (recs.data ?? []).filter((r) => zurichDay(r.recorded_at ?? r.created_at) === now.day);
  let nextMarked = false;
  const dayCourses: DayCourse[] = todays.map((s) => {
    const start = toMin(s.starts);
    const end = toMin(s.ends);
    let phase: DayCourse["phase"] = now.minutes >= end ? "past" : now.minutes >= start ? "now" : "later";
    if (phase === "later" && !nextMarked) {
      phase = "next";
      nextMarked = true;
    }
    const rec = todayRecs.find((r) => r.course_id === s.course_id);
    const c = courseById.get(s.course_id)!;
    return {
      id: `${s.course_id}-${s.starts}`,
      name: c.name,
      starts: hhmm(s.starts),
      ends: hhmm(s.ends),
      location: s.location,
      phase,
      startsIn: start - now.minutes,
      progress: phase === "now" ? Math.min(1, Math.max(0, (now.minutes - start) / Math.max(1, end - start))) : phase === "past" ? 1 : 0,
      recording: rec ? { status: rec.status as string, notionUrl: rec.notion_url as string | null } : null,
      notionUrl: c.notion_url,
    };
  });
  // Pas de cours (ou plus de cours) aujourd'hui : le prochain, en sautant les jours sans école (jusqu'à 4 mois).
  let next: NextCourse = null;
  if (!dayCourses.some((c) => c.phase === "now" || c.phase === "next") && slots.data?.length) {
    const base = new Date(`${now.day}T12:00:00Z`);
    for (let i = 1; i <= 120 && !next; i++) {
      const date = new Date(base.getTime() + i * 86400e3).toISOString().slice(0, 10);
      if (pauseOn(date)) continue;
      const wd = ((now.weekday - 1 + i) % 7) + 1;
      const first = (slots.data ?? []).filter((s) => s.weekday === wd && courseById.has(s.course_id)).sort((a, b) => toMin(a.starts) - toMin(b.starts))[0];
      if (first) next = { name: courseById.get(first.course_id)!.name, weekday: wd, starts: hhmm(first.starts), date, soon: i < 7 };
    }
  }

  // --- Automatisations ---------------------------------------------------------------------------
  const automations: AutomationState[] = [];
  const p = pocket.data;
  if (p) {
    const ready = !!p.pocket_key_ref && !!p.notion_key_ref;
    automations.push({
      key: "pocket",
      label: "Pocket",
      icon: "pocket",
      href: "/automatisations/pocket",
      tone: p.last_error ? "error" : ready && p.enabled ? "on" : "off",
      status: !ready ? "Clés à connecter" : p.last_error ? "Erreur au dernier passage" : p.enabled ? "Relevé après chaque cours" : "En pause",
      detail: p.last_error ? String(p.last_error).slice(0, 120) : p.last_polled_at ? `Dernier passage ${zurichDay(p.last_polled_at) === now.day ? `à ${timeOf(p.last_polled_at)}` : `le ${new Intl.DateTimeFormat("fr-CH", { timeZone: TIME_ZONE, day: "numeric", month: "short" }).format(new Date(p.last_polled_at))}`}` : null,
    });
    if (p.cyberlearn_token_ref !== undefined) {
      const connected = !!p.cyberlearn_token_ref;
      automations.push({
        key: "ecole",
        label: "École · Cyberlearn",
        icon: "ecole",
        href: "/automatisations/ecole",
        tone: p.cyberlearn_error ? "error" : connected ? "on" : "off",
        status: !connected ? "Pas connecté" : p.cyberlearn_error ? "Erreur de synchronisation" : "Scan au milieu de chaque cours",
        detail: p.cyberlearn_error ? String(p.cyberlearn_error).slice(0, 120) : cyber.count !== null && connected ? `${cyber.count} document${cyber.count > 1 ? "s" : ""} suivi${cyber.count > 1 ? "s" : ""}` : null,
      });
    }
  }
  const sentBy = new Map<string, number>();
  for (const m of sent.data ?? []) sentBy.set(m.business_id as string, (sentBy.get(m.business_id as string) ?? 0) + 1);
  for (const s of prospect.data ?? []) {
    const b = bizById.get(s.business_id as string);
    if (!b) continue;
    const n = sentBy.get(b.id) ?? 0;
    automations.push({
      key: `prospection-${b.id}`,
      label: prospecting.length > 1 ? `Prospection · ${b.name}` : "Prospection",
      icon: "prospection",
      href: `/automatisations/${b.slug}/prospection`,
      tone: s.enabled ? "on" : "off",
      status: s.enabled ? (s.mode === "auto" ? "Envoi automatique" : "Envoi après validation") : "En pause",
      detail: `${n} e-mail${n > 1 ? "s" : ""} envoyé${n > 1 ? "s" : ""} sur 7 jours`,
    });
  }

  // --- Activité récente --------------------------------------------------------------------------
  const activity: ActivityItem[] = [];
  for (const r of (recs.data ?? []).slice(0, 12)) {
    if (!["done", "needs_review", "error"].includes(r.status)) continue;
    const where = r.course_id ? courseById.get(r.course_id)?.name : r.business_id ? bizById.get(r.business_id)?.name : null;
    const title = r.title || "Enregistrement";
    const done = r.status === "done";
    activity.push({
      id: `rec-${r.id}`,
      at: r.recorded_at ?? r.created_at,
      kind: "recording",
      title: done ? (r.notion_url ? "Fiche Pocket dans Notion" : "Fiche Pocket dans l'app") : r.status === "error" ? "Enregistrement en erreur" : "Enregistrement à ranger",
      detail: [title, where && !title.toLowerCase().includes(where.toLowerCase()) ? where : null].filter(Boolean).join(" · "),
      href: done && r.notion_url ? r.notion_url : `/automatisations/pocket/${r.id}`,
      external: !!(done && r.notion_url),
      tone: done ? "success" : r.status === "error" ? "danger" : "warning",
    });
  }
  const KIND: Record<string, string> = { resume: "Résumé d'examen", formulaire: "Formulaire", questions: "Questions d'entraînement" };
  for (const e of preps.data ?? []) {
    const c = courseById.get(e.course_id);
    const done = e.status === "done";
    activity.push({
      id: `exam-${e.id}`,
      at: e.updated_at ?? e.created_at,
      kind: "exam",
      title: `${KIND[e.kind] ?? "Préparation"} ${done ? "prêt" : e.status === "error" ? "en erreur" : "en préparation"}`,
      detail: [c?.name, e.focus].filter(Boolean).join(" · "),
      href: done && e.notion_url ? e.notion_url : "/automatisations/ecole",
      external: !!(done && e.notion_url),
      tone: done ? "success" : e.status === "error" ? "danger" : "neutral",
    });
  }
  // Nouveaux fichiers de la semaine, regroupés par jour et par branche.
  const groups = new Map<string, { at: string; n: number; name: string }>();
  for (const d of docs.data ?? []) {
    const name = d.shelf === "normes" ? "Normes" : d.course_id ? (courseById.get(d.course_id)?.name ?? "Sans branche") : "Sans branche";
    const key = `${zurichDay(d.created_at)}|${name}`;
    const g = groups.get(key);
    if (g) g.n++;
    else groups.set(key, { at: d.created_at, n: 1, name });
  }
  for (const [key, g] of groups) {
    activity.push({
      id: `docs-${key}`,
      at: g.at,
      kind: "docs",
      title: `${g.n} nouveau${g.n > 1 ? "x" : ""} fichier${g.n > 1 ? "s" : ""}`,
      detail: g.name,
      href: "/automatisations/ecole",
      external: false,
      tone: "neutral",
    });
  }
  activity.sort((a, b) => b.at.localeCompare(a.at));

  return { courses: dayCourses, next, pause: today ? { label: today.label, ends: today.ends } : null, automations, activity: activity.slice(0, 8) };
}
