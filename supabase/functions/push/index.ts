// Notifications push.
// - pg_cron (chaque lundi) : résumé de la semaine envoyé à tous les appareils abonnés.
// - pg_cron (chaque heure, ?action=tick) : le point du matin à l'heure choisie, et le rappel du bilan le dimanche à 19 h (heure de Zurich).
// - Admin : { action: "key" } renvoie la clé publique VAPID (générée au premier appel, privée rangée dans le Vault),
//           { action: "test" } envoie une notification d'essai.
// - Admin ou pg_cron : { action: "sample_payment" } envoie un exemple de notification de paiement.
// Les chiffres viennent de metric_points et ledger_entries : jamais d'estimation.

import type { SupabaseClient } from "npm:@supabase/supabase-js@2.118.0";
import { sendAll, vapidKeys, type Payload } from "../_shared/push.ts";
import { adminClient, heartbeat, isAdminRequest, isCronRequest, json } from "../_shared/supabase.ts";

const day = (offset: number) => new Date(Date.now() - offset * 86400_000).toISOString().slice(0, 10);
const nf = new Intl.NumberFormat("fr-CH", { maximumFractionDigits: 0 });

/** Les 7 derniers jours comparés aux 7 précédents, tous business réunis. */
async function weeklySummary(db: SupabaseClient): Promise<Payload> {
  const { data: points } = await db
    .from("metric_points")
    .select("business_id, metric, day, value, unit")
    .in("metric", ["visitors", "ga_users", "search_clicks", "revenue"])
    .gte("day", day(17));
  const { data: entries } = await db.from("ledger_entries").select("day, kind, amount, currency").gte("day", day(7));
  const rows = (points ?? []).map((p) => ({ ...p, value: Number(p.value) }));
  const sum = (filter: (p: (typeof rows)[number]) => boolean) => rows.filter(filter).reduce((a, p) => a + p.value, 0);

  // Visiteurs : Plausible si le business l'a, sinon Analytics (jamais les deux).
  const plausible = new Set(rows.filter((p) => p.metric === "visitors").map((p) => p.business_id));
  const visit = (p: (typeof rows)[number]) => (p.metric === "visitors" || (p.metric === "ga_users" && !plausible.has(p.business_id)));
  const visitors = sum((p) => visit(p) && p.day >= day(7));
  const before = sum((p) => visit(p) && p.day >= day(14) && p.day < day(7));
  // Search Console : 2 à 3 jours de retard, on prend la dernière semaine livrée.
  const clicks = sum((p) => p.metric === "search_clicks" && p.day >= day(10) && p.day < day(3));
  const cashed =
    sum((p) => p.metric === "revenue" && p.unit === "chf" && p.day >= day(7)) +
    (entries ?? []).filter((e) => e.kind === "income" && e.currency === "chf").reduce((a, e) => a + Number(e.amount), 0);

  const parts: string[] = [];
  if (visitors || before) {
    const change = before ? Math.round(((visitors - before) / before) * 100) : null;
    parts.push(`${nf.format(visitors)} visiteurs${change !== null ? ` (${change >= 0 ? "+" : ""}${change} %)` : ""}`);
  }
  if (clicks) parts.push(`${nf.format(clicks)} clics Google`);
  if (cashed) parts.push(`${nf.format(cashed)} CHF encaissés`);
  return {
    title: "Ta semaine en bref",
    body: parts.length ? `${parts.join(", ")}. Viens voir le détail.` : "Ton point de la semaine est prêt : viens voir le détail.",
    url: "/",
    tag: "weekly",
  };
}

// --- Le point du matin -------------------------------------------------------------------------

const TZ = "Europe/Zurich";
function zurichNow() {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, weekday: "short", hour: "2-digit", hourCycle: "h23" }).formatToParts(new Date());
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return {
    day: new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date()),
    weekday: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(get("weekday")) + 1,
    hour: Number(get("hour")),
  };
}
const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;
const daysUntil = (from: string, to: string) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86400_000);

