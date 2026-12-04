// "Block Adventure – Day 1": a blocky voxel short, rendered frame by frame.
// window.renderAt(t) draws the frame at time t (seconds) and returns a JPEG data URL.
import * as THREE from 'three';

export const W = 1920, H = 1080, DURATION = 30;
const FS = H / 720; // font scale

// ---------- helpers ----------
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, s) => a + (b - a) * s;
const ease = (s) => { s = clamp(s, 0, 1); return s * s * (3 - 2 * s); };
const seg = (t, a, b) => clamp((t - a) / (b - a), 0, 1);
const lerpV = (a, b, s) => new THREE.Vector3(lerp(a[0], b[0], s), lerp(a[1], b[1], s), lerp(a[2], b[2], s));

function makeTex(seed, size, fn) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d'); const img = g.createImageData(size, size); const rnd = mulberry32(seed);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const [r, gg, b, a = 255] = fn(x, y, rnd()); const i = (y * size + x) * 4;
    img.data[i] = r; img.data[i + 1] = gg; img.data[i + 2] = b; img.data[i + 3] = a;
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.magFilter = THREE.NearestFilter; t.minFilter = THREE.NearestFilter;
  t.generateMipmaps = false; t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const shade = (base, r, amt = 30) => base.map((v) => clamp(Math.round(v + (r - 0.5) * amt), 0, 255));
const mat = (map) => new THREE.MeshLambertMaterial({ map });

// ---------- textures ----------
const T = {
  grassTop: makeTex(1, 16, (x, y, r) => shade([98, 166, 62], r, 46)),
  dirt: makeTex(2, 16, (x, y, r) => r > 0.9 ? [96, 68, 46] : shade([136, 98, 68], r, 36)),
  grassSide: makeTex(3, 16, (x, y, r) => {
    const edge = 3 + ((x * 7 + 3) % 5 === 0 ? 2 : (x % 3 === 0 ? 1 : 0));
    return y < edge ? shade([98, 166, 62], r, 40) : (r > 0.9 ? [96, 68, 46] : shade([136, 98, 68], r, 36));
  }),
  sand: makeTex(4, 16, (x, y, r) => shade([222, 210, 160], r, 26)),
  logSide: makeTex(5, 16, (x, y, r) => (x % 4 === 0 || (x % 4 === 1 && r > 0.6)) ? shade([78, 60, 38], r, 16) : shade([110, 86, 54], r, 22)),
  logTop: makeTex(6, 16, (x, y, r) => {
    const d = Math.max(Math.abs(x - 7.5), Math.abs(y - 7.5));
    if (d > 6.5) return shade([90, 70, 44], r, 16);
    return Math.floor(d) % 2 ? shade([170, 136, 84], r, 16) : shade([140, 108, 66], r, 16);
  }),
  leaves: makeTex(7, 16, (x, y, r) => r > 0.82 ? [36, 82, 28] : shade([62, 128, 44], r, 50)),
  planks: makeTex(8, 16, (x, y, r) => {
    const seam = y % 4 === 3 || (x === ((Math.floor(y / 4) % 2) ? 4 : 12));
    return seam ? shade([118, 88, 52], r, 10) : shade([182, 144, 92], r, 22);
  }),
  cloud: makeTex(9, 4, () => [255, 255, 255]),
};
const M = {
  grass: [mat(T.grassSide), mat(T.grassSide), mat(T.grassTop), mat(T.dirt), mat(T.grassSide), mat(T.grassSide)],
  dirt: mat(T.dirt),
  sand: mat(T.sand),
  log: [mat(T.logSide), mat(T.logSide), mat(T.logTop), mat(T.logTop), mat(T.logSide), mat(T.logSide)],
  leaves: mat(T.leaves),
  planks: mat(T.planks),
};
const BOX = new THREE.BoxGeometry(1, 1, 1);

