// 大螢幕流程：球箱待機 → 加速翻滾 → 切到一顆球滾出亮號 → 號碼牆 → 回到球箱。
import * as THREE from '../vendor/three.module.min.js';
import { RoomEnvironment } from '../vendor/RoomEnvironment.js';
import { createDrum } from './drum.js';
import { createReveal, ROLL_T } from './reveal.js';
import { backdropTexture } from './stage.js';
import { renderBoard, renderBrand } from './board.js';
import { unlockAudio, setSound, rumble, hush, ding } from './audio.js';

const DRAW_MS = 9000, SPIN = 2.5, REVEAL = 3.5, BOARD = 3.0;
const q = new URLSearchParams(location.search);
const STATIC = q.get('static'); // 測試用：drum｜reveal｜board，畫面停在該鏡頭
const $ = id => document.getElementById(id);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
document.body.prepend(renderer.domElement);
const envMap = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
const anisotropy = renderer.capabilities.getMaxAnisotropy();
let drum = createDrum(envMap, anisotropy, q.get('style') || 'A'), style = q.get('style') || 'A';
const reveal = createReveal(envMap, anisotropy);
reveal.scene.background = new THREE.Color(0x05060a);

let game = null, phase = 'idle', tPhase = 0, phaseStart = performance.now(), anim = null, animStart = 0, shownAt = 0, dinged = false;
let W = 1, H = 1;

// 球箱在畫面上可以用的區域：號碼牆面板以外的地方
function drumRect() {
  return W / H >= 1.2 ? { x: 0, y: H * 0.07, w: W * 0.6, h: H * 0.93 } : { x: 0, y: H * 0.09, w: W, h: H * 0.51 };
}
function resize() {
  W = innerWidth; H = innerHeight;
  renderer.setSize(W, H);
  drum.scene.background?.dispose();
  drum.scene.background = backdropTexture(W / H, 226);
  drum.layout(drumRect(), W, H);
}
addEventListener('resize', resize); resize();

// offset：這個階段已經過了幾秒（中途連上的大螢幕從對的地方接著播）
function setPhase(p, offset = 0) {
  phase = p; tPhase = offset; phaseStart = performance.now() - offset * 1000;
  document.body.className = `phase-${p}`;
  window.__phase = p;
}
const remainingOf = s => { const d = new Set(s.drawn), out = []; for (let n = s.min; n <= s.max; n++) if (!d.has(n)) out.push(n); return out; };

// 動畫還沒亮號之前，號碼牆不能先露出那顆
function paint() {
  const hiding = anim !== null && (phase === 'spin' || phase === 'reveal');
  const drawn = hiding ? game.drawn.filter(n => n !== anim) : game.drawn;
  renderBoard({ ...game, drawn }, drawn.at(-1) ?? null);
}

function applyState(s) {
  game = s;
  if ((s.style || 'A') !== style) { // 後台換了造型：整台機器換掉
    drum.dispose(); style = s.style || 'A'; drum = createDrum(envMap, anisotropy, style); resize();
  }
  renderBrand(s); setSound(s.sound);
  // 每顆球用「開球時間」認：撤回、清空後再開的球時間一定不同，斷線回來也認得出是新球（不能只看顆數）
  const at = s.last?.at || 0, serverNow = serverClock();
  const fresh = !STATIC && at && at !== shownAt && serverNow - at < DRAW_MS && clockTrusted();
  shownAt = at;
  if (fresh) {
    // 照伺服器開球的時間決定播到哪裡：重新整理或晚連上的大螢幕不會從頭重播，多台螢幕也會同步
    const elapsed = Math.max(0, (serverNow - at) / 1000);
    anim = s.last.n; animStart = performance.now() - elapsed * 1000;
    reveal.show(anim);
    if (elapsed < SPIN) { drum.setNumbers([...remainingOf(s), anim]); dinged = false; setPhase('spin', elapsed); }
    else {
      drum.setNumbers(remainingOf(s));
      const inReveal = elapsed < SPIN + REVEAL;
      dinged = !inReveal || elapsed - SPIN > ROLL_T * 0.9;
      setPhase(inReveal ? 'reveal' : 'board', elapsed - SPIN - (inReveal ? 0 : REVEAL));
    }
  } else if (anim !== null && !s.drawn.includes(anim)) { // 動畫中被撤回或清空
    anim = null; setPhase('idle');
  }
  if (anim === null) drum.setNumbers(remainingOf(s));
  // 動畫中收到的其他更新（例如別台螢幕連上）不動球箱
  paint();
}

// 伺服器時間：連上時先量一次來回時間對時（可信 10 分鐘），之後再拿最近一分鐘收到的時間戳，
// 取「最不延遲」的那一筆。封包晚到時不會把它當成現在，動畫也不會從頭重播。
let clockSamples = [], probe = null;
function noteServerTime(serverNow) {
  if (!Number.isFinite(serverNow) || serverNow <= 0) return;
  const t = Date.now();
  clockSamples = clockSamples.filter(c => t - c.t < 60000);
  clockSamples.push({ t, d: serverNow - t });
}
async function probeClock() {
  try {
    const t0 = Date.now(), s = await (await fetch('/api/state', { cache: 'no-store', signal: AbortSignal.timeout(3000) })).json(), t1 = Date.now();
    if (t1 - t0 < 2000 && Number.isFinite(s.now)) probe = { t: t1, d: s.now - (t0 + t1) / 2 };
  } catch {}
}
const probeOk = () => Boolean(probe && Date.now() - probe.t < 600000);
// 時間可信＝10 分鐘內量過來回時間。單向的時間戳再多筆也可能一樣延遲，不能算數；不可信時不播動畫，直接亮號碼牆
const clockTrusted = probeOk;
function serverClock() {
  const ds = clockSamples.map(c => c.d);
  if (probeOk()) ds.push(probe.d);
  if (!ds.length) return game?.now || Date.now();
  return Date.now() + Math.max(...ds);
}

