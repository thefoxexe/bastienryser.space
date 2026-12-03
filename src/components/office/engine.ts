// Moteur 3D du bureau (three.js) : décor, personnages articulés, déplacements et animations.
// Le composant React lui donne l'état réel des agents ; le moteur décide des gestes et des trajets.
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { BloomEffect, EffectComposer, EffectPass, RenderPass, ToneMappingEffect, ToneMappingMode } from "postprocessing";
import { N8AOPostPass } from "n8ao";
import { mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { TessellateModifier } from "three/examples/jsm/modifiers/TessellateModifier.js";
import { sciaLesson, zurichClock } from "@/lib/schedule";

export type EngineAgent = {
  id: string;
  name: string;
  color: string;
  status: "working" | "waiting" | "idle" | "alert" | "off";
  /** À son poste, à table pour manger (pause de midi), ou pas au bureau (soir, nuit, jours non travaillés). */
  presence?: "present" | "lunch" | "away";
};
export type ScreenData = { title?: string; allTimeLabel?: string; monthLabel?: string; allTime: string; month: string; mrr: string | null; kpis: { label: string; value: string }[]; spark: number[] };
export type LabelPos = { id: string; x: number; y: number; visible: boolean };
export type BoardData = { id: string; title: string; kpis: { label: string; value: string }[]; bars?: { label: string; value: number }[]; spark?: number[] };
export type Brand = { name: string; color: string; logoUrl: string | null; /** Logo complet (icône + nom), version claire, servi par le panel. */ wordmarkUrl?: string | null };
export type Pick = { kind: "agent" | "board" | "desk"; id: string; /** Personnage assis à son poste (son ordinateur peut s'ouvrir). */ atDesk?: boolean } | null;

type Mode = "sit" | "walk" | "stand" | "talk" | "eat" | "whip" | "relax" | "kiss" | "sleep";
type V2 = { x: number; z: number };

// ---------------------------------------------------------------------------
// Plan du bureau (mètres). Caméra devant (z positif), mur du fond à z = -7, mur de gauche à x = -10.
// ---------------------------------------------------------------------------

const AISLE_Z = -2.35;
const CEO = { desk: { x: -7.2, z: -4.9 }, seat: { x: -7.2, z: -5.75 }, visit: { x: -7.2, z: -3.55 }, door: { x: -5.3, z: -2.1 } };
// ry : orientation du bureau (0 = la personne regarde la caméra). Dans l'open space, trois îlots centraux
// de deux bureaux collés face à face, en long : on voit chacun de profil, jamais son écran.
const ISLAND_Z = -4.3;
const ISLANDS_X = [-0.6, 3.0, 6.6];
const DESKS: Record<string, { x: number; z: number; ry?: number }> = {
  chercheur: { x: ISLANDS_X[0] - 0.4, z: ISLAND_Z, ry: Math.PI / 2 },
  analyste: { x: ISLANDS_X[0] + 0.4, z: ISLAND_Z, ry: -Math.PI / 2 },
  commercial: { x: ISLANDS_X[1] - 0.4, z: ISLAND_Z, ry: Math.PI / 2 },
  courrier: { x: ISLANDS_X[1] + 0.4, z: ISLAND_Z, ry: -Math.PI / 2 },
  community: { x: ISLANDS_X[2] - 0.4, z: ISLAND_Z, ry: Math.PI / 2 },
  fiduciaire: { x: ISLANDS_X[2] + 0.4, z: ISLAND_Z, ry: -Math.PI / 2 },
  // Les deux conseillers, dans leur bureau vitré à l'avant gauche.
  conseil_web: { x: -8.3, z: 2.4 },
  conseil_business: { x: -5.7, z: 2.4 },
};
// Coin café : comptoir contre le mur de droite ; on s'y sert debout, tourné vers le mur.
const COFFEE = { x: 8.75, z: -3.6 };
// Apparence de chaque membre de l'équipe (peau, cheveux, et quelques détails).
type Look = { skin: number; hair: number; female?: boolean; eyes?: number; beard?: boolean; glasses?: boolean; cloth?: number; necklace?: boolean; tucked?: boolean; gamer?: boolean };
const LOOKS: Record<string, Look> = {
  chercheur: { skin: 0xf2d2b6, hair: 0x6b4423, female: true },
  analyste: { skin: 0xf0c9a5, hair: 0x3b2a1e },
  // D'après sa photo : peau claire, blond foncé, yeux bleus, pull noir et petit collier doré.
  commercial: { skin: 0xf6d6c2, hair: 0xc29a62, female: true, eyes: 0x3d7bd9, cloth: 0x18181a, necklace: true },
  courrier: { skin: 0xb57a52, hair: 0x5a3a22 },
  community: { skin: 0xf2d2b6, hair: 0xa8673a, female: true },
  // Chloé : cheveux bruns, lunettes, veste bleu marine (le style fiduciaire).
  fiduciaire: { skin: 0xf0cfb4, hair: 0x3a2618, female: true, glasses: true, cloth: 0x27385e },
  conseil_web: { skin: 0x7a4a2e, hair: 0x101010 },
  // Enzo joue à un jeu de voiture sur sa console, manette en main.
  conseil_business: { skin: 0xe2b48c, hair: 0x1c1612, beard: true, glasses: true, gamer: true },
};
// Canapés : ceux qui n'ont rien à faire s'y posent (et Florian les laisse tranquilles).
// Salon : un canapé en long dans l'alignement du dernier îlot (face à la télé du mur de droite),
// un autre tout au fond côté sud, tourné vers le salon.
const SOFA_SEATS: { pos: V2; yaw: number }[] = [
  { pos: { x: 6.8, z: 0.75 }, yaw: Math.PI / 2 },
  { pos: { x: 6.8, z: 1.5 }, yaw: Math.PI / 2 },
  { pos: { x: 6.8, z: 2.25 }, yaw: Math.PI / 2 },
  { pos: { x: 7.75, z: 3.9 }, yaw: Math.PI },
  { pos: { x: 8.55, z: 3.9 }, yaw: Math.PI },
  { pos: { x: 9.35, z: 3.9 }, yaw: Math.PI },
];
// Le poste de Florian : une chaise près de l'entrée, d'où il voit tout l'open space.
const FLORIAN_POST: V2 = { x: -3.55, z: -6.15 };
// File d'attente devant le bureau du CEO : un seul parle à la fois, les autres attendent derrière.
const CEO_QUEUE: V2[] = [
  { x: -7.2, z: -3.55 },
  { x: -6.45, z: -3.05 },
  { x: -5.75, z: -2.65 },
  { x: -5.3, z: -1.6 },
  { x: -4.5, z: -1.6 },
  { x: -3.6, z: -1.6 },
];
// Entrée principale : porte dans le mur du fond, entre le bureau du CEO et Léa.
const DOOR = { x: -2.9, w: 1.2 };
const DOOR_IN = { x: DOOR.x, z: -6.4 };
const DOOR_OUT = { x: DOOR.x, z: -7.8 };
// Derrière le bâtiment (presque invisible depuis la caméra) : petit parking de 3 places et route d'accès.
const BACK_WALK_Z = -8.4;
const PARK_Z = -10.6;
const CAR_SPOTS = [-1.2, 1.4, 4.0];
const LANE_IN = -13.4;
const LANE_OUT = -14.6;
const ROAD_END = 34;
// Covoiturage : 3 voitures pour l'équipe. Emma vient à pied.
const CAR_OF: Record<string, number> = { chercheur: 0, analyste: 0, commercial: 1, courrier: 1, conseil_web: 2, conseil_business: 2 };
const WALK_FROM = { x: 13, z: BACK_WALK_Z };
// Grande table, au centre de la partie avant.
const TABLE = { x: 1.3, z: 1.4 };
// Grande table : 8 places pour le repas de midi (position assise, regard vers le centre).
const TABLE_RADIUS = 1.05;
const LUNCH_SEATS = Array.from({ length: 8 }, (_, i) => {
  const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
  return { a, chair: { x: TABLE.x + Math.sin(a) * 1.5, z: TABLE.z + Math.cos(a) * 1.5 }, seat: { x: TABLE.x + Math.sin(a) * 1.42, z: TABLE.z + Math.cos(a) * 1.42 }, yaw: a + Math.PI };
});
// Bureau des conseillers : x < -4 et z > -1, porte dans la paroi de droite.
const ADVISORS_ROOM = { door: { x: -4, z: 0.3 } };
const LOUNGE = { x: 8.25, z: 1.5 };

/** Point d'un bureau, donné dans son repère (x : à droite de la personne assise, z : vers son écran), en coordonnées du bureau. */
const deskPoint = (id: string, lx: number, lz: number): V2 => {
  const d = DESKS[id];
  const r = d.ry ?? 0;
  return { x: d.x + lx * Math.cos(r) + lz * Math.sin(r), z: d.z - lx * Math.sin(r) + lz * Math.cos(r) };
};
/** Orientation de la personne assise à ce bureau. */
const deskYaw = (id: string) => DESKS[id]?.ry ?? 0;
const seatOf = (id: string): V2 => (DESKS[id] ? deskPoint(id, 0, -0.82) : CEO.seat);
const visitOf = (id: string): V2 => {
  if (id === "ceo") return CEO.visit;
  const d = DESKS[id];
  if (!d.ry) return { x: d.x + 1.05, z: d.z + 0.95 };
  // Îlot : on vient se poster à côté de lui, côté allée.
  const seat = seatOf(id);
  return { x: seat.x, z: seat.z + 1.0 };
};

// Obstacles à contourner (bureaux de l'open space, grande table et ses chaises, table basse du salon).
type Box = { x0: number; x1: number; z0: number; z1: number };
const OBSTACLES: Box[] = [
  ...Object.entries(DESKS)
    .filter(([id]) => !id.startsWith("conseil"))
    .map(([, d]) => {
      // Bureau tourné d'un quart de tour (îlot) : largeur et profondeur échangées.
      const side = d.ry ? [0.45, 0.85] : [0.85, 0.45];
      return { x0: d.x - side[0], x1: d.x + side[0], z0: d.z - side[1], z1: d.z + side[1] };
    }),
  { x0: TABLE.x - 1.85, x1: TABLE.x + 1.85, z0: TABLE.z - 1.85, z1: TABLE.z + 1.85 },
  // Salon : dossier du canapé en long, table basse, canapé du fond, meuble télé ; comptoir du café.
  { x0: 6.1, x1: 6.6, z0: 0.15, z1: 2.85 },
  { x0: 7.65, x1: 8.85, z0: 1.15, z1: 1.85 },
  { x0: 7.2, x1: 9.95, z0: 4.05, z1: 4.75 },
  { x0: 9.5, x1: 9.95, z0: 0.7, z1: 2.3 },
  { x0: 9.2, x1: 9.95, z0: -4.85, z1: -2.35 },
];
// Couloir entre le bureau du CEO et celui des conseillers (l'allée principale s'arrête à la vitre du CEO).
const CORRIDOR_Z = -1.6;
const CORRIDOR_X = -3.6;

const blocking = (x: number, za: number, zb: number) => {
  const lo = Math.min(za, zb);
  const hi = Math.max(za, zb);
  return OBSTACLES.find((o) => x > o.x0 && x < o.x1 && hi > o.z0 && lo < o.z1);
};

/** Du point de départ jusqu'à l'allée, sans traverser de meuble : on sort de table, on longe le bureau, puis on rejoint l'allée. */
function lanePath(p: V2): V2[] {
  const pts: V2[] = [];
  let cur = { ...p };
  const dx = cur.x - TABLE.x;
  const dz = cur.z - TABLE.z;
  if (Math.abs(dx) < 1.85 && Math.abs(dz) < 1.85) {
    // À table : on recule hors du cercle des chaises, puis on contourne par le côté.
    const r = Math.hypot(dx, dz) || 1;
    cur = { x: TABLE.x + (dx / r) * 1.95, z: TABLE.z + (dz / r) * 1.95 };
    pts.push(cur);
    cur = { x: TABLE.x + (dx >= 0 ? 2.05 : -2.05), z: cur.z };
    pts.push(cur);
  }
  for (let i = 0; i < 3; i++) {
    const o = blocking(cur.x, cur.z, AISLE_Z);
    if (!o) break;
    // On longe l'obstacle par le côté le plus proche qui laisse le passage libre.
    const sides = [o.x0 - 0.2, o.x1 + 0.2].filter((x) => x > -9.8 && x < 9.8).sort((a, b) => Math.abs(a - cur.x) - Math.abs(b - cur.x));
    const free = sides.find((x) => !blocking(x, cur.z, AISLE_Z)) ?? sides[0];
    cur = { x: free, z: cur.z };
    pts.push(cur);
  }
  if (cur.x < CORRIDOR_X - 0.2) {
    // À gauche, l'allée passe devant la vitre du CEO : on prend le couloir.
    pts.push({ x: cur.x, z: CORRIDOR_Z }, { x: CORRIDOR_X, z: CORRIDOR_Z });
    cur = { x: CORRIDOR_X, z: CORRIDOR_Z };
  }
  pts.push({ x: cur.x, z: AISLE_Z });
  return pts;
}

function route(from: V2, to: V2): V2[] {
  const inCeo = (p: V2) => p.x < -4.1 && p.z < -2;
  const inAdv = (p: V2) => p.x < -4 && p.z > -1;
  const d = ADVISORS_ROOM.door;
  const ceoOut = [{ x: CEO.door.x, z: -3.2 }, CEO.door, { x: CEO.door.x, z: CORRIDOR_Z }, { x: CORRIDOR_X, z: CORRIDOR_Z }, { x: CORRIDOR_X, z: AISLE_Z }];
  const advOut = [{ x: d.x - 0.9, z: d.z }, d, { x: d.x + 0.5, z: d.z }, { x: d.x + 0.5, z: AISLE_Z }];
  const pts: V2[] = [];
  if (inCeo(from)) pts.push(...ceoOut);
  else if (inAdv(from)) pts.push(...advOut);
  else pts.push(...lanePath(from));
  if (inCeo(to)) pts.push(...[...ceoOut].reverse());
  else if (inAdv(to)) pts.push(...[...advOut].reverse());
  else pts.push(...lanePath(to).reverse());
  pts.push(to);
  return pts;
}

// ---------------------------------------------------------------------------
// Palette selon le thème
// ---------------------------------------------------------------------------

function palette(dark: boolean) {
  return dark
    ? { bg: 0x0b0c0e, floor: 0x4a3f34, floor2: 0x1d1b19, wall: 0x2c2f34, desk: 0x8a6a4c, deskTop: 0x4a4540, chair: 0x2b2d31, glass: 0x9fc6ff, rug: 0x3a3530, ground: 0x1a1c1e, asphalt: 0x26282b, road: 0x1f2124, hemi: 0.8, sun: 1.1, lamp: 2.4 }
    : { bg: 0xf3f1ee, floor: 0xd9c3a3, floor2: 0xe8e2d8, wall: 0xf7f6f3, desk: 0xc9a27a, deskTop: 0xf2ede6, chair: 0x3a3d42, glass: 0xbfd8ff, rug: 0xd8d2c8, ground: 0xe3ddd2, asphalt: 0x8f9296, road: 0x6f7276, hemi: 1.0, sun: 1.6, lamp: 0.7 };
}

const SKINS = [0xf2d2b6, 0xd9a77c, 0x8d5a3b, 0xf0c9a5, 0xb57a52, 0x6e4630];
const HAIRS = [0x2b211a, 0x141414, 0x7a4b2a, 0xc4935a, 0x3b2a1e, 0x5a3a22];

// ---------------------------------------------------------------------------
// Personnage articulé (style « low poly » arrondi)
// ---------------------------------------------------------------------------

class Person {
  root = new THREE.Group();
  body = new THREE.Group();
  hips = new THREE.Group();
  torso = new THREE.Group();
  head = new THREE.Group();
  legs: { hip: THREE.Group; knee: THREE.Group }[] = [];
  arms: { shoulder: THREE.Group; elbow: THREE.Group }[] = [];
  pos: V2;
  yaw = 0;
  path: V2[] = [];
  mode: Mode = "sit";
  after: "sit" | "linger" | "eat" | "leave" | "relax" = "sit";
  /** Place occupée sur un canapé. */
  sofa: number | null = null;
  /** Arrivé au bout d'un trajet « leave » (il monte dans sa voiture). */
  onLeave: (() => void) | null = null;
  /** Incrémenté à chaque changement de présence : annule une arrivée ou un départ en cours. */
  token = 0;
  /** Florian : marche raide, mains dans le dos, fouet à la main quand il sévit. */
  tyrant = false;
  /** Florian à midi, au poste d'Enzo : il révise SCIA au lieu de manger. */
  studying = false;
  whip: THREE.Group | null = null;
  whipK = 0;
  /** Sursaut quand il prend un coup de fouet (0 à 1). */
  joltK = 0;
  jolt = 0;
  /** Heures de ses dernières pauses café (Florian les compte). */
  coffee: number[] = [];
  lastWhip = 0;
  /** Dans la file devant le CEO (Florian le laisse tranquille). */
  queued = false;
  /** Tasse de café à la main (de la machine jusqu'au retour à son poste). */
  cup: THREE.Group | null = null;
  /** Manette tenue à deux mains quand il est assis (Enzo). */
  pad: THREE.Group | null = null;
  presence: "present" | "lunch" | "away" = "present";
  lunchSeat = 0;
  lingerUntil = 0;
  nextIdleAt = 0;
  faceYaw: number | null = null;
  pickables: THREE.Object3D[] = [];
  screen: THREE.MeshStandardMaterial | null = null;
  status: EngineAgent["status"] = "idle";
  /** Quelqu'un vient lui parler : il lève la tête et le regarde. */
  attention: { x: number; z: number; until: number } | null = null;
  /** Appelé à l'arrivée d'un déplacement (remise d'un travail, discussion). */
  onArrive: (() => void) | null = null;

  constructor(
    public id: string,
    color: number,
    skin: number,
    hair: number,
    seat: V2,
    opts: { gamer?: boolean; mullet?: boolean; tucked?: boolean; necklace?: boolean; suit?: boolean; female?: boolean; eyes?: number; beard?: boolean; glasses?: boolean; fringe?: boolean; mustache?: number; stubble?: number } = {},
  ) {
    this.pos = { ...seat };
    const mat = (c: number, r = 0.75) => new THREE.MeshStandardMaterial({ color: c, roughness: r, metalness: 0 });
    const cloth = mat(color, 0.8);
    const pants = mat(opts.suit ? 0x1d1f22 : 0x2f3640, 0.85);
    const skinM = mat(skin, 0.6);
    const shoe = mat(0x1a1a1a, 0.5);
    const cap = (r: number, l: number, m: THREE.Material) => {
      const mesh = new THREE.Mesh(new THREE.CapsuleGeometry(r, l, 6, 12), m);
      mesh.castShadow = true;
      return mesh;
    };

    // Bassin et jambes (hanche → cuisse → genou → tibia)
    this.hips.position.y = 0.92;
    for (const side of [-1, 1]) {
      const hip = new THREE.Group();
      hip.position.set(side * 0.11, 0, 0);
      const thigh = cap(0.085, 0.32, pants);
      thigh.position.y = -0.21;
      hip.add(thigh);
      const knee = new THREE.Group();
      knee.position.y = -0.42;
      const shin = cap(0.075, 0.32, pants);
      shin.position.y = -0.2;
      knee.add(shin);
      const foot = new THREE.Mesh(new RoundedBoxGeometry(0.13, 0.08, 0.24, 2, 0.03), shoe);
      foot.position.set(0, -0.44, 0.05);
      foot.castShadow = true;
      knee.add(foot);
      hip.add(knee);
      this.hips.add(hip);
      this.legs.push({ hip, knee });
    }

    // Torse, bras, tête
    this.torso.position.y = 0.05;
    const chest = new THREE.Mesh(new RoundedBoxGeometry(opts.female ? 0.41 : 0.46, 0.56, opts.female ? 0.26 : 0.28, 3, 0.11), cloth);
    chest.position.y = 0.3;
    chest.castShadow = true;
    this.torso.add(chest);
    if (opts.suit) {
      const shirt = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.3, 0.02), mat(0xf5f5f5));
      shirt.position.set(0, 0.4, 0.145);
      this.torso.add(shirt);
    }
    for (const side of [-1, 1]) {
      const shoulder = new THREE.Group();
      shoulder.position.set(side * 0.29, 0.5, 0);
      const upper = cap(0.065, 0.24, cloth);
      upper.position.y = -0.16;
      shoulder.add(upper);
      const elbow = new THREE.Group();
      elbow.position.y = -0.32;
      const fore = cap(0.058, 0.22, cloth);
      fore.position.y = -0.14;
      elbow.add(fore);
      const hand = new THREE.Mesh(new THREE.SphereGeometry(0.06, 12, 10), skinM);
      hand.position.y = -0.3;
      elbow.add(hand);
      shoulder.add(elbow);
      this.torso.add(shoulder);
      this.arms.push({ shoulder, elbow });
    }
    {
      // Petite tasse blanche avec son anse, café visible dedans ; cachée tant qu'il n'est pas allé au café.
      const cup = new THREE.Group();
      const porcelain = new THREE.MeshStandardMaterial({ color: 0xf6f4ef, roughness: 0.35 });
      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.036, 0.085, 16), porcelain);
      const coffee = new THREE.Mesh(new THREE.CircleGeometry(0.036, 16), new THREE.MeshStandardMaterial({ color: 0x4a2c1a, roughness: 0.4 }));
      coffee.rotation.x = -Math.PI / 2;
      coffee.position.y = 0.036;
      const handle = new THREE.Mesh(new THREE.TorusGeometry(0.022, 0.007, 6, 12), porcelain);
      handle.position.set(0.048, 0, 0);
      cup.add(body, coffee, handle);
      cup.position.set(0, -0.35, 0.05);
      cup.visible = false;
      this.arms[1].elbow.add(cup);
      this.cup = cup;
    }
    if (opts.gamer) {
      // Vraie manette dans la main droite (la gauche la tient aussi), assez grande pour se voir de tous les côtés.
      const pad = new THREE.Group();
      const white = new THREE.MeshStandardMaterial({ color: 0xf2f2f0, roughness: 0.4 });
      const black = new THREE.MeshStandardMaterial({ color: 0x16171a, roughness: 0.5 });
      const blue = new THREE.MeshBasicMaterial({ color: 0x3d7bff });
      const body = new THREE.Mesh(new RoundedBoxGeometry(0.24, 0.05, 0.12, 2, 0.022), white);
      const touch = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.006, 0.05), black);
      touch.position.set(0, 0.028, -0.012);
      const light = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.004, 0.006), blue);
      light.position.set(0, 0.027, -0.058);
      pad.add(body, touch, light);
      for (const side of [-1, 1]) {
        const grip = new THREE.Mesh(new THREE.SphereGeometry(0.042, 12, 10), white);
        grip.scale.set(1, 0.75, 1.5);
        grip.position.set(side * 0.1, -0.01, 0.05);
        const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.018, 10), black);
        stick.position.set(side * 0.04, 0.032, 0.022);
        pad.add(grip, stick);
      }
      pad.castShadow = true;
      pad.visible = false;
      this.arms[1].elbow.add(pad);
      this.pad = pad;
    }
    this.head.position.y = 0.72;
    const neck = cap(0.05, 0.06, skinM);
    neck.position.y = -0.08;
    this.head.add(neck);
    const skull = new THREE.Mesh(new THREE.SphereGeometry(0.17, 24, 18), skinM);
    skull.position.y = 0.1;
    skull.castShadow = true;
    this.head.add(skull);
    const hairM = mat(hair, 0.9);
    const hairCap = new THREE.Mesh(new THREE.SphereGeometry(0.178, 24, 18, 0, Math.PI * 2, 0, Math.PI * 0.55), hairM);
    hairCap.position.y = 0.11;
    hairCap.rotation.x = -0.25;
    this.head.add(hairCap);
    if (opts.female) {
      // Cheveux longs jusqu'aux épaules, et une mèche de chaque côté du visage.
      const long = new THREE.Mesh(new RoundedBoxGeometry(0.36, 0.42, 0.16, 3, 0.07), hairM);
      long.position.set(0, -0.02, -0.1);
      long.castShadow = true;
      this.head.add(long);
      for (const side of opts.tucked ? [] : [-1, 1]) {
        const lock = new THREE.Mesh(new RoundedBoxGeometry(0.06, 0.3, 0.1, 2, 0.03), hairM);
        lock.position.set(side * 0.16, 0.0, 0.02);
        this.head.add(lock);
      }
    }
    if (opts.mullet) {
      // Mulet : court sur le dessus, long dans la nuque.
      const back = new THREE.Mesh(new RoundedBoxGeometry(0.28, 0.3, 0.11, 3, 0.05), hairM);
      back.position.set(0, -0.07, -0.13);
      back.rotation.x = 0.12;
      back.castShadow = true;
      const top = new THREE.Mesh(new RoundedBoxGeometry(0.22, 0.07, 0.2, 2, 0.035), hairM);
      top.position.set(0, 0.255, 0.02);
      top.rotation.x = -0.2;
      this.head.add(back, top);
    }
    // Visage : yeux (blanc, iris, pupille, reflet), sourcils, nez, oreilles, sourire.
    const browColor = new THREE.Color(hair).multiplyScalar(0.75).getHex();
    for (const side of [-1, 1]) {
      const white = new THREE.Mesh(new THREE.SphereGeometry(0.03, 14, 10), mat(0xfbfaf7, 0.35));
      white.scale.set(1, 1, 0.55);
      white.position.set(side * 0.062, 0.12, 0.142);
      const iris = new THREE.Mesh(new THREE.SphereGeometry(0.019, 12, 10), mat(opts.eyes ?? 0x4a3426, 0.25));
      iris.scale.set(1, 1, 0.5);
      iris.position.set(side * 0.062, 0.118, 0.155);
      const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.009, 8, 8), mat(0x0b0b0c, 0.2));
      pupil.position.set(side * 0.062, 0.118, 0.162);
      const shine = new THREE.Mesh(new THREE.SphereGeometry(0.004, 6, 6), new THREE.MeshBasicMaterial({ color: 0xffffff }));
      shine.position.set(side * 0.062 + 0.007, 0.126, 0.166);
      const brow = new THREE.Mesh(new RoundedBoxGeometry(0.062, 0.014, 0.02, 2, 0.006), mat(browColor, 0.9));
      brow.position.set(side * 0.064, 0.172, 0.152);
      brow.rotation.z = side * -0.12;
      const ear = new THREE.Mesh(new THREE.SphereGeometry(0.038, 12, 10), skinM);
      ear.scale.set(0.45, 1, 0.75);
      ear.position.set(side * 0.168, 0.1, 0);
      this.head.add(white, iris, pupil, shine, brow, ear);
      if (opts.female) {
        const blush = new THREE.Mesh(new THREE.CircleGeometry(0.022, 14), new THREE.MeshBasicMaterial({ color: 0xff8a8a, transparent: true, opacity: 0.28 }));
        blush.position.set(side * 0.095, 0.075, 0.152);
        blush.rotation.y = side * 0.5;
        this.head.add(blush);
      }
    }
    const nose = new THREE.Mesh(new THREE.SphereGeometry(0.024, 12, 10), mat(new THREE.Color(skin).multiplyScalar(0.94).getHex(), 0.6));
    nose.scale.set(0.9, 1.1, 0.9);
    nose.position.set(0, 0.088, 0.164);
    const smile = new THREE.Mesh(new THREE.TorusGeometry(0.032, 0.006, 6, 16, Math.PI), mat(0x8e3f3b, 0.5));
    smile.rotation.z = Math.PI;
    smile.position.set(0, 0.05, 0.158);
    this.head.add(nose, smile);
    if (opts.necklace) {
      // Fine chaîne dorée et petit médaillon sur le pull.
      const gold = new THREE.MeshStandardMaterial({ color: 0xd8b25a, roughness: 0.25, metalness: 0.9 });
      const chain = new THREE.Mesh(new THREE.TorusGeometry(0.1, 0.006, 6, 24, Math.PI), gold);
      chain.rotation.set(Math.PI / 2 + 0.35, 0, Math.PI);
      chain.position.set(0, 0.5, 0.1);
      const medal = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.006, 14), gold);
      medal.rotation.x = Math.PI / 2;
      medal.position.set(0, 0.41, 0.145);
      this.torso.add(chain, medal);
    }
    if (opts.fringe) {
      // Frange en bataille qui tombe sur le front.
      for (const [x, rz, w] of [
        [-0.07, 0.25, 0.14],
        [0.05, -0.15, 0.16],
        [0.13, -0.4, 0.08],
      ] as const) {
        const lock = new THREE.Mesh(new RoundedBoxGeometry(w, 0.07, 0.07, 2, 0.03), hairM);
        lock.position.set(x, 0.205, 0.14);
        lock.rotation.set(0.35, 0, rz);
        this.head.add(lock);
      }
    }
    if (opts.stubble) {
      // Barbe de quelques jours, à peine marquée.
      const stub = new THREE.Mesh(new RoundedBoxGeometry(0.28, 0.11, 0.1, 2, 0.045), new THREE.MeshStandardMaterial({ color: opts.stubble, roughness: 1, transparent: true, opacity: 0.45 }));
      stub.position.set(0, 0.0, 0.105);
      this.head.add(stub);
    }
    if (opts.mustache) {
      const stache = new THREE.Mesh(new RoundedBoxGeometry(0.13, 0.03, 0.035, 2, 0.012), mat(opts.mustache, 0.9));
      stache.position.set(0, 0.062, 0.163);
      this.head.add(stache);
    }
    if (opts.beard) {
      // Petite barbe courte et moustache.
      const beard = new THREE.Mesh(new RoundedBoxGeometry(0.27, 0.12, 0.1, 2, 0.045), hairM);
      beard.position.set(0, 0.0, 0.11);
      const stache = new THREE.Mesh(new RoundedBoxGeometry(0.12, 0.025, 0.03, 2, 0.01), hairM);
      stache.position.set(0, 0.065, 0.162);
      this.head.add(beard, stache);
    }
    if (opts.glasses) {
      const frame = mat(0x1b1b1d, 0.3);
      for (const side of [-1, 1]) {
        const lens = new THREE.Mesh(new THREE.TorusGeometry(0.038, 0.008, 6, 18), frame);
        lens.position.set(side * 0.062, 0.12, 0.168);
        this.head.add(lens);
        const arm = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.008, 0.16), frame);
        arm.position.set(side * 0.1, 0.12, 0.09);
        this.head.add(arm);
      }
      const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.008, 0.008), frame);
      bridge.position.set(0, 0.125, 0.17);
      this.head.add(bridge);
    }
    this.torso.add(this.head);
    this.hips.add(this.torso);
    this.body.add(this.hips);
    this.root.add(this.body);
    this.root.position.set(seat.x, 0, seat.z);

    this.root.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) this.pickables.push(o);
      o.userData.agent = id;
    });
  }

  get headWorld() {
    const v = new THREE.Vector3();
    this.head.getWorldPosition(v);
    return v.add(new THREE.Vector3(0, 0.55, 0));
  }

  /** Pose du squelette selon le geste en cours. */
  pose(t: number) {
    const [l, r] = this.legs;
    const [al, ar] = this.arms;
    let hipsY = 0.92;
    let lean = 0;
    const reset = () => {
      for (const g of [l.hip, r.hip, l.knee, r.knee, al.shoulder, ar.shoulder, al.elbow, ar.elbow]) g.rotation.set(0, 0, 0);
      this.head.rotation.set(0, 0, 0);
    };
    reset();
    // Allongé (le CEO dort dans son bureau) : tout le corps bascule à l'horizontale, sur le dos.
    if (this.mode === "sleep") {
      this.body.rotation.set(-Math.PI / 2, 0, 0);
      this.body.position.set(0, 0.6, 0.9);
      this.head.rotation.set(0, 0.35, 0);
      // Bras posés le long du corps, une main sur le ventre.
      al.shoulder.rotation.set(0, 0, 0.12);
      ar.shoulder.rotation.set(0.1, 0, -0.35);
      ar.elbow.rotation.set(-0.9, 0, 0);
      this.hips.position.y = 0.92;
      this.torso.rotation.x = 0;
      this.torso.scale.set(1, 1 + Math.sin(t * 0.9) * 0.02, 1);
      return;
    }
    this.body.rotation.set(0, 0, 0);
    this.body.position.set(0, 0, 0);
    if (this.mode === "walk" && this.tyrant) {
      // Pas militaire : jambes raides, buste droit, menton levé.
      const s = Math.sin(t * 7);
      l.hip.rotation.x = s * 0.38;
      r.hip.rotation.x = -s * 0.38;
      l.knee.rotation.x = Math.max(0, -s) * 0.25;
      r.knee.rotation.x = Math.max(0, s) * 0.25;
      this.head.rotation.x = -0.1;
    } else if (this.mode === "walk") {
      const s = Math.sin(t * 9);
      l.hip.rotation.x = s * 0.55;
      r.hip.rotation.x = -s * 0.55;
      l.knee.rotation.x = Math.max(0, -s) * 0.7;
      r.knee.rotation.x = Math.max(0, s) * 0.7;
      al.shoulder.rotation.x = -s * 0.45;
      ar.shoulder.rotation.x = s * 0.45;
      al.elbow.rotation.x = -0.3;
      ar.elbow.rotation.x = -0.3;
      hipsY = 0.92 + Math.abs(Math.cos(t * 9)) * 0.035;
    } else if (this.mode === "sit") {
      hipsY = 0.5;
      for (const leg of [l, r]) {
        leg.hip.rotation.x = -Math.PI / 2;
        leg.knee.rotation.x = Math.PI / 2;
      }
      const listening = this.attention && t < this.attention.until;
      const working = !listening && (this.status === "working" || this.status === "alert");
      // Bras vers le clavier ; frappe rapide quand il travaille.
      al.shoulder.rotation.x = -0.75;
      ar.shoulder.rotation.x = -0.75;
      al.elbow.rotation.x = -0.75;
      ar.elbow.rotation.x = -0.75;
      if (listening && this.attention) {
        // Tourne la tête vers celui qui vient lui parler.
        const want = Math.atan2(this.attention.x - this.pos.x, this.attention.z - this.pos.z) - this.yaw;
        this.head.rotation.y = Math.max(-1.1, Math.min(1.1, want));
        this.head.rotation.x = -0.08 + Math.sin(t * 3) * 0.03;
        lean = -0.08;
      } else if (working) {
        al.elbow.rotation.x += Math.sin(t * 17) * 0.09;
        ar.elbow.rotation.x += Math.sin(t * 17 + 1.7) * 0.09;
        this.head.rotation.x = 0.12 + Math.sin(t * 1.3) * 0.03;
        this.head.rotation.y = Math.sin(t * 0.7) * 0.12;
      } else if (this.status === "off") {
        al.shoulder.rotation.x = -0.2;
        ar.shoulder.rotation.x = -0.2;
        al.elbow.rotation.x = -0.4;
        ar.elbow.rotation.x = -0.4;
        this.head.rotation.x = 0.35;
        lean = 0.12;
      } else {
        this.head.rotation.y = Math.sin(t * 0.5) * 0.35;
        lean = -0.06;
      }
    } else if (this.mode === "eat") {
      // À table : assis, la main droite porte la fourchette à la bouche, de temps en temps il lève la tête.
      hipsY = 0.5;
      for (const leg of [l, r]) {
        leg.hip.rotation.x = -Math.PI / 2;
        leg.knee.rotation.x = Math.PI / 2;
      }
      const bite = Math.max(0, Math.sin(t * 1.4));
      al.shoulder.rotation.x = -0.7;
      al.elbow.rotation.x = -0.8;
      ar.shoulder.rotation.x = -0.7 - bite * 0.55;
      ar.elbow.rotation.x = -0.8 - bite * 1.1;
      ar.shoulder.rotation.z = bite * 0.25;
      this.head.rotation.x = 0.18 - bite * 0.12;
      this.head.rotation.y = Math.sin(t * 0.35) * 0.4 * (1 - bite);
      lean = 0.05;
    } else if (this.mode === "relax") {
      // Avachi dans le canapé, le téléphone à la main.
      hipsY = 0.46;
      for (const leg of [l, r]) {
        leg.hip.rotation.x = -1.3;
        leg.knee.rotation.x = 1.15;
      }
      ar.shoulder.rotation.x = -0.75;
      ar.elbow.rotation.x = -1.3;
      al.shoulder.rotation.x = -0.15;
      al.shoulder.rotation.z = -0.25;
      this.head.rotation.x = 0.3 + Math.sin(t * 0.4) * 0.05;
      lean = -0.28;
    } else if (this.mode === "kiss") {
      // Penchée vers lui, la tête inclinée, une main posée sur son épaule.
      lean = 0.42;
      this.head.rotation.set(0.15, 0, 0.28);
      ar.shoulder.rotation.set(-1.0, 0, 0.35);
      ar.elbow.rotation.set(-0.6, 0, 0);
      al.shoulder.rotation.z = -0.08;
    } else if (this.mode === "whip") {
      // Lève le bras, puis claque le fouet vers l'avant.
      const k = this.whipK;
      ar.shoulder.rotation.x = k < 0.45 ? -2.8 * (k / 0.45) : -2.8 + 2.2 * Math.min(1, (k - 0.45) / 0.12);
      ar.elbow.rotation.x = -0.3;
      this.head.rotation.x = 0.15;
      lean = k > 0.45 && k < 0.7 ? 0.12 : 0;
    } else if (this.mode === "talk") {
      al.shoulder.rotation.x = -0.3 + Math.sin(t * 3) * 0.25;
      al.elbow.rotation.x = -0.9;
      ar.shoulder.rotation.z = 0.08;
      this.head.rotation.x = Math.sin(t * 4) * 0.06;
      this.head.rotation.y = Math.sin(t * 1.1) * 0.15;
    } else {
      al.shoulder.rotation.z = -0.06;
      ar.shoulder.rotation.z = 0.06;
      this.head.rotation.y = Math.sin(t * 0.8) * 0.2;
    }
    if (this.tyrant && this.mode === "sit" && !this.studying) {
      // À son poste : bras croisés, il balaie la salle du regard.
      for (const [a, side] of [[al, 1], [ar, -1]] as const) {
        a.shoulder.rotation.set(-0.45, 0, side * 0.1);
        a.elbow.rotation.set(-1.55, side * 0.5, 0);
      }
      this.head.rotation.set(-0.05, Math.sin(t * 0.35) * 0.7, 0);
    }
    if (this.tyrant && this.mode !== "sit" && this.mode !== "eat") {
      // Mains jointes dans le dos (le bras droit tient le fouet quand il frappe).
      // Main gauche dans le dos ; la droite tient le fouet enroulé le long du corps.
      al.shoulder.rotation.set(0.45, 0, 0.32);
      al.elbow.rotation.set(0.95, 0, 0);
      if (this.mode !== "whip") {
        ar.shoulder.rotation.set(this.mode === "walk" ? Math.sin(t * 7) * 0.12 : 0.05, 0, -0.08);
        ar.elbow.rotation.set(-0.35, 0, 0);
      }
      if (this.mode !== "whip") this.head.rotation.y = this.mode === "walk" ? 0 : Math.sin(t * 0.6) * 0.5;
    }
    if (this.pad) {
      // Assis : il ne tape pas, il joue. Les deux mains devant lui tiennent la manette, pouces qui s'agitent,
      // et il se penche dans les virages.
      this.pad.visible = this.mode === "sit";
      if (this.mode === "sit") {
        al.shoulder.rotation.set(-0.4, 0, 0.3);
        al.elbow.rotation.set(-1.35 + Math.sin(t * 11) * 0.04, 0, 0);
        ar.shoulder.rotation.set(-0.4, 0, -0.3);
        ar.elbow.rotation.set(-1.35 + Math.sin(t * 13 + 1) * 0.04, 0, 0);
        // La manette reste à plat, face à lui, entre ses deux mains.
        this.pad.position.set(-0.13, -0.32, 0.04);
        this.pad.rotation.set(-(ar.shoulder.rotation.x + ar.elbow.rotation.x) - 0.5, 0, 0.3);
        this.head.rotation.set(0.12, 0, 0);
        this.torso.rotation.z = Math.sin(t * 0.9) * 0.09;
      } else this.torso.rotation.z = 0;
    }
    if (this.cup?.visible && this.mode !== "sit" && this.mode !== "eat" && this.mode !== "relax") {
      // Tasse à la main, avant-bras levé ; de temps en temps une gorgée.
      const sip = Math.pow(Math.max(0, Math.sin(t * 0.7)), 10);
      ar.shoulder.rotation.set(-0.7 - sip * 0.35, 0, 0.15);
      ar.elbow.rotation.set(-1.55 - sip * 0.5, 0, 0);
      this.cup.rotation.x = -(ar.shoulder.rotation.x + ar.elbow.rotation.x);
      if (sip > 0.3) this.head.rotation.x -= sip * 0.25;
    }
    if (this.joltK > 0) {
      hipsY += 0.14 * this.joltK * Math.abs(Math.sin(t * 30));
      this.head.rotation.x -= 0.35 * this.joltK;
      lean -= 0.18 * this.joltK;
    }
    this.hips.position.y = hipsY;
    this.torso.rotation.x = lean;
    const breathe = 1 + Math.sin(t * 2.2 + this.pos.x) * 0.012;
    this.torso.scale.set(1, breathe, 1);
  }
}