/** Ta journée en une notification : cours, tâches, révisions, examen proche, ce qui attend. Que des données réelles. */
async function morning(db: SupabaseClient): Promise<Payload> {
  const now = zurichNow();
  const [breaks, slots, courses, due, late, cards, exams, toSort, prio] = await Promise.all([
    db.from("school_breaks").select("label, starts, ends").lte("starts", now.day),
    db.from("schedule_slots").select("course_id, starts").eq("weekday", now.weekday).order("starts"),
    db.from("courses").select("id, name"),
    db.from("project_tasks").select("id", { count: "exact", head: true }).neq("status", "done").eq("due_date", now.day),
    db.from("project_tasks").select("id", { count: "exact", head: true }).neq("status", "done").lt("due_date", now.day),
    db.from("review_cards").select("id", { count: "exact", head: true }).lte("due", now.day),
    db.from("exams").select("course_id, day").gte("day", now.day).order("day").limit(1),
    db.from("pocket_recordings").select("id", { count: "exact", head: true }).eq("status", "needs_review"),
    db.from("week_priorities").select("title").eq("done", false).lte("week", now.day).gte("week", new Date(Date.parse(`${now.day}T12:00:00Z`) - 6 * 86400_000).toISOString().slice(0, 10)).order("position").limit(1),
  ]);
  const names = new Map((courses.data ?? []).map((c) => [c.id as string, c.name as string]));
  const pause = (breaks.data ?? []).find((b) => !b.ends || b.ends >= now.day);
  const parts: string[] = [];
  if (pause) parts.push(`Pas de cours (${pause.label})`);
  else if (slots.data?.length) {
    const first = slots.data[0];
    parts.push(`${plural(slots.data.length, "cours", "cours")}, le premier à ${String(first.starts).slice(0, 5)} (${names.get(first.course_id) ?? "cours"})`);
  }
  const tasks: string[] = [];
  if (due.count) tasks.push(plural(due.count, "tâche pour aujourd'hui", "tâches pour aujourd'hui"));
  if (late.count) tasks.push(`${late.count} en retard`);
  if (tasks.length) parts.push(tasks.join(", "));
  if (cards.count) parts.push(plural(Math.min(cards.count, 30), "carte à réviser", "cartes à réviser"));
  const exam = exams.data?.[0];
  if (exam && names.has(exam.course_id)) {
    const left = daysUntil(now.day, exam.day);
    if (left <= 14) parts.push(`examen de ${names.get(exam.course_id)} ${left === 0 ? "aujourd'hui" : left === 1 ? "demain" : `dans ${left} jours`}`);
  }
  if (toSort.count) parts.push(plural(toSort.count, "enregistrement à ranger", "enregistrements à ranger"));
  const focus = prio.data?.[0]?.title as string | undefined;
  const date = new Intl.DateTimeFormat("fr-CH", { timeZone: TZ, weekday: "long", day: "numeric", month: "long" }).format(new Date());
  const body = parts.length ? `${parts.join(" · ")}.` : "Rien d'urgent aujourd'hui.";
  return {
    title: `Bonjour Bastien · ${date}`,
    body: focus ? `${body}\nPriorité : ${focus}` : body,
    url: cards.count && !(due.count || late.count) ? "/revisions" : "/",
    tag: `morning-${now.day}`,
  };
}

/** Chaque heure : envoie ce qui est dû (une seule fois par jour, même si la tâche passe deux fois). */
async function tick(db: SupabaseClient) {
  const now = zurichNow();
  const { data: st } = await db.from("productivity_settings").select("*").eq("id", true).maybeSingle();
  if (!st) return { skipped: "réglages absents" };
  const sent: string[] = [];
  if (st.morning_enabled && now.hour === st.morning_hour && st.morning_sent_on !== now.day) {
    await db.from("productivity_settings").update({ morning_sent_on: now.day }).eq("id", true);
    const r = await sendAll(db, await morning(db));
    sent.push(`matin ${r.sent}/${r.total}`);
  }
  if (st.weekly_enabled && now.weekday === 7 && now.hour === 19 && st.weekly_sent_on !== now.day) {
    await db.from("productivity_settings").update({ weekly_sent_on: now.day }).eq("id", true);
    const r = await sendAll(db, {
      title: "Ta semaine est finie",
      body: "Fais le point en deux minutes et choisis tes trois priorités pour la semaine prochaine.",
      url: "/semaine",
      tag: `week-${now.day}`,
    });
    sent.push(`bilan ${r.sent}/${r.total}`);
  }
  return { sent };
}

Deno.serve(async (req) => {
  const db = adminClient();
  const cron = await isCronRequest(req);
  if (!cron && !(await isAdminRequest(req))) return json({ error: "unauthorized" }, 401);
  const body = (await req.json().catch(() => ({}))) as { action?: string };
  // pg_cron passe l'action dans l'adresse (?action=tick), le panel dans le corps.
  const action = body.action ?? new URL(req.url).searchParams.get("action") ?? undefined;

  if (action === "tick") {
    try {
      const res = await tick(db);
      if (res.sent?.length) await heartbeat(db, "push-tick", true, res.sent.join(", "));
      return json(res);
    } catch (e) {
      await heartbeat(db, "push-tick", false, String((e as Error).message ?? e));
      return json({ error: (e as Error).message ?? "tick failed" }, 500);
    }
  }
  if (!cron && action === "morning_test") return json(await sendAll(db, await morning(db)));

  // Aperçu d'une notification de paiement, clairement marquée comme exemple (admin ou pg_cron).
  if (action === "sample_payment") {
    return json(
      await sendAll(db, {
        title: "Exemple · Golden Bulls · +49,99 €",
        body: "Renouvellement · Whop\nCe mois : 312,40 € · 7 paiements",
        url: "/",
        tag: `sample-payment-${Date.now()}`,
      }),
    );
  }

  try {
    if (!cron && action === "key") return json({ publicKey: (await vapidKeys(db)).publicKey });
    if (!cron && action === "test") {
      const result = await sendAll(db, { title: "Bastien's Space", body: "Les notifications fonctionnent. Rendez-vous lundi pour le résumé de la semaine.", url: "/", tag: "test" });
      return json(result);
    }
    const result = await sendAll(db, await weeklySummary(db));
    await heartbeat(db, "push", true, `${result.sent}/${result.total} appareil(s) notifié(s)`);
    return json(result);
  } catch (e) {
    console.error("push", e);
    if (cron) await heartbeat(db, "push", false, String((e as Error).message ?? e));
    return json({ error: (e as Error).message ?? "push failed" }, 500);
  }
});