// ---------- renderer / scene ----------
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(1); renderer.setSize(W, H);
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const out = document.createElement('canvas'); out.width = W; out.height = H;
document.body.appendChild(out);
const ctx = out.getContext('2d');

const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0x87ceeb, 40, 110);
const camera = new THREE.PerspectiveCamera(50, W / H, 0.1, 400);

const hemi = new THREE.HemisphereLight(0xdfefff, 0x6b5a3a, 1.2);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xffffff, 2.4);
sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -28, right: 28, top: 28, bottom: -28, near: 1, far: 120 });
sun.shadow.bias = -0.0008;
scene.add(sun); scene.add(sun.target);

// ---------- world ----------
const cells = { grass: [], dirt: [], sand: [], log: [], leaves: [], planks: [] };
const rnd = mulberry32(42);
function heightAt(x, z) {
  const d = Math.hypot(x, z);
  const f = clamp((Math.max(Math.abs(x), Math.abs(z)) - 8) / 5, 0, 1);
  const n = Math.sin(x * 0.35) * 1.3 + Math.cos(z * 0.31) * 1.2 + Math.sin((x + z) * 0.17) * 1.6 + Math.cos((x - z) * 0.23);
  return Math.round(4 + f * n - Math.max(0, d - 15) * 0.7);
}
const R = 25;
for (let x = -R; x <= R; x++) for (let z = -R; z <= R; z++) {
  const h = heightAt(x, z); if (h < -1) continue;
  const top = h <= 2 ? 'sand' : 'grass';
  cells[top].push([x, h, z]);
  for (let y = h - 1; y >= Math.max(h - 3, -2); y--) cells[top === 'sand' ? 'sand' : 'dirt'].push([x, y, z]);
}
function treeBlocks(x, z, base, logs, leaves, rr, tall = 0) {
  for (let i = 1; i <= 4 + tall; i++) logs.push([x, base + i, z]);
  base += tall;
  for (let dy = 3; dy <= 6; dy++) {
    const rad = dy <= 4 ? 2 : 1;
    for (let dx = -rad; dx <= rad; dx++) for (let dz = -rad; dz <= rad; dz++) {
      if (dx === 0 && dz === 0 && dy <= 4) continue;
      if (Math.abs(dx) === rad && Math.abs(dz) === rad && (dy === 6 || rr() > 0.5)) continue;
      if (dy === 6 && Math.abs(dx) + Math.abs(dz) > 1) continue;
      leaves.push([x + dx, base + dy, z + dz]);
    }
  }
}
// decorative trees
const treeSpots = [[-6, -7], [6, -6], [-7, 6]];
for (let i = 0; i < 60 && treeSpots.length < 22; i++) {
  const x = Math.round((rnd() - 0.5) * 34), z = Math.round((rnd() - 0.5) * 34);
  if (Math.max(Math.abs(x), Math.abs(z)) <= 9) continue;
  if (heightAt(x, z) < 4) continue;
  if (treeSpots.some(([a, b]) => Math.abs(a - x) + Math.abs(b - z) < 5)) continue;
  if (Math.hypot(x - 6, z - 10) < 9) continue; // keep camera paths clear
  treeSpots.push([x, z]);
}
for (const [x, z] of treeSpots) treeBlocks(x, z, heightAt(x, z), cells.log, cells.leaves, rnd);

// house: x -3..1, z -3..1, walls y 5..7, roof y 8 (+9)
const door = new Set(['-1,5,1', '-1,6,1']);
const windows = new Set(['-3,6,-1', '1,6,-1', '-1,6,-3']);
for (let x = -3; x <= 1; x++) for (let z = -3; z <= 1; z++) {
  const edge = x === -3 || x === 1 || z === -3 || z === 1;
  const corner = (x === -3 || x === 1) && (z === -3 || z === 1);
  if (edge) for (let y = 5; y <= 7; y++) {
    const k = `${x},${y},${z}`; if (door.has(k) || windows.has(k)) continue;
    (corner ? cells.log : cells.planks).push([x, y, z]);
  }
  cells.planks.push([x, 8, z]);
  if (x > -3 && x < 1 && z > -3 && z < 1) cells.planks.push([x, 9, z]);
}

