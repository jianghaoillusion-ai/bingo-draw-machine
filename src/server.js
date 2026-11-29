// 伺服器：驗證、存檔、廣播。遊戲規則在 game.js。
import http from 'node:http';
import { randomInt, createHash, randomBytes } from 'node:crypto';
import { readFile, mkdir } from 'node:fs/promises';
import { crc32 } from 'node:zlib';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { configure, draw, undo, switchToRandom, remaining, nextScripted, publicView, GameError } from './game.js';
import { openStore } from './store.js';
import { loadConfig } from './config.js';
import { createSso } from './sso.js';
import { SESSION_MS, signSession, readSession, parseCookies, checkPassword, makeLimiter, newState, googleAuthUrl, googleEmail } from './auth.js';

export const DRAW_MS = 9000;
const PUBLIC_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
const PAGES = { '/screen': 'screen.html', '/admin': 'admin.html', '/login': 'login.html' };
const LOGO_RE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
const MAX_BODY = 512 * 1024, MAX_LOGO = 300 * 1024, MAX_STREAMS = 200, MAX_STREAMS_PER_IP = 20, MAX_ADMIN_STREAMS = 20;
const MAX_BUFFER = 1024 * 1024, BEAT_MS = 5000;
const CSP = "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'";

const PASSWORD_USER = '密碼登入';

// Logo 要真的是圖片：檢查檔頭，擋掉副檔名對但內容是亂碼的資料
// 檢查檔頭跟宣稱的格式一致、而且檔案結構完整（PNG 有 IHDR 與 IEND、JPEG 有結尾、WebP 長度對得上）
function realImage(dataUrl) {
  const type = dataUrl.slice(11, dataUrl.indexOf(';'));
  const b = Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64');
  if (b.length < 40) return false;
  try {
    if (type === 'png') return validPng(b);
    if (type === 'jpeg') return validJpeg(b);
    if (type === 'webp') return validWebp(b);
  } catch { /* 讀到檔尾外面＝檔案壞掉 */ }
  return false;
}
// PNG：逐段檢查（每段的 CRC 都要對），第一段是 IHDR、至少一段 IDAT、最後是 IEND
function validPng(b) {
  if (!b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return false;
  let at = 8, first = '', idat = false, last = '';
  while (at < b.length) {
    const len = b.readUInt32BE(at), name = b.subarray(at + 4, at + 8);
    if (at + 12 + len > b.length || crc32(b.subarray(at + 4, at + 8 + len)) !== b.readUInt32BE(at + 8 + len)) return false;
    last = name.toString('latin1'); first ||= last; idat ||= last === 'IDAT';
    at += 12 + len;
  }
  return first === 'IHDR' && idat && last === 'IEND' && b.readUInt32BE(16) > 0 && b.readUInt32BE(20) > 0;
}
// JPEG：逐段走標記，要有影像尺寸段（SOF）與影像資料段（SOS），檔尾是 FFD9
function validJpeg(b) {
  if (b[0] !== 0xff || b[1] !== 0xd8 || b.at(-2) !== 0xff || b.at(-1) !== 0xd9) return false;
  let at = 2, sof = false;
  while (at < b.length) {
    if (b[at] !== 0xff) return false;
    const m = b[at + 1];
    if (m === 0xda) return sof;
    if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) sof = b.readUInt16BE(at + 5) > 0 && b.readUInt16BE(at + 7) > 0;
    at += 2 + b.readUInt16BE(at + 2);
  }
  return false;
}
// WebP：長度要對、第一段是 VP8／VP8L／VP8X 且段長在檔案範圍內
function validWebp(b) {
  return b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP'
    && b.readUInt32LE(4) + 8 === b.length && ['VP8 ', 'VP8L', 'VP8X'].includes(b.subarray(12, 16).toString('latin1'))
    && b.readUInt32LE(16) > 0 && 20 + b.readUInt32LE(16) <= b.length;
}

// 順暢程度：40 格以上順、20～40 有點卡、20 以下很卡（後台燈號用；狀態變了才通知後台）
const bucket = (fps, at) => (!at ? 'none' : fps >= 40 ? 'good' : fps >= 20 ? 'slow' : 'bad');

class HttpError extends Error {
  constructor(status, code, message) { super(message || code); this.status = status; this.code = code; }
}

