"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowUpRight } from "lucide-react";
import type { Agent, AgentStatus, OfficeEvent, OfficeState } from "@/lib/office";

/**
 * Le bureau : ton bureau de CEO (avec l'argent encaissé au mur) et l'open space des agents.
 * Chaque personnage est une automatisation réelle du panel. Au travail, il tape à son poste ;
 * quand il produit quelque chose, il va le porter au suivant ; au repos, il va au café ou discute.
 * L'état est relu toutes les 30 secondes ; les déplacements sont dessinés dans le navigateur.
 */

const W = 1200;
const H = 560;
const AISLE_Y = 272;
const DOOR = { outside: { x: 432, y: AISLE_Y }, inside: { x: 352, y: AISLE_Y } };
const CEO_SEAT = { x: 205, y: 352 };
const CEO_VISIT = { x: 205, y: 448 };
const COFFEE = { x: 1150, y: AISLE_Y };
const TABLE = { x: 812, y: AISLE_Y };
const SPEED = 78; // px par seconde

/** Postes de l'open space : bureau (desk) et siège (seat), dans l'ordre de la chaîne de travail. */
const DESKS: Record<string, { x: number; y: number }> = {
  chercheur: { x: 512, y: 122 },
  analyste: { x: 648, y: 122 },
  commercial: { x: 976, y: 122 },
  courrier: { x: 1112, y: 122 },
  community: { x: 512, y: 392 },
  data: { x: 648, y: 392 },
  veille: { x: 976, y: 392 },
  vigie: { x: 1112, y: 392 },
};
const seatOf = (id: string) => {
  const d = DESKS[id];
  return d ? { x: d.x, y: d.y + (d.y < AISLE_Y ? 46 : -62) } : CEO_SEAT;
};
const SKIN = ["#f2d2b6", "#d9a77c", "#8d5a3b", "#f0c9a5", "#b57a52", "#e8b991", "#6e4630", "#f5dcc4"];
const HAIR = ["#3a2a20", "#1f1a17", "#7a4b2a", "#c4935a", "#2b2b2b", "#5a3a22", "#141414", "#a0652e"];

type Point = { x: number; y: number };
type Actor = {
  id: string;
  pos: Point;
  path: Point[];
  /** Ce qu'il fait une fois arrivé : s'asseoir, rester un moment, ou revenir. */
  after: "sit" | "linger";
  lingerUntil: number;
  walking: boolean;
  nextIdleAt: number;
};

const STATUS: Record<AgentStatus, { label: string; color: string }> = {
  working: { label: "Au travail", color: "var(--green)" },
  waiting: { label: "Attend", color: "#e0a23c" },
  idle: { label: "Disponible", color: "var(--faint)" },
  alert: { label: "Alerte", color: "var(--danger)" },
  off: { label: "En pause", color: "var(--faint)" },
};

function route(from: Point, to: Point): Point[] {
  const inOffice = (p: Point) => p.x < 392;
  const pts: Point[] = [];
  if (inOffice(from) && !inOffice(to)) pts.push({ x: from.x, y: AISLE_Y }, DOOR.inside, DOOR.outside);
  else if (!inOffice(from) && inOffice(to)) pts.push({ x: from.x, y: AISLE_Y }, DOOR.outside, DOOR.inside, { x: to.x, y: AISLE_Y });
  else pts.push({ x: from.x, y: AISLE_Y }, { x: to.x, y: AISLE_Y });
  pts.push(to);
  return pts;
}

const ago = (iso: string | null) => {
  if (!iso) return "jamais";
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (min < 1) return "à l'instant";
  if (min < 60) return `il y a ${min} min`;
  if (min < 48 * 60) return `il y a ${Math.round(min / 60)} h`;
  return `il y a ${Math.round(min / 1440)} j`;
};

const chf = (v: number) => `CHF ${Math.round(v).toLocaleString("fr-CH")}`;

