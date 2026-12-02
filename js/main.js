/**
 * 荷塘青蛙棋 3D — 主程式
 * 場景建構、棋局邏輯、互動、RWD 鏡頭適配與動畫迴圈。
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { SoundManager } from './audio.js';
import { MODES, targetsFor, isWin, hasAnyMove, linearHint, pegHint } from './solver.js';
import { initPWA } from './pwa.js';

const $ = (id) => document.getElementById(id);
const IS_COARSE = window.matchMedia('(pointer: coarse)').matches;
const REDUCED_MOTION = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/* =========================================================================
   0. 本機儲存（設定 / 紀錄）— 隱私模式下失敗也不影響遊戲
   ========================================================================= */
const store = {
  get(key, fallback) {
    try {
      const v = localStorage.getItem(`frogpond.${key}`);
      return v === null ? fallback : JSON.parse(v);
    } catch (_) { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem(`frogpond.${key}`, JSON.stringify(value)); } catch (_) { /* ignore */ }
  }
};

/* =========================================================================
   1. Toast 與對話框
   ========================================================================= */
let toastTimer = null;
function toast(text, { action, onAction, duration = 3200 } = {}) {
  const el = $('toast');
  const btn = $('toast-action');
  $('toast-text').textContent = text;
  btn.hidden = !action;
  btn.textContent = action || '';
  btn.onclick = action ? () => { el.hidden = true; onAction?.(); } : null;
  el.hidden = false;
  el.classList.remove('animate-pop');
  void el.offsetWidth;
  clearTimeout(toastTimer);
  if (duration > 0) toastTimer = setTimeout(() => { el.hidden = true; }, duration);
}

function showDialogue(avatar, name, text) {
  $('dlg-avatar').textContent = avatar;
  $('dlg-name').textContent = name;
  $('dlg-text').textContent = text;
  const box = $('dialogue-box');
  box.classList.remove('animate-pop');
  void box.offsetWidth;
  box.classList.add('animate-pop');
}