// ---------------------------------------------------------------------------
// Voitures : arrivée le matin, départ le soir
// ---------------------------------------------------------------------------

type CarStop = V2 & { slow?: boolean; reverse?: boolean };

class Car {
  group = new THREE.Group();
  wheels: THREE.Mesh[] = [];
  pos: V2;
  yaw: number;
  path: CarStop[] = [];
  onDone: (() => void) | null = null;

  constructor(color: number, pos: V2, yaw: number) {
    this.pos = { ...pos };
    this.yaw = yaw;
    const paint = new THREE.MeshStandardMaterial({ color, roughness: 0.35, metalness: 0.35 });
    const body = new THREE.Mesh(new RoundedBoxGeometry(1.6, 0.5, 3.4, 3, 0.18), paint);
    body.position.y = 0.48;
    body.castShadow = true;
    const cabin = new THREE.Mesh(new RoundedBoxGeometry(1.4, 0.46, 1.8, 3, 0.16), new THREE.MeshStandardMaterial({ color: 0x1c2733, roughness: 0.15, metalness: 0.5 }));
    cabin.position.set(0, 0.92, -0.15);
    cabin.castShadow = true;
    const roof = new THREE.Mesh(new RoundedBoxGeometry(1.36, 0.08, 1.5, 2, 0.04), paint);
    roof.position.set(0, 1.16, -0.2);
    this.group.add(body, cabin, roof);
    for (const sx of [-1, 1]) {
      const head = new THREE.Mesh(new RoundedBoxGeometry(0.34, 0.1, 0.04, 2, 0.02), new THREE.MeshBasicMaterial({ color: 0xfff6d8 }));
      head.position.set(sx * 0.52, 0.56, 1.7);
      const tail = new THREE.Mesh(new RoundedBoxGeometry(0.3, 0.08, 0.04, 2, 0.02), new THREE.MeshBasicMaterial({ color: 0xd8342c }));
      tail.position.set(sx * 0.55, 0.56, -1.7);
      this.group.add(head, tail);
      for (const sz of [-1, 1]) {
        const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.22, 18), new THREE.MeshStandardMaterial({ color: 0x18191b, roughness: 0.8 }));
        wheel.rotation.z = Math.PI / 2;
        wheel.position.set(sx * 0.78, 0.3, sz * 1.1);
        wheel.castShadow = true;
        this.group.add(wheel);
        this.wheels.push(wheel);
      }
    }
    this.place();
  }

  place() {
    this.group.position.set(this.pos.x, 0, this.pos.z);
    this.group.rotation.y = this.yaw;
  }

  /** Avance le long du trajet (vitesse de route, puis au pas pour se garer). */
  step(dt: number) {
    const target = this.path[0];
    if (!target) return;
    const dx = target.x - this.pos.x;
    const dz = target.z - this.pos.z;
    const dist = Math.hypot(dx, dz);
    const step = (target.slow ? 2.4 : 8) * dt;
    if (dist <= step) {
      this.pos = { x: target.x, z: target.z };
      this.path.shift();
      if (!this.path.length && this.onDone) {
        const cb = this.onDone;
        this.onDone = null;
        cb();
      }
    } else {
      this.pos = { x: this.pos.x + (dx / dist) * step, z: this.pos.z + (dz / dist) * step };
      const want = Math.atan2(dx, dz) + (target.reverse ? Math.PI : 0);
      let diff = want - this.yaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      this.yaw += diff * Math.min(1, dt * 4);
      for (const w of this.wheels) w.rotation.x += (step / 0.3) * (target.reverse ? -1 : 1);
    }
    this.place();
  }
}