export function OfficeScene({
  initial,
  money,
}: {
  initial: OfficeState;
  money: { allTime: number; month: number; mrr: number | null; cumulative: number[] };
}) {
  const [state, setState] = useState(initial);
  const [bubbles, setBubbles] = useState<Record<string, string>>({});
  const [hover, setHover] = useState<{ id: string; pos: Point } | null>(null);
  // Positions de départ : chacun à son poste (objet stable, modifié par le moteur d'animation).
  const [actors] = useState(
    () =>
      new Map(
        initial.agents
          .filter((a) => DESKS[a.id])
          .map((a): [string, Actor] => [a.id, { id: a.id, pos: seatOf(a.id), path: [], after: "sit", lingerUntil: 0, walking: false, nextIdleAt: Date.now() + 4000 + Math.random() * 12000 }]),
      ),
  );
  const nodes = useRef<Map<string, SVGGElement>>(new Map());
  const previous = useRef<Map<string, string | null>>(new Map(initial.agents.map((a) => [a.id, a.lastAt])));
  const reduced = useRef(false);

  const agents = state.agents.filter((a) => DESKS[a.id]);
  const byId = useMemo(() => new Map(agents.map((a) => [a.id, a])), [agents]);

  const say = useCallback((id: string, text: string, ms = 6000) => {
    setBubbles((b) => ({ ...b, [id]: text }));
    window.setTimeout(() => setBubbles((b) => (b[id] === text ? Object.fromEntries(Object.entries(b).filter(([k]) => k !== id)) : b)), ms);
  }, []);

  const send = useCallback(
    (id: string, to: Point, after: Actor["after"], linger = 0) => {
      const a = actors.get(id);
      if (!a || reduced.current) return;
      a.path = route(a.pos, to);
      a.after = after;
      a.lingerUntil = linger;
      a.walking = true;
    },
    [actors],
  );

  // Relecture de l'état réel toutes les 30 s ; un agent qui vient de produire va porter son travail.
  useEffect(() => {
    reduced.current = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let stop = false;
    const poll = async () => {
      try {
        const res = await fetch("/api/office", { cache: "no-store" });
        if (!res.ok) return;
        const next = (await res.json()) as OfficeState;
        if (stop) return;
        for (const ag of next.agents) {
          const before = previous.current.get(ag.id);
          if (ag.lastAt && ag.lastAt !== before && before !== undefined) {
            const ev = next.events.find((e) => e.agent === ag.id);
            if (ev) say(ag.id, ev.text, 8000);
            if (ag.handoff) {
              const target = ag.handoff === "ceo" ? CEO_VISIT : { x: seatOf(ag.handoff).x + 34, y: seatOf(ag.handoff).y };
              send(ag.id, target, "linger", 5000);
            }
          }
          previous.current.set(ag.id, ag.lastAt);
        }
        setState(next);
      } catch {
        // réseau coupé : on garde le dernier état
      }
    };
    const t = window.setInterval(poll, 30_000);
    return () => {
      stop = true;
      window.clearInterval(t);
    };
  }, [say, send]);

  // Petites scènes de vie : les agents disponibles vont au café ou discutent à la table.
  useEffect(() => {
    const t = window.setInterval(() => {
      if (reduced.current || document.hidden) return;
      const now = Date.now();
      const free = [...actors.values()].filter((a) => {
        const ag = byId.get(a.id);
        return ag && (ag.status === "idle" || ag.status === "waiting") && !a.walking && a.after === "sit" && now > a.nextIdleAt;
      });
      if (!free.length) return;
      const a = free[Math.floor(Math.random() * free.length)];
      a.nextIdleAt = now + 25_000 + Math.random() * 35_000;
      const partner = free.find((b) => b !== a);
      if (partner && Math.random() < 0.5) {
        partner.nextIdleAt = a.nextIdleAt;
        send(a.id, { x: TABLE.x - 44, y: TABLE.y }, "linger", 9000);
        send(partner.id, { x: TABLE.x + 44, y: TABLE.y }, "linger", 9000);
        window.setTimeout(() => say(a.id, "On en est où ?", 3500), 3800);
        window.setTimeout(() => say(partner.id, byId.get(partner.id)?.today ?? "Ça avance.", 4500), 6500);
      } else {
        send(a.id, { x: COFFEE.x - 30, y: COFFEE.y + (Math.random() < 0.5 ? -20 : 20) }, "linger", 6000);
        window.setTimeout(() => say(a.id, "Pause café", 3000), 2500);
      }
    }, 6000);
    return () => window.clearInterval(t);
  }, [byId, actors, say, send]);

  // Moteur : déplacement le long du chemin, retour au poste, léger balancement de la marche.
  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    const frame = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      for (const a of actors.values()) {
        if (a.walking && a.path.length) {
          const target = a.path[0];
          const dx = target.x - a.pos.x;
          const dy = target.y - a.pos.y;
          const dist = Math.hypot(dx, dy);
          const step = SPEED * dt;
          if (dist <= step) {
            a.pos = { ...target };
            a.path.shift();
          } else {
            a.pos = { x: a.pos.x + (dx / dist) * step, y: a.pos.y + (dy / dist) * step };
          }
          if (!a.path.length) {
            a.walking = false;
            if (a.after === "linger") a.lingerUntil = Date.now() + (a.lingerUntil || 5000);
          }
        } else if (a.after === "linger" && Date.now() > a.lingerUntil) {
          a.path = route(a.pos, seatOf(a.id));
          a.after = "sit";
          a.walking = true;
        }
        const node = nodes.current.get(a.id);
        if (node) {
          const bob = a.walking ? Math.sin(now / 90) * 1.6 : 0;
          node.setAttribute("transform", `translate(${a.pos.x.toFixed(1)} ${(a.pos.y + bob).toFixed(1)})`);
          node.dataset.walking = a.walking ? "1" : "0";
        }
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [actors]);

  const hovered = hover ? byId.get(hover.id) : null;
  const hoverPos = hover?.pos ?? null;
  const show = (id: string) => setHover({ id, pos: { ...(actors.get(id)?.pos ?? seatOf(id)) } });
  const working = agents.filter((a) => a.status === "working").length;
  const spark = sparkPath(money.cumulative, 236, 30);

  return (
    <div className="relative overflow-hidden rounded-[22px] bg-surface shadow-card">
      <div className="flex flex-wrap items-center justify-between gap-2 px-5 pt-4 sm:px-6">
        <div>
          <h2 className="text-[17px] font-semibold">Le bureau</h2>
          <p className="text-[12px] text-muted">
            {working ? `${working} agent${working > 1 ? "s" : ""} au travail` : "Calme pour le moment"} · état réel, mis à jour toutes les 30 s
          </p>
        </div>
        <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted">
          {(["working", "waiting", "idle", "alert"] as AgentStatus[]).map((s) => (
            <span key={s} className="inline-flex items-center gap-1">
              <span className="size-2 rounded-full" style={{ background: STATUS[s].color }} />
              {STATUS[s].label}
            </span>
          ))}
        </div>
      </div>

      <div className="scrollbar-none overflow-x-auto">
        <div className="relative min-w-[760px]">
          <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full select-none" role="img" aria-label="Bureau animé : ton bureau et les agents automatiques du panel">
            <defs>
              <pattern id="office-floor" width="40" height="40" patternUnits="userSpaceOnUse">
                <rect width="40" height="40" fill="color-mix(in oklab, var(--text) 3%, var(--surface))" />
                <path d="M40 0H0V40" fill="none" stroke="color-mix(in oklab, var(--text) 6%, transparent)" strokeWidth="1" />
              </pattern>
              <pattern id="office-wood" width="24" height="120" patternUnits="userSpaceOnUse">
                <rect width="24" height="120" fill="color-mix(in oklab, #b48a5e 18%, var(--surface))" />
                <path d="M24 0V120" stroke="color-mix(in oklab, #7a5634 16%, transparent)" strokeWidth="1" />
              </pattern>
              <radialGradient id="office-glow">
                <stop offset="0" stopColor="var(--green)" stopOpacity="0.5" />
                <stop offset="1" stopColor="var(--green)" stopOpacity="0" />
              </radialGradient>
            </defs>

            {/* Sols */}
            <rect x="0" y="0" width={W} height={H} fill="url(#office-floor)" />
            <rect x="16" y="16" width="376" height={H - 32} rx="18" fill="url(#office-wood)" />

            {/* Paroi vitrée du bureau du CEO, avec la porte */}
            <path d={`M392 16 V${DOOR.outside.y - 34} M392 ${DOOR.outside.y + 34} V${H - 16}`} stroke="color-mix(in oklab, var(--text) 22%, transparent)" strokeWidth="4" strokeLinecap="round" />
            <rect x="16" y="16" width="376" height={H - 32} rx="18" fill="none" stroke="color-mix(in oklab, var(--text) 14%, transparent)" strokeWidth="2" />
            <text x="34" y="44" className="fill-[var(--muted)] text-[13px] font-semibold uppercase tracking-[0.12em]">
              Bureau du CEO
            </text>

            {/* Écran mural : l'argent */}
            <g>
              <rect x="40" y="60" width="330" height="150" rx="14" fill="#0d0f10" />
              <rect x="40" y="60" width="330" height="150" rx="14" fill="none" stroke="color-mix(in oklab, var(--text) 18%, transparent)" />
              <text x="60" y="90" fill="#9aa0a6" className="text-[12px] font-medium">
                Encaissé depuis toujours
              </text>
              <text x="60" y="130" fill="#ffffff" className="text-[34px] font-semibold tracking-[-0.03em]" style={{ fontVariantNumeric: "tabular-nums" }}>
                {chf(money.allTime)}
              </text>
              <text x="60" y="160" fill="#9aa0a6" className="text-[12px]">
                Ce mois{" "}
                <tspan fill="#3ddc70" fontWeight="600">
                  {chf(money.month)}
                </tspan>
                {money.mrr ? (
                  <>
                    {"  ·  MRR "}
                    <tspan fill="#ffffff" fontWeight="600">
                      {chf(money.mrr)}
                    </tspan>
                  </>
                ) : null}
              </text>
              {spark ? <path d={spark} transform="translate(60 168)" fill="none" stroke="#3ddc70" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /> : null}
            </g>

            {/* Bureau du CEO, fauteuils, plantes */}
            <Desk x={CEO_SEAT.x} y={CEO_SEAT.y - 56} wide glow />
            <Chair x={CEO_SEAT.x} y={CEO_SEAT.y + 4} />
            <Sofa x={110} y={500} />
            <Plant x={358} y={500} />
            <Plant x={44} y={250} />
            <Person x={CEO_SEAT.x} y={CEO_SEAT.y} color="#1d1d1f" skin={SKIN[0]} hair={HAIR[0]} label="Bastien · CEO" ceo />

            {/* Open space */}
            <text x="430" y="44" className="fill-[var(--muted)] text-[13px] font-semibold uppercase tracking-[0.12em]">
              Open space
            </text>
            <MeetingTable x={TABLE.x} y={TABLE.y} />
            <Coffee x={COFFEE.x} y={COFFEE.y} />
            <Plant x={1170} y={40} />
            <Plant x={1170} y={520} />
            <Plant x={812} y={520} />

            {agents.map((a) => {
              const d = DESKS[a.id];
              const top = d.y < AISLE_Y;
              return (
                <g key={`desk-${a.id}`}>
                  <Desk x={d.x} y={d.y} glow={a.status === "working"} alert={a.status === "alert"} flip={!top} />
                  <Chair x={seatOf(a.id).x} y={seatOf(a.id).y + (top ? 4 : -4)} />
                  <text x={d.x} y={top ? d.y - 34 : d.y + 44} textAnchor="middle" className="fill-[var(--muted)] text-[11px] font-medium">
                    {a.role}
                  </text>
                </g>
              );
            })}

            {/* Personnages (positions animées) */}
            {agents.map((a, i) => (
              <g
                key={a.id}
                ref={(el) => {
                  if (el) nodes.current.set(a.id, el);
                  else nodes.current.delete(a.id);
                }}
                transform={`translate(${seatOf(a.id).x} ${seatOf(a.id).y})`}
                onPointerEnter={() => show(a.id)}
                onPointerLeave={() => setHover((h) => (h?.id === a.id ? null : h))}
                onClick={() => show(a.id)}
                className="cursor-pointer"
              >
                <Person x={0} y={0} color={a.color} skin={SKIN[(i + 1) % SKIN.length]} hair={HAIR[(i + 3) % HAIR.length]} label={a.name} status={a.status} />
                {bubbles[a.id] ? <Bubble text={bubbles[a.id]} /> : null}
              </g>
            ))}
          </svg>

          {hovered && hoverPos ? (
            <div
              className="pointer-events-auto absolute z-10 w-60 -translate-x-1/2 rounded-[14px] bg-surface p-3 text-[13px] shadow-[0_8px_30px_rgb(0_0_0/0.18)]"
              style={{ left: `${(hoverPos.x / W) * 100}%`, top: `${((hoverPos.y + (hoverPos.y < AISLE_Y ? 34 : -150)) / H) * 100}%` }}
              onPointerEnter={() => setHover(hover)}
              onPointerLeave={() => setHover(null)}
            >
              <div className="flex items-center gap-2">
                <span className="size-2.5 rounded-full" style={{ background: hovered.color }} />
                <span className="font-semibold">{hovered.name}</span>
                <span className="text-muted">· {hovered.role}</span>
              </div>
              <p className="mt-1.5 flex items-center gap-1.5 text-[12px]">
                <span className="size-2 rounded-full" style={{ background: STATUS[hovered.status].color }} />
                {STATUS[hovered.status].label} · {ago(hovered.lastAt)}
              </p>
              <p className="mt-1 text-[12px] text-muted">{hovered.today}</p>
              <Link href={hovered.href} className="mt-2 inline-flex items-center gap-1 text-[12px] font-medium hover:underline">
                Voir son travail <ArrowUpRight className="size-3" />
              </Link>
            </div>
          ) : null}
        </div>
      </div>
      <EventTicker events={state.events} agents={byId} />
    </div>
  );
}