function instanced(list, material, cast) {
  const m = new THREE.InstancedMesh(BOX, material, list.length);
  const o = new THREE.Object3D();
  list.forEach(([x, y, z], i) => { o.position.set(x, y, z); o.updateMatrix(); m.setMatrixAt(i, o.matrix); });
  m.castShadow = cast; m.receiveShadow = true; scene.add(m); return m;
}
instanced(cells.grass, M.grass, false);
instanced(cells.dirt, M.dirt, false);
instanced(cells.sand, M.sand, false);
instanced(cells.log, M.log, true);
instanced(cells.leaves, M.leaves, true);
instanced(cells.planks, M.planks, true);

const water = new THREE.Mesh(new THREE.PlaneGeometry(400, 400),
  new THREE.MeshLambertMaterial({ color: 0x3d74d6, transparent: true, opacity: 0.82 }));
water.rotation.x = -Math.PI / 2; water.position.y = 2.3; water.receiveShadow = true; scene.add(water);

// the tree our hero chops: trunk at (-1, 5..9, 7), right in front of the door
const TREE = { x: -1, z: 7 };
const chopTrunk = [], chopLeaves = new THREE.Group();
{
  const logs = [], leaves = []; treeBlocks(TREE.x, TREE.z, 4, logs, leaves, mulberry32(7), 1);
  for (const [x, y, z] of logs) { const m = new THREE.Mesh(BOX, M.log); m.position.set(x, y, z); m.castShadow = m.receiveShadow = true; scene.add(m); chopTrunk.push(m); }
  for (const [x, y, z] of leaves) { const m = new THREE.Mesh(BOX, M.leaves); m.position.set(x, y, z); m.castShadow = m.receiveShadow = true; chopLeaves.add(m); }
  scene.add(chopLeaves);
}
// tower blocks the hero places where the tree stood
const tower = [];
for (let i = 0; i < 6; i++) { const m = new THREE.Mesh(BOX, M.planks); m.position.set(TREE.x, 5 + i, TREE.z); m.castShadow = m.receiveShadow = true; m.visible = false; scene.add(m); tower.push(m); }

// clouds
const clouds = [];
{
  const cm = new THREE.MeshLambertMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, emissive: 0x666666 });
  const cr = mulberry32(99);
  for (let i = 0; i < 9; i++) {
    const g = new THREE.Group();
    const w = 6 + Math.floor(cr() * 8), d = 4 + Math.floor(cr() * 6);
    const b = new THREE.Mesh(new THREE.BoxGeometry(w, 1.2, d), cm); g.add(b);
    const b2 = new THREE.Mesh(new THREE.BoxGeometry(w * 0.6, 1.2, d * 0.7), cm); b2.position.set(w * 0.3, 0, d * 0.4); g.add(b2);
    g.userData.base = new THREE.Vector3((cr() - 0.5) * 120, 28 + cr() * 6, (cr() - 0.5) * 120);
    scene.add(g); clouds.push(g);
  }
}

// stars
const starGeo = new THREE.BufferGeometry();
{
  const p = [], sr = mulberry32(5);
  for (let i = 0; i < 700; i++) {
    const th = sr() * Math.PI * 2, ph = Math.acos(sr() * 0.9 + 0.1) * 0.95;
    p.push(150 * Math.sin(ph) * Math.cos(th), 150 * Math.cos(ph), 150 * Math.sin(ph) * Math.sin(th));
  }
  starGeo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
}
const stars = new THREE.Points(starGeo, new THREE.PointsMaterial({ color: 0xffffff, size: 1.6, sizeAttenuation: false, transparent: true, opacity: 0, fog: false }));
scene.add(stars);

