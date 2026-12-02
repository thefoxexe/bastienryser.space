// Emploi du temps des agents (heure de Zurich). Même logique que src/lib/schedule.ts côté panel.

export type Schedule = { always?: boolean; days: number[]; start: string; end: string };

export const DEFAULT_SCHEDULE: Schedule = { days: [1, 2, 3, 4, 5], start: "08:00", end: "17:30" };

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
  if (sch.always) return true;
  const { day, minute } = zurichClock(d);
  return sch.days.includes(day) && minute >= minutes(sch.start) && minute < minutes(sch.end);
}

/** Minutes de travail déjà faites aujourd'hui et minutes de travail totales de la journée. */
export function workdayProgress(s: Schedule, d = new Date()) {
  const start = minutes(s.start);
  const end = minutes(s.end);
  const { minute } = zurichClock(d);
  return { done: Math.max(0, Math.min(end, minute) - start), total: Math.max(1, end - start) };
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