function sparkPath(values: number[], w: number, h: number) {
  if (values.length < 2) return null;
  const pts = values.slice(-60);
  const max = Math.max(...pts);
  const min = Math.min(...pts);
  const span = max - min || 1;
  return pts.map((v, i) => `${i ? "L" : "M"}${((i / (pts.length - 1)) * w).toFixed(1)} ${(h - ((v - min) / span) * h).toFixed(1)}`).join("");
}

function EventTicker({ events, agents }: { events: OfficeEvent[]; agents: Map<string, Agent> }) {
  if (!events.length) return <div className="h-4" />;
  return (
    <ul className="scrollbar-none flex gap-2 overflow-x-auto px-5 pb-4 pt-1 sm:px-6">
      {events.slice(0, 8).map((e, i) => {
        const a = agents.get(e.agent);
        return (
          <li key={i} className="flex max-w-[320px] shrink-0 items-center gap-2 rounded-full bg-fill px-3 py-1.5 text-[12px]">
            <span className="size-2 shrink-0 rounded-full" style={{ background: a?.color ?? "var(--ink)" }} />
            <span className="shrink-0 font-medium">{a?.name ?? "Bastien"}</span>
            <span className="truncate text-muted">{e.text}</span>
            <span className="shrink-0 text-faint">{ago(e.at)}</span>
          </li>
        );
      })}
    </ul>
  );
}

