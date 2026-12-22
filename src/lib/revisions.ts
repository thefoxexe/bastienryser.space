import "server-only";
import { TIME_ZONE } from "@/lib/format";
import { buildPlan, daysBetween, DAILY_CARDS, type PlanCourse, type PlanDay } from "@/lib/revisions-shared";
import { createClient } from "@/lib/supabase/server";

// Révisions : examens de la session, cartes à revoir, planning du jour. Tout vient des tables (fiches Pocket, cartes).

export type Exam = { id: string; course_id: string; course: string; day: string; label: string | null; daysLeft: number };
export type Card = { id: string; course_id: string; course: string; front: string; back: string; source: "terme" | "question"; box: number; examDay: string | null };
export type CourseRevision = PlanCourse & { examId: string | null; label: string | null; due: number; questions: number };
export type Revisions = {
  today: string;
  exams: Exam[];
  courses: CourseRevision[];
  /** Tous les cours connus (pour ajouter un examen). */
  allCourses: { id: string; name: string }[];
  plan: PlanDay[];
  todayPlan: PlanDay | null;
  due: number;
  doneToday: number;
  knownToday: number;
  ready: boolean;
};

export const zurichToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE }).format(new Date());

/** Minuit à Zurich, en ISO UTC (pour compter les réponses du jour). */
function zurichMidnight(day: string) {
  const guess = new Date(`${day}T00:00:00Z`);
  const shown = new Date(guess.toLocaleString("en-US", { timeZone: TIME_ZONE }));
  const utc = new Date(guess.toLocaleString("en-US", { timeZone: "UTC" }));
  return new Date(guess.getTime() - (shown.getTime() - utc.getTime())).toISOString();
}

export async function loadRevisions(): Promise<Revisions> {
  const supabase = await createClient();
  const today = zurichToday();
  const [courses, exams, cards, sheets, events] = await Promise.all([
    supabase.from("courses").select("id, name").order("name"),
    supabase.from("exams").select("id, course_id, day, label").gte("day", today).order("day"),
    supabase.from("review_cards").select("course_id, box, due, source"),
    supabase.from("pocket_recordings").select("course_id").eq("kind", "cours").eq("status", "done").not("course_id", "is", null),
    supabase.from("review_events").select("known").gte("at", zurichMidnight(today)),
  ]);
  const names = new Map((courses.data ?? []).map((c) => [c.id as string, c.name as string]));
  const ready = !exams.error && !cards.error;
  const examList: Exam[] = ((exams.error ? [] : exams.data) ?? [])
    .filter((e) => names.has(e.course_id))
    .map((e) => ({ id: e.id, course_id: e.course_id, course: names.get(e.course_id)!, day: e.day, label: e.label, daysLeft: daysBetween(today, e.day) }));

  const sheetCount = new Map<string, number>();
  for (const r of sheets.data ?? []) sheetCount.set(r.course_id as string, (sheetCount.get(r.course_id as string) ?? 0) + 1);
  const stat = new Map<string, { cards: number; mastered: number; due: number; questions: number }>();
  for (const c of (cards.error ? [] : cards.data) ?? []) {
    const s = stat.get(c.course_id) ?? { cards: 0, mastered: 0, due: 0, questions: 0 };
    s.cards++;
    if (c.box >= 4) s.mastered++;
    if (c.due <= today) s.due++;
    if (c.source === "question") s.questions++;
    stat.set(c.course_id, s);
  }

  // Un cours par examen (le plus proche s'il y en a deux), puis les cours qui ont des cartes sans examen.
  const firstExam = new Map<string, Exam>();
  for (const e of examList) if (!firstExam.has(e.course_id)) firstExam.set(e.course_id, e);
  const ids = new Set([...firstExam.keys(), ...stat.keys()]);
  const list: CourseRevision[] = [...ids]
    .filter((id) => names.has(id))
    .map((id) => {
      const s = stat.get(id) ?? { cards: 0, mastered: 0, due: 0, questions: 0 };
      const e = firstExam.get(id);
      return { id, name: names.get(id)!, examDay: e?.day ?? "", examId: e?.id ?? null, label: e?.label ?? null, sheets: sheetCount.get(id) ?? 0, ...s };
    })
    .sort((a, b) => (a.examDay || "9999").localeCompare(b.examDay || "9999") || a.name.localeCompare(b.name));

  const plan = buildPlan(
    list.filter((c) => c.examDay),
    today,
  );
  const doneToday = events.data?.length ?? 0;
  const due = list.reduce((a, c) => a + c.due, 0);
  return {
    today,
    exams: examList,
    courses: list,
    allCourses: (courses.data ?? []).map((c) => ({ id: c.id, name: c.name })),
    plan,
    todayPlan: plan[0]?.day === today ? plan[0] : null,
    due: Math.max(0, Math.min(due, DAILY_CARDS - doneToday)),
    doneToday,
    knownToday: (events.data ?? []).filter((e) => e.known).length,
    ready,
  };
}

/**
 * Les cartes du jour : d'abord celles des cours du planning, puis les examens les plus proches ;
 * dans un cours, les moins sues d'abord. Au plus ce qu'il reste du quota du jour.
 */
export async function dueCards(courseId?: string | null): Promise<Card[]> {
  const supabase = await createClient();
  const r = await loadRevisions();
  if (!r.ready) return [];
  const limit = courseId ? DAILY_CARDS : r.due;
  if (!limit) return [];
  let q = supabase.from("review_cards").select("id, course_id, front, back, source, box, due").lte("due", r.today).order("box").order("due").limit(300);
  if (courseId) q = q.eq("course_id", courseId);
  const { data } = await q;
  const order = [...(r.todayPlan?.courses.map((c) => c.id) ?? []), ...r.courses.map((c) => c.id)];
  const rank = (id: string) => {
    const i = order.indexOf(id);
    return i < 0 ? 999 : i;
  };
  const exam = new Map(r.courses.map((c) => [c.id, c.examDay || null]));
  const name = new Map(r.allCourses.map((c) => [c.id, c.name]));
  return (data ?? [])
    .sort((a, b) => rank(a.course_id) - rank(b.course_id) || a.box - b.box)
    .slice(0, limit)
    .map((c) => ({ ...c, course: name.get(c.course_id) ?? "", examDay: exam.get(c.course_id) ?? null }) as Card);
}