function formatTime(sec) {
  return `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
}

/* =========================================================================
   2. 音效與全域狀態
   ========================================================================= */
const sound = new SoundManager({
  onStatus: () => {
    const el = $('audio-status');
    el.textContent = '已啟用合成音效';
    el.className = 'emerald';
  }
});
const checkToneLoaded = () => {
  if (!sound.available) $('audio-status').textContent = '音效庫未載入（離線）';
};
if (document.readyState === 'complete') checkToneLoaded();
else window.addEventListener('load', checkToneLoaded, { once: true });

const state = {
  mode: 'classic3',
  board: [],
  history: [],
  steps: 0,
  seconds: 0,
  timerStarted: false,
  gameWon: false,
  selectedIndex: -1,
  hint: null, // { from, to }
  timeOfDay: store.get('timeOfDay', 'day'),
  wheelSpeed: 1.0,
  windSpeed: 1.0,
  waterTemp: 24.2,
  consoleTheme: 0,
  animalClicks: 0,
  npcClicks: 0,
  frogEnergy: 100
};

/* 頻譜條 */
const spectrumBars = [];
for (let i = 0; i < 12; i++) {
  const bar = document.createElement('div');
  $('spectrum-bars').appendChild(bar);
  spectrumBars.push(bar);
}

/* =========================================================================
   3. Three.js 場景、鏡頭、燈光
   ========================================================================= */
const container = $('canvas-container');
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ antialias: !IS_COARSE || window.devicePixelRatio < 2, powerPreference: 'high-performance' });
} catch (err) {
  $('loader-msg').innerHTML = '😢 你的瀏覽器或裝置不支援 WebGL 3D 繪圖。<br>請改用最新版 Chrome、Edge 或 Safari。';
  throw err;
}
renderer.setPixelRatio(Math.min(window.devicePixelRatio, IS_COARSE ? 1.75 : 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;
container.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x87ceeb);
scene.fog = new THREE.FogExp2(0x87ceeb, 0.015);

const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 160);
camera.position.set(0, 12.5, 16.5);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.06;
controls.minDistance = 4.5;
controls.maxDistance = 40;
controls.maxPolarAngle = Math.PI / 2 - 0.08;
controls.target.set(0, 0.8, 0);
controls.enablePan = !IS_COARSE; // 手機上避免誤觸平移
controls.rotateSpeed = IS_COARSE ? 0.7 : 1;

let camLerpActive = false;
let lastPreset = 'overview';
let userMovedCamera = false;
const camGoalPos = new THREE.Vector3();
const camGoalTarget = new THREE.Vector3();

controls.addEventListener('start', () => {
  camLerpActive = false;
  userMovedCamera = true;
});

const cameraPresets = {
  overview: { pos: [0, 12.5, 16.5], target: [0, 0.8, 0] },
  board: { pos: [0, 11.2, 5.2], target: [0, 0.3, 0] },
  penguin: { pos: [-4.2, 2.8, 6.2], target: [-5.2, 1.1, 2.8] },
  koala: { pos: [4.0, 3.6, 5.8], target: [5.6, 2.5, 2.2] },
  npc: { pos: [-3.0, 4.5, -2.5], target: [-7.8, 2.4, -6.2] },
  console: { pos: [5.5, 3.2, -3.0], target: [8.0, 1.8, -5.5] }
};

/* 上下介面遮住的像素（由 measureUi 更新） */
const uiInsets = { top: 0, bottom: 0 };
function freeHeightRatio() {
  const h = container.clientHeight || window.innerHeight;
  return Math.max(0.45, (h - uiInsets.top - uiInsets.bottom) / h);
}

/** 讓 3D 畫面的中心落在上下介面之間的空白區域中央 */
function applyViewOffset() {
  const w = container.clientWidth || window.innerWidth;
  const h = container.clientHeight || window.innerHeight;
  const dy = (uiInsets.top - uiInsets.bottom) / 2;
  camera.setViewOffset(w, h, 0, -dy * 0.85, w, h);
}

/** 棋盤左右半寬（含荷葉半徑） */
function boardHalfWidth() {
  if (MODES[state.mode].kind === 'peg') return 2 * 1.45 + 0.65;
  const n = state.board.length || 7;
  const spacing = n === 7 ? 1.32 : 1.08;
  return ((n - 1) / 2) * spacing + 0.6;
}

/**
 * RWD 鏡頭適配：依螢幕長寬比自動拉遠，確保整個棋盤都在畫面內。
 * 手機直向的「棋盤俯視」會把一字型棋盤轉成直向，善用直式螢幕空間。
 */
function resolvePreset(key) {
  const p = cameraPresets[key];
  const pos = new THREE.Vector3(...p.pos);
  const target = new THREE.Vector3(...p.target);
  const portrait = camera.aspect < 0.85;
  const linear = MODES[state.mode].kind === 'linear';
  const half = boardHalfWidth();

  let needW = 0;
  let needV = 0;
  if (key === 'overview') {
    needW = Math.max(5.2, half + 1.0);
  } else if (key === 'board') {
    if (portrait && linear) {
      pos.set(-5.4, 11.2, 0.001); // 從側面俯視 → 棋盤在螢幕上呈直向
      needW = 1.4;
      needV = half + 0.3;
    } else {
      needW = half + 0.4;
      needV = linear ? 1.4 : half * 0.8;
    }
  }
  if (needW || needV) {
    const dist = pos.distanceTo(target);
    // 只計算上下介面之間「沒被遮住」的可視高度
    const tanV = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * freeHeightRatio();
    const tanH = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.aspect;
    const f = Math.max(1, needW / (tanH * dist), needV / (tanV * dist));
    pos.sub(target).multiplyScalar(f).add(target);
  }
  return { pos, target };
}

function flyToCamera(key, instant = false) {
  if (!cameraPresets[key]) return;
  lastPreset = key;
  userMovedCamera = false;
  const { pos, target } = resolvePreset(key);
  controls.maxDistance = Math.max(40, pos.distanceTo(target) * 1.4);
  camGoalPos.copy(pos);
  camGoalTarget.copy(target);
  document.querySelectorAll('.cam-btn, .chip').forEach((b) => b.classList.toggle('active', b.dataset.cam === key));
  if (instant || REDUCED_MOTION) {
    camera.position.copy(pos);
    controls.target.copy(target);
    camLerpActive = false;
  } else {
    camLerpActive = true;
  }
}

/* 光源 */
const hemiLight = new THREE.HemisphereLight(0xdff6ff, 0x3b6e4c, 0.85);
scene.add(hemiLight);

const sunLight = new THREE.DirectionalLight(0xfff5e0, 1.6);
sunLight.position.set(14, 22, 12);
sunLight.castShadow = true;
sunLight.shadow.mapSize.set(IS_COARSE ? 1024 : 2048, IS_COARSE ? 1024 : 2048);
Object.assign(sunLight.shadow.camera, { near: 1, far: 60, left: -20, right: 20, top: 20, bottom: -20 });
sunLight.shadow.bias = -0.0005;
scene.add(sunLight);

/* 星空 */
const starPos = [];
for (let i = 0; i < 400; i++) {
  const r = 55 + Math.random() * 25;
  const theta = Math.random() * Math.PI * 2;
  const phi = Math.random() * Math.PI * 0.45;
  starPos.push(r * Math.sin(phi) * Math.cos(theta), r * Math.cos(phi) + 5, r * Math.sin(phi) * Math.sin(theta));
}
const starGeo = new THREE.BufferGeometry();
starGeo.setAttribute('position', new THREE.Float32BufferAttribute(starPos, 3));
const starMat = new THREE.PointsMaterial({ color: 0xffffff, size: 0.45, transparent: true, opacity: 0, depthWrite: false });
scene.add(new THREE.Points(starGeo, starMat));

/* =========================================================================
   4. 共用材質（避免重複建立造成記憶體浪費）
   ========================================================================= */
const std = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, ...extra });
const MAT = {
  wood: std(0x8b5a2b, { roughness: 0.8 }),
  darkWood: std(0x5c3a21, { roughness: 0.85 }),
  roof: std(0x3b4d45, { roughness: 0.7 }),
  rock: std(0x7c858c, { roughness: 0.85 }),
  stone: std(0x8c928e, { roughness: 0.9 }),
  black: std(0x1e293b, { roughness: 0.4 }),
  white: std(0xf8fafc, { roughness: 0.5 }),
  orange: std(0xf97316, { roughness: 0.4 }),
  eyeWhite: std(0xffffff),
  pupil: std(0x0f172a)
};

function shadowed(mesh, cast = true, receive = false) {
  mesh.castShadow = cast;
  mesh.receiveShadow = receive;
  return mesh;
}

/* =========================================================================
   5. 荷塘地形與建築
   ========================================================================= */
const clickableObjects = [];
const lanternLights = [];

const pondBed = new THREE.Mesh(new THREE.CylinderGeometry(13.5, 11, 1.5, 48), std(0x1e4d4f, { roughness: 0.9 }));
pondBed.position.y = -1.2;
pondBed.receiveShadow = true;
scene.add(pondBed);

const groundGeo = new THREE.RingGeometry(12.2, 42, 48);
groundGeo.rotateX(-Math.PI / 2);
const ground = new THREE.Mesh(groundGeo, std(0x4d8b55, { roughness: 0.92 }));
ground.position.y = 0.05;
ground.receiveShadow = true;
scene.add(ground);

{
  const rockGeo = new THREE.DodecahedronGeometry(1, 1);
  for (let i = 0; i < 36; i++) {
    const angle = (i / 36) * Math.PI * 2;
    const r = 12.1 + Math.sin(i * 3) * 0.45;
    const s = 0.55 + Math.random() * 0.45;
    const rock = shadowed(new THREE.Mesh(rockGeo, MAT.rock), true, true);
    rock.position.set(Math.cos(angle) * r, 0.15, Math.sin(angle) * r);
    rock.scale.set(1.2 * s, 0.65 * s, s);
    rock.rotation.y = Math.random() * Math.PI;
    scene.add(rock);
  }
}

const waterGeo = new THREE.CircleGeometry(12.6, 64);
waterGeo.rotateX(-Math.PI / 2);
const waterMat = new THREE.MeshPhysicalMaterial({
  color: 0x2299aa, roughness: 0.15, metalness: 0.05, transmission: 0.45, transparent: true, opacity: 0.82
});
const waterMesh = new THREE.Mesh(waterGeo, waterMat);
waterMesh.receiveShadow = true;
scene.add(waterMesh);

const centerPlatform = new THREE.Mesh(new THREE.CylinderGeometry(4.8, 5.2, 0.35, 36), std(0x5c6b66, { roughness: 0.85 }));
centerPlatform.position.y = -0.18;
centerPlatform.receiveShadow = true;
scene.add(centerPlatform);

/* --- 賞荷木亭 --- */
const pavilion = new THREE.Group();
pavilion.position.set(-8.8, 0.1, -6.8);
pavilion.rotation.y = Math.PI / 4;
{
  const floor = shadowed(new THREE.Mesh(new THREE.CylinderGeometry(3.2, 3.3, 0.35, 8), MAT.wood), true, true);
  floor.position.y = 0.4;
  pavilion.add(floor);
  const pillarGeo = new THREE.CylinderGeometry(0.14, 0.16, 3.2, 12);
  [[-1.8, -1.8], [1.8, -1.8], [-1.8, 1.8], [1.8, 1.8]].forEach(([x, z]) => {
    const p = shadowed(new THREE.Mesh(pillarGeo, MAT.darkWood));
    p.position.set(x, 2.1, z);
    pavilion.add(p);
  });
  const bench = shadowed(new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.18, 0.75), MAT.wood));
  bench.position.set(0, 1.0, -1.3);
  pavilion.add(bench);
  const roof1 = shadowed(new THREE.Mesh(new THREE.ConeGeometry(3.7, 1.3, 8), MAT.roof));
  roof1.position.y = 4.15;
  const roof2 = shadowed(new THREE.Mesh(new THREE.ConeGeometry(2.3, 1.1, 8), MAT.roof));
  roof2.position.y = 5.1;
  pavilion.add(roof1, roof2);
}
const weathervane = new THREE.Group();
weathervane.position.y = 5.85;
{
  const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.7), MAT.darkWood);
  const arrow = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.08, 0.05), std(0xfbbf24, { metalness: 0.6 }));
  arrow.position.y = 0.2;
  weathervane.add(rod, arrow);
  pavilion.add(weathervane);
}
const pavLantern = new THREE.Mesh(new THREE.SphereGeometry(0.26, 12, 12), std(0xffdd88, { emissive: 0xffaa33, emissiveIntensity: 1.5 }));
pavLantern.position.y = 3.25;
const pavLight = new THREE.PointLight(0xffb84d, 1.5, 10);
pavLight.position.y = 3.1;
pavilion.add(pavLantern, pavLight);
scene.add(pavilion);

/* --- 拱形木棧橋 --- */
{
  const bridge = new THREE.Group();
  bridge.position.set(-1.5, 0.05, -9.2);
  const plankGeo = new THREE.BoxGeometry(0.65, 0.12, 2.2);
  for (let i = -5; i <= 5; i++) {
    const plank = shadowed(new THREE.Mesh(plankGeo, MAT.wood), true, true);
    plank.position.set(i * 0.72, Math.cos((i / 5) * (Math.PI / 2)) * 0.95 + 0.15, 0);
    plank.rotation.z = -Math.sin((i / 5) * (Math.PI / 2)) * 0.25;
    bridge.add(plank);
  }
  const postGeo = new THREE.BoxGeometry(0.12, 1.0, 0.12);
  for (const side of [-1, 1]) {
    for (let i = -4; i <= 4; i += 2) {
      const post = new THREE.Mesh(postGeo, MAT.darkWood);
      post.position.set(i * 0.72, Math.cos((i / 5) * (Math.PI / 2)) * 0.95 + 0.65, side);
      bridge.add(post);
    }
  }
  scene.add(bridge);
}

/* --- 水車小屋 --- */
const millGroup = new THREE.Group();
millGroup.position.set(10.5, 0.1, -2.5);
millGroup.rotation.y = -Math.PI / 2.2;
{
  const cabin = shadowed(new THREE.Mesh(new THREE.BoxGeometry(3.2, 2.6, 2.8), MAT.wood));
  cabin.position.y = 1.3;
  const roof = shadowed(new THREE.Mesh(new THREE.ConeGeometry(2.7, 1.5, 4), MAT.roof));
  roof.position.y = 3.35;
  roof.rotation.y = Math.PI / 4;
  millGroup.add(cabin, roof);
}
const waterwheel = new THREE.Group();
waterwheel.position.set(0, 1.45, 1.75);
{
  waterwheel.add(new THREE.Mesh(new THREE.TorusGeometry(1.55, 0.1, 10, 24), MAT.darkWood));
  const spokeGeo = new THREE.BoxGeometry(3.1, 0.08, 0.08);
  const paddleGeo = new THREE.BoxGeometry(0.45, 0.12, 0.55);
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    const spoke = new THREE.Mesh(spokeGeo, MAT.darkWood);
    spoke.rotation.z = a;
    const paddle = new THREE.Mesh(paddleGeo, MAT.wood);
    paddle.position.set(Math.cos(a) * 1.55, Math.sin(a) * 1.55, 0);
    paddle.rotation.z = a;
    waterwheel.add(spoke, paddle);
  }
}
millGroup.add(waterwheel);
scene.add(millGroup);
const wheelSplashPos = new THREE.Vector3(9.6, 0.1, -1.0);

function setWheelSpeed(v) {
  state.wheelSpeed = +v.toFixed(1);
  $('slider-wheel').value = state.wheelSpeed;
  $('lbl-wheel').textContent = `${state.wheelSpeed.toFixed(1)}x`;
}
clickableObjects.push({
  mesh: waterwheel,
  handler: () => {
    setWheelSpeed(state.wheelSpeed > 1.8 ? 0.6 : state.wheelSpeed + 0.5);
    sound.playSplash();
    showDialogue('⚙️', '水車小屋', `水車轉速已切換為 ${state.wheelSpeed.toFixed(1)}x！嘩啦啦的水花好清涼～`);
  }
});

/* --- 石燈籠 --- */
{
  const baseGeo = new THREE.CylinderGeometry(0.4, 0.5, 0.3, 6);
  const poleGeo = new THREE.CylinderGeometry(0.16, 0.2, 1.1, 6);
  const coreGeo = new THREE.BoxGeometry(0.36, 0.36, 0.36);
  const capGeo = new THREE.ConeGeometry(0.58, 0.4, 6);
  [[-6.2, 7.8], [7.4, 6.8], [3.8, -9.5]].forEach(([x, z], idx) => {
    const g = new THREE.Group();
    g.position.set(x, 0.05, z);
    const base = new THREE.Mesh(baseGeo, MAT.stone);
    base.position.y = 0.15;
    const pole = new THREE.Mesh(poleGeo, MAT.stone);
    pole.position.y = 0.85;
    const coreMat = std(0xffd27d, { emissive: 0xff9922, emissiveIntensity: 0.4 });
    const core = new THREE.Mesh(coreGeo, coreMat);
    core.position.y = 1.58;
    const cap = shadowed(new THREE.Mesh(capGeo, MAT.stone));
    cap.position.y = 1.95;
    const light = new THREE.PointLight(0xffaa44, 0.5, 7);
    light.position.y = 1.6;
    g.add(base, pole, core, cap, light);
    scene.add(g);

    const entry = { light, coreMat, isOn: false };
    lanternLights.push(entry);
    clickableObjects.push({
      mesh: g,
      handler: () => {
        setLantern(entry, !entry.isOn);
        sound.playClick();
        showDialogue('🏮', `日式石燈籠 #${idx + 1}`, entry.isOn ? '暖暖的燈火點亮了荷塘一角！' : '已熄滅石燈籠燈火。');
      }
    });
  });
}
function setLantern(entry, on, power = 2.4) {
  entry.isOn = on;
  entry.light.intensity = on ? power : 0.2;
  entry.coreMat.emissiveIntensity = on ? power * 0.8 : 0.2;
}

