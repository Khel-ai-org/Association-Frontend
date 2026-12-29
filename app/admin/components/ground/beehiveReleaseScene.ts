// Three.js scene for a batter's beehive and a bowler's release map, in the pitch map's look
// (pitchMapScene.ts): the same grass, clay pitch, creases, taped stumps and glossy seamed
// balls; like the pitch map, a drag tilts the view a little and it springs back, and the
// mouse wheel zooms in a little (double-click resets).
//   beehive — behind the bowler, balls where each delivery reached the batter (at the popping crease)
//   release — from the batter's end, balls where the bowler let go (at the bowler's popping crease)
// Framework-free, like pitchMapScene.ts: the modal mounts it and calls dispose() when it closes.
import * as THREE from 'three';
import { BALL_COLORS } from './pitchMapScene';

export type BallSpotMode = 'beehive' | 'release';
export type BallSpotKind = 'wicket' | 'boundary' | 'other';

export interface BallSpot {
  id: number;
  over: string;
  /** Heading of the ball's details card (the batter). */
  who: string;
  /** e.g. "1 run", "Dot ball", "Four", "Wicket (Bowled)" */
  result: string;
  kind: BallSpotKind;
  /** metres from the middle stump, + = the bowler's right (as seen from the bowler's end) */
  x: number;
  /** metres above the ground */
  h: number;
  /** Extra rows for the details card, e.g. [["Line", "Outside off"], ["Height", "0.85 m"]] */
  rows: [string, string][];
}

export interface BallSpotSceneHandle {
  /** Play the balls' pop-in again (used when the view goes full screen). */
  replay: () => void;
  dispose: () => void;
}

interface SceneOptions {
  stage: HTMLElement;
  card: HTMLElement;
  mode: BallSpotMode;
  balls: BallSpot[];
  /** Beehive only: the batter's hand, for the OFF SIDE / LEG SIDE labels (none when unknown). */
  hand?: 'right' | 'left' | null;
  /** CSS font-family for the text painted into the scene. */
  font?: string;
}

// Pitch geometry (metres), as pitchMapScene.ts. World: x across (+ = bowler's right), y up,
// z down the pitch (batter's stumps at z = 0, bowler's at z = LEN).
const LEN = 20.12, POPPING = 1.22, RETURN = 1.32, PITCH_W = 3.05, WICKET_H = 0.711, STUMP_X = 0.1143;
// Balls are drawn bigger than real (radius 0.036 m) so they read. Release points sit within a
// few centimetres of each other, so the release map's balls are smaller to keep them apart.
const BALL_SCALE: Record<BallSpotMode, number> = { beehive: 1.9, release: 1.4 };
const BALL_SEAMS: Record<BallSpotKind, string> = { wicket: '#F7F1E6', boundary: '#FFF1E2', other: '#DCDDFF' };
const DEFAULT_FONT = '"Manrope", "Inter", "Helvetica Neue", Arial, sans-serif';

// Per mode: where the balls sit, which way the camera looks, what must fit in the picture
// ([centre across, centre height, metres across, metres up]) and the ground labels.
// heights: the guide lines standing at that crease, in metres.
const MODES: Record<BallSpotMode, { z: number; facing: 1 | -1; frame: [number, number, number, number]; heights: number[] }> = {
  beehive: { z: POPPING, facing: 1, frame: [0, 0.6, 5.1, 3.36], heights: [0.5, 1, 1.5, 2] },
  release: { z: LEN - POPPING, facing: -1, frame: [0, 0.6, 5.1, 3.48], heights: [0.5, 1, 1.5, 2] },
};
const GUIDE_HALF = 1.6;                                                  // guide lines run 1.6 m either side of middle stump
const DIST = 15, CAM_Y = 1.5;                                            // camera distance from the balls' crease, and height
const LIMIT = { theta: 0.07, phiUp: 0.07, phiDown: 0.05 };             // how far a drag may tilt the view (as the pitch map)
const ZOOM = { max: 1.4, step: 0.0015 };                                // mouse-wheel zoom, 1x to 1.4x

/**
 * Throws when WebGL is unavailable; the caller shows a message instead. Anything created
 * before a failure is released before the error is rethrown.
 */
