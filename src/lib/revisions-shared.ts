// Révisions : calculs purs (planning, intervalles), utilisables côté serveur comme côté client.

/** Jours d'attente avant de revoir une carte, selon sa boîte (0 = à revoir dès demain … 5 = sue). */
export const INTERVALS = [1, 1, 2, 4, 8, 16] as const;
/** Cartes au plus par jour : une vingtaine de minutes. */
export const DAILY_CARDS = 30;

export type PlanCourse = { id: string; name: string; examDay: string; sheets: number; cards: number; mastered: number };
export type PlanDay = { day: string; courses: { id: string; name: string }[]; exams: { id: string; name: string }[] };

const DAY = 86400e3;
export const addDays = (iso: string, n: number) => new Date(new Date(`${iso}T12:00:00Z`).getTime() + n * DAY).toISOString().slice(0, 10);
export const daysBetween = (a: string, b: string) => Math.round((new Date(`${b}T12:00:00Z`).getTime() - new Date(`${a}T12:00:00Z`).getTime()) / DAY);

/** Le prochain passage d'une carte : la boîte monte si elle est sue, retombe à zéro sinon ; jamais après la veille de l'examen. */
export function nextReview(box: number, known: boolean, today: string, examDay: string | null) {
  const next = known ? Math.min(5, box + 1) : 0;
  let wait: number = INTERVALS[next];
  if (examDay) {
    const left = daysBetween(today, examDay) - 1;
    if (left >= 1) wait = Math.min(wait, left);
  }
  return { box: next, due: addDays(today, wait) };
}

/**
 * Le planning jour par jour jusqu'au dernier examen : deux cours au plus par jour.
 * Un cours passe d'autant plus tôt et souvent que son examen est proche, qu'il a peu de fiches et peu de cartes sues.
 * La veille d'un examen est réservée à ce cours.
 */
export function buildPlan(courses: PlanCourse[], today: string, days = 21): PlanDay[] {
  if (!courses.length) return [];
  const last = courses.reduce((m, c) => (c.examDay > m ? c.examDay : m), today);
  const used = new Map<string, number>();
  const plan: PlanDay[] = [];
  for (let i = 0; i < days; i++) {
    const day = addDays(today, i);
    if (day > last) break;
    const exams = courses.filter((c) => c.examDay === day).map((c) => ({ id: c.id, name: c.name }));
    const open = courses.filter((c) => c.examDay > day);
    const eve = open.filter((c) => daysBetween(day, c.examDay) === 1);
    const scored = open
      .filter((c) => !eve.includes(c))
      .map((c) => {
        const left = daysBetween(day, c.examDay);
        const need = 1 + (c.sheets < 3 ? 0.6 : c.sheets < 6 ? 0.3 : 0) + (c.cards ? 1 - c.mastered / c.cards : 1) * 0.6;
        // Un cours déjà donné plusieurs fois laisse la place aux autres.
        return { c, score: (need / Math.max(1, left)) * Math.pow(0.7, used.get(c.id) ?? 0) };
      })
      .sort((a, b) => b.score - a.score)
      .map((x) => x.c);
    const pick = [...eve, ...scored].slice(0, eve.length ? Math.max(1, eve.length) : 2);
    for (const c of pick) used.set(c.id, (used.get(c.id) ?? 0) + 1);
    plan.push({ day, courses: pick.map((c) => ({ id: c.id, name: c.name })), exams });
  }
  return plan;
}