/* --- 小帆船 --- */
const sailboat = new THREE.Group();
{
  const hull = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.35, 0.65), MAT.wood);
  hull.position.y = 0.15;
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.04, 1.5), MAT.darkWood);
  mast.position.y = 0.9;
  const sailGeo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(0, 0.35, 0), new THREE.Vector3(0, 1.6, 0), new THREE.Vector3(0.85, 0.45, 0)
  ]);
  sailGeo.computeVertexNormals();
  const sail = new THREE.Mesh(sailGeo, std(0xfff8e7, { side: THREE.DoubleSide }));
  sailboat.add(hull, mast, sail);
}
scene.add(sailboat);
let boatAngle = 0.5;
let boatBoost = 0;
clickableObjects.push({
  mesh: sailboat,
  handler: () => {
    boatBoost = 2.0;
    sound.playHorn();
    showDialogue('⛵', '荷塘小帆船', '嗚——！揚帆加速巡航，享受清涼的微風吧！');
  }
});

/* --- 氣象風車 --- */
const wmHub = new THREE.Group();
{
  const windmill = new THREE.Group();
  windmill.position.set(11.2, 0.05, 5.2);
  const pole = shadowed(new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.14, 4.2, 8), std(0xe2e8f0)));
  pole.position.y = 2.1;
  wmHub.position.set(0, 4.1, 0.18);
  const bladeGeo = new THREE.BoxGeometry(0.16, 1.25, 0.04);
  const bladeMat = std(0x38bdf8);
  for (let i = 0; i < 4; i++) {
    const blade = new THREE.Mesh(bladeGeo, bladeMat);
    blade.position.y = 0.6;
    const wrap = new THREE.Group();
    wrap.rotation.z = (i * Math.PI) / 2;
    wrap.add(blade);
    wmHub.add(wrap);
  }
  windmill.add(pole, wmHub);
  scene.add(windmill);
}

/* --- 錦鯉 --- */
const koiList = [];
{
  const koiGeo = new THREE.ConeGeometry(0.14, 0.65, 8);
  koiGeo.rotateX(Math.PI / 2);
  [0xff5522, 0xffffff, 0xffaa00, 0xff3344].forEach((c, i, arr) => {
    for (let k = 0; k < (i < 2 ? 2 : 1); k++) {
      const koi = new THREE.Mesh(koiGeo, std(c, { roughness: 0.3 }));
      scene.add(koi);
      koiList.push({ mesh: koi, radius: 5.5 + Math.random() * 4.5, angle: Math.random() * Math.PI * 2, speed: 0.25 + Math.random() * 0.25 });
    }
  });
}

/* --- 蜻蜓 --- */
const dragonflies = [];
{
  const bodyGeo = new THREE.CylinderGeometry(0.03, 0.02, 0.55);
  bodyGeo.rotateX(Math.PI / 2);
  const wingGeo = new THREE.BoxGeometry(0.45, 0.01, 0.1);
  const bodyMat = std(0x06b6d4);
  const wingMat = std(0xe0f2fe, { transparent: true, opacity: 0.75 });
  for (let i = 0; i < 4; i++) {
    const df = new THREE.Group();
    const wL = new THREE.Mesh(wingGeo, wingMat);
    wL.position.x = -0.22;
    const wR = new THREE.Mesh(wingGeo, wingMat);
    wR.position.x = 0.22;
    df.add(new THREE.Mesh(bodyGeo, bodyMat), wL, wR);
    scene.add(df);
    dragonflies.push({ group: df, wL, wR, offset: i * 1.7, radius: 3.5 + i * 1.1 });
  }
}

/* --- 荷花水燈 --- */
const lotusFlowerMat = std(0xf472b6, { emissive: 0xf43f5e, emissiveIntensity: 0.6 });
{
  const padGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.04, 16);
  const flowerGeo = new THREE.ConeGeometry(0.24, 0.25, 6);
  const padMat = std(0x2e7d32);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.3;
    const r = 7.2 + (i % 2) * 1.5;
    const ll = new THREE.Group();
    ll.position.set(Math.cos(a) * r, 0.06, Math.sin(a) * r);
    const flower = new THREE.Mesh(flowerGeo, lotusFlowerMat);
    flower.position.y = 0.14;
    ll.add(new THREE.Mesh(padGeo, padMat), flower);
    scene.add(ll);
  }
}

/* =========================================================================
   6. 人物（棋藝老爺爺、元氣少女小荷）
   ========================================================================= */
function npcClicked() {
  state.npcClicks++;
  $('stat-npc').textContent = state.npcClicks;
  sound.playNpc();
}
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

const grandpa = new THREE.Group();
grandpa.position.set(-8.1, 1.35, -6.1);
grandpa.rotation.y = Math.PI / 4;
const gpFan = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.26, 0.03), std(0xfef08a));
{
  const torso = shadowed(new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.34, 0.75, 12), std(0x475569)));
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.26, 14, 14), std(0xfde0c0));
  head.position.y = 0.58;
  const beard = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.28, 8), std(0xffffff));
  beard.position.set(0, 0.42, 0.2);
  beard.rotation.x = Math.PI;
  const hat = new THREE.Mesh(new THREE.ConeGeometry(0.45, 0.22, 14), std(0xd9a760));
  hat.position.y = 0.82;
  gpFan.position.set(0.38, 0.18, 0.25);
  grandpa.add(torso, head, beard, hat, gpFan);
}
scene.add(grandpa);
let grandpaBounce = 0;
const grandpaLines = [
  '下青蛙棋的秘訣就是：盡量不要讓同顏色的兩隻青蛙緊貼在一起喔！',
  '這座荷塘的水車已經轉了三十年，聽著水聲下棋最舒服了。',
  '如果卡關了別擔心，按下「AI 智慧提示」，老爺爺幫你算最佳步！',
  '企鵝波波和無尾熊可可都很喜歡看你下棋呢！',
  '跳棋模式要記得：別讓青蛙孤零零地落在角落，牠就再也跳不動囉。'
];
clickableObjects.push({
  mesh: grandpa,
  handler: () => {
    grandpaBounce = 1.0;
    npcClicked();
    showDialogue('👴', '棋藝老爺爺', pick(grandpaLines));
  }
});

const xiaohe = new THREE.Group();
xiaohe.position.set(-4.8, 0.55, -7.8);
xiaohe.rotation.y = 0.4;
{
  const dress = shadowed(new THREE.Mesh(new THREE.ConeGeometry(0.36, 0.9, 12), std(0xfb7185)));
  dress.position.y = 0.45;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.24, 14, 14), std(0xffe4c4));
  head.position.y = 1.05;
  const hat = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.42, 0.15, 14), std(0xfef3c7));
  hat.position.y = 1.25;
  xiaohe.add(dress, head, hat);
}
scene.add(xiaohe);
let xiaoheJump = 0;
const xiaoheLines = [
  '加油加油！你的青蛙跳得好俐落呀！',
  '你有看到棋盤左邊石頭上的企鵝波波嗎？點牠會開心轉圈喔！',
  '右邊尤加利樹上的無尾熊可可正在偷吃樹葉，超可愛的～',
  '切換到「夜晚」模式，石燈籠跟荷花水燈都會一起發亮喔！',
  '這個遊戲可以安裝到手機主畫面，沒有網路也能玩喔！'
];
clickableObjects.push({
  mesh: xiaohe,
  handler: () => {
    xiaoheJump = 1.0;
    npcClicked();
    showDialogue('👧', '元氣少女小荷', pick(xiaoheLines));
  }
});

/* =========================================================================
   7. 小動物（企鵝、無尾熊、小黃鴨、小白兔）
   ========================================================================= */
function animalClicked() {
  state.animalClicks++;
  $('stat-animal').textContent = state.animalClicks;
}

/* 企鵝 */
{
  const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(1.35, 1), std(0x5d736f, { roughness: 0.9 }));
  rock.position.set(-5.4, 0.2, 2.8);
  rock.scale.set(1.2, 0.65, 1.1);
  rock.receiveShadow = true;
  scene.add(rock);
}
const penguin = new THREE.Group();
penguin.position.set(-5.4, 0.95, 2.8);
penguin.rotation.y = 0.7;
{
  const body = shadowed(new THREE.Mesh(new THREE.SphereGeometry(0.45, 16, 16), MAT.black));
  body.scale.set(1, 1.25, 0.95);
  body.position.y = 0.5;
  const belly = new THREE.Mesh(new THREE.SphereGeometry(0.36, 14, 14), MAT.white);
  belly.scale.set(0.9, 1.1, 0.6);
  belly.position.set(0, 0.45, 0.24);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.32, 16, 16), MAT.black);
  head.position.y = 1.08;
  const scarf = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.08, 8, 16), std(0xef4444));
  scarf.rotation.x = Math.PI / 2;
  scarf.position.y = 0.88;
  const beak = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.22, 8), MAT.orange);
  beak.rotation.x = Math.PI / 2;
  beak.position.set(0, 1.04, 0.34);
  const wingGeo = new THREE.BoxGeometry(0.1, 0.45, 0.22);
  for (const s of [-1, 1]) {
    const wing = new THREE.Mesh(wingGeo, MAT.black);
    wing.position.set(s * 0.46, 0.58, 0);
    wing.rotation.z = -s * 0.25;
    const eyeW = new THREE.Mesh(new THREE.SphereGeometry(0.065, 8, 8), MAT.white);
    eyeW.position.set(s * 0.13, 1.14, 0.26);
    const eyeB = new THREE.Mesh(new THREE.SphereGeometry(0.035, 8, 8), MAT.black);
    eyeB.position.set(s * 0.13, 1.14, 0.31);
    penguin.add(wing, eyeW, eyeB);
  }
  penguin.add(body, belly, head, scarf, beak);
}
scene.add(penguin);
let penguinAnim = 0;
clickableObjects.push({
  mesh: penguin,
  handler: () => {
    penguinAnim = 1.0;
    animalClicked();
    sound.playPenguin();
    showDialogue('🐧', '企鵝波波', '啾啾～荷塘的水好涼爽！我最喜歡看青蛙們跳來跳去了！');
  }
});