// ---------------------------------------------------------------------------
// Décor
// ---------------------------------------------------------------------------

function box(w: number, h: number, d: number, color: number, r = 0.04, rough = 0.7) {
  const m = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 3, Math.min(r, w / 2, h / 2, d / 2)), new THREE.MeshStandardMaterial({ color, roughness: rough }));
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

/**
 * Voiture de sport garée devant l'entrée : coupé à moteur arrière, silhouette fastback, phares ronds sur les ailes,
 * bandeau de feux arrière sur toute la largeur, jantes à 5 branches, étriers rouges. Avant vers +x.
 */
export function sportsCar(env: THREE.Texture | null) {
  const g = new THREE.Group();
  const paint = new THREE.MeshPhysicalMaterial({ color: 0x9e0c14, roughness: 0.22, metalness: 0.45, clearcoat: 1, clearcoatRoughness: 0.06, envMap: env, envMapIntensity: 1.1 });
  const glass = new THREE.MeshPhysicalMaterial({ color: 0x0e1418, roughness: 0.05, metalness: 0.6, envMap: env, envMapIntensity: 1.4, transparent: true, opacity: 0.88, side: THREE.DoubleSide });
  const black = new THREE.MeshStandardMaterial({ color: 0x0c0d0f, roughness: 0.55 });
  const trim = new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.35, metalness: 0.4 });
  const chrome = new THREE.MeshStandardMaterial({ color: 0xd9dde2, roughness: 0.12, metalness: 1, envMap: env, envMapIntensity: 1.2 });
  const W = 1.72; // largeur aux portes
  const WR = 0.35; // rayon des roues (grandes jantes, pneus taille basse)
  const FX = 1.2; // essieu avant
  const RX = -1.22; // essieu arrière
  // Carrosserie : un profil latéral extrudé en une coque, puis sculptée sommet par sommet
  // (capot creusé entre les ailes, flancs qui rentrent vers le haut, nez et poupe resserrés), et lissée.
  const ss = (e0: number, e1: number, v: number) => {
    const t = Math.min(1, Math.max(0, (v - e0) / (e1 - e0)));
    return t * t * (3 - 2 * t);
  };
  const B = 0.08;
  const sculpt = (shape: THREE.Shape, depth: number, steps: number, fn: (x: number, y: number, z: number) => [number, number, number], mat: THREE.Material) => {
    let geo: THREE.BufferGeometry = new THREE.ExtrudeGeometry(shape, { depth, steps, bevelEnabled: true, bevelThickness: B, bevelSize: B, bevelSegments: 6, curveSegments: 40 });
    geo.translate(0, 0, -depth / 2);
    // Flancs découpés finement : la sculpture reste lisse (pas de grandes facettes).
    geo = new TessellateModifier(0.09, 8).modify(geo);
    geo.deleteAttribute("normal");
    geo.deleteAttribute("uv");
    geo = mergeVertices(geo, 1e-4);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const [nx, ny, nz] = fn(pos.getX(i), pos.getY(i), pos.getZ(i));
      pos.setXYZ(i, nx, ny, nz);
    }
    geo.computeVertexNormals();
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = true;
    m.receiveShadow = true;
    return m;
  };
  const body = new THREE.Shape();
  body.moveTo(-1.86, 0.2);
  body.quadraticCurveTo(-2.0, 0.24, -1.99, 0.46);
  body.quadraticCurveTo(-1.98, 0.7, -1.8, 0.77);
  body.quadraticCurveTo(-1.55, 0.86, -1.2, 0.85);
  body.quadraticCurveTo(-0.4, 0.82, 0.55, 0.81);
  body.quadraticCurveTo(1.15, 0.8, 1.62, 0.75);
  body.quadraticCurveTo(1.93, 0.69, 1.97, 0.45);
  body.quadraticCurveTo(1.98, 0.22, 1.82, 0.18);
  body.lineTo(FX + 0.42, 0.18);
  body.lineTo(FX + 0.42, WR);
  body.absarc(FX, WR, 0.42, 0, Math.PI, false);
  body.lineTo(FX - 0.42, 0.18);
  body.lineTo(RX + 0.44, 0.18);
  body.lineTo(RX + 0.44, WR);
  body.absarc(RX, WR, 0.44, 0, Math.PI, false);
  body.lineTo(RX - 0.44, 0.18);
  body.lineTo(-1.86, 0.2);
  const hw = W / 2;
  const bodyMesh = sculpt(body, W - 2 * B, 16, (x, y, z) => {
    const u = Math.min(1, Math.abs(z) / hw);
    // Vue de dessus : le nez et la poupe se resserrent.
    const plan = 1 - 0.14 * ss(1.3, 2.08, x) - 0.08 * ss(1.45, 2.08, -x);
    // Flancs qui rentrent au-dessus de la ceinture, bas de caisse rentré.
    const tumble = 1 - 0.1 * ss(0.55, 0.88, y) - 0.05 * (1 - ss(0.18, 0.34, y));
    // Capot creusé entre les deux ailes ; capot moteur légèrement creusé entre les hanches.
    const hood = 0.18 * ss(0.5, 0.95, x) * Math.pow(1 - u * u, 2) * ss(0.48, 0.72, y);
    const deck = 0.06 * ss(0.6, 1.1, -x) * Math.pow(1 - u * u, 2) * ss(0.6, 0.8, y);
    return [x, y - hood - deck, z * plan * tumble];
  }, paint);
  g.add(bodyMesh);
  // Pavillon fastback : rentre fortement vers le toit et se resserre vers l'arrière.
  const cabin = new THREE.Shape();
  cabin.moveTo(-1.74, 0.79);
  cabin.quadraticCurveTo(-1.1, 1.1, -0.55, 1.2);
  cabin.quadraticCurveTo(-0.15, 1.25, 0.1, 1.21);
  cabin.quadraticCurveTo(0.38, 1.1, 0.66, 0.8);
  cabin.lineTo(-1.74, 0.79);
  const CW = 1.22;
  const cabinTaper = (x: number, y: number) => (1 - 0.3 * ss(0.84, 1.24, y)) * (1 - 0.16 * ss(1.0, 1.75, -x));
  g.add(sculpt(cabin, CW - 2 * B, 8, (x, y, z) => [x, y, z * cabinTaper(x, y)], paint));
  // Vitres : pare-brise et lunette posés sur le pavillon, vitres latérales qui suivent sa pente.
  const pane = (ax: number, ay: number, bx: number, by: number, width: number) => {
    const len = Math.hypot(bx - ax, by - ay);
    const ang = Math.atan2(by - ay, bx - ax);
    const m = new THREE.Mesh(new RoundedBoxGeometry(len, 0.012, width, 2, 0.005), glass);
    const flip = Math.cos(ang) < 0 ? -1 : 1;
    m.position.set((ax + bx) / 2 - Math.sin(ang) * flip * (B + 0.006), (ay + by) / 2 + Math.cos(ang) * flip * (B + 0.006), 0);
    m.rotation.z = ang;
    g.add(m);
  };
  pane(0.6, 0.86, 0.16, 1.18, CW * 0.86);
  pane(-0.52, 1.2, -1.2, 1.01, CW * 0.6);
  const sideWin = new THREE.Shape();
  sideWin.moveTo(-1.12, 0.88);
  sideWin.quadraticCurveTo(-0.8, 1.08, -0.45, 1.15);
  sideWin.quadraticCurveTo(-0.05, 1.2, 0.13, 1.15);
  sideWin.quadraticCurveTo(0.33, 1.05, 0.5, 0.88);
  sideWin.lineTo(-1.12, 0.88);
  for (const sz of [-1, 1]) {
    const geo = new THREE.ShapeGeometry(sideWin, 24);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) pos.setZ(i, sz * ((CW / 2) * cabinTaper(pos.getX(i), pos.getY(i)) + 0.006));
    geo.computeVertexNormals();
    g.add(new THREE.Mesh(geo, glass));
    const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.24, 0.01), trim);
    const py = 1.01;
    pillar.position.set(-0.24, py, sz * ((CW / 2) * cabinTaper(-0.24, py) + 0.01));
    pillar.rotation.set(sz * 0.25, 0, -0.3);
    g.add(pillar);
  }
  // Phares ronds au sommet des ailes, avec anneau lumineux à 4 points.
  const lens = new THREE.MeshPhysicalMaterial({ color: 0xe8eef2, roughness: 0.05, metalness: 0.2, envMap: env, envMapIntensity: 1.5 });
  const drl = new THREE.MeshBasicMaterial({ color: 0xffffff });
  for (const sz of [-1, 1]) {
    const lamp = new THREE.Group();
    const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.125, 0.12, 36), paint);
    bowl.rotation.z = Math.PI / 2;
    const glassLamp = new THREE.Mesh(new THREE.SphereGeometry(0.118, 36, 16, 0, Math.PI * 2, 0, Math.PI / 2.4), lens);
    glassLamp.rotation.z = -Math.PI / 2;
    glassLamp.position.x = 0.04;
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.12, 0.008, 8, 40), chrome);
    ring.rotation.y = Math.PI / 2;
    ring.position.x = 0.06;
    lamp.add(bowl, glassLamp, ring);
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const dot = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.05, 0.02), drl);
      dot.position.set(0.12, Math.sin(a) * 0.065, Math.cos(a) * 0.065);
      dot.rotation.x = -a;
      lamp.add(dot);
    }
    lamp.position.set(1.8, 0.74, sz * 0.56);
    lamp.rotation.set(0, sz * -0.12, -0.55);
    g.add(lamp);
  }
  // Bandeau de feux arrière sur toute la largeur.
  const red = new THREE.MeshStandardMaterial({ color: 0x5a0608, emissive: 0xff1a1a, emissiveIntensity: 0.9, roughness: 0.2 });
  const bar = new THREE.Mesh(new RoundedBoxGeometry(0.03, 0.045, W * 0.84, 2, 0.012), red);
  bar.position.set(-2.06, 0.6, 0);
  g.add(bar);
  for (const sz of [-1, 1]) {
    const tl = new THREE.Mesh(new RoundedBoxGeometry(0.035, 0.07, 0.36, 2, 0.015), red);
    tl.position.set(-2.06, 0.56, sz * 0.52);
    g.add(tl);
  }
  // Grille moteur et petit becquet arrière.
  for (let i = 0; i < 7; i++) {
    const slat = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.012, 0.5), black);
    slat.position.set(-1.7 + i * 0.035, 0.87 + i * 0.002, 0);
    g.add(slat);
  }
  // Bouclier avant : prises d'air noires et plaque vierge ; bas de caisse noirs.
  for (const sz of [-1, 0, 1]) {
    const intake = new THREE.Mesh(new RoundedBoxGeometry(0.03, 0.09, sz ? 0.34 : 0.5, 2, 0.02), black);
    intake.position.set(2.05, 0.28, sz * 0.5);
    g.add(intake);
  }
  const plate = new THREE.Mesh(new THREE.BoxGeometry(0.01, 0.1, 0.42), new THREE.MeshStandardMaterial({ color: 0xf2f2ef, roughness: 0.5 }));
  plate.position.set(2.055, 0.4, 0);
  const plateR = plate.clone();
  plateR.position.set(-2.075, 0.4, 0);
  g.add(plate, plateR);
  for (const sz of [-1, 1]) {
    const sill = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.06, 0.04), black);
    sill.position.set(0, 0.2, sz * (W / 2 - 0.02));
    g.add(sill);
    // Rétroviseur, poignée de porte, ligne de porte.
    const mirror = new THREE.Mesh(new RoundedBoxGeometry(0.12, 0.08, 0.16, 2, 0.03), paint);
    mirror.position.set(0.48, 0.93, sz * (W / 2 + 0.02));
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.02, 0.14), black);
    arm.position.set(0.5, 0.9, sz * (W / 2 - 0.08));
    const handle = new THREE.Mesh(new RoundedBoxGeometry(0.16, 0.025, 0.02, 2, 0.008), chrome);
    handle.position.set(-0.35, 0.72, sz * (W / 2 + 0.002));
    const seam = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.5, 0.006), trim);
    seam.position.set(-0.62, 0.53, sz * (W / 2 + 0.001));
    const seam2 = seam.clone();
    seam2.position.x = 0.62;
    g.add(mirror, arm, handle, seam, seam2);
  }
  // Double sortie d'échappement au centre.
  for (const sz of [-1, 1]) {
    const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.12, 20), chrome);
    pipe.rotation.z = Math.PI / 2;
    pipe.position.set(-2.04, 0.24, sz * 0.09);
    g.add(pipe);
  }
  // Habitacle : deux baquets et le volant, visibles à travers les vitres.
  for (const sz of [-1, 1]) {
    const seat = new THREE.Mesh(new RoundedBoxGeometry(0.42, 0.5, 0.4, 2, 0.08), new THREE.MeshStandardMaterial({ color: 0x1a1210, roughness: 0.7 }));
    seat.position.set(-0.45, 0.75, sz * 0.3);
    seat.rotation.z = -0.25;
    g.add(seat);
  }
  const wheel = new THREE.Mesh(new THREE.TorusGeometry(0.15, 0.018, 10, 32), black);
  wheel.position.set(0.15, 0.86, -0.3);
  wheel.rotation.y = Math.PI / 2;
  wheel.rotateX(0.5);
  g.add(wheel);
  // Roues : pneus, jantes à 5 branches, disques et étriers rouges.
  const tyreMat = new THREE.MeshStandardMaterial({ color: 0x141416, roughness: 0.85 });
  const rimMat = new THREE.MeshStandardMaterial({ color: 0x9fa4aa, roughness: 0.22, metalness: 0.95, envMap: env, envMapIntensity: 1.2 });
  const caliper = new THREE.MeshStandardMaterial({ color: 0xc81e1e, roughness: 0.35, metalness: 0.2 });
  for (const [x, wide] of [[FX, 0.24], [RX, 0.3]] as const) {
    for (const sz of [-1, 1]) {
      const wg = new THREE.Group();
      const tyre = new THREE.Mesh(new THREE.TorusGeometry(WR - 0.065, 0.065, 16, 48), tyreMat);
      tyre.scale.z = wide / 0.15;
      const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.02, 32), new THREE.MeshStandardMaterial({ color: 0x55585c, roughness: 0.4, metalness: 0.8 }));
      disc.rotation.x = Math.PI / 2;
      disc.position.z = -sz * 0.03;
      const cal = new THREE.Mesh(new RoundedBoxGeometry(0.16, 0.08, 0.07, 2, 0.02), caliper);
      cal.position.set(0.12, 0.1, sz * 0.01);
      cal.rotation.z = -0.7;
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.05, 20), rimMat);
      hub.rotation.x = Math.PI / 2;
      hub.position.z = sz * 0.06;
      const lip = new THREE.Mesh(new THREE.TorusGeometry(WR - 0.11, 0.014, 8, 48), rimMat);
      lip.position.z = sz * 0.07;
      wg.add(tyre, disc, cal, hub, lip);
      for (let i = 0; i < 5; i++) {
        const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.2, 0.03), rimMat);
        const a = (i / 5) * Math.PI * 2;
        spoke.position.set(Math.sin(a) * 0.13, Math.cos(a) * 0.13, sz * 0.065);
        spoke.rotation.z = -a;
        wg.add(spoke);
      }
      wg.position.set(x, WR, sz * (W / 2 - 0.08 + (wide - 0.24) / 2));
      g.add(wg);
    }
  }
  return g;
}

/**
 * Horloge murale façon montre suisse Day-Date : boîtier et lunette cannelée en acier, cadran blanc, index et aiguilles
 * noirs (heures « Mercedes »), jour en toutes lettres à 12 h, date à 3 h, trotteuse qui balaie. Heure réelle de Zurich. Cadran face à +z.
 */
export function wallClock(env: THREE.Texture | null) {
  const g = new THREE.Group();
  // Acier poli (boîtier, lunette cannelée) ; index et aiguilles noirs sur cadran blanc.
  const gold = new THREE.MeshStandardMaterial({ color: 0xe6e8eb, roughness: 0.16, metalness: 1, envMap: env, envMapIntensity: 1.3 });
  const ink = new THREE.MeshStandardMaterial({ color: 0x111214, roughness: 0.3, metalness: 0.4, envMap: env, envMapIntensity: 0.6 });
  const R = 0.42;
  const caseM = new THREE.Mesh(new THREE.CylinderGeometry(R + 0.06, R + 0.07, 0.1, 64), gold);
  caseM.rotation.x = Math.PI / 2;
  g.add(caseM);
  // Lunette cannelée : 60 cannelures autour du cadran.
  for (let i = 0; i < 60; i++) {
    const a = (i / 60) * Math.PI * 2;
    const flute = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.05, 0.035), gold);
    flute.position.set(Math.sin(a) * (R + 0.03), Math.cos(a) * (R + 0.03), 0.06);
    flute.rotation.z = -a;
    g.add(flute);
  }
  // Cadran vert soleillé.
  const c = document.createElement("canvas");
  c.width = c.height = 512;
  const x = c.getContext("2d")!;
  x.fillStyle = "#f7f7f4";
  x.fillRect(0, 0, 512, 512);
  x.globalAlpha = 0.025;
  for (let i = 0; i < 180; i++) {
    x.strokeStyle = i % 2 ? "#ffffff" : "#000000";
    x.beginPath();
    x.moveTo(256, 256);
    const a = (i / 180) * Math.PI * 2;
    x.lineTo(256 + Math.cos(a) * 360, 256 + Math.sin(a) * 360);
    x.stroke();
  }
  x.globalAlpha = 1;
  // Minuterie fine.
  x.strokeStyle = "#1a1b1d";
  for (let i = 0; i < 60; i++) {
    const a = (i / 60) * Math.PI * 2;
    x.lineWidth = 2;
    x.beginPath();
    x.moveTo(256 + Math.sin(a) * 240, 256 - Math.cos(a) * 240);
    x.lineTo(256 + Math.sin(a) * 228, 256 - Math.cos(a) * 228);
    x.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const dial = new THREE.Mesh(new THREE.CircleGeometry(R, 64), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.5, metalness: 0, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.35 }));
  dial.position.z = 0.052;
  g.add(dial);
  // Index appliqués : bâtons noirs ; guichet du jour en toutes lettres à 12 h, de la date à 3 h (Day-Date).
  for (let h = 0; h < 12; h++) {
    if (h === 3 || h === 0) continue;
    const a = (h / 12) * Math.PI * 2;
    const r = R * 0.8;
    for (const off of h === 0 ? [-0.022, 0.022] : [0]) {
      const mark = new THREE.Mesh(new RoundedBoxGeometry(0.028, 0.085, 0.014, 2, 0.006), ink);
      mark.position.set(Math.sin(a) * r + Math.cos(a) * off, Math.cos(a) * r - Math.sin(a) * off, 0.06);
      mark.rotation.z = -a;
      g.add(mark);
    }
  }
  const dateC = document.createElement("canvas");
  dateC.width = 96;
  dateC.height = 72;
  const dx = dateC.getContext("2d")!;
  const dateTex = new THREE.CanvasTexture(dateC);
  dateTex.colorSpace = THREE.SRGBColorSpace;
  let shownDay = "";
  const paintDate = (day: string) => {
    if (day === shownDay) return;
    shownDay = day;
    dx.fillStyle = "#ffffff";
    dx.fillRect(0, 0, 96, 72);
    dx.fillStyle = "#111214";
    dx.font = "700 54px -apple-system, BlinkMacSystemFont, 'Helvetica Neue', sans-serif";
    dx.textAlign = "center";
    dx.textBaseline = "middle";
    dx.fillText(day, 48, 39);
    dateTex.needsUpdate = true;
  };
  const dateFrame = new THREE.Mesh(new RoundedBoxGeometry(0.11, 0.085, 0.012, 2, 0.006), gold);
  dateFrame.position.set(R * 0.72, 0, 0.058);
  const dateWin = new THREE.Mesh(new THREE.PlaneGeometry(0.09, 0.068), new THREE.MeshBasicMaterial({ map: dateTex, toneMapped: false }));
  dateWin.position.set(R * 0.72, 0, 0.0655);
  g.add(dateFrame, dateWin);
  const dayC = document.createElement("canvas");
  dayC.width = 384;
  dayC.height = 96;
  const dy = dayC.getContext("2d")!;
  const dayTex = new THREE.CanvasTexture(dayC);
  dayTex.colorSpace = THREE.SRGBColorSpace;
  let shownWeekday = "";
  const paintDay = (weekday: string) => {
    if (weekday === shownWeekday) return;
    shownWeekday = weekday;
    dy.fillStyle = "#ffffff";
    dy.fillRect(0, 0, 384, 96);
    dy.fillStyle = "#111214";
    dy.font = "700 58px -apple-system, BlinkMacSystemFont, 'Helvetica Neue', sans-serif";
    dy.textAlign = "center";
    dy.textBaseline = "middle";
    const w = dy.measureText(weekday).width;
    if (w > 360) dy.font = `700 ${Math.floor((58 * 360) / w)}px -apple-system, BlinkMacSystemFont, 'Helvetica Neue', sans-serif`;
    dy.fillText(weekday, 192, 52);
    dayTex.needsUpdate = true;
  };
  const dayFrame = new THREE.Mesh(new RoundedBoxGeometry(0.29, 0.085, 0.012, 2, 0.02), gold);
  dayFrame.position.set(0, R * 0.68, 0.058);
  const dayWin = new THREE.Mesh(new THREE.PlaneGeometry(0.27, 0.068), new THREE.MeshBasicMaterial({ map: dayTex, toneMapped: false }));
  dayWin.position.set(0, R * 0.68, 0.0655);
  g.add(dayFrame, dayWin);
  // Aiguilles (pivot au centre, pointent vers le haut à 0).
  const hand = (len: number, w: number, z: number, mercedes = false) => {
    const h = new THREE.Group();
    const shaft = new THREE.Mesh(new RoundedBoxGeometry(w, len, 0.008, 2, Math.min(w / 2.2, 0.006)), ink);
    shaft.position.y = len / 2 - 0.02;
    h.add(shaft);
    if (mercedes) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.038, 0.007, 8, 32), ink);
      ring.position.y = len * 0.7;
      const disc = new THREE.Mesh(new THREE.CircleGeometry(0.033, 24), new THREE.MeshStandardMaterial({ color: 0xf4f4f0, roughness: 0.4 }));
      disc.position.set(0, len * 0.7, 0.001);
      h.add(ring, disc);
    }
    h.position.z = z;
    g.add(h);
    return h;
  };
  const hourH = hand(R * 0.55, 0.026, 0.075, true);
  const minH = hand(R * 0.82, 0.02, 0.085);
  const secH = hand(R * 0.9, 0.008, 0.095);
  const lolli = new THREE.Mesh(new THREE.TorusGeometry(0.02, 0.005, 8, 24), ink);
  lolli.position.y = R * 0.62;
  secH.add(lolli);
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.03, 20), ink);
  cap.rotation.x = Math.PI / 2;
  cap.position.z = 0.1;
  g.add(cap);
  // Verre bombé.
  const crystal = new THREE.Mesh(new THREE.SphereGeometry(R * 1.6, 48, 12, 0, Math.PI * 2, 0, 0.27), new THREE.MeshPhysicalMaterial({ color: 0xffffff, transparent: true, opacity: 0.08, roughness: 0, envMap: env, envMapIntensity: 1 }));
  crystal.rotation.x = Math.PI / 2;
  crystal.position.z = 0.11 - R * 1.6;
  g.add(crystal);
  let lastSec = -1;
  let base = { h: 0, m: 0, s: 0 };
  const update = () => {
    const now = Date.now();
    const sec = Math.floor(now / 1000);
    if (sec !== lastSec) {
      lastSec = sec;
      const parts = Object.fromEntries(
        new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Zurich", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false })
          .formatToParts(new Date(now))
          .map((p) => [p.type, p.value]),
      );
      base = { h: Number(parts.hour) % 12, m: Number(parts.minute), s: Number(parts.second) };
      paintDate(parts.day);
      paintDay(new Intl.DateTimeFormat("fr-CH", { timeZone: "Europe/Zurich", weekday: "long" }).format(new Date(now)).toUpperCase());
    }
    const s = base.s + (now % 1000) / 1000;
    const m = base.m + s / 60;
    const h = base.h + m / 60;
    secH.rotation.z = -(s / 60) * Math.PI * 2;
    minH.rotation.z = -(m / 60) * Math.PI * 2;
    hourH.rotation.z = -(h / 12) * Math.PI * 2;
  };
  update();
  return { group: g, update };
}

