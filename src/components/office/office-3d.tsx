"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowUpRight, Loader2, Settings2, X } from "lucide-react";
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
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);

  // Création du moteur (chargé à la demande : three.js ne pèse que sur l'accueil).
  useEffect(() => {
    let disposed = false;
    let mounted: OfficeEngine | null = null;
    import("./engine")
      .then(({ createOffice }) => {
        if (disposed || !host.current) return;
        try {
          mounted = createOffice(host.current, {
            agents: initial.agents.map((a) => ({ id: a.id, name: a.name, color: a.color, status: a.status })),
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
          if (pick?.kind === "board") {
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
  useEffect(() => {
    const t = window.setInterval(async () => {
      try {
        const res = await fetch("/api/office", { cache: "no-store" });
        if (!res.ok) return;
        const next = (await res.json()) as OfficeState;
        const eng = engine.current;
        eng?.setAgents(next.agents.map((a) => ({ id: a.id, name: a.name, color: a.color, status: a.status })));
        eng?.setScreen(screenData(money, next));
        eng?.setBoards([prospectionBoard(next.stats)]);
        for (const a of next.agents) {
          const before = previous.current.get(a.id);
          if (a.lastAt && a.lastAt !== before && a.handoff && a.status !== "off") {
            eng?.handoff(a.id, a.handoff);
            const ev = next.events.find((e) => e.agent === a.id);
            if (ev) {
              setChat((c) => ({ ...c, [a.id]: ev.text }));
              window.setTimeout(() => setChat((c) => (c[a.id] === ev.text ? Object.fromEntries(Object.entries(c).filter(([k]) => k !== a.id)) : c)), 9000);
            }
          }
          previous.current.set(a.id, a.lastAt);
        }
        setState(next);
      } catch {
        // hors ligne : on garde le dernier état
      }
    }, 30_000);
    return () => window.clearInterval(t);
  }, [money]);

  const byId = new Map(state.agents.map((a) => [a.id, a]));
  const pickedAgent: Agent | null = picked && picked !== "ceo" ? (byId.get(picked as Agent["id"]) ?? null) : null;
  const pickedLabel = picked ? labels.find((l) => l.id === picked) : null;
  const working = state.agents.filter((a) => a.status === "working").length;

  return (
    <section className="overflow-hidden rounded-[22px] bg-surface shadow-card">
      {/* Barre de l'équipe : état, interrupteur, accès aux réglages */}
      <div className="border-b border-border px-4 py-3 sm:px-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-[17px] font-semibold">Le bureau</h2>
            <p className="text-[12px] text-muted">
              {working ? `${working} agent${working > 1 ? "s" : ""} au travail` : "Calme pour le moment"} · en direct · clique sur un écran pour zoomer
            </p>
          </div>
          <Link href="/equipe" className="inline-flex items-center gap-1.5 rounded-full bg-fill px-3 py-1.5 text-[12px] font-medium hover:bg-fill-strong">
            <Settings2 className="size-3.5" /> Gérer l&apos;équipe
          </Link>
        </div>
      </div>

      <div className="relative h-[440px] sm:h-[520px]">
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
            className="absolute left-3 top-3 z-30 inline-flex items-center gap-1.5 rounded-full bg-surface px-3 py-1.5 text-[12px] font-medium shadow-[0_4px_16px_rgb(0_0_0/0.18)]"
          >
            <ArrowLeft className="size-3.5" /> {BOARD_NAMES[focused] ?? "Tableau"} · retour au bureau
          </button>
        ) : null}

        {/* Étiquettes et bulles au-dessus des têtes */}
        {labels.map((l) => {
          if (!l.visible || focused) return null;
          const a = l.id === "ceo" ? null : byId.get(l.id as Agent["id"]);
          const text = chat[l.id];
          return (
            <div
              key={l.id}
              className={cn("pointer-events-none absolute z-10 flex -translate-x-1/2 flex-col items-center gap-1", a ? "-translate-y-full" : "translate-y-[52px]")}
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
                {a ? a.name : "Bastien · CEO"}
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