// ---------------------------------------------------------------------------
// Décor
// ---------------------------------------------------------------------------

function Desk({ x, y, wide, glow, alert, flip }: { x: number; y: number; wide?: boolean; glow?: boolean; alert?: boolean; flip?: boolean }) {
  const w = wide ? 150 : 104;
  const h = wide ? 58 : 46;
  const my = flip ? y + h / 2 - 10 : y - h / 2 + 4;
  return (
    <g>
      <rect x={x - w / 2 + 3} y={y - h / 2 + 4} width={w} height={h} rx="8" fill="rgb(0 0 0 / 0.08)" />
      <rect x={x - w / 2} y={y - h / 2} width={w} height={h} rx="8" fill="color-mix(in oklab, #c9a27a 28%, var(--surface))" stroke="color-mix(in oklab, var(--text) 10%, transparent)" />
      {glow ? <ellipse cx={x} cy={my + 3} rx="34" ry="16" fill="url(#office-glow)" className="animate-pulse" /> : null}
      {alert ? <ellipse cx={x} cy={my + 3} rx="34" ry="16" fill="var(--danger)" opacity="0.25" className="animate-pulse" /> : null}
      {/* écran */}
      <rect x={x - 22} y={my} width="44" height="6" rx="2" fill="#1b1d1f" />
      <rect x={x - 20} y={my + 1} width="40" height="3" rx="1.5" fill={alert ? "var(--danger)" : glow ? "var(--green)" : "#4a4f55"} opacity={glow || alert ? 0.95 : 0.7} />
      {/* clavier, tasse, papiers */}
      <rect x={x - 14} y={flip ? my - 14 : my + 14} width="28" height="8" rx="2" fill="color-mix(in oklab, var(--text) 14%, var(--surface))" />
      <circle cx={x + w / 2 - 14} cy={y - 6} r="5" fill="color-mix(in oklab, var(--text) 18%, var(--surface))" />
      <rect x={x - w / 2 + 8} y={y - 10} width="16" height="12" rx="1.5" fill="var(--surface)" transform={`rotate(-8 ${x - w / 2 + 16} ${y - 4})`} />
    </g>
  );
}