// ---------- hero (original character: orange hoodie, red headband) ----------
function faceTex(kind) {
  return makeTex(20 + ['front', 'back', 'side', 'top'].indexOf(kind), 8, (x, y, r) => {
    const skin = shade([236, 188, 150], r, 10), hair = shade([70, 44, 26], r, 18), band = [210, 40, 40];
    if (kind === 'top') return hair;
    if (y === 2) return band;
    if (y < 2) return hair;
    if (kind === 'back') return hair;
    if (kind === 'side') return y < 4 ? hair : skin;
    if (y === 4 && (x === 1 || x === 5)) return [255, 255, 255];
    if (y === 4 && (x === 2 || x === 6)) return [40, 70, 160];
    if (y === 6 && x >= 3 && x <= 4) return [150, 80, 70];
    return skin;
  });
}
const flatTex = (seed, base, amt = 18) => makeTex(seed, 8, (x, y, r) => shade(base, r, amt));
const hoodie = mat(flatTex(30, [232, 118, 40])), pants = mat(flatTex(31, [52, 62, 110])), skinM = mat(flatTex(32, [236, 188, 150], 8));
const shoes = mat(flatTex(33, [60, 50, 45]));
const sideFace = mat(faceTex('side'));
const headMats = [sideFace, sideFace, mat(faceTex('top')), skinM, mat(faceTex('front')), mat(faceTex('back'))];

function part(w, h, d, m, y) {
  const g = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); g.position.y = y; g.castShadow = true; g.receiveShadow = true; return g;
}
const hero = new THREE.Group();
const body = part(0.5, 0.75, 0.25, hoodie, 1.125); hero.add(body);
const headP = new THREE.Group(); headP.position.y = 1.5; headP.add(part(0.5, 0.5, 0.5, headMats, 0.25)); hero.add(headP);
function limb(x, y, m, mLow) {
  const p = new THREE.Group(); p.position.set(x, y, 0);
  p.add(part(0.25, 0.55, 0.25, m, -0.275)); p.add(part(0.25, 0.2, 0.25, mLow, -0.65)); hero.add(p); return p;
}
const armR = limb(-0.375, 1.5, hoodie, skinM), armL = limb(0.375, 1.5, hoodie, skinM);
const legR = limb(-0.125, 0.75, pants, shoes), legL = limb(0.125, 0.75, pants, shoes);
scene.add(hero);

// floating name tag
const tagCanvas = document.createElement('canvas'); tagCanvas.width = 512; tagCanvas.height = 128;
{
  const g = tagCanvas.getContext('2d');
  g.fillStyle = 'rgba(0,0,0,0.45)'; g.fillRect(56, 20, 400, 88);
  g.font = 'bold 64px "DejaVu Sans Mono", monospace'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillStyle = '#ffffff'; g.fillText('Divyanshu', 256, 66);
}
const tagTex = new THREE.CanvasTexture(tagCanvas); tagTex.colorSpace = THREE.SRGBColorSpace;
const nameTag = new THREE.Sprite(new THREE.SpriteMaterial({ map: tagTex, transparent: true, fog: false }));
nameTag.scale.set(1.5, 0.375, 1); nameTag.position.y = 2.35; hero.add(nameTag);

// axe and torch, held in the right hand (arm points along -y in its own frame)
const axe = new THREE.Group();
axe.add(part(0.07, 0.6, 0.07, mat(T.logSide), -0.95));
const blade = part(0.06, 0.22, 0.26, new THREE.MeshLambertMaterial({ color: 0xbfc7cf }), -1.15); blade.position.z = 0.14; axe.add(blade);
armR.add(axe);
const torch = new THREE.Group();
torch.add(part(0.08, 0.45, 0.08, mat(T.logSide), -0.9));
const flame = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.22, 0.22), new THREE.MeshBasicMaterial({ color: 0xffd04a }));
flame.position.y = -1.18; torch.add(flame);
const torchLight = new THREE.PointLight(0xffa040, 0, 14, 1.2); torchLight.position.y = -1.25; torch.add(torchLight);
armR.add(torch);

