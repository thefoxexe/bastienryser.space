// Moteur 3D du bureau (three.js) : décor, personnages articulés, déplacements et animations.
// Le composant React lui donne l'état réel des agents ; le moteur décide des gestes et des trajets.
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";

export type EngineAgent = { id: string; name: string; color: string; status: "working" | "waiting" | "idle" | "alert" | "off" };
export type ScreenData = { allTime: string; month: string; mrr: string | null; kpis: { label: string; value: string }[]; spark: number[] };
export type LabelPos = { id: string; x: number; y: number; visible: boolean };

type Mode = "sit" | "walk" | "stand" | "talk";
type V2 = { x: number; z: number };

// ---------------------------------------------------------------------------
// Plan du bureau (mètres). Caméra devant (z positif), mur du fond à z = -7, mur de gauche à x = -10.
// ---------------------------------------------------------------------------

const AISLE_Z = -2.35;
const CEO = { desk: { x: -7.2, z: -4.9 }, seat: { x: -7.2, z: -5.75 }, visit: { x: -7.2, z: -3.55 }, door: { x: -5.3, z: -2.1 } };
const DESKS: Record<string, { x: number; z: number }> = {
  chercheur: { x: -1.6, z: -4.4 },
  analyste: { x: 1.5, z: -4.4 },
  commercial: { x: 4.6, z: -4.4 },
  courrier: { x: 1.5, z: 0.9 },
  community: { x: 4.6, z: 0.9 },
};
const COFFEE = { x: 8.6, z: -5.2 };
const TABLE = { x: -6.3, z: 1.5 };
const LOUNGE = { x: 8.2, z: 1.2 };

const seatOf = (id: string): V2 => {
  const d = DESKS[id];
  return d ? { x: d.x, z: d.z - 0.82 } : CEO.seat;
};
const visitOf = (id: string): V2 => {
  if (id === "ceo") return CEO.visit;
  const d = DESKS[id];
  return { x: d.x + 1.05, z: d.z + 0.95 };
};

function route(from: V2, to: V2): V2[] {
  const inCeo = (p: V2) => p.x < -4.1 && p.z < -2;
  const pts: V2[] = [];
  if (inCeo(from)) pts.push({ x: CEO.door.x, z: -3.2 }, CEO.door, { x: CEO.door.x, z: AISLE_Z });
  else pts.push({ x: from.x, z: AISLE_Z });
  if (inCeo(to)) pts.push({ x: CEO.door.x, z: AISLE_Z }, CEO.door, { x: CEO.door.x, z: -3.2 });
  else pts.push({ x: to.x, z: AISLE_Z });
  pts.push(to);
  return pts;
}

// ---------------------------------------------------------------------------
// Palette selon le thème
// ---------------------------------------------------------------------------