export function createBallSpotScene(opts: SceneOptions): BallSpotSceneHandle {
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

function buildScene(renderer: THREE.WebGLRenderer, { stage, card, mode, balls, hand, font }: SceneOptions): BallSpotSceneHandle {
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const FONT = font || DEFAULT_FONT;
  const cfg = MODES[mode];
  const R = 0.036 * BALL_SCALE[mode];
  const dir = cfg.facing;

  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.NeutralToneMapping;
  stage.append(renderer.domElement);
  const el = renderer.domElement;
  el.style.touchAction = 'none';
  const aniso = renderer.capabilities.getMaxAnisotropy();

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#1f4a26');
  scene.fog = new THREE.Fog('#1f4a26', 20, 62);
  const camera = new THREE.PerspectiveCamera(30, 16 / 9, 0.1, 200);

  scene.add(new THREE.HemisphereLight('#EAF2FF', '#3A5A2A', 1.35));
  const sun = new THREE.DirectionalLight('#FFF6E6', 2.6);
  sun.position.set(-7, 16, cfg.z + dir * 15);
  sun.target.position.set(0, 0, cfg.z);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -5, right: 5, top: 5, bottom: -5, near: 2, far: 50 });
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
  function blotch(g: CanvasRenderingContext2D, x: number, y: number, r: number, color: string) {
    const rg = g.createRadialGradient(x, y, 0, x, y, r);
    rg.addColorStop(0, color); rg.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = rg; g.fillRect(x - r, y - r, 2 * r, 2 * r);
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
    for (const [x, y, z, s] of [[-22, 30, 26 * dir, 14], [26, 24, -18 * dir, 10]]) {
      const p = new THREE.Mesh(new THREE.PlaneGeometry(s, s * 0.45), new THREE.MeshBasicMaterial({ color: new THREE.Color(6, 6, 5.6), side: THREE.DoubleSide }));
      p.position.set(x, y, z); p.lookAt(0, 0, 0); env.add(p);
    }
    const pm = new THREE.PMREMGenerator(renderer);
    envTarget = pm.fromScene(env, 0.03);
    scene.environment = envTarget.texture;
    pm.dispose();
    disposeTree(env);
  }

  const ground = (w: number, h: number, mat: THREE.Material, x: number, y: number, z: number) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    m.rotation.x = -Math.PI / 2; m.position.set(x, y, z); m.receiveShadow = true; scene.add(m);
    return m;
  };

  // ── Outfield: mown stripes ──
  const grassTex = canvasTex(1024, 1024, (g, w, h) => {
    for (let i = 0; i < 8; i++) { g.fillStyle = i % 2 ? '#2a5c2b' : '#326b32'; g.fillRect(0, (i * h) / 8, w, h / 8); }
    for (let i = 0; i < 260; i++) blotch(g, rnd() * w, rnd() * h, 30 + rnd() * 120, rnd() < 0.5 ? 'rgba(120,150,60,0.07)' : 'rgba(10,30,10,0.08)');
    for (let i = 0; i < 26000; i++) {
      const x = rnd() * w, y = rnd() * h, l = 2 + rnd() * 5;
      g.strokeStyle = rnd() < 0.5 ? `rgba(190,230,150,${rnd() * 0.10})` : `rgba(10,40,10,${rnd() * 0.14})`;
      g.lineWidth = 1; g.beginPath(); g.moveTo(x, y); g.lineTo(x + (rnd() - 0.5) * 2, y - l); g.stroke();
    }
    grain(g, w, h, 16);
  });
  grassTex.wrapS = grassTex.wrapT = THREE.RepeatWrapping;
  grassTex.repeat.set(160 / 22, 160 / 22);                               // one repeat every 22 m
  ground(160, 160, new THREE.MeshLambertMaterial({ map: grassTex }), 0, -0.004, LEN / 2);

  // ── Pitch: clay with cracks, footmarks, the stump-to-stump channel and both ends' creases ──
  const Z0 = -2.4, ZL = LEN + 4.8;
  const pitchTex = canvasTex(1024, 8192, (g, PW, PH) => {
    const sx = PW / PITCH_W, sz = PH / ZL, X = (x: number) => (x + PITCH_W / 2) * sx, Z = (z: number) => (z - Z0) * sz;
    g.fillStyle = '#CDB88A'; g.fillRect(0, 0, PW, PH);
    for (let i = 0; i < 1400; i++) blotch(g, rnd() * PW, rnd() * PH, 20 + rnd() * 140, rnd() < 0.5 ? `rgba(245,232,200,${0.05 + rnd() * 0.08})` : `rgba(130,105,68,${0.04 + rnd() * 0.07})`);
    for (let i = 1; i < 8; i += 2) { g.fillStyle = 'rgba(255,255,255,0.025)'; g.fillRect((i * PW) / 8, 0, PW / 8, PH); }
    grain(g, PW, PH, 18);
    g.lineCap = 'round';
    for (let i = 0; i < 520; i++) {
      let x = rnd() * PW, y = rnd() * PH, a = rnd() * Math.PI * 2;
      g.strokeStyle = `rgba(95,72,42,${0.10 + rnd() * 0.14})`; g.lineWidth = 0.8 + rnd() * 1.2; g.beginPath(); g.moveTo(x, y);
      for (let k = 0, n = 4 + rnd() * 9; k < n; k++) { a += (rnd() - 0.5) * 1.3; x += Math.cos(a) * (6 + rnd() * 12); y += Math.sin(a) * (6 + rnd() * 12); g.lineTo(x, y); }
      g.stroke();
    }
    for (const [a, b] of [[POPPING + 0.1, POPPING + 1.3], [LEN - POPPING - 1.6, LEN - POPPING - 0.1]]) {
      for (let i = 0; i < 40; i++) blotch(g, X((rnd() < 0.5 ? -1 : 1) * (0.25 + rnd() * 0.7)), Z(a + rnd() * (b - a)), 20 + rnd() * 40, 'rgba(120,95,60,0.10)');
    }
    g.globalCompositeOperation = 'multiply';
    g.fillStyle = 'rgba(70,86,140,0.55)'; g.fillRect(X(-0.15), Z(0), 0.3 * sx, LEN * sz);
    g.globalCompositeOperation = 'source-over';
    for (const side of [0, 1]) {
      const x0 = side ? PW : 0, x1 = side ? PW - 0.14 * sx : 0.14 * sx, lg = g.createLinearGradient(x0, 0, x1, 0);
      lg.addColorStop(0, 'rgba(70,112,52,0.55)'); lg.addColorStop(1, 'rgba(70,112,52,0)');
      g.fillStyle = lg; g.fillRect(Math.min(x0, x1), 0, Math.abs(x1 - x0), PH);
    }
    const lw = 0.05 * sz, cw = 0.05 * sx;
    g.fillStyle = '#FBFBF6';
    for (const [z, d] of [[0, 1], [LEN, -1]]) {
      g.fillRect(X(-RETURN), Z(z) - lw / 2, 2 * RETURN * sx, lw);                       // bowling crease
      g.fillRect(0, Z(z + d * POPPING) - lw / 2, PW, lw);                               // popping crease
      for (const x of [-RETURN, RETURN]) g.fillRect(X(x) - cw / 2, Z(z - POPPING), cw, 2 * POPPING * sz); // return creases
    }
  });
  ground(PITCH_W, ZL, new THREE.MeshLambertMaterial({ map: pitchTex }), 0, 0, Z0 + ZL / 2);
  // The popping creases run on over the grass.
  const ext = 1.83 - PITCH_W / 2 + 0.25, white = new THREE.MeshBasicMaterial({ color: '#F4F4EE' });
  for (const z of [POPPING, LEN - POPPING]) for (const s of [-1, 1]) ground(ext, 0.05, white, s * (PITCH_W / 2 + ext / 2), 0.001, z).receiveShadow = false;

  // ── Stumps and bails at both ends ──
  const wood = new THREE.MeshStandardMaterial({ color: '#F5E7C4', roughness: 0.45 });
  const tape = new THREE.MeshStandardMaterial({ color: '#1C2E78', roughness: 0.5 });
  for (const z of [0, LEN]) {
    for (const x of [-STUMP_X, 0, STUMP_X]) {
      const s = new THREE.Mesh(new THREE.CylinderGeometry(0.019, 0.017, WICKET_H, 20), wood);
      s.position.set(x, WICKET_H / 2, z); s.castShadow = true;
      const band = new THREE.Mesh(new THREE.CylinderGeometry(0.0195, 0.0195, 0.12, 20), tape);
      band.position.set(x, WICKET_H - 0.16, z);
      scene.add(s, band);
    }
    for (const x of [-STUMP_X / 2, STUMP_X / 2]) {
      const b = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.11, 10), wood);
      b.rotation.z = Math.PI / 2; b.position.set(x, WICKET_H + 0.012, z); b.castShadow = true; scene.add(b);
    }
  }

  // ── Ground labels, in the pitch map's distance-label style ──
  function label(text: string, h: number, width = 1280) {
    const tex = canvasTex(width, 192, (g, W, H) => {
      g.font = `800 130px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.shadowColor = 'rgba(0,0,0,0.7)'; g.shadowBlur = 14; g.shadowOffsetY = 5;
      g.fillStyle = '#FFFFFF'; g.fillText(text, W / 2, H / 2 + 8);
    });
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false, toneMapped: false, fog: false }));
    s.scale.set((h * width) / 192, h, 1);
    s.renderOrder = 20;
    return s;
  }
  // From the batter's end the picture is mirrored, so the bowler's left is on screen right.
  const sides: [string, number][] = mode === 'release'
    ? [["BOWLER'S LEFT", -1.0], ["BOWLER'S RIGHT", 1.0]]
    : hand === 'left' ? [['LEG SIDE', -1.1], ['OFF SIDE', 1.1]]
      : hand === 'right' ? [['OFF SIDE', -1.1], ['LEG SIDE', 1.1]] : [];
  for (const [text, x] of sides) {
    const l = label(text, 0.19);
    l.position.set(x, 0.05, cfg.z + dir * 0.62);
    scene.add(l);
  }

  // ── Height guides: faint lines standing at the balls' crease, labelled down the screen's left edge ──
  const guideMat = new THREE.LineBasicMaterial({ color: '#FFFFFF', transparent: true, opacity: 0.3, depthWrite: false, fog: false });
  const line = (pts: [number, number, number][], mat: THREE.LineBasicMaterial) =>
    new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts.map((p) => new THREE.Vector3(...p))), mat);
  const leftX = -dir * GUIDE_HALF;                                       // screen left (the picture is mirrored from the batter's end)
  for (const y of cfg.heights) {
    scene.add(line([[-GUIDE_HALF, y, cfg.z], [GUIDE_HALF, y, cfg.z]], guideMat));
    const l = label(`${y.toFixed(1)} m`, 0.13, 512);
    l.position.set(leftX - dir * 0.2, y, cfg.z);
    scene.add(l);
  }
  // The stumps' corridor up to the top guide, so "on the stumps" reads at any height.
  const top = cfg.heights[cfg.heights.length - 1];
  for (const x of [-STUMP_X, STUMP_X]) scene.add(line([[x, WICKET_H + 0.03, cfg.z], [x, top, cfg.z]], guideMat));

  // ── Balls ──
  const leather = (hex: string, seamColor: string) => canvasTex(1024, 512, (g, W, H) => {
    g.fillStyle = hex; g.fillRect(0, 0, W, H);
    const lg = g.createLinearGradient(0, 0, 0, H); lg.addColorStop(0, 'rgba(255,255,255,0.06)'); lg.addColorStop(1, 'rgba(0,0,0,0.12)');
    g.fillStyle = lg; g.fillRect(0, 0, W, H); grain(g, W, H, 14);
    const y = H / 2; g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(0, y - 2, W, 4);
    g.strokeStyle = seamColor; g.lineWidth = 6;
    for (const off of [-13, 13]) for (let x = 0; x < W; x += 16) { g.beginPath(); g.moveTo(x, y + off - 5); g.lineTo(x + 7, y + off + 5); g.stroke(); }
  });
  const kinds: BallSpotKind[] = ['wicket', 'boundary', 'other'];
  const mats = Object.fromEntries(kinds.map((k) => [k, new THREE.MeshPhysicalMaterial({
    map: leather(BALL_COLORS[k], BALL_SEAMS[k]), roughness: 0.42, clearcoat: 1, clearcoatRoughness: 0.12, envMapIntensity: 0.9,
  })])) as Record<BallSpotKind, THREE.MeshPhysicalMaterial>;
  const geo = new THREE.SphereGeometry(R, 48, 32);
  // Each ball also gets a drop line to a dot on the crease, to read its height and line across.
  const stemMat = new THREE.LineBasicMaterial({ color: '#FFFFFF', transparent: true, opacity: 0.55, depthWrite: false });
  const dotGeo = new THREE.CircleGeometry(0.03, 20);
  const dotMat = new THREE.MeshBasicMaterial({ color: '#FFFFFF', transparent: true, opacity: 0.8, depthWrite: false, toneMapped: false });
  // Release map: where balls would overlap, each later one sits a ball's width nearer the camera,
  // so it is drawn whole in front of the earlier one instead of passing through it.
  const placed: { x: number; h: number; layer: number }[] = [];
  const layerOf = (b: BallSpot) => {
    let layer = 0;
    if (mode === 'release') while (placed.some((p) => p.layer === layer && Math.hypot(p.x - b.x, p.h - b.h) < 2 * R)) layer++;
    placed.push({ x: b.x, h: b.h, layer });
    return layer;
  };
  const marks = balls.map((b, i) => {
    const stem = line([[b.x, 0.004, cfg.z], [b.x, Math.max(0.004, b.h - R), cfg.z]], stemMat);
    const dot = new THREE.Mesh(dotGeo, dotMat);
    dot.rotation.x = -Math.PI / 2; dot.position.set(b.x, 0.004, cfg.z);
    stem.visible = dot.visible = false;
    scene.add(stem, dot);
    const m = new THREE.Mesh(geo, mats[b.kind]);
    m.position.set(b.x, b.h, cfg.z + dir * layerOf(b) * 2.05 * R);
    m.rotation.set(0.25 * Math.sin(b.id * 1.7), 0.4 * Math.cos(b.id * 2.3), Math.PI / 2 + 0.35 * Math.sin(b.id * 3.1));
    m.castShadow = true;
    m.scale.setScalar(0);
    scene.add(m);
    return { b, m, stem, dot, delay: i * 70 };
  });

  // ── Camera: framed so cfg.frame fits at any shape (pop-up or full screen). As on the pitch
  // map, a drag only tilts it a little and it springs back; the mouse wheel zooms in a little. ──
  const [cx, cy, fw, fh] = cfg.frame;
  const target = new THREE.Vector3(cx, cy, cfg.z);
  const camR = Math.hypot(DIST, CAM_Y - cy), camPhi = Math.atan2(DIST, CAM_Y - cy);   // phi from straight up
  const offset = { theta: 0, phi: 0 };
  let zoom = 1, baseFov = 30;
  function placeCamera() {
    const th = offset.theta, ph = camPhi + offset.phi;
    camera.position.set(target.x + camR * Math.sin(ph) * Math.sin(th), target.y + camR * Math.cos(ph), target.z + dir * camR * Math.sin(ph) * Math.cos(th));
    camera.lookAt(target);
    const fov = (2 * Math.atan(Math.tan((baseFov * Math.PI) / 360) / zoom) * 180) / Math.PI;
    if (camera.fov !== fov) { camera.fov = fov; camera.updateProjectionMatrix(); }
    camera.updateMatrixWorld();
  }
  function resize() {
    const w = stage.clientWidth, h = stage.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    baseFov = (2 * Math.atan(Math.max(fh / 2, fw / 2 / camera.aspect) / camR) * 180) / Math.PI;
    camera.updateProjectionMatrix();
    placeCamera();
  }
  const ro = new ResizeObserver(resize); ro.observe(stage); resize();

  // ── Ball details card: hover, or tap to pin (the nearest ball within a finger's reach) ──
  let hoverId: number | null = null, pinnedId: number | null = null, cardFor: number | null = null;
  const v3 = new THREE.Vector3();
  function nearest(e: PointerEvent) {
    const rect = el.getBoundingClientRect(), px = e.clientX - rect.left, py = e.clientY - rect.top;
    let best: number | null = null, bd = 24;
    for (const { b, m } of marks) {
      v3.copy(m.position).project(camera);
      const d = Math.hypot(((v3.x + 1) / 2) * rect.width - px, ((1 - v3.y) / 2) * rect.height - py);
      if (d < bd) { bd = d; best = b.id; }
    }
    return best;
  }
  let drag: { x: number; y: number; th: number; ph: number; moved: number } | null = null;
  const onDown = (e: PointerEvent) => { drag = { x: e.clientX, y: e.clientY, th: offset.theta, ph: offset.phi, moved: 0 }; el.setPointerCapture(e.pointerId); };
  const onMove = (e: PointerEvent) => {
    if (drag) {
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      drag.moved = Math.max(drag.moved, Math.abs(dx) + Math.abs(dy));
      if (drag.moved > 4) {
        offset.theta = THREE.MathUtils.clamp(drag.th - dir * dx * 0.0012, -LIMIT.theta, LIMIT.theta);
        offset.phi = THREE.MathUtils.clamp(drag.ph - dy * 0.001, -LIMIT.phiUp, LIMIT.phiDown);
      }
      return;
    }
    hoverId = nearest(e); el.style.cursor = hoverId !== null ? 'pointer' : '';
  };
  const onUp = (e: PointerEvent) => {
    const click = !drag || drag.moved < 5; drag = null;
    if (click) { const id = nearest(e); pinnedId = id !== null && id !== pinnedId ? id : null; }
  };
  const onLeave = () => { if (!drag) hoverId = null; };
  const onWheel = (e: WheelEvent) => {
    e.preventDefault();                                                    // zoom the view, not scroll the pop-up
    zoom = THREE.MathUtils.clamp(zoom * Math.exp(-e.deltaY * ZOOM.step), 1, ZOOM.max);
  };
  const onDblClick = () => { zoom = 1; };
  el.addEventListener('pointerdown', onDown);
  el.addEventListener('pointermove', onMove);
  el.addEventListener('pointerup', onUp);
  el.addEventListener('pointerleave', onLeave);
  el.addEventListener('wheel', onWheel, { passive: false });
  el.addEventListener('dblclick', onDblClick);

  function fillCard(b: BallSpot) {
    card.replaceChildren();
    const hd = document.createElement('div'); hd.dataset.part = 'hd';
    const ov = document.createElement('span'); ov.dataset.part = 'ov'; ov.textContent = b.over;
    const bt = document.createElement('span'); bt.dataset.part = 'bt'; bt.textContent = b.who;
    hd.append(ov, bt);
    const dl = document.createElement('dl'); dl.dataset.part = 'bd';
    for (const [k, v] of [['Result', b.result], ...b.rows]) {
      const dt = document.createElement('dt'); dt.textContent = k;
      const dd = document.createElement('dd'); dd.textContent = v;
      dl.append(dt, dd);
    }
    card.append(hd, dl);
  }
  function updateCard() {
    const id = hoverId ?? pinnedId, mk = marks.find((x) => x.b.id === id);
    if (!mk) { card.dataset.on = 'false'; cardFor = null; return; }
    if (cardFor !== id) { fillCard(mk.b); cardFor = id; }
    v3.copy(mk.m.position).setY(mk.m.position.y + R * 1.4).project(camera);
    card.style.left = `${((v3.x + 1) / 2) * el.clientWidth}px`;
    card.style.top = `${((1 - v3.y) / 2) * el.clientHeight}px`;
    card.dataset.on = 'true';
  }

  // ── Loop: balls pop in one after another, the active one grows a little ──
  const POP_MS = 420;
  const easeOutBack = (p: number) => { const c = 1.70158; return 1 + (c + 1) * (p - 1) ** 3 + c * (p - 1) ** 2; };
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
    for (const { b, m, stem, dot, delay } of marks) {
      const p = reduceMotion.matches ? 1 : t0 === null ? 0 : THREE.MathUtils.clamp((now - t0 - delay) / POP_MS, 0, 1);
      stem.visible = dot.visible = p >= 1;
      const target = (p >= 1 ? 1 : easeOutBack(p)) * (b.id === active ? 1.18 : 1);
      m.scale.setScalar(p >= 1 ? m.scale.x + (target - m.scale.x) * (reduceMotion.matches ? 1 : 0.25) : target);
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
    replay() {
      frames = 0; t0 = null; pinnedId = null; hoverId = null; zoom = 1;
      for (const { m } of marks) m.scale.setScalar(0);
    },
    dispose() {
      renderer.setAnimationLoop(null);
      ro.disconnect();
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointerleave', onLeave);
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('dblclick', onDblClick);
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