function Chair({ x, y }: { x: number; y: number }) {
  return <circle cx={x} cy={y} r="17" fill="color-mix(in oklab, var(--text) 12%, var(--surface))" />;
}

function Plant({ x, y }: { x: number; y: number }) {
  return (
    <g>
      <circle cx={x} cy={y} r="13" fill="color-mix(in oklab, #b48a5e 30%, var(--surface))" />
      {[0, 72, 144, 216, 288].map((r) => (
        <ellipse key={r} cx={x} cy={y - 9} rx="5" ry="11" fill="#5f9e6e" opacity="0.85" transform={`rotate(${r} ${x} ${y})`} />
      ))}
    </g>
  );
}

function Sofa({ x, y }: { x: number; y: number }) {
  return (
    <g>
      <rect x={x - 70} y={y - 22} width="140" height="40" rx="14" fill="color-mix(in oklab, var(--text) 22%, var(--surface))" />
      <rect x={x - 62} y={y - 14} width="60" height="26" rx="9" fill="color-mix(in oklab, var(--text) 12%, var(--surface))" />
      <rect x={x + 2} y={y - 14} width="60" height="26" rx="9" fill="color-mix(in oklab, var(--text) 12%, var(--surface))" />
    </g>
  );
}

function MeetingTable({ x, y }: { x: number; y: number }) {
  return (
    <g>
      {[-1, 1].map((s) => (
        <circle key={s} cx={x + s * 44} cy={y} r="15" fill="color-mix(in oklab, var(--text) 10%, var(--surface))" />
      ))}
      <circle cx={x} cy={y} r="30" fill="color-mix(in oklab, #c9a27a 30%, var(--surface))" stroke="color-mix(in oklab, var(--text) 10%, transparent)" />
      <text x={x} y={y + 64} textAnchor="middle" className="fill-[var(--faint)] text-[10px]">
        Salle de réunion
      </text>
    </g>
  );
}