// ---------- particles (deterministic bursts) ----------
const bursts = [];
function addBurst(t0, pos, color, n, spread = 1) {
  const r = mulberry32(Math.floor(t0 * 1000));
  const m = new THREE.MeshLambertMaterial({ color });
  const parts = [];
  for (let i = 0; i < n; i++) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 0.14), m); mesh.visible = false; scene.add(mesh);
    parts.push({ mesh, v: new THREE.Vector3((r() - 0.5) * 4 * spread, 2 + r() * 3, (r() - 0.5) * 4 * spread), spin: r() * 10 });
  }
  bursts.push({ t0, pos: new THREE.Vector3(...pos), parts });
}
const HITS = [12.8, 13.6, 14.4, 15.2, 16.0];
HITS.forEach((t) => addBurst(t, [-1, 5.6, 6.5], 0x8a6a40, 7, 0.5));
const LEAF_BREAK = 16.4;
addBurst(LEAF_BREAK, [-1, 10, 7], 0x3f8a2c, 30, 1.4);
const TRUNK_BREAK = [16.55, 16.75, 16.95, 17.15, 17.35];
TRUNK_BREAK.forEach((t, i) => addBurst(t, [-1, 9 - i, 7], 0x7a5a36, 10));
const JUMP0 = 18.6, JUMP = 0.8;
const PLACE = tower.map((_, i) => JUMP0 + i * JUMP + 0.6 * JUMP);
PLACE.forEach((t, i) => addBurst(t, [-1, 4.6 + i, 7], 0xd8b47a, 6, 0.8));

// ---------- timeline ----------
function heroState(t) {
  const P = Math.PI / 2;
  const s = { pos: new THREE.Vector3(-1, 4.5, -1), rotY: 0, walk: 0, armR: 0, armRz: 0, armL: 0, armLz: 0, head: 0, headX: 0, axe: false, torch: false };
  if (t < 6) return s;
  s.pos.z = lerp(-1, 6, seg(t, 6, 9.5)); if (t < 9.5) s.walk = (t - 6) * 8;
  if (t >= 9.5 && t < 11.9) { // turn to the camera and wave
    s.rotY = P * ease(seg(t, 9.5, 9.8)) * (1 - ease(seg(t, 11.5, 11.85)));
    const w = ease(seg(t, 9.8, 10.0)) * (1 - ease(seg(t, 11.2, 11.45)));
    s.armRz = w * (-2.6 + 0.35 * Math.sin((t - 9.8) * 14));
  }
  if (t >= 11.8 && t < 17.5) {
    s.axe = t >= 11.9 && t < 16.7;
    if (t >= 12 && t < 16.0) {
      const k = ((t - 12) % 0.8) / 0.8;
      s.armR = k < 0.7 ? lerp(-0.6, -2.8, ease(k / 0.7)) : lerp(-2.8, -0.5, (k - 0.7) / 0.3);
    } else if (t >= 16 && t < 16.4) s.armR = lerp(-0.5, 0, seg(t, 16, 16.4));
    if (t >= 16.3) s.headX = -0.45 * Math.sin(Math.PI * seg(t, 16.3, 17.4)); // look up at the falling leaves
  }
  if (t >= 17.5) { s.pos.z = lerp(6, 7, seg(t, 17.5, 18.1)); if (t < 18.1) s.walk = (t - 17.5) * 8; }
  if (t >= 18.1) s.rotY = P * ease(seg(t, 18.1, 18.5));
  if (t >= JUMP0) {
    const raw = (t - JUMP0) / JUMP, i = Math.min(Math.floor(raw), 5), f = raw >= 6 ? 1 : raw - i;
    s.pos.y = 4.5 + i + f + 0.6 * Math.sin(Math.PI * f) * (raw < 6 ? 1 : 0);
    if (raw < 6) { s.armR = -0.6 * Math.sin(Math.PI * f); s.armL = -0.6 * Math.sin(Math.PI * f); }
  }
  if (t >= 23.6) s.head = 0.45 * Math.sin((t - 23.6) * 2.2) * (1 - seg(t, 25.2, 25.6)); // look around
  if (t >= 25.6) { s.torch = true; s.armR = lerp(0, -2.85, ease(seg(t, 25.6, 26.1))); }
  if (t >= 27.4) s.armLz = ease(seg(t, 27.4, 27.6)) * (2.5 + 0.35 * Math.sin((t - 27.4) * 12));
  return s;
}