export function createApp({ config, store, now = Date.now, mono = () => performance.now(), rng = randomInt, fetchImpl = fetch }) {
  let game = store.load();
  const sso = createSso(config, fetchImpl);
  // 開球時間跟著場次一起存檔：伺服器在開球中途重開，鎖定時間與大螢幕接續的位置都還在
  const lastAt = () => game.lastAt || 0;
  // 9 秒鎖用「真正經過的時間」算（mono），伺服器時鐘被往回或往前調都不會讓鎖變長或提早解。
  // 伺服器重開後沒有 mono 紀錄，才改用存檔的開球時間；那個時間若在未來（時鐘被往回調過）就直接解鎖。
  let drawMono = null;
  const lockedUntil = () => {
    if (!game.drawn.length || !lastAt()) return 0;
    if (drawMono !== null) { const left = DRAW_MS - (mono() - drawMono); return left > 0 ? now() + left : 0; }
    const until = lastAt() + DRAW_MS;
    return until > now() + DRAW_MS ? 0 : until;
  };
  // screens：連線 → { id, fps, at }（大螢幕每 5 秒回報一次每秒幾格，給後台的順暢燈用）
  const screens = new Map(), viewers = new Set(), admins = new Map(); // admins：連線 → 當初的請求（每次推送前重新驗權）
  const perIp = new Map();
  const limiter = makeLimiter();

  const logoHash = () => (game.logo ? createHash('sha256').update(game.logo).digest('hex').slice(0, 16) : '');
  const publicState = () => ({
    ...publicView(game),
    logo: game.logo ? `/api/logo?v=${logoHash()}` : '',
    last: game.drawn.length ? { n: game.drawn.at(-1), seq: game.drawn.length, at: lastAt() } : null,
    now: now(),
  });
  // 每台大螢幕都列出來；還沒回報過的用連上的時間算，超過 15 秒沒回報後台就會亮「畫面停住」
  const screenStats = () => [...screens.values()].map(({ fps, at, since }) => ({ fps, at: at || since, ok: Boolean(at) }));
  const adminState = session => ({
    game: { ...game, logo: game.logo ? `/api/logo?v=${logoHash()}` : '' }, next: game.mode === 'scripted' ? nextScripted(game) : null, remainingCount: remaining(game).length,
    screens: screens.size, screenStats: screenStats(), lockedUntil: lockedUntil(), now: now(), me: session.email, isOwner: session.owner, drawMs: DRAW_MS,
  });
  const send = (res, data) => {
    if (res.writableEnded || res.destroyed) return;
    if (res.writableLength > MAX_BUFFER) { res.destroy(); return; } // 收太慢的連線直接切掉，等它自己重連
    res.write(`data: ${JSON.stringify(data)}\n\n`);
  };
  const broadcast = () => {
    const pub = publicState();
    for (const res of [...screens.keys(), ...viewers]) send(res, pub);
    notifyAdmins();
  };
  // 大螢幕連上或斷線只影響後台上的「大螢幕已連線」數字，不必推給所有觀眾
  const notifyAdmins = () => {
    for (const [res, req] of admins) {
      const s = sessionOf(req);
      if (s) send(res, adminState(s)); else { admins.delete(res); res.end(); }
    }
  };
  // 登入過期或被移出名單的人，已經開著的即時連線也要立刻關掉，不能再收到排定清單
  function pruneAdmins() {
    for (const [res, req] of admins) if (!sessionOf(req)) { admins.delete(res); res.end(); }
  }
  // 先存檔成功才算數：存檔失敗就丟錯，記憶體和畫面都不變，不會白白消耗一顆球
  // 開球鎖的起算點（drawMono）跟場次一起生效，再推給大家：其他後台收到的剩餘鎖定時間才會對
  const commit = (next, nextMono = drawMono) => { store.save(next); game = next; drawMono = nextMono; broadcast(); };

  const json = (res, status, body) => {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify(body));
  };
  const redirect = (res, to, cookies = []) => { res.writeHead(302, { location: to, 'set-cookie': cookies, 'cache-control': 'no-store' }); res.end(); };
  const cookie = (name, value, maxAge) => `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${config.secure ? '; Secure' : ''}`;
  const isOwnerEmail = email => config.ownerEmails.includes(email);
  // 用 Google 登入的人每次都重新對名單，被移出名單就立刻失效
  const sessionOf = req => {
    if (config.openAdmin) return { email: '測試模式（免登入）', owner: true };
    const token = parseCookies(req.headers.cookie).bd_session;
    const s = readSession(token, config.sessionSecret, now());
    if (!s || store.isRevoked(token)) return null;
    if (s.sso) return config.ssoEnabled ? { ...s, owner: false } : null; // 白名單由登入中心把關
    if (s.email === PASSWORD_USER) return config.adminPassword ? s : null;
    if (isOwnerEmail(s.email)) return { ...s, owner: true };
    return store.listAllow().includes(s.email) ? { ...s, owner: false } : null;
  };
  const clientKey = req => (config.trustProxy && (req.headers['x-forwarded-for'] || '').split(',')[0].trim()) || req.socket.remoteAddress || '';

  async function body(req) {
    const chunks = []; let size = 0;
    for await (const c of req) { size += c.length; if (size > MAX_BODY) throw new HttpError(413, 'too_large', '資料太大'); chunks.push(c); }
    if (!chunks.length) return {};
    try { const v = JSON.parse(Buffer.concat(chunks).toString()); if (v && typeof v === 'object' && !Array.isArray(v)) return v; } catch { /* 往下丟錯 */ }
    throw new HttpError(400, 'bad_json', '資料格式不正確');
  }

  function sse(req, res, set, value) {
    const ip = clientKey(req);
    const isAdmin = set === admins;
    // 後台有自己的名額，不會被觀眾或大螢幕的連線擠掉
    if (isAdmin ? admins.size >= MAX_ADMIN_STREAMS : (screens.size + viewers.size >= MAX_STREAMS || (perIp.get(ip) || 0) >= MAX_STREAMS_PER_IP)) throw new HttpError(503, 'too_many', '連線數已滿');
    if (!isAdmin) perIp.set(ip, (perIp.get(ip) || 0) + 1);
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-accel-buffering': 'no' });
    res.write('retry: 1500\n\n');
    value === undefined ? set.add(res) : set.set(res, value);
    // 每 5 秒一次心跳：瀏覽器收不到就知道斷線了，會自己重連
    const beat = setInterval(() => { if (!res.writableEnded && !res.destroyed) res.write(`event: ping\ndata: ${isAdmin ? JSON.stringify({ screenStats: screenStats(), now: now() }) : JSON.stringify({ now: now() })}\n\n`); }, BEAT_MS);
    req.on('close', () => {
      clearInterval(beat); set.delete(res);
      if (!isAdmin) { const left = (perIp.get(ip) || 1) - 1; left ? perIp.set(ip, left) : perIp.delete(ip); }
      if (set === screens) notifyAdmins();
    });
  }

  async function staticFile(req, res, rel) {
    const file = normalize(join(PUBLIC_DIR, rel));
    if (!file.startsWith(PUBLIC_DIR + sep) || !TYPES[extname(file)]) throw new HttpError(404, 'not_found'); // sep：Windows 是反斜線，Mac／Linux 是 /
    // 後台頁面不管用什麼路徑繞（//admin.html、a/../admin.html），沒登入都不給
    if (file === join(PUBLIC_DIR, 'admin.html') && !sessionOf(req)) return redirect(res, config.ssoEnabled ? '/sso/start' : '/login');
    let data;
    try { data = await readFile(file); } catch { throw new HttpError(404, 'not_found'); }
    res.writeHead(200, { 'content-type': TYPES[extname(file)], 'cache-control': 'no-cache' });
    res.end(data);
  }

  const adminRoutes = {
    'GET /api/admin/state': (req, res, session) => json(res, 200, adminState(session)),
    'GET /api/admin/events': (req, res, session) => { sse(req, res, admins, req); send(res, adminState(session)); },
    'POST /api/admin/config': async (req, res, session) => {
      const patch = await body(req);
      if (patch.logo && (!LOGO_RE.test(patch.logo) || patch.logo.length > MAX_LOGO * 1.37 || !realImage(patch.logo))) throw new HttpError(400, 'bad_logo', 'Logo 請用 300 KB 以內的 PNG、JPG 或 WebP');
      commit(configure(game, patch));
      json(res, 200, adminState(session));
    },
    'POST /api/admin/draw': async (req, res, session) => {
      const { force } = await body(req);
      if (now() < lockedUntil()) throw new HttpError(409, 'busy', '上一顆還在開，請稍候');
      if (!screens.size && force !== true) throw new HttpError(409, 'no_screen', '大螢幕沒接上');
      const r = draw(game, n => rng(n));
      commit({ ...r.state, lastAt: now() }, mono());
      json(res, 200, { n: r.n, ...adminState(session) });
    },
    'POST /api/admin/undo': (req, res, session) => {
      if (now() < lockedUntil()) throw new HttpError(409, 'busy', '上一顆還在開，請稍候');
      const r = undo(game);
      commit({ ...r.state, lastAt: 0 }, null);
      json(res, 200, { n: r.n, ...adminState(session) });
    },
    'POST /api/admin/switch-random': (req, res, session) => {
      if (now() < lockedUntil()) throw new HttpError(409, 'busy', '上一顆還在開，請稍候');
      commit(switchToRandom(game)); json(res, 200, adminState(session)); },
    'POST /api/admin/reset': async (req, res, session) => {
      if ((await body(req)).confirm !== true) throw new HttpError(400, 'need_confirm', '需要確認才能清空');
      if (now() < lockedUntil()) throw new HttpError(409, 'busy', '上一顆還在開，請稍候');
      store.backup('reset');
      // 清空只清已開出的號碼；範圍、開球方式、排定清單、標題、Logo 都留著，
      // 所以「試開幾顆 → 清空 → 正式開始」排定的順序不會跑掉
      commit({ ...game, drawn: [], lastAt: 0 }, null);
      json(res, 200, adminState(session));
    },
    'GET /api/admin/allow': (req, res, session) => {
      if (!session.owner) throw new HttpError(403, 'forbidden', '只有管理員可以看名單');
      json(res, 200, { owners: config.ownerEmails, allow: store.listAllow() });
    },
    'POST /api/admin/allow': async (req, res, session) => {
      if (!session.owner) throw new HttpError(403, 'forbidden', '只有管理員可以改名單');
      const email = String((await body(req)).email || '').trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) throw new HttpError(400, 'invalid', 'Email 格式不正確');
      store.addAllow(email);
      json(res, 200, { owners: config.ownerEmails, allow: store.listAllow() });
    },
    'DELETE /api/admin/allow': async (req, res, session) => {
      if (!session.owner) throw new HttpError(403, 'forbidden', '只有管理員可以改名單');
      store.removeAllow(String((await body(req)).email || ''));
      pruneAdmins();
      json(res, 200, { owners: config.ownerEmails, allow: store.listAllow() });
    },
  };

  async function handle(req, res) {
    if (!URL.canParse(req.url, 'http://x')) throw new HttpError(400, 'bad_request');
    const url = new URL(req.url, 'http://x');
    const path = url.pathname, key = `${req.method} ${path}`;
    res.setHeader('content-security-policy', CSP);
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('referrer-policy', 'same-origin');
    if (config.secure) res.setHeader('strict-transport-security', 'max-age=31536000');

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      // 有設正式網址就整個比對（含 https），沒設才比主機名稱；另外只收 JSON，擋掉別的網站用表單偷送
      const origin = req.headers.origin;
      const okOrigin = !origin || (URL.canParse(origin) && (config.publicUrl ? new URL(origin).origin === new URL(config.publicUrl).origin : new URL(origin).host === req.headers.host));
      if (!okOrigin) throw new HttpError(403, 'bad_origin', '來源不正確');
      if (!String(req.headers['content-type'] || '').startsWith('application/json')) throw new HttpError(415, 'bad_type', '資料格式不正確');
    }

    if (key === 'GET /api/health') return json(res, 200, { ok: true });
    if (key === 'GET /api/state') return json(res, 200, publicState());
    if (key === 'GET /api/events') {
      if (url.searchParams.get('role') !== 'screen') { sse(req, res, viewers); send(res, publicState()); return; }
      const id = randomBytes(12).toString('hex');
      sse(req, res, screens, { id, fps: 0, at: 0, since: now() });
      send(res, { ...publicState(), screenId: id });
      notifyAdmins();
      return;
    }
    // 大螢幕回報每秒幾格。只收目前連線中的大螢幕（要拿得出伺服器發給它的編號）
    if (key === 'POST /api/screen-health') {
      const { id, fps } = await body(req);
      const stat = [...screens.values()].find(s => s.id === id);
      if (!stat || typeof fps !== 'number' || !(fps >= 0 && fps <= 1000)) throw new HttpError(400, 'invalid');
      if (now() - stat.at >= 2000) {
        const before = bucket(stat.fps, stat.at);
        stat.fps = Math.round(fps); stat.at = now();
        if (bucket(stat.fps, stat.at) !== before) notifyAdmins();
      }
      return json(res, 200, { ok: true });
    }
    if (key === 'GET /api/logo') {
      if (!game.logo) throw new HttpError(404, 'not_found');
      const [head, data] = game.logo.split(',');
      res.writeHead(200, { 'content-type': head.slice(5, head.indexOf(';')), 'cache-control': 'public, max-age=31536000, immutable' });
      return res.end(Buffer.from(data, 'base64'));
    }
    if (key === 'GET /api/login-options') return json(res, 200, { google: config.googleEnabled, password: Boolean(config.adminPassword), sso: config.ssoEnabled });

    if (key === 'POST /auth/password') {
      const who = clientKey(req);
      limiter.prune(now());
      if (limiter.blocked(who, now())) throw new HttpError(429, 'locked', '嘗試太多次，請 15 分鐘後再試');
      if (!checkPassword((await body(req)).password, config.adminPassword)) { limiter.fail(who, now()); throw new HttpError(401, 'wrong', '密碼不正確'); }
      limiter.ok(who);
      res.setHeader('set-cookie', cookie('bd_session', signSession({ email: PASSWORD_USER, owner: true }, config.sessionSecret, now()), SESSION_MS / 1000));
      return json(res, 200, { ok: true });
    }
    if (key === 'POST /auth/logout') {
      // 只有真的有效的登入憑證才記進作廢名單，亂送的不寫，避免被灌爆
      const token = parseCookies(req.headers.cookie).bd_session || '';
      if (readSession(token, config.sessionSecret, now())) { store.revoke(token, now() + SESSION_MS + 3600 * 1000, now()); pruneAdmins(); }
      res.setHeader('set-cookie', cookie('bd_session', '', 0));
      return json(res, 200, { ok: true });
    }
    // 登入中心：帶一組一次性的 state，回來時要跟這台瀏覽器的 cookie 對得上，別人塞過來的授權碼不收
    if (key === 'GET /sso/start') {
      if (!config.ssoEnabled) throw new HttpError(404, 'not_found');
      const state = newState();
      return redirect(res, sso.startUrl(state), [cookie('bd_sso', state, 600)]);
    }
    if (key === 'GET /sso/callback') {
      if (!config.ssoEnabled) throw new HttpError(404, 'not_found');
      const clear = cookie('bd_sso', '', 0), state = parseCookies(req.headers.cookie).bd_sso;
      if (!state || state !== url.searchParams.get('state')) return redirect(res, '/login?e=state', [clear]);
      const r = await sso.exchange(url.searchParams.get('code') || '');
      if (!r.user) return redirect(res, `/login?e=${r.error}`, [clear]);
      return redirect(res, '/admin', [clear, cookie('bd_session', signSession({ email: r.user, owner: false, sso: true }, config.sessionSecret, now()), SESSION_MS / 1000)]);
    }
    if (key === 'GET /auth/google') {
      if (!config.googleEnabled) throw new HttpError(404, 'not_found');
      const state = newState();
      return redirect(res, googleAuthUrl(config, state), [cookie('bd_oauth', state, 600)]);
    }
    if (key === 'GET /auth/google/callback') {
      if (!config.googleEnabled) throw new HttpError(404, 'not_found');
      const state = parseCookies(req.headers.cookie).bd_oauth;
      if (!state || state !== url.searchParams.get('state')) return redirect(res, '/login?e=state');
      const email = await googleEmail(config, url.searchParams.get('code') || '', fetchImpl);
      if (!email || !(isOwnerEmail(email) || store.listAllow().includes(email))) return redirect(res, '/login?e=denied', [cookie('bd_oauth', '', 0)]);
      return redirect(res, '/admin', [cookie('bd_oauth', '', 0), cookie('bd_session', signSession({ email, owner: isOwnerEmail(email) }, config.sessionSecret, now()), SESSION_MS / 1000)]);
    }

    if (path.startsWith('/api/admin/')) {
      const session = sessionOf(req);
      if (!session) throw new HttpError(401, 'unauthorized', '請先登入');
      const route = adminRoutes[key];
      if (!route) throw new HttpError(404, 'not_found');
      return route(req, res, session);
    }

    if (req.method !== 'GET') throw new HttpError(404, 'not_found');
    if (path === '/') return redirect(res, '/screen');
    if ((path === '/admin' || path === '/admin.html') && !sessionOf(req)) return redirect(res, config.ssoEnabled ? '/sso/start' : '/login');
    return staticFile(req, res, PAGES[path] || path.slice(1));
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch(err => {
      if (res.headersSent) return res.end();
      if (err instanceof GameError) return json(res, ['locked', 'conflict'].includes(err.code) ? 409 : 400, { error: err.code, message: err.message });
      if (err instanceof HttpError) return json(res, err.status, { error: err.code, message: err.message });
      console.error(err);
      json(res, 500, { error: 'server', message: '伺服器發生錯誤' });
    });
  });

  return {
    server,
    close: () => new Promise(done => {
      for (const res of [...screens.keys(), ...viewers, ...admins.keys()]) res.end();
      server.close(() => done());
      server.closeAllConnections();
    }),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const config = loadConfig();
  await mkdir(dirname(resolve(config.dbPath)), { recursive: true });
  const store = openStore(config.dbPath);
  const app = createApp({ config, store });
  app.server.listen(config.port, config.host, () => console.log(`bingo-draw http://${config.host}:${config.port}`));
  for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, async () => { await app.close(); store.close(); process.exit(0); });
}
