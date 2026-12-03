"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowUpRight, Loader2, Locate, Maximize2, Minimize2, Minus, Plus, Settings2, X } from "lucide-react";
import { countdown, useNow } from "@/components/countdown";
import { AgentScreen } from "./screens";
import { backAt, onDuty, presenceOf, sciaLesson, zurichClock, type Schedule } from "@/lib/schedule";
import { cn } from "@/components/ui/cn";
import type { Agent, AgentStatus, OfficeState } from "@/lib/office";
import { prospectionBoard } from "./boards";
import type { BoardData, Brand, LabelPos, OfficeEngine, Pick, ScreenData } from "./engine";

const STATUS: Record<AgentStatus, { label: string; color: string }> = {
  working: { label: "Au travail", color: "var(--green)" },
  waiting: { label: "Attend ta validation", color: "#e0a23c" },
  idle: { label: "Disponible", color: "var(--faint)" },
  alert: { label: "Problème", color: "var(--danger)" },
  off: { label: "Éteint", color: "var(--faint)" },
};

const chf = (v: number) => `CHF ${Math.round(v).toLocaleString("fr-CH")}`;
const ago = (iso: string | null) => {
  if (!iso) return "jamais";
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (min < 1) return "à l'instant";
  if (min < 60) return `il y a ${min} min`;
  if (min < 48 * 60) return `il y a ${Math.round(min / 60)} h`;
  return `il y a ${Math.round(min / 1440)} j`;
};

const shorten = (t: string) => (t.length > 70 ? `${t.slice(0, 68)}…` : t);

/** À qui un agent apporte son travail, d'après ce qu'il vient de faire. */
function deliveryFor(agent: string, text: string): string | null {
  if (agent === "chercheur") return "analyste";
  if (agent === "analyste") return /site lu/i.test(text) ? "commercial" : null;
  if (agent === "commercial") return /à valider|devenu client/i.test(text) ? "ceo" : null;
  if (agent === "courrier") return "ceo";
  return null;
}

/** Ce qui se passe dans le bureau, en quelques mots (au travail, pause de midi, bureau fermé). */
function teamLine(agents: Agent[], fallback: string) {
  const working = agents.filter((a) => a.presence === "present" && a.status === "working").length;
  if (working) return `${working} agent${working > 1 ? "s" : ""} au travail`;
  if (agents.some((a) => a.presence === "present")) return fallback;
  if (agents.some((a) => a.presence === "lunch")) return "Pause de midi : l'équipe mange";
  const { minute } = zurichClock();
  // Le CEO reste jusqu'à 18 h 30, puis dort sur le canapé de son bureau.
  if (minute >= 18 * 60 + 30 || minute < 8 * 60) return "Bureau fermé : Bastien dort au bureau";
  return "Bureau fermé : l'équipe n'est pas là";
}

/**
 * Collègues de bureau qui ne sont pas des agents (aucune IA, aucun crédit) : ils viennent aux heures de bureau,
 * mangent à midi et travaillent à leur poste. Florian, lui, est géré à part par la scène.
 */
const STAFF: { id: string; name: string; color: string }[] = [
  { id: "conseil_web", name: "Prab", color: "#c9a23c" },
  { id: "conseil_business", name: "Enzo", color: "#4aa3c7" },
];
const STAFF_HOURS: Schedule = { days: [1, 2, 3, 4, 5], start: "08:00", end: "17:30", pause: { start: "12:00", end: "13:00" } };
const STAFF_NAME: Record<string, string> = { florian: "Florian", ...Object.fromEntries(STAFF.map((s) => [s.id, s.name])) };

/** Ce que la scène reçoit : les agents, plus les collègues (présents selon les heures de bureau). */
function sceneAgents(agents: Agent[]) {
  const presence = presenceOf(STAFF_HOURS);
  return [
    ...agents.map((a) => ({ id: a.id, name: a.name, color: a.color, status: a.status, presence: a.presence })),
    ...STAFF.map((s) => ({ ...s, status: "working" as const, presence })),
  ];
}

