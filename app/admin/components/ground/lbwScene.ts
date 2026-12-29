// Three.js LBW ball tracking: replays one real delivery from its Hawk-Eye points (release,
// bounce, pad impact, crease and stumps) the way a DRS review does. The ball flies down the
// pitch in slow motion with a glowing trail, pitches, hits the pad and freezes; the camera
// swings round, the projected path runs on to the stumps, and the three checks (pitching,
// impact, wickets) are decided with the ICC zones. Same look and handle as pitchMapScene.ts.
import * as THREE from 'three';

/** One tracked delivery. Hawk-Eye axes in metres: x along the pitch (0 = middle, the batter's
 *  stumps at -10.06, the bowler's end +), y across (0 = middle stump, + = a right-hander's leg
 *  side), z up. Angles in degrees. */
export interface LbwDelivery {
  id: number;
  match: string;
  date: string;
  over: string;
  batter: string;
  /** 'R' | 'L' */
  hand: string;
  bowler: string;
  type: string;
  kmh: number;
  release: [number, number, number];
  initialAngle: number;
  swing: number;
  deviation: number;
  /** where it pitched: [x, y] (x in the same pitch axis as the rest) */
  bounce: [number, number];
  bounceAngle: number;
  /** where the path crosses the popping crease: [y, z] */
  crease: [number, number];
  /** where the projected path reaches the stumps: [y, z] */
  stumps: [number, number];
  /** first contact with the pad: [x, y, z] */
  impact: [number, number, number];
  /** % of the release speed kept after the bounce */
  pbr: number;
  /** the on-field result in the match */
  out: boolean;
  result: string;
}

export type PitchingCall = 'inline' | 'outside_off' | 'outside_leg' | 'full';
export type ImpactCall = 'inline' | 'umpires_call' | 'outside_off' | 'outside_leg';
export type WicketsCall = 'hitting' | 'umpires_call' | 'missing';
export type Verdict = 'OUT' | 'NOT OUT' | "UMPIRE'S CALL";
export interface LbwDecision { pitching: PitchingCall; impact: ImpactCall; wickets: WicketsCall; verdict: Verdict; reason: string }

export type LbwEvent =
  | { type: 'reset' }
  | { type: 'release'; kmh: number }
  | { type: 'pitching'; call: PitchingCall; swing: number }
  | { type: 'impact'; call: ImpactCall; deviation: number }
  | { type: 'wickets'; call: WicketsCall }
  | { type: 'verdict'; decision: LbwDecision };

export interface LbwSceneHandle {
  play: (d: LbwDelivery) => void;
  replay: () => void;
  /** Hold the replay at a moment (seconds from the start), or null to run it; for previews and tests. */
  seek: (t: number | null) => void;
  dispose: () => void;
}

// Pitch geometry (metres)
const STUMPS_X = -10.06, CREASE_X = -8.84, HALF = 10.06, POPPING = 1.22, RETURN = 1.32, PITCH_W = 3.05;
const BALL_R = 0.036;
const STUMP_R = 0.019, HW = 0.1143;                 // the wicket's outer edge, 9 in / 2
const STUMP_C = HW - STUMP_R;                       // the outer stumps' centres
const WICKET_H = 0.711, BAILS_TOP = 0.724;          // ICC wicket zone goes to the top of the bails
const DRAW_R = BALL_R * 1.25;                       // the ball is drawn a touch large so it reads
const SLOW = 4.2;                                   // slow motion for the flight

export const CALL_COLORS = { good: '#16A34A', umpire: '#F59E0B', bad: '#E11D48', none: '#64748B' } as const;
export const callTone = (c: PitchingCall | ImpactCall | WicketsCall) =>
  c === 'inline' || c === 'hitting' ? 'good' : c === 'umpires_call' ? 'umpire' : c === 'full' ? 'none' : 'bad';
export const callLabel = (c: PitchingCall | ImpactCall | WicketsCall) => ({
  inline: 'In line', outside_off: 'Outside off', outside_leg: 'Outside leg', full: 'Full toss',
  umpires_call: "Umpire's call", hitting: 'Hitting', missing: 'Missing',
} as const)[c];

/** The three DRS checks with the ICC zones: pitching (any part of the ball in line, only outside
 *  leg saves the batter), impact (centre in line, or umpire's call if only part of the ball is)
 *  and wickets (centre inside the stumps up to the top of the bails, or umpire's call if the ball
 *  only clips the zone). */
export function lbwDecision(d: LbwDelivery): LbwDecision {
  const leg = d.hand === 'L' ? -1 : 1;
  const side = (y: number) => (y * leg > 0 ? 'outside_leg' : 'outside_off') as 'outside_leg' | 'outside_off';
  const pitching: PitchingCall = d.bounce[0] < d.impact[0] ? 'full' : Math.abs(d.bounce[1]) <= HW + BALL_R ? 'inline' : side(d.bounce[1]);
  const iy = d.impact[1];
  const impact: ImpactCall = Math.abs(iy) <= HW ? 'inline' : Math.abs(iy) <= HW + BALL_R ? 'umpires_call' : side(iy);
  const [sy, sz] = d.stumps;
  const dx = Math.max(Math.abs(sy) - HW, 0), dz = Math.max(sz - BAILS_TOP, 0, -sz);
  const wickets: WicketsCall = dx === 0 && dz === 0 ? 'hitting' : Math.hypot(dx, dz) <= BALL_R ? 'umpires_call' : 'missing';
  let verdict: Verdict = 'OUT', reason = 'Pitched in line, hit in line, hitting the stumps';
  if (pitching === 'outside_leg') { verdict = 'NOT OUT'; reason = 'Pitched outside leg'; }
  else if (impact === 'outside_off' || impact === 'outside_leg') { verdict = 'NOT OUT'; reason = 'Impact outside the line'; }
  else if (wickets === 'missing') { verdict = 'NOT OUT'; reason = sz > BAILS_TOP ? 'Going over the stumps' : `Missing ${side(sy) === 'outside_leg' ? 'leg' : 'off'} stump`; }
  else if (impact === 'umpires_call' || wickets === 'umpires_call') { verdict = "UMPIRE'S CALL"; reason = 'The on-field decision stands'; }
  return { pitching, impact, wickets, verdict, reason };
}