/* 無尾熊與尤加利樹 */
{
  const tree = new THREE.Group();
  tree.position.set(5.9, 0.05, 2.2);
  const trunk = shadowed(new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.42, 4.8, 12), std(0x8d7b68, { roughness: 0.9 })));
  trunk.position.y = 2.4;
  const leaves = std(0x52b788, { roughness: 0.75 });
  const c1 = shadowed(new THREE.Mesh(new THREE.DodecahedronGeometry(1.5, 1), leaves));
  c1.position.set(0, 4.9, 0);
  const c2 = shadowed(new THREE.Mesh(new THREE.DodecahedronGeometry(1.1, 1), leaves));
  c2.position.set(-0.9, 4.3, 0.4);
  tree.add(trunk, c1, c2);
  scene.add(tree);
}
const koala = new THREE.Group();
koala.position.set(5.45, 2.45, 2.35);
koala.rotation.y = -0.8;
{
  const gray = std(0x94a3b8, { roughness: 0.8 });
  const body = shadowed(new THREE.Mesh(new THREE.SphereGeometry(0.38, 14, 14), gray));
  body.scale.set(0.95, 1.2, 0.9);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.33, 14, 14), gray);
  head.position.y = 0.52;
  const nose = new THREE.Mesh(new THREE.SphereGeometry(0.09, 10, 10), MAT.black);
  nose.scale.set(0.85, 1.3, 0.7);
  nose.position.set(0, 0.5, 0.31);
  for (const s of [-1, 1]) {
    const ear = new THREE.Mesh(new THREE.SphereGeometry(0.18, 10, 10), gray);
    ear.position.set(s * 0.32, 0.65, 0);
    const earIn = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 8), MAT.white);
    earIn.position.set(s * 0.32, 0.65, 0.08);
    koala.add(ear, earIn);
  }
  koala.add(body, head, nose);
}
scene.add(koala);
let koalaAnim = 0;
clickableObjects.push({
  mesh: koala,
  handler: () => {
    koalaAnim = 1.0;
    animalClicked();
    sound.playKoala();
    spawnSplash(koala.position, 0x4ade80, 8);
    showDialogue('🐨', '無尾熊可可', '嚼嚼～尤加利葉真香！你這一步棋想得好仔細喔～');
  }
});

/* 小黃鴨 */
const duck = new THREE.Group();
duck.position.set(3.6, 0.12, 5.2);
{
  const yellow = std(0xfacc15, { roughness: 0.35 });
  const body = new THREE.Mesh(new THREE.SphereGeometry(0.3, 12, 12), yellow);
  body.scale.set(1.2, 0.85, 0.95);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.2, 12, 12), yellow);
  head.position.set(0.22, 0.28, 0);
  const beak = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.16, 8), MAT.orange);
  beak.rotation.z = -Math.PI / 2;
  beak.position.set(0.42, 0.26, 0);
  duck.add(body, head, beak);
}
scene.add(duck);
let duckAnim = 0;
clickableObjects.push({
  mesh: duck,
  handler: () => {
    duckAnim = 1.0;
    animalClicked();
    sound.playDuck();
    showDialogue('🐥', '池畔小黃鴨', '呱呱！荷葉上的青蛙朋友們，跳高一點給我看呀！');
  }
});

/* 小白兔 */
const rabbit = new THREE.Group();
rabbit.position.set(-2.5, 0.25, 13.2);
{
  const body = new THREE.Mesh(new THREE.SphereGeometry(0.28, 12, 12), MAT.white);
  body.position.y = 0.25;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.2, 12, 12), MAT.white);
  head.position.set(0, 0.55, 0.12);
  const earGeo = new THREE.CapsuleGeometry(0.045, 0.25, 4, 8);
  for (const s of [-1, 1]) {
    const ear = new THREE.Mesh(earGeo, MAT.white);
    ear.position.set(s * 0.08, 0.82, 0.08);
    rabbit.add(ear);
  }
  rabbit.add(body, head);
}
scene.add(rabbit);
let rabbitAnim = 0;
clickableObjects.push({
  mesh: rabbit,
  handler: () => {
    rabbitAnim = 1.0;
    animalClicked();
    sound.playClick();
    showDialogue('🐰', '草地小白兔', '蹦蹦跳～我跳得也很高，跟青蛙棋一樣厲害喔！');
  }
});

/* =========================================================================
   8. 場景內 3D 顯示器（CanvasTexture）
   ========================================================================= */
function makeScreen(w, h) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return { ctx: canvas.getContext('2d'), texture };
}

const led = makeScreen(512, 256);
{
  const g = new THREE.Group();
  g.position.set(0, 0.1, -13.2);
  const frame = shadowed(new THREE.Mesh(new THREE.BoxGeometry(6.4, 3.3, 0.25), MAT.darkWood));
  frame.position.y = 3.1;
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(6.0, 2.95), new THREE.MeshBasicMaterial({ map: led.texture, toneMapped: false }));
  screen.position.set(0, 3.1, 0.14);
  const legGeo = new THREE.CylinderGeometry(0.12, 0.14, 2.0);
  for (const sx of [-2.5, 2.5]) {
    const leg = new THREE.Mesh(legGeo, MAT.darkWood);
    leg.position.set(sx, 1.0, 0);
    g.add(leg);
  }
  g.add(frame, screen);
  scene.add(g);
}

function updateLedScreen(elapsed) {
  const ctx = led.ctx;
  ctx.fillStyle = '#0b1324';
  ctx.fillRect(0, 0, 512, 256);
  ctx.strokeStyle = '#34d399';
  ctx.lineWidth = 4;
  ctx.strokeRect(6, 6, 500, 244);

  ctx.fillStyle = '#34d399';
  ctx.font = 'bold 24px "Noto Sans TC", sans-serif';
  ctx.fillText(`🐸 ${MODES[state.mode].longLabel}`, 22, 42);
  ctx.fillStyle = '#fbbf24';
  ctx.font = 'bold 22px monospace';
  ctx.fillText(`步數: ${state.steps}   時間: ${formatTime(state.seconds)}`, 22, 78);

  if (MODES[state.mode].kind === 'peg') {
    for (let r = 0; r < 5; r++) {
      for (let c = 0; c < 5; c++) {
        ctx.beginPath();
        ctx.arc(185 + c * 34, 104 + r * 24, 9, 0, Math.PI * 2);
        ctx.fillStyle = state.board[r * 5 + c] === 1 ? '#22c55e' : '#1e293b';
        ctx.fill();
        ctx.strokeStyle = '#64748b';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    }
  } else {
    const startX = 256 - ((state.board.length - 1) * 48) / 2;
    state.board.forEach((val, idx) => {
      ctx.beginPath();
      ctx.arc(startX + idx * 48, 148, 17, 0, Math.PI * 2);
      ctx.fillStyle = val === 1 ? '#22c55e' : val === 2 ? '#fb923c' : '#1e293b';
      ctx.fill();
      ctx.strokeStyle = '#94a3b8';
      ctx.lineWidth = 2;
      ctx.stroke();
    });
  }

  ctx.fillStyle = '#0f172a';
  ctx.fillRect(14, 212, 484, 30);
  ctx.fillStyle = state.gameWon ? '#fde047' : '#38bdf8';
  ctx.font = '16px "Noto Sans TC", sans-serif';
  const marquee = state.gameWon
    ? '🎉 恭喜完成青蛙棋挑戰！荷塘全體小動物為你歡呼！ 🎉'
    : '✨ 點擊可移動的青蛙跳躍至空荷葉・點擊企鵝與無尾熊可互動 ✨';
  ctx.save();
  ctx.beginPath();
  ctx.rect(14, 212, 484, 30);
  ctx.clip();
  ctx.fillText(marquee, 512 - ((elapsed * 45) % 1000), 233);
  ctx.restore();
  led.texture.needsUpdate = true;
}

const eco = makeScreen(512, 256);
const consoleGroup = new THREE.Group();
consoleGroup.position.set(8.2, 0.05, -5.8);
consoleGroup.rotation.y = -Math.PI / 3.5;
{
  const base = shadowed(new THREE.Mesh(new THREE.BoxGeometry(2.4, 1.35, 1.0), std(0x334155, { roughness: 0.5 })));
  base.position.y = 0.68;
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(2.15, 1.05), new THREE.MeshBasicMaterial({ map: eco.texture, toneMapped: false }));
  screen.position.set(0, 1.48, 0.25);
  screen.rotation.x = -Math.PI / 5;
  consoleGroup.add(base, screen);
}
scene.add(consoleGroup);

const consoleThemes = [
  { name: '翠綠生態', bg: '#06201a', accent: '#34d399', wave: '#6ee7b7' },
  { name: '賽博藍調', bg: '#09152b', accent: '#38bdf8', wave: '#818cf8' },
  { name: '暖陽琥珀', bg: '#241406', accent: '#fbbf24', wave: '#fb923c' }
];
clickableObjects.push({
  mesh: consoleGroup,
  handler: () => {
    state.consoleTheme = (state.consoleTheme + 1) % consoleThemes.length;
    sound.playClick();
    showDialogue('🖥️', '智慧生態儀表台', `已切換顯示主題為【${consoleThemes[state.consoleTheme].name}】！`);
  }
});

