// Three.js scene for the bowler pitch map: a fixed broadcast-style camera behind the
// bowler, the four length zones painted on the strip, a "BOWLER'S LENGTH %" stack
// beside it and one 3D ball resting on each pitching point. Framework-free so the
// modal only mounts it and calls dispose() when it closes.
import * as THREE from 'three';

export type PitchMapView = 'broadcast' | 'top';
/** Wicket wins over boundary (a ball can't be both in practice, but keep one colour per ball). */
export type PitchMapBallKind = 'wicket' | 'boundary' | 'other';

export interface PitchMapBall {
  id: number;
  over: string;
  batter: string;
  /** e.g. "1 run", "Dot ball", "Four", "Wicket (Bowled)" */
  result: string;
  kind: PitchMapBallKind;
  /** metres from the middle stump, + = the bowler's right (as seen from the bowler's end) */
  x: number;
  /** metres from the batter's line of stumps */
  y: number;
  /** "On the stumps", "Outside off", ... or null when the batter's hand is unknown */
  line: string | null;
}

export interface PitchMapSceneHandle {
  setView: (view: PitchMapView) => void;
  /** Play the balls' drop-in again (used when the pitch goes full screen). */
  replayDrop: () => void;
  dispose: () => void;
}

// Pitch geometry (metres). World: x across (+ = bowler's right), y up, z down the pitch (batter's stumps at z = 0).
const STUMPS = 20.12, HALF = STUMPS / 2, POPPING = 1.22, RETURN = 1.32, PITCH_W = 3.05, WICKET_H = 0.711, STUMP_X = 0.1143;
const R = 0.036 * 3;                                                   // balls drawn 3x real size so they read from the camera
// Same bands as the backend's LENGTH_BANDS (utils/pitchMap.ts). Colours avoid the ball
// colours (red wickets, orange boundaries, indigo others) so the balls stand out.
const ZONES = [
  { name: 'YORKER', label: 'Yorker', range: '0–2 m', from: 0, to: 2, color: '#C99528', tint: '#E9C46A', ink: '#6E4F0E', labelZ: (POPPING + 2) / 2 },
  { name: 'FULL', label: 'Full', range: '2–6 m', from: 2, to: 6, color: '#0891B2', tint: '#93D3E3', ink: '#0B5566', labelZ: 4 },
  { name: 'GOOD', label: 'Good', range: '6–8 m', from: 6, to: 8, color: '#1F9D6B', tint: '#86D4AE', ink: '#0E5A3C', labelZ: 7 },
  { name: 'SHORT', label: 'Short', range: '8 m +', from: 8, to: HALF, color: '#64748B', tint: '#8E9FBA', ink: '#334155', labelZ: (8 + HALF) / 2 },
];
export type PitchMapZone = (typeof ZONES)[number];
export const zoneOf = (y: number) => (y < 2 ? ZONES[0] : y < 6 ? ZONES[1] : y < 8 ? ZONES[2] : ZONES[3]);
/** Share of balls per length zone; percentages use the largest remainder so they sum to 100. */
export function lengthShares(balls: Pick<PitchMapBall, 'y'>[]): { zone: PitchMapZone; count: number; pct: number }[] {
  const counts = ZONES.map((zn) => balls.filter((b) => zoneOf(b.y) === zn).length);
  const pcts = ZONES.map(() => 0);
  if (balls.length) {
    const raw = counts.map((n) => (100 * n) / balls.length);
    raw.forEach((r, i) => { pcts[i] = Math.floor(r); });
    let left = 100 - pcts.reduce((a, b) => a + b, 0);
    raw.map((r, i) => [r - pcts[i], i]).sort((a, b) => b[0] - a[0]).forEach(([, i]) => { if (left-- > 0) pcts[i]++; });
  }
  return ZONES.map((zone, i) => ({ zone, count: counts[i], pct: pcts[i] }));
}
/** App accent colours: red-pink wickets, orange boundaries (as on the wagon wheel), indigo for the rest. */
export const BALL_COLORS: Record<PitchMapBallKind, string> = { wicket: '#E80748', boundary: '#F97316', other: '#5D5FEF' };
const BALL_SEAMS: Record<PitchMapBallKind, string> = { wicket: '#F7F1E6', boundary: '#FFF1E2', other: '#DCDDFF' };
const DEFAULT_FONT = '"Manrope", "Inter", "Helvetica Neue", Arial, sans-serif';
// The length % blocks keep the condensed broadcast type of the first version.
const TILE_FONT = '"Avenir Next Condensed", "DIN Condensed", "Roboto Condensed", "Arial Narrow", "Helvetica Neue", Arial, sans-serif';
// Broadcast: behind the bowler, room on the right for the length % blocks.
// Top: straight down, same direction as broadcast (batter's stumps at the top), showing the
// batter's half (behind the stumps to just past halfway), where every ball lands. The whole
// 20 m pitch upright in a wide frame would be a thin strip. Its distance (r) is fitted to
// the frame's shape, see topDistance().
const VIEWS: Record<PitchMapView, { target: [number, number, number]; r: number; theta: number; phi: number; fov: number }> = {
  broadcast: { target: [0.42, 0, 6.6], r: 13.6, theta: 0, phi: 0.98, fov: 33 },
  top: { target: [0, 0, 4.8], r: 22, theta: 0, phi: 0.001, fov: 34 },
};
// What the top view must show: z ≈ -1.6 (the BOWLER'S LENGTH % block) to ≈ 11.2 (past
// halfway) up and down, and the distance labels to the length blocks across.
const TOP_FIT = { across: 9, upDown: 13.8 };
// The top-view camera is further away than broadcast, so the balls and the length blocks
// are drawn larger (by these factors) to stay readable.
const TOP_SCALE = { ball: 1.4, tile: 1.3 };
const LIMIT = { theta: 0.07, phiUp: 0.07, phiDown: 0.05 };             // how far a drag may tilt the broadcast view