/** Une ligne du tableau « À venir » (heure réellement programmée). */
export type UpcomingRow = { at: string; who: string; color: string; text: string };

/** Écran mural « À venir » : les prochaines tâches, l'heure à gauche, les plus proches en compte à rebours. */
function upcomingTexture(rows: UpcomingRow[], accent: string) {
  const c = document.createElement("canvas");
  c.width = 1024;
  c.height = 576;
  const x = c.getContext("2d")!;
  const g = x.createLinearGradient(0, 0, 1024, 576);
  g.addColorStop(0, "#111417");
  g.addColorStop(1, "#07090a");
  x.fillStyle = g;
  x.fillRect(0, 0, 1024, 576);
  const font = "-apple-system, BlinkMacSystemFont, 'SF Pro Display', 'Segoe UI', sans-serif";
  x.fillStyle = accent;
  x.beginPath();
  x.arc(58, 62, 9, 0, Math.PI * 2);
  x.fill();
  x.fillStyle = "#c9ced3";
  x.font = `700 30px ${font}`;
  x.fillText("À VENIR", 80, 73);
  const now = Date.now();
  const day = (d: number | Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Zurich" }).format(d);
  const today = day(now);
  if (!rows.length) {
    x.fillStyle = "#8b9196";
    x.font = `500 28px ${font}`;
    x.fillText("Rien de programmé pour l'instant.", 48, 160);
  }
  rows.slice(0, 6).forEach((r, i) => {
    const y = 112 + i * 76;
    x.fillStyle = i === 0 ? "rgba(255,255,255,0.09)" : "rgba(255,255,255,0.04)";
    x.beginPath();
    x.roundRect(36, y, 952, 64, 14);
    x.fill();
    const d = new Date(r.at);
    const time = new Intl.DateTimeFormat("fr-CH", { timeZone: "Europe/Zurich", weekday: day(d) === today ? undefined : "short", hour: "2-digit", minute: "2-digit" }).format(d);
    x.fillStyle = "#ffffff";
    x.font = `700 28px ${font}`;
    x.fillText(time, 56, y + 42);
    x.fillStyle = r.color;
    x.beginPath();
    x.arc(232, y + 32, 8, 0, Math.PI * 2);
    x.fill();
    x.fillStyle = "#ffffff";
    x.font = `600 26px ${font}`;
    x.fillText(r.who, 252, y + 41);
    const nameW = x.measureText(r.who).width;
    const left = d.getTime() - now;
    let right = 968;
    if (left < 3600_000) {
      const mins = Math.max(0, Math.round(left / 60_000));
      const label = left <= 0 ? "maintenant" : mins < 1 ? "dans < 1 min" : `dans ${mins} min`;
      x.font = `600 24px ${font}`;
      const w = x.measureText(label).width;
      x.fillStyle = i === 0 ? accent : "#8b9196";
      x.fillText(label, right - w, y + 41);
      right -= w + 24;
    }
    x.fillStyle = "#9aa0a6";
    x.font = `500 24px ${font}`;
    let text = r.text;
    const maxW = right - (268 + nameW);
    while (text.length > 4 && x.measureText(text).width > maxW) text = text.slice(0, -2);
    if (text !== r.text) text = text.trimEnd() + "…";
    x.fillText(text, 268 + nameW, y + 41);
  });
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function plant(x: number, z: number, scale = 1) {
  const g = new THREE.Group();
  const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.17, 0.42, 20), new THREE.MeshStandardMaterial({ color: 0xe9e4dc, roughness: 0.5 }));
  pot.position.y = 0.21;
  pot.castShadow = true;
  g.add(pot);
  const leaf = new THREE.MeshStandardMaterial({ color: 0x4f8a5b, roughness: 0.8, flatShading: true });
  for (let i = 0; i < 7; i++) {
    const s = new THREE.Mesh(new THREE.IcosahedronGeometry(0.22 + (i % 3) * 0.05, 0), leaf);
    s.position.set(Math.sin(i * 1.7) * 0.18, 0.62 + i * 0.09, Math.cos(i * 1.7) * 0.18);
    s.castShadow = true;
    g.add(s);
  }
  g.position.set(x, 0, z);
  g.scale.setScalar(scale);
  return g;
}

/** Console de salon blanche et noire posée debout sur le bureau d'Enzo, avec sa manette. */
function console5(x: number, z: number) {
  const g = new THREE.Group();
  const white = new THREE.MeshStandardMaterial({ color: 0xf4f4f2, roughness: 0.35 });
  const black = new THREE.MeshStandardMaterial({ color: 0x15161a, roughness: 0.45 });
  const top = 0.78;
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.08, 0.015, 20), black);
  base.position.y = top + 0.008;
  const core = new THREE.Mesh(new RoundedBoxGeometry(0.08, 0.36, 0.23, 2, 0.02), black);
  core.position.y = top + 0.2;
  core.castShadow = true;
  g.add(base, core);
  for (const sx of [-1, 1]) {
    // Coques blanches, un peu plus hautes et évasées vers le haut.
    const shell = new THREE.Mesh(new RoundedBoxGeometry(0.022, 0.4, 0.26, 2, 0.01), white);
    shell.position.set(sx * 0.05, top + 0.215, 0);
    shell.rotation.z = sx * 0.06;
    shell.castShadow = true;
    const light = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.3, 0.004), new THREE.MeshBasicMaterial({ color: 0x3d7bff }));
    light.position.set(sx * 0.038, top + 0.2, 0.116);
    g.add(shell, light);
  }

  g.position.set(x, 0, z);
  return g;
}

function chair(color: number) {
  const g = new THREE.Group();
  const seat = box(0.5, 0.08, 0.48, color, 0.03);
  seat.position.y = 0.46;
  const back = box(0.48, 0.55, 0.07, color, 0.03);
  back.position.set(0, 0.78, -0.22);
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.4, 8), new THREE.MeshStandardMaterial({ color: 0x777777, metalness: 0.6, roughness: 0.3 }));
  stem.position.y = 0.22;
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.26, 0.03, 20), stem.material);
  base.position.y = 0.03;
  g.add(seat, back, stem, base);
  return g;
}

/** Bureau avec écran ; renvoie le matériau de l'écran pour l'allumer. */
function desk(p: ReturnType<typeof palette>, wide = false) {
  const g = new THREE.Group();
  const w = wide ? 2.2 : 1.55;
  const top = box(w, 0.06, 0.8, p.deskTop, 0.02, 0.45);
  top.position.y = 0.75;
  g.add(top);
  for (const sx of [-1, 1]) {
    const leg = box(0.06, 0.72, 0.7, p.desk, 0.02);
    leg.position.set(sx * (w / 2 - 0.08), 0.36, 0);
    g.add(leg);
  }
  const frame = box(0.62, 0.38, 0.04, 0x1b1d20, 0.02, 0.3);
  frame.position.set(0, 1.08, -0.18);
  const screenMat = new THREE.MeshStandardMaterial({ color: 0x0f1113, emissive: 0x000000, emissiveIntensity: 1.4, roughness: 0.3 });
  // L'écran regarde la personne assise (vers -z) ; on voit son dos depuis la caméra.
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.56, 0.32), screenMat);
  screen.position.set(0, 1.08, -0.205);
  screen.rotation.y = Math.PI;
  // Dos du moniteur : plastique mat, avec un petit logo discret (pas d'image : l'écran regarde la personne).
  const back = box(0.5, 0.28, 0.02, 0x2a2c30, 0.01, 0.5);
  back.position.set(0, 1.08, -0.15);
  const stand = box(0.05, 0.2, 0.05, 0x1b1d20);
  stand.position.set(0, 0.86, -0.18);
  const keyboard = box(0.42, 0.02, 0.14, 0xdedad4, 0.01);
  keyboard.position.set(0, 0.79, -0.32 + 0.0);
  const mug = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.04, 0.1, 14), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4 }));
  mug.position.set(w / 2 - 0.25, 0.83, 0.1);
  const papers = box(0.24, 0.015, 0.32, 0xfafafa, 0.005);
  papers.position.set(-w / 2 + 0.3, 0.79, 0.12);
  papers.rotation.y = 0.2;
  g.add(frame, screen, back, stand, keyboard, mug, papers);
  return { group: g, screen: screenMat, pick: [frame, screen, back, keyboard] };
}