function updateEcoConsole(elapsed) {
  const ctx = eco.ctx;
  const th = consoleThemes[state.consoleTheme];
  ctx.fillStyle = th.bg;
  ctx.fillRect(0, 0, 512, 256);
  ctx.strokeStyle = th.accent;
  ctx.lineWidth = 4;
  ctx.strokeRect(8, 8, 496, 240);
  ctx.fillStyle = th.accent;
  ctx.font = 'bold 20px "Noto Sans TC", sans-serif';
  ctx.fillText(`荷塘智慧監測台 [${th.name}]`, 22, 38);

  ctx.beginPath();
  ctx.strokeStyle = th.wave;
  ctx.lineWidth = 3;
  for (let x = 22; x < 490; x += 6) {
    const y = 115 + Math.sin(x * 0.04 + elapsed * 4 * state.windSpeed) * 24 + Math.cos(x * 0.09 - elapsed * 3) * 10;
    if (x === 22) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();

  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 18px monospace';
  ctx.fillText(`水車: ${Math.round(state.wheelSpeed * 18)} RPM   微風: ${(state.windSpeed * 3.2).toFixed(1)} m/s   水溫: ${state.waterTemp.toFixed(1)}°C`, 22, 210);
  ctx.fillStyle = Math.floor(elapsed * 3) % 2 === 0 ? '#22c55e' : '#14532d';
  ctx.beginPath();
  ctx.arc(470, 32, 8, 0, Math.PI * 2);
  ctx.fill();
  eco.texture.needsUpdate = true;
}

/* =========================================================================
   9. 粒子特效（共用幾何與材質，並以 dt 計算確保各裝置速度一致）
   ========================================================================= */
const ripples = [];
const particles = [];
const rippleGeo = new THREE.RingGeometry(0.15, 0.28, 24);
rippleGeo.rotateX(-Math.PI / 2);
const particleGeo = new THREE.SphereGeometry(0.06, 6, 6);
const particleMats = new Map();
const MAX_PARTICLES = IS_COARSE ? 120 : 260;

function spawnRipple(pos) {
  const mesh = new THREE.Mesh(rippleGeo, new THREE.MeshBasicMaterial({ color: 0xe0f2fe, transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false }));
  mesh.position.set(pos.x, 0.04, pos.z);
  scene.add(mesh);
  ripples.push({ mesh, age: 0 });
}

function spawnSplash(pos, color = 0xbae6fd, count = 10) {
  if (!particleMats.has(color)) particleMats.set(color, new THREE.MeshBasicMaterial({ color }));
  const mat = particleMats.get(color);
  for (let i = 0; i < count && particles.length < MAX_PARTICLES; i++) {
    const p = new THREE.Mesh(particleGeo, mat);
    p.position.set(pos.x, pos.y + 0.15, pos.z);
    const a = Math.random() * Math.PI * 2;
    const spd = 2.4 + Math.random() * 4.2;
    scene.add(p);
    particles.push({ mesh: p, vx: Math.cos(a) * spd, vy: 6 + Math.random() * 6, vz: Math.sin(a) * spd, life: 1 });
  }
}

/* =========================================================================
   10. 青蛙棋：棋盤、青蛙模型、動畫
   ========================================================================= */
const boardGroup = new THREE.Group();
scene.add(boardGroup);

let padMeshes = [];
let frogMeshes = [];
let activeJumps = [];

const hintRing = new THREE.Mesh(
  new THREE.RingGeometry(0.55, 0.72, 28),
  new THREE.MeshBasicMaterial({ color: 0xf59e0b, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false })
);
hintRing.rotation.x = -Math.PI / 2;
scene.add(hintRing);

/* 青蛙共用幾何與材質 */
const FROG_GEO = {
  body: new THREE.SphereGeometry(0.36, 16, 16),
  belly: new THREE.SphereGeometry(0.28, 12, 12),
  eyeBase: new THREE.SphereGeometry(0.12, 10, 10),
  eyeW: new THREE.SphereGeometry(0.09, 10, 10),
  pupil: new THREE.SphereGeometry(0.045, 8, 8),
  leg: new THREE.SphereGeometry(0.15, 10, 10),
  scarf: new THREE.TorusGeometry(0.24, 0.045, 8, 16),
  crown: new THREE.CylinderGeometry(0.15, 0.1, 0.18, 6),
  ring: new THREE.RingGeometry(0.45, 0.56, 24)
};
const TEAM_MAT = {
  1: { body: std(0x22c55e, { roughness: 0.35 }), belly: std(0xbbf7d0, { roughness: 0.5 }), scarf: std(0x0ea5e9) },
  2: { body: std(0xf97316, { roughness: 0.35 }), belly: std(0xffedd5, { roughness: 0.5 }), scarf: std(0xfacc15) }
};
const CROWN_MAT = std(0xfacc15, { metalness: 0.7, roughness: 0.2 });
const PAD_MAT = std(0x2e8b57, { roughness: 0.65 });
const padGeoCache = new Map();

function createFrogMesh(team) {
  const g = new THREE.Group();
  const m = TEAM_MAT[team];
  const body = shadowed(new THREE.Mesh(FROG_GEO.body, m.body));
  body.scale.set(1.05, 0.78, 1.15);
  body.position.y = 0.28;
  const belly = new THREE.Mesh(FROG_GEO.belly, m.belly);
  belly.scale.set(0.95, 0.65, 0.95);
  belly.position.set(0, 0.2, 0.1);
  g.add(body, belly);
  for (const s of [-1, 1]) {
    const eyeBase = new THREE.Mesh(FROG_GEO.eyeBase, m.body);
    eyeBase.position.set(s * 0.18, 0.54, 0.22);
    const eyeW = new THREE.Mesh(FROG_GEO.eyeW, MAT.eyeWhite);
    eyeW.position.set(s * 0.18, 0.56, 0.28);
    const pupil = new THREE.Mesh(FROG_GEO.pupil, MAT.pupil);
    pupil.position.set(s * 0.18, 0.56, 0.35);
    const leg = new THREE.Mesh(FROG_GEO.leg, m.body);
    leg.scale.set(0.8, 0.7, 1.3);
    leg.position.set(s * 0.34, 0.16, -0.14);
    g.add(eyeBase, eyeW, pupil, leg);
  }
  const scarf = new THREE.Mesh(FROG_GEO.scarf, m.scarf);
  scarf.rotation.x = Math.PI / 2;
  scarf.position.y = 0.38;
  g.add(scarf);

  const ring = new THREE.Mesh(FROG_GEO.ring, new THREE.MeshBasicMaterial({ color: 0xfde047, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false }));
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.04;
  g.add(ring);
  g.userData.highlightRing = ring;
  return g;
}

function getPadPosition(index) {
  if (MODES[state.mode].kind === 'peg') {
    return new THREE.Vector3(((index % 5) - 2) * 1.45, 0.08, (Math.floor(index / 5) - 2) * 1.45);
  }
  const n = state.board.length;
  const spacing = n === 7 ? 1.32 : 1.08;
  return new THREE.Vector3((index - (n - 1) / 2) * spacing, 0.08, 0);
}

/** 只釋放每個物件「自己擁有」的材質（光環 / 發光圈），共用資源不動 */
function disposeBoard() {
  boardGroup.traverse((o) => {
    if (o.userData.ownMaterial) o.material.dispose();
  });
  boardGroup.clear();
}

function rebuildBoardVisuals() {
  disposeBoard();
  padMeshes = [];
  frogMeshes = [];
  activeJumps = [];

  const kind = MODES[state.mode].kind;
  const padRadius = kind === 'peg' ? 0.56 : state.mode === 'advanced4' ? 0.48 : 0.55;
  if (!padGeoCache.has(padRadius)) {
    padGeoCache.set(padRadius, {
      pad: new THREE.CylinderGeometry(padRadius, padRadius * 0.92, 0.08, 24),
      glow: new THREE.RingGeometry(padRadius * 0.85, padRadius * 1.08, 24)
    });
  }
  const geo = padGeoCache.get(padRadius);

  state.board.forEach((val, idx) => {
    const pos = getPadPosition(idx);
    const pad = new THREE.Mesh(geo.pad, PAD_MAT);
    pad.position.copy(pos);
    pad.receiveShadow = true;
    pad.userData = { padIndex: idx, baseY: pos.y, bounce: 0 };

    const glow = new THREE.Mesh(geo.glow, new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false }));
    glow.userData.ownMaterial = true;
    glow.rotation.x = -Math.PI / 2;
    glow.position.y = 0.05;
    pad.add(glow);
    pad.userData.glow = glow;
    boardGroup.add(pad);
    padMeshes.push(pad);

    if (val !== 0) {
      const frog = createFrogMesh(val);
      frog.userData.highlightRing.userData.ownMaterial = true;
      frog.position.set(pos.x, pos.y + 0.05, pos.z);
      if (kind === 'linear') frog.rotation.y = val === 1 ? Math.PI / 2 : -Math.PI / 2;
      frog.userData.boardIndex = idx;
      boardGroup.add(frog);
      frogMeshes.push(frog);
    } else {
      frogMeshes.push(null);
    }
  });

  if (kind === 'peg' && state.gameWon) crownWinner();
}

function crownWinner() {
  const f = frogMeshes[state.board.indexOf(1)];
  if (!f || f.userData.crowned) return;
  const crown = new THREE.Mesh(FROG_GEO.crown, CROWN_MAT);
  crown.position.y = 0.72;
  f.add(crown);
  f.userData.crowned = true;
}

/* =========================================================================
   11. 棋局流程
   ========================================================================= */
let records = store.get('records', {});

function renderRecords() {
  const ul = $('records');
  ul.innerHTML = '';
  for (const [key, m] of Object.entries(MODES)) {
    const r = records[key];
    const li = document.createElement('li');
    const name = document.createElement('span');
    name.textContent = m.label;
    const val = document.createElement(r ? 'b' : 'span');
    if (r) val.textContent = m.kind === 'peg' ? `${formatTime(r.time)}` : `${r.steps} 步・${formatTime(r.time)}`;
    else { val.textContent = '尚無紀錄'; val.className = 'none'; }
    li.append(name, val);
    ul.appendChild(li);
  }
}

/** 回傳是否刷新紀錄：過河模式比步數再比時間，跳棋比時間 */
function saveRecord() {
  const prev = records[state.mode];
  const cur = { steps: state.steps, time: state.seconds };
  const better = !prev
    || (MODES[state.mode].kind === 'peg'
      ? cur.time < prev.time
      : cur.steps < prev.steps || (cur.steps === prev.steps && cur.time < prev.time));
  if (better) {
    records[state.mode] = cur;
    store.set('records', records);
    renderRecords();
  }
  return better;
}

function setModal(id, open) {
  $(id).hidden = !open;
  if (open) $(id).querySelector('button')?.focus({ preventScroll: true });
}

