// Three.js scene for the beehive: where each ball reached the batter, seen from behind the
// bowler. A see-through panel stands just in front of the batter's stumps with one glossy
// ball on it per delivery (line across, height up), a gold "stumps zone" box, height guides
// down the left and a "LINE %" stack of slabs on the right. Same look and handle as
// pitchMapScene.ts, so a modal only mounts it and calls dispose() when it closes.
import * as THREE from 'three';

export type BeehiveBallKind = 'wicket' | 'boundary' | 'other';
export type BeehiveLineKey = 'wide_outside_off' | 'outside_off' | 'stumps' | 'outside_leg';

export interface BeehiveBall {
  id: number;
  over: string;
  batter: string;
  /** e.g. "1 run", "Dot ball", "Four", "Wicket (Bowled)" */
  result: string;
  kind: BeehiveBallKind;
  /** metres from the middle stump, + = the bowler's right (as seen from the bowler's end) */
  x: number;
  /** metres above the ground where the ball reached the batter */
  h: number;
  /** line relative to the batter, or null when their hand isn't recorded */
  line: BeehiveLineKey | null;
}

export interface BeehiveSceneHandle {
  /** Play the balls' fly-in again (used when the view goes full screen). */
  replay: () => void;
  dispose: () => void;
}

// Geometry (metres). World: x across (+ = bowler's right), y up, z down the pitch (batter's stumps at z = 0).
const STUMPS = 20.12, POPPING = 1.22, RETURN = 1.32, PITCH_W = 3.05, WICKET_H = 0.711, STUMP_X = 0.1143;
const STUMPS_HALF = 0.15;                                              // backend STUMPS_HALF_WIDTH_M: stumps + a ball's radius
const WIDE_M = 0.89;                                                   // backend WIDE_LINE_M
const R = 0.036 * 1.9;                                                 // balls drawn larger than life so they read
// The beehive panel: just in front of the stumps, wide enough for wides, tall enough for bouncers.
const PANEL = { z: 0.16, halfW: 1.6, h: 1.85 };
const HEIGHT_GUIDES = [
  { h: 0.3, label: '0.3m' },
  { h: WICKET_H, label: 'STUMPS' },
  { h: 1.0, label: '1m' },
  { h: 1.5, label: '1.5m' },
];

export const LINE_ZONES: { key: BeehiveLineKey; name: string; label: string; color: string }[] = [
  { key: 'wide_outside_off', name: 'WIDE OFF', label: 'Wide of off', color: '#64748B' },
  { key: 'outside_off', name: 'OFF', label: 'Outside off', color: '#0891B2' },
  { key: 'stumps', name: 'STUMPS', label: 'On the stumps', color: '#C99528' },
  { key: 'outside_leg', name: 'LEG', label: 'Outside leg', color: '#1F9D6B' },
];
export const lineLabel = (k: BeehiveLineKey | null) => LINE_ZONES.find((z) => z.key === k)?.label ?? null;

/** Share of balls per line (balls with a known line only); largest remainder so they sum to 100. */
export function lineShares(balls: Pick<BeehiveBall, 'line'>[]) {
  const known = balls.filter((b) => b.line);
  const counts = LINE_ZONES.map((z) => known.filter((b) => b.line === z.key).length);
  const pcts = LINE_ZONES.map(() => 0);
  if (known.length) {
    const raw = counts.map((n) => (100 * n) / known.length);
    raw.forEach((r, i) => { pcts[i] = Math.floor(r); });
    let left = 100 - pcts.reduce((a, b) => a + b, 0);
    raw.map((r, i) => [r - pcts[i], i]).sort((a, b) => b[0] - a[0]).forEach(([, i]) => { if (left-- > 0) pcts[i]++; });
  }
  return LINE_ZONES.map((zone, i) => ({ zone, count: counts[i], pct: known.length ? pcts[i] : null }));
}
/** A ball inside the stumps' outline (line and height), i.e. on course for the wicket at that point. */
export const inStumpsZone = (b: Pick<BeehiveBall, 'x' | 'h'>) => Math.abs(b.x) <= STUMPS_HALF && b.h <= WICKET_H + 0.036;

