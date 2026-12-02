"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, Inbox, Loader2, MapPin, Search, Send, X } from "lucide-react";
import { cn } from "@/components/ui/cn";
import { countdown, useNow } from "@/components/countdown";

/** Ce que montre l'ordinateur d'un agent : une petite application alimentée par ses vraies données. */

type Who = { id: string; name: string; color: string };
/** L'outil interne de l'entreprise : son nom, sa couleur et son logo (version claire pour la barre sombre). */
export type ScreenBrand = { name: string; color: string; wordmarkUrl?: string | null };
type P = { name: string; email: string | null } | null;

const APP: Record<string, string> = {
  ceo: "Fil d'infos",
  conseil_business: "Jeu de course",
  conseil_web: "Messages",
  chercheur: "Maps",
  analyste: "Lecteur de sites",
  commercial: "Envoi",
  courrier: "Boîte de réception",
  community: "Planificateur",
};

const hour = (iso: string | null | undefined, withDay = false) =>
  iso
    ? new Intl.DateTimeFormat("fr-CH", { timeZone: "Europe/Zurich", day: withDay ? "2-digit" : undefined, month: withDay ? "2-digit" : undefined, hour: "2-digit", minute: "2-digit" }).format(new Date(iso))
    : "—";
const host = (url: string | null) => {
  try {
    return url ? new URL(url).hostname.replace(/^www\./, "") : null;
  } catch {
    return url;
  }
};

/** Relit les données de l'écran toutes les 4 secondes tant qu'il est ouvert. */
function useScreen<T>(agent: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | false>(false);
  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const res = await fetch(`/api/office/screen?agent=${agent}`, { cache: "no-store", credentials: "same-origin" });
        const json = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
        if (!res.ok || !json) throw new Error(res.status === 401 ? "session expirée : recharge la page" : json?.error ?? `erreur ${res.status}`);
        if (alive) {
          setData(json);
          setError(false);
        }
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : "connexion perdue");
      }
    };
    load();
    const t = window.setInterval(load, 4000);
    return () => {
      alive = false;
      window.clearInterval(t);
    };
  }, [agent]);
  return { data, error };
}

/** Ce qui vient d'apparaître depuis l'ouverture de l'écran (surligné un instant). */
function useFresh(ids: string[]) {
  const seen = useRef<Set<string> | null>(null);
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  const key = ids.join(",");
  useEffect(() => {
    const list = key ? key.split(",") : [];
    // Première liste reçue : c'est l'état de départ, rien n'est « nouveau ».
    if (!list.length && !seen.current) return;
    if (!seen.current) {
      seen.current = new Set(list);
      return;
    }
    const added = list.filter((id) => !seen.current!.has(id));
    list.forEach((id) => seen.current!.add(id));
    if (!added.length) return;
    setFresh(new Set(added));
    const t = window.setTimeout(() => setFresh(new Set()), 3500);
    return () => window.clearTimeout(t);
  }, [key]);
  return fresh;
}

export function AgentScreen({ who, onClose, prospectionHref, brand }: { who: Who; onClose: () => void; prospectionHref: string | null; brand: ScreenBrand }) {
  const now = useNow();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="absolute inset-0 z-40 grid place-items-center bg-black/35 p-3 pt-[max(0.75rem,calc(env(safe-area-inset-top)+0.5rem))] pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur-[2px] sm:p-6 sm:pt-[max(1.5rem,calc(env(safe-area-inset-top)+0.5rem))]" onClick={onClose}>
      {/* Le moniteur : cadre noir, barre de l'application, contenu en direct */}
      <div
        className="flex h-full max-h-[640px] w-full max-w-[900px] flex-col rounded-[18px] bg-[#111214] p-2 shadow-[0_24px_80px_rgb(0_0_0/0.45)]"
        style={{ "--brand": brand.color || "#e8542a" } as React.CSSProperties}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[12px] bg-surface text-text">
          {/* Barre de l'outil interne : logo de l'entreprise, application, heure */}
          <div className="flex items-center justify-between gap-2 bg-[#15161a] px-3 py-2 text-white">
            <div className="flex min-w-0 items-center gap-2.5">
              {brand.wordmarkUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={brand.wordmarkUrl} alt={brand.name} className="h-4 w-auto shrink-0" />
              ) : (
                <span className="shrink-0 text-[13px] font-bold tracking-[0.18em]">{brand.name.toUpperCase()}</span>
              )}
              <span className="h-4 w-px shrink-0 bg-white/15" />
              <span className="truncate text-[13px] font-semibold">
                {APP[who.id] ?? "Écran"} <span className="font-normal text-white/55">· {who.name}</span>
              </span>
              <span className="hidden items-center gap-1 rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-medium text-white/70 sm:inline-flex">
                <span className="size-1.5 animate-pulse rounded-full bg-[var(--green)]" /> en direct
              </span>
            </div>
            <div className="flex items-center gap-1">
              <span className="tabular hidden pr-1 text-[11px] text-white/55 sm:block">
                {new Intl.DateTimeFormat("fr-CH", { timeZone: "Europe/Zurich", hour: "2-digit", minute: "2-digit" }).format(now)}
              </span>
              {prospectionHref && who.id !== "community" && who.id !== "ceo" ? (
                <Link href={prospectionHref} className="hidden items-center gap-1 rounded-full px-2 py-1 text-[11px] font-medium text-white/70 hover:bg-white/10 hover:text-white sm:inline-flex">
                  Ouvrir <ArrowUpRight className="size-3" />
                </Link>
              ) : null}
              <button type="button" onClick={onClose} className="grid size-7 place-items-center rounded-full text-white/70 hover:bg-white/10 hover:text-white" aria-label="Fermer l'écran">
                <X className="size-4" />
              </button>
            </div>
          </div>
          <div className="h-[3px] shrink-0 bg-[var(--brand)]" />
          <div className="min-h-0 flex-1 overflow-hidden">
            {who.id === "ceo" ? <CeoApp /> : null}
            {who.id === "conseil_business" ? <RaceApp /> : null}
            {who.id === "conseil_web" ? <ChatApp /> : null}
            {who.id === "chercheur" ? <MapsApp /> : null}
            {who.id === "analyste" ? <ReaderApp /> : null}
            {who.id === "commercial" ? <OutboxApp name={who.name} /> : null}
            {who.id === "courrier" ? <InboxApp /> : null}
            {who.id === "community" ? <PlannerApp /> : null}
          </div>
        </div>
        <div className="mt-1.5 flex justify-center">
          {brand.wordmarkUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={brand.wordmarkUrl} alt="" className="h-2.5 w-auto opacity-35" />
          ) : (
            <span className="h-1 w-16 rounded-full bg-white/10" />
          )}
        </div>
      </div>
    </div>
  );
}