// 連線：伺服器每次變動都推完整狀態；斷線後瀏覽器會自動重連並重新拿到狀態
if (STATIC) {
  const n = Number(q.get('n')) || 88;
  applyState({ min: 1, max: 99, drawn: [5, 12, 23, 31, 47, 58, 64, 70, 86, 93, n], title: '年度尾牙賓果', logo: '', sound: false, style, last: null, now: 0 });
  $('start').hidden = true;
  if (STATIC === 'reveal') { anim = n; reveal.show(n); setPhase('reveal'); paint(); }
  if (STATIC === 'board') setPhase('board');
  if (STATIC === 'drum') for (let i = 0; i < 400; i++) drum.step(1 / 120, 1);
} else {
  // 12 秒沒收到心跳就顯示斷線並主動重連；網路一恢復也立刻重連，重連後伺服器會送完整狀態
  let events, lastBeat = Date.now(), screenId = '';
  const connect = () => {
    events?.close();
    events = new EventSource('/api/events?role=screen');
    // 先對完時再處理第一則狀態；之後的訊息照順序排隊
    let ready = probeClock();
    events.onmessage = ev => { lastBeat = Date.now(); $('offline').hidden = true; ready = ready.then(() => { const s = JSON.parse(ev.data); if (s.screenId) screenId = s.screenId; noteServerTime(s.now); applyState(s); }); };
    events.addEventListener('ping', ev => { lastBeat = Date.now(); $('offline').hidden = true; try { noteServerTime(JSON.parse(ev.data).now); } catch {} });
    events.onerror = () => { $('offline').hidden = false; };
    lastBeat = Date.now();
  };
  connect();
  setInterval(() => { if (Date.now() - lastBeat > 12000) { $('offline').hidden = false; connect(); } }, 3000);
  setInterval(() => { if (!probe || Date.now() - probe.t > 300000) probeClock(); }, 30000); // 沒對到時就每 30 秒重量；對到了每 5 分鐘更新，不會過期
  addEventListener('online', connect);
  // 每 5 秒跟後台回報畫面順不順（每秒幾格）；畫面停住（例如視窗被縮小）就不會回報，後台會看到「畫面停住」
  let reported = 0;
  setInterval(() => {
    if (!screenId || !lastFps || performance.now() - reported < 4000 || performance.now() - windowStart > 4000) return;
    reported = performance.now();
    fetch('/api/screen-health', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: screenId, fps: lastFps }) }).catch(() => {});
  }, 1000);
  $('start').onclick = () => {
    unlockAudio();
    document.documentElement.requestFullscreen?.().catch(() => {});
    $('start').hidden = true;
  };
}

// 掉幀時自動降畫質：解析度 → 陰影 → 再降解析度（球數不能動，要跟剩餘號碼對得起來）
let level = 0, frames = 0, windowStart = performance.now(), lastFps = 0;
function watchFps(nowMs) {
  frames++;
  if (nowMs - windowStart < 2000) return;
  const fps = frames * 1000 / (nowMs - windowStart);
  frames = 0; windowStart = nowMs; lastFps = fps;
  if (STATIC || document.hidden || nowMs < 5000 || fps >= 40 || level >= 3) return;
  level++;
  if (level === 1) renderer.setPixelRatio(1);
  if (level === 2) { renderer.shadowMap.enabled = false; reveal.setShadows(false); }
  if (level === 3) renderer.setPixelRatio(0.75);
}

// 每一格都用開球當下的絕對時間決定該在哪個階段：分頁被凍結再回來，會直接跳到該在的地方，不會一段一段補播
function syncPhase(nowMs) {
  const e = (nowMs - animStart) / 1000;
  const want = e < SPIN ? 'spin' : e < SPIN + REVEAL ? 'reveal' : e < SPIN + REVEAL + BOARD ? 'board' : 'idle';
  if (want === phase) return;
  if (phase === 'spin') { drum.remove(anim); hush(); }
  const offset = want === 'reveal' ? e - SPIN : want === 'board' ? e - SPIN - REVEAL : 0;
  if (want !== 'reveal' || offset > ROLL_T) dinged = true;
  if (want === 'idle') anim = null;
  setPhase(want, offset);
  if (want === 'board' || want === 'idle') paint();
}

const clock = new THREE.Clock();
renderer.setAnimationLoop(nowMs => {
  const dt = Math.min(clock.getDelta(), 1 / 30);
  if (!game) return;
  if (!STATIC && anim !== null) syncPhase(nowMs);
  tPhase = (nowMs - phaseStart) / 1000; // 用真實時間計時，電腦再慢也跟得上伺服器
  if (phase === 'reveal') {
    const t = STATIC ? 99 : tPhase;
    reveal.pose(t, clock.elapsedTime); reveal.layout(W, H, t);
    renderer.render(reveal.scene, reveal.camera);
    if (!dinged && t > ROLL_T * 0.9) { dinged = true; ding(); }
  } else {
    const spinning = phase === 'spin';
    drum.step(dt / 2, spinning ? 2.2 : 1); drum.step(dt / 2, spinning ? 2.2 : 1);
    renderer.render(drum.scene, drum.camera);
    if (phase === 'board') hush(); else rumble(spinning ? 1 : 0);
  }
  watchFps(nowMs);
  window.__drumCount = drum.count(); window.__mem = renderer.info.memory;
  window.__ready = true;
});