/** Same colours as the pitch map. */
export const BALL_COLORS: Record<BeehiveBallKind, string> = { wicket: '#E80748', boundary: '#F97316', other: '#5D5FEF' };
const BALL_SEAMS: Record<BeehiveBallKind, string> = { wicket: '#F7F1E6', boundary: '#FFF1E2', other: '#DCDDFF' };
const DEFAULT_FONT = '"Manrope", "Inter", "Helvetica Neue", Arial, sans-serif';
const TILE_FONT = '"Avenir Next Condensed", "DIN Condensed", "Roboto Condensed", "Arial Narrow", "Helvetica Neue", Arial, sans-serif';
// Behind the bowler, low and close: the panel fills the middle, the line % stack on the right.
const VIEW = { target: [0.36, 0.88, 0] as const, r: 6.6, theta: 0, phi: 1.38, fov: 30 };
const LIMIT = { theta: 0.09, phiUp: 0.08, phiDown: 0.06 };             // how far a drag may tilt the view

interface SceneOptions {
  stage: HTMLElement;
  card: HTMLElement;
  balls: BeehiveBall[];
  /**
   * The batters' hand when every ball is to the same hand: labels the off and leg sides
   * on the panel. Null when mixed or unknown (no side labels).
   */
  hand?: 'right' | 'left' | null;
  /** CSS font-family for the text painted into the scene. */
  font?: string;
}

/**
 * Throws when WebGL is unavailable; the caller shows a message instead. Anything created
 * before a failure is released before the error is rethrown.
 */
