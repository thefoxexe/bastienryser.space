// Emploi du temps des agents (heure de Zurich). Même logique que src/lib/schedule.ts côté panel.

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

/** Ajoute des minutes de travail (soirs, nuits, pause de midi et jours non travaillés sautés). */
export function addWorkMinutes(s: Schedule, from: Date, minutes: number) {
  let d = new Date(from.getTime());
  let left = Math.max(0, minutes);
  for (let i = 0; i < 8 * 1440 && left > 0; i++) {
    d = new Date(d.getTime() + 60_000);
    if (onDuty(s, d)) left -= 1;
  }
  // Fraction de minute restante : quelques secondes au hasard, pour que l'heure ne tombe pas pile.
  return new Date(d.getTime() + Math.floor(Math.random() * 60) * 1000);
}

/** Début de la prochaine journée de travail (après `from`). */
export function nextWorkStart(s: Schedule, from: Date) {
  const start = minutes(s.start);
  let d = new Date(Math.ceil(from.getTime() / 60_000) * 60_000);
  for (let i = 0; i < 8 * 288; i++) {
    const { minute } = zurichClock(d);
    if (onDuty(s, d) && minute - start >= 0 && minute - start < 5) return d;
    d = new Date(d.getTime() + 5 * 60_000);
  }
  return d;
}