/** Rebuilds the flight from the tracked points: before the bounce a gravity curve leaving the hand
 *  at initialAngle and bending sideways by `swing`; after it a curve through the bounce, crease and
 *  stumps points (impact sits on it to within millimetres). Returns sample points in Hawk-Eye axes
 *  with the time (s) and distance (m) to each. */
export function trackPath(d: LbwDelivery) {
  const [rx, ry, rz] = d.release, [bx, by] = d.bounce, [ix, iy, iz] = d.impact, [sy, sz] = d.stumps, [cy, cz] = d.crease;
  const D = rx - bx, ta = Math.tan(THREE.MathUtils.degToRad(d.initialAngle)), a = (-rz - ta * D) / (D * D);
  const c = (THREE.MathUtils.degToRad(d.swing) * D) / 2, lin = by - ry - c;
  const pre = (x: number): [number, number] => { const s = rx - x, u = s / D; return [ry + lin * u + c * u * u, rz + ta * s + a * s * s]; };
  // after the bounce: a quadratic through bounce, crease and stumps, or (bounce at the crease or
  // later) one leaving the pitch at bounceAngle and reaching the stumps point
  let post: (x: number) => [number, number];
  if (bx > CREASE_X + 0.3) {
    const xs = [bx, CREASE_X, STUMPS_X];
    const quad = (vs: number[]) => (x: number) => {
      let v = 0;
      for (let i = 0; i < 3; i++) { let l = 1; for (let j = 0; j < 3; j++) if (j !== i) l *= (x - xs[j]) / (xs[i] - xs[j]); v += vs[i] * l; }
      return v;
    };
    const fy = quad([by, cy, sy]), fz = quad([0, cz, sz]);
    post = (x) => [fy(x), fz(x)];
  } else {
    const L = Math.max(bx - STUMPS_X, 0.05), tb = Math.tan(THREE.MathUtils.degToRad(d.bounceAngle)), k = (sz - tb * L) / (L * L);
    post = (x) => { const s = bx - x; return [by + ((sy - by) * s) / L, tb * s + k * s * s]; };
  }
  const raw = (x: number): [number, number] => (x >= bx ? pre(x) : post(x));
  // nudge so the drawn path goes exactly through the tracked impact and stumps points
  const eI = [iy - raw(ix)[0], iz - raw(ix)[1]], eS0 = raw(STUMPS_X);
  const fix = (x: number): [number, number] => {
    const [y, z] = raw(x);
    if (x >= ix) { const w = (rx - x) / (rx - ix); return [y + eI[0] * w, z + eI[1] * w]; }
    const w = (x - STUMPS_X) / (ix - STUMPS_X);
    const eS = [sy - eS0[0], sz - eS0[1]];
    return [y + eI[0] * w + eS[0] * (1 - w), z + eI[1] * w + eS[1] * (1 - w)];
  };
  const xsAll = new Set<number>([ix, STUMPS_X]);
  if (bx < rx && bx > STUMPS_X) xsAll.add(bx);
  for (let i = 0; i <= 300; i++) xsAll.add(rx + ((STUMPS_X - rx) * i) / 300);
  const xs = [...xsAll].sort((p, q) => q - p);
  const v0 = d.kmh / 3.6, vPost = v0 * THREE.MathUtils.clamp(d.pbr / 100, 0.45, 1);
  const pts: { p: THREE.Vector3; t: number; s: number; x: number }[] = [];
  let t = 0, s = 0;
  xs.forEach((x, i) => {
    const [y, z] = fix(x);
    const p = new THREE.Vector3(y, Math.max(z, DRAW_R * 0.9), x);  // world: (across, up, along); never below the turf
    if (i) {
      const prev = pts[i - 1], seg = p.distanceTo(prev.p);
      const v = x >= bx ? v0 * (1 - 0.04 * ((rx - x) / D)) : vPost;           // a little air drag before the bounce
      t += seg / v; s += seg;
    }
    pts.push({ p, t, s, x });
  });
  const idx = (x: number) => pts.findIndex((q) => q.x === x);
  const full = bx < ix;
  return { pts, iBounce: full || bx <= STUMPS_X ? -1 : idx(bx), iImpact: idx(ix), full };
}

interface SceneOptions {
  stage: HTMLElement;
  onEvent?: (e: LbwEvent) => void;
}