interface SceneOptions {
  stage: HTMLElement;
  card: HTMLElement;
  balls: PitchMapBall[];
  /** CSS font-family for the text painted into the scene (zone names, distances). */
  font?: string;
}

/**
 * Throws when WebGL is unavailable (e.g. the browser fell back to software rendering
 * and refused a context); the caller shows a message instead. Anything created before
 * a failure is released before the error is rethrown.
 */
export function createPitchMapScene(opts: SceneOptions): PitchMapSceneHandle {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  try {
    return buildScene(renderer, opts);
  } catch (err) {
    renderer.setAnimationLoop(null);
    renderer.dispose();
    renderer.forceContextLoss();
    renderer.domElement.remove();
    throw err;
  }
}

function buildScene(renderer: THREE.WebGLRenderer, { stage, card, balls, font }: SceneOptions): PitchMapSceneHandle {
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const FONT = font || DEFAULT_FONT;

  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1.0;
  stage.append(renderer.domElement);
  const el = renderer.domElement;
  el.style.touchAction = 'none';
  const maxTex = renderer.capabilities.maxTextureSize;
  const aniso = renderer.capabilities.getMaxAnisotropy();

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#1f4a26');
  scene.fog = new THREE.Fog('#1f4a26', 34, 70);
  const camera = new THREE.PerspectiveCamera(30, 16 / 9, 0.1, 200);

  // Lights: soft sky fill plus a high sun behind the camera's left shoulder.
  scene.add(new THREE.HemisphereLight('#EAF2FF', '#3A5A2A', 1.35));
  const sun = new THREE.DirectionalLight('#FFF6E6', 2.6);
  sun.position.set(-7, 16, 20);
  sun.target.position.set(0, 0, 5);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -6, right: 6, top: 9, bottom: -9, near: 2, far: 50 });
  sun.shadow.radius = 3;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.01;
  scene.add(sun, sun.target);

  const textures: THREE.Texture[] = [];
  function canvasTex(w: number, h: number, draw: (g: CanvasRenderingContext2D, w: number, h: number) => void) {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    draw(c.getContext('2d')!, w, h);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = aniso;
    textures.push(t);
    return t;
  }
  // Deterministic noise so every open looks the same.
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  function grain(g: CanvasRenderingContext2D, w: number, h: number, amt: number) {
    const img = g.getImageData(0, 0, w, h), d = img.data;
    for (let i = 0; i < d.length; i += 4) { const n = (rnd() - 0.5) * amt; d[i] += n; d[i + 1] += n; d[i + 2] += n * 0.8; }
    g.putImageData(img, 0, 0);
  }

  // Environment for the glossy balls: a sky dome with two stadium-light panels.
  let envTarget: THREE.WebGLRenderTarget | null = null;
  {
    const env = new THREE.Scene();
    const skyTex = canvasTex(16, 256, (g) => {
      const gr = g.createLinearGradient(0, 0, 0, 256);
      gr.addColorStop(0, '#dfeaff'); gr.addColorStop(0.48, '#9fb6d6'); gr.addColorStop(0.52, '#3f6a3a'); gr.addColorStop(1, '#1d3a1c');
      g.fillStyle = gr; g.fillRect(0, 0, 16, 256);
    });
    env.add(new THREE.Mesh(new THREE.SphereGeometry(50, 32, 16), new THREE.MeshBasicMaterial({ map: skyTex, side: THREE.BackSide })));
    for (const [x, y, z, s] of [[-22, 30, 26, 14], [26, 24, -18, 10]]) {
      const p = new THREE.Mesh(new THREE.PlaneGeometry(s, s * 0.45), new THREE.MeshBasicMaterial({ color: new THREE.Color(6, 6, 5.6), side: THREE.DoubleSide }));
      p.position.set(x, y, z); p.lookAt(0, 0, 0); env.add(p);
    }
    const pm = new THREE.PMREMGenerator(renderer);
    envTarget = pm.fromScene(env, 0.03);
    scene.environment = envTarget.texture;
    pm.dispose();
    disposeTree(env);
  }

  // ── Outfield: mown stripes ──
  const grassTex = canvasTex(1024, 1024, (g, w, h) => {
    const stripes = 8;
    for (let i = 0; i < stripes; i++) { g.fillStyle = i % 2 ? '#2a5c2b' : '#326b32'; g.fillRect(0, (i * h) / stripes, w, h / stripes); }
    for (let i = 0; i < 260; i++) {
      const x = rnd() * w, y = rnd() * h, r = 30 + rnd() * 120, rg = g.createRadialGradient(x, y, 0, x, y, r);
      rg.addColorStop(0, rnd() < 0.5 ? 'rgba(120,150,60,0.07)' : 'rgba(10,30,10,0.08)'); rg.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = rg; g.fillRect(x - r, y - r, 2 * r, 2 * r);
    }
    for (let i = 0; i < 26000; i++) {
      const x = rnd() * w, y = rnd() * h, l = 2 + rnd() * 5;
      g.strokeStyle = rnd() < 0.5 ? `rgba(190,230,150,${rnd() * 0.10})` : `rgba(10,40,10,${rnd() * 0.14})`;
      g.lineWidth = 1; g.beginPath(); g.moveTo(x, y); g.lineTo(x + (rnd() - 0.5) * 2, y - l); g.stroke();
    }
    grain(g, w, h, 16);
  });
  grassTex.wrapS = grassTex.wrapT = THREE.RepeatWrapping;
  grassTex.repeat.set(160 / 22, 160 / 22);                               // one repeat every 22 m
  const grass = new THREE.Mesh(new THREE.PlaneGeometry(160, 160), new THREE.MeshLambertMaterial({ map: grassTex }));
  grass.rotation.x = -Math.PI / 2; grass.position.set(0, -0.004, HALF); grass.receiveShadow = true; scene.add(grass);

  // ── The strip: one painted texture (clay, zones, stump channel, creases; zone names are decals below) ──
  const STRIP_FROM = -2.4, STRIP_TO = STUMPS + 2.4, STRIP_LEN = STRIP_TO - STRIP_FROM;
  const PW = 1024, PH = Math.min(8192, maxTex);
  const sx = PW / PITCH_W, sz = PH / STRIP_LEN;
  const X = (x: number) => (x + PITCH_W / 2) * sx, Z = (z: number) => (z - STRIP_FROM) * sz;
  const pitchTex = canvasTex(PW, PH, (g) => {
    g.fillStyle = '#CDB88A'; g.fillRect(0, 0, PW, PH);
    for (let i = 0; i < 1400; i++) {
      const x = rnd() * PW, y = rnd() * PH, r = 20 + rnd() * 140, light = rnd() < 0.5;
      const rg = g.createRadialGradient(x, y, 0, x, y, r);
      rg.addColorStop(0, light ? `rgba(245,232,200,${0.05 + rnd() * 0.08})` : `rgba(130,105,68,${0.04 + rnd() * 0.07})`);
      rg.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = rg; g.fillRect(x - r, y - r, 2 * r, 2 * r);
    }
    for (let i = 0; i < 8; i++) { g.fillStyle = `rgba(255,255,255,${i % 2 ? 0.025 : 0})`; g.fillRect((i * PW) / 8, 0, PW / 8, PH); }
    grain(g, PW, PH, 18);
    // hairline cracks
    g.lineCap = 'round';
    for (let i = 0; i < 520; i++) {
      let x = rnd() * PW, y = rnd() * PH, a = rnd() * Math.PI * 2;
      g.strokeStyle = `rgba(95,72,42,${0.10 + rnd() * 0.14})`; g.lineWidth = 0.8 + rnd() * 1.2;
      g.beginPath(); g.moveTo(x, y);
      for (let k = 0, n = 4 + rnd() * 9; k < n; k++) { a += (rnd() - 0.5) * 1.3; x += Math.cos(a) * (6 + rnd() * 12); y += Math.sin(a) * (6 + rnd() * 12); g.lineTo(x, y); }
      g.stroke();
    }
    // worn footmarks near each popping crease
    for (const [z0, z1] of [[POPPING + 0.1, POPPING + 1.3], [STUMPS - POPPING - 1.6, STUMPS - POPPING - 0.1]]) {
      for (let i = 0; i < 40; i++) {
        const x = X((rnd() < 0.5 ? -1 : 1) * (0.25 + rnd() * 0.7)), y = Z(z0 + rnd() * (z1 - z0)), r = 20 + rnd() * 40;
        const rg = g.createRadialGradient(x, y, 0, x, y, r);
        rg.addColorStop(0, 'rgba(120,95,60,0.10)'); rg.addColorStop(1, 'rgba(0,0,0,0)');
        g.fillStyle = rg; g.fillRect(x - r, y - r, 2 * r, 2 * r);
      }
    }
    // length zones tinted into the clay, batter's stumps to halfway
    g.globalCompositeOperation = 'multiply';
    for (const zn of ZONES) { g.globalAlpha = 0.5; g.fillStyle = zn.tint; g.fillRect(0, Z(zn.from), PW, Z(zn.to) - Z(zn.from)); }
    // stump-to-stump channel (±0.15 m: the "on the stumps" line)
    g.globalAlpha = 1; g.fillStyle = 'rgba(70,86,140,0.55)'; g.fillRect(X(-0.15), Z(0), X(0.15) - X(-0.15), Z(STUMPS) - Z(0));
    g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
    g.fillStyle = 'rgba(255,255,255,0.10)'; g.fillRect(X(-0.15), Z(0), 2, Z(STUMPS) - Z(0)); g.fillRect(X(0.15) - 2, Z(0), 2, Z(STUMPS) - Z(0));
    // grass bleeding into the strip edges
    for (const side of [0, 1]) {
      const x0 = side ? PW : 0, x1 = side ? PW - 0.14 * sx : 0.14 * sx, lg = g.createLinearGradient(x0, 0, x1, 0);
      lg.addColorStop(0, 'rgba(70,112,52,0.55)'); lg.addColorStop(1, 'rgba(70,112,52,0)');
      g.fillStyle = lg; g.fillRect(Math.min(x0, x1), 0, Math.abs(x1 - x0), PH);
    }
    // zone boundaries and halfway
    g.fillStyle = 'rgba(255,255,255,0.55)';
    for (const z of [2, 6, 8]) g.fillRect(0, Z(z) - 2, PW, 4);
    g.setLineDash([22, 16]); g.strokeStyle = 'rgba(255,255,255,0.65)'; g.lineWidth = 5;
    g.beginPath(); g.moveTo(0, Z(HALF)); g.lineTo(PW, Z(HALF)); g.stroke(); g.setLineDash([]);
    // distance ticks on the left edge
    g.fillStyle = 'rgba(255,255,255,0.9)';
    for (const z of [2, 4, 6, 8]) g.fillRect(0, Z(z) - 3, 0.32 * sx, 6);
    // creases (5 cm white lines)
    const lw = 0.05 * sz, cw = 0.05 * sx;
    g.fillStyle = '#FBFBF6';
    const hLine = (z: number, x0: number, x1: number) => g.fillRect(X(x0), Z(z) - lw / 2, X(x1) - X(x0), lw);
    const vLine = (x: number, z0: number, z1: number) => g.fillRect(X(x) - cw / 2, Z(Math.min(z0, z1)), cw, Math.abs(Z(z1) - Z(z0)));
    for (const [z, dir] of [[0, 1], [STUMPS, -1]]) {
      hLine(z, -RETURN, RETURN);
      hLine(z + dir * POPPING, -PITCH_W / 2, PITCH_W / 2);
      for (const x of [-RETURN, RETURN]) vLine(x, z + dir * POPPING, z - dir * (2.44 - POPPING));
    }
  });
  const strip = new THREE.Mesh(new THREE.PlaneGeometry(PITCH_W, STRIP_LEN), new THREE.MeshLambertMaterial({ map: pitchTex }));
  strip.rotation.x = -Math.PI / 2; strip.position.set(0, 0, (STRIP_FROM + STRIP_TO) / 2); strip.receiveShadow = true; scene.add(strip);

  // ── Zone names: thin decals lying on the strip, one set per view, cross-faded on view change ──
  // Broadcast: right half of the strip, stretched along the pitch so they read in perspective
  // (same size and place as when they were painted into the strip). Top: same place, larger
  // and unstretched, because the camera looks straight down.
  const fadeIn: THREE.Material[] = [], fadeOut: THREE.Material[] = [];     // top-view / broadcast-only materials
  function decal(w: number, h: number, draw: (g: CanvasRenderingContext2D, W: number, H: number, D: number) => void) {
    const D = 512;                                                       // px per metre
    const tex = canvasTex(Math.round(w * D), Math.round(h * D), (g, W, H) => draw(g, W, H, D));
    const mat = new THREE.MeshLambertMaterial({ map: tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    m.rotation.x = -Math.PI / 2; m.receiveShadow = true;
    return { m, mat };
  }
  for (const zn of ZONES) {
    // broadcast: right-aligned at x = 1.42 m; em 0.23*sz/sx m across, 0.46 m along the pitch
    const x0 = -0.45, x1 = 1.45, depth = 1.0;
    const b = decal(x1 - x0, depth, (g, W, H, D) => {
      const f = ((0.23 * sz) / sx) * D, stretch = (0.46 * D) / f;
      g.textAlign = 'right'; g.textBaseline = 'middle';
      g.translate((1.42 - x0) * D, H / 2); g.scale(1, stretch);
      g.font = `800 ${f}px ${FONT}`;
      g.fillStyle = 'rgba(255,255,255,0.35)'; g.fillText(zn.name, 0, ((3 / sz) * D) / stretch);
      g.globalAlpha = 0.9; g.fillStyle = zn.ink; g.fillText(zn.name, 0, 0);
    });
    b.m.position.set((x0 + x1) / 2, 0.001, zn.labelZ); scene.add(b.m); fadeOut.push(b.mat);
    // top: right-aligned at the same x, 0.3 m type (stays in the right half, clear of the stump line), no stretch
    const t = decal(x1 - x0, depth, (g, _W, H, D) => {
      g.textAlign = 'right'; g.textBaseline = 'middle';
      g.font = `800 ${0.3 * D}px ${FONT}`;
      g.fillStyle = 'rgba(255,255,255,0.45)'; g.fillText(zn.name, (1.42 - x0) * D, H / 2 + 4);
      g.globalAlpha = 0.95; g.fillStyle = zn.ink; g.fillText(zn.name, (1.42 - x0) * D, H / 2);
    });
    t.m.position.set((x0 + x1) / 2, 0.001, zn.labelZ); scene.add(t.m);
    t.mat.opacity = 0; t.m.visible = false; fadeIn.push(t.mat);
  }

  // Popping creases run on past the strip edges onto the grass.
  {
    const mat = new THREE.MeshBasicMaterial({ color: '#F4F4EE' });
    const len = 1.83 - PITCH_W / 2 + 0.25;
    for (const z of [POPPING, STUMPS - POPPING]) for (const s of [-1, 1]) {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(len, 0.05), mat);
      m.rotation.x = -Math.PI / 2; m.position.set(s * (PITCH_W / 2 + len / 2), 0.001, z); scene.add(m);
    }
  }

  // ── Stumps and bails ──
  const wood = new THREE.MeshStandardMaterial({ color: '#F5E7C4', roughness: 0.45, metalness: 0 });
  const tape = new THREE.MeshStandardMaterial({ color: '#1C2E78', roughness: 0.5 });
  for (const z of [0, STUMPS]) {
    const g = new THREE.Group();
    for (const x of [-STUMP_X, 0, STUMP_X]) {
      const s = new THREE.Mesh(new THREE.CylinderGeometry(0.019, 0.017, WICKET_H, 20), wood); s.position.set(x, WICKET_H / 2, 0); s.castShadow = true; g.add(s);
      const band = new THREE.Mesh(new THREE.CylinderGeometry(0.0195, 0.0195, 0.12, 20), tape); band.position.set(x, WICKET_H - 0.16, 0); g.add(band);
    }
    for (const x of [-STUMP_X / 2, STUMP_X / 2]) {
      const b = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.11, 10), wood); b.rotation.z = Math.PI / 2; b.position.set(x, WICKET_H + 0.012, 0); b.castShadow = true; g.add(b);
    }
    g.position.z = z; scene.add(g);
  }

  // ── Distance labels down the left side (billboards that grow towards the camera) ──
  function textSprite(text: string, h: number) {
    const W = 1024, H = 192;
    const tex = canvasTex(W, H, (g) => {
      g.font = `800 150px ${FONT}`; g.textAlign = 'right'; g.textBaseline = 'middle';
      g.shadowColor = 'rgba(0,0,0,0.7)'; g.shadowBlur = 14; g.shadowOffsetY = 5;
      g.fillStyle = '#FFFFFF'; g.fillText(text, W - 16, H / 2 + 8);
    });
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false, toneMapped: false, fog: false }));
    s.scale.set(h * (W / H), h, 1); s.center.set(1, 0.5); s.renderOrder = 20;
    return s;
  }
  for (const [z, t] of [[0, 'STUMPS'], [2, '2m'], [4, '4m'], [6, '6m'], [8, '8m'], [HALF, 'HALFWAY']] as const) {
    const s = textSprite(t, 0.5);
    s.position.set(-PITCH_W / 2 - 0.18, 0.02, z); scene.add(s); fadeOut.push(s.material);
    // top view: the same labels, a little larger (the camera is further away)
    const big = textSprite(t, 0.6);
    big.material.opacity = 0; big.visible = false;
    big.position.set(-PITCH_W / 2 - 0.2, 0.02, z); scene.add(big); fadeIn.push(big.material);
  }
  // Show one set or the other (k = 0 broadcast … 1 top); hidden objects are skipped entirely.
  const fadeObjects = new Map<THREE.Material, THREE.Object3D[]>();
  scene.traverse((o) => {
    const mat = (o as THREE.Mesh).material as THREE.Material | undefined;
    if (mat && (fadeIn.includes(mat) || fadeOut.includes(mat))) fadeObjects.set(mat, [...(fadeObjects.get(mat) ?? []), o]);
  });
  function crossFade(k: number) {
    const apply = (mat: THREE.Material, opacity: number) => {
      mat.opacity = opacity;
      for (const o of fadeObjects.get(mat) ?? []) o.visible = opacity > 0.01;
    };
    fadeOut.forEach((m) => apply(m, 1 - k));
    fadeIn.forEach((m) => apply(m, k));
  }

  // ── BOWLER'S LENGTH % tiles: bevelled slabs standing beside the strip ──
  const pcts = lengthShares(balls).map((s) => s.pct);
  const shade = (hex: string, k: number) => { const c = new THREE.Color(hex); return k < 0 ? c.multiplyScalar(1 + k) : c.lerp(new THREE.Color('#ffffff'), k); };
  function slab({ w, h, d = 0.14, color, draw }: { w: number; h: number; d?: number; color: string; draw: (g: CanvasRenderingContext2D, w: number, h: number) => void }) {
    const face = canvasTex(Math.round(512 * (w / h)), 512, draw);
    const side = (k: number) => new THREE.MeshBasicMaterial({ color: shade(color, k), toneMapped: false });
    const mats = [side(-0.42), side(-0.25), side(0.25), side(-0.55), new THREE.MeshBasicMaterial({ map: face, toneMapped: false }), side(-0.6)];
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mats); m.castShadow = true;
    return m;
  }
  const tileFace = (color: string, label: string) => (g: CanvasRenderingContext2D, W: number, H: number) => {
    const lg = g.createLinearGradient(0, 0, 0, H);
    lg.addColorStop(0, `#${shade(color, 0.28).getHexString()}`); lg.addColorStop(0.5, color); lg.addColorStop(1, `#${shade(color, -0.22).getHexString()}`);
    g.fillStyle = lg; g.fillRect(0, 0, W, H);
    const gl = g.createLinearGradient(0, 0, 0, H * 0.5); gl.addColorStop(0, 'rgba(255,255,255,0.28)'); gl.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gl; g.fillRect(0, 0, W, H * 0.5);
    g.fillStyle = 'rgba(255,255,255,0.65)'; g.fillRect(0, 0, W, 10);
    g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(0, H - 12, W, 12);
    g.strokeStyle = 'rgba(255,255,255,0.35)'; g.lineWidth = 6; g.strokeRect(10, 14, W - 20, H - 30);
    g.font = `800 330px ${TILE_FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.shadowColor = 'rgba(0,0,0,0.55)'; g.shadowBlur = 14; g.shadowOffsetY = 8;
    g.fillStyle = '#FFFFFF'; g.fillText(label, W / 2, H / 2 + 22);
  };
  const TILE_W = 1.05, TILE_H = 0.56, TILE_X = PITCH_W / 2 + 0.28 + TILE_W / 2;
  const tiles = ZONES.map((zn, i) => {
    const t = slab({ w: TILE_W, h: TILE_H, color: zn.color, draw: tileFace(zn.color, `${pcts[i]}%`) });
    t.userData.base = new THREE.Vector3(TILE_X, TILE_H / 2 + 0.08, zn.from === 0 ? 1.0 : (zn.from + zn.to) / 2);
    scene.add(t); return t;
  });
  {
    const head = slab({
      w: 1.5, h: 0.62, d: 0.08, color: '#E8ECF4', draw: (g, W, H) => {
        const lg = g.createLinearGradient(0, 0, 0, H); lg.addColorStop(0, '#FFFFFF'); lg.addColorStop(1, '#D9DFEA');
        g.fillStyle = lg; g.fillRect(0, 0, W, H);
        g.fillStyle = '#0B1A4A'; g.fillRect(0, H - 22, W, 22);
        g.font = `800 200px ${TILE_FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#0B1A4A';
        g.fillText("BOWLER'S", W / 2, H * 0.27); g.fillText('LENGTH %', W / 2, H * 0.67);
      },
    });
    head.userData.base = new THREE.Vector3(TILE_X + 0.02, TILE_H + 0.08 + 0.46, 0.7);
    head.userData.topZ = -0.6;                                          // top view: just above the yorker block
    scene.add(head); tiles.push(head);
  }

  // ── Balls: glossy leather spheres with a seam and a contact shadow ──
  function ballTexture(hex: string, seamHex: string) {
    return canvasTex(1024, 512, (g, W, H) => {
      g.fillStyle = hex; g.fillRect(0, 0, W, H);
      const lg = g.createLinearGradient(0, 0, 0, H); lg.addColorStop(0, 'rgba(255,255,255,0.06)'); lg.addColorStop(1, 'rgba(0,0,0,0.12)');
      g.fillStyle = lg; g.fillRect(0, 0, W, H);
      grain(g, W, H, 14);
      const y = H / 2;
      g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(0, y - 2, W, 4);         // the seam groove
      g.strokeStyle = seamHex; g.lineWidth = 5;
      for (const off of [-13, 13]) for (let x = 0; x < W; x += 16) { g.beginPath(); g.moveTo(x, y + off - 5); g.lineTo(x + 7, y + off + 5); g.stroke(); }
    });
  }
  const ballGeo = new THREE.SphereGeometry(R, 48, 32);
  const shadowTex = canvasTex(256, 256, (g, W) => {
    const rg = g.createRadialGradient(W / 2, W / 2, 0, W / 2, W / 2, W / 2);
    rg.addColorStop(0, 'rgba(0,0,0,0.85)'); rg.addColorStop(0.28, 'rgba(0,0,0,0.55)'); rg.addColorStop(0.6, 'rgba(0,0,0,0.16)'); rg.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = rg; g.fillRect(0, 0, W, W);
  });
  const hiliteTex = canvasTex(256, 256, (g, W) => {
    g.strokeStyle = '#FFFFFF'; g.lineWidth = 12; g.beginPath(); g.arc(W / 2, W / 2, W / 2 - 10, 0, Math.PI * 2); g.stroke();
    const rg = g.createRadialGradient(W / 2, W / 2, 0, W / 2, W / 2, W / 2); rg.addColorStop(0.55, 'rgba(255,255,255,0)'); rg.addColorStop(0.9, 'rgba(255,255,255,0.35)'); rg.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = rg; g.fillRect(0, 0, W, W);
  });
  const flat = (size: number, tex: THREE.Texture, opacity: number, y: number) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity, depthWrite: false, toneMapped: false }));
    m.rotation.x = -Math.PI / 2; m.position.y = y; return m;
  };
  const ballMat = Object.fromEntries((['wicket', 'boundary', 'other'] as const).map((k) => [k,
    new THREE.MeshPhysicalMaterial({ map: ballTexture(BALL_COLORS[k], BALL_SEAMS[k]), roughness: 0.42, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.12, envMapIntensity: 0.9 }),
  ])) as Record<PitchMapBallKind, THREE.MeshPhysicalMaterial>;
  const hitGeo = new THREE.SphereGeometry(R * 2.4, 12, 8);
  const hitMat = new THREE.MeshBasicMaterial({ visible: false });
  const marks = balls.map((b, i) => {
    const ball = new THREE.Mesh(ballGeo, ballMat[b.kind]);
    ball.castShadow = true;
    const group = new THREE.Group();
    const shadow = flat(R * 3.2, shadowTex, 0.8, 0.003);
    const hilite = flat(R * 4.2, hiliteTex, 0, 0.005);
    const hitArea = new THREE.Mesh(hitGeo, hitMat);
    hitArea.position.y = R; hitArea.userData.ball = b;
    group.add(shadow, hilite, hitArea, ball);
    group.position.set(b.x, 0, b.y); scene.add(group);
    return { b, group, ball, shadow, hilite, hitArea, delay: 600 + Math.min(i, 40) * 320, p: 0, seedRot: 0.25 * Math.sin((i + 1) * 1.7) };
  });

  // ── Camera: two fixed views; dragging only tilts a little and springs back ──
  let view: PitchMapView = 'broadcast';
  let anim: ((now: number) => void) | null = null;
  const cam = { target: new THREE.Vector3(...VIEWS.broadcast.target), r: VIEWS.broadcast.r, theta: 0, phi: VIEWS.broadcast.phi, fov: VIEWS.broadcast.fov };
  const offset = { theta: 0, phi: 0 };
  function placeCamera() {
    const t = cam.target, th = cam.theta + offset.theta, ph = Math.max(0.0001, cam.phi + offset.phi);
    camera.position.set(t.x + cam.r * Math.sin(ph) * Math.sin(th), t.y + cam.r * Math.cos(ph), t.z + cam.r * Math.sin(ph) * Math.cos(th));
    camera.lookAt(t);
    if (camera.fov !== cam.fov) { camera.fov = cam.fov; camera.updateProjectionMatrix(); }
    camera.updateMatrixWorld();
    // slabs face the lens, turned a touch so their bevelled side and base show
    const topness = THREE.MathUtils.clamp((VIEWS.broadcast.phi - cam.phi) / (VIEWS.broadcast.phi - VIEWS.top.phi), 0, 1);
    viewTopness = topness;
    for (const t of tiles) {
      t.position.copy(t.userData.base);
      t.quaternion.copy(camera.quaternion); t.rotateY(-0.2 * (1 - topness)); t.rotateX(-0.24 * (1 - topness));
      t.scale.setScalar(1 + (TOP_SCALE.tile - 1) * topness);
      if (topness > 0) {
        t.position.y = THREE.MathUtils.lerp(t.userData.base.y, 0.3, topness);
        t.position.x = t.userData.base.x + 0.65 * topness;               // clear of the popping-crease ends in the top view
        t.position.z = THREE.MathUtils.lerp(t.userData.base.z, t.userData.topZ ?? t.userData.base.z, topness);
      }
    }
    // labels and zone names swap over in the second half of the camera move
    const k = THREE.MathUtils.clamp((topness - 0.35) / 0.45, 0, 1);
    if (k !== lastFade) { crossFade(k); lastFade = k; }
  }
  let lastFade = -1, viewTopness = 0;
  /** Top-view distance that fits TOP_FIT into the current frame shape. */
  function topDistance() {
    const half = Math.tan(THREE.MathUtils.degToRad(VIEWS.top.fov / 2));
    return Math.max(TOP_FIT.across / camera.aspect, TOP_FIT.upDown) / (2 * half);
  }
  function viewOf(name: PitchMapView) {
    return name === 'top' ? { ...VIEWS.top, r: topDistance() } : VIEWS[name];
  }
  function setView(name: PitchMapView) {
    view = name;
    const v = viewOf(name), from = { t: cam.target.clone(), r: cam.r, theta: cam.theta, phi: cam.phi, fov: cam.fov }, to = new THREE.Vector3(...v.target);
    offset.theta = offset.phi = 0;
    if (reduceMotion.matches) { cam.target.copy(to); Object.assign(cam, { r: v.r, theta: v.theta, phi: v.phi, fov: v.fov }); anim = null; return; }
    const t0 = performance.now();
    anim = (now) => {
      const k = Math.min(1, (now - t0) / 800), e = k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2;
      cam.target.lerpVectors(from.t, to, e);
      cam.r = from.r + (v.r - from.r) * e; cam.theta = from.theta + (v.theta - from.theta) * e;
      cam.phi = from.phi + (v.phi - from.phi) * e; cam.fov = from.fov + (v.fov - from.fov) * e;
      if (k >= 1) anim = null;
    };
  }

  // ── Pointer: hover / click a ball for its details; a small drag tilts and springs back ──
  const ray = new THREE.Raycaster(), ptr = new THREE.Vector2();
  let hoverId: number | null = null, pinnedId: number | null = null;
  let drag: { x: number; y: number; th: number; ph: number; moved: number } | null = null;
  function hit(e: PointerEvent): PitchMapBall | null {
    const r = el.getBoundingClientRect();
    ptr.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ptr, camera);
    const h = ray.intersectObjects(marks.map((m) => m.hitArea))[0];
    return h ? (h.object.userData.ball as PitchMapBall) : null;
  }
  const onDown = (e: PointerEvent) => { drag = { x: e.clientX, y: e.clientY, th: offset.theta, ph: offset.phi, moved: 0 }; el.setPointerCapture(e.pointerId); };
  const onMove = (e: PointerEvent) => {
    if (drag) {
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.moved = Math.max(drag.moved, Math.abs(dx) + Math.abs(dy));
      if (drag.moved > 4 && view === 'broadcast') {
        offset.theta = THREE.MathUtils.clamp(drag.th - dx * 0.0012, -LIMIT.theta, LIMIT.theta);
        offset.phi = THREE.MathUtils.clamp(drag.ph - dy * 0.001, -LIMIT.phiUp, LIMIT.phiDown);
      }
      return;
    }
    const b = hit(e); hoverId = b ? b.id : null; el.style.cursor = b ? 'pointer' : '';
  };
  const onUp = (e: PointerEvent) => {
    const click = !drag || drag.moved < 5; drag = null;
    if (click) { const b = hit(e); pinnedId = b && b.id !== pinnedId ? b.id : null; }
  };
  const onLeave = () => { if (!drag) hoverId = null; };
  el.addEventListener('pointerdown', onDown);
  el.addEventListener('pointermove', onMove);
  el.addEventListener('pointerup', onUp);
  el.addEventListener('pointerleave', onLeave);

  // Details card: built with textContent (player names come from the database).
  let cardFor: number | null = null;
  function fillCard(b: PitchMapBall) {
    card.replaceChildren();
    const hd = document.createElement('div'); hd.dataset.part = 'hd';
    const ov = document.createElement('span'); ov.dataset.part = 'ov'; ov.textContent = b.over;
    const bt = document.createElement('span'); bt.dataset.part = 'bt'; bt.textContent = b.batter;
    hd.append(ov, bt);
    const dl = document.createElement('dl'); dl.dataset.part = 'bd';
    const zn = zoneOf(b.y);
    for (const [k, v] of [['Result', b.result], ['Length', `${b.y.toFixed(2)} m · ${zn.name[0]}${zn.name.slice(1).toLowerCase()}`], ['Line', b.line ?? '—']]) {
      const dt = document.createElement('dt'); dt.textContent = k;
      const dd = document.createElement('dd'); dd.textContent = v;
      dl.append(dt, dd);
    }
    card.append(hd, dl);
  }
  const v3 = new THREE.Vector3();
  function updateCard() {
    const id = hoverId ?? pinnedId, m = marks.find((x) => x.b.id === id);
    if (!m || m.p < 1) { card.dataset.on = 'false'; cardFor = null; return; }
    if (cardFor !== id) { fillCard(m.b); cardFor = id; }
    v3.set(m.b.x, R * 2.2 * m.group.scale.y, m.b.y).project(camera);
    card.style.left = `${((v3.x + 1) / 2) * el.clientWidth}px`;
    card.style.top = `${((1 - v3.y) / 2) * el.clientHeight}px`;
    card.dataset.on = 'true';
  }

  // ── Loop ──
  function resize() {
    const w = stage.clientWidth, h = stage.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
    if (view === 'top' && !anim) cam.r = topDistance();                // e.g. pop-up ↔ full screen
  }
  const ro = new ResizeObserver(resize); ro.observe(stage); resize();
  const bounce = (p: number) => {                                         // easeOutBounce
    const n = 7.5625, d = 2.75;
    if (p < 1 / d) return n * p * p;
    if (p < 2 / d) return n * (p -= 1.5 / d) * p + 0.75;
    if (p < 2.5 / d) return n * (p -= 2.25 / d) * p + 0.9375;
    return n * (p -= 2.625 / d) * p + 0.984375;
  };
  const DROP_H = 2.2, DROP_MS = 900;
  const unit = new THREE.Vector3(1, 1, 1), big = new THREE.Vector3(1.12, 1.12, 1.12);
  let t0: number | null = null, frames = 0;                                // start the drop once the first frame (shader compile) is done
  renderer.setAnimationLoop((now) => {
    if (++frames === 2) t0 = now;
    if (anim) anim(now);
    if (!drag && (offset.theta || offset.phi)) {
      const k = reduceMotion.matches ? 1 : 0.1;
      offset.theta *= 1 - k; offset.phi *= 1 - k;
      if (Math.abs(offset.theta) < 1e-4 && Math.abs(offset.phi) < 1e-4) offset.theta = offset.phi = 0;
    }
    placeCamera();
    const active = hoverId ?? pinnedId;
    const ballScale = 1 + (TOP_SCALE.ball - 1) * viewTopness;
    for (const m of marks) {
      m.group.scale.setScalar(ballScale);                                 // ball, shadow, ring and hit area together
      const p = reduceMotion.matches ? 1 : t0 === null ? 0 : THREE.MathUtils.clamp((now - t0 - m.delay) / DROP_MS, 0, 1);
      m.p = p;
      const hgt = DROP_H * (1 - bounce(p));
      m.ball.visible = p > 0;
      m.ball.position.y = R + hgt;
      m.ball.rotation.set(m.seedRot - (1 - p) * 4, 0.4 * Math.cos(m.b.id * 2.3), Math.PI / 2 + 0.35 * Math.sin(m.b.id * 3.1));
      const near = 1 - Math.min(1, hgt / DROP_H);
      m.shadow.visible = p > 0;
      m.shadow.scale.setScalar(1 + (1 - near) * 1.6);
      (m.shadow.material as THREE.MeshBasicMaterial).opacity = 0.8 * (0.25 + 0.75 * near);
      const on = m.b.id === active;
      const hm = m.hilite.material as THREE.MeshBasicMaterial;
      hm.opacity += ((on ? 1 : 0) - hm.opacity) * (reduceMotion.matches ? 1 : 0.25);
      m.ball.scale.lerp(on ? big : unit, reduceMotion.matches ? 1 : 0.25);
    }
    updateCard();
    renderer.render(scene, camera);
  });

  function disposeTree(root: THREE.Object3D) {
    root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      mesh.geometry?.dispose();
      const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose()); else mat?.dispose();
    });
  }

  return {
    setView,
    replayDrop() {
      // Same start as the first open: balls hidden, then the drop begins two frames later
      // (after the canvas has resized to its new size).
      frames = 0; t0 = null; pinnedId = null; hoverId = null;
    },
    dispose() {
      renderer.setAnimationLoop(null);
      ro.disconnect();
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointerleave', onLeave);
      disposeTree(scene);
      textures.forEach((t) => t.dispose());
      envTarget?.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      el.remove();
      card.replaceChildren();
    },
  };
}