function initGame(mode = state.mode) {
  finishJumps();
  const modeChanged = mode !== state.mode;
  state.mode = mode;
  state.board = MODES[mode].start.slice();
  state.history = [];
  state.steps = 0;
  state.seconds = 0;
  state.timerStarted = false;
  state.gameWon = false;
  state.selectedIndex = -1;
  state.hint = null;
  store.set('mode', mode);

  document.querySelectorAll('.seg-btn').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
  $('hud-best').textContent = MODES[mode].kind === 'peg' ? '/ 目標剩 1 隻' : `/ 最少 ${MODES[mode].minSteps}`;
  updateHud();
  rebuildBoardVisuals();
  setModal('victory-modal', false);

  // 換模式時，若使用者沒有手動轉動鏡頭，重新對焦棋盤
  if (modeChanged && !userMovedCamera && (lastPreset === 'overview' || lastPreset === 'board')) flyToCamera(lastPreset);
}

function updateHud() {
  $('hud-steps').textContent = state.steps;
  $('hud-timer').textContent = formatTime(state.seconds);
  $('lbl-energy').textContent = `${state.frogEnergy}%`;
  $('bar-energy').style.width = `${state.frogEnergy}%`;
  $('btn-undo').disabled = state.history.length === 0;
}

function clearPadGlows() {
  padMeshes.forEach((p) => { p.userData.glow.material.opacity = 0; });
}

/** 立即完成所有進行中的跳躍，避免連點造成同一隻青蛙重疊動畫 */
function finishJumps() {
  for (const j of activeJumps) {
    j.mesh.position.copy(j.end);
    j.mesh.scale.set(1, 1, 1);
    if (j.removeAfter) {
      boardGroup.remove(j.mesh);
      j.mesh.userData.highlightRing.material.dispose();
    }
  }
  activeJumps = [];
}

function executeMove(fromIdx, toIdx, jumpedIdx = -1) {
  if (state.gameWon) return;
  finishJumps();
  state.timerStarted = true;

  state.history.push(state.board.slice());
  const frogVal = state.board[fromIdx];
  state.board[toIdx] = frogVal;
  state.board[fromIdx] = 0;
  if (jumpedIdx !== -1) state.board[jumpedIdx] = 0;

  state.steps++;
  state.selectedIndex = -1;
  state.hint = null;
  state.frogEnergy = Math.max(10, state.frogEnergy - 3);
  updateHud();
  clearPadGlows();

  const frogMesh = frogMeshes[fromIdx];
  frogMeshes[toIdx] = frogMesh;
  frogMeshes[fromIdx] = null;
  if (frogMesh) {
    frogMesh.userData.boardIndex = toIdx;
    const startPos = getPadPosition(fromIdx).add(new THREE.Vector3(0, 0.05, 0));
    const endPos = getPadPosition(toIdx).add(new THREE.Vector3(0, 0.05, 0));
    if (MODES[state.mode].kind === 'peg') frogMesh.rotation.y = Math.atan2(endPos.x - startPos.x, endPos.z - startPos.z);
    activeJumps.push({ mesh: frogMesh, start: startPos, end: endPos, t: 0, height: jumpedIdx === -1 && Math.abs(toIdx - fromIdx) === 1 ? 0.9 : 1.35, targetPad: padMeshes[toIdx] });
  }

  if (jumpedIdx !== -1 && frogMeshes[jumpedIdx]) {
    const removed = frogMeshes[jumpedIdx];
    frogMeshes[jumpedIdx] = null;
    const angle = Math.random() * Math.PI * 2;
    activeJumps.push({
      mesh: removed,
      start: removed.position.clone(),
      end: new THREE.Vector3(Math.cos(angle) * 6.5, -0.4, Math.sin(angle) * 6.5),
      t: 0,
      height: 1.6,
      removeAfter: true
    });
  }

  sound.playFrogJump();
  checkWinOrStuck();
}

function checkWinOrStuck() {
  if (isWin(state.mode, state.board)) {
    state.gameWon = true;
    grandpaBounce = 1.5;
    penguinAnim = 1.5;
    if (MODES[state.mode].kind === 'peg') crownWinner();
    sound.playVictory();
    const isRecord = saveRecord();
    showDialogue('👴', '棋藝老爺爺', '太精采了！青蛙們全部完美過關，真是荷塘棋聖啊！');
    $('vic-steps').textContent = state.steps;
    $('vic-time').textContent = formatTime(state.seconds);
    $('vic-record').hidden = !isRecord;
    const m = MODES[state.mode];
    $('victory-desc').textContent = m.kind === 'peg'
      ? '只剩最後一隻青蛙戴上皇冠，你是荷塘棋聖！'
      : state.steps === m.minSteps ? `完美！你用最少的 ${m.minSteps} 步完成了「${m.label}」！` : `你完成了「${m.label}」挑戰！最少步數是 ${m.minSteps} 步，再挑戰看看？`;
    $('btn-vic-next').hidden = state.mode === 'peg5x5';
    setTimeout(() => setModal('victory-modal', true), 650);
    return;
  }
  if (!hasAnyMove(state.mode, state.board)) {
    grandpaBounce = 1.0;
    sound.playError();
    const left = state.board.filter((v) => v === 1).length;
    showDialogue('👴', '棋藝老爺爺', MODES[state.mode].kind === 'peg'
      ? `沒有青蛙可以跳了，還剩 ${left} 隻。按「悔棋」退回幾步再試試看吧！`
      : '哎呀，青蛙們被困住沒路跳啦！點一下「悔棋」退回幾步再試試看吧！');
  }
}

function computeAiHint() {
  if (state.gameWon) return;
  clearPadGlows();
  state.selectedIndex = -1;

  if (MODES[state.mode].kind === 'peg') {
    showDialogue('💡', 'AI 智慧提示', '正在搜尋所有可能的跳法…');
    // 讓畫面先更新再進行搜尋
    setTimeout(() => {
      const h = pegHint(state.board);
      if (!h) {
        showDialogue('👴', '棋藝老爺爺', '目前沒有可以跳的青蛙了，請按「悔棋」或「重新開始」！');
        return;
      }
      applyHint(h);
      showDialogue('💡', 'AI 智慧提示', h.solved
        ? '找到一條能只剩 1 隻的路線！點擊金色光環的青蛙，跳到橘光荷葉。'
        : h.exhausted
          ? '這個盤面已經無法只剩 1 隻了，建議悔棋。先給你一個能多走幾步的跳法。'
          : '盤面很複雜，先給你一個讓後續選擇最多的跳法！');
    }, 30);
    return;
  }

  const h = linearHint(state.board);
  if (!h) {
    grandpaBounce = 1.0;
    sound.playError();
    showDialogue('👴', '棋藝老爺爺', '哈哈，目前這個盤面已經進入死局囉！按幾次「悔棋」就能起死回生！');
    return;
  }
  applyHint(h);
  showDialogue('💡', 'AI 智慧提示', `BFS 演算法算出：照著提示走，還需要 ${h.remaining} 步就能過關！請點擊金色光環的青蛙。`);
}

function applyHint(h) {
  state.hint = { from: h.from, to: h.to };
  const pad = padMeshes[h.to];
  if (pad) {
    pad.userData.glow.material.color.setHex(0xf59e0b);
    pad.userData.glow.material.opacity = 0.85;
  }
  sound.playNpc();
}

function undo() {
  if (state.history.length === 0) {
    sound.playError();
    return;
  }
  finishJumps();
  state.board = state.history.pop();
  state.steps = Math.max(0, state.steps - 1);
  state.gameWon = false;
  state.selectedIndex = -1;
  state.hint = null;
  setModal('victory-modal', false);
  updateHud();
  rebuildBoardVisuals();
  sound.playClick();
}

/* =========================================================================
   12. 點擊與懸停（區分拖曳與點擊）
   ========================================================================= */
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
let pointerDown = null;
let hoveredFrogIdx = -1;

function setPointer(e) {
  const rect = renderer.domElement.getBoundingClientRect();
  pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointer, camera);
}

function frogIndexFromHits(hits) {
  for (const h of hits) {
    let obj = h.object;
    while (obj && obj.userData.boardIndex === undefined) obj = obj.parent;
    if (obj) return obj.userData.boardIndex;
  }
  return -1;
}

renderer.domElement.addEventListener('pointerdown', (e) => {
  sound.unlock();
  pointerDown = { x: e.clientX, y: e.clientY, id: e.pointerId, t: performance.now() };
});

renderer.domElement.addEventListener('pointermove', (e) => {
  if (e.pointerType !== 'mouse') return;
  setPointer(e);
  const idx = frogIndexFromHits(raycaster.intersectObjects(frogMeshes.filter(Boolean), true));
  hoveredFrogIdx = idx !== -1 && targetsFor(state.mode, state.board, idx).length ? idx : -1;
  renderer.domElement.style.cursor = hoveredFrogIdx !== -1 ? 'pointer' : 'grab';
});