function Loading({ error }: { error: string | false }) {
  return (
    <div className="grid h-full place-items-center px-6 text-center text-[13px] text-muted">
      {error ? (
        <span>
          Écran indisponible ({error}).
          <br />
          <span className="text-[11px] text-faint">Nouvel essai toutes les 4 secondes.</span>
        </span>
      ) : (
        <Loader2 className="size-5 animate-spin" />
      )}
    </div>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="px-4 py-6 text-center text-[12px] text-muted">{children}</p>;
}

// ---------------------------------------------------------------------------
// Léa : recherches Google Maps
// ---------------------------------------------------------------------------

type MapsData = {
  searches: { query: string; found: number; exhausted: boolean; last_run_at: string }[];
  places: { id: string; name: string; category: string | null; city: string | null; rating: number | null; reviews: number | null; website: string | null; created_at: string }[];
  monthCalls: number;
  todayCalls: number;
};

/** Position d'un repère sur la carte, stable pour une même entreprise. */
function pinOf(id: string) {
  let h = 2166136261;
  for (const c of id) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 0x5bd1e995) >>> 0;
  return { x: 8 + (h % 84), y: 10 + ((h >>> 11) % 78) };
}

function MapsApp() {
  const { data, error } = useScreen<MapsData>("chercheur");
  const fresh = useFresh((data?.places ?? []).map((p) => p.id));
  if (!data) return <Loading error={error} />;
  const current = data.searches[0];
  return (
    <div className="grid h-full grid-rows-[auto_1fr] sm:grid-cols-[minmax(0,320px)_1fr] sm:grid-rows-1">
      <div className="flex min-h-0 flex-col border-b border-border sm:border-b-0 sm:border-r">
        <div className="p-3">
          <div className="flex items-center gap-2 rounded-full bg-fill px-3 py-2 text-[13px] ring-1 ring-[var(--brand)]/40">
            <Search className="size-3.5 text-[var(--brand)]" />
            <span className="truncate">{current?.query ?? "Aucune recherche encore"}</span>
          </div>
          <div className="mt-2 flex gap-1.5 overflow-x-auto pb-1">
            {data.searches.slice(1, 6).map((s) => (
              <span key={s.query + s.last_run_at} className="shrink-0 rounded-full bg-fill px-2 py-0.5 text-[10px] text-muted">
                {s.query} · {s.found}
              </span>
            ))}
          </div>
        </div>
        <ul className="max-h-40 min-h-0 flex-1 overflow-y-auto sm:max-h-none">
          {data.places.map((p) => (
            <li key={p.id} className={cn("border-t border-border px-3 py-2 transition-colors duration-700", fresh.has(p.id) && "bg-[var(--green)]/10")}>
              <p className="truncate text-[13px] font-medium">{p.name}</p>
              <p className="truncate text-[11px] text-muted">
                {[p.category, p.city].filter(Boolean).join(" · ")}
                {p.rating ? ` · ${p.rating.toFixed(1)} (${p.reviews ?? 0} avis)` : ""}
              </p>
              {p.website ? <p className="truncate text-[11px] text-faint">{host(p.website)}</p> : null}
            </li>
          ))}
          {!data.places.length ? <Empty>Léa n&apos;a encore rien trouvé.</Empty> : null}
        </ul>
        <div className="border-t border-border px-3 py-2 text-[11px] text-muted">
          {data.todayCalls} recherche{data.todayCalls > 1 ? "s" : ""} aujourd&apos;hui · {data.monthCalls}/900 ce mois (gratuit)
        </div>
      </div>
      {/* Carte : rues et lacs dessinés, un repère par entreprise trouvée */}
      <div className="relative min-h-[180px] overflow-hidden bg-[#eef0ea] dark:bg-[#1b1d1f]">
        <svg className="absolute inset-0 size-full" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
          <path d="M0 70 C 20 60, 35 75, 55 62 S 85 55, 100 58 L100 100 L0 100Z" className="fill-[#cfe0ee] dark:fill-[#20303d]" />
          {[12, 30, 47, 66, 84].map((x) => (
            <line key={`v${x}`} x1={x} y1="0" x2={x + 6} y2="100" className="stroke-white dark:stroke-[#2b2e31]" strokeWidth="1.2" />
          ))}
          {[18, 38, 55].map((y) => (
            <line key={`h${y}`} x1="0" y1={y} x2="100" y2={y - 5} className="stroke-white dark:stroke-[#2b2e31]" strokeWidth="1.2" />
          ))}
          <path d="M0 25 Q 40 35, 60 20 T 100 30" className="fill-none stroke-[#f5d98a] dark:stroke-[#5c4c25]" strokeWidth="1.6" />
        </svg>
        {data.places.slice(0, 24).map((p) => {
          const pos = pinOf(p.id);
          const isNew = fresh.has(p.id);
          return (
            <span key={p.id} className="absolute -translate-x-1/2 -translate-y-full" style={{ left: `${pos.x}%`, top: `${pos.y}%` }} title={p.name}>
              {isNew ? <span className="absolute left-1/2 top-[60%] size-6 -translate-x-1/2 -translate-y-1/2 animate-ping rounded-full bg-[var(--brand)] opacity-40" /> : null}
              <MapPin className="relative size-5 fill-[var(--brand)] text-black/40" />
            </span>
          );
        })}
        <span className="absolute bottom-2 right-2 rounded-full bg-surface/90 px-2 py-0.5 text-[10px] text-muted">{data.places.length} entreprises récentes</span>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Marc : lecture des sites
// ---------------------------------------------------------------------------

type ReaderData = {
  queue: { id: string; name: string; website: string | null; city: string | null }[];
  queueCount: number;
  done: { id: string; name: string; website: string | null; email: string | null; status: string; updated_at: string }[];
};

const READ_RESULT: Record<string, { label: string; tone: string }> = {
  qualified: { label: "E-mail trouvé", tone: "text-glow" },
  to_review: { label: "Envoyé à Salma", tone: "text-glow" },
  approved: { label: "Envoyé à Salma", tone: "text-glow" },
  contacted: { label: "Contacté", tone: "text-muted" },
  no_email: { label: "Pas d'e-mail · à appeler", tone: "text-muted" },
  not_relevant: { label: "Hors cible", tone: "text-faint" },
  customer: { label: "Déjà client", tone: "text-faint" },
};

function ReaderApp() {
  const { data, error } = useScreen<ReaderData>("analyste");
  const fresh = useFresh((data?.done ?? []).map((p) => p.id + p.status));
  const freshQueue = useFresh((data?.queue ?? []).map((p) => p.id));
  if (!data) return <Loading error={error} />;
  return (
    <div className="grid h-full grid-rows-2 sm:grid-cols-2 sm:grid-rows-1">
      <div className="flex min-h-0 flex-col border-b border-border sm:border-b-0 sm:border-r">
        <p className="flex items-center justify-between px-3 py-2 text-[12px] font-semibold">
          À lire <span className="tabular rounded-full bg-fill px-2 py-0.5 text-[11px]">{data.queueCount}</span>
        </p>
        <ul className="min-h-0 flex-1 overflow-y-auto">
          {data.queue.map((p, i) => (
            <li key={p.id} className={cn("flex items-center gap-2 border-t border-border px-3 py-2 transition-colors duration-700", freshQueue.has(p.id) && "bg-[var(--green)]/10")}>
              {i === 0 ? <Loader2 className="size-3.5 shrink-0 animate-spin text-muted" /> : <span className="size-3.5 shrink-0" />}
              <div className="min-w-0">
                <p className="truncate text-[13px]">{p.name}</p>
                <p className="truncate text-[11px] text-faint">{host(p.website) ?? "pas de site"}</p>
              </div>
            </li>
          ))}
          {!data.queue.length ? <Empty>File vide : Marc attend les prochaines trouvailles de Léa.</Empty> : null}
        </ul>
      </div>
      <div className="flex min-h-0 flex-col">
        <p className="px-3 py-2 text-[12px] font-semibold">Derniers sites lus</p>
        <ul className="min-h-0 flex-1 overflow-y-auto">
          {data.done.map((p) => {
            const r = READ_RESULT[p.status] ?? { label: p.status, tone: "text-muted" };
            return (
              <li key={p.id} className={cn("border-t border-border px-3 py-2 transition-colors duration-700", fresh.has(p.id + p.status) && "bg-[var(--green)]/10")}>
                <div className="flex items-center justify-between gap-2">
                  <p className="truncate text-[13px]">{p.name}</p>
                  <span className="shrink-0 text-[10px] text-faint">{hour(p.updated_at)}</span>
                </div>
                <p className={cn("truncate text-[11px]", r.tone)}>{p.email && (p.status === "qualified" || p.status === "to_review" || p.status === "approved") ? p.email : r.label}</p>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Salma : envoi des e-mails
// ---------------------------------------------------------------------------

type Mail = { id: string; step: number | null; subject: string; body?: string; scheduled_at?: string | null; sent_at?: string | null; prospect: P };
type OutboxData = { settings: { next_send_at: string | null; daily_limit: number; mail_email: string | null; mode: string } | null; queue: Mail[]; review: Mail[]; sent: Mail[] };

function OutboxApp({ name }: { name: string }) {
  const { data, error } = useScreen<OutboxData>("commercial");
  const now = useNow();
  const [folder, setFolder] = useState<"queue" | "review" | "sent">("queue");
  const [open, setOpen] = useState<string | null>(null);
  if (!data) return <Loading error={error} />;
  const next = data.settings?.next_send_at ? new Date(data.settings.next_send_at).getTime() - now : null;
  const lists = { queue: data.queue, review: data.review, sent: data.sent };
  const list = lists[folder];
  const selected = list.find((m) => m.id === open) ?? null;
  const folders = [
    { id: "queue" as const, label: "Programmés", n: data.queue.length },
    { id: "review" as const, label: "À valider", n: data.review.length },
    { id: "sent" as const, label: "Envoyés", n: data.sent.length },
  ];
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-3 border-b border-border px-3 py-2.5">
        <span className="grid size-8 place-items-center rounded-full bg-[var(--brand)] text-white">
          <Send className="size-3.5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[11px] text-muted">Prochain e-mail de {name}</p>
          <p className="tabular text-[17px] font-semibold leading-tight">{next === null ? "—" : next > 0 ? countdown(next) : "part maintenant…"}</p>
        </div>
        <span className="hidden truncate text-[11px] text-muted sm:block">{data.settings?.mail_email}</span>
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-[110px_1fr] sm:grid-cols-[140px_minmax(0,1fr)_minmax(0,1.2fr)]">
        <nav className="flex flex-col gap-0.5 border-r border-border p-2">
          {folders.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => {
                setFolder(f.id);
                setOpen(null);
              }}
              className={cn("flex items-center justify-between rounded-[8px] px-2 py-1.5 text-left text-[12px]", folder === f.id ? "bg-[color-mix(in_srgb,var(--brand)_14%,transparent)] font-semibold text-[var(--brand)]" : "text-muted hover:bg-fill")}
            >
              {f.label} <span className="tabular text-[11px]">{f.n}</span>
            </button>
          ))}
        </nav>
        <ul className={cn("min-h-0 overflow-y-auto", selected && "hidden sm:block")}>
          {list.map((m) => (
            <li key={m.id}>
              <button type="button" onClick={() => setOpen(m.id)} className={cn("w-full border-b border-border px-3 py-2 text-left hover:bg-fill", open === m.id && "bg-fill")}>
                <div className="flex items-center justify-between gap-2">
                  <p className="truncate text-[12px] font-medium">{m.prospect?.name ?? "—"}</p>
                  <span className="shrink-0 text-[10px] text-faint">
                    {folder === "sent" ? hour(m.sent_at, true) : folder === "queue" ? (m.step ? `relance · ${hour(m.scheduled_at, true)}` : m.scheduled_at && new Date(m.scheduled_at).getTime() > now ? hour(m.scheduled_at, true) : "prêt") : "à valider"}
                  </span>
                </div>
                <p className="truncate text-[11px] text-muted">{m.subject}</p>
              </button>
            </li>
          ))}
          {!list.length ? <Empty>{folder === "review" ? "Rien à valider." : folder === "queue" ? "Aucun e-mail programmé." : "Aucun envoi pour l'instant."}</Empty> : null}
        </ul>
        <div className={cn("min-h-0 overflow-y-auto border-l border-border p-3", !selected && "hidden sm:block")}>
          {selected ? (
            <>
              <button type="button" onClick={() => setOpen(null)} className="mb-2 text-[11px] text-muted sm:hidden">
                ← Retour
              </button>
              <p className="text-[11px] text-muted">À : {selected.prospect?.email ?? "—"}</p>
              <p className="mt-1 text-[14px] font-semibold">{selected.subject}</p>
              {selected.body ? <p className="mt-2 whitespace-pre-wrap text-[12px] leading-relaxed">{selected.body}</p> : <p className="mt-2 text-[12px] text-muted">Le texte complet est dans la fiche de l&apos;entreprise.</p>}
            </>
          ) : (
            <p className="grid h-full place-items-center text-[12px] text-faint">Choisis un e-mail</p>
          )}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Noah : boîte de réception
// ---------------------------------------------------------------------------

type InboxData = { inbox: { id: string; subject: string; body: string; label: string | null; sent_at: string; prospect: (P & { id: string | null }) | null }[]; mailbox: string | null; status: string | null };

const LABEL: Record<string, { text: string; tone: string }> = {
  interested: { text: "Intéressé", tone: "bg-[var(--green)]/15 text-glow" },
  not_now: { text: "Plus tard", tone: "bg-fill text-muted" },
  not_interested: { text: "Pas intéressé", tone: "bg-fill text-muted" },
  stop: { text: "Stop", tone: "bg-fill text-danger" },
  auto_reply: { text: "Réponse auto", tone: "bg-fill text-faint" },
  other: { text: "Autre", tone: "bg-fill text-muted" },
  direct: { text: "E-mail", tone: "bg-[color-mix(in_srgb,var(--brand)_14%,transparent)] text-[var(--brand)]" },
};

function InboxApp() {
  const { data, error } = useScreen<InboxData>("courrier");
  const [open, setOpen] = useState<string | null>(null);
  const fresh = useFresh((data?.inbox ?? []).map((m) => m.id));
  if (!data) return <Loading error={error} />;
  const selected = data.inbox.find((m) => m.id === open) ?? null;
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b border-border px-3 py-2.5">
        <Inbox className="size-4 text-muted" />
        <span className="truncate text-[12px] font-medium">{data.mailbox ?? "Boîte non connectée"}</span>
        <span className={cn("ml-auto rounded-full px-2 py-0.5 text-[10px]", data.status === "connected" ? "bg-[var(--green)]/15 text-glow" : "bg-fill text-danger")}>
          {data.status === "connected" ? "Connectée" : "Problème"}
        </span>
      </div>
      <div className="grid min-h-0 flex-1 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
        <ul className={cn("min-h-0 overflow-y-auto", selected && "hidden sm:block")}>
          {data.inbox.map((m) => {
            const l = LABEL[m.label ?? "other"] ?? LABEL.other;
            return (
              <li key={m.id}>
                <button type="button" onClick={() => setOpen(m.id)} className={cn("w-full border-b border-border px-3 py-2 text-left transition-colors duration-700 hover:bg-fill", open === m.id && "bg-fill", fresh.has(m.id) && "bg-[var(--green)]/10")}>
                  <div className="flex items-center justify-between gap-2">
                    <p className="truncate text-[12px] font-semibold">{m.prospect?.name ?? "Inconnu"}</p>
                    <span className="shrink-0 text-[10px] text-faint">{hour(m.sent_at, true)}</span>
                  </div>
                  <p className="truncate text-[11px]">{m.subject}</p>
                  <div className="mt-1 flex items-center gap-1.5">
                    <span className={cn("rounded-full px-1.5 py-px text-[9px] font-medium", l.tone)}>{l.text}</span>
                    <span className="truncate text-[10px] text-faint">{m.body.slice(0, 80)}</span>
                  </div>
                </button>
              </li>
            );
          })}
          {!data.inbox.length ? <Empty>Aucune réponse pour l&apos;instant. Noah surveille la boîte.</Empty> : null}
        </ul>
        <div className={cn("min-h-0 overflow-y-auto border-l border-border p-3", !selected && "hidden sm:block")}>
          {selected ? (
            <>
              <button type="button" onClick={() => setOpen(null)} className="mb-2 text-[11px] text-muted sm:hidden">
                ← Retour
              </button>
              <p className="text-[11px] text-muted">De : {selected.prospect?.email ?? "—"}</p>
              <p className="mt-1 text-[14px] font-semibold">{selected.subject}</p>
              <p className="mt-2 whitespace-pre-wrap text-[12px] leading-relaxed">{selected.body}</p>
            </>
          ) : (
            <p className="grid h-full place-items-center text-[12px] text-faint">Choisis un message</p>
          )}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Emma : posts programmés
// ---------------------------------------------------------------------------

type Post = { id: string; title: string | null; scheduled_at?: string | null; published_at?: string | null; business_id: string; post_targets: { network: string; caption: string; status: string; permalink?: string | null }[] };
type PlannerData = { scheduled: Post[]; published: Post[]; names: Record<string, string> };

function PlannerApp() {
  const { data, error } = useScreen<PlannerData>("community");
  const now = useNow();
  if (!data) return <Loading error={error} />;
  const row = (p: Post, when: string | null | undefined, future: boolean) => (
    <li key={p.id} className="border-t border-border px-3 py-2">
      <div className="flex items-center justify-between gap-2">
        <p className="truncate text-[12px] font-medium">{p.title || p.post_targets[0]?.caption.slice(0, 60) || "Post"}</p>
        <span className="tabular shrink-0 text-[10px] text-faint">{future && when ? `dans ${countdown(new Date(when).getTime() - now)}` : hour(when, true)}</span>
      </div>
      <p className="truncate text-[11px] text-muted">
        {data.names[p.business_id]} · {[...new Set(p.post_targets.map((t) => t.network))].join(", ")}
      </p>
    </li>
  );
  return (
    <div className="grid h-full grid-rows-2 sm:grid-cols-2 sm:grid-rows-1">
      <div className="flex min-h-0 flex-col border-b border-border sm:border-b-0 sm:border-r">
        <p className="px-3 py-2 text-[12px] font-semibold">Programmés ({data.scheduled.length})</p>
        <ul className="min-h-0 flex-1 overflow-y-auto">
          {data.scheduled.map((p) => row(p, p.scheduled_at, true))}
          {!data.scheduled.length ? <Empty>Aucun post programmé : Emma est au canapé.</Empty> : null}
        </ul>
      </div>
      <div className="flex min-h-0 flex-col">
        <p className="px-3 py-2 text-[12px] font-semibold">Publiés récemment</p>
        <ul className="min-h-0 flex-1 overflow-y-auto">{data.published.map((p) => row(p, p.published_at, false))}</ul>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Bastien (CEO) : le fil des infos que l'équipe lui apporte
// ---------------------------------------------------------------------------

type CeoData = {
  feed: { id: number; agent: string; level: string; message: string; created_at: string }[];
  names: Record<string, string>;
  toReview: number;
  interested: number;
  nextSendAt: string | null;
};

const TEAM_COLOR: Record<string, string> = {
  chercheur: "#5b8def",
  analyste: "#8b6fd6",
  commercial: "#e0864f",
  courrier: "#3fb59a",
  community: "#d9669b",
};
const TEAM_NAME: Record<string, string> = { chercheur: "Léa", analyste: "Marc", commercial: "Salma", courrier: "Noah", community: "Emma" };

function CeoApp() {
  const { data, error } = useScreen<CeoData>("ceo");
  const now = useNow();
  const fresh = useFresh((data?.feed ?? []).map((f) => String(f.id)));
  if (!data) return <Loading error={error} />;
  const next = data.nextSendAt ? new Date(data.nextSendAt).getTime() - now : null;
  const tiles = [
    { label: "À valider", value: String(data.toReview) },
    { label: "Prospects intéressés", value: String(data.interested) },
    { label: "Prochain e-mail", value: next === null ? "—" : next > 0 ? countdown(next) : "maintenant" },
  ];
  return (
    <div className="flex h-full flex-col">
      <div className="grid grid-cols-3 gap-2 border-b border-border p-3">
        {tiles.map((t) => (
          <div key={t.label} className="rounded-[10px] bg-fill px-3 py-2">
            <p className="text-[10px] text-muted">{t.label}</p>
            <p className="tabular truncate text-[16px] font-semibold">{t.value}</p>
          </div>
        ))}
      </div>
      <p className="px-3 pt-2.5 text-[12px] font-semibold">Ce que l&apos;équipe t&apos;apporte</p>
      <ul className="min-h-0 flex-1 overflow-y-auto">
        {data.feed.map((f) => (
          <li key={f.id} className={cn("flex gap-2.5 border-b border-border px-3 py-2.5 transition-colors duration-700", fresh.has(String(f.id)) && "bg-[var(--green)]/10")}>
            <span className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-full text-[11px] font-semibold text-white" style={{ background: TEAM_COLOR[f.agent] ?? "#888" }}>
              {(data.names[f.agent] ?? TEAM_NAME[f.agent] ?? "?")[0]}
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[12px] font-semibold">{data.names[f.agent] ?? TEAM_NAME[f.agent] ?? f.agent}</p>
                <span className="shrink-0 text-[10px] text-faint">{hour(f.created_at, true)}</span>
              </div>
              <p className={cn("text-[12px]", f.level === "error" ? "text-danger" : "text-muted")}>{f.message}</p>
            </div>
          </li>
        ))}
        {!data.feed.length ? <Empty>Rien de nouveau pour l&apos;instant. Quand l&apos;équipe a quelque chose pour toi, ça arrive ici.</Empty> : null}
      </ul>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Enzo : sa partie en cours (jeu de voiture, la console branchée sur l'écran)
// ---------------------------------------------------------------------------

function RaceApp() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const x = canvas.getContext("2d");
    if (!x) return;
    let raf = 0;
    let dist = 0;
    let last = performance.now();
    const traffic = [0.25, 0.55, 0.85].map((z, i) => ({ z, lane: i % 2 ? -0.5 : 0.45, color: ["#3b6fd6", "#f2c14e", "#2fa36b"][i] }));
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const t = now / 1000;
      const speed = 0.55 + Math.sin(t * 0.4) * 0.12;
      dist += speed * dt;
      const rect = canvas.getBoundingClientRect();
      const W = Math.max(320, Math.round(rect.width));
      const H = Math.max(200, Math.round(rect.height));
      if (canvas.width !== W || canvas.height !== H) {
        canvas.width = W;
        canvas.height = H;
      }
      const horizon = H * 0.42;
      // Ciel de fin de journée, soleil, collines et ville au loin
      const sky = x.createLinearGradient(0, 0, 0, horizon);
      sky.addColorStop(0, "#2b2d5c");
      sky.addColorStop(0.55, "#e2724b");
      sky.addColorStop(1, "#f6c46a");
      x.fillStyle = sky;
      x.fillRect(0, 0, W, horizon);
      x.fillStyle = "#ffe39a";
      x.beginPath();
      x.arc(W * 0.7, horizon - H * 0.06, H * 0.07, 0, Math.PI * 2);
      x.fill();
      const curve = Math.sin(dist * 1.3) * 0.9 + Math.sin(dist * 0.37) * 0.6;
      for (let i = 0; i < 26; i++) {
        const bx = ((i * 71 - dist * 60 - curve * 30) % (W + 80) + W + 80) % (W + 80) - 40;
        const bh = H * (0.05 + ((i * 37) % 11) / 90);
        x.fillStyle = i % 3 ? "#4a3355" : "#5e3d63";
        x.fillRect(bx, horizon - bh, 34, bh);
        x.fillStyle = "rgba(255,214,120,0.6)";
        for (let w = 0; w < 3; w++) x.fillRect(bx + 6 + w * 9, horizon - bh + 6, 4, 4);
      }
      // Route en perspective, bandes qui défilent, bords rouge et blanc
      x.fillStyle = "#3f7a3a";
      x.fillRect(0, horizon, W, H - horizon);
      for (let y = Math.floor(horizon); y < H; y += 2) {
        const k = (y - horizon) / (H - horizon);
        const z = 1 / (k + 0.02);
        const half = W * (0.04 + k * 0.62);
        const cx = W / 2 + curve * W * 0.22 * (1 - k) * (1 - k);
        const stripe = Math.floor(z * 0.9 + dist * 40) % 2 === 0;
        x.fillStyle = stripe ? "#4a8a44" : "#3f7a3a";
        x.fillRect(0, y, W, 2);
        x.fillStyle = stripe ? "#d8d8d8" : "#c23a32";
        x.fillRect(cx - half * 1.08, y, half * 2.16, 2);
        x.fillStyle = stripe ? "#4d4f54" : "#46484c";
        x.fillRect(cx - half, y, half * 2, 2);
        if (stripe) {
          x.fillStyle = "#f4f4f4";
          x.fillRect(cx - Math.max(1, half * 0.02), y, Math.max(2, half * 0.04), 2);
        }
      }
      // Voitures devant (on les double)
      for (const car of traffic) {
        car.z -= dt * (speed - 0.35) * 0.6;
        if (car.z < 0.05) car.z += 1;
        const k = 1 - car.z;
        const y = horizon + k * k * (H - horizon);
        const half = W * (0.04 + ((y - horizon) / (H - horizon)) * 0.62);
        const cx = W / 2 + curve * W * 0.22 * (1 - (y - horizon) / (H - horizon)) ** 2 + car.lane * half;
        const s = Math.max(0.15, (y - horizon) / (H - horizon));
        x.fillStyle = car.color;
        x.fillRect(cx - 40 * s, y - 34 * s, 80 * s, 30 * s);
        x.fillStyle = "#1b2230";
        x.fillRect(cx - 26 * s, y - 46 * s, 52 * s, 14 * s);
      }
      // Notre voiture, vue de derrière
      const sway = Math.sin(t * 0.9) * W * 0.02 - curve * W * 0.015;
      const cw = W * 0.2;
      const cx = W / 2 - cw / 2 + sway;
      const cy = H - H * 0.2;
      x.fillStyle = "rgba(0,0,0,0.35)";
      x.fillRect(cx - 6, cy + H * 0.12, cw + 12, H * 0.03);
      x.fillStyle = "#c92d2d";
      x.fillRect(cx, cy, cw, H * 0.12);
      x.fillStyle = "#e4473b";
      x.fillRect(cx + cw * 0.16, cy - H * 0.08, cw * 0.68, H * 0.09);
      x.fillStyle = "#1a2231";
      x.fillRect(cx + cw * 0.22, cy - H * 0.065, cw * 0.56, H * 0.06);
      x.fillStyle = "#ffcf5a";
      x.fillRect(cx + cw * 0.05, cy + H * 0.035, cw * 0.16, H * 0.025);
      x.fillRect(cx + cw * 0.79, cy + H * 0.035, cw * 0.16, H * 0.025);
      x.fillStyle = "#111";
      x.fillRect(cx - cw * 0.04, cy + H * 0.08, cw * 0.2, H * 0.06);
      x.fillRect(cx + cw * 0.84, cy + H * 0.08, cw * 0.2, H * 0.06);
      // Tableau de bord du jeu : vitesse, position, chrono
      const kmh = Math.round(140 + speed * 90);
      x.fillStyle = "rgba(0,0,0,0.5)";
      x.fillRect(W - 150, H - 62, 136, 48);
      x.fillStyle = "#fff";
      x.font = `700 ${Math.round(H * 0.07)}px -apple-system, BlinkMacSystemFont, sans-serif`;
      x.fillText(`${kmh}`, W - 140, H - 26);
      x.font = `500 ${Math.round(H * 0.035)}px -apple-system, sans-serif`;
      x.fillText("km/h", W - 140 + x.measureText(String(kmh)).width * 2.1, H - 26);
      x.fillStyle = "rgba(0,0,0,0.5)";
      x.fillRect(14, 14, 120, 44);
      x.fillStyle = "#fff";
      x.font = `700 ${Math.round(H * 0.045)}px -apple-system, sans-serif`;
      x.fillText(`Pos. ${1 + (Math.floor(dist * 2) % 4)}/8`, 24, 34);
      const lap = (t % 90).toFixed(1);
      x.font = `500 ${Math.round(H * 0.032)}px -apple-system, sans-serif`;
      x.fillText(`Tour 2/3 · ${lap} s`, 24, 51);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, []);
  return <canvas ref={ref} className="block size-full" aria-label="Partie de jeu de course en cours" />;
}

// ---------------------------------------------------------------------------
// Prab : sa messagerie, toujours ouverte sur la conversation avec Babe (elle vit au Royaume-Uni)
// ---------------------------------------------------------------------------

type Msg = { me: boolean; text: string };
const BABE: Msg[] = [
  { me: false, text: "Morning love, did you sleep well?" },
  { me: true, text: "Like a baby. Missed you though" },
  { me: false, text: "It's raining again in London, obviously" },
  { me: true, text: "Sunny here. Come and steal some of it" },
  { me: false, text: "I booked the train for the 18th!" },
  { me: true, text: "No way. Best news of the week" },
  { me: false, text: "Don't work too hard ok?" },
  { me: true, text: "Florian is walking around with a whip, I have no choice" },
  { me: false, text: "Hahaha tell him I said hi" },
  { me: true, text: "Absolutely not" },
  { me: false, text: "What are you having for lunch?" },
  { me: true, text: "Big table with the team. Salma brought cake" },
  { me: false, text: "Save me a piece" },
  { me: true, text: "Already hidden in my drawer" },
  { me: false, text: "This is why I love you" },
  { me: true, text: "Call you tonight?" },
  { me: false, text: "Yes, 8pm my time. Love you" },
  { me: true, text: "Love you more" },
];
const CHATS = [
  { name: "Babe", last: "", time: "" },
  { name: "Maman", last: "Tu manges bien au moins ?", time: "11:02" },
  { name: "Cousins", last: "Ce week-end on fait quoi ?", time: "10:47" },
  { name: "Équipe Cantia", last: "Léa : 14 nouvelles entreprises", time: "10:31" },
  { name: "Enzo", last: "Viens jouer à la pause", time: "09:58" },
  { name: "Karthik", last: "Match demain soir ?", time: "hier" },
];

function ChatApp() {
  const [count, setCount] = useState(6);
  const [typing, setTyping] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Un nouveau message toutes les quelques secondes, précédé de « écrit… », puis la conversation recommence.
    let t1 = 0;
    let t2 = 0;
    const next = () => {
      setTyping(true);
      t1 = window.setTimeout(() => {
        setTyping(false);
        setCount((c) => (c >= BABE.length ? 4 : c + 1));
        t2 = window.setTimeout(next, 3500 + Math.random() * 3000);
      }, 1800);
    };
    t2 = window.setTimeout(next, 2500);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, []);
  useEffect(() => {
    // Défile la conversation (pas la page) jusqu'au dernier message.
    const box = end.current?.parentElement?.parentElement;
    if (box) box.scrollTop = box.scrollHeight;
  }, [count, typing]);
  const shown = BABE.slice(0, count);
  const now = new Intl.DateTimeFormat("fr-CH", { timeZone: "Europe/Zurich", hour: "2-digit", minute: "2-digit" }).format(new Date());
  const nextFromMe = BABE[count % BABE.length]?.me;
  return (
    <div className="grid h-full grid-cols-1 sm:grid-cols-[220px_1fr]">
      <aside className="hidden min-h-0 flex-col border-r border-border bg-surface sm:flex">
        <p className="px-3 py-2.5 text-[13px] font-semibold">Discussions</p>
        <ul className="min-h-0 flex-1 overflow-y-auto">
          {CHATS.map((c, i) => (
            <li key={c.name} className={cn("flex items-center gap-2.5 px-3 py-2", i === 0 && "bg-fill")}>
              <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[#25a35a] text-[13px] font-semibold text-white">{c.name[0]}</span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-1">
                  <p className="truncate text-[13px] font-medium">{c.name}</p>
                  <span className="shrink-0 text-[10px] text-faint">{i === 0 ? now : c.time}</span>
                </div>
                <p className="truncate text-[11px] text-muted">{i === 0 ? shown.at(-1)?.text : c.last}</p>
              </div>
            </li>
          ))}
        </ul>
      </aside>
      <section className="flex min-h-0 flex-col bg-[#efe9e1] dark:bg-[#15191c]">
        <div className="flex items-center gap-2.5 bg-[#1f7a4c] px-3 py-2 text-white">
          <span className="grid size-8 place-items-center rounded-full bg-white/20 text-[13px] font-semibold">B</span>
          <div>
            <p className="text-[13px] font-semibold">Babe</p>
            <p className="text-[10px] text-white/75">{typing && !nextFromMe ? "écrit…" : "en ligne · Londres"}</p>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
          <div className="flex flex-col gap-1.5">
            {shown.map((m, i) => (
              <div key={i} className={cn("max-w-[78%] rounded-[12px] px-2.5 py-1.5 text-[12px] leading-snug shadow-[0_1px_1px_rgb(0_0_0/0.08)]", m.me ? "self-end bg-[#d6f5c9] text-[#14301c]" : "self-start bg-white text-[#1d1d1f]")}>
                {m.text}
              </div>
            ))}
            {typing ? (
              <div className={cn("flex gap-1 rounded-[12px] px-3 py-2 shadow-[0_1px_1px_rgb(0_0_0/0.08)]", nextFromMe ? "self-end bg-[#d6f5c9]" : "self-start bg-white")}>
                {[0, 1, 2].map((d) => (
                  <span key={d} className="size-1.5 animate-bounce rounded-full bg-[#8a8f94]" style={{ animationDelay: `${d * 150}ms` }} />
                ))}
              </div>
            ) : null}
            <div ref={end} />
          </div>
        </div>
        <div className="flex items-center gap-2 border-t border-black/5 bg-surface px-3 py-2">
          <span className="flex-1 rounded-full bg-fill px-3 py-1.5 text-[12px] text-faint">{typing && nextFromMe ? "Prab écrit…" : "Message"}</span>
        </div>
      </section>
    </div>
  );
}