function cameraAt(t, hs) {
  let p, l;
  if (t < 6) {
    const a = 0.5 + t * 0.16, r = 34 - t * 1.6, h = 21 - t * 1.4;
    p = new THREE.Vector3(r * Math.sin(a), h, r * Math.cos(a)); l = new THREE.Vector3(0, 5, 0);
  } else if (t < 12) {
    const k = ease(seg(t, 6, 9.8));
    p = lerpV([6.5, 7.4, 9.0], [6.0, 6.9, 3.8], k);
    l = hs.pos.clone().add(new THREE.Vector3(0, 1.3, 0)); l.lerp(new THREE.Vector3(-1, 6, 3), 0.35);
  } else if (t < 18.4) {
    const k = ease(seg(t, 12, 18.4));
    p = lerpV([6.0, 6.9, 4.4], [4.6, 6.5, 6.4], k); l = lerpV([-1, 6.2, 6.4], [-1, 6.0, 6.5], k);
    l.y += 2.2 * Math.sin(Math.PI * seg(t, 16.2, 17.3)); // tilt up as the leaves burst
  } else if (t < 24) {
    const y = hs.pos.y;
    p = new THREE.Vector3(lerp(5.2, 6.2, seg(t, 18.4, 24)), y + 2.0, lerp(9.0, 10.0, seg(t, 18.4, 24))); l = new THREE.Vector3(-1, y + 1.0, 7);
  } else {
    const k = ease(seg(t, 24, 30));
    p = lerpV([6.2, 12.5, 10], [20, 19, 26], k); l = lerpV([-1, 11.5, 7], [-1, 8.5, 4], k);
  }
  camera.position.copy(p); camera.lookAt(l);
}

const SKY = [[0, 0xffb07a], [4, 0x87ceeb], [24, 0x87ceeb], [25.6, 0xff9259], [26.6, 0x4a3a7a], [27.8, 0x0b1030], [30, 0x0b1030]];
function skyAt(t) {
  for (let i = 0; i < SKY.length - 1; i++) {
    const [a, ca] = SKY[i], [b, cb] = SKY[i + 1];
    if (t <= b) return new THREE.Color(ca).lerp(new THREE.Color(cb), ease(seg(t, a, b)));
  }
  return new THREE.Color(SKY[SKY.length - 1][1]);
}

function drawTitle(text, sub, alpha, y) {
  if (alpha <= 0) return;
  ctx.save(); ctx.globalAlpha = alpha; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.font = `bold ${Math.round(76 * FS)}px "DejaVu Sans Mono", monospace`;
  ctx.fillStyle = '#3a2410'; ctx.fillText(text, W / 2 + 6 * FS, y + 6 * FS);
  ctx.fillStyle = '#ffd54a'; ctx.fillText(text, W / 2, y);
  if (sub) {
    ctx.font = `bold ${Math.round(34 * FS)}px "DejaVu Sans Mono", monospace`;
    ctx.fillStyle = '#000000aa'; ctx.fillText(sub, W / 2 + 3 * FS, y + 73 * FS);
    ctx.fillStyle = '#ffffff'; ctx.fillText(sub, W / 2, y + 70 * FS);
  }
  ctx.restore();
}