renderer.domElement.addEventListener('pointerup', (e) => {
  if (!pointerDown || pointerDown.id !== e.pointerId) return;
  const moved = Math.hypot(e.clientX - pointerDown.x, e.clientY - pointerDown.y);
  const tol = e.pointerType === 'touch' ? 12 : 8;
  pointerDown = null;
  if (moved >= tol) return; // 視為拖曳旋轉
  setPointer(e);

  // 1. 青蛙
  const idx = frogIndexFromHits(raycaster.intersectObjects(frogMeshes.filter(Boolean), true));
  if (idx !== -1) {
    if (state.gameWon) return;
    const targets = targetsFor(state.mode, state.board, idx);
    if (targets.length === 1) {
      executeMove(idx, targets[0].to, targets[0].jumped);
    } else if (targets.length > 1) {
      state.selectedIndex = idx;
      clearPadGlows();
      targets.forEach((t) => {
        const m = padMeshes[t.to].userData.glow.material;
        m.color.setHex(0x38bdf8);
        m.opacity = 0.9;
      });
      sound.playClick();
      showDialogue('🐸', '青蛙跳棋', '這隻青蛙有多個落腳點，請點擊發藍光的目標荷葉！');
    } else {
      sound.playError();
      showDialogue('🐸', '小青蛙', '這隻青蛙現在跳不動，試試別隻吧！');
    }
    return;
  }

  // 2. 荷葉（多個落點時選擇目標）
  const padHits = raycaster.intersectObjects(padMeshes, false);
  if (state.selectedIndex !== -1 && padHits.length) {
    const target = padHits[0].object.userData.padIndex;
    const match = targetsFor(state.mode, state.board, state.selectedIndex).find((t) => t.to === target);
    if (match) {
      executeMove(state.selectedIndex, match.to, match.jumped);
      return;
    }
  }
  // 點擊空荷葉：若剛好只有一隻青蛙能跳過來，就直接移動（觸控好用）
  if (padHits.length && !state.gameWon) {
    const target = padHits[0].object.userData.padIndex;
    if (state.board[target] === 0) {
      const movers = [];
      state.board.forEach((_, i) => {
        const t = targetsFor(state.mode, state.board, i).find((x) => x.to === target);
        if (t) movers.push([i, t]);
      });
      if (movers.length === 1) {
        executeMove(movers[0][0], target, movers[0][1].jumped);
        return;
      }
    }
  }

  // 3. 場景互動物件
  for (const item of clickableObjects) {
    if (raycaster.intersectObject(item.mesh, true).length) {
      item.handler();
      return;
    }
  }

  if (state.selectedIndex !== -1) {
    state.selectedIndex = -1;
    clearPadGlows();
  }
});

/* =========================================================================
   13. 日夜光影
   ========================================================================= */
const TIMES = {
  day: { bg: 0x87ceeb, fog: 0x87ceeb, sun: 0xfff5e0, sunI: 1.6, sunPos: [14, 22, 12], hemi: 0.85, stars: 0, pav: 0.6, lantern: false, icon: '☀️', label: '白天', theme: '#0f172a' },
  dusk: { bg: 0xf97316, fog: 0xea580c, sun: 0xff9e5e, sunI: 1.25, sunPos: [-18, 8, -10], hemi: 0.55, stars: 0.35, pav: 2.2, lantern: 2.0, icon: '🌇', label: '黃昏', theme: '#7c2d12' },
  night: { bg: 0x0b132b, fog: 0x0b132b, sun: 0x93c5fd, sunI: 0.55, sunPos: [-10, 20, 14], hemi: 0.3, stars: 0.95, pav: 3.0, lantern: 2.8, icon: '🌙', label: '夜晚', theme: '#0b132b' }
};

function applyTimeOfDay(mode) {
  const t = TIMES[mode] || TIMES.day;
  state.timeOfDay = TIMES[mode] ? mode : 'day';
  store.set('timeOfDay', state.timeOfDay);
  scene.background.setHex(t.bg);
  scene.fog.color.setHex(t.fog);
  sunLight.color.setHex(t.sun);
  sunLight.intensity = t.sunI;
  sunLight.position.set(...t.sunPos);
  hemiLight.intensity = t.hemi;
  starMat.opacity = t.stars;
  pavLight.intensity = t.pav;
  lotusFlowerMat.emissiveIntensity = t.lantern ? 1.4 : 0.6;
  $('time-icon').textContent = t.icon;
  $('time-label').textContent = t.label;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', t.theme);
  lanternLights.forEach((l) => setLantern(l, !!t.lantern, t.lantern || 2.4));
}

function cycleTime() {
  const order = ['day', 'dusk', 'night'];
  applyTimeOfDay(order[(order.indexOf(state.timeOfDay) + 1) % 3]);
}

/* =========================================================================
   14. UI 事件
   ========================================================================= */
function withSound(fn) {
  return (...args) => {
    sound.unlock();
    fn(...args);
  };
}

document.querySelectorAll('.seg-btn').forEach((btn) => {
  btn.addEventListener('click', withSound(() => {
    sound.playClick();
    initGame(btn.dataset.mode);
  }));
});

document.querySelectorAll('.chip').forEach((btn) => {
  btn.addEventListener('click', withSound(() => {
    sound.playClick();
    flyToCamera(btn.dataset.cam);
    if (window.innerWidth <= 640 && dashOpen) setDash(false);
  }));
});

$('btn-time-cycle').addEventListener('click', withSound(() => { sound.playClick(); cycleTime(); }));

function toggleMute() {
  sound.setMuted(!sound.muted);
  store.set('muted', sound.muted);
  const btn = $('btn-audio');
  btn.textContent = sound.muted ? '🔇' : '🔊';
  btn.setAttribute('aria-pressed', String(!sound.muted));
}
$('btn-audio').addEventListener('click', withSound(toggleMute));
if (store.get('muted', false)) toggleMute();

/* 儀表板 */
const dashPanel = $('dashboard-panel');
const backdrop = $('sheet-backdrop');
let dashOpen = false;
function setDash(open) {
  dashOpen = open;
  dashPanel.classList.toggle('open', open);
  dashPanel.setAttribute('aria-hidden', String(!open));
  $('btn-toggle-dash').setAttribute('aria-expanded', String(open));
  backdrop.hidden = !(open && window.innerWidth <= 640);
}
setDash(window.innerWidth >= 1200 && window.innerHeight > 600);
$('btn-toggle-dash').addEventListener('click', () => setDash(!dashOpen));
$('btn-close-dash').addEventListener('click', () => setDash(false));
backdrop.addEventListener('click', () => setDash(false));

$('slider-wheel').addEventListener('input', (e) => setWheelSpeed(parseFloat(e.target.value)));
$('slider-wind').addEventListener('input', (e) => {
  state.windSpeed = parseFloat(e.target.value);
  $('lbl-wind').textContent = `${state.windSpeed.toFixed(1)}x`;
});
$('btn-ambient').addEventListener('click', withSound((e) => {
  sound.setAmbient(!sound.ambientOn);
  const b = e.currentTarget;
  b.textContent = sound.ambientOn ? '開啟中' : '已靜音';
  b.className = `pill ${sound.ambientOn ? 'on' : 'off'}`;
  b.setAttribute('aria-pressed', String(sound.ambientOn));
}));
$('btn-clear-records').addEventListener('click', () => {
  if (!window.confirm('確定要清除所有模式的個人最佳紀錄嗎？')) return;
  records = {};
  store.set('records', records);
  renderRecords();
  toast('🧹 已清除個人紀錄');
});

/* 棋局按鈕 */
$('btn-undo').addEventListener('click', withSound(undo));
$('btn-hint').addEventListener('click', withSound(computeAiHint));
$('btn-reset').addEventListener('click', withSound(() => { sound.playClick(); initGame(state.mode); }));
$('btn-vic-replay').addEventListener('click', () => { sound.playClick(); initGame(state.mode); });
$('btn-vic-next').addEventListener('click', () => {
  sound.playClick();
  const order = Object.keys(MODES);
  initGame(order[(order.indexOf(state.mode) + 1) % order.length]);
});
$('btn-vic-close').addEventListener('click', () => setModal('victory-modal', false));

/* 說明視窗 */
$('btn-help').addEventListener('click', () => setModal('help-modal', true));
document.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', withSound(() => setModal(b.dataset.close, false))));
document.querySelectorAll('.modal').forEach((m) => m.addEventListener('click', (e) => { if (e.target === m) setModal(m.id, false); }));
if (!store.get('seenHelp', false)) {
  store.set('seenHelp', true);
  setTimeout(() => setModal('help-modal', true), 900);
}

/* 鍵盤快捷鍵 */
window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement) return;
  const k = e.key.toLowerCase();
  if (k === 'escape') {
    if (!$('help-modal').hidden) setModal('help-modal', false);
    else if (!$('victory-modal').hidden) setModal('victory-modal', false);
    else if (dashOpen) setDash(false);
    return;
  }
  if (e.altKey || e.metaKey) return;
  if (e.ctrlKey) {
    if (k === 'z') { e.preventDefault(); sound.unlock(); undo(); }
    return;
  }
  const actions = {
    h: computeAiHint,
    u: undo,
    r: () => initGame(state.mode),
    d: () => setDash(!dashOpen),
    m: toggleMute,
    n: cycleTime,
    v: () => flyToCamera('overview'),
    b: () => flyToCamera('board'),
    '?': () => setModal('help-modal', $('help-modal').hidden),
    1: () => initGame('classic3'),
    2: () => initGame('advanced4'),
    3: () => initGame('peg5x5')
  };
  const fn = actions[k] || actions[e.key];
  if (fn) {
    sound.unlock();
    fn();
  }
});

/* 計時器：分頁在背景時暫停 */
setInterval(() => {
  if (state.timerStarted && !state.gameWon && !document.hidden) {
    state.seconds++;
    $('hud-timer').textContent = formatTime(state.seconds);
  }
}, 1000);

/* =========================================================================
   15. RWD：畫布尺寸、介面高度、鏡頭適配
   ========================================================================= */
const rootStyle = document.documentElement.style;
function measureUi() {
  const top = Math.ceil($('ui-top').getBoundingClientRect().bottom);
  const bottom = Math.ceil(window.innerHeight - $('ui-bottom').getBoundingClientRect().top);
  rootStyle.setProperty('--top-h', `${top}px`);
  rootStyle.setProperty('--bottom-h', `${bottom}px`);
  if (top === uiInsets.top && bottom === uiInsets.bottom) return;
  uiInsets.top = top;
  uiInsets.bottom = bottom;
  applyViewOffset();
  if (!userMovedCamera) flyToCamera(lastPreset, !camLerpActive);
}

function onResize() {
  const w = container.clientWidth || window.innerWidth;
  const h = container.clientHeight || window.innerHeight;
  camera.aspect = w / h;
  // 直向螢幕稍微加大視角，畫面不會太擁擠
  camera.fov = camera.aspect < 0.8 ? 52 : 45;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h, false);
  applyViewOffset();
  measureUi();
  if (!userMovedCamera) flyToCamera(lastPreset, !camLerpActive);
  if (dashOpen) backdrop.hidden = window.innerWidth > 640;
}
new ResizeObserver(onResize).observe(container);
new ResizeObserver(measureUi).observe($('ui-top'));
new ResizeObserver(measureUi).observe($('ui-bottom'));