function Coffee({ x, y }: { x: number; y: number }) {
  return (
    <g>
      <rect x={x - 14} y={y - 30} width="34" height="60" rx="8" fill="color-mix(in oklab, var(--text) 20%, var(--surface))" />
      <rect x={x - 8} y={y - 22} width="22" height="14" rx="3" fill="#1b1d1f" />
      <circle cx={x + 3} cy={y + 12} r="5" fill="var(--surface)" />
      <text x={x + 3} y={y + 50} textAnchor="middle" className="fill-[var(--faint)] text-[10px]">
        Café
      </text>
    </g>
  );
}

function Person({ x, y, color, skin, hair, label, status, ceo }: { x: number; y: number; color: string; skin: string; hair: string; label: string; status?: AgentStatus; ceo?: boolean }) {
  const dim = status === "off";
  return (
    <g transform={`translate(${x} ${y})`} opacity={dim ? 0.55 : 1}>
      <ellipse cx="0" cy="16" rx="15" ry="5" fill="rgb(0 0 0 / 0.14)" />
      {/* épaules et bras */}
      <ellipse cx="0" cy="4" rx="16" ry="11" fill={color} />
      <ellipse cx="-14" cy="6" rx="5" ry="7" fill={color} />
      <ellipse cx="14" cy="6" rx="5" ry="7" fill={color} />
      {/* tête */}
      <circle cx="0" cy="-6" r="9.5" fill={skin} />
      <path d="M-9.5 -7 A9.5 9.5 0 0 1 9.5 -7 Q5 -11 0 -10.5 Q-5 -11 -9.5 -7Z" fill={hair} />
      {status === "working" ? <circle cx="0" cy="-6" r="13" fill="none" stroke="var(--green)" strokeWidth="1.5" opacity="0.6" className="animate-ping origin-center [transform-box:fill-box]" /> : null}
      {status === "alert" ? (
        <g>
          <circle cx="12" cy="-18" r="7" fill="var(--danger)" />
          <text x="12" y="-14.5" textAnchor="middle" fill="#fff" className="text-[10px] font-bold">
            !
          </text>
        </g>
      ) : null}
      {status === "off" ? (
        <text x="12" y="-16" className="fill-[var(--muted)] text-[10px] font-semibold">
          zZ
        </text>
      ) : null}
      {/* étiquette */}
      <g transform="translate(0 30)">
        <rect x={-label.length * 3.4 - 10} y="-9" width={label.length * 6.8 + 20} height="18" rx="9" fill={ceo ? "var(--ink)" : "var(--surface)"} stroke="color-mix(in oklab, var(--text) 10%, transparent)" />
        {status ? <circle cx={-label.length * 3.4 - 2} cy="0" r="3" fill={STATUS[status].color} /> : null}
        <text x={status ? 4 : 0} y="3.5" textAnchor="middle" className={`text-[10.5px] font-semibold ${ceo ? "fill-[var(--ink-text)]" : "fill-[var(--text)]"}`}>
          {label}
        </text>
      </g>
    </g>
  );
}

function Bubble({ text }: { text: string }) {
  const t = text.length > 46 ? `${text.slice(0, 44)}…` : text;
  const w = Math.max(60, Math.min(300, t.length * 6.3 + 22));
  return (
    <g transform="translate(0 -30)" className="pointer-events-none">
      <rect x={-w / 2} y="-26" width={w} height="24" rx="12" fill="var(--surface)" stroke="color-mix(in oklab, var(--text) 14%, transparent)" />
      <path d="M-5 -3 L0 5 L5 -3Z" fill="var(--surface)" />
      <text x="0" y="-10" textAnchor="middle" className="fill-[var(--text)] text-[11px] font-medium">
        {t}
      </text>
    </g>
  );
}