window.renderAt = (t) => {
  const hs = heroState(t);
  hero.position.copy(hs.pos); hero.rotation.y = hs.rotY;
  const sw = Math.sin(hs.walk) * 0.65;
  legR.rotation.x = sw; legL.rotation.x = -sw;
  armR.rotation.x = hs.armR || -sw * 0.8; armL.rotation.x = hs.armL || sw * 0.8;
  armR.rotation.z = hs.armRz; armL.rotation.z = hs.armLz;
  headP.rotation.y = hs.head;
  headP.rotation.x = hs.headX;
  axe.visible = hs.axe; torch.visible = hs.torch;
  nameTag.visible = t > 6.8 && t < 27.5;
  const flick = 0.85 + 0.15 * Math.sin(t * 31) * Math.sin(t * 17);
  torchLight.intensity = hs.torch ? 22 * ease(seg(t, 25.9, 26.3)) * flick : 0;
  flame.scale.setScalar(0.9 + 0.2 * flick);

  // chopping tree
  let shake = 0;
  for (const h of HITS) { const d = t - h; if (d >= 0 && d < 0.4) shake += 0.07 * Math.sin(d * 70) * Math.exp(-d * 9); }
  chopTrunk.forEach((m, i) => { m.position.x = TREE.x + shake; m.visible = t < TRUNK_BREAK[4 - i]; });
  chopLeaves.position.x = shake; chopLeaves.visible = t < LEAF_BREAK;
  tower.forEach((m, i) => { const d = t - PLACE[i]; m.visible = d >= 0; m.scale.setScalar(d >= 0 ? lerp(0.3, 1, ease(d / 0.12)) : 1); });

  for (const b of bursts) {
    const d = t - b.t0, alive = d >= 0 && d < 1.1;
    for (const p of b.parts) {
      p.mesh.visible = alive; if (!alive) continue;
      p.mesh.position.set(b.pos.x + p.v.x * d, b.pos.y + p.v.y * d - 4.9 * d * d, b.pos.z + p.v.z * d);
      p.mesh.rotation.set(p.spin * d, p.spin * d * 0.7, 0); p.mesh.scale.setScalar(1 - d / 1.1);
    }
  }

  // sky, sun, night
  const sky = skyAt(t); scene.background = sky; scene.fog.color = sky;
  const night = ease(seg(t, 24.5, 27.8)), dawn = 1 - ease(seg(t, 0, 4));
  const sa = lerp(0.35, 1.05, ease(seg(t, 0, 6))) - 0.95 * night;
  sun.position.set(30 * Math.cos(sa), 40 * Math.sin(sa) + 2, 14); sun.target.position.set(0, 0, 0);
  sun.intensity = 2.4 * (1 - night) * (1 - 0.4 * dawn);
  sun.color.set(0xffffff).lerp(new THREE.Color(0xffa060), Math.max(dawn, ease(seg(t, 24, 25.6)) * (1 - night)));
  hemi.intensity = lerp(1.2, 0.55, night);
  hemi.color.set(0xdfefff).lerp(new THREE.Color(0x5060a0), night);
  stars.material.opacity = ease(seg(t, 26.3, 28));
  clouds.forEach((c, i) => { c.position.copy(c.userData.base); c.position.x += t * (0.6 + i * 0.05); });

  cameraAt(t, hs);
  renderer.render(scene, camera);

  ctx.drawImage(renderer.domElement, 0, 0);
  drawTitle("DIVYANSHU'S", 'BLOCK ADVENTURE  -  Episode 1', ease(seg(t, 0.8, 1.6)) * (1 - ease(seg(t, 4.2, 5.0))), H * 0.32);
  drawTitle('DAY 1 COMPLETE!', 'Next time: Divyanshu vs The Night', ease(seg(t, 27.7, 28.3)), H * 0.2);
  const black = Math.max(1 - ease(seg(t, 0, 0.7)), ease(seg(t, 29.3, 30)));
  if (black > 0) { ctx.fillStyle = `rgba(0,0,0,${black})`; ctx.fillRect(0, 0, W, H); }
  return out.toDataURL('image/jpeg', 0.93);
};
window.sceneReady = true;