/* =========================================================================
   16. 動畫迴圈
   ========================================================================= */
const clock = new THREE.Clock();
let hudTick = 0;
const gaugeEls = {
  rpmVal: $('gauge-rpm-val'), rpmArc: $('gauge-rpm-arc'),
  windVal: $('gauge-wind-val'), windArc: $('gauge-wind-arc'),
  tempVal: $('gauge-temp-val')
};

function animate() {
  const dt = Math.min(clock.getDelta(), 0.05);
  const elapsed = clock.elapsedTime;

  if (camLerpActive) {
    const k = 1 - Math.pow(0.0015, dt); // 與幀率無關的平滑補間
    camera.position.lerp(camGoalPos, k);
    controls.target.lerp(camGoalTarget, k);
    if (camera.position.distanceTo(camGoalPos) < 0.05) camLerpActive = false;
  }
  controls.update();

  // 水車、風車、風向儀
  waterwheel.rotation.z -= dt * 1.4 * state.wheelSpeed;
  if (state.wheelSpeed > 0.2 && Math.random() < 0.15 * state.wheelSpeed) spawnSplash(wheelSplashPos, 0xe0f2fe, 2);
  wmHub.rotation.z -= dt * 2.2 * state.windSpeed;
  weathervane.rotation.y = Math.sin(elapsed * 0.8 * state.windSpeed) * 0.6;

  // 小帆船
  boatBoost = Math.max(0, boatBoost - dt * 1.2);
  boatAngle += dt * (0.18 + boatBoost * 0.6);
  sailboat.position.set(Math.cos(boatAngle) * 8.8, 0.05 + Math.sin(elapsed * 2.5) * 0.05, Math.sin(boatAngle) * 7.8);
  sailboat.rotation.y = -boatAngle;
  sailboat.rotation.z = Math.sin(elapsed * 2.2) * 0.08;

  // 錦鯉、蜻蜓
  koiList.forEach((k) => {
    k.angle += dt * k.speed;
    k.mesh.position.set(Math.cos(k.angle) * k.radius, -0.35, Math.sin(k.angle) * k.radius);
    k.mesh.rotation.y = -k.angle;
  });
  const flap = Math.sin(elapsed * 35) * 0.4;
  dragonflies.forEach((df) => {
    const a = elapsed * 0.7 * state.windSpeed + df.offset;
    df.group.position.set(Math.cos(a) * df.radius, 1.3 + Math.sin(elapsed * 3 + df.offset) * 0.25, Math.sin(a * 1.3) * df.radius);
    df.group.rotation.y = -a;
    df.wL.rotation.z = flap;
    df.wR.rotation.z = -flap;
  });

  // 人物與小動物
  gpFan.rotation.z = Math.sin(elapsed * 3.5) * 0.35;
  if (grandpaBounce > 0) {
    grandpaBounce = Math.max(0, grandpaBounce - dt * 2.5);
    grandpa.position.y = 1.35 + Math.sin(grandpaBounce * Math.PI * 2) * 0.15;
  }
  if (xiaoheJump > 0) {
    xiaoheJump = Math.max(0, xiaoheJump - dt * 2.2);
    xiaohe.position.y = 0.55 + Math.sin(xiaoheJump * Math.PI) * 0.55;
  }
  penguin.rotation.z = Math.sin(elapsed * 2.5) * 0.07;
  if (penguinAnim > 0) {
    penguinAnim = Math.max(0, penguinAnim - dt * 1.5);
    penguin.position.y = 0.95 + Math.abs(Math.sin(penguinAnim * Math.PI * 2)) * 0.35;
    penguin.rotation.y = 0.7 + (1 - penguinAnim) * Math.PI * 2;
  }
  koala.rotation.z = Math.sin(elapsed * 1.8) * 0.05;
  if (koalaAnim > 0) {
    koalaAnim = Math.max(0, koalaAnim - dt * 1.8);
    koala.scale.setScalar(1 + Math.sin(koalaAnim * Math.PI * 3) * 0.1);
  }
  duck.position.y = 0.12 + Math.sin(elapsed * 3) * 0.04;
  if (duckAnim > 0) {
    duckAnim = Math.max(0, duckAnim - dt * 2);
    duck.rotation.y += dt * 10;
  }
  if (rabbitAnim > 0) {
    rabbitAnim = Math.max(0, rabbitAnim - dt * 2.2);
    rabbit.position.y = 0.25 + Math.sin(rabbitAnim * Math.PI) * 0.65;
  }

  // 青蛙跳躍（拋物線 + 擠壓拉伸）
  for (let i = activeJumps.length - 1; i >= 0; i--) {
    const j = activeJumps[i];
    j.t += dt * 2.8;
    if (j.t >= 1) {
      j.mesh.position.copy(j.end);
      j.mesh.scale.set(1, 1, 1);
      spawnRipple(j.end);
      spawnSplash(j.end, 0xbae6fd, 6);
      if (j.targetPad) j.targetPad.userData.bounce = 1;
      if (j.removeAfter) {
        boardGroup.remove(j.mesh);
        j.mesh.userData.highlightRing.material.dispose();
        sound.playSplash();
      }
      activeJumps.splice(i, 1);
    } else {
      j.mesh.position.lerpVectors(j.start, j.end, j.t);
      j.mesh.position.y += Math.sin(j.t * Math.PI) * j.height;
      const s = 1 + Math.sin(j.t * Math.PI) * 0.28;
      j.mesh.scale.set(1 / Math.sqrt(s), s, 1 / Math.sqrt(s));
    }
  }

  padMeshes.forEach((p) => {
    if (p.userData.bounce > 0) {
      p.userData.bounce = Math.max(0, p.userData.bounce - dt * 4);
      p.position.y = p.userData.baseY - Math.sin(p.userData.bounce * Math.PI) * 0.12;
    }
  });

  // 可移動青蛙的呼吸光環 + 懸停 / 選取高亮
  const breathe = 0.18 + Math.sin(elapsed * 3) * 0.1;
  frogMeshes.forEach((f, idx) => {
    if (!f) return;
    const ring = f.userData.highlightRing.material;
    if (idx === hoveredFrogIdx || idx === state.selectedIndex) ring.opacity = 0.95;
    else if (!state.gameWon && MODES[state.mode].kind === 'linear' && targetsFor(state.mode, state.board, idx).length) ring.opacity = breathe;
    else ring.opacity = 0;
  });

  if (state.hint) {
    const p = getPadPosition(state.hint.from);
    hintRing.position.set(p.x, p.y + 0.08, p.z);
    hintRing.material.opacity = 0.55 + Math.sin(elapsed * 8) * 0.4;
    hintRing.scale.setScalar(1 + Math.sin(elapsed * 4) * 0.08);
    const glow = padMeshes[state.hint.to]?.userData.glow.material;
    if (glow) glow.opacity = 0.5 + Math.sin(elapsed * 8 + Math.PI) * 0.35;
  } else {
    hintRing.material.opacity = 0;
  }

  // 水波紋與水花
  for (let i = ripples.length - 1; i >= 0; i--) {
    const r = ripples[i];
    r.age += dt * 1.6;
    r.mesh.scale.setScalar(1 + r.age * 3.5);
    r.mesh.material.opacity = Math.max(0, 0.85 * (1 - r.age));
    if (r.age >= 1) {
      scene.remove(r.mesh);
      r.mesh.material.dispose();
      ripples.splice(i, 1);
    }
  }
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.life -= dt * 1.8;
    p.vy -= dt * 21;
    p.mesh.position.x += p.vx * dt;
    p.mesh.position.y += p.vy * dt;
    p.mesh.position.z += p.vz * dt;
    if (p.life <= 0) {
      scene.remove(p.mesh);
      particles.splice(i, 1);
    }
  }

  // 3D 螢幕與 HUD 儀表（節流）
  if (++hudTick % 4 === 0) {
    updateLedScreen(elapsed);
    updateEcoConsole(elapsed);
    if (dashOpen) {
      const rpm = Math.round(state.wheelSpeed * 18);
      const wind = state.windSpeed * 3.2;
      state.waterTemp = 24.2 + Math.sin(elapsed * 0.05) * 0.6 + (state.timeOfDay === 'night' ? -2 : state.timeOfDay === 'dusk' ? -0.8 : 0);
      gaugeEls.rpmVal.textContent = rpm;
      gaugeEls.rpmArc.setAttribute('stroke-dashoffset', 94.2 * (1 - Math.min(1, rpm / 45)));
      gaugeEls.windVal.textContent = wind.toFixed(1);
      gaugeEls.windArc.setAttribute('stroke-dashoffset', 94.2 * (1 - Math.min(1, wind / 8)));
      gaugeEls.tempVal.textContent = `${state.waterTemp.toFixed(0)}°`;
      sound.energy = Math.max(0.08, sound.energy * 0.88);
      spectrumBars.forEach((bar, i) => {
        bar.style.height = `${Math.min(100, Math.max(12, sound.energy * 85 + Math.sin(elapsed * 8 + i) * 15))}%`;
      });
    }
  }

  renderer.render(scene, camera);
}

/* =========================================================================
   17. 啟動
   ========================================================================= */
// 網址參數 ?mode=peg5x5 優先（PWA 捷徑使用），其次為上次遊玩的模式
const urlMode = new URLSearchParams(location.search).get('mode');
const savedMode = MODES[urlMode] ? urlMode : store.get('mode', 'classic3');
state.mode = MODES[savedMode] ? savedMode : 'classic3';
initGame(state.mode);
applyTimeOfDay(state.timeOfDay);
renderRecords();
onResize();
flyToCamera('overview', true);
renderer.setAnimationLoop(animate);

initPWA({ toast, installButton: $('btn-install') });

// 開發除錯：網址加上 ?debug 可在主控台使用 window.__frog
if (new URLSearchParams(location.search).has('debug')) {
  window.__frog = { state, executeMove, initGame, linearHint, pegHint, flyToCamera };
}

window.__frogReady = true;
requestAnimationFrame(() => $('loader').classList.add('done'));