function isDark() {
  const bg = getComputedStyle(document.documentElement).getPropertyValue("--bg").trim();
  const m = bg.match(/^#([0-9a-f]{6})$/i);
  if (!m) return window.matchMedia("(prefers-color-scheme: dark)").matches;
  const n = parseInt(m[1], 16);
  return ((n >> 16) & 255) * 0.299 + ((n >> 8) & 255) * 0.587 + (n & 255) * 0.114 < 100;
}

export type OfficeMoney = { allTime: number; month: number; mrr: number | null; cumulative: number[]; /** Nom du business : l'écran affiche son argent net. */ business?: string };

function screenData(money: OfficeMoney, state: OfficeState): ScreenData {
  return {
    title: money.business ? `Argent net · ${money.business}` : "Argent net",
    allTimeLabel: "Net depuis toujours",
    monthLabel: "Net ce mois",
    allTime: chf(money.allTime),
    month: chf(money.month),
    mrr: money.mrr ? chf(money.mrr) : null,
    spark: money.cumulative.slice(-90),
    kpis: [
      { label: "Contactés · 30 j", value: String(state.stats.contacted30) },
      { label: "Réponses · 30 j", value: String(state.stats.replies30) },
      { label: "Intéressés", value: String(state.stats.interested) },
      { label: "Posts · 30 j", value: String(state.stats.published30) },
    ],
  };
}

/**
 * Le bureau en 3D : toi dans ton bureau vitré avec l'écran des performances derrière, et l'open space
 * des agents. Chaque agent est une automatisation réelle ; son état est relu toutes les 30 secondes.
 */
const BOARD_NAMES: Record<string, string> = {
  perf: "Argent net",
  prospection: "Prospection",
  reseaux: "Posts",
  web: "Recherches Google",
};

export function Office3D({ initial, money, boards, brand }: { initial: OfficeState; money: OfficeMoney; boards: BoardData[]; brand: Brand }) {
  const host = useRef<HTMLDivElement>(null);
  const engine = useRef<OfficeEngine | null>(null);
  const previous = useRef(new Map(initial.agents.map((a) => [a.id, a.lastAt])));
  const [state, setState] = useState(initial);
  const [labels, setLabels] = useState<LabelPos[]>([]);
  const [chat, setChat] = useState<Record<string, string>>({});
  const [picked, setPicked] = useState<string | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  // Ordinateur ouvert : l'application de l'agent, avec ses vraies données.
  const [screenOf, setScreenOf] = useState<string | null>(null);
  // Plein écran : vrai plein écran du navigateur, ou à défaut (iPhone) la scène étendue à toute la fenêtre.
  const stage = useRef<HTMLDivElement>(null);
  const [full, setFull] = useState(false);
  // Écran tactile (iPad, téléphone) : les gestes rappelés en plein écran ne sont pas les mêmes qu'à la souris.
  const [touch, setTouch] = useState(false);
  useEffect(() => {
    const m = window.matchMedia("(pointer: coarse)");
    const update = () => setTouch(m.matches);
    update();
    m.addEventListener("change", update);
    return () => m.removeEventListener("change", update);
  }, []);
  useEffect(() => {
    const onChange = () => setFull(!!document.fullscreenElement && document.fullscreenElement === stage.current);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setFull(false);
    document.addEventListener("fullscreenchange", onChange);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("fullscreenchange", onChange);
      window.removeEventListener("keydown", onKey);
    };
  }, []);
  // En plein écran, la caméra recule pour montrer tout le bureau.
  useEffect(() => {
    engine.current?.setRoomy(full);
  }, [full]);
  const toggleFull = () => {
    const el = stage.current;
    if (!el) return;
    if (full) {
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      setFull(false);
      return;
    }
    setFull(true);
    if (el.requestFullscreen) el.requestFullscreen().catch(() => {});
  };
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);

  const say = (id: string, text: string, ms: number) => {
    setChat((c) => ({ ...c, [id]: text }));
    window.setTimeout(() => setChat((c) => (c[id] === text ? Object.fromEntries(Object.entries(c).filter(([k]) => k !== id)) : c)), ms);
  };
  const stateRef = useRef(initial);
  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  // Ils parlent : de temps en temps, un agent dit où il en est (ses vrais chiffres du jour).
  useEffect(() => {
    const t = window.setInterval(() => {
      if (document.hidden) return;
      const awake = stateRef.current.agents.filter((a) => a.status !== "off");
      if (!awake.length) return;
      const a = awake[Math.floor(Math.random() * awake.length)];
      setChat((c) => (c[a.id] ? c : { ...c, [a.id]: shorten(a.today) }));
      window.setTimeout(() => setChat((c) => Object.fromEntries(Object.entries(c).filter(([k]) => k !== a.id))), 5500);
    }, 14_000);
    return () => window.clearInterval(t);
  }, []);

  // Création du moteur (chargé à la demande : three.js ne pèse que sur l'accueil).
  useEffect(() => {
    let disposed = false;
    let mounted: OfficeEngine | null = null;
    import("./engine")
      .then(({ createOffice }) => {
        if (disposed || !host.current) return;
        try {
          mounted = createOffice(host.current, {
            agents: sceneAgents(initial.agents),
            screen: screenData(money, initial),
            dark: isDark(),
            boards,
            brand,
          });
        } catch {
          setFailed(true);
          return;
        }
        engine.current = mounted;
        mounted.onLabels(setLabels);
        mounted.onPick((pick: Pick) => {
          if (pick?.kind === "desk" || (pick?.kind === "agent" && pick.atDesk)) {
            // Un ordinateur, ou quelqu'un assis devant le sien : on ouvre son poste.
            setPicked(null);
            setScreenOf(pick.id);
          } else if (pick?.kind === "agent") {
            // Debout, au café, à table… : rien à ouvrir.
            setPicked(null);
          } else if (pick?.kind === "board") {
            setPicked(null);
            setFocused(pick.id);
            mounted?.focus(pick.id);
          } else {
            setPicked(pick?.id ?? null);
          }
        });
        mounted.onChat((id, text) => setChat((c) => (text ? { ...c, [id]: text } : Object.fromEntries(Object.entries(c).filter(([k]) => k !== id)))));
        setReady(true);
      })
      .catch(() => setFailed(true));
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const theme = () => engine.current?.setDark(isDark());
    media.addEventListener("change", theme);
    const mo = new MutationObserver(theme);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "class"] });
    return () => {
      disposed = true;
      media.removeEventListener("change", theme);
      mo.disconnect();
      mounted?.dispose();
      engine.current = null;
    };
    // Le moteur se crée une fois ; les mises à jour passent par setAgents / setScreen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // État réel toutes les 30 s : un agent qui vient de produire va porter son travail au suivant.
  const refreshRef = useRef<() => void>(() => {});
  useEffect(() => {
    const refresh = async () => {
      try {
        const res = await fetch("/api/office", { cache: "no-store" });
        if (!res.ok) return;
        const next = (await res.json()) as OfficeState;
        const eng = engine.current;
        eng?.setAgents(sceneAgents(next.agents));
        eng?.setScreen(screenData(money, next));
        eng?.setBoards([prospectionBoard(next.stats)]);
        for (const a of next.agents) {
          const before = previous.current.get(a.id);
          if (a.lastAt && a.lastAt !== before && a.status !== "off") {
            // Il apporte ce qu'il vient de faire à la bonne personne : e-mails à valider et réponses au CEO,
            // entreprises trouvées à l'analyste, sites lus à la commerciale.
            const ev = next.events.find((e) => e.agent === a.id);
            const target = ev ? deliveryFor(a.id, ev.text) : null;
            if (ev && target) eng?.handoff(a.id, target, shorten(ev.text));
            else if (ev) say(a.id, shorten(ev.text), 6000);
          }
          previous.current.set(a.id, a.lastAt);
        }
        setState(next);
      } catch {
        // hors ligne : on garde le dernier état
      }
    };
    refreshRef.current = refresh;
    const t = window.setInterval(refresh, 30_000);
    return () => window.clearInterval(t);
  }, [money]);

  // Prochain e-mail : quelques secondes après l'heure prévue, on relit l'état (puis toutes les 6 s tant
  // que l'envoi n'est pas confirmé), pour afficher tout de suite le compte à rebours suivant.
  useEffect(() => {
    if (!state.nextSendAt) return;
    const wait = new Date(state.nextSendAt).getTime() - Date.now() + 6000;
    let every = 0;
    const first = window.setTimeout(() => {
      refreshRef.current();
      every = window.setInterval(() => refreshRef.current(), 6000);
    }, Math.max(0, wait));
    return () => {
      window.clearTimeout(first);
      window.clearInterval(every);
    };
  }, [state.nextSendAt]);

  const byId = new Map(state.agents.map((a) => [a.id, a]));
  const pickedAgent: Agent | null = picked && picked !== "ceo" ? (byId.get(picked as Agent["id"]) ?? null) : null;
  const pickedLabel = picked ? labels.find((l) => l.id === picked) : null;

  return (
    <section className="overflow-hidden rounded-[22px] bg-surface shadow-card">
      {/* Barre de l'équipe : état, interrupteur, accès aux réglages */}
      <div className="border-b border-border px-4 py-3 sm:px-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-[17px] font-semibold">Le bureau</h2>
            <p className="text-[12px] text-muted">
              {teamLine(state.agents, "Calme pour le moment")} · en direct · clique sur un ordinateur pour voir son travail
            </p>
          </div>
          <Link href="/equipe" className="inline-flex items-center gap-1.5 rounded-full bg-fill px-3 py-1.5 text-[12px] font-medium hover:bg-fill-strong">
            <Settings2 className="size-3.5" /> Gérer l&apos;équipe
          </Link>
        </div>
      </div>

      <div ref={stage} className={cn(full ? "fixed inset-0 z-[100] h-[100dvh] w-screen bg-bg" : "relative h-[440px] sm:h-[520px]")}>
        <button
          type="button"
          onClick={toggleFull}
          className="absolute right-[max(0.75rem,calc(env(safe-area-inset-right)+0.5rem))] top-[max(0.75rem,calc(env(safe-area-inset-top)+0.5rem))] z-30 inline-flex items-center gap-1.5 rounded-full bg-surface/90 px-3 py-1.5 text-[12px] font-medium shadow-[0_4px_16px_rgb(0_0_0/0.18)] backdrop-blur hover:bg-surface"
          aria-label={full ? "Quitter le plein écran" : "Plein écran"}
        >
          {full ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />} {full ? "Quitter" : "Plein écran"}
        </button>
        <div ref={host} className="absolute inset-0" />
        {!ready && !failed ? (
          <div className="absolute inset-0 grid place-items-center text-muted">
            <Loader2 className="size-5 animate-spin" />
          </div>
        ) : null}
        {failed ? (
          <div className="absolute inset-0 grid place-items-center p-6 text-center text-[13px] text-muted">Ton navigateur ne peut pas afficher la 3D ici (WebGL désactivé).</div>
        ) : null}

        {focused ? (
          <button
            type="button"
            onClick={() => {
              setFocused(null);
              engine.current?.focus(null);
            }}
            className="absolute left-[max(0.75rem,calc(env(safe-area-inset-left)+0.5rem))] top-[max(0.75rem,calc(env(safe-area-inset-top)+0.5rem))] z-30 inline-flex items-center gap-1.5 rounded-full bg-surface px-3 py-1.5 text-[12px] font-medium shadow-[0_4px_16px_rgb(0_0_0/0.18)]"
          >
            <ArrowLeft className="size-3.5" /> {BOARD_NAMES[focused] ?? "Tableau"} · retour au bureau
          </button>
        ) : null}

        {/* Se déplacer : zoom, recentrer, et le rappel des gestes */}
        {!focused && !screenOf ? (
          <div className="absolute bottom-[max(0.75rem,calc(env(safe-area-inset-bottom)+0.5rem))] right-[max(0.75rem,calc(env(safe-area-inset-right)+0.5rem))] z-20 flex flex-col items-end gap-1.5">
            <div className="flex overflow-hidden rounded-full bg-surface/90 shadow-[0_4px_16px_rgb(0_0_0/0.18)] backdrop-blur">
              <button type="button" onClick={() => engine.current?.zoom(0.8)} className="grid size-8 place-items-center hover:bg-fill" aria-label="Zoomer">
                <Plus className="size-4" />
              </button>
              <button type="button" onClick={() => engine.current?.zoom(1.25)} className="grid size-8 place-items-center hover:bg-fill" aria-label="Dézoomer">
                <Minus className="size-4" />
              </button>
              <button type="button" onClick={() => engine.current?.recenter(full)} className="grid size-8 place-items-center hover:bg-fill" aria-label="Recentrer">
                <Locate className="size-4" />
              </button>
            </div>
            {full ? (
              <span className="rounded-full bg-surface/80 px-2.5 py-1 text-[10px] text-muted backdrop-blur">
                {touch ? "Un doigt : tourner · deux doigts : se déplacer et zoomer" : "Glisser : tourner · clic droit : se déplacer · molette : zoomer"}
              </span>
            ) : null}
          </div>
        ) : null}

        {screenOf && (screenOf === "ceo" || STAFF_NAME[screenOf] || byId.get(screenOf as Agent["id"])) ? (
          <AgentScreen
            who={
              screenOf === "ceo"
                ? { id: "ceo", name: "Bastien", color: "#24272c" }
                : STAFF.find((x) => x.id === screenOf)
                  ? STAFF.find((x) => x.id === screenOf)!
                  : { id: screenOf, name: byId.get(screenOf as Agent["id"])!.name, color: byId.get(screenOf as Agent["id"])!.color }
            }
            prospectionHref={screenOf === "ceo" || STAFF_NAME[screenOf] ? null : byId.get(screenOf as Agent["id"])!.href}
            brand={{ name: brand.name, color: brand.color, wordmarkUrl: brand.wordmarkUrl ?? null }}
            asleep={
              // Seul l'ordinateur du CEO reste allumé ; les autres sont en veille hors de leurs horaires.
              // À midi, Florian révise SCIA sur le poste d'Enzo : l'écran reste allumé.
              screenOf === "ceo" || (screenOf === "conseil_business" && sciaLesson())
                ? null
                : STAFF_NAME[screenOf]
                  ? onDuty(STAFF_HOURS)
                    ? null
                    : { back: backAt(STAFF_HOURS) }
                  : byId.get(screenOf as Agent["id"])!.onDuty
                    ? null
                    : { back: backAt(byId.get(screenOf as Agent["id"])!.schedule) }
            }
            onClose={() => setScreenOf(null)}
          />
        ) : null}

        {state.upcoming?.length && !focused ? (
          <div className="absolute right-[max(0.75rem,calc(env(safe-area-inset-right)+0.5rem))] top-[max(3.25rem,calc(env(safe-area-inset-top)+3rem))] z-20 hidden max-h-[calc(100%-7rem)] w-[270px] overflow-y-auto rounded-[16px] bg-surface/92 p-3 shadow-[0_8px_28px_rgb(0_0_0/0.18)] backdrop-blur sm:block">
            <Upcoming items={state.upcoming} agents={byId} />
          </div>
        ) : null}

        {/* Étiquettes et bulles au-dessus des têtes */}
        {labels.map((l) => {
          if (!l.visible || focused) return null;
          const a = l.id === "ceo" || STAFF_NAME[l.id] ? null : byId.get(l.id as Agent["id"]);
          const tag = STAFF_NAME[l.id] ?? "Bastien · CEO";
          const text = chat[l.id];
          return (
            <div
              key={l.id}
              className={cn("pointer-events-none absolute z-10 flex -translate-x-1/2 flex-col items-center gap-1", a || STAFF_NAME[l.id] ? "-translate-y-full" : "translate-y-[52px]")}
              style={{ left: l.x, top: l.y }}
            >
              {text ? (
                <span className="max-w-[220px] truncate rounded-[12px] bg-surface px-2.5 py-1 text-[11px] font-medium shadow-[0_4px_16px_rgb(0_0_0/0.18)]">{text}</span>
              ) : null}
              <span
                className={cn(
                  "flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold shadow-[0_2px_8px_rgb(0_0_0/0.15)]",
                  a ? "bg-surface/90 text-text backdrop-blur" : "bg-ink text-ink-text",
                )}
              >
                {a ? <span className="size-1.5 rounded-full" style={{ background: STATUS[a.status].color }} /> : null}
                {a ? a.name : tag}
              </span>
            </div>
          );
        })}

        {/* Fiche de l'agent choisi */}
        {pickedAgent ? (
          <div
            className="absolute z-20 w-64 rounded-[16px] bg-surface p-3.5 text-[13px] shadow-[0_12px_40px_rgb(0_0_0/0.22)]"
            style={{
              left: `clamp(8px, ${(pickedLabel?.x ?? 120) - 128}px, calc(100% - 264px))`,
              top: `clamp(8px, ${(pickedLabel?.y ?? 80) + 8}px, calc(100% - 196px))`,
            }}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="size-2.5 rounded-full" style={{ background: pickedAgent.color }} />
                <span className="font-semibold">{pickedAgent.name}</span>
                <span className="text-muted">· {pickedAgent.role}</span>
              </div>
              <button type="button" onClick={() => setPicked(null)} className="text-muted hover:text-text" aria-label="Fermer">
                <X className="size-4" />
              </button>
            </div>
            <p className="mt-2 flex items-center gap-1.5 text-[12px]">
              <span className="size-2 rounded-full" style={{ background: STATUS[pickedAgent.status].color }} />
              {STATUS[pickedAgent.status].label} · dernière action {ago(pickedAgent.lastAt)}
            </p>
            <p className="mt-1.5 text-[12px] text-muted">{pickedAgent.today}</p>
            {state.events.some((e) => e.agent === pickedAgent.id) ? (
              <ul className="mt-2 flex flex-col gap-1 border-t border-border pt-2">
                {state.events
                  .filter((e) => e.agent === pickedAgent.id)
                  .slice(0, 4)
                  .map((e, i) => (
                    <li key={i} className="flex gap-2 text-[11px]">
                      <span className="shrink-0 text-faint">{ago(e.at)}</span>
                      <span className="line-clamp-2 text-muted">{e.text}</span>
                    </li>
                  ))}
              </ul>
            ) : null}
            <div className="mt-2.5 flex items-center justify-between">
              <Link href={pickedAgent.href} className="inline-flex items-center gap-1 text-[12px] font-medium hover:underline">
                Voir son travail <ArrowUpRight className="size-3" />
              </Link>
              <Link href="/equipe" className="text-[12px] text-muted hover:text-text">
                Réglages
              </Link>
            </div>
          </div>
        ) : null}
      </div>

      {state.upcoming?.length ? (
        <div className="border-t border-border px-4 py-3 sm:hidden">
          <Upcoming items={state.upcoming} agents={byId} />
        </div>
      ) : null}

      {state.events.length ? (
        <ul className="scrollbar-none flex gap-2 overflow-x-auto border-t border-border px-4 py-3 sm:px-5">
          {state.events.slice(0, 10).map((e, i) => {
            const a = e.agent === "ceo" ? null : byId.get(e.agent);
            return (
              <li key={i} className="flex max-w-[340px] shrink-0 items-center gap-2 rounded-full bg-fill px-3 py-1.5 text-[12px]">
                <span className="size-2 shrink-0 rounded-full" style={{ background: a?.color ?? "var(--ink)" }} />
                <span className="shrink-0 font-medium">{a?.name ?? "Bastien"}</span>
                <span className="truncate text-muted">{e.text}</span>
                <span className="shrink-0 text-faint">{ago(e.at)}</span>
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}

/**
 * Aperçu du bureau pour l'accueil : la caméra filme le CEO à son bureau, devant l'enseigne.
 * Toute la carte est un lien vers le vrai bureau.
 */
export function OfficePreview({ href, initial, money, boards, brand }: { href: string; initial: OfficeState; money: OfficeMoney; boards: BoardData[]; brand: Brand }) {
  const host = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let disposed = false;
    let mounted: OfficeEngine | null = null;
    import("./engine").then(({ createOffice }) => {
      if (disposed || !host.current) return;
      try {
        mounted = createOffice(host.current, {
          agents: sceneAgents(initial.agents),
          screen: screenData(money, initial),
          dark: isDark(),
          boards,
          brand,
          view: "ceo",
        });
        setReady(true);
      } catch {
        // pas de WebGL : la carte reste un simple lien
      }
    });
    return () => {
      disposed = true;
      mounted?.dispose();
    };
    // Aperçu figé à l'ouverture de la page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <Link href={href} className="group relative block min-h-[260px] overflow-hidden rounded-[22px] bg-surface shadow-card">
      <div ref={host} className="pointer-events-none absolute inset-0" />
      {!ready ? (
        <div className="absolute inset-0 grid place-items-center text-muted">
          <Loader2 className="size-5 animate-spin" />
        </div>
      ) : null}
      <div className="absolute inset-x-0 bottom-0 flex items-end justify-between gap-3 bg-gradient-to-t from-black/70 to-transparent p-4 pt-12 text-white">
        <div>
          <p className="text-[15px] font-semibold">Bureau {brand.name}</p>
          <p className="text-[12px] text-white/75">{teamLine(initial.agents, "L'équipe est là")}</p>
        </div>
        <span className="inline-flex items-center gap-1 rounded-full bg-white/15 px-3 py-1.5 text-[12px] font-medium backdrop-blur transition group-hover:bg-white/25">
          Entrer <ArrowUpRight className="size-3.5" />
        </span>
      </div>
    </Link>
  );
}

/** Tableau « À venir » : les prochaines tâches programmées (heures réelles, la plus proche en compte à rebours). */
function Upcoming({ items, agents }: { items: NonNullable<OfficeState["upcoming"]>; agents: Map<Agent["id"], Agent> }) {
  const now = useNow();
  const fmt = (iso: string) => {
    const d = new Date(iso);
    const sameDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Zurich" }).format(d) === new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Zurich" }).format(now);
    return new Intl.DateTimeFormat("fr-CH", { timeZone: "Europe/Zurich", weekday: sameDay ? undefined : "short", hour: "2-digit", minute: "2-digit" }).format(d);
  };
  return (
    <div className="text-[12px]">
      <p className="mb-2 px-0.5 text-[13px] font-semibold">À venir</p>
      <ul className="flex flex-col gap-1.5">
        {items.map((it, i) => {
          const a = it.agent === "florian" ? null : agents.get(it.agent);
          const left = new Date(it.at).getTime() - now;
          return (
            <li key={`${it.at}-${i}`} className="flex gap-2.5 rounded-[10px] bg-fill px-2.5 py-2">
              <span className="tabular w-11 shrink-0 font-semibold">{fmt(it.at)}</span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5 font-medium">
                  <span className="size-1.5 shrink-0 rounded-full" style={{ background: a?.color ?? "var(--ink)" }} />
                  {a?.name ?? "Florian"}
                  {i === 0 || left < 3600_000 ? <span className="tabular ml-auto text-[11px] font-normal text-muted">{left > 0 ? `dans ${countdown(left)}` : "maintenant"}</span> : null}
                </span>
                <span className="line-clamp-2 text-muted">{it.text}</span>
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
