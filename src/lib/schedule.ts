// Emploi du temps des agents (heure de Zurich). Même logique que supabase/functions/_shared/schedule.ts.

/** pause : coupure de midi (aucune activité pendant ce créneau, même pour un agent « à toute heure »). */
export type Schedule = { always?: boolean; days: number[]; start: string; end: string; pause?: { start: string; end: string } | null };

export const DEFAULT_SCHEDULE: Schedule = { days: [1, 2, 3, 4, 5], start: "08:00", end: "17:30", pause: { start: "12:00", end: "13:00" } };

const minutes = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
};

/** Jour (1 = lundi … 7 = dimanche) et minute de la journée à Zurich. */
export function zurichClock(d = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Zurich", weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false })
      .formatToParts(d)
      .map((p) => [p.type, p.value]),
  );
  const day = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(parts.weekday) + 1;
  return { day, minute: (Number(parts.hour) % 24) * 60 + Number(parts.minute) };
}

/**
 * Pause de midi au bureau 3D : pendant qu'Enzo mange, Florian n'a pas le droit de manger.
 * De 12 h 02 à 12 h 58 (jours ouvrables), il s'installe au poste d'Enzo et révise SCIA.
 */
export function sciaLesson(d = new Date()) {
  const { day, minute } = zurichClock(d);
  return day >= 1 && day <= 5 && minute >= 12 * 60 + 2 && minute < 12 * 60 + 58;
}

export function onDuty(s: Schedule | null | undefined, d = new Date()) {
  const sch = s ?? DEFAULT_SCHEDULE;
  const { day, minute } = zurichClock(d);
  if (sch.pause && minute >= minutes(sch.pause.start) && minute < minutes(sch.pause.end)) return false;
  if (sch.always) return true;
  return sch.days.includes(day) && minute >= minutes(sch.start) && minute < minutes(sch.end);
}

/** Minutes de travail entre deux heures de la journée, coupure de midi déduite. */
function workedBetween(s: Schedule, from: number, to: number) {
  const a = Math.max(from, minutes(s.start));
  const b = Math.min(to, minutes(s.end));
  let total = Math.max(0, b - a);
  if (s.pause) total -= Math.max(0, Math.min(b, minutes(s.pause.end)) - Math.max(a, minutes(s.pause.start)));
  return Math.max(0, total);
}

/** Minutes de travail déjà faites aujourd'hui et minutes de travail totales de la journée. */
export function workdayProgress(s: Schedule, d = new Date()) {
  const { minute } = zurichClock(d);
  return { done: workedBetween(s, 0, minute), total: Math.max(1, workedBetween(s, 0, 24 * 60)), left: workedBetween(s, minute, 24 * 60) };
}

/** Jours de travail restants dans le mois, aujourd'hui compris. */
export function workdaysLeftInMonth(s: Schedule, d = new Date()) {
  const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Zurich", year: "numeric", month: "2-digit", day: "2-digit" });
  const [y, m, day] = fmt.format(d).split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  let n = 0;
  for (let i = day; i <= last; i++) {
    const wd = ((new Date(Date.UTC(y, m - 1, i)).getUTCDay() + 6) % 7) + 1;
    if (s.always || s.days.includes(wd)) n++;
  }
  return Math.max(1, n);
}

const DAY_SHORT = ["lun", "mar", "mer", "jeu", "ven", "sam", "dim"];

/** « lun–ven, 08:00–17:30 », « tous les jours, 08:00–17:30 » ou « à toute heure ». */
export function describeSchedule(s: Schedule) {
  if (s.always) return s.pause ? `à toute heure, sauf ${s.pause.start}–${s.pause.end}` : "à toute heure";
  const days = [...s.days].sort((a, b) => a - b);
  const consecutive = days.every((d, i) => i === 0 || d === days[i - 1] + 1);
  const span =
    days.length === 7 ? "tous les jours" : days.length && consecutive && days.length > 2 ? `${DAY_SHORT[days[0] - 1]}–${DAY_SHORT[days.at(-1)! - 1]}` : days.map((d) => DAY_SHORT[d - 1]).join(", ") || "aucun jour";
  return `${span}, ${s.start}–${s.end}${s.pause ? `, pause ${s.pause.start}–${s.pause.end}` : ""}`;
}

export type Presence = "present" | "lunch" | "away";

/** Où est l'agent en ce moment : à son poste, à table pour manger (pause de midi), ou pas au bureau. */
export function presenceOf(s: Schedule | null | undefined, d = new Date()): Presence {
  const sch = s ?? DEFAULT_SCHEDULE;
  const { day, minute } = zurichClock(d);
  const inPause = !!sch.pause && minute >= minutes(sch.pause.start) && minute < minutes(sch.pause.end);
  if (sch.always) return inPause ? "lunch" : "present";
  const workday = sch.days.includes(day);
  const inHours = minute >= minutes(sch.start) && minute < minutes(sch.end);
  if (!workday || !inHours) return "away";
  return inPause ? "lunch" : "present";
}

const DAY_LONG = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"];

/** « à 13:00 », « demain à 08:00 », « lundi à 08:00 » : quand l'agent revient. */
export function backAt(s: Schedule, d = new Date()) {
  const { day, minute } = zurichClock(d);
  if (s.pause && minute >= minutes(s.pause.start) && minute < minutes(s.pause.end)) return `à ${s.pause.end}`;
  if (s.days.includes(day) && minute < minutes(s.start)) return `à ${s.start}`;
  for (let i = 1; i <= 7; i++) {
    const next = ((day - 1 + i) % 7) + 1;
    if (s.days.includes(next)) return `${i === 1 ? "demain" : DAY_LONG[next - 1]} à ${s.start}`;
  }
  return "";
}