function palette(dark: boolean) {
  return dark
    ? { bg: 0x0b0c0e, floor: 0x4a3f34, floor2: 0x1d1b19, wall: 0x2c2f34, desk: 0x8a6a4c, deskTop: 0x4a4540, chair: 0x2b2d31, glass: 0x9fc6ff, rug: 0x3a3530, hemi: 0.8, sun: 1.1, lamp: 2.4 }
    : { bg: 0xf3f1ee, floor: 0xd9c3a3, floor2: 0xe8e2d8, wall: 0xf7f6f3, desk: 0xc9a27a, deskTop: 0xf2ede6, chair: 0x3a3d42, glass: 0xbfd8ff, rug: 0xd8d2c8, hemi: 1.0, sun: 1.6, lamp: 0.7 };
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
  after: "sit" | "linger" = "sit";
  lingerUntil = 0;
  nextIdleAt = 0;
  faceYaw: number | null = null;
  pickables: THREE.Object3D[] = [];
  screen: THREE.MeshStandardMaterial | null = null;
  status: EngineAgent["status"] = "idle";

  constructor(
    public id: string,
    color: number,
    skin: number,
    hair: number,
    seat: V2,
    opts: { suit?: boolean } = {},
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
    const chest = new THREE.Mesh(new RoundedBoxGeometry(0.46, 0.56, 0.28, 3, 0.11), cloth);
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
    for (const side of [-1, 1]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.018, 8, 8), mat(0x1a1a1a, 0.3));
      eye.position.set(side * 0.06, 0.12, 0.155);
      this.head.add(eye);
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
    if (this.mode === "walk") {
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
      const working = this.status === "working" || this.status === "alert";
      // Bras vers le clavier ; frappe rapide quand il travaille.
      al.shoulder.rotation.x = -0.75;
      ar.shoulder.rotation.x = -0.75;
      al.elbow.rotation.x = -0.75;
      ar.elbow.rotation.x = -0.75;
      if (working) {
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
    this.hips.position.y = hipsY;
    this.torso.rotation.x = lean;
    const breathe = 1 + Math.sin(t * 2.2 + this.pos.x) * 0.012;
    this.torso.scale.set(1, breathe, 1);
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
  const glow = new THREE.Mesh(new THREE.PlaneGeometry(0.56, 0.32), screenMat);
  glow.position.set(0, 1.08, -0.155);
  const stand = box(0.05, 0.2, 0.05, 0x1b1d20);
  stand.position.set(0, 0.86, -0.18);
  const keyboard = box(0.42, 0.02, 0.14, 0xdedad4, 0.01);
  keyboard.position.set(0, 0.79, -0.32 + 0.0);
  const mug = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.04, 0.1, 14), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4 }));
  mug.position.set(w / 2 - 0.25, 0.83, 0.1);
  const papers = box(0.24, 0.015, 0.32, 0xfafafa, 0.005);
  papers.position.set(-w / 2 + 0.3, 0.79, 0.12);
  papers.rotation.y = 0.2;
  g.add(frame, screen, glow, stand, keyboard, mug, papers);
  return { group: g, screen: screenMat };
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
  x.fillText("PERFORMANCES", 64, 84);
  x.fillStyle = "#9aa0a6";
  x.font = `500 32px ${font}`;
  x.fillText("Encaissé depuis toujours", 64, 160);
  x.fillStyle = "#ffffff";
  x.font = `700 118px ${font}`;
  x.fillText(data.allTime, 60, 280);
  x.font = `500 34px ${font}`;
  x.fillStyle = "#9aa0a6";
  x.fillText("Ce mois", 64, 350);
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

// ---------------------------------------------------------------------------
// Moteur
// ---------------------------------------------------------------------------

export type OfficeEngine = {
  setAgents: (agents: EngineAgent[]) => void;
  setScreen: (data: ScreenData) => void;
  setDark: (dark: boolean) => void;
  /** Un agent va porter son travail à un autre (ou au CEO), puis revient à son poste. */
  handoff: (from: string, to: string) => void;
  onLabels: (cb: (labels: LabelPos[]) => void) => void;
  onPick: (cb: (id: string | null) => void) => void;
  onChat: (cb: (id: string, text: string | null) => void) => void;
  dispose: () => void;
};