export function createBeehiveScene(opts: SceneOptions): BeehiveSceneHandle {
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

function buildScene(renderer: THREE.WebGLRenderer, { stage, card, balls, hand = null, font }: SceneOptions): BeehiveSceneHandle {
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
  scene.fog = new THREE.Fog('#1f4a26', 22, 48);
  const camera = new THREE.PerspectiveCamera(VIEW.fov, 16 / 9, 0.1, 200);

  scene.add(new THREE.HemisphereLight('#EAF2FF', '#3A5A2A', 1.35));
  const sun = new THREE.DirectionalLight('#FFF6E6', 2.4);
  sun.position.set(-6, 14, 16);
  sun.target.position.set(0, 0, 0.5);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -5, right: 5, top: 5, bottom: -5, near: 2, far: 40 });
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
  let seed = 11;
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
  grassTex.repeat.set(160 / 22, 160 / 22);
  const grass = new THREE.Mesh(new THREE.PlaneGeometry(160, 160), new THREE.MeshLambertMaterial({ map: grassTex }));
  grass.rotation.x = -Math.PI / 2; grass.position.set(0, -0.004, 6); grass.receiveShadow = true; scene.add(grass);

  // ── The strip around the batter's end: clay, cracks, footmarks, creases ──
  const STRIP_FROM = -2.4, STRIP_TO = STUMPS / 2 + 2, STRIP_LEN = STRIP_TO - STRIP_FROM;
  const PW = 1024, PH = Math.min(4096, maxTex);
  const sx = PW / PITCH_W, sz = PH / STRIP_LEN;
  const X = (x: number) => (x + PITCH_W / 2) * sx, Z = (z: number) => (z - STRIP_FROM) * sz;
  const pitchTex = canvasTex(PW, PH, (g) => {
    g.fillStyle = '#CDB88A'; g.fillRect(0, 0, PW, PH);
    for (let i = 0; i < 900; i++) {
      const x = rnd() * PW, y = rnd() * PH, r = 20 + rnd() * 140, light = rnd() < 0.5;
      const rg = g.createRadialGradient(x, y, 0, x, y, r);
      rg.addColorStop(0, light ? `rgba(245,232,200,${0.05 + rnd() * 0.08})` : `rgba(130,105,68,${0.04 + rnd() * 0.07})`);
      rg.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = rg; g.fillRect(x - r, y - r, 2 * r, 2 * r);
    }
    for (let i = 0; i < 8; i++) { g.fillStyle = `rgba(255,255,255,${i % 2 ? 0.025 : 0})`; g.fillRect((i * PW) / 8, 0, PW / 8, PH); }
    grain(g, PW, PH, 18);
    g.lineCap = 'round';
    for (let i = 0; i < 300; i++) {
      let x = rnd() * PW, y = rnd() * PH, a = rnd() * Math.PI * 2;
      g.strokeStyle = `rgba(95,72,42,${0.10 + rnd() * 0.14})`; g.lineWidth = 0.8 + rnd() * 1.2;
      g.beginPath(); g.moveTo(x, y);
      for (let k = 0, n = 4 + rnd() * 9; k < n; k++) { a += (rnd() - 0.5) * 1.3; x += Math.cos(a) * (6 + rnd() * 12); y += Math.sin(a) * (6 + rnd() * 12); g.lineTo(x, y); }
      g.stroke();
    }
    for (let i = 0; i < 40; i++) {
      const x = X((rnd() < 0.5 ? -1 : 1) * (0.25 + rnd() * 0.7)), y = Z(POPPING + 0.1 + rnd() * 1.2), r = 20 + rnd() * 40;
      const rg = g.createRadialGradient(x, y, 0, x, y, r);
      rg.addColorStop(0, 'rgba(120,95,60,0.10)'); rg.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = rg; g.fillRect(x - r, y - r, 2 * r, 2 * r);
    }
    for (const side of [0, 1]) {
      const x0 = side ? PW : 0, x1 = side ? PW - 0.14 * sx : 0.14 * sx, lg = g.createLinearGradient(x0, 0, x1, 0);
      lg.addColorStop(0, 'rgba(70,112,52,0.55)'); lg.addColorStop(1, 'rgba(70,112,52,0)');
      g.fillStyle = lg; g.fillRect(Math.min(x0, x1), 0, Math.abs(x1 - x0), PH);
    }
    const lw = 0.05 * sz, cw = 0.05 * sx;
    g.fillStyle = '#FBFBF6';
    g.fillRect(X(-RETURN), Z(0) - lw / 2, X(RETURN) - X(-RETURN), lw);                         // bowling crease
    g.fillRect(0, Z(POPPING) - lw / 2, PW, lw);                                                 // popping crease
    for (const x of [-RETURN, RETURN]) g.fillRect(X(x) - cw / 2, Z(-(2.44 - POPPING)), cw, Z(POPPING) - Z(-(2.44 - POPPING)));
  });
  const strip = new THREE.Mesh(new THREE.PlaneGeometry(PITCH_W, STRIP_LEN), new THREE.MeshLambertMaterial({ map: pitchTex }));
  strip.rotation.x = -Math.PI / 2; strip.position.set(0, 0, (STRIP_FROM + STRIP_TO) / 2); strip.receiveShadow = true; scene.add(strip);
  {
    const mat = new THREE.MeshBasicMaterial({ color: '#F4F4EE' });
    const len = 1.83 - PITCH_W / 2 + 0.25;
    for (const s of [-1, 1]) {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(len, 0.05), mat);
      m.rotation.x = -Math.PI / 2; m.position.set(s * (PITCH_W / 2 + len / 2), 0.001, POPPING); scene.add(m);
    }
  }

  // ── Stumps and bails ──
  const wood = new THREE.MeshStandardMaterial({ color: '#F5E7C4', roughness: 0.45, metalness: 0 });
  const tape = new THREE.MeshStandardMaterial({ color: '#1C2E78', roughness: 0.5 });
  {
    const g = new THREE.Group();
    for (const x of [-STUMP_X, 0, STUMP_X]) {
      const s = new THREE.Mesh(new THREE.CylinderGeometry(0.019, 0.017, WICKET_H, 24), wood); s.position.set(x, WICKET_H / 2, 0); s.castShadow = true; g.add(s);
      const band = new THREE.Mesh(new THREE.CylinderGeometry(0.0195, 0.0195, 0.12, 24), tape); band.position.set(x, WICKET_H - 0.16, 0); g.add(band);
    }
    for (const x of [-STUMP_X / 2, STUMP_X / 2]) {
      const b = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.11, 12), wood); b.rotation.z = Math.PI / 2; b.position.set(x, WICKET_H + 0.012, 0); b.castShadow = true; g.add(b);
    }
    scene.add(g);
  }

  // ── The beehive panel: frosted glass with a fine grid, line columns and height guides ──
  const offSign = hand === 'right' ? -1 : hand === 'left' ? 1 : 0;      // which way (in x) is the off side
  const panelW = PANEL.halfW * 2;
  const panelTex = canvasTex(2048, Math.round((2048 * PANEL.h) / panelW), (g, W, H) => {
    const px = (x: number) => ((x + PANEL.halfW) / panelW) * W, py = (h: number) => H - (h / PANEL.h) * H;
    const lg = g.createLinearGradient(0, 0, 0, H);
    lg.addColorStop(0, 'rgba(230,240,255,0.16)'); lg.addColorStop(1, 'rgba(230,240,255,0.26)');
    g.fillStyle = lg; g.fillRect(0, 0, W, H);
    // line columns, tinted by zone when the batter's hand is known
    if (offSign) {
      const col = (a: number, b: number, color: string) => { g.fillStyle = color; g.fillRect(px(Math.min(a, b)), 0, Math.abs(px(b) - px(a)), H); };
      col(offSign * STUMPS_HALF, offSign * WIDE_M, 'rgba(8,145,178,0.16)');
      col(offSign * WIDE_M, offSign * PANEL.halfW, 'rgba(100,116,139,0.18)');
      col(-offSign * STUMPS_HALF, -offSign * PANEL.halfW, 'rgba(31,157,107,0.16)');
    }
    // fine grid every 10 cm
    g.strokeStyle = 'rgba(255,255,255,0.10)'; g.lineWidth = 2;
    for (let x = -PANEL.halfW; x <= PANEL.halfW + 1e-6; x += 0.1) { g.beginPath(); g.moveTo(px(x), 0); g.lineTo(px(x), H); g.stroke(); }
    for (let h = 0; h <= PANEL.h + 1e-6; h += 0.1) { g.beginPath(); g.moveTo(0, py(h)); g.lineTo(W, py(h)); g.stroke(); }
    // height guides
    g.strokeStyle = 'rgba(255,255,255,0.45)'; g.lineWidth = 4; g.setLineDash([26, 18]);
    for (const gd of HEIGHT_GUIDES) { g.beginPath(); g.moveTo(0, py(gd.h)); g.lineTo(W, py(gd.h)); g.stroke(); }
    // wide guidelines either side
    g.strokeStyle = 'rgba(255,255,255,0.55)'; g.setLineDash([14, 14]);
    for (const s of [-1, 1]) { g.beginPath(); g.moveTo(px(s * WIDE_M), 0); g.lineTo(px(s * WIDE_M), H); g.stroke(); }
    g.setLineDash([]);
    // the stumps channel up the whole panel
    g.fillStyle = 'rgba(233,196,106,0.20)'; g.fillRect(px(-STUMPS_HALF), 0, px(STUMPS_HALF) - px(-STUMPS_HALF), H);
    // OFF / LEG headings when the hand is known
    if (offSign) {
      g.font = `800 ${H * 0.06}px ${FONT}`; g.textBaseline = 'top'; g.fillStyle = 'rgba(255,255,255,0.85)';
      g.shadowColor = 'rgba(0,0,0,0.45)'; g.shadowBlur = 8;
      const offX = px(offSign * (WIDE_M + STUMPS_HALF) / 2), legX = px(-offSign * (WIDE_M + STUMPS_HALF) / 2);
      g.textAlign = 'center'; g.fillText('OFF SIDE', offX, H * 0.04); g.fillText('LEG SIDE', legX, H * 0.04);
      g.shadowBlur = 0;
    }
    // frame edge
    g.strokeStyle = 'rgba(255,255,255,0.7)'; g.lineWidth = 6; g.strokeRect(3, 3, W - 6, H - 6);
  });
  const panelMat = new THREE.MeshBasicMaterial({ map: panelTex, transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
  const panel = new THREE.Mesh(new THREE.PlaneGeometry(panelW, PANEL.h), panelMat);
  panel.position.set(0, PANEL.h / 2, PANEL.z); panel.renderOrder = 1; scene.add(panel);
  // Posts holding the panel, so it reads as a solid frame standing on the pitch
  {
    const postMat = new THREE.MeshStandardMaterial({ color: '#E8ECF4', roughness: 0.35, metalness: 0.2 });
    for (const s of [-1, 1]) {
      const p = new THREE.Mesh(new THREE.BoxGeometry(0.05, PANEL.h + 0.04, 0.05), postMat);
      p.position.set(s * (PANEL.halfW + 0.025), (PANEL.h + 0.04) / 2, PANEL.z); p.castShadow = true; scene.add(p);
    }
    const top = new THREE.Mesh(new THREE.BoxGeometry(panelW + 0.1, 0.05, 0.05), postMat);
    top.position.set(0, PANEL.h + 0.045, PANEL.z); top.castShadow = true; scene.add(top);
  }
  // The stumps zone: a glowing gold outline where a ball would hit the wicket
  const zoneGlowTex = canvasTex(256, 512, (g, W, H) => {
    g.strokeStyle = '#FFD34D'; g.lineWidth = 14; g.shadowColor = '#FFB300'; g.shadowBlur = 24;
    g.strokeRect(14, 14, W - 28, H - 28);
    g.fillStyle = 'rgba(255,211,77,0.16)'; g.fillRect(14, 14, W - 28, H - 28);
  });
  const zoneH = WICKET_H + 0.036;
  const zoneGlowMat = new THREE.MeshBasicMaterial({ map: zoneGlowTex, transparent: true, depthWrite: false, toneMapped: false });
  const zoneGlow = new THREE.Mesh(new THREE.PlaneGeometry(STUMPS_HALF * 2 * 1.12, zoneH * 1.06), zoneGlowMat);
  zoneGlow.position.set(0, zoneH / 2, PANEL.z + 0.004); zoneGlow.renderOrder = 2; scene.add(zoneGlow);

  // ── Labels: height guides down the left (billboards) ──
  function textSprite(text: string, h: number, align: 'left' | 'right' = 'right', color = '#FFFFFF') {
    const W = 1024, H = 192;
    const tex = canvasTex(W, H, (g) => {
      g.font = `800 150px ${FONT}`; g.textAlign = align; g.textBaseline = 'middle';
      g.shadowColor = 'rgba(0,0,0,0.7)'; g.shadowBlur = 14; g.shadowOffsetY = 5;
      g.fillStyle = color; g.fillText(text, align === 'right' ? W - 16 : 16, H / 2 + 8);
    });
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false, toneMapped: false, fog: false }));
    s.scale.set(h * (W / H), h, 1); s.center.set(align === 'right' ? 1 : 0, 0.5); s.renderOrder = 20;
    return s;
  }
  for (const gd of HEIGHT_GUIDES) {
    const s = textSprite(gd.label, gd.label === 'STUMPS' ? 0.2 : 0.18, 'right', gd.label === 'STUMPS' ? '#FFE08A' : '#FFFFFF');
    s.position.set(-PANEL.halfW - 0.1, gd.h, PANEL.z); scene.add(s);
  }

  // ── LINE % stack: bevelled slabs standing to the right of the panel ──
  const shares = lineShares(balls);
  const shade = (hex: string, k: number) => { const c = new THREE.Color(hex); return k < 0 ? c.multiplyScalar(1 + k) : c.lerp(new THREE.Color('#ffffff'), k); };
  function slab({ w, h, d = 0.1, color, draw }: { w: number; h: number; d?: number; color: string; draw: (g: CanvasRenderingContext2D, w: number, h: number) => void }) {
    const face = canvasTex(Math.round(512 * (w / h)), 512, draw);
    const side = (k: number) => new THREE.MeshBasicMaterial({ color: shade(color, k), toneMapped: false });
    const mats = [side(-0.42), side(-0.25), side(0.25), side(-0.55), new THREE.MeshBasicMaterial({ map: face, toneMapped: false }), side(-0.6)];
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mats); m.castShadow = true;
    return m;
  }
  const tileFace = (color: string, name: string, pct: string) => (g: CanvasRenderingContext2D, W: number, H: number) => {
    const lg = g.createLinearGradient(0, 0, 0, H);
    lg.addColorStop(0, `#${shade(color, 0.28).getHexString()}`); lg.addColorStop(0.5, color); lg.addColorStop(1, `#${shade(color, -0.22).getHexString()}`);
    g.fillStyle = lg; g.fillRect(0, 0, W, H);
    const gl = g.createLinearGradient(0, 0, 0, H * 0.5); gl.addColorStop(0, 'rgba(255,255,255,0.28)'); gl.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gl; g.fillRect(0, 0, W, H * 0.5);
    g.fillStyle = 'rgba(255,255,255,0.65)'; g.fillRect(0, 0, W, 10);
    g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(0, H - 12, W, 12);
    g.strokeStyle = 'rgba(255,255,255,0.35)'; g.lineWidth = 6; g.strokeRect(10, 14, W - 20, H - 30);
    g.shadowColor = 'rgba(0,0,0,0.55)'; g.shadowBlur = 12; g.shadowOffsetY = 6; g.fillStyle = '#FFFFFF'; g.textBaseline = 'middle';
    g.font = `800 170px ${TILE_FONT}`; g.textAlign = 'left'; g.fillText(name, 44, H / 2 + 14);
    g.font = `800 300px ${TILE_FONT}`; g.textAlign = 'right'; g.fillText(pct, W - 40, H / 2 + 22);
  };
  const TILE_W = 1.08, TILE_H = 0.3, TILE_X = PANEL.halfW + 0.36 + TILE_W / 2, TILE_Z = PANEL.z + 0.3;
  const tiles: THREE.Mesh[] = shares.map((s, i) => {
    const t = slab({ w: TILE_W, h: TILE_H, color: s.zone.color, draw: tileFace(s.zone.color, s.zone.name, s.pct === null ? '–' : `${s.pct}%`) });
    t.userData.base = new THREE.Vector3(TILE_X, 1.32 - i * (TILE_H + 0.08), TILE_Z);
    scene.add(t); return t;
  });
  {
    const head = slab({
      w: TILE_W + 0.06, h: 0.24, d: 0.06, color: '#E8ECF4', draw: (g, W, H) => {
        const lg = g.createLinearGradient(0, 0, 0, H); lg.addColorStop(0, '#FFFFFF'); lg.addColorStop(1, '#D9DFEA');
        g.fillStyle = lg; g.fillRect(0, 0, W, H);
        g.fillStyle = '#0B1A4A'; g.fillRect(0, H - 26, W, 26);
        g.font = `800 250px ${TILE_FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#0B1A4A';
        g.fillText("BOWLER'S LINE %", W / 2, H * 0.46);
      },
    });
    head.userData.base = new THREE.Vector3(TILE_X, 1.32 + TILE_H / 2 + 0.2, TILE_Z);
    scene.add(head); tiles.push(head);
  }

  // ── Balls: glossy leather spheres on the panel, each flying in and leaving a ripple ──
  function ballTexture(hex: string, seamHex: string) {
    return canvasTex(1024, 512, (g, W, H) => {
      g.fillStyle = hex; g.fillRect(0, 0, W, H);
      const lg = g.createLinearGradient(0, 0, 0, H); lg.addColorStop(0, 'rgba(255,255,255,0.06)'); lg.addColorStop(1, 'rgba(0,0,0,0.12)');
      g.fillStyle = lg; g.fillRect(0, 0, W, H);
      grain(g, W, H, 14);
      const y = H / 2;
      g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(0, y - 2, W, 4);
      g.strokeStyle = seamHex; g.lineWidth = 5;
      for (const off of [-13, 13]) for (let x = 0; x < W; x += 16) { g.beginPath(); g.moveTo(x, y + off - 5); g.lineTo(x + 7, y + off + 5); g.stroke(); }
    });
  }
  const ballGeo = new THREE.SphereGeometry(R, 48, 32);
  const ringTex = canvasTex(256, 256, (g, W) => {
    g.strokeStyle = '#FFFFFF'; g.lineWidth = 10; g.beginPath(); g.arc(W / 2, W / 2, W / 2 - 10, 0, Math.PI * 2); g.stroke();
    const rg = g.createRadialGradient(W / 2, W / 2, 0, W / 2, W / 2, W / 2); rg.addColorStop(0.55, 'rgba(255,255,255,0)'); rg.addColorStop(0.9, 'rgba(255,255,255,0.35)'); rg.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = rg; g.fillRect(0, 0, W, W);
  });
  const ballMat = Object.fromEntries((['wicket', 'boundary', 'other'] as const).map((k) => [k,
    new THREE.MeshPhysicalMaterial({ map: ballTexture(BALL_COLORS[k], BALL_SEAMS[k]), roughness: 0.42, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.12, envMapIntensity: 0.9 }),
  ])) as Record<BeehiveBallKind, THREE.MeshPhysicalMaterial>;
  const hitGeo = new THREE.SphereGeometry(R * 2.2, 12, 8);
  const hitMat = new THREE.MeshBasicMaterial({ visible: false });
  const ringGeo = new THREE.PlaneGeometry(R * 4, R * 4);
  const clampX = (x: number) => THREE.MathUtils.clamp(x, -PANEL.halfW + R, PANEL.halfW - R);
  const clampH = (h: number) => THREE.MathUtils.clamp(h, R, PANEL.h - R);
  const FLY_FROM = 3.2;                                                   // the ball starts this far in front of the panel
  const marks = balls.map((b, i) => {
    const pos = new THREE.Vector3(clampX(b.x), clampH(b.h), PANEL.z + R * 0.6);
    const ball = new THREE.Mesh(ballGeo, ballMat[b.kind]);
    ball.castShadow = true; ball.position.copy(pos);
    const ripple = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ map: ringTex, color: BALL_COLORS[b.kind], transparent: true, opacity: 0, depthWrite: false, toneMapped: false }));
    ripple.position.set(pos.x, pos.y, PANEL.z + 0.006); ripple.renderOrder = 3;
    const hilite = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ map: ringTex, transparent: true, opacity: 0, depthWrite: false, toneMapped: false }));
    hilite.position.set(pos.x, pos.y, PANEL.z + 0.008); hilite.renderOrder = 4;
    const hitArea = new THREE.Mesh(hitGeo, hitMat);
    hitArea.position.copy(pos); hitArea.userData.ball = b;
    scene.add(ripple, hilite, hitArea, ball);
    return { b, pos, ball, ripple, hilite, hitArea, delay: 500 + Math.min(i, 40) * 240, p: 0, spin: 0.6 + 0.4 * Math.sin((i + 1) * 1.7) };
  });

  // ── Camera: one fixed view; dragging only tilts a little and springs back ──
  const target = new THREE.Vector3(...VIEW.target);
  const offset = { theta: 0, phi: 0 };
  function placeCamera() {
    const th = VIEW.theta + offset.theta, ph = VIEW.phi + offset.phi;
    camera.position.set(target.x + VIEW.r * Math.sin(ph) * Math.sin(th), target.y + VIEW.r * Math.cos(ph), target.z + VIEW.r * Math.sin(ph) * Math.cos(th));
    camera.lookAt(target);
    camera.updateMatrixWorld();
    for (const t of tiles) {
      t.position.copy(t.userData.base);
      t.quaternion.copy(camera.quaternion); t.rotateY(-0.22); t.rotateX(-0.08);
    }
  }

  // ── Pointer: hover / click a ball for its details; a small drag tilts and springs back ──
  const ray = new THREE.Raycaster(), ptr = new THREE.Vector2();
  let hoverId: number | null = null, pinnedId: number | null = null;
  let drag: { x: number; y: number; th: number; ph: number; moved: number } | null = null;
  function hit(e: PointerEvent): BeehiveBall | null {
    const r = el.getBoundingClientRect();
    ptr.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ptr, camera);
    const hits = ray.intersectObjects(marks.filter((m) => m.p >= 1).map((m) => m.hitArea));
    return hits[0] ? (hits[0].object.userData.ball as BeehiveBall) : null;
  }
  const onDown = (e: PointerEvent) => { drag = { x: e.clientX, y: e.clientY, th: offset.theta, ph: offset.phi, moved: 0 }; el.setPointerCapture(e.pointerId); };
  const onMove = (e: PointerEvent) => {
    if (drag) {
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.moved = Math.max(drag.moved, Math.abs(dx) + Math.abs(dy));
      if (drag.moved > 4) {
        offset.theta = THREE.MathUtils.clamp(drag.th - dx * 0.0014, -LIMIT.theta, LIMIT.theta);
        offset.phi = THREE.MathUtils.clamp(drag.ph - dy * 0.0011, -LIMIT.phiUp, LIMIT.phiDown);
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
  function fillCard(b: BeehiveBall) {
    card.replaceChildren();
    const hd = document.createElement('div'); hd.dataset.part = 'hd';
    const ov = document.createElement('span'); ov.dataset.part = 'ov'; ov.textContent = b.over;
    const bt = document.createElement('span'); bt.dataset.part = 'bt'; bt.textContent = b.batter;
    hd.append(ov, bt);
    const dl = document.createElement('dl'); dl.dataset.part = 'bd';
    const rows: [string, string][] = [
      ['Result', b.result],
      ['Height', `${b.h.toFixed(2)} m`],
      ['Line', lineLabel(b.line) ?? `${Math.abs(b.x).toFixed(2)} m ${b.x < 0 ? 'left' : 'right'} of middle`],
    ];
    if (inStumpsZone(b)) rows.push(['Stumps', 'In line with the stumps']);
    for (const [k, v] of rows) {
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
    v3.set(m.pos.x, m.pos.y + R * 1.6, m.pos.z).project(camera);
    card.style.left = `${((v3.x + 1) / 2) * el.clientWidth}px`;
    card.style.top = `${((1 - v3.y) / 2) * el.clientHeight}px`;
    card.dataset.on = 'true';
  }

  // ── Loop ──
  function resize() {
    const w = stage.clientWidth, h = stage.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
  }
  const ro = new ResizeObserver(resize); ro.observe(stage); resize();
  const FLY_MS = 520, RIPPLE_MS = 700;
  const easeOut = (p: number) => 1 - (1 - p) ** 3;
  const unit = new THREE.Vector3(1, 1, 1), big = new THREE.Vector3(1.18, 1.18, 1.18);
  let t0: number | null = null, frames = 0;                                // start once the first frame (shader compile) is done
  renderer.setAnimationLoop((now) => {
    if (++frames === 2) t0 = now;
    if (!drag && (offset.theta || offset.phi)) {
      const k = reduceMotion.matches ? 1 : 0.1;
      offset.theta *= 1 - k; offset.phi *= 1 - k;
      if (Math.abs(offset.theta) < 1e-4 && Math.abs(offset.phi) < 1e-4) offset.theta = offset.phi = 0;
    }
    placeCamera();
    const active = hoverId ?? pinnedId;
    // the stumps zone breathes gently
    zoneGlowMat.opacity = reduceMotion.matches ? 0.9 : 0.78 + 0.22 * Math.sin(now / 700);
    for (const m of marks) {
      const since = reduceMotion.matches ? Infinity : t0 === null ? -1 : now - t0 - m.delay;
      const p = THREE.MathUtils.clamp(since / FLY_MS, 0, 1);
      m.p = since === Infinity ? 1 : p;
      const e = easeOut(m.p);
      m.ball.visible = since >= 0;
      m.ball.position.set(m.pos.x * (0.55 + 0.45 * e), m.pos.y + (1 - e) * 0.35, m.pos.z + (1 - e) * FLY_FROM);
      m.ball.rotation.set(-(1 - e) * 9 * m.spin, 0.4 * Math.cos(m.b.id * 2.3), Math.PI / 2 + 0.35 * Math.sin(m.b.id * 3.1));
      // ripple: one expanding ring as the ball meets the panel
      const rp = since === Infinity ? 1 : THREE.MathUtils.clamp((since - FLY_MS) / RIPPLE_MS, 0, 1);
      const rm = m.ripple.material as THREE.MeshBasicMaterial;
      m.ripple.visible = rp > 0 && rp < 1;
      m.ripple.scale.setScalar(0.6 + rp * 2.2);
      rm.opacity = 0.9 * (1 - rp);
      const on = m.b.id === active;
      const hm = m.hilite.material as THREE.MeshBasicMaterial;
      hm.opacity += ((on ? 1 : 0) - hm.opacity) * (reduceMotion.matches ? 1 : 0.25);
      m.hilite.visible = hm.opacity > 0.01;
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
    replay() { frames = 0; t0 = null; pinnedId = null; hoverId = null; },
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