/** Throws when WebGL is unavailable; anything created before the failure is released first. */
export function createLbwScene(opts: SceneOptions): LbwSceneHandle {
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

function buildScene(renderer: THREE.WebGLRenderer, { stage, onEvent }: SceneOptions): LbwSceneHandle {
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const emit = (e: LbwEvent) => onEvent?.(e);

  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.NeutralToneMapping;
  stage.append(renderer.domElement);
  const el = renderer.domElement;
  el.style.touchAction = 'none';
  const maxTex = renderer.capabilities.maxTextureSize;
  const aniso = renderer.capabilities.getMaxAnisotropy();

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#1f4a26');
  scene.fog = new THREE.Fog('#1f4a26', 30, 75);
  const camera = new THREE.PerspectiveCamera(34, 16 / 9, 0.05, 250);

  scene.add(new THREE.HemisphereLight('#EAF2FF', '#3A5A2A', 1.3));
  const sun = new THREE.DirectionalLight('#FFF6E6', 2.3);
  sun.position.set(-5, 16, -4);
  sun.target.position.set(0, 0, -9);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -3, right: 3, top: 4, bottom: -4, near: 2, far: 40 });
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
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  function grain(g: CanvasRenderingContext2D, w: number, h: number, amt: number) {
    const img = g.getImageData(0, 0, w, h), px = img.data;
    for (let i = 0; i < px.length; i += 4) { const n = (rnd() - 0.5) * amt; px[i] += n; px[i + 1] += n; px[i + 2] += n * 0.8; }
    g.putImageData(img, 0, 0);
  }

  // Environment for the glossy ball and stumps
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

  // ── Outfield ──
  const grassTex = canvasTex(1024, 1024, (g, w, h) => {
    for (let i = 0; i < 8; i++) { g.fillStyle = i % 2 ? '#2a5c2b' : '#326b32'; g.fillRect(0, (i * h) / 8, w, h / 8); }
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
  grassTex.repeat.set(200 / 22, 200 / 22);
  const grass = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), new THREE.MeshLambertMaterial({ map: grassTex }));
  grass.rotation.x = -Math.PI / 2; grass.position.y = -0.004; grass.receiveShadow = true; scene.add(grass);

  // ── The whole strip, both ends ──
  const STRIP_FROM = -HALF - 2.2, STRIP_TO = HALF + 2.2, STRIP_LEN = STRIP_TO - STRIP_FROM;
  const PW = 512, PH = Math.min(4096, maxTex);
  const sx = PW / PITCH_W, sz = PH / STRIP_LEN;
  const X = (x: number) => (x + PITCH_W / 2) * sx, Z = (z: number) => (z - STRIP_FROM) * sz;
  const pitchTex = canvasTex(PW, PH, (g) => {
    g.fillStyle = '#CDB88A'; g.fillRect(0, 0, PW, PH);
    for (let i = 0; i < 1400; i++) {
      const x = rnd() * PW, y = rnd() * PH, r = 10 + rnd() * 70, light = rnd() < 0.5;
      const rg = g.createRadialGradient(x, y, 0, x, y, r);
      rg.addColorStop(0, light ? `rgba(245,232,200,${0.05 + rnd() * 0.08})` : `rgba(130,105,68,${0.04 + rnd() * 0.07})`);
      rg.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = rg; g.fillRect(x - r, y - r, 2 * r, 2 * r);
    }
    grain(g, PW, PH, 18);
    g.lineCap = 'round';
    for (let i = 0; i < 500; i++) {
      let x = rnd() * PW, y = rnd() * PH, a = rnd() * Math.PI * 2;
      g.strokeStyle = `rgba(95,72,42,${0.10 + rnd() * 0.14})`; g.lineWidth = 0.6 + rnd() * 0.9;
      g.beginPath(); g.moveTo(x, y);
      for (let k = 0, n = 4 + rnd() * 9; k < n; k++) { a += (rnd() - 0.5) * 1.3; x += Math.cos(a) * (3 + rnd() * 6); y += Math.sin(a) * (3 + rnd() * 6); g.lineTo(x, y); }
      g.stroke();
    }
    for (const side of [0, 1]) {
      const x0 = side ? PW : 0, x1 = side ? PW - 0.14 * sx : 0.14 * sx, lg = g.createLinearGradient(x0, 0, x1, 0);
      lg.addColorStop(0, 'rgba(70,112,52,0.55)'); lg.addColorStop(1, 'rgba(70,112,52,0)');
      g.fillStyle = lg; g.fillRect(Math.min(x0, x1), 0, Math.abs(x1 - x0), PH);
    }
    const lw = 0.05 * sz, cw = 0.05 * sx;
    g.fillStyle = '#FBFBF6';
    for (const e of [-1, 1]) {
      const stumps = e * HALF, pop = e * (HALF - POPPING);
      g.fillRect(X(-RETURN), Z(stumps) - lw / 2, X(RETURN) - X(-RETURN), lw);              // bowling crease
      g.fillRect(0, Z(pop) - lw / 2, PW, lw);                                               // popping crease
      const z0 = Z(pop), z1 = Z(stumps + e * 1.22);
      for (const x of [-RETURN, RETURN]) g.fillRect(X(x) - cw / 2, Math.min(z0, z1), cw, Math.abs(z1 - z0));
    }
  });
  const strip = new THREE.Mesh(new THREE.PlaneGeometry(PITCH_W, STRIP_LEN), new THREE.MeshLambertMaterial({ map: pitchTex }));
  strip.rotation.x = -Math.PI / 2; strip.position.z = (STRIP_FROM + STRIP_TO) / 2; strip.receiveShadow = true; scene.add(strip);
  {
    const mat = new THREE.MeshBasicMaterial({ color: '#F4F4EE' });
    const len = 1.83 - PITCH_W / 2 + 0.25;
    for (const e of [-1, 1]) for (const s of [-1, 1]) {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(len, 0.05), mat);
      m.rotation.x = -Math.PI / 2; m.position.set(s * (PITCH_W / 2 + len / 2), 0.001, e * (HALF - POPPING)); scene.add(m);
    }
  }

  // ── Stumps at both ends; the batter's end ones can be knocked back ──
  const wood = new THREE.MeshStandardMaterial({ color: '#F5E7C4', roughness: 0.45 });
  const tape = new THREE.MeshStandardMaterial({ color: '#1C2E78', roughness: 0.5 });
  const stumpGeo = new THREE.CylinderGeometry(STUMP_R, STUMP_R * 0.9, WICKET_H, 24);
  stumpGeo.translate(0, WICKET_H / 2, 0);                                  // pivot at the base so a hit can tilt it
  const bandGeo = new THREE.CylinderGeometry(STUMP_R + 0.0006, STUMP_R + 0.0006, 0.12, 24);
  const bailGeo = new THREE.CylinderGeometry(0.009, 0.009, 0.11, 12);
  const batStumps: THREE.Mesh[] = [];
  const bails: { m: THREE.Mesh; home: THREE.Vector3; v: THREE.Vector3; spin: THREE.Vector3; live: boolean }[] = [];
  for (const end of [STUMPS_X, -STUMPS_X]) {
    for (const x of [-STUMP_C, 0, STUMP_C]) {
      const s = new THREE.Mesh(stumpGeo, wood.clone()); s.position.set(x, 0, end); s.castShadow = true;
      const band = new THREE.Mesh(bandGeo, tape); band.position.set(0, WICKET_H - 0.16, 0); s.add(band);
      scene.add(s);
      if (end === STUMPS_X) batStumps.push(s);
    }
    for (const x of [-STUMP_C / 2, STUMP_C / 2]) {
      const b = new THREE.Mesh(bailGeo, wood); b.rotation.z = Math.PI / 2; b.position.set(x, WICKET_H + 0.009, end); b.castShadow = true; scene.add(b);
      if (end === STUMPS_X) bails.push({ m: b, home: b.position.clone(), v: new THREE.Vector3(), spin: new THREE.Vector3(), live: false });
    }
  }

  // ── Zones: the line of the stumps down the pitch, and the wicket zone at the stumps ──
  const corridorTex = canvasTex(64, 1024, (g, W, H) => {
    g.fillStyle = 'rgba(255,255,255,0.9)'; g.fillRect(0, 0, W, H);
    g.fillStyle = 'rgba(255,255,255,1)'; g.fillRect(0, 0, 4, H); g.fillRect(W - 4, 0, 4, H);
  });
  const corridorMat = new THREE.MeshBasicMaterial({ map: corridorTex, color: '#FFFFFF', transparent: true, opacity: 0.12, depthWrite: false, toneMapped: false });
  const corridor = new THREE.Mesh(new THREE.PlaneGeometry(HW * 2 + BALL_R * 2, HALF * 2), corridorMat);
  corridor.rotation.x = -Math.PI / 2; corridor.position.y = 0.002; corridor.renderOrder = 1; scene.add(corridor);

  const zoneTex = canvasTex(256, 768, (g, W, H) => {
    g.fillStyle = 'rgba(255,255,255,0.22)'; g.fillRect(0, 0, W, H);
    g.strokeStyle = '#FFFFFF'; g.lineWidth = 10; g.strokeRect(5, 5, W - 10, H - 10);
    g.strokeStyle = 'rgba(255,255,255,0.35)'; g.lineWidth = 3;
    for (let y = H / 8; y < H; y += H / 8) { g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); }
  });
  const zoneMat = new THREE.MeshBasicMaterial({ map: zoneTex, color: '#FFFFFF', transparent: true, opacity: 0.0, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
  const zone = new THREE.Mesh(new THREE.PlaneGeometry(HW * 2, BAILS_TOP), zoneMat);
  zone.position.set(0, BAILS_TOP / 2, STUMPS_X + 0.045); zone.renderOrder = 6; scene.add(zone);

  // ── Shared sprites and materials ──
  const ringTex = canvasTex(256, 256, (g, W) => {
    g.strokeStyle = '#FFFFFF'; g.lineWidth = 12; g.beginPath(); g.arc(W / 2, W / 2, W / 2 - 12, 0, Math.PI * 2); g.stroke();
    const rg = g.createRadialGradient(W / 2, W / 2, 0, W / 2, W / 2, W / 2); rg.addColorStop(0.6, 'rgba(255,255,255,0)'); rg.addColorStop(0.92, 'rgba(255,255,255,0.4)'); rg.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = rg; g.fillRect(0, 0, W, W);
  });
  const glowTex = canvasTex(256, 256, (g, W) => {
    const rg = g.createRadialGradient(W / 2, W / 2, 0, W / 2, W / 2, W / 2);
    rg.addColorStop(0, 'rgba(255,255,255,1)'); rg.addColorStop(0.25, 'rgba(255,255,255,0.55)'); rg.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = rg; g.fillRect(0, 0, W, W);
  });
  const blobTex = canvasTex(128, 128, (g, W) => {
    const rg = g.createRadialGradient(W / 2, W / 2, 0, W / 2, W / 2, W / 2);
    rg.addColorStop(0, 'rgba(0,0,0,0.55)'); rg.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = rg; g.fillRect(0, 0, W, W);
  });
  const dashTex = canvasTex(128, 8, (g, W, H) => { g.fillStyle = '#FFFFFF'; g.fillRect(0, 0, W * 0.6, H); });
  dashTex.wrapS = THREE.RepeatWrapping;

  // The ball: a glossy white one (IPL), with a ghost for the projection
  const ballTex = canvasTex(1024, 512, (g, W, H) => {
    g.fillStyle = '#F7F5EF'; g.fillRect(0, 0, W, H);
    grain(g, W, H, 10);
    const y = H / 2;
    g.fillStyle = 'rgba(0,0,0,0.18)'; g.fillRect(0, y - 2, W, 4);
    g.strokeStyle = '#2F6B3A'; g.lineWidth = 5;
    for (const off of [-13, 13]) for (let x = 0; x < W; x += 16) { g.beginPath(); g.moveTo(x, y + off - 5); g.lineTo(x + 7, y + off + 5); g.stroke(); }
  });
  const ballGeo = new THREE.SphereGeometry(DRAW_R, 48, 32);
  const ball = new THREE.Mesh(ballGeo, new THREE.MeshPhysicalMaterial({ map: ballTex, roughness: 0.38, clearcoat: 1, clearcoatRoughness: 0.1, envMapIntensity: 1, transparent: true }));
  ball.castShadow = true; scene.add(ball);
  const ghost = new THREE.Mesh(ballGeo, new THREE.MeshStandardMaterial({ color: '#FFE2A8', emissive: '#FFB020', emissiveIntensity: 0.35, roughness: 0.3, transparent: true, opacity: 0.75 }));
  scene.add(ghost);
  const ballGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: '#AFC3FF', transparent: true, opacity: 0.0, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
  ballGlow.scale.setScalar(0.32); scene.add(ballGlow);
  const blob = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: blobTex, transparent: true, depthWrite: false }));
  blob.rotation.x = -Math.PI / 2; blob.renderOrder = 2; scene.add(blob);

  // Per-delivery objects, rebuilt by play()
  let dyn: THREE.Object3D[] = [];
  const addDyn = <T extends THREE.Object3D>(o: T) => { dyn.push(o); scene.add(o); return o; };

  // ── Camera rig: poses blended by the timeline, plus a drag orbit once the review is done ──
  interface Pose { pos: THREE.Vector3; tgt: THREE.Vector3; fov: number }
  const pose = (p: [number, number, number], t: [number, number, number], fov = 34): Pose => ({ pos: new THREE.Vector3(...p), tgt: new THREE.Vector3(...t), fov });
  const mixPose = (a: Pose, b: Pose, k: number): Pose => ({ pos: a.pos.clone().lerp(b.pos, k), tgt: a.tgt.clone().lerp(b.tgt, k), fov: a.fov + (b.fov - a.fov) * k });
  const ease = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2);
  const orbit = { th: 0, ph: 0 };
  let drag: { x: number; y: number; th: number; ph: number } | null = null;

  // ── State for the current delivery ──
  let cur: null | {
    d: LbwDecision; del: LbwDelivery; pts: ReturnType<typeof trackPath>['pts']; iBounce: number; iImpact: number; full: boolean;
    phases: { name: string; dur: number; start: number }[]; total: number;
    trailA: { geo: THREE.TubeGeometry; glow: THREE.TubeGeometry; segs: number; s0: number; s1: number };
    trailP: { geo: THREE.TubeGeometry; segs: number; s0: number; s1: number; mat: THREE.MeshBasicMaterial };
    poses: { intro0: Pose; intro1: Pose; chase: Pose; side: Pose; zone: Pose };
    fx: { bounceRing: THREE.Mesh; bounceMark: THREE.Mesh; impactRing: THREE.Sprite; impactFlash: THREE.Sprite; pad: THREE.Mesh; dust: { s: THREE.Sprite; v: THREE.Vector3 }[]; hitStump: number };
    fired: Set<string>;
  } = null;
  let t0 = -1, frames = 0, seekT: number | null = null;

  const RADIAL = 10;
  function tube(points: THREE.Vector3[], r: number) {
    const curve = new THREE.CatmullRomCurve3(points, false, 'centripetal');
    const segs = Math.max(8, points.length * 2);
    const geo = new THREE.TubeGeometry(curve, segs, r, RADIAL, false);
    geo.setDrawRange(0, 0);
    return { geo, segs };
  }

  function clearDyn() {
    for (const o of dyn) { scene.remove(o); disposeTree(o); }
    dyn = [];
  }

  function play(del: LbwDelivery) {
    clearDyn();
    const dec = lbwDecision(del);
    const { pts, iBounce, iImpact, full } = trackPath(del);
    const tone = (c: Parameters<typeof callTone>[0]) => CALL_COLORS[callTone(c)];

    // trails
    const actualPts = pts.slice(0, iImpact + 1).map((q) => q.p);
    const projPts = pts.slice(iImpact).map((q) => q.p);
    const A = tube(actualPts, 0.011), G = tube(actualPts, 0.026);
    const trailMat = new THREE.MeshBasicMaterial({ color: '#C9D2FF', toneMapped: false, transparent: true, opacity: 0.95 });
    const glowMat = new THREE.MeshBasicMaterial({ color: '#5D5FEF', toneMapped: false, transparent: true, opacity: 0.35, depthWrite: false, blending: THREE.AdditiveBlending });
    addDyn(new THREE.Mesh(A.geo, trailMat)); addDyn(new THREE.Mesh(G.geo, glowMat));
    const P = tube(projPts, 0.013);
    const dash = dashTex.clone(); dash.needsUpdate = true; textures.push(dash);
    const projLen = pts[pts.length - 1].s - pts[iImpact].s;
    dash.repeat.set(Math.max(2, projLen / 0.07), 1);
    const projMat = new THREE.MeshBasicMaterial({ color: tone(dec.wickets), map: dash, alphaMap: dash, transparent: true, opacity: 0.95, depthWrite: false, toneMapped: false });
    addDyn(new THREE.Mesh(P.geo, projMat));

    // bounce: mark on the pitch and an expanding ring, plus dust
    const bp = iBounce >= 0 ? pts[iBounce].p : null;
    const markMat = new THREE.MeshBasicMaterial({ map: ringTex, color: tone(dec.pitching), transparent: true, opacity: 0, depthWrite: false, toneMapped: false });
    const bounceMark = addDyn(new THREE.Mesh(new THREE.CircleGeometry(BALL_R * 1.5, 32), new THREE.MeshBasicMaterial({ color: tone(dec.pitching), transparent: true, opacity: 0, depthWrite: false, toneMapped: false })));
    bounceMark.rotation.x = -Math.PI / 2; bounceMark.renderOrder = 3;
    const bounceRing = addDyn(new THREE.Mesh(new THREE.PlaneGeometry(BALL_R * 8, BALL_R * 8), markMat));
    bounceRing.rotation.x = -Math.PI / 2; bounceRing.renderOrder = 3;
    if (bp) { bounceMark.position.set(bp.x, 0.004, bp.z); bounceRing.position.set(bp.x, 0.005, bp.z); }
    const dust = Array.from({ length: 26 }, () => {
      const s = addDyn(new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: '#E8D6AE', transparent: true, opacity: 0, depthWrite: false })));
      const a = rnd() * Math.PI * 2, sp = 0.25 + rnd() * 0.6;
      return { s, v: new THREE.Vector3(Math.cos(a) * sp, 0.25 + rnd() * 0.6, Math.sin(a) * sp - 0.6) };
    });

    // impact: a ghost pad, a flash and a ring that stays
    const ip = pts[iImpact].p;
    const padTop = Math.max(0.62, ip.y + 0.22), padR = 0.075;
    const pad = addDyn(new THREE.Mesh(new THREE.CapsuleGeometry(padR, padTop - 0.06 - padR * 2, 8, 24),
      new THREE.MeshPhysicalMaterial({ color: '#F3F6FF', roughness: 0.35, clearcoat: 0.6, transparent: true, opacity: 0.55, depthWrite: false })));
    pad.position.set(ip.x, 0.03 + padTop / 2, ip.z - padR - DRAW_R * 0.6); pad.renderOrder = 4;
    const impactRing = addDyn(new THREE.Sprite(new THREE.SpriteMaterial({ map: ringTex, color: tone(dec.impact), transparent: true, opacity: 0, depthTest: false, depthWrite: false, toneMapped: false })));
    impactRing.position.copy(ip); impactRing.renderOrder = 8;
    const impactFlash = addDyn(new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: '#FFFFFF', transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false })));
    impactFlash.position.copy(ip);

    // which stump the projection hits
    const sy = pts[pts.length - 1].p.x;
    const hitStump = [-STUMP_C, 0, STUMP_C].reduce((best, x, i, arr) => (Math.abs(sy - x) < Math.abs(sy - arr[best]) ? i : best), 0);

    // timeline (wall seconds); flight in slow motion, the projection slower still
    const tB = iBounce >= 0 ? pts[iBounce].t : pts[iImpact].t, tI = pts[iImpact].t, tS = pts[pts.length - 1].t;
    const preEnd = full ? tI : tB;
    const spec: [string, number][] = [
      ['intro', 1.0],
      ['pre', preEnd * SLOW],
      ['post', full ? 0 : (tI - tB) * SLOW * 1.6],
      ['freeze', 0.75],
      ['toSide', 1.2],
      ['proj', Math.max(1.4, (tS - tI) * SLOW * 4)],
      ['hold', 0.6],
      ['toZone', 1.2],
      ['reveal', 1.1],
      ['done', Infinity],
    ];
    let acc = 0;
    const phases = spec.map(([name, dur]) => { const p = { name, dur, start: acc }; acc += dur; return p; });
    const total = phases[phases.length - 1].start;            // when 'done' begins

    const offSign = del.hand === 'L' ? 1 : -1;                // world x of the off side
    const [rx, ry] = [del.release[0], del.release[1]];
    const poses = {
      intro0: pose([ry * 0.6, 3.0, rx + 6.4], [ry * 0.3, 1.1, rx - 6], 40),
      intro1: pose([ry * 0.55, 2.7, rx + 4.6], [ry * 0.25, 0.85, rx - 8], 38),
      chase: pose([ip.x * 0.5 + offSign * 1.1, 1.55, ip.z + 4.4], [ip.x * 0.8, 0.38, ip.z - 0.9], 36),
      side: pose([offSign * 2.9, 1.15, ip.z + 1.3], [(ip.x + sy) / 2, 0.42, (ip.z + STUMPS_X) / 2], 36),
      zone: pose([sy * 0.35 + offSign * 0.35, 0.66, STUMPS_X + 3.1], [0, 0.38, STUMPS_X], 28),
    };

    cur = {
      d: dec, del, pts, iBounce, iImpact, full, phases, total,
      trailA: { geo: A.geo, glow: G.geo, segs: A.segs, s0: 0, s1: pts[iImpact].s },
      trailP: { geo: P.geo, segs: P.segs, s0: pts[iImpact].s, s1: pts[pts.length - 1].s, mat: projMat },
      poses, fx: { bounceRing, bounceMark, impactRing, impactFlash, pad, dust, hitStump }, fired: new Set(),
    };
    // reset the wicket
    batStumps.forEach((s) => { s.rotation.set(0, 0, 0); (s.material as THREE.MeshStandardMaterial).emissive.set('#000000'); });
    bails.forEach((b) => { b.m.position.copy(b.home); b.m.rotation.set(0, 0, Math.PI / 2); b.live = false; });
    zoneMat.color.set('#FFFFFF'); zoneMat.opacity = 0; corridorMat.color.set('#FFFFFF'); corridorMat.opacity = 0.12;
    orbit.th = orbit.ph = 0;
    frames = 0; t0 = -1;
    emit({ type: 'reset' });
  }

  // ball position at a time along the real flight (seconds)
  const tmp = new THREE.Vector3();
  function atTime(t: number, out: THREE.Vector3) {
    const pts = cur!.pts;
    if (t <= 0) return { s: 0, p: out.copy(pts[0].p) };
    let lo = 0, hi = pts.length - 1;
    if (t >= pts[hi].t) return { s: pts[hi].s, p: out.copy(pts[hi].p) };
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (pts[m].t <= t) lo = m; else hi = m; }
    const k = (t - pts[lo].t) / (pts[hi].t - pts[lo].t);
    out.copy(pts[lo].p).lerp(pts[hi].p, k);
    return { s: pts[lo].s + (pts[hi].s - pts[lo].s) * k, p: out };
  }
  const grow = (geo: THREE.TubeGeometry, segs: number, frac: number) => geo.setDrawRange(0, Math.floor(THREE.MathUtils.clamp(frac, 0, 1) * segs) * RADIAL * 6);

  function fire(name: string, fn: () => void) { if (cur && !cur.fired.has(name)) { cur.fired.add(name); fn(); } }

  function frame(now: number) {
    if (!cur) { renderer.render(scene, camera); return; }
    if (++frames === 2) t0 = now;
    const T = seekT !== null ? seekT : reduceMotion.matches ? cur.total + 5 : t0 < 0 ? 0 : (now - t0) / 1000;
    const c = cur, { pts, iImpact, poses, fx, d, del } = c;
    const ph = (n: string) => c.phases.find((p) => p.name === n)!;
    const local = (n: string) => { const p = ph(n); return THREE.MathUtils.clamp((T - p.start) / (p.dur || 1e-6), 0, 1); };
    const after = (n: string) => T >= ph(n).start + ph(n).dur;
    const tI = pts[iImpact].t, tB = c.iBounce >= 0 ? pts[c.iBounce].t : tI;

    // where the real ball is
    let tSim = 0;
    if (T < ph('pre').start) tSim = 0;
    else if (!after('pre')) tSim = local('pre') * (c.full ? tI : tB);
    else if (!after('post')) tSim = tB + local('post') * (tI - tB);
    else tSim = tI;
    const { s: sBall } = atTime(tSim, tmp);
    ball.position.copy(tmp);
    ball.rotation.set(-sBall / DRAW_R, 0.3, 0);
    const inFlight = T >= ph('pre').start && !after('post');
    // the glow follows the ball in flight and fades once it stops at the pad
    const glowM = ballGlow.material as THREE.SpriteMaterial;
    glowM.opacity = inFlight ? 0.7 : T < ph('pre').start ? 0.5 + 0.3 * Math.sin(now / 160) : Math.max(0, glowM.opacity - 0.03);
    ballGlow.position.copy(ball.position);
    const fadeOut = 1 - local('toZone');                      // the real ball and pad clear the view of the stumps
    (ball.material as THREE.MeshPhysicalMaterial).opacity = (after('freeze') ? 0.55 : 1) * fadeOut;
    ball.visible = fadeOut > 0.01;
    blob.position.set(ball.position.x, 0.003, ball.position.z);
    const hgt = Math.max(ball.position.y, 0); blob.scale.setScalar(0.07 + hgt * 0.12);
    (blob.material as THREE.MeshBasicMaterial).opacity = THREE.MathUtils.clamp(1 - hgt / 2.6, 0.15, 1);

    // trails
    grow(c.trailA.geo, c.trailA.segs, sBall / c.trailA.s1);
    grow(c.trailA.glow, c.trailA.segs, sBall / c.trailA.s1);

    // the projection: a ghost ball runs on to the stumps
    const pk = ease(local('proj'));
    const tProj = tI + pk * (pts[pts.length - 1].t - tI);
    const { s: sGhost } = atTime(tProj, tmp);
    ghost.visible = T >= ph('proj').start;
    ghost.position.copy(tmp);
    ghost.rotation.set(-sGhost / DRAW_R, 0.3, 0);
    grow(c.trailP.geo, c.trailP.segs, T >= ph('proj').start ? (sGhost - c.trailP.s0) / (c.trailP.s1 - c.trailP.s0) : 0);
    if (c.trailP.mat.map) c.trailP.mat.map.offset.x = -now / 900;

    // events and effects
    if (T >= ph('pre').start) fire('release', () => emit({ type: 'release', kmh: del.kmh }));
    if (c.iBounce >= 0 && tSim >= tB) fire('pitching', () => emit({ type: 'pitching', call: d.pitching, swing: del.swing }));
    if (c.full && tSim >= tI) fire('pitching', () => emit({ type: 'pitching', call: 'full', swing: del.swing }));
    const sinceBounce = c.iBounce >= 0 ? (T - (ph('pre').start + ph('pre').dur)) : -1;
    {
      const rm = fx.bounceRing.material as THREE.MeshBasicMaterial, mm = fx.bounceMark.material as THREE.MeshBasicMaterial;
      if (sinceBounce >= 0) {
        const k = THREE.MathUtils.clamp(sinceBounce / 0.9, 0, 1);
        fx.bounceRing.scale.setScalar(0.4 + 2.2 * k); rm.opacity = 0.95 * (1 - k);
        mm.opacity = Math.min(0.95, sinceBounce * 3);
        corridorMat.color.set(CALL_COLORS[callTone(d.pitching)]); corridorMat.opacity = 0.12 + 0.18 * Math.max(0, 1 - sinceBounce / 1.4) + 0.08;
        for (const p of fx.dust) {
          const m = p.s.material as THREE.SpriteMaterial, kk = THREE.MathUtils.clamp(sinceBounce / 0.8, 0, 1);
          p.s.position.set(pts[c.iBounce].p.x + p.v.x * kk * 0.35, 0.01 + p.v.y * kk * 0.25 - 0.3 * kk * kk * 0.25, pts[c.iBounce].p.z + p.v.z * kk * 0.35);
          p.s.scale.setScalar(0.03 + 0.09 * kk); m.opacity = 0.55 * (1 - kk);
        }
      } else { rm.opacity = 0; mm.opacity = 0; for (const p of fx.dust) (p.s.material as THREE.SpriteMaterial).opacity = 0; }
    }
    const sinceImpact = T - ph('freeze').start;
    if (sinceImpact >= 0) fire('impact', () => emit({ type: 'impact', call: d.impact, deviation: del.deviation }));
    {
      const fm = fx.impactFlash.material as THREE.SpriteMaterial, im = fx.impactRing.material as THREE.SpriteMaterial;
      if (sinceImpact >= 0) {
        const k = THREE.MathUtils.clamp(sinceImpact / 0.5, 0, 1);
        fm.opacity = 0.9 * (1 - k); fx.impactFlash.scale.setScalar(0.1 + 0.7 * k);
        im.opacity = Math.min(1, sinceImpact * 4) * 0.95 * fadeOut; fx.impactRing.scale.setScalar(0.12 + 0.05 * Math.max(0, 1 - sinceImpact * 2) + 0.012 * Math.sin(now / 200));
      } else { fm.opacity = 0; im.opacity = 0; }
      const pm = fx.pad.material as THREE.MeshPhysicalMaterial;
      pm.opacity = (sinceImpact < 0 ? 0.55 : sinceImpact < 0.25 ? 0.75 : Math.max(0.14, 0.75 - (sinceImpact - 0.25) * 0.6)) * fadeOut;
      fx.pad.visible = pm.opacity > 0.01;
      pm.emissive.set(sinceImpact >= 0 && sinceImpact < 0.3 ? CALL_COLORS[callTone(d.impact)] : '#000000');
    }
    // arrival at the stumps
    const arrived = T >= ph('proj').start + ph('proj').dur;
    if (arrived) fire('arrive', () => {
      if (d.wickets !== 'missing') {
        const s = batStumps[fx.hitStump];
        (s.material as THREE.MeshStandardMaterial).emissive.set(CALL_COLORS[callTone(d.wickets)]);
        if (d.wickets === 'hitting') bails.forEach((b, i) => {
          b.live = true;
          b.v.set((i ? 1 : -1) * (0.4 + rnd() * 0.5), 1.4 + rnd() * 0.6, -(0.9 + rnd() * 0.6));
          b.spin.set(rnd() * 14 - 7, rnd() * 14 - 7, rnd() * 14 - 7);
        });
      }
    });
    if (arrived && d.wickets === 'hitting' && !reduceMotion.matches) {
      const k = THREE.MathUtils.clamp((T - ph('hold').start) / 0.25, 0, 1);
      batStumps[fx.hitStump].rotation.x = -0.22 * ease(k);
    }
    // bails fly with gravity
    const dt = 1 / 60;
    for (const b of bails) {
      if (!b.live) continue;
      if (reduceMotion.matches) { b.m.position.set(b.home.x * 3, 0.01, STUMPS_X - 0.6); continue; }
      b.v.y -= 9.81 * dt; b.m.position.addScaledVector(b.v, dt);
      b.m.rotation.x += b.spin.x * dt; b.m.rotation.y += b.spin.y * dt; b.m.rotation.z += b.spin.z * dt;
      if (b.m.position.y < 0.01) { b.m.position.y = 0.01; b.v.multiplyScalar(0.35); b.v.y = Math.abs(b.v.y) * 0.3; b.spin.multiplyScalar(0.5); if (b.v.length() < 0.05) b.live = false; }
    }
    // the wicket zone lights up with the call
    if (T >= ph('proj').start) {
      const k = THREE.MathUtils.clamp((T - ph('proj').start) / 0.6, 0, 1);
      if (!arrived) { zoneMat.color.set('#FFFFFF'); zoneMat.opacity = 0.5 * k; }
      else { zoneMat.color.set(CALL_COLORS[callTone(d.wickets)]); zoneMat.opacity = 0.75 + 0.15 * Math.sin(now / 260); }
    }
    if (T >= ph('reveal').start) fire('wickets', () => emit({ type: 'wickets', call: d.wickets }));
    if (T >= ph('reveal').start + 0.9) fire('verdict', () => emit({ type: 'verdict', decision: d }));

    // camera
    let P: Pose;
    if (T < ph('pre').start) P = mixPose(poses.intro0, poses.intro1, ease(local('intro')));
    else if (!after('freeze')) {
      const u = THREE.MathUtils.clamp(sBall / c.trailA.s1, 0, 1);
      P = mixPose(poses.intro1, poses.chase, ease(u));
      if (sinceImpact >= 0 && sinceImpact < 0.3 && !reduceMotion.matches) P.pos.y += 0.012 * Math.sin(sinceImpact * 90) * (1 - sinceImpact / 0.3);
    }
    else if (!after('toSide')) P = mixPose(poses.chase, poses.side, ease(local('toSide')));
    else if (!after('hold')) { P = mixPose(poses.side, poses.side, 0); P.pos.z -= 0.35 * ease(THREE.MathUtils.clamp((T - ph('proj').start) / (ph('proj').dur + ph('hold').dur), 0, 1)); }
    else if (!after('toZone')) { const s = mixPose(poses.side, poses.side, 0); s.pos.z -= 0.35; P = mixPose(s, poses.zone, ease(local('toZone'))); }
    else P = mixPose(poses.zone, poses.zone, 0);
    if (after('toZone')) {
      if (!drag) { orbit.th *= 0.985; orbit.ph *= 0.985; }
      const off = P.pos.clone().sub(P.tgt), sph = new THREE.Spherical().setFromVector3(off);
      sph.theta += orbit.th + (reduceMotion.matches ? 0 : 0.05 * Math.sin(now / 2600));
      sph.phi = THREE.MathUtils.clamp(sph.phi + orbit.ph, 0.35, 1.52);
      P.pos.copy(P.tgt).add(new THREE.Vector3().setFromSpherical(sph));
    }
    camera.position.copy(P.pos); camera.lookAt(P.tgt);
    if (Math.abs(camera.fov - P.fov) > 1e-3) { camera.fov = P.fov; camera.updateProjectionMatrix(); }
    renderer.render(scene, camera);
  }

  // drag to look around once the review has finished
  const onDown = (e: PointerEvent) => { drag = { x: e.clientX, y: e.clientY, th: orbit.th, ph: orbit.ph }; el.setPointerCapture(e.pointerId); };
  const onMove = (e: PointerEvent) => {
    if (!drag) return;
    orbit.th = THREE.MathUtils.clamp(drag.th - (e.clientX - drag.x) * 0.006, -2.6, 2.6);
    orbit.ph = THREE.MathUtils.clamp(drag.ph - (e.clientY - drag.y) * 0.004, -0.9, 0.5);
  };
  const onUp = () => { drag = null; };
  el.addEventListener('pointerdown', onDown);
  el.addEventListener('pointermove', onMove);
  el.addEventListener('pointerup', onUp);

  function resize() {
    const w = stage.clientWidth, h = stage.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
  }
  const ro = new ResizeObserver(resize); ro.observe(stage); resize();
  camera.position.set(0, 3.6, 20); camera.lookAt(0, 0.4, -4);
  renderer.setAnimationLoop(frame);

  function disposeTree(root: THREE.Object3D) {
    root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      mesh.geometry?.dispose();
      const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose()); else mat?.dispose();
    });
  }

  return {
    play,
    replay() { if (cur) play(cur.del); },
    seek(t) { seekT = t; },
    dispose() {
      renderer.setAnimationLoop(null);
      ro.disconnect();
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      clearDyn();
      disposeTree(scene);
      textures.forEach((t) => t.dispose());
      envTarget?.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      el.remove();
    },
  };
}