export function createOffice(container: HTMLElement, init: { agents: EngineAgent[]; screen: ScreenData; dark: boolean }): OfficeEngine {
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
  controls.enablePan = false;
  controls.minDistance = 10;
  controls.maxDistance = 24;
  controls.minPolarAngle = 0.45;
  controls.maxPolarAngle = 1.12;
  controls.minAzimuthAngle = -0.9;
  controls.maxAzimuthAngle = 0.9;
  controls.autoRotate = !reduced;
  controls.autoRotateSpeed = 0.18;
  controls.enableZoom = false;
  let autoDir = 1;

  // Lumières
  const hemi = new THREE.HemisphereLight(0xffffff, 0xb9a58c, p.hemi);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff3e0, p.sun);
  sun.position.set(-8, 16, 10);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -14;
  sun.shadow.camera.right = 14;
  sun.shadow.camera.top = 12;
  sun.shadow.camera.bottom = -12;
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
  const wallBack = new THREE.Mesh(new RoundedBoxGeometry(20.4, 3.6, 0.3, 2, 0.06), themed("wall", 0.95));
  wallBack.position.set(0, 1.8, -7.15);
  wallBack.receiveShadow = true;
  world.add(wallBack);
  const wallLeft = new THREE.Mesh(new RoundedBoxGeometry(0.3, 3.6, 11.9, 2, 0.06), themed("wall", 0.95));
  wallLeft.position.set(-10.15, 1.8, -1.25);
  wallLeft.receiveShadow = true;
  world.add(wallLeft);
  // Fenêtres lumineuses
  for (const x of [-1.5, 3.5, 8]) {
    const win = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 1.6), new THREE.MeshBasicMaterial({ color: dark ? 0x1b2a3c : 0xdcecff }));
    win.position.set(x, 2.05, -6.99);
    world.add(win);
  }
  for (const z of [-4.6, 1.6]) {
    const win = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 1.6), new THREE.MeshBasicMaterial({ color: dark ? 0x1b2a3c : 0xdcecff }));
    win.position.set(-9.99, 2.05, z);
    win.rotation.y = Math.PI / 2;
    world.add(win);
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
  for (const [x, z, w, d] of [
    [-4, -4.6, 0.06, 5],
    [-8, -2.1, 4.2, 0.06],
    [-4.3, -2.1, 0.6, 0.06],
  ]) {
    const top = new THREE.Mesh(new THREE.BoxGeometry(w, 0.035, d), frameMat);
    top.position.set(x, 2.6, z);
    world.add(top);
  }

  // Grand écran derrière le CEO
  let screenTex = bigScreenTexture(init.screen, dark);
  const screenMat = new THREE.MeshBasicMaterial({ map: screenTex, toneMapped: false });
  const bigScreen = new THREE.Mesh(new THREE.PlaneGeometry(5.3, 2.98), screenMat);
  bigScreen.position.set(-7.05, 1.95, -6.96);
  const bezel = box(5.5, 3.16, 0.08, 0x111214, 0.05, 0.3);
  bezel.position.set(-7.05, 1.95, -7.01);
  world.add(bezel, bigScreen);
  const screenGlow = new THREE.PointLight(0x7fe6a5, 0.6, 6, 2);
  screenGlow.position.set(-7.1, 1.9, -6.2);
  scene.add(screenGlow);

  // Mobilier
  const ceoDesk = desk(p, true);
  ceoDesk.group.position.set(CEO.desk.x, 0, CEO.desk.z);
  world.add(ceoDesk.group);
  ceoDesk.screen.emissive.setHex(0x6fb8ff);
  ceoDesk.screen.emissiveIntensity = 1.2;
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
  world.add(plant(-9.3, -6.4, 1.1), plant(-4.6, -6.4, 0.9));

  const deskScreens = new Map<string, THREE.MeshStandardMaterial>();
  for (const [id, d] of Object.entries(DESKS)) {
    const dsk = desk(p);
    dsk.group.position.set(d.x, 0, d.z);
    world.add(dsk.group);
    deskScreens.set(id, dsk.screen);
    const ch = chair(p.chair);
    ch.position.set(d.x, 0, d.z - 0.92);
    world.add(ch);
  }
  // Table de réunion, café, coin détente, tableau blanc
  const table = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 0.95, 0.06, 40), new THREE.MeshStandardMaterial({ color: p.deskTop, roughness: 0.4 }));
  table.position.set(TABLE.x, 0.74, TABLE.z);
  table.castShadow = true;
  const tableFoot = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.35, 0.72, 16), frameMat);
  tableFoot.position.set(TABLE.x, 0.36, TABLE.z);
  world.add(table, tableFoot);
  for (let i = 0; i < 4; i++) {
    const c = chair(p.chair);
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    c.position.set(TABLE.x + Math.sin(a) * 1.35, 0, TABLE.z + Math.cos(a) * 1.35);
    c.rotation.y = a + Math.PI;
    world.add(c);
  }
  const coffee = box(0.7, 1.15, 0.55, 0x2b2e33, 0.06, 0.35);
  coffee.position.set(COFFEE.x + 0.6, 0.58, COFFEE.z - 0.9);
  const counter = box(2.4, 0.9, 0.7, p.deskTop, 0.04);
  counter.position.set(COFFEE.x, 0.45, COFFEE.z - 1.0);
  world.add(counter, coffee);
  const coffeeLight = new THREE.Mesh(new THREE.CircleGeometry(0.05, 12), new THREE.MeshBasicMaterial({ color: 0x3ddc70 }));
  coffeeLight.position.set(COFFEE.x + 0.6, 0.95, COFFEE.z - 0.62);
  world.add(coffeeLight);
  const lounge = box(2.6, 0.42, 0.9, dark ? 0x4a3f38 : 0xc8b8a6, 0.16);
  lounge.position.set(LOUNGE.x, 0.28, LOUNGE.z + 0.6);
  const loungeBack = box(2.6, 0.5, 0.22, dark ? 0x4a3f38 : 0xc8b8a6, 0.1);
  loungeBack.position.set(LOUNGE.x, 0.66, LOUNGE.z + 1.0);
  const lowTable = box(1.2, 0.35, 0.6, p.desk, 0.05);
  lowTable.position.set(LOUNGE.x, 0.18, LOUNGE.z - 0.5);
  world.add(lounge, loungeBack, lowTable);
  const board = box(2.4, 1.3, 0.05, 0xffffff, 0.02, 0.2);
  board.position.set(-1.5, 1.7, -6.95);
  world.add(board);
  for (let i = 0; i < 4; i++) {
    const note = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.3), new THREE.MeshBasicMaterial({ color: [0xffe08a, 0x9fd4ff, 0xffb3c7, 0xb9f0c4][i] }));
    note.position.set(-2.3 + i * 0.5, 1.75 + (i % 2) * 0.25, -6.92);
    note.rotation.z = (i - 1.5) * 0.08;
    world.add(note);
  }
  world.add(plant(9.4, -6.3, 1.2), plant(9.4, 3.9, 1.1), plant(-9.4, 3.9, 1.0), plant(-1.4, 3.9, 0.9), plant(6.4, -6.4, 0.8));

  // Personnages
  const people = new Map<string, Person>();
  const ceo = new Person("ceo", 0x24272c, SKINS[0], HAIRS[0], CEO.seat, { suit: true });
  ceo.status = "working";
  ceo.root.rotation.y = 0;
  scene.add(ceo.root);
  people.set("ceo", ceo);

  function syncAgents(list: EngineAgent[]) {
    list.forEach((a, i) => {
      if (!DESKS[a.id]) return;
      let person = people.get(a.id);
      if (!person) {
        person = new Person(a.id, new THREE.Color(a.color).getHex(), SKINS[(i + 1) % SKINS.length], HAIRS[(i + 2) % HAIRS.length], seatOf(a.id));
        person.nextIdleAt = performance.now() / 1000 + 5 + Math.random() * 15;
        scene.add(person.root);
        people.set(a.id, person);
      }
      person.status = a.status;
      const scr = deskScreens.get(a.id);
      if (scr) {
        const on = a.status === "working" || a.status === "alert";
        scr.emissive.setHex(a.status === "alert" ? 0xff4d4d : on ? 0x58e08f : a.status === "off" ? 0x000000 : 0x3a5f88);
        scr.emissiveIntensity = on ? 1.5 : 0.6;
      }
    });
  }
  syncAgents(init.agents);

  const send = (person: Person, to: V2, after: Person["after"], linger = 0, faceYaw: number | null = null) => {
    if (reduced) return;
    person.path = route(person.pos, to);
    person.after = after;
    person.lingerUntil = linger;
    person.faceYaw = faceYaw;
    person.mode = "walk";
  };

  let chatCb: ((id: string, text: string | null) => void) | null = null;
  const say = (id: string, text: string, ms: number) => {
    chatCb?.(id, text);
    window.setTimeout(() => chatCb?.(id, null), ms);
  };

  // Vie de bureau : café, réunion à deux, détente — seulement pour ceux qui n'ont rien à faire.
  function life(now: number) {
    const free = [...people.values()].filter((x) => x.id !== "ceo" && (x.status === "idle" || x.status === "waiting") && x.mode === "sit" && now > x.nextIdleAt);
    if (!free.length) return;
    const a = free[Math.floor(Math.random() * free.length)];
    a.nextIdleAt = now + 30 + Math.random() * 40;
    const partner = free.find((b) => b !== a);
    const r = Math.random();
    if (partner && r < 0.45) {
      partner.nextIdleAt = a.nextIdleAt;
      send(a, { x: TABLE.x - 0.85, z: TABLE.z + 0.75 }, "linger", 11, Math.PI * 0.75);
      send(partner, { x: TABLE.x + 0.85, z: TABLE.z + 0.75 }, "linger", 11, -Math.PI * 0.75);
      window.setTimeout(() => say(a.id, "On fait le point ?", 3500), 5200);
    } else if (r < 0.8) {
      send(a, { x: COFFEE.x - 0.4 + Math.random() * 0.6, z: COFFEE.z + 0.1 }, "linger", 7, Math.PI);
      window.setTimeout(() => say(a.id, "Pause café", 2500), 4200);
    } else {
      send(a, { x: LOUNGE.x - 0.6 + Math.random() * 1.2, z: LOUNGE.z - 0.1 }, "linger", 9, 0);
    }
  }

  // Interaction : survol et clic sur un personnage
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  let pickCb: ((id: string | null) => void) | null = null;
  let downAt = { x: 0, y: 0 };
  const onDown = (e: PointerEvent) => {
    downAt = { x: e.clientX, y: e.clientY };
    controls.autoRotate = false;
  };
  const onUp = (e: PointerEvent) => {
    if (Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 6) return;
    const rect = renderer.domElement.getBoundingClientRect();
    pointer.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObjects([...people.values()].flatMap((x) => x.pickables), false);
    pickCb?.((hits[0]?.object.userData.agent as string | undefined) ?? null);
  };
  renderer.domElement.addEventListener("pointerdown", onDown);
  renderer.domElement.addEventListener("pointerup", onUp);

  // Taille
  const resize = () => {
    const w = container.clientWidth;
    const h = container.clientHeight;
    renderer.setSize(w, h, false);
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
          if (person.after === "sit") {
            person.mode = "sit";
            person.yaw = 0;
          } else {
            person.mode = person.faceYaw !== null && Math.random() < 0.7 ? "talk" : "stand";
            if (person.faceYaw !== null) person.yaw = person.faceYaw;
            person.lingerUntil = t + (person.lingerUntil || 5);
          }
        }
      } else if ((person.mode === "stand" || person.mode === "talk") && t > person.lingerUntil) {
        send(person, person.id === "ceo" ? CEO.seat : seatOf(person.id), "sit");
      }
      person.root.position.set(person.pos.x, 0, person.pos.z);
      person.root.rotation.y = person.yaw;
      person.pose(t + person.pos.x * 0.37);
    }

    // Petit balancement automatique de la caméra entre deux bornes.
    if (controls.autoRotate) {
      const az = controls.getAzimuthalAngle();
      if (az > 0.5) autoDir = -1;
      if (az < -0.5) autoDir = 1;
      controls.autoRotateSpeed = 0.18 * autoDir;
    }
    controls.update();
    renderer.render(scene, camera);

    if (labelCb && nowMs - lastLabels > 33) {
      lastLabels = nowMs;
      const rect = { w: container.clientWidth, h: container.clientHeight };
      labelCb(
        [...people.values()].map((x) => {
          tmp.copy(x.headWorld).project(camera);
          return { id: x.id, x: ((tmp.x + 1) / 2) * rect.w, y: ((1 - tmp.y) / 2) * rect.h, visible: tmp.z < 1 };
        }),
      );
    }
  };
  raf = requestAnimationFrame(frame);

  return {
    setAgents: syncAgents,
    setScreen: (data) => {
      screenTex.dispose();
      screenTex = bigScreenTexture(data, dark);
      screenMat.map = screenTex;
      screenMat.needsUpdate = true;
    },
    setDark: (d) => {
      dark = d;
      applyTheme();
    },
    handoff: (from, to) => {
      const person = people.get(from);
      if (!person || person.mode !== "sit") return;
      const target = visitOf(to);
      send(person, target, "linger", 6, to === "ceo" ? Math.PI : Math.PI * 0.85);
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
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