function bigScreenTexture(data: ScreenData, dark: boolean) {
  const c = document.createElement("canvas");
  c.width = 1280;
  c.height = 720;
  const x = c.getContext("2d")!;
  const grad = x.createLinearGradient(0, 0, 0, 720);
  grad.addColorStop(0, "#0d1012");
  grad.addColorStop(1, "#050607");
  x.fillStyle = grad;
  x.fillRect(0, 0, 1280, 720);
  const font = "-apple-system, BlinkMacSystemFont, 'SF Pro Display', 'Segoe UI', sans-serif";
  x.fillStyle = "#8b9196";
  x.font = `600 30px ${font}`;
  x.fillText((data.title ?? "Argent encaissé").toUpperCase(), 64, 84);
  x.fillStyle = "#9aa0a6";
  x.font = `500 32px ${font}`;
  x.fillText(data.allTimeLabel ?? "Encaissé depuis toujours", 64, 160);
  x.fillStyle = "#ffffff";
  x.font = `700 118px ${font}`;
  x.fillText(data.allTime, 60, 280);
  x.font = `500 34px ${font}`;
  x.fillStyle = "#9aa0a6";
  x.fillText(data.monthLabel ?? "Ce mois", 64, 350);
  x.fillStyle = "#3ddc70";
  x.font = `700 46px ${font}`;
  x.fillText(data.month, 64, 404);
  if (data.mrr) {
    x.fillStyle = "#9aa0a6";
    x.font = `500 34px ${font}`;
    x.fillText("MRR", 470, 350);
    x.fillStyle = "#ffffff";
    x.font = `700 46px ${font}`;
    x.fillText(data.mrr, 470, 404);
  }
  // Courbe cumulée
  if (data.spark.length > 1) {
    const max = Math.max(...data.spark);
    const min = Math.min(...data.spark);
    const span = max - min || 1;
    x.strokeStyle = "#3ddc70";
    x.lineWidth = 6;
    x.lineJoin = "round";
    x.shadowColor = "rgba(61,220,112,0.55)";
    x.shadowBlur = 22;
    x.beginPath();
    data.spark.forEach((v, i) => {
      const px = 780 + (i / (data.spark.length - 1)) * 440;
      const py = 400 - ((v - min) / span) * 230;
      if (i) x.lineTo(px, py);
      else x.moveTo(px, py);
    });
    x.stroke();
    x.shadowBlur = 0;
  }
  // KPI
  data.kpis.slice(0, 4).forEach((k, i) => {
    const px = 64 + i * 300;
    x.fillStyle = "rgba(255,255,255,0.06)";
    x.beginPath();
    x.roundRect(px, 470, 270, 180, 22);
    x.fill();
    x.fillStyle = "#9aa0a6";
    x.font = `500 26px ${font}`;
    x.fillText(k.label, px + 26, 520);
    x.fillStyle = "#ffffff";
    x.font = `700 64px ${font}`;
    x.fillText(k.value, px + 26, 610);
  });
  void dark;
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/** Taille de police qui fait tenir le texte dans la largeur donnée. */
function fitFont(x: CanvasRenderingContext2D, text: string, maxW: number, size: number, weight: number, font: string) {
  let s = size;
  x.font = `${weight} ${s}px ${font}`;
  while (s > 18 && x.measureText(text).width > maxW) {
    s -= 2;
    x.font = `${weight} ${s}px ${font}`;
  }
}

/** Tableau mural : titre, chiffres clés, barres (entonnoir) et courbe. */
function boardTexture(data: BoardData, accent: string) {
  const c = document.createElement("canvas");
  c.width = 1024;
  c.height = 576;
  const x = c.getContext("2d")!;
  const g = x.createLinearGradient(0, 0, 1024, 576);
  g.addColorStop(0, "#111417");
  g.addColorStop(1, "#07090a");
  x.fillStyle = g;
  x.fillRect(0, 0, 1024, 576);
  const font = "-apple-system, BlinkMacSystemFont, 'SF Pro Display', 'Segoe UI', sans-serif";
  x.fillStyle = accent;
  x.beginPath();
  x.arc(58, 62, 9, 0, Math.PI * 2);
  x.fill();
  x.fillStyle = "#c9ced3";
  x.font = `700 30px ${font}`;
  x.fillText(data.title.toUpperCase(), 80, 73);
  const hasSide = (data.bars && data.bars.length) || (data.spark && data.spark.length > 1);
  const colW = hasSide ? 230 : 460;
  data.kpis.slice(0, 4).forEach((k, i) => {
    const px = 48 + (i % 2) * colW;
    const py = 150 + Math.floor(i / 2) * 190;
    x.fillStyle = "#8b9196";
    x.font = `500 24px ${font}`;
    x.fillText(k.label, px, py);
    x.fillStyle = "#ffffff";
    fitFont(x, k.value, colW - 24, 62, 700, font);
    x.fillText(k.value, px, py + 70);
  });
  if (data.bars && data.bars.length) {
    const max = Math.max(1, ...data.bars.map((b) => b.value));
    data.bars.slice(0, 5).forEach((b, i) => {
      const py = 120 + i * 82;
      const w = Math.max(8, (b.value / max) * 420);
      x.fillStyle = "rgba(255,255,255,0.06)";
      x.beginPath();
      x.roundRect(540, py, 440, 52, 12);
      x.fill();
      x.fillStyle = i === data.bars!.length - 1 ? "#3ddc70" : accent;
      x.globalAlpha = 0.9 - i * 0.1;
      x.beginPath();
      x.roundRect(540, py, w, 52, 12);
      x.fill();
      x.globalAlpha = 1;
      x.fillStyle = "#ffffff";
      x.font = `600 24px ${font}`;
      x.fillText(`${b.label} · ${b.value.toLocaleString("fr-CH")}`, 556, py + 34);
    });
  } else if (data.spark && data.spark.length > 1) {
    const max = Math.max(...data.spark);
    const min = Math.min(...data.spark);
    const span = max - min || 1;
    x.strokeStyle = "#3ddc70";
    x.lineWidth = 6;
    x.lineJoin = "round";
    x.shadowColor = "rgba(61,220,112,0.55)";
    x.shadowBlur = 20;
    x.beginPath();
    data.spark.forEach((v, i) => {
      const px = 540 + (i / (data.spark!.length - 1)) * 440;
      const py = 480 - ((v - min) / span) * 330;
      if (i) x.lineTo(px, py);
      else x.moveTo(px, py);
    });
    x.stroke();
    x.shadowBlur = 0;
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/** Enseigne rétroéclairée derrière le CEO : logo et nom de l'entreprise. */
/** Fond d'écran des ordinateurs : l'outil interne de l'entreprise, à ses couleurs et avec son logo. */
function screenWallpaper(brand: Brand, wordmark: HTMLImageElement | null) {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 292;
  const x = c.getContext("2d")!;
  const bg = x.createLinearGradient(0, 0, 0, 292);
  bg.addColorStop(0, "#15161a");
  bg.addColorStop(1, "#0d0e10");
  x.fillStyle = bg;
  x.fillRect(0, 0, 512, 292);
  const glow = x.createRadialGradient(256, 150, 10, 256, 150, 260);
  glow.addColorStop(0, `${brand.color || "#e8542a"}66`);
  glow.addColorStop(1, "transparent");
  x.fillStyle = glow;
  x.fillRect(0, 0, 512, 292);
  if (wordmark) {
    const w = 300;
    const h = w / (wordmark.width / wordmark.height || 5);
    x.drawImage(wordmark, (512 - w) / 2, 140 - h / 2, w, h);
  } else {
    x.fillStyle = "#f4f1ea";
    x.font = "600 64px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
    x.textAlign = "center";
    x.textBaseline = "middle";
    x.fillText(brand.name.toUpperCase(), 256, 140);
  }
  // Barre d'application en bas, comme un vrai poste de travail.
  x.fillStyle = "rgba(255,255,255,0.08)";
  x.fillRect(0, 262, 512, 30);
  x.fillStyle = brand.color || "#e8542a";
  x.fillRect(16, 272, 10, 10);
  x.fillStyle = "rgba(255,255,255,0.5)";
  x.fillRect(34, 274, 60, 6);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Aperçu flou de ce que la personne a vraiment à l'écran (même mise en page que la fenêtre qui s'ouvre au clic) :
 * on n'y lit rien, mais on reconnaît l'application. Image fixe : aucune donnée n'est chargée pour ça.
 */
type AppKind = "maps" | "reader" | "outbox" | "inbox" | "planner" | "chat" | "ceo" | "image";
const APP_OF: Record<string, AppKind> = {
  chercheur: "maps",
  analyste: "reader",
  commercial: "outbox",
  fiduciaire: "outbox",
  courrier: "inbox",
  community: "planner",
  conseil_web: "chat",
  conseil_business: "image",
  ceo: "ceo",
};
function appPreview(kind: AppKind, accent: string, img: HTMLImageElement | null = null) {
  const W = 384;
  const H = 216;
  const src = document.createElement("canvas");
  src.width = W;
  src.height = H;
  const x = src.getContext("2d")!;
  const rect = (fill: string, rx: number, ry: number, rw: number, rh: number) => {
    x.fillStyle = fill;
    x.fillRect(rx, ry, rw, rh);
  };
  const lines = (lx: number, ly: number, n: number, w: number, gap = 9, fill = "#c9ccd1") => {
    for (let i = 0; i < n; i++) rect(fill, lx, ly + i * gap, w * (0.55 + ((i * 37) % 45) / 100), 4);
  };
  if (kind === "image" && img) {
    // Photo plein écran (la partie d'Enzo, ou SCIA quand Florian est à sa place).
    const k = Math.max(W / img.width, H / img.height);
    x.drawImage(img, (W - img.width * k) / 2, (H - img.height * k) / 2, img.width * k, img.height * k);
  } else {
    rect("#f6f6f4", 0, 0, W, H);
    // Barre de l'outil interne + filet aux couleurs de l'entreprise, comme dans la fenêtre.
    rect("#15161a", 0, 0, W, 18);
    rect(accent, 0, 18, W, 3);
    rect("#ffffff", 8, 6, 34, 6);
    rect("rgba(255,255,255,0.45)", 50, 6, 46, 6);
    const top = 21;
    if (kind === "maps") {
      rect("#ffffff", 0, top, 120, H - top);
      for (let i = 0; i < 6; i++) {
        rect("#e4e6e9", 8, top + 10 + i * 30, 104, 24);
        rect(i === 1 ? accent : "#9aa0a6", 14, top + 16 + i * 30, 50, 4);
        rect("#c9ccd1", 14, top + 25 + i * 30, 80, 3);
      }
      rect("#e7ecdf", 120, top, W - 120, H - top);
      x.strokeStyle = "#ffffff";
      x.lineWidth = 6;
      for (const [a, b, c, d] of [[120, 80, 384, 140], [200, 21, 250, 216], [300, 21, 330, 216], [120, 170, 384, 120]]) {
        x.beginPath();
        x.moveTo(a, b);
        x.lineTo(c, d);
        x.stroke();
      }
      rect("#cfe0f0", 330, 150, 54, 66);
      for (const [px, py] of [[180, 70], [240, 110], [280, 60], [210, 160], [330, 100], [260, 180]]) {
        x.fillStyle = "#d9433a";
        x.beginPath();
        x.arc(px, py, 6, 0, Math.PI * 2);
        x.fill();
      }
    } else if (kind === "reader") {
      rect("#e4e6e9", 0, top, W, H - top);
      rect("#ffffff", 40, top + 10, 220, H - top - 10);
      rect("#2a2c30", 40, top + 10, 220, 34);
      rect("#d8dadd", 52, top + 54, 196, 46);
      lines(52, top + 112, 9, 190);
      rect("#ffffff", 272, top + 10, 102, H - top - 20);
      rect(accent, 280, top + 20, 50, 5);
      lines(280, top + 34, 10, 86, 10);
    } else if (kind === "outbox" || kind === "inbox") {
      rect("#ffffff", 0, top, 150, H - top);
      for (let i = 0; i < 7; i++) {
        const y = top + 6 + i * 27;
        if (i === 0) rect("#eef0f3", 0, y - 3, 150, 26);
        if (kind === "inbox" && i % 3 === 0) {
          x.fillStyle = accent;
          x.beginPath();
          x.arc(10, y + 6, 3, 0, Math.PI * 2);
          x.fill();
        }
        rect("#3a3d42", 18, y + 3, 70, 4);
        rect("#c9ccd1", 18, y + 12, 112, 3);
      }
      rect("#e4e6e9", 150, top, 1, H - top);
      rect("#2a2c30", 166, top + 14, 160, 7);
      rect("#9aa0a6", 166, top + 28, 90, 4);
      lines(166, top + 48, 11, 190, 11);
      if (kind === "outbox") rect(accent, 300, H - 26, 70, 16);
    } else if (kind === "planner") {
      rect("#ffffff", 8, top + 8, W - 16, H - top - 16);
      for (let c = 0; c < 7; c++) {
        rect("#9aa0a6", 16 + c * 52, top + 14, 22, 4);
        for (let r = 0; r < 4; r++) {
          rect("#eef0f3", 14 + c * 52, top + 26 + r * 40, 48, 36);
          if ((c * 3 + r * 5) % 4 === 0) rect(["#d9669b", "#5b8def", accent, "#3fb59a"][(c + r) % 4], 16 + c * 52, top + 30 + r * 40, 44, 10);
        }
      }
    } else if (kind === "chat") {
      rect("#ffffff", 0, top, 110, H - top);
      for (let i = 0; i < 6; i++) {
        x.fillStyle = "#c9ccd1";
        x.beginPath();
        x.arc(18, top + 18 + i * 30, 9, 0, Math.PI * 2);
        x.fill();
        rect("#3a3d42", 32, top + 13 + i * 30, 50, 4);
        rect("#c9ccd1", 32, top + 21 + i * 30, 66, 3);
      }
      for (let i = 0; i < 6; i++) {
        const me = i % 2 === 1;
        const w = 70 + ((i * 53) % 90);
        x.fillStyle = me ? "#2f7cf6" : "#e4e6e9";
        x.beginPath();
        x.roundRect(me ? W - 12 - w : 122, top + 10 + i * 30, w, 20, 9);
        x.fill();
      }
    } else if (kind === "ceo") {
      for (let i = 0; i < 4; i++) {
        rect("#ffffff", 10 + i * 93, top + 10, 85, 46);
        rect("#9aa0a6", 18 + i * 93, top + 18, 40, 4);
        rect("#1b1d20", 18 + i * 93, top + 30, 52, 12);
      }
      rect("#ffffff", 10, top + 64, 240, H - top - 74);
      x.strokeStyle = accent;
      x.lineWidth = 3;
      x.beginPath();
      for (let i = 0; i <= 20; i++) x.lineTo(20 + i * 11, top + 170 - i * 4 - Math.sin(i * 1.3) * 10);
      x.stroke();
      rect("#ffffff", 258, top + 64, 116, H - top - 74);
      lines(266, top + 74, 10, 98, 11);
    }
  }
  // Flou : à cette distance on devine l'application, on ne lit rien.
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const out = c.getContext("2d")!;
  out.filter = "blur(2px)";
  out.drawImage(src, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function brandTexture(brand: Brand, logo: HTMLImageElement | null, wordmark: HTMLImageElement | null = null) {
  const c = document.createElement("canvas");
  c.width = 1024;
  c.height = 512;
  const x = c.getContext("2d")!;
  x.clearRect(0, 0, 1024, 512);
  const font = "-apple-system, BlinkMacSystemFont, 'SF Pro Display', 'Segoe UI', sans-serif";
  x.shadowColor = brand.color;
  x.shadowBlur = 40;
  if (wordmark) {
    // Le vrai logo de l'entreprise, centré, avec un halo de sa couleur.
    const w = 940;
    const h = w / (wordmark.width / wordmark.height || 5);
    x.drawImage(wordmark, (1024 - w) / 2, 256 - h / 2, w, h);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }
  const text = brand.name.toUpperCase().split("").join(" ");
  const logoH = logo ? 200 : 0;
  const logoW = logo ? logoH * (logo.width / logo.height || 1) : 0;
  const gap = logo ? 48 : 0;
  fitFont(x, text, 980 - logoW - gap, 128, 800, font);
  const textW = x.measureText(text).width;
  const start = (1024 - (logoW + gap + textW)) / 2;
  if (logo) x.drawImage(logo, start, 256 - logoH / 2, logoW, logoH);
  x.fillStyle = "#ffffff";
  x.textAlign = "left";
  x.textBaseline = "middle";
  x.fillText(text, start + logoW + gap, 262);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// ---------------------------------------------------------------------------
// Moteur
// ---------------------------------------------------------------------------

export type OfficeEngine = {
  setAgents: (agents: EngineAgent[]) => void;
  /** Plein écran : la caméra recule pour montrer tout le bureau d'un coup. */
  setRoomy: (roomy: boolean) => void;
  /** Rapproche (facteur < 1) ou éloigne (> 1) la caméra. */
  zoom: (factor: number) => void;
  /** Revient à la vue d'ensemble. */
  recenter: (roomy: boolean) => void;
  setScreen: (data: ScreenData) => void;
  setBoards: (boards: BoardData[]) => void;
  /** Tableau « À venir » accroché au mur de droite. */
  setUpcoming: (rows: UpcomingRow[]) => void;
  /** Zoom sur un tableau (null = vue d'ensemble). */
  focus: (id: string | null) => void;
  setDark: (dark: boolean) => void;
  /** Un agent va porter son travail à un autre (ou au CEO), puis revient à son poste. */
  handoff: (from: string, to: string, text?: string) => void;
  onLabels: (cb: (labels: LabelPos[]) => void) => void;
  onPick: (cb: (pick: Pick) => void) => void;
  onChat: (cb: (id: string, text: string | null) => void) => void;
  dispose: () => void;
};

export function createOffice(
  container: HTMLElement,
  init: { agents: EngineAgent[]; screen: ScreenData; dark: boolean; boards: BoardData[]; brand: Brand; upcoming?: UpcomingRow[]; /** « ceo » : vue rapprochée du bureau du CEO, sans contrôle (aperçu). */ view?: "full" | "ceo" },
): OfficeEngine {
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let dark = init.dark;
  let p = palette(dark);

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  container.appendChild(renderer.domElement);
  renderer.domElement.style.display = "block";
  renderer.domElement.style.touchAction = "pan-y";

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 200);
  camera.position.set(6.2, 9.4, 12.4);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(-0.8, 0.9, -2.4);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  // Se déplacer dans le bureau : deux doigts (ou clic droit) pour glisser, pincer (ou molette en plein écran) pour zoomer.
  controls.enablePan = true;
  controls.screenSpacePanning = false;
  controls.panSpeed = 0.9;
  controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
  controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
  controls.minDistance = 6;
  controls.maxDistance = 24;
  // Tour complet du bureau : les murs côté caméra s'abaissent pour qu'on voie toujours dedans.
  controls.minPolarAngle = 0.3;
  controls.maxPolarAngle = 1.25;
  controls.autoRotate = !reduced;
  controls.autoRotateSpeed = 0.18;
  controls.enableZoom = false;
  let autoDir = 1;
  const preview = init.view === "ceo";
  if (preview) {
    camera.position.set(-4.4, 2.7, -1.2);
    controls.target.set(-7.1, 1.15, -5.1);
    controls.enabled = false;
    controls.autoRotate = false;
    camera.lookAt(controls.target);
  }

  // Lumières
  const hemi = new THREE.HemisphereLight(0xffffff, 0xb9a58c, p.hemi);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff3e0, p.sun);
  sun.position.set(-8, 16, 10);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -14;
  sun.shadow.camera.right = 14;
  sun.shadow.camera.top = 16;
  sun.shadow.camera.bottom = -14;
  sun.shadow.bias = -0.0004;
  sun.shadow.radius = 4;
  scene.add(sun);
  const lamps: THREE.PointLight[] = [];
  for (const [x, z] of [
    [-6.8, -4.3],
    [1.5, -3.6],
    [3, 1],
    [8, -3.5],
    [-6, 1.6],
  ]) {
    const l = new THREE.PointLight(0xffd7a8, p.lamp, 9, 1.6);
    l.position.set(x, 3.4, z);
    scene.add(l);
    lamps.push(l);
  }

  // Sol, murs, vitres
  const world = new THREE.Group();
  scene.add(world);
  const decor: { mat: THREE.MeshStandardMaterial; key: keyof ReturnType<typeof palette> }[] = [];
  const themed = (key: keyof ReturnType<typeof palette>, rough = 0.85) => {
    const mat = new THREE.MeshStandardMaterial({ color: p[key] as number, roughness: rough });
    decor.push({ mat, key });
    return mat;
  };
  const floor = new THREE.Mesh(new RoundedBoxGeometry(20.4, 0.3, 11.9, 4, 0.12), themed("floor", 0.7));
  floor.position.set(0, -0.15, -1.25);
  floor.receiveShadow = true;
  world.add(floor);

  // Dehors : sol ; derrière le bâtiment, un petit parking de 3 places et la route d'accès.
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(90, 60), themed("ground", 0.95));
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(0, -0.012, -4);
  ground.receiveShadow = true;
  world.add(ground);
  const lot = new THREE.Mesh(new THREE.PlaneGeometry(9.5, 4.2), themed("asphalt", 0.9));
  lot.rotation.x = -Math.PI / 2;
  lot.position.set(1.4, -0.008, PARK_Z);
  const road = new THREE.Mesh(new THREE.PlaneGeometry(90, 3.4), themed("road", 0.9));
  road.rotation.x = -Math.PI / 2;
  road.position.set(0, -0.006, (LANE_IN + LANE_OUT) / 2);
  const path = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 1.3), themed("asphalt", 0.9));
  path.rotation.x = -Math.PI / 2;
  path.position.set(DOOR.x, -0.007, -7.95);
  world.add(lot, road, path);
  const paint = new THREE.MeshBasicMaterial({ color: 0xf4f1ea, transparent: true, opacity: 0.8 });
  for (const x of CAR_SPOTS) {
    for (const sx of [-1, 1]) {
      const line = new THREE.Mesh(new THREE.PlaneGeometry(0.06, 3.6), paint);
      line.rotation.x = -Math.PI / 2;
      line.position.set(x + sx * 1.15, -0.004, PARK_Z);
      world.add(line);
    }
  }
  // Paillasson de l'entrée, côté intérieur
  const mat = new THREE.Mesh(new RoundedBoxGeometry(1.3, 0.02, 0.8, 2, 0.01), new THREE.MeshStandardMaterial({ color: 0x2c2a28, roughness: 1 }));
  mat.position.set(DOOR.x, 0.012, -6.55);
  world.add(mat);
  // Lames de parquet
  for (let i = -10; i <= 10; i += 0.8) {
    const line = new THREE.Mesh(new THREE.PlaneGeometry(0.012, 11.7), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.06 }));
    line.rotation.x = -Math.PI / 2;
    line.position.set(i, 0.002, -1.25);
    world.add(line);
  }
  const ceoRug = new THREE.Mesh(new RoundedBoxGeometry(5.4, 0.02, 4.4, 2, 0.01), themed("rug", 0.95));
  ceoRug.position.set(-7.1, 0.01, -4.6);
  ceoRug.receiveShadow = true;
  world.add(ceoRug);
  // Mur du fond, percé de la porte d'entrée principale (montants et linteau).
  const doorL = DOOR.x - DOOR.w / 2;
  const doorR = DOOR.x + DOOR.w / 2;
  const wallBackL = new THREE.Mesh(new RoundedBoxGeometry(doorL + 10.2, 3.6, 0.3, 2, 0.06), themed("wall", 0.95));
  wallBackL.position.set((doorL - 10.2) / 2, 1.8, -7.15);
  const wallBackR = new THREE.Mesh(new RoundedBoxGeometry(10.2 - doorR, 3.6, 0.3, 2, 0.06), themed("wall", 0.95));
  wallBackR.position.set((doorR + 10.2) / 2, 1.8, -7.15);
  const lintel = new THREE.Mesh(new RoundedBoxGeometry(DOOR.w, 1.2, 0.3, 2, 0.04), themed("wall", 0.95));
  lintel.position.set(DOOR.x, 3.0, -7.15);
  for (const w of [wallBackL, wallBackR, lintel]) {
    w.receiveShadow = true;
    world.add(w);
  }
  const doorFrameMat = new THREE.MeshStandardMaterial({ color: 0x2a2c30, roughness: 0.5, metalness: 0.4 });
  for (const x of [doorL, doorR]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.08, 2.4, 0.34), doorFrameMat);
    post.position.set(x, 1.2, -7.15);
    world.add(post);
  }
  const head = new THREE.Mesh(new THREE.BoxGeometry(DOOR.w + 0.08, 0.08, 0.34), doorFrameMat);
  head.position.set(DOOR.x, 2.4, -7.15);
  world.add(head);
  // Petite enseigne lumineuse « Entrée » au-dessus de la porte
  const signCanvas = document.createElement("canvas");
  signCanvas.width = 256;
  signCanvas.height = 64;
  const sc = signCanvas.getContext("2d")!;
  sc.fillStyle = "#1d1f22";
  sc.fillRect(0, 0, 256, 64);
  sc.fillStyle = "#f4f1ea";
  sc.font = "600 30px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
  sc.textAlign = "center";
  sc.textBaseline = "middle";
  sc.fillText("ENTRÉE", 128, 34);
  const signTex = new THREE.CanvasTexture(signCanvas);
  signTex.colorSpace = THREE.SRGBColorSpace;
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.22), new THREE.MeshBasicMaterial({ map: signTex, toneMapped: false }));
  sign.position.set(DOOR.x, 2.62, -6.98);
  world.add(sign);
  const wallLeft = new THREE.Mesh(new RoundedBoxGeometry(0.3, 3.6, 11.9, 2, 0.06), themed("wall", 0.95));
  wallLeft.position.set(-10.15, 1.8, -1.25);
  wallLeft.receiveShadow = true;
  world.add(wallLeft);
  // Mur de droite : le bureau est fermé sur trois côtés (en U), ouvert vers la caméra.
  const wallRight = new THREE.Mesh(new RoundedBoxGeometry(0.3, 3.6, 11.9, 2, 0.06), themed("wall", 0.95));
  wallRight.position.set(10.15, 1.8, -1.25);
  wallRight.receiveShadow = true;
  world.add(wallRight);
  // Mur avant : il ferme le bureau ; vu de devant (la vue habituelle), il reste abaissé à hauteur de plinthe.
  const wallFront = new THREE.Mesh(new RoundedBoxGeometry(20.6, 3.6, 0.3, 2, 0.06), themed("wall", 0.95));
  wallFront.position.set(0, 1.8, 4.85);
  wallFront.receiveShadow = true;
  world.add(wallFront);
  // Reflets des métaux (voiture, horloge) : environnement de studio, sans toucher à l'éclairage du reste.
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  pmrem.dispose();
  // Tableaux de statistiques aux murs (cliquables : zoom)
  const accent = init.brand.color || "#5b8def";
  type Board = { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; tex: THREE.CanvasTexture; normal: THREE.Vector3 };
  const boards = new Map<string, Board>();
  const BOARD_SPOTS: Record<string, { pos: [number, number, number]; rotY: number; w: number }> = {
    prospection: { pos: [0.1, 2.05, -6.96], rotY: 0, w: 3.1 },
    reseaux: { pos: [3.7, 2.05, -6.96], rotY: 0, w: 3.1 },
    web: { pos: [7.3, 2.15, -6.96], rotY: 0, w: 3.1 },
  };
  for (const [id, spot] of Object.entries(BOARD_SPOTS)) {
    const h = (spot.w * 9) / 16;
    const frame = box(spot.w + 0.16, h + 0.16, 0.08, 0x111214, 0.04, 0.3);
    frame.position.set(spot.pos[0] - (spot.rotY ? 0.05 : 0), spot.pos[1], spot.pos[2] - (spot.rotY ? 0 : 0.05));
    frame.rotation.y = spot.rotY;
    world.add(frame);
    const data = init.boards.find((b) => b.id === id) ?? { id, title: id, kpis: [] };
    const tex = boardTexture(data, accent);
    const mat = new THREE.MeshBasicMaterial({ map: tex, toneMapped: false });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(spot.w, h), mat);
    mesh.position.set(...spot.pos);
    mesh.rotation.y = spot.rotY;
    mesh.userData.board = id;
    world.add(mesh);
    const normal = new THREE.Vector3(0, 0, 1).applyAxisAngle(new THREE.Vector3(0, 1, 0), spot.rotY);
    boards.set(id, { mesh, mat, tex, normal });
  }
  // Bureau du CEO : paroi vitrée avec porte
  const glassMat = new THREE.MeshPhysicalMaterial({ color: p.glass, transparent: true, opacity: 0.16, roughness: 0.05, metalness: 0, transmission: 0 });
  const frameMat = new THREE.MeshStandardMaterial({ color: 0x9aa0a6, roughness: 0.4, metalness: 0.6 });
  const glassA = new THREE.Mesh(new THREE.BoxGeometry(0.04, 2.6, 5), glassMat);
  glassA.position.set(-4, 1.3, -4.6);
  const glassB1 = new THREE.Mesh(new THREE.BoxGeometry(4.2, 2.6, 0.04), glassMat);
  glassB1.position.set(-8, 1.3, -2.1);
  const glassB2 = new THREE.Mesh(new THREE.BoxGeometry(0.6, 2.6, 0.04), glassMat);
  glassB2.position.set(-4.3, 1.3, -2.1);
  world.add(glassA, glassB1, glassB2);
  // Bureau des conseillers : paroi vitrée côté couloir et côté open space, porte à droite
  const advBack = new THREE.Mesh(new THREE.BoxGeometry(6, 2.6, 0.04), glassMat);
  advBack.position.set(-7, 1.3, -1.0);
  const advSide1 = new THREE.Mesh(new THREE.BoxGeometry(0.04, 2.6, 0.85), glassMat);
  advSide1.position.set(-4, 1.3, -0.575);
  const advSide2 = new THREE.Mesh(new THREE.BoxGeometry(0.04, 2.6, 3.85), glassMat);
  advSide2.position.set(-4, 1.3, 2.675);
  world.add(advBack, advSide1, advSide2);
  const advRug = new THREE.Mesh(new RoundedBoxGeometry(5.4, 0.02, 4.6, 2, 0.01), new THREE.MeshStandardMaterial({ color: dark ? 0x34302c : 0xe9e1d4, roughness: 0.95 }));
  advRug.position.set(-7, 0.012, 2.0);
  advRug.receiveShadow = true;
  world.add(advRug);
  for (const [x, z, w, d] of [
    [-4, -4.6, 0.06, 5],
    [-8, -2.1, 4.2, 0.06],
    [-4.3, -2.1, 0.6, 0.06],
    [-7, -1.0, 6, 0.06],
    [-4, -0.575, 0.06, 0.85],
    [-4, 2.675, 0.06, 3.85],
  ]) {
    const top = new THREE.Mesh(new THREE.BoxGeometry(w, 0.035, d), frameMat);
    top.position.set(x, 2.6, z);
    world.add(top);
  }

  // Derrière le CEO : mur à lattes en bois et enseigne rétroéclairée de l'entreprise
  const slats = new THREE.Group();
  for (let i = 0; i < 26; i++) {
    const slat = box(0.12, 3.3, 0.06, dark ? 0x5a4634 : 0xb08a62, 0.02, 0.6);
    slat.position.set(-9.85 + i * 0.22, 1.75, -6.94);
    slats.add(slat);
  }
  world.add(slats);
  let brandTex = brandTexture(init.brand, null);
  const brandMat = new THREE.MeshBasicMaterial({ map: brandTex, transparent: true, toneMapped: false });
  const brandSign = new THREE.Mesh(new THREE.PlaneGeometry(4.8, 2.4), brandMat);
  brandSign.position.set(-7.05, 2.15, -6.86);
  world.add(brandSign);
  const brandGlow = new THREE.PointLight(new THREE.Color(init.brand.color || "#ffffff"), 1.4, 5, 2);
  brandGlow.position.set(-7.05, 2.2, -6.3);
  scene.add(brandGlow);
  // Fond d'écran des ordinateurs aux couleurs de l'entreprise (logo ajouté dès qu'il est chargé).
  let wallTex = screenWallpaper(init.brand, null);
  // Chaque poste a son application (aperçu flou) ; en pause de midi, l'écran de veille ; éteint sinon.
  const accentColor = init.brand.color || "#e8542a";
  const appTex = new Map<string, THREE.CanvasTexture>();
  const photo: { game: HTMLImageElement | null; scia: HTMLImageElement | null } = { game: null, scia: null };
  const screenLook = new Map<string, "app" | "wall">();
  const paintScreen = (id: string) => {
    const m = deskScreens.get(id);
    if (!m) return;
    let tex: THREE.Texture = wallTex;
    if (screenLook.get(id) !== "wall") {
      const lesson = id === "conseil_business" && sciaLesson();
      const key = lesson ? "scia" : id;
      if (!appTex.has(key)) appTex.set(key, appPreview(APP_OF[id] ?? "reader", accentColor, lesson ? photo.scia : id === "conseil_business" ? photo.game : null));
      tex = appTex.get(key)!;
    }
    m.color.setHex(0x000000);
    if (m.emissiveMap === tex) return;
    m.map = tex;
    m.emissiveMap = tex;
    m.needsUpdate = true;
  };
  const applyWall = () => {
    for (const id of deskScreens.keys()) paintScreen(id);
  };
  for (const [key, url] of [["game", "/office/enzo-game.jpg"], ["scia", "/office/florian-scia.jpg"]] as const) {
    const img = new Image();
    img.onload = () => {
      photo[key] = img;
      const texKey = key === "scia" ? "scia" : "conseil_business";
      appTex.get(texKey)?.dispose();
      appTex.delete(texKey);
      paintScreen("conseil_business");
    };
    img.src = url;
  }
  if (init.brand.wordmarkUrl) {
    const img = new Image();
    img.onload = () => {
      brandTex.dispose();
      brandTex = brandTexture(init.brand, null, img);
      brandMat.map = brandTex;
      brandMat.needsUpdate = true;
      wallTex.dispose();
      wallTex = screenWallpaper(init.brand, img);
      applyWall();
    };
    img.src = init.brand.wordmarkUrl;
  } else if (init.brand.logoUrl) {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      brandTex.dispose();
      brandTex = brandTexture(init.brand, img);
      brandMat.map = brandTex;
      brandMat.needsUpdate = true;
    };
    img.src = init.brand.logoUrl;
  }

  // L'argent encaissé : grand écran sur le mur de gauche de l'open space
  let screenTex = bigScreenTexture(init.screen, dark);
  const screenMat = new THREE.MeshBasicMaterial({ map: screenTex, toneMapped: false });
  const bigScreen = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 2.025), screenMat);
  bigScreen.position.set(-9.95, 2.0, 1.0);
  bigScreen.rotation.y = Math.PI / 2;
  bigScreen.userData.board = "perf";
  const bezel = box(0.08, 2.19, 3.76, 0x111214, 0.04, 0.3);
  bezel.position.set(-10.0, 2.0, 1.0);
  world.add(bezel, bigScreen);
  boards.set("perf", { mesh: bigScreen, mat: screenMat, tex: screenTex, normal: new THREE.Vector3(1, 0, 0) });
  const screenGlow = new THREE.PointLight(0x7fe6a5, 0.5, 5, 2);
  screenGlow.position.set(-9.2, 1.9, 1.0);
  scene.add(screenGlow);

  // Mobilier
  const ceoDesk = desk(p, true);
  ceoDesk.group.position.set(CEO.desk.x, 0, CEO.desk.z);
  world.add(ceoDesk.group);
  // Son poste aussi est aux couleurs de l'entreprise ; un clic ouvre le fil des infos qu'on lui apporte.
  ceoDesk.screen.emissive.setHex(0xffffff);
  ceoDesk.screen.emissiveIntensity = 1;
  const ceoChair = chair(0x1b1b1d);
  ceoChair.position.set(CEO.seat.x, 0, CEO.seat.z - 0.1);
  world.add(ceoChair);
  const sofa = new THREE.Group();
  const sofaBase = box(2.2, 0.45, 0.85, dark ? 0x3a3f46 : 0x8c96a3, 0.15);
  sofaBase.position.y = 0.3;
  const sofaBack = box(2.2, 0.55, 0.22, dark ? 0x3a3f46 : 0x8c96a3, 0.1);
  sofaBack.position.set(0, 0.7, -0.33);
  sofa.add(sofaBase, sofaBack);
  sofa.position.set(-9.3, 0, -3.6);
  sofa.rotation.y = Math.PI / 2;
  world.add(sofa);
  world.add(plant(-4.6, -6.4, 0.9), plant(-4.6, -2.6, 0.8));

  const deskScreens = new Map<string, THREE.MeshStandardMaterial>();
  // Ordinateurs cliquables : ouvrent l'écran de l'agent (ses vraies données).
  const deskPicks: THREE.Object3D[] = [];
  for (const [id, d] of Object.entries(DESKS)) {
    const dsk = desk(p);
    dsk.group.position.set(d.x, 0, d.z);
    dsk.group.rotation.y = d.ry ?? 0;
    world.add(dsk.group);
    if ((d.ry ?? 0) > 0) {
      // Îlot : une cloison basse entre les deux bureaux collés, derrière les écrans.
      const edge = deskPoint(id, 0, 0.4);
      const divider = box(1.5, 0.42, 0.03, p.chair, 0.01, 0.8);
      divider.position.set(edge.x, 0.99, edge.z);
      divider.rotation.y = d.ry ?? 0;
      world.add(divider);
    }
    deskScreens.set(id, dsk.screen);
    for (const m of dsk.pick) {
      m.userData.desk = id;
      deskPicks.push(m);
    }
    const ch = chair(p.chair);
    const chairAt = deskPoint(id, 0, -0.92);
    ch.position.set(chairAt.x, 0, chairAt.z);
    ch.rotation.y = d.ry ?? 0;
    world.add(ch);
    if (id === "conseil_business") world.add(console5(d.x + 0.6, d.z + 0.02));
  }
  deskScreens.set("ceo", ceoDesk.screen);

  for (const m of ceoDesk.pick) {
    m.userData.desk = "ceo";
    deskPicks.push(m);
  }
  applyWall();
  // Table de réunion, café, coin détente, tableau blanc
  const table = new THREE.Mesh(new THREE.CylinderGeometry(TABLE_RADIUS, TABLE_RADIUS, 0.06, 48), new THREE.MeshStandardMaterial({ color: p.deskTop, roughness: 0.4 }));
  table.position.set(TABLE.x, 0.74, TABLE.z);
  table.castShadow = true;
  const tableFoot = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.35, 0.72, 16), frameMat);
  tableFoot.position.set(TABLE.x, 0.36, TABLE.z);
  world.add(table, tableFoot);
  // Une assiette par place, posée seulement quand quelqu'un mange là.
  const plates: THREE.Group[] = [];
  const FOOD = [0xd9a441, 0x7fae5a, 0xc8553d, 0xe8c37a, 0x9b6b43, 0x6fa36b, 0xd7834f, 0xb9c26a];
  for (const [i, s] of LUNCH_SEATS.entries()) {
    const c = chair(p.chair);
    c.position.set(s.chair.x, 0, s.chair.z);
    c.rotation.y = s.yaw;
    world.add(c);
    const plate = new THREE.Group();
    const dish = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.13, 0.025, 24), new THREE.MeshStandardMaterial({ color: 0xf7f5f0, roughness: 0.35 }));
    const food = new THREE.Mesh(new THREE.SphereGeometry(0.1, 14, 10, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshStandardMaterial({ color: FOOD[i], roughness: 0.8 }));
    food.scale.set(1, 0.55, 1);
    food.position.y = 0.012;
    const glass = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.03, 0.11, 12), new THREE.MeshStandardMaterial({ color: 0xcfe6ff, transparent: true, opacity: 0.55, roughness: 0.1 }));
    glass.position.set(0.2, 0.055, -0.08);
    plate.add(dish, food, glass);
    plate.position.set(TABLE.x + Math.sin(s.a) * 0.72, 0.785, TABLE.z + Math.cos(s.a) * 0.72);
    plate.rotation.y = s.yaw;
    plate.visible = false;
    plates.push(plate);
    world.add(plate);
  }
  // Café : comptoir le long du mur de droite, machine au bout côté fond.
  const counter = box(0.7, 0.9, 2.4, p.deskTop, 0.04);
  counter.position.set(9.6, 0.45, COFFEE.z);
  const coffee = box(0.55, 1.15, 0.7, 0x2b2e33, 0.06, 0.35);
  coffee.position.set(9.65, 0.58, COFFEE.z - 0.75);
  world.add(counter, coffee);
  const coffeeLight = new THREE.Mesh(new THREE.CircleGeometry(0.05, 12), new THREE.MeshBasicMaterial({ color: 0x3ddc70 }));
  coffeeLight.position.set(9.36, 0.95, COFFEE.z - 0.75);
  coffeeLight.rotation.y = -Math.PI / 2;
  world.add(coffeeLight);
  const fabric = dark ? 0x4a3f38 : 0xc8b8a6;
  // Canapé en long, dossier côté îlots, assise tournée vers la télé.
  const lounge = box(0.9, 0.42, 2.6, fabric, 0.16);
  lounge.position.set(6.6, 0.28, LOUNGE.z);
  const loungeBack = box(0.22, 0.5, 2.6, fabric, 0.1);
  loungeBack.position.set(6.2, 0.66, LOUNGE.z);
  const lowTable = box(1.2, 0.35, 0.7, p.desk, 0.05);
  lowTable.position.set(LOUNGE.x, 0.18, LOUNGE.z);
  world.add(lounge, loungeBack, lowTable);
  // Canapé du fond, tout au sud, tourné vers le salon.
  const sofa2 = box(2.6, 0.42, 0.9, fabric, 0.16);
  sofa2.position.set(8.55, 0.28, 4.25);
  const sofa2Back = box(2.6, 0.5, 0.22, fabric, 0.1);
  sofa2Back.position.set(8.55, 0.66, 4.65);
  world.add(sofa2, sofa2Back);
  // Télé au mur de droite, sur un meuble bas, face au canapé.
  const tvStand = box(0.45, 0.45, 1.6, p.desk, 0.04);
  tvStand.position.set(9.72, 0.23, LOUNGE.z);
  const tvFrame = box(0.06, 0.82, 1.42, 0x111214, 0.03, 0.3);
  tvFrame.position.set(9.95, 1.55, LOUNGE.z);
  const tvScreen = new THREE.Mesh(new THREE.PlaneGeometry(1.32, 0.74), new THREE.MeshStandardMaterial({ color: 0x0c0e11, emissive: 0x1b2a3a, emissiveIntensity: 0.6, roughness: 0.15 }));
  tvScreen.position.set(9.915, 1.55, LOUNGE.z);
  tvScreen.rotation.y = -Math.PI / 2;
  world.add(tvStand, tvFrame, tvScreen);
  // Maison de poupée : vu de l'extérieur d'un côté, ce mur descend à hauteur de plinthe et ce qui y est accroché disparaît.
  const backHung: THREE.Object3D[] = [lintel, head, sign, slats, brandSign];
  for (const b of ["prospection", "reseaux", "web"]) {
    const mesh = boards.get(b)?.mesh;
    if (mesh) backHung.push(mesh);
  }
  world.traverse((o) => {
    // Cadres des tableaux du mur du fond (posés juste devant le mur).
    if ((o as THREE.Mesh).isMesh && o.parent === world && Math.abs(o.position.z + 7.01) < 0.02 && o.position.y > 1.5) backHung.push(o);
    // Montants de la porte d'entrée.
    if ((o as THREE.Mesh).isMesh && o.parent === world && Math.abs(o.position.z + 7.15) < 0.01 && Math.abs(o.position.y - 1.2) < 0.01) backHung.push(o);
  });
  // L'horloge du patron, sur le mur de droite entre le café et la télé, à l'heure de Zurich.
  // Tableau « À venir » sur le mur de droite, entre le café et la télé (cliquable : zoom).
  let upcomingRows = init.upcoming ?? [];
  const upTex = upcomingTexture(upcomingRows, accent);
  const upMat = new THREE.MeshBasicMaterial({ map: upTex, toneMapped: false });
  const upW = 2.3;
  const upBoard = new THREE.Mesh(new THREE.PlaneGeometry(upW, (upW * 9) / 16), upMat);
  upBoard.position.set(9.94, 2.0, -0.65);
  upBoard.rotation.y = -Math.PI / 2;
  upBoard.userData.board = "avenir";
  const upFrame = box(0.08, (upW * 9) / 16 + 0.16, upW + 0.16, 0x111214, 0.04, 0.3);
  upFrame.position.set(9.99, 2.0, -0.65);
  world.add(upFrame, upBoard);
  boards.set("avenir", { mesh: upBoard, mat: upMat, tex: upTex, normal: new THREE.Vector3(-1, 0, 0) });
  const paintUpcoming = () => {
    const b = boards.get("avenir")!;
    b.tex.dispose();
    b.tex = upcomingTexture(upcomingRows, accent);
    b.mat.map = b.tex;
    b.mat.needsUpdate = true;
  };
  // Les comptes à rebours avancent : on redessine toutes les 30 s.
  const upTimer = window.setInterval(paintUpcoming, 30_000);
  const clock = wallClock(envTex);
  clock.group.position.set(9.94, 2.55, -3.45);
  clock.group.rotation.y = -Math.PI / 2;
  world.add(clock.group);
  // Le coupé, garé en vitrine devant l'entrée (à gauche de l'allée, hors du passage des piétons).
  const coupe = sportsCar(envTex);
  coupe.position.set(-7.0, 0, -9.7);
  coupe.rotation.y = 0.32;
  world.add(coupe);
  const pad = new THREE.Mesh(new RoundedBoxGeometry(5.2, 0.03, 2.8, 2, 0.01), new THREE.MeshStandardMaterial({ color: dark ? 0x2a2c2f : 0xcfcac2, roughness: 0.6 }));
  pad.position.set(-7.0, 0.0, -9.7);
  pad.rotation.y = 0.32;
  pad.receiveShadow = true;
  world.add(pad);
  const cutaways = [
    { walls: [wallBackL, wallBackR], hung: backHung, outside: (c: THREE.Vector3) => c.z < -7.4, k: 1 },
    { walls: [wallLeft], hung: [bezel, bigScreen], outside: (c: THREE.Vector3) => c.x < -10.4, k: 1 },
    { walls: [wallRight], hung: [tvFrame, tvScreen, clock.group, upBoard, upFrame], outside: (c: THREE.Vector3) => c.x > 10.4, k: 1 },
    { walls: [wallFront], hung: [], outside: (c: THREE.Vector3) => c.z > 5.1, k: 1 },
  ];
  const updateCutaways = () => {
    for (const cut of cutaways) {
      const want = cut.outside(camera.position) ? 0.08 : 1;
      if (Math.abs(cut.k - want) < 0.002) continue;
      cut.k += (want - cut.k) * 0.18;
      if (Math.abs(cut.k - want) < 0.01) cut.k = want;
      for (const w of cut.walls) {
        w.scale.y = cut.k;
        w.position.y = 1.8 * cut.k;
      }
      for (const o of cut.hung) o.visible = cut.k > 0.95;
    }
  };
  const postChair = chair(p.chair);
  postChair.position.set(FLORIAN_POST.x, 0, FLORIAN_POST.z - 0.1);
  world.add(postChair);
  // Tapis de l'open space, suspensions au-dessus des postes, fauteuils et bibliothèque du CEO
  const rug = new THREE.Mesh(new RoundedBoxGeometry(8.6, 0.02, 7.6, 2, 0.01), new THREE.MeshStandardMaterial({ color: dark ? 0x2f3236 : 0xe4ddd2, roughness: 0.95 }));
  rug.position.set(3.0, 0.012, -1.8);
  rug.receiveShadow = true;
  world.add(rug);
  const pendant = (x: number, z: number) => {
    const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.9, 6), new THREE.MeshBasicMaterial({ color: 0x222222 }));
    cord.position.set(x, 3.15, z);
    const shade = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.26, 24, 1, true), new THREE.MeshStandardMaterial({ color: 0x1d1f22, roughness: 0.4, metalness: 0.4, side: THREE.DoubleSide }));
    shade.position.set(x, 2.58, z);
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.09, 16, 12), new THREE.MeshBasicMaterial({ color: 0xffe2b0 }));
    bulb.position.set(x, 2.46, z);
    world.add(cord, shade, bulb);
  };
  for (const d of Object.values(DESKS)) pendant(d.x, d.z - 0.1);
  pendant(CEO.desk.x, CEO.desk.z);
  pendant(TABLE.x, TABLE.z);
  for (const sx of [-1, 1]) {
    const arm = new THREE.Group();
    const seat = box(0.75, 0.38, 0.7, dark ? 0x6b5446 : 0x9c7a62, 0.14);
    seat.position.y = 0.3;
    const back = box(0.75, 0.5, 0.18, dark ? 0x6b5446 : 0x9c7a62, 0.08);
    back.position.set(0, 0.62, 0.3);
    arm.add(seat, back);
    arm.position.set(CEO.desk.x + sx * 1.25, 0, -3.25);
    arm.rotation.y = Math.PI + sx * 0.35;
    world.add(arm);
  }
  const shelf = new THREE.Group();
  const shelfFrame = box(0.4, 2.2, 1.6, dark ? 0x5a4634 : 0xb08a62, 0.03);
  shelfFrame.position.y = 1.1;
  shelf.add(shelfFrame);
  for (let row = 0; row < 4; row++) {
    for (let i = 0; i < 6; i++) {
      const book = box(0.28, 0.32 + ((i * 7) % 3) * 0.05, 0.12, [0x3b5b7a, 0xb85c38, 0x2f6b52, 0xd8c7a6, 0x6a4c93, 0x8a8f96][(i + row) % 6], 0.01);
      book.position.set(0.04, 0.38 + row * 0.5, -0.62 + i * 0.22);
      shelf.add(book);
    }
  }
  shelf.position.set(-9.75, 0, -6.2);
  world.add(shelf);
  const lampBase = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 0.03, 16), frameMat);
  lampBase.position.set(CEO.desk.x - 0.85, 0.8, CEO.desk.z + 0.2);
  const lampHead = new THREE.Mesh(new THREE.SphereGeometry(0.08, 14, 10), new THREE.MeshBasicMaterial({ color: 0xffe2b0 }));
  lampHead.position.set(CEO.desk.x - 0.85, 1.2, CEO.desk.z + 0.2);
  const lampPole = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.4, 6), frameMat);
  lampPole.position.set(CEO.desk.x - 0.85, 1.0, CEO.desk.z + 0.2);
  world.add(lampBase, lampPole, lampHead);
  world.add(plant(9.4, -6.3, 1.2), plant(6.4, 3.9, 1.0), plant(-9.4, 3.9, 1.0), plant(-1.4, 3.9, 0.9), plant(6.4, -6.4, 0.8));

  // Personnages
  const people = new Map<string, Person>();
  const ceo = new Person("ceo", 0x24272c, SKINS[0], HAIRS[0], CEO.seat, { suit: true });
  // Le CEO ne fait rien de spécial : il est là, regarde son écran et reçoit les infos.
  ceo.status = "idle";
  ceo.root.rotation.y = 0;
  scene.add(ceo.root);
  people.set("ceo", ceo);

  // Florian, le tyran originel : il ne travaille pas, il surveille.
  // Florian : coupe courte normale, châtain clair tirant sur le blond, yeux bleus, moustache rousse, t-shirt noir.
  const florian = new Person("florian", 0x1c1c1f, 0xf1c6ab, 0xc9a368, { x: 2, z: AISLE_Z }, { eyes: 0x3f86d9, mustache: 0xb8693a, stubble: 0x9a6a48 });
  florian.tyrant = true;
  florian.root.scale.setScalar(1.06);
  florian.root.visible = false;
  florian.mode = "stand";
  florian.lingerUntil = Number.POSITIVE_INFINITY;
  {
    const whip = new THREE.Group();
    const leather = new THREE.MeshStandardMaterial({ color: 0x3a2a1e, roughness: 0.6 });
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.03, 0.26, 10), leather);
    handle.position.y = -0.38;
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, -0.5, 0),
      new THREE.Vector3(0, -0.75, 0.12),
      new THREE.Vector3(0, -1.0, 0.4),
      new THREE.Vector3(0, -1.1, 0.8),
      new THREE.Vector3(0, -1.05, 1.15),
    ]);
    const lash = new THREE.Mesh(new THREE.TubeGeometry(curve, 24, 0.012, 6), leather);
    lash.name = "lash";
    lash.visible = false;
    // Enroulé à la main quand il se promène, déroulé quand il frappe.
    const coil = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.018, 8, 24), leather);
    coil.name = "coil";
    coil.position.set(0, -0.5, 0.04);
    coil.rotation.y = Math.PI / 2;
    whip.add(handle, lash, coil);
    florian.arms[1].elbow.add(whip);
    florian.whip = whip;
  }
  scene.add(florian.root);
  people.set("florian", florian);

  const names = new Map<string, string>();
  // Places des canapés (qui est assis où).
  const sofaTaken = new Array<Person | null>(SOFA_SEATS.length).fill(null);
  const leaveSofa = (x: Person) => {
    if (x.sofa !== null && sofaTaken[x.sofa] === x) sofaTaken[x.sofa] = null;
    x.sofa = null;
  };

  // Voitures (3, en covoiturage) : garées derrière le bâtiment quand au moins un passager est au bureau.
  type Ride = { car: Car; state: "arriving" | "parked" | "leaving"; waiting: (() => void)[] };
  const rides = new Map<number, Ride>();
  const carColors = [0x3b5b7a, 0x8a5a3c, 0x4f6b58];
  const carPos = (g: number) => ({ x: CAR_SPOTS[g], z: PARK_Z });
  const carDoor = (g: number) => ({ x: CAR_SPOTS[g] + 1.15, z: PARK_Z - 0.4 });
  const dropCar = (car: Car) => scene.remove(car.group);
  const parkRide = (g: number) => {
    const existing = rides.get(g);
    if (existing && existing.state !== "leaving") {
      existing.state = "parked";
      existing.car.path = [];
      existing.car.pos = carPos(g);
      existing.car.yaw = 0;
      existing.car.place();
      return existing;
    }
    const car = new Car(carColors[g], carPos(g), 0);
    scene.add(car.group);
    const ride: Ride = { car, state: "parked", waiting: [] };
    rides.set(g, ride);
    return ride;
  };

  // Une seule voiture à la fois sur la route : la suivante part quand la précédente est garée (ou partie).
  let roadQueue: Promise<void> = Promise.resolve();
  const onRoad = (fn: (release: () => void) => void) => {
    roadQueue = roadQueue.then(
      () =>
        new Promise<void>((done) => {
          let freed = false;
          const release = () => {
            if (freed) return;
            freed = true;
            window.setTimeout(done, 800 + Math.random() * 2200);
          };
          // Filet de sécurité : la file ne reste jamais bloquée (onglet en arrière-plan, présence changée…).
          window.setTimeout(release, 20000);
          fn(release);
        }),
    );
  };

  /** Fait venir la voiture du groupe ; `then` est appelé quand elle est garée (tout de suite si elle l'est déjà). */
  const rideIn = (g: number, then: () => void) => {
    const ride = rides.get(g);
    if (ride?.state === "parked") return then();
    if (ride?.state === "arriving") return void ride.waiting.push(then);
    const fresh: Ride = { car: new Car(carColors[g], { x: ROAD_END, z: LANE_IN }, -Math.PI / 2), state: "arriving", waiting: [then] };
    rides.set(g, fresh);
    onRoad((release) => {
      if (rides.get(g) !== fresh) return release();
      const spot = carPos(g);
      scene.add(fresh.car.group);
      fresh.car.path = [
        { x: spot.x + 2.8, z: LANE_IN },
        { x: spot.x + 0.9, z: PARK_Z - 2.1, slow: true },
        { x: spot.x, z: PARK_Z - 1.0, slow: true },
        { x: spot.x, z: PARK_Z, slow: true },
      ];
      fresh.car.onDone = () => {
        release();
        fresh.state = "parked";
        // Les passagers descendent l'un après l'autre.
        fresh.waiting.splice(0).forEach((cb, i) => window.setTimeout(cb, 600 + i * 1400));
      };
    });
  };

  /** La voiture repart quand plus aucun de ses passagers n'est au bureau. */
  const rideOut = (g: number) => {
    const ride = rides.get(g);
    if (!ride || ride.state !== "parked") return;
    const stillThere = [...people.values()].some((x) => CAR_OF[x.id] === g && (x.presence !== "away" || x.root.visible));
    if (stillThere) return;
    ride.state = "leaving";
    onRoad((release) => {
      if (rides.get(g) !== ride) return release();
      const spot = carPos(g);
      ride.car.path = [
        { x: spot.x, z: PARK_Z - 1.9, slow: true, reverse: true },
        { x: spot.x + 1.8, z: LANE_OUT, slow: true },
        { x: ROAD_END, z: LANE_OUT },
      ];
      ride.car.onDone = () => {
        dropCar(ride.car);
        if (rides.get(g) === ride) rides.delete(g);
        release();
      };
    });
  };

  function syncAgents(list: EngineAgent[]) {
    list.forEach((a, i) => {
      names.set(a.id, a.name);
      if (!DESKS[a.id]) return;
      let person = people.get(a.id);
      const presence = a.presence ?? "present";
      let fresh = false;
      if (!person) {
        const look = LOOKS[a.id];
        person = new Person(a.id, look?.cloth ?? new THREE.Color(a.color).getHex(), look?.skin ?? SKINS[(i + 1) % SKINS.length], look?.hair ?? HAIRS[(i + 2) % HAIRS.length], seatOf(a.id), look ?? {});
        person.nextIdleAt = performance.now() / 1000 + 30 + Math.random() * 120;
        person.lunchSeat = i % LUNCH_SEATS.length;
        scene.add(person.root);
        people.set(a.id, person);
        fresh = true;
      }
      person.status = a.status;
      if (fresh || presence !== person.presence) setPresence(person, presence, fresh);
      const scr = deskScreens.get(a.id);
      if (scr) {
        const on = presence === "present" && (a.status === "working" || a.status === "alert");
        // Absent : écran en veille (noir). À table : écran de veille sombre.
        // Fond d'écran de l'entreprise : lumineux quand il travaille, tamisé sinon, éteint quand il n'est pas là.
        // Au travail : son application. À table : écran de veille (logo). Pas là : éteint, noir.
        const lesson = a.id === "conseil_business" && sciaLesson();
        screenLook.set(a.id, presence === "lunch" && !lesson ? "wall" : "app");
        paintScreen(a.id);
        scr.emissive.setHex(presence === "away" || a.status === "off" ? 0x000000 : a.status === "alert" ? 0xffb0b0 : 0xffffff);
        scr.emissiveIntensity = lesson ? 1 : presence === "lunch" ? 0.35 : on ? 1 : 0.8;
      }
    });
  }

  const lunchSpot = (person: Person) => LUNCH_SEATS[person.lunchSeat];

  /** Arrivée par l'entrée principale, départ le soir, repas : le personnage suit son emploi du temps. */
  function setPresence(person: Person, presence: Person["presence"], instant: boolean) {
    const before = person.presence;
    person.presence = presence;
    const token = ++person.token;
    const g = CAR_OF[person.id];
    if (person.cup) person.cup.visible = false;
    if (person.queued) leaveLine(person);
    leaveSofa(person);
    plates[person.lunchSeat].visible = false;
    person.onArrive = null;
    person.onLeave = null;
    const dest = () => (person.presence === "lunch" ? lunchSpot(person) : null);
    const placeAt = () => {
      const spot = dest();
      person.root.visible = true;
      person.path = [];
      person.pos = spot ? { ...spot.seat } : seatOf(person.id);
      person.yaw = spot ? spot.yaw : deskYaw(person.id);
      person.mode = spot ? "eat" : "sit";
      if (spot) plates[person.lunchSeat].visible = true;
    };
    // Chemin dehors : de sa voiture (ou du bout de la rue pour qui vient à pied) jusqu'à la porte.
    const outside = g === undefined ? [WALK_FROM] : [carDoor(g), { x: carDoor(g).x, z: BACK_WALK_Z }];
    const toDoor = [{ x: DOOR.x, z: BACK_WALK_Z }, DOOR_OUT, DOOR_IN];

    if (presence === "away") {
      if (instant || reduced || before === "away" || !person.root.visible) {
        person.root.visible = false;
        person.path = [];
        person.mode = "sit";
        person.pos = seatOf(person.id);
        if (g !== undefined) rideOut(g);
        return;
      }
      // 17 h 30 : il sort par l'entrée principale et rejoint la voiture (ou la rue).
      window.setTimeout(() => {
        if (person.token !== token) return;
        person.path = [...route(person.pos, DOOR_IN), DOOR_OUT, { x: DOOR.x, z: BACK_WALK_Z }, ...[...outside].reverse()];
        person.after = "leave";
        person.mode = "walk";
        person.onLeave = () => {
          if (person.token !== token) return;
          person.root.visible = false;
          person.mode = "sit";
          person.pos = seatOf(person.id);
          if (g !== undefined) window.setTimeout(() => rideOut(g), 900);
        };
      }, Math.random() * 15000);
      return;
    }

    if (before !== "away" && !instant && !reduced && person.root.visible) {
      // Déjà au bureau : il se lève et va à table, ou revient de table, pas tous à la même seconde.
      window.setTimeout(() => {
        if (person.token !== token) return;
        if (presence === "lunch") send(person, lunchSpot(person).seat, "eat");
        else send(person, seatOf(person.id), "sit");
      }, Math.random() * 6000);
      return;
    }

    if (instant || reduced) {
      if (g !== undefined) parkRide(g);
      placeAt();
      return;
    }

    // Le matin : il arrive (en voiture par l'arrière, ou à pied), passe la porte d'entrée et va à son poste.
    person.root.visible = false;
    const walkIn = () => {
      if (person.token !== token) return;
      const target = dest();
      person.root.visible = true;
      person.pos = { ...outside[0] };
      person.path = [...outside.slice(1), ...toDoor, ...route(DOOR_IN, target ? target.seat : seatOf(person.id))];
      person.after = target ? "eat" : "sit";
      person.mode = "walk";
    };
    window.setTimeout(() => {
      if (person.token !== token) return;
      if (g === undefined) walkIn();
      else rideIn(g, walkIn);
    }, Math.random() * 8000);
  }

  syncAgents(init.agents);

  function send(person: Person, to: V2, after: Person["after"], linger = 0, faceYaw: number | null = null) {
    if (reduced) return;
    person.path = route(person.pos, to);
    person.after = after;
    person.lingerUntil = linger;
    person.faceYaw = faceYaw;
    person.mode = "walk";
  }

  let chatCb: ((id: string, text: string | null) => void) | null = null;
  const say = (id: string, text: string, ms: number) => {
    chatCb?.(id, text);
    window.setTimeout(() => chatCb?.(id, null), ms);
  };

  // Vie de bureau : café, réunion à deux, détente — seulement pour ceux qui n'ont rien à faire.
  // Remises de travail en attente : partent quand l'expéditeur et le destinataire sont tous deux à leur poste.
  const deliveries: { from: string; to: string; text?: string; until: number }[] = [];
  const atDesk = (x: Person) => x.root.visible && x.presence === "present" && x.mode === "sit" && !x.queued && Math.hypot(x.pos.x - seatOf(x.id).x, x.pos.z - seatOf(x.id).z) < 0.3;
  let lastDelivery = 0;
  function deliver(now: number) {
    if (now - lastDelivery < 1) return;
    lastDelivery = now;
    for (let i = deliveries.length - 1; i >= 0; i--) {
      const d = deliveries[i];
      const person = people.get(d.from);
      const other = people.get(d.to);
      if (!person || !other || now > d.until || other.presence === "away" || person.presence === "away") {
        deliveries.splice(i, 1);
        continue;
      }
      if (!atDesk(person) || !atDesk(other)) continue;
      deliveries.splice(i, 1);
      const target = visitOf(d.to);
      const face = Math.atan2(other.pos.x - target.x, other.pos.z - target.z);
      send(person, target, "linger", 8, face);
      person.onArrive = () => {
        // Arrivé : s'il est parti entre-temps, il repassera plus tard.
        if (!atDesk(other)) {
          chatCb?.(d.from, `${names.get(d.to) ?? "Il"} n'est plus là, je repasse.`);
          window.setTimeout(() => chatCb?.(d.from, null), 2500);
          person.lingerUntil = 0;
          deliveries.push({ ...d, until: performance.now() / 1000 + 120 });
          return;
        }
        other.attention = { x: target.x, z: target.z, until: performance.now() / 1000 + 7 };
        if (d.text) chatCb?.(d.from, d.text);
        window.setTimeout(() => chatCb?.(d.from, null), 4200);
        window.setTimeout(() => {
          chatCb?.(d.to, "Bien reçu, je m'en occupe.");
          window.setTimeout(() => chatCb?.(d.to, null), 3200);
        }, 4400);
      };
    }
  }

  function life(now: number) {
    const team = [...people.values()].filter((x) => x.id !== "ceo" && x.id !== "florian" && x.root.visible && x.presence === "present" && !x.queued);
    // Rien à faire (ou éteint) : il va se poser au canapé ; du travail : il revient à son poste.
    for (const x of team) {
      const idle = x.status === "idle" || x.status === "off";
      if (idle && x.mode === "sit" && now > x.nextIdleAt) {
        const free = sofaTaken.findIndex((s) => !s);
        if (free >= 0) {
          sofaTaken[free] = x;
          x.sofa = free;
          x.nextIdleAt = now + 20;
          send(x, SOFA_SEATS[free].pos, "relax");
        }
      } else if (!idle && x.mode === "relax") {
        leaveSofa(x);
        x.nextIdleAt = now + 60 + Math.random() * 60;
        send(x, seatOf(x.id), "sit");
      }
    }
    // Ceux qui travaillent font parfois une pause café ou un point à deux (Florian compte les cafés).
    const busy = team.filter((x) => (x.status === "working" || x.status === "waiting" || x.status === "alert") && x.mode === "sit" && now > x.nextIdleAt);
    if (!busy.length) return;
    const a = busy[Math.floor(Math.random() * busy.length)];
    // Des pauses plus rares : chacun ne se pose la question que toutes les 4 à 8 minutes, et le plus souvent reste à son poste.
    a.nextIdleAt = now + 240 + Math.random() * 240;
    const partner = busy.find((b) => b !== a);
    const r = Math.random();
    if (partner && r < 0.15) {
      partner.nextIdleAt = a.nextIdleAt;
      send(a, { x: TABLE.x - 0.6, z: TABLE.z + 2.1 }, "linger", 11, Math.PI / 2);
      send(partner, { x: TABLE.x + 0.6, z: TABLE.z + 2.1 }, "linger", 11, -Math.PI / 2);
      window.setTimeout(() => say(a.id, "On fait le point ?", 3500), 5200);
    } else if (r < 0.35) {
      a.coffee = [...a.coffee.filter((c) => now - c < 600), now];
      send(a, { x: COFFEE.x + Math.random() * 0.15, z: COFFEE.z - 0.3 + Math.random() * 0.7 }, "linger", 9, Math.PI / 2);
      // Il se sert : la tasse apparaît dans sa main à la machine, et le suit jusqu'à son poste.
      a.onArrive = () => {
        a.mode = "stand";
        if (a.cup) a.cup.visible = true;
      };
      window.setTimeout(() => say(a.id, "Pause café", 2500), 4200);
    }
  }

  // Florian : arrive avec le premier, part avec le dernier, inspecte les postes et fouette les mous.
  const PATROL: V2[] = [
    { x: 0.5, z: AISLE_Z },
    { x: 5.5, z: AISLE_Z },
    { x: -2.6, z: -0.6 },
    { x: 6.8, z: -0.6 },
    { x: 4.4, z: 3.4 },
  ];
  const BARK = ["Au travail !", "On se réveille !", "Moins de café, plus de résultats.", "Je ne te paie pas pour rêver."];
  const OK = ["Hm. Continue.", "Bien.", "Je t'ai à l'œil."];
  const QUIPS = ["Je suis cookie cook.", "Personnage principal."];
  let quip = 0;
  let nextQuip = 0;
  let florianBusy = false;
  let florianStarted = false;
  let nextTour = 0;
  let tourLeft = 0;
  // Pas deux coups en 2 minutes.
  const lazy = (x: Person) => {
    const now = performance.now() / 1000;
    if (x.lastWhip && now - x.lastWhip < 120) return false;
    // Sans travail, il est au canapé : rien à redire. Mou = déjà deux cafés ou plus en 10 minutes.
    return x.coffee.filter((c) => now - c < 600).length >= 2;
  };
  function tyrant(now: number) {
    const team = [...people.values()].filter((x) => x.id !== "ceo" && x.id !== "florian");
    const open = team.some((x) => x.root.visible);
    if (!florianStarted && team.length) {
      florianStarted = true;
      if (open) {
        // Page ouverte pendant sa révision de midi : il est déjà assis au poste d'Enzo, il ne traverse pas la salle.
        const lesson = sciaLesson();
        florian.root.visible = true;
        florian.studying = lesson;
        florian.status = lesson ? "working" : "idle";
        florian.pos = lesson ? seatOf("conseil_business") : { ...FLORIAN_POST };
        florian.yaw = lesson ? deskYaw("conseil_business") : 0;
        florian.mode = "sit";
        nextTour = now + 20 + Math.random() * 40;
        nextQuip = now + 6;
      }
    }
    if (reduced) return;
    if (!open && florian.root.visible && florian.after !== "leave") {
      // Plus personne : il s'en va lui aussi.
      florianBusy = false;
      florian.path = [...route(florian.pos, DOOR_IN), DOOR_OUT, { x: DOOR.x, z: BACK_WALK_Z }, WALK_FROM];
      florian.after = "leave";
      florian.mode = "walk";
      florian.onLeave = () => {
        florian.root.visible = false;
        florian.mode = "stand";
        florian.after = "linger";
      };
      return;
    }
    if (open && !florian.root.visible) {
      // Premier arrivé, premier surveillé : il entre par la porte principale.
      florian.root.visible = true;
      florian.pos = { ...WALK_FROM };
      florian.path = [{ x: DOOR.x, z: BACK_WALK_Z }, DOOR_OUT, DOOR_IN, FLORIAN_POST];
      florian.after = "sit";
      florian.mode = "walk";
      nextTour = now + 40 + Math.random() * 40;
      return;
    }
    if (!open || florianBusy || florian.mode === "walk" || florian.mode === "whip") return;
    // Midi : Enzo mange, Florian prend sa place et révise SCIA (pas de tournée pendant ce temps).
    const lesson = sciaLesson();
    if (lesson !== florian.studying) {
      florian.studying = lesson;
      florian.status = lesson ? "working" : "idle";
      tourLeft = 0;
      nextTour = now + 70 + Math.random() * 90;
      const scr = deskScreens.get("conseil_business");
      if (scr && people.get("conseil_business")?.presence === "lunch") {
        screenLook.set("conseil_business", lesson ? "app" : "wall");
        paintScreen("conseil_business");
        scr.emissive.setHex(0xffffff);
        scr.emissiveIntensity = lesson ? 1 : 0.35;
      }
      nextQuip = now + 9;
      send(florian, lesson ? seatOf("conseil_business") : FLORIAN_POST, "sit");
      return;
    }
    if (florian.studying) {
      // Il révise SCIA, et il le fait savoir.
      if (florian.mode === "sit" && now > nextQuip) {
        say("florian", QUIPS[quip++ % QUIPS.length], 4000);
        nextQuip = now + 40 + Math.random() * 30;
      }
      return;
    }
    if (florian.mode === "sit") {
      // Assis à son poste ; de temps en temps, il se lève pour une tournée de quelques postes.
      if (now < nextTour) return;
      tourLeft = 3 + Math.floor(Math.random() * 3);
    } else if (now < florian.lingerUntil) return;
    if (tourLeft <= 0) {
      send(florian, FLORIAN_POST, "sit");
      nextTour = now + 70 + Math.random() * 90;
      return;
    }
    tourLeft--;

    // À son poste ou à traîner (café, détente) : tous inspectables, sauf ceux qui marchent ou mangent.
    const seated = team.filter((x) => x.root.visible && !x.queued && x.presence === "present" && (x.mode === "sit" || x.mode === "stand" || x.mode === "talk"));
    const slackers = seated.filter(lazy);
    if (!seated.length || Math.random() < 0.25) {
      const spot = PATROL[Math.floor(Math.random() * PATROL.length)];
      send(florian, spot, "linger", 3 + Math.random() * 3, Math.random() * Math.PI * 2 - Math.PI);
      return;
    }
    const target = slackers.length && Math.random() < 0.6 ? slackers[Math.floor(Math.random() * slackers.length)] : seated[Math.floor(Math.random() * seated.length)];
    const atDesk = target.mode === "sit";
    const seat = atDesk ? seatOf(target.id) : target.pos;
    // Derrière sa chaise, ou juste à côté de lui s'il traîne à la machine à café.
    const behind = atDesk ? deskPoint(target.id, 0.25, -1.57) : { x: seat.x + 0.75, z: seat.z + 0.55 };
    florianBusy = true;
    // Jugé dès qu'il le repère ; pris en faute, il ne bouge plus jusqu'à l'arrivée de Florian.
    const guilty = lazy(target);
    const freeze = () => {
      target.nextIdleAt = Number.POSITIVE_INFINITY;
      if (!atDesk) target.lingerUntil = Number.POSITIVE_INFINITY;
    };
    const unfreeze = (pause: number) => {
      const now2 = performance.now() / 1000;
      target.nextIdleAt = now2 + pause;
      if (target.lingerUntil === Number.POSITIVE_INFINITY) target.lingerUntil = now2;
    };
    // Repéré : il ne bouge plus tant que Florian n'est pas passé.
    freeze();
    send(florian, behind, "linger", 6, Math.atan2(seat.x - behind.x, seat.z - behind.z));
    florian.onArrive = () => {
      florian.mode = "stand";
      target.attention = { x: behind.x, z: behind.z, until: performance.now() / 1000 + 4 };
      window.setTimeout(() => {
        if (!florian.root.visible) {
          unfreeze(10);
          return (florianBusy = false);
        }
        if (guilty && target.mode !== "walk" && target.mode !== "eat" && target.root.visible && target.presence === "present") {
          // Il sort le fouet.
          const t0 = performance.now() / 1000;
          florian.mode = "whip";
          florian.whip!.getObjectByName("lash")!.visible = true;
          florian.whip!.getObjectByName("coil")!.visible = false;
          chatCb?.("florian", BARK[Math.floor(Math.random() * BARK.length)]);
          const tick = window.setInterval(() => {
            const k = (performance.now() / 1000 - t0) / 1.6;
            florian.whipK = Math.min(1, k);
            if (k >= 0.55 && !target.jolt) {
              target.jolt = performance.now() / 1000;
              target.lastWhip = target.jolt;
            }
            if (k >= 1) {
              window.clearInterval(tick);
              florian.whip!.getObjectByName("lash")!.visible = false;
              florian.whip!.getObjectByName("coil")!.visible = true;
              florian.mode = "stand";
              florian.lingerUntil = performance.now() / 1000 + 2;
              florianBusy = false;
              target.coffee = [];
              unfreeze(120);
              // Retour au poste, et vite.
              if (target.mode !== "sit") send(target, seatOf(target.id), "sit");
              chatCb?.(target.id, "Aïe ! J'y retourne.");
              window.setTimeout(() => {
                chatCb?.("florian", null);
                chatCb?.(target.id, null);
              }, 3000);
            }
          }, 30);
        } else {
          unfreeze(20);
          chatCb?.("florian", OK[Math.floor(Math.random() * OK.length)]);
          window.setTimeout(() => chatCb?.("florian", null), 2500);
          florian.lingerUntil = performance.now() / 1000 + 1.5;
          florianBusy = false;
        }
      }, 1800);
    };
  }

  // File devant le CEO : chacun attend son tour et donne son info, l'un après l'autre.
  const ceoLine: { person: Person; text?: string }[] = [];
  const faceCeo = (spot: V2) => Math.atan2(CEO.seat.x - spot.x, CEO.seat.z - spot.z);
  const spotAt = (i: number) => CEO_QUEUE[Math.min(i, CEO_QUEUE.length - 1)];
  function moveInLine(i: number, joining = false) {
    const entry = ceoLine[i];
    const spot = spotAt(i);
    const p = entry.person;
    const face = i === 0 ? faceCeo(spot) : Math.atan2(CEO_QUEUE[Math.max(0, i - 1)].x - spot.x, CEO_QUEUE[Math.max(0, i - 1)].z - spot.z);
    if (!joining && Math.hypot(p.pos.x - spot.x, p.pos.z - spot.z) < 0.05 && p.mode !== "walk") {
      // Déjà à sa place (bout de file) : rien à faire, sauf parler s'il est en tête.
      if (i === 0) speak(entry);
      return;
    }
    send(p, spot, "linger", Number.POSITIVE_INFINITY, face);
    // Dans la file, on avance tout droit d'une place à la suivante (pas de détour par l'allée).
    if (!joining) p.path = [spot];
    entry.person.onArrive = () => {
      entry.person.mode = "stand";
      if (ceoLine[0] === entry) speak(entry);
    };
  }
  function speak(entry: { person: Person; text?: string }) {
    const p = entry.person;
    p.mode = "talk";
    ceo.attention = { x: p.pos.x, z: p.pos.z, until: performance.now() / 1000 + 8 };
    if (entry.text) chatCb?.(p.id, entry.text);
    window.setTimeout(() => chatCb?.(p.id, null), 4200);
    window.setTimeout(() => {
      chatCb?.("ceo", "Merci, je regarde !");
      window.setTimeout(() => chatCb?.("ceo", null), 3000);
    }, 4400);
    window.setTimeout(() => {
      // Il retourne à son poste ; le suivant avance.
      const at = ceoLine.indexOf(entry);
      if (at < 0) return;
      ceoLine.splice(at, 1);
      p.queued = false;
      ceoLine.forEach((_, i) => moveInLine(i));
      if (p.id === "commercial") kiss(p);
      else p.lingerUntil = 0;
    }, 7600);
  }

  // Salma, et elle seule : elle fait le tour du bureau pour lui faire un bisou, puis retourne à son poste.
  const BESIDE_CEO = { x: CEO.seat.x + 0.62, z: CEO.seat.z + 0.05 };
  const AROUND = [
    { x: -5.6, z: -3.75 },
    { x: -5.6, z: -5.7 },
  ];
  function kiss(p: Person) {
    const token = p.token;
    p.path = [...AROUND, BESIDE_CEO];
    p.after = "linger";
    p.lingerUntil = Number.POSITIVE_INFINITY;
    p.faceYaw = Math.atan2(CEO.seat.x - BESIDE_CEO.x, CEO.seat.z - BESIDE_CEO.z);
    p.mode = "walk";
    p.onArrive = () => {
      if (p.token !== token) return;
      p.mode = "kiss";
      ceo.attention = { x: p.pos.x, z: p.pos.z, until: performance.now() / 1000 + 4 };
      spawnHeart(new THREE.Vector3((p.pos.x + CEO.seat.x) / 2, 1.55, (p.pos.z + CEO.seat.z) / 2));
      window.setTimeout(() => {
        if (p.token !== token) return;
        p.mode = "walk";
        p.after = "sit";
        p.path = [...[...AROUND].reverse(), ...route(AROUND[0], seatOf(p.id))];
      }, 2600);
    };
  }

  // Petits cœurs qui montent et s'effacent.
  const heartTex = (() => {
    const c = document.createElement("canvas");
    c.width = c.height = 128;
    const x = c.getContext("2d")!;
    x.fillStyle = "#e8455a";
    x.beginPath();
    x.moveTo(64, 112);
    x.bezierCurveTo(8, 72, 12, 18, 64, 40);
    x.bezierCurveTo(116, 18, 120, 72, 64, 112);
    x.fill();
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  })();
  const hearts: { sprite: THREE.Sprite; t0: number; from: THREE.Vector3 }[] = [];
  function spawnHeart(at: THREE.Vector3) {
    for (let i = 0; i < 3; i++) {
      // Toujours visibles, même derrière la vitre du bureau.
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: heartTex, transparent: true, depthWrite: false, depthTest: false }));
      sprite.renderOrder = 999;
      sprite.scale.setScalar(0.34 - i * 0.07);
      const from = at.clone().add(new THREE.Vector3((i - 1) * 0.12, i * 0.08, 0));
      sprite.position.copy(from);
      scene.add(sprite);
      hearts.push({ sprite, t0: performance.now() / 1000 + i * 0.35, from });
    }
  }
  function animateHearts(now: number) {
    for (let i = hearts.length - 1; i >= 0; i--) {
      const h = hearts[i];
      const k = (now - h.t0) / 2.2;
      if (k < 0) {
        h.sprite.visible = false;
        continue;
      }
      h.sprite.visible = true;
      h.sprite.position.set(h.from.x + Math.sin(k * 6) * 0.05, h.from.y + k * 0.7, h.from.z);
      (h.sprite.material as THREE.SpriteMaterial).opacity = Math.max(0, 1 - k);
      if (k >= 1) {
        scene.remove(h.sprite);
        (h.sprite.material as THREE.SpriteMaterial).dispose();
        hearts.splice(i, 1);
      }
    }
  }
  function joinCeoLine(person: Person, text?: string) {
    if (person.queued) return;
    person.queued = true;
    ceoLine.push({ person, text });
    moveInLine(ceoLine.length - 1, true);
  }
  /** Quitte la file (pause de midi, fin de journée) : ceux de derrière avancent. */
  function leaveLine(person: Person) {
    const i = ceoLine.findIndex((e) => e.person === person);
    if (i < 0) return;
    ceoLine.splice(i, 1);
    person.queued = false;
    person.onArrive = null;
    ceoLine.forEach((_, j) => j >= i && moveInLine(j));
  }

  // Le CEO : à son bureau jusqu'à 18 h 30, puis il dort dans son bureau, sur le canapé, jusqu'à 8 h.
  const SOFA_BED = { x: -9.22, z: -3.6 };
  const toSofa = [{ x: -8.75, z: -5.75 }, { x: -8.8, z: -4.2 }, SOFA_BED];
  const blanket = new THREE.Mesh(new RoundedBoxGeometry(0.62, 0.07, 1.25, 2, 0.03), new THREE.MeshStandardMaterial({ color: 0x34465e, roughness: 0.95 }));
  blanket.position.set(SOFA_BED.x, 0.76, SOFA_BED.z + 0.28);
  blanket.visible = false;
  scene.add(blanket);
  let lastCeoCheck = 0;
  let lastSnore = 0;
  let firstCeoCheck = true;
  const ceoNight = () => {
    const { minute } = zurichClock();
    return minute >= 18 * 60 + 30 || minute < 8 * 60;
  };
  function ceoRoutine(now: number) {
    if (ceo.mode === "sleep" && !preview && now - lastSnore > 7) {
      lastSnore = now;
      chatCb?.("ceo", "Zzz…");
      window.setTimeout(() => chatCb?.("ceo", null), 3000);
    }
    if (now - lastCeoCheck < 5) return;
    lastCeoCheck = now;
    const night = ceoNight();
    // Page ouverte la nuit : il dort déjà, pas besoin de le voir traverser le bureau.
    // Aperçu de l'accueil : pas de trajet, on montre directement où il est (à son bureau ou endormi sur le canapé).
    const instant = lastCeoCheck === 0 || firstCeoCheck || preview;
    firstCeoCheck = false;
    const screen = deskScreens.get("ceo");
    if (screen) screen.emissiveIntensity = night ? 0 : 1;
    if (night && ceo.mode === "sit") {
      const lieDown = () => {
        ceo.mode = "sleep";
        ceo.yaw = 0;
        ceo.pos = { ...SOFA_BED };
        ceo.lingerUntil = Number.POSITIVE_INFINITY;
        blanket.visible = true;
      };
      if (reduced || instant) return lieDown();
      ceo.path = [...toSofa];
      ceo.after = "linger";
      ceo.lingerUntil = Number.POSITIVE_INFINITY;
      ceo.faceYaw = 0;
      ceo.mode = "walk";
      ceo.onArrive = lieDown;
    } else if (!night && ceo.mode === "sleep") {
      blanket.visible = false;
      chatCb?.("ceo", null);
      if (reduced || preview) {
        ceo.pos = { ...CEO.seat };
        ceo.mode = "sit";
        ceo.yaw = 0;
        return;
      }
      ceo.path = [...toSofa].reverse().slice(1).concat([CEO.seat]);
      ceo.after = "sit";
      ceo.mode = "walk";
    }
  }

  // Interaction : survol et clic sur un personnage
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  let pickCb: ((pick: Pick) => void) | null = null;
  // Zoom : la caméra glisse jusqu'à un point face au tableau choisi, puis revient.
  const home = { pos: new THREE.Vector3(), target: new THREE.Vector3() };
  let anim: { fromPos: THREE.Vector3; fromTarget: THREE.Vector3; toPos: THREE.Vector3; toTarget: THREE.Vector3; t0: number } | null = null;
  let focused: string | null = null;
  const animateTo = (pos: THREE.Vector3, target: THREE.Vector3) => {
    anim = { fromPos: camera.position.clone(), fromTarget: controls.target.clone(), toPos: pos, toTarget: target, t0: performance.now() };
  };
  const focus = (id: string | null) => {
    if (id && !boards.has(id)) return;
    if (id && !focused) {
      home.pos.copy(camera.position);
      home.target.copy(controls.target);
    }
    if (!id && !focused) return;
    focused = id;
    controls.autoRotate = false;
    controls.enabled = !id;
    if (!id) {
      animateTo(home.pos.clone(), home.target.clone());
      return;
    }
    const b = boards.get(id)!;
    const center = new THREE.Vector3();
    b.mesh.getWorldPosition(center);
    const geo = b.mesh.geometry as THREE.PlaneGeometry;
    const width = geo.parameters.width;
    const dist = (width / 2 / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) / Math.max(1, camera.aspect)) * 1.25 + 0.6;
    animateTo(center.clone().add(b.normal.clone().multiplyScalar(dist)).add(new THREE.Vector3(0, 0.05, 0)), center);
  };
  let downAt = { x: 0, y: 0 };
  const onDown = (e: PointerEvent) => {
    downAt = { x: e.clientX, y: e.clientY };
    controls.autoRotate = false;
  };
  const onUp = (e: PointerEvent) => {
    if (preview) return;
    if (Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 6) return;
    const rect = renderer.domElement.getBoundingClientRect();
    pointer.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObjects([...[...people.values()].filter((x) => x.root.visible).flatMap((x) => x.pickables), ...[...boards.values()].map((b) => b.mesh), ...deskPicks], false);
    const hit = hits[0]?.object;
    const agent = hit?.userData.agent as string | undefined;
    const board = hit?.userData.board as string | undefined;
    const deskId = hit?.userData.desk as string | undefined;
    const who = agent ? people.get(agent) : null;
    const spot = agent === "ceo" ? CEO.seat : agent && agent in DESKS ? seatOf(agent) : null;
    const seated = !!who && !!spot && who.mode === "sit" && Math.hypot(who.pos.x - spot.x, who.pos.z - spot.z) < 0.3;
    pickCb?.(deskId ? { kind: "desk", id: deskId } : agent ? { kind: "agent", id: agent, atDesk: seated } : board ? { kind: "board", id: board } : null);
  };
  // Main au survol d'un ordinateur, d'un personnage ou d'un tableau.
  let lastHover = 0;
  const onMove = (e: PointerEvent) => {
    if (preview || e.pointerType !== "mouse" || performance.now() - lastHover < 80) return;
    lastHover = performance.now();
    const rect = renderer.domElement.getBoundingClientRect();
    pointer.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(pointer, camera);
    const hit = raycaster.intersectObjects([...[...people.values()].filter((x) => x.root.visible).flatMap((x) => x.pickables), ...[...boards.values()].map((b) => b.mesh), ...deskPicks], false)[0]?.object;
    renderer.domElement.style.cursor = hit && (hit.userData.desk || hit.userData.agent || hit.userData.board) ? "pointer" : "";
  };
  renderer.domElement.addEventListener("pointermove", onMove);
  renderer.domElement.addEventListener("pointerdown", onDown);
  renderer.domElement.addEventListener("pointerup", onUp);

  // Rendu « studio » : ombres de contact douces partout (N8AO), léger halo sur ce qui brille (écrans, phares,
  // enseigne), reflets d'un éclairage de studio sur toutes les matières. Allégé sur téléphone.
  const light = window.matchMedia("(pointer: coarse)").matches || Math.min(window.innerWidth, window.innerHeight) < 600;
  scene.environment = envTex;
  scene.environmentIntensity = 0.32;
  renderer.toneMapping = THREE.NoToneMapping;
  const composer = new EffectComposer(renderer, { frameBufferType: THREE.HalfFloatType, multisampling: light ? 0 : 4 });
  composer.addPass(new RenderPass(scene, camera));
  const ao = new N8AOPostPass(scene, camera, container.clientWidth || 1, container.clientHeight || 1);
  ao.configuration.aoRadius = 0.9;
  ao.configuration.distanceFalloff = 1.2;
  ao.configuration.intensity = 2.6;
  ao.configuration.halfRes = light;
  ao.setQualityMode(light ? "Performance" : "Medium");
  composer.addPass(ao);
  composer.addPass(
    new EffectPass(
      camera,
      new BloomEffect({ luminanceThreshold: 0.82, luminanceSmoothing: 0.25, intensity: 0.55, mipmapBlur: true }),
      new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC }),
    ),
  );

  // Taille
  const resize = () => {
    const w = container.clientWidth;
    const h = container.clientHeight;
    renderer.setSize(w, h, false);
    composer.setSize(w, h, false);
    renderer.domElement.style.width = `${w}px`;
    renderer.domElement.style.height = `${h}px`;
    camera.aspect = w / h;
    // Écran étroit : on recule pour tout voir.
    camera.fov = w < 640 ? 44 : 32;
    camera.updateProjectionMatrix();
  };
  const ro = new ResizeObserver(resize);
  ro.observe(container);
  resize();

  const applyTheme = () => {
    p = palette(dark);
    scene.background = new THREE.Color(p.bg);
    scene.fog = new THREE.Fog(p.bg, 30, 55);
    hemi.intensity = p.hemi;
    sun.intensity = p.sun;
    for (const l of lamps) l.intensity = p.lamp;
    for (const d of decor) d.mat.color.setHex(p[d.key] as number);
    renderer.toneMappingExposure = dark ? 1.15 : 1.05;
  };
  applyTheme();

  // Boucle
  let labelCb: ((l: LabelPos[]) => void) | null = null;
  let raf = 0;
  let last = performance.now();
  let visible = true;
  const io = new IntersectionObserver(([e]) => (visible = e.isIntersecting));
  io.observe(container);
  const tmp = new THREE.Vector3();
  let lastLabels = 0;

  const frame = (nowMs: number) => {
    raf = requestAnimationFrame(frame);
    if (!visible || document.hidden) {
      last = nowMs;
      return;
    }
    const dt = Math.min(0.05, (nowMs - last) / 1000);
    last = nowMs;
    const t = nowMs / 1000;
    life(t);

    for (const ride of [...rides.values()]) if (ride.car.path.length) ride.car.step(dt);
    tyrant(t);
    ceoRoutine(t);
    deliver(t);
    animateHearts(t);
    for (const person of people.values()) {
      if (person.mode === "walk" && person.path.length) {
        const target = person.path[0];
        const dx = target.x - person.pos.x;
        const dz = target.z - person.pos.z;
        const dist = Math.hypot(dx, dz);
        const step = 1.35 * dt;
        if (dist <= step) {
          person.pos = { ...target };
          person.path.shift();
        } else {
          person.pos = { x: person.pos.x + (dx / dist) * step, z: person.pos.z + (dz / dist) * step };
          const want = Math.atan2(dx, dz);
          let diff = want - person.yaw;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          person.yaw += diff * Math.min(1, dt * 10);
        }
        if (!person.path.length) {
          if (person.after === "leave") {
            person.mode = "stand";
            person.lingerUntil = Number.POSITIVE_INFINITY;
            const cb = person.onLeave;
            person.onLeave = null;
            cb?.();
          } else if (person.after === "sit") {
            person.mode = "sit";
            person.yaw = deskYaw(person.studying ? "conseil_business" : person.id);
            if (person.cup) person.cup.visible = false;
          } else if (person.after === "relax") {
            person.mode = "relax";
            person.yaw = person.sofa !== null ? SOFA_SEATS[person.sofa].yaw : Math.PI;
          } else if (person.after === "eat") {
            person.mode = "eat";
            person.yaw = lunchSpot(person).yaw;
            plates[person.lunchSeat].visible = true;
          } else {
            person.mode = person.faceYaw !== null && Math.random() < 0.7 ? "talk" : "stand";
            if (person.faceYaw !== null) person.yaw = person.faceYaw;
            person.lingerUntil = t + (person.lingerUntil || 5);
            if (person.onArrive) {
              person.mode = "talk";
              const cb = person.onArrive;
              person.onArrive = null;
              cb();
            }
          }
        }
      } else if (person.id !== "florian" && (person.mode === "stand" || person.mode === "talk") && t > person.lingerUntil) {
        if (person.presence === "lunch") send(person, lunchSpot(person).seat, "eat");
        else send(person, person.id === "ceo" ? CEO.seat : seatOf(person.id), "sit");
      }
      if (person.jolt) {
        person.joltK = Math.max(0, 1 - (t - person.jolt) / 0.8);
        if (!person.joltK) person.jolt = 0;
      }
      person.root.position.set(person.pos.x, 0, person.pos.z);
      person.root.rotation.y = person.yaw;
      person.pose(t + person.pos.x * 0.37);
    }

    if (anim) {
      const k = Math.min(1, (nowMs - anim.t0) / 900);
      const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
      camera.position.lerpVectors(anim.fromPos, anim.toPos, e);
      controls.target.lerpVectors(anim.fromTarget, anim.toTarget, e);
      camera.lookAt(controls.target);
      if (k >= 1) anim = null;
    }
    updateCutaways();
    clock.update();
    // Petit balancement automatique de la caméra entre deux bornes.
    if (controls.autoRotate) {
      const az = controls.getAzimuthalAngle();
      if (az > 0.5) autoDir = -1;
      if (az < -0.5) autoDir = 1;
      controls.autoRotateSpeed = 0.18 * autoDir;
    }
    if (preview) {
      // Aperçu : léger mouvement de caméra, comme filmé à l'épaule.
      camera.position.set(-4.4 + Math.sin(t * 0.25) * 0.2, 2.7 + Math.sin(t * 0.33) * 0.06, -1.2);
      camera.lookAt(controls.target);
    } else if (!anim && !focused) {
      controls.update();
      // On reste au-dessus du bureau : le point visé ne sort pas des murs.
      const tg = controls.target;
      const cx = Math.min(9, Math.max(-9.5, tg.x));
      const cz = Math.min(4.5, Math.max(-6.8, tg.z));
      const cy = Math.min(1.6, Math.max(0, tg.y));
      if (cx !== tg.x || cz !== tg.z || cy !== tg.y) {
        const shift = new THREE.Vector3(cx - tg.x, cy - tg.y, cz - tg.z);
        tg.add(shift);
        camera.position.add(shift);
      }
    }
    composer.render(dt);

    if (labelCb && nowMs - lastLabels > 33) {
      lastLabels = nowMs;
      const rect = { w: container.clientWidth, h: container.clientHeight };
      labelCb(
        [...people.values()].map((x) => {
          tmp.copy(x.headWorld).project(camera);
          return { id: x.id, x: ((tmp.x + 1) / 2) * rect.w, y: ((1 - tmp.y) / 2) * rect.h, visible: tmp.z < 1 && x.root.visible };
        }),
      );
    }
  };
  raf = requestAnimationFrame(frame);

  return {
    setAgents: syncAgents,
    setRoomy: (roomy) => {
      if (preview) return;
      const dir = camera.position.clone().sub(controls.target);
      const dist = roomy ? 25 : 18.4;
      controls.maxDistance = roomy ? 30 : 24;
      // En plein écran, la page ne défile plus : tous les gestes vont au bureau (pincer, glisser à deux doigts, molette).
      controls.enableZoom = roomy;
      renderer.domElement.style.touchAction = roomy ? "none" : "pan-y";
      // Après un zoom sur un tableau, on revient à la vue d'ensemble avant de reculer.
      if (focused) {
        focused = null;
        controls.enabled = true;
        camera.position.copy(home.pos);
        controls.target.copy(home.target);
      }
      animateTo(controls.target.clone().add(dir.setLength(dist)), controls.target.clone());
    },
    zoom: (factor) => {
      if (preview || focused) return;
      controls.autoRotate = false;
      const dir = camera.position.clone().sub(controls.target);
      const len = Math.min(controls.maxDistance, Math.max(controls.minDistance, dir.length() * factor));
      animateTo(controls.target.clone().add(dir.setLength(len)), controls.target.clone());
    },
    recenter: (roomy) => {
      if (preview || focused) return;
      const target = new THREE.Vector3(-0.8, 0.9, -2.4);
      const pos = new THREE.Vector3(6.2, 9.4, 12.4).sub(target).setLength(roomy ? 25 : 18.4).add(target);
      animateTo(pos, target);
    },
    setScreen: (data) => {
      screenTex.dispose();
      screenTex = bigScreenTexture(data, dark);
      screenMat.map = screenTex;
      screenMat.needsUpdate = true;
      const perf = boards.get("perf");
      if (perf) perf.tex = screenTex;
    },
    setBoards: (list) => {
      for (const data of list) {
        const b = boards.get(data.id);
        if (!b || data.id === "perf") continue;
        b.tex.dispose();
        b.tex = boardTexture(data, accent);
        b.mat.map = b.tex;
        b.mat.needsUpdate = true;
      }
    },
    setUpcoming: (rows) => {
      upcomingRows = rows;
      paintUpcoming();
    },
    focus,
    setDark: (d) => {
      dark = d;
      applyTheme();
    },
    handoff: (from, to, text) => {
      const person = people.get(from);
      const other = people.get(to);
      if (!person || !person.root.visible || person.presence !== "present" || reduced) return;
      if (to === "ceo") {
        if (person.mode === "sit") joinCeoLine(person, text);
        return;
      }
      if (!other || !other.root.visible || other.presence !== "present") return;
      // Le collègue se repose au canapé : il a du travail, il retourne à son poste.
      if (other.mode === "relax") {
        leaveSofa(other);
        other.nextIdleAt = performance.now() / 1000 + 90;
        send(other, seatOf(other.id), "sit");
      }
      // On n'apporte son travail qu'à quelqu'un assis à son poste : sinon on attend (2 minutes au plus).
      if (!deliveries.some((d) => d.from === from && d.to === to)) deliveries.push({ from, to, text, until: performance.now() / 1000 + 120 });
    },
    onLabels: (cb) => (labelCb = cb),
    onPick: (cb) => (pickCb = cb),
    onChat: (cb) => (chatCb = cb),
    dispose: () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
      renderer.domElement.removeEventListener("pointerdown", onDown);
      renderer.domElement.removeEventListener("pointerup", onUp);
      renderer.domElement.removeEventListener("pointermove", onMove);
      controls.dispose();
      scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) {
          m.geometry.dispose();
          const mats = Array.isArray(m.material) ? m.material : [m.material];
          mats.forEach((x) => x.dispose());
        }
      });
      screenTex.dispose();
      brandTex.dispose();
      for (const b of boards.values()) b.tex.dispose();
      envTex.dispose();
      composer.dispose();
      window.clearInterval(upTimer);
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
