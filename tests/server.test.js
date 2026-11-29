import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp, DRAW_MS } from '../src/server.js';
import { openStore } from '../src/store.js';
import { loadConfig } from '../src/config.js';

const SECRET = 'test-secret-0123456789-0123456789-01';

async function boot(t, env = {}, opts = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'bingo-srv-'));
  const store = openStore(join(dir, 't.db'));
  const clock = { t: 1_000_000 };
  const config = loadConfig({ ADMIN_PASSWORD: 'test-password-1', SESSION_SECRET: SECRET, ...env });
  const app = createApp({ config, store, now: () => clock.t, mono: opts.mono || (() => clock.t), rng: () => 0, fetchImpl: opts.fetchImpl });
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  t.after(async () => { await app.close(); store.close(); rmSync(dir, { recursive: true }); });
  let cookie = '';
  const call = async (method, path, body, withCookie = true) => {
    const res = await fetch(base + path, {
      method, redirect: 'manual',
      headers: { 'content-type': 'application/json', ...(withCookie && cookie ? { cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let data = null; try { data = JSON.parse(text); } catch { /* 不是 JSON */ }
    return { status: res.status, data, headers: res.headers };
  };
  const login = async () => {
    const r = await call('POST', '/auth/password', { password: 'test-password-1' });
    cookie = r.headers.get('set-cookie').split(';')[0];
  };
  // 開一條 SSE，回傳讀下一筆資料的函式
  const stream = async path => {
    const ctl = new AbortController();
    const res = await fetch(base + path, { signal: ctl.signal, headers: cookie ? { cookie } : {} });
    const reader = res.body.getReader(); let buf = '';
    const next = async () => {
      for (;;) {
        const m = buf.match(/data: (.*)\n\n/);
        if (m) { buf = buf.slice(m.index + m[0].length); return JSON.parse(m[1]); }
        const { value, done } = await reader.read();
        if (done) throw new Error('stream closed');
        buf += new TextDecoder().decode(value);
      }
    };
    return { next, close: () => ctl.abort() };
  };
  return { call, login, stream, clock, store, base, config };
}

test('未登入不能用後台；公開狀態不洩漏模式與清單', async t => {
  const { call, login } = await boot(t);
  assert.equal((await call('GET', '/api/admin/state')).status, 401);
  assert.equal((await call('POST', '/api/admin/draw', { force: true })).status, 401);
  assert.equal((await call('GET', '/admin')).status, 302);
  assert.equal((await call('POST', '/auth/password', { password: 'nope' })).status, 401);
  await login();
  await call('POST', '/api/admin/config', { mode: 'scripted', queue: '7 3' });
  const pub = (await call('GET', '/api/state', undefined, false)).data;
  assert.equal('mode' in pub, false);
  assert.equal('queue' in pub, false);
  assert.equal(JSON.stringify(pub).includes('scripted'), false);
});

test('排定出球、沒接大螢幕要確認、連按只出一顆、撤回、清空', async t => {
  const { call, login, clock, store } = await boot(t);
  await login();
  assert.equal((await call('POST', '/api/admin/config', { mode: 'scripted', queue: '7 3' })).status, 200);
  let r = await call('POST', '/api/admin/draw', {});
  assert.deepEqual([r.status, r.data.error], [409, 'no_screen']);
  r = await call('POST', '/api/admin/draw', { force: true });
  assert.deepEqual([r.status, r.data.n, r.data.next], [200, 7, 3]);
  r = await call('POST', '/api/admin/draw', { force: true });
  assert.deepEqual([r.status, r.data.error], [409, 'busy']);
  assert.equal((await call('POST', '/api/admin/undo')).status, 409);
  clock.t += DRAW_MS;
  r = await call('POST', '/api/admin/draw', { force: true });
  assert.equal(r.data.n, 3);
  clock.t += DRAW_MS;
  r = await call('POST', '/api/admin/draw', { force: true });
  assert.deepEqual([r.status, r.data.error], [400, 'queue_done']);
  assert.equal((await call('POST', '/api/admin/config', { title: 'x' })).status, 409);
  r = await call('POST', '/api/admin/undo');
  assert.deepEqual([r.data.n, r.data.game.drawn, r.data.next], [3, [7], 3]);
  assert.equal((await call('POST', '/api/admin/switch-random')).data.game.mode, 'random');
  assert.equal((await call('POST', '/api/admin/reset', {})).status, 400);
  r = await call('POST', '/api/admin/reset', { confirm: true });
  assert.deepEqual([r.data.game.drawn, r.data.game.queue, r.data.game.mode], [[], [7, 3], 'random']);
  assert.equal(store.backupCount(), 1);
});

test('投影頁連線：計數、開球後收到新狀態', async t => {
  const { call, login, stream } = await boot(t);
  await login();
  const screen = await stream('/api/events?role=screen');
  assert.deepEqual((await screen.next()).drawn, []);
  assert.equal((await call('GET', '/api/admin/state')).data.screens, 1);
  const r = await call('POST', '/api/admin/draw', {});
  assert.equal(r.status, 200);
  let s; do { s = await screen.next(); } while (!s.last);
  assert.deepEqual([s.last.n, s.last.seq, s.now - s.last.at], [1, 1, 0]);
  screen.close();
});

test('標題原樣保存、Logo 只收圖片', async t => {
  const { call, login } = await boot(t);
  await login();
  const r = await call('POST', '/api/admin/config', { title: '<script>alert(1)</script>' });
  assert.equal(r.data.game.title, '<script>alert(1)</script>');
  assert.equal((await call('POST', '/api/admin/config', { logo: 'data:text/html;base64,PHNjcmlwdD4=' })).status, 400);
  assert.equal((await call('POST', '/api/admin/config', { logo: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==' })).status, 200);
  // 只有檔頭、內容是假的圖片也要擋
  assert.equal((await call('POST', '/api/admin/config', { logo: 'data:image/png;base64,AAAA' })).status, 400);
  assert.equal((await call('POST', '/api/admin/config', { logo: 'data:image/png;base64,' + 'A'.repeat(450000) })).status, 400);
  assert.equal((await call('POST', '/api/admin/config', { queue: '1 1 200 x', mode: 'scripted' })).status, 400);
});

test('名單只有管理員能改；跨站請求被擋；密碼錯 5 次鎖住', async t => {
  const { call, login, base } = await boot(t);
  await login();
  assert.deepEqual((await call('POST', '/api/admin/allow', { email: 'Amy@Example.com' })).data.allow, ['amy@example.com']);
  assert.equal((await call('POST', '/api/admin/allow', { email: 'nope' })).status, 400);
  assert.deepEqual((await call('DELETE', '/api/admin/allow', { email: 'amy@example.com' })).data.allow, []);
  const cross = await fetch(base + '/api/admin/reset', { method: 'POST', headers: { origin: 'https://evil.example' }, body: '{"confirm":true}' });
  assert.equal(cross.status, 403);
  for (let i = 0; i < 5; i++) await call('POST', '/auth/password', { password: 'bad' }, false);
  assert.equal((await call('POST', '/auth/password', { password: 'test-password-1' }, false)).status, 429);
});

test('靜態檔不能跳出 public；正式環境缺密鑰拒絕啟動', async t => {
  const { call } = await boot(t);
  assert.equal((await call('GET', '/..%2fsrc/server.js')).status, 404);
  assert.equal((await call('GET', '/%2e%2e/package.json')).status, 404);
  assert.throws(() => loadConfig({ NODE_ENV: 'production' }));
  assert.throws(() => loadConfig({ NODE_ENV: 'production', SESSION_SECRET: 'x'.repeat(32), ADMIN_PASSWORD: 'long-enough-pw', OPEN_ADMIN: '1' }), /OPEN_ADMIN/);
  assert.throws(() => loadConfig({ NODE_ENV: 'production', SESSION_SECRET: 'x'.repeat(32) }));
  assert.ok(loadConfig({ NODE_ENV: 'production', SESSION_SECRET: 'x'.repeat(32), ADMIN_PASSWORD: 'long-enough-pw' }));
});

test('本機測試模式：OPEN_ADMIN 後台免登入', async t => {
  // 沒標成開發環境就開免登入：直接拒絕啟動
  assert.throws(() => loadConfig({ OPEN_ADMIN: '1' }), /development/);
  const { call } = await boot(t, { OPEN_ADMIN: '1', NODE_ENV: 'development' });
  const r = await call('GET', '/api/admin/state', undefined, false);
  assert.deepEqual([r.status, r.data.isOwner], [200, true]);
  assert.equal((await call('GET', '/admin', undefined, false)).status, 200);
});

test('壞掉的 cookie、Origin 不會讓伺服器出錯', async t => {
  const { base } = await boot(t);
  assert.equal((await fetch(base + '/api/admin/state', { headers: { cookie: 'bd_session=%E0%A4%A' } })).status, 401);
  assert.equal((await fetch(base + '/api/admin/reset', { method: 'POST', headers: { origin: 'not a url' }, body: '{}' })).status, 403);
});

test('試開後清空：排定清單與模式都留著，從第一顆重新開始', async t => {
  const { call, login, clock } = await boot(t);
  await login();
  await call('POST', '/api/admin/config', { mode: 'scripted', queue: '7 3 9', title: '尾牙' });
  await call('POST', '/api/admin/draw', { force: true });
  assert.equal((await call('POST', '/api/admin/reset', { confirm: true })).status, 409, '開球中不准清空');
  clock.t += DRAW_MS;
  const r = await call('POST', '/api/admin/reset', { confirm: true });
  assert.deepEqual([r.data.game.mode, r.data.game.queue, r.data.game.drawn, r.data.next, r.data.game.title], ['scripted', [7, 3, 9], [], 7, '尾牙']);
  assert.equal((await call('POST', '/api/admin/draw', { force: true })).data.n, 7);
});

test('兩個後台同步：一邊開球，另一邊的即時連線收到', async t => {
  const { call, login, stream } = await boot(t);
  await login();
  const a = await stream('/api/admin/events'), b = await stream('/api/admin/events');
  assert.deepEqual((await a.next()).game.drawn, []);
  assert.deepEqual((await b.next()).game.drawn, []);
  const screen = await stream('/api/events?role=screen');
  let s; do { s = await a.next(); } while (s.screens !== 1); // 大螢幕接上，後台即時看到
  await call('POST', '/api/admin/draw', {});
  do { s = await b.next(); } while (!s.game.drawn.length);
  assert.deepEqual([s.game.drawn, s.screens], [[1], 1]);
  a.close(); b.close(); screen.close();
});

test('被移出名單的人立刻失效；一般成員看不到名單', async t => {
  const { signSession } = await import('../src/auth.js');
  const { call, base, store, clock } = await boot(t, { OWNER_EMAILS: 'boss@example.com' });
  store.addAllow('amy@example.com');
  const cookieFor = email => 'bd_session=' + encodeURIComponent(signSession({ email, owner: false }, SECRET, clock.t));
  const get = (path, email) => fetch(base + path, { headers: { cookie: cookieFor(email) } });
  assert.equal((await get('/api/admin/state', 'amy@example.com')).status, 200);
  assert.equal((await get('/api/admin/allow', 'amy@example.com')).status, 403);
  assert.equal((await (await get('/api/admin/state', 'boss@example.com')).json()).isOwner, true);
  store.removeAllow('amy@example.com');
  assert.equal((await get('/api/admin/state', 'amy@example.com')).status, 401);
  assert.equal((await get('/api/admin/state', 'stranger@example.com')).status, 401);
});

test('同一來源的即時連線有上限', async t => {
  const { stream, base } = await boot(t);
  const open = [];
  for (let i = 0; i < 20; i++) open.push(await stream('/api/events'));
  assert.equal((await fetch(base + '/api/events')).status, 503);
  open.forEach(s => s.close());
});

test('已開著的後台即時連線：移出名單後立刻被關掉，收不到之後的排定清單', async t => {
  const { signSession } = await import('../src/auth.js');
  const { call, login, base, store, clock } = await boot(t, { OWNER_EMAILS: 'boss@example.com' });
  store.addAllow('amy@example.com');
  const amy = 'bd_session=' + encodeURIComponent(signSession({ email: 'amy@example.com', owner: false }, SECRET, clock.t));
  const res = await fetch(base + '/api/admin/events', { headers: { cookie: amy } });
  const reader = res.body.getReader();
  let seen = '';
  const pump = (async () => { for (;;) { const { value, done } = await reader.read(); if (done) return; seen += new TextDecoder().decode(value); } })();
  await login();
  assert.equal((await call('DELETE', '/api/admin/allow', { email: 'amy@example.com' })).status, 200);
  await call('POST', '/api/admin/config', { mode: 'scripted', queue: '42 17' });
  await pump; // 連線被伺服器關掉才會結束
  assert.equal(seen.includes('42'), false, '撤權後不能再收到排定清單');
});

test('登入過期後，已開著的後台即時連線在下一次推送時被關掉', async t => {
  const { call, login, stream, clock } = await boot(t);
  await login();
  const s = await stream('/api/admin/events');
  await s.next();
  clock.t += 49 * 60 * 60 * 1000;
  await login(); // 另一個新登入去改設定
  await call('POST', '/api/admin/config', { title: '新標題' });
  await assert.rejects(async () => { for (;;) { const v = await s.next(); assert.notEqual(v.game.title, '新標題'); } }, /stream closed/);
});

test('伺服器在開球中途重開，鎖定時間還在，不能馬上再開一顆', async t => {
  const { call, login, clock, store, config } = await boot(t);
  await login();
  await call('POST', '/api/admin/draw', { force: true });
  const app2 = createApp({ config, store, now: () => clock.t + 1000, rng: () => 0 });
  await new Promise(r => app2.server.listen(0, '127.0.0.1', r));
  t.after(() => app2.close());
  const base2 = `http://127.0.0.1:${app2.server.address().port}`;
  const pub = await (await fetch(base2 + '/api/state')).json();
  assert.equal(pub.last.at, 1_000_000);
  const pw = await fetch(base2 + '/auth/password', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"password":"test-password-1"}' });
  const cookie = pw.headers.get('set-cookie').split(';')[0];
  const again = await fetch(base2 + '/api/admin/draw', { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: '{"force":true}' });
  assert.equal(again.status, 409);
});

test('兩個後台同時改設定：舊版本存檔會被擋下', async t => {
  const { call, login } = await boot(t);
  await login();
  const rev = (await call('GET', '/api/admin/state')).data.game.rev || 0;
  assert.equal((await call('POST', '/api/admin/config', { title: 'A 台', rev })).status, 200);
  const stale = await call('POST', '/api/admin/config', { title: 'B 台', rev });
  assert.equal(stale.status, 409);
  assert.equal(stale.data.error, 'conflict');
  assert.equal((await call('GET', '/api/admin/state')).data.game.title, 'A 台');
});

test('只收 JSON；有設正式網址時，來源要整個相符（含 https）', async t => {
  const { base, login, call } = await boot(t, { PUBLIC_URL: 'https://lotto.example.com' });
  await login();
  const post = headers => fetch(base + '/api/admin/reset', { method: 'POST', headers, body: '{"confirm":true}' });
  assert.equal((await post({ 'content-type': 'text/plain' })).status, 415);
  assert.equal((await post({ 'content-type': 'application/json', origin: 'http://lotto.example.com' })).status, 403);
  assert.equal((await call('GET', '/api/health')).status, 200);
});

test('沒設 TRUST_PROXY 時，換 X-Forwarded-For 也繞不過密碼鎖', async t => {
  const { base } = await boot(t);
  const tryPw = (ip, pw) => fetch(base + '/auth/password', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip }, body: JSON.stringify({ password: pw }) });
  for (let i = 0; i < 5; i++) await tryPw('10.0.0.' + i, 'wrong-password');
  assert.equal((await tryPw('10.9.9.9', 'test-password-1')).status, 429);
});

test('沒設 SESSION_SECRET 時每次開機隨機產生，不是固定值', () => {
  const a = loadConfig({}), b = loadConfig({});
  assert.notEqual(a.sessionSecret, b.sessionSecret);
  assert.ok(a.sessionSecret.length >= 32);
});

test('登入中心：要帶同一台瀏覽器的 state；白名單內換得到才進後台；失敗停在登入頁', async t => {
  const fake = async (url, init) => {
    const { code, game, clientSecret } = JSON.parse(init.body);
    if (!url.endsWith('/api/sso/token') || game !== 'lotto' || clientSecret !== 'cs-123') return new Response('{}', { status: 401 });
    if (code === 'boom') return new Response('{}', { status: 502 });
    return code === 'good' ? Response.json({ game: 'lotto', user: { username: 'winny', displayName: 'Winny', role: 'host' } }) : new Response('{}', { status: 401 });
  };
  const { base } = await boot(t, { ADMIN_PASSWORD: '', AUTH_CENTER_URL: 'https://auth.example.com/', SSO_GAME_SLUG: 'lotto', SSO_CLIENT_SECRET: 'cs-123' }, { fetchImpl: fake });
  const get = (path, cookie) => fetch(base + path, { redirect: 'manual', headers: cookie ? { cookie } : {} });
  assert.equal((await get('/admin')).headers.get('location'), '/sso/start');
  // 用原始路徑送（不讓 fetch 先整理掉 ..），模擬繞路開後台頁
  const raw = path => new Promise(r => http.get(base + '/', { path }, res => { res.resume(); r(res); }));
  for (const path of ['/x/..//admin.html', '/a/b/../..//admin.html', '/screen/../admin.html']) assert.equal((await raw(path)).statusCode, 302, path);
  assert.equal((await get('/login')).status, 200, '登入頁不自動轉走，失敗訊息才看得到');
  const start = await get('/sso/start');
  const state = new URL(start.headers.get('location')).searchParams.get('state');
  assert.match(start.headers.get('location'), /^https:\/\/auth\.example\.com\/sso\/start\?game=lotto&state=/);
  const jar = start.headers.get('set-cookie').split(';')[0];
  assert.equal((await get(`/sso/callback?code=good&state=${state}`)).headers.get('location'), '/login?e=state', '沒有 state cookie 不收');
  assert.equal((await get(`/sso/callback?code=good&state=other`, jar)).headers.get('location'), '/login?e=state');
  assert.equal((await get(`/sso/callback?code=bad&state=${state}`, jar)).headers.get('location'), '/login?e=denied');
  assert.equal((await get(`/sso/callback?code=boom&state=${state}`, jar)).headers.get('location'), '/login?e=down');
  const ok = await get(`/sso/callback?code=good&state=${state}`, jar);
  assert.equal(ok.headers.get('location'), '/admin');
  assert.equal(ok.headers.get('cache-control'), 'no-store');
  const cookie = ok.headers.getSetCookie().find(c => c.startsWith('bd_session=')).split(';')[0];
  const st = await fetch(base + '/api/admin/state', { headers: { cookie } });
  const body = await st.json();
  assert.equal(body.me, 'Winny');
  assert.equal(body.isOwner, false);
  assert.equal((await fetch(base + '/api/admin/allow', { headers: { cookie } })).status, 403);
});

test('未登入不能直接開 /admin.html；登出後舊的登入憑證失效', async t => {
  const { call, login, base } = await boot(t);
  assert.equal((await fetch(base + '/admin.html', { redirect: 'manual' })).status, 302);
  await login();
  assert.equal((await call('GET', '/api/admin/state')).status, 200);
  await call('POST', '/auth/logout', {});
  assert.equal((await call('GET', '/api/admin/state')).status, 401);
});

test('Logo 用獨立網址提供，推播內容不再夾帶整張圖', async t => {
  const { call, login, base } = await boot(t);
  await login();
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  await call('POST', '/api/admin/config', { logo: 'data:image/png;base64,' + png });
  const pub = await (await fetch(base + '/api/state')).json();
  assert.match(pub.logo, /^\/api\/logo\?v=[0-9a-f]{16}$/);
  const img = await fetch(base + pub.logo);
  assert.equal(img.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await img.arrayBuffer()), Buffer.from(png, 'base64'));
});

test('開球鎖定中不能改隨機；陣列格式的資料被擋', async t => {
  const { call, login } = await boot(t);
  await login();
  await call('POST', '/api/admin/config', { mode: 'scripted', queue: '5' });
  await call('POST', '/api/admin/draw', { force: true });
  assert.equal((await call('POST', '/api/admin/switch-random', {})).status, 409);
  assert.equal((await call('POST', '/api/admin/config', [])).status, 400);
});

test('存檔失敗：不消耗球、狀態不變', async t => {
  const { call, login, store } = await boot(t);
  await login();
  const save = store.save;
  store.save = () => { throw new Error('disk full'); };
  assert.equal((await call('POST', '/api/admin/draw', { force: true })).status, 500);
  store.save = save;
  assert.deepEqual((await call('GET', '/api/admin/state')).data.game.drawn, []);
});

test('後台即時連線有自己的名額，不會被大螢幕連線擠掉', async t => {
  const { stream, login, base } = await boot(t);
  const open = [];
  for (let i = 0; i < 20; i++) open.push(await stream('/api/events?role=screen'));
  assert.equal((await fetch(base + '/api/events')).status, 503);
  await login();
  const admin = await stream('/api/admin/events');
  assert.ok((await admin.next()).game);
  admin.close(); open.forEach(s => s.close());
});

test('大螢幕回報順暢度：只收連線中的大螢幕，後台拿得到', async t => {
  const { stream, login, base, call, clock } = await boot(t);
  const screen = await stream('/api/events?role=screen');
  const { screenId } = await screen.next();
  assert.match(screenId, /^[0-9a-f]{24}$/);
  const post = body => fetch(base + '/api/screen-health', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal((await post({ id: 'fake', fps: 60 })).status, 400);
  assert.equal((await post({ id: screenId, fps: 'x' })).status, 400);
  assert.equal((await post({ id: screenId, fps: 12.4 })).status, 200);
  await login();
  assert.deepEqual((await call('GET', '/api/admin/state')).data.screenStats, [{ fps: 12, at: clock.t, ok: true }]);
  screen.close();
});

test('登出只作廢真的登入憑證；亂送的不寫進資料庫', async t => {
  const { base, store } = await boot(t);
  for (let i = 0; i < 5; i++) await fetch(base + '/auth/logout', { method: 'POST', headers: { 'content-type': 'application/json', cookie: `bd_session=fake${i}.sig` } });
  assert.equal(store.isRevoked('fake0.sig'), false);
});

test('Logo 檔頭要跟格式一致、結構完整；後台拿到的也是網址', async t => {
  const { call, login } = await boot(t);
  await login();
  const pngHeadOnly = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]).toString('base64');
  assert.equal((await call('POST', '/api/admin/config', { logo: 'data:image/png;base64,' + pngHeadOnly })).status, 400);
  const jpgAsPng = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(40), Buffer.from([0xff, 0xd9])]).toString('base64');
  assert.equal((await call('POST', '/api/admin/config', { logo: 'data:image/png;base64,' + jpgAsPng })).status, 400);
  assert.equal((await call('POST', '/api/admin/config', { logo: 'data:image/jpeg;base64,' + jpgAsPng })).status, 400, '只有頭尾、沒有內容的 JPEG 也要擋');
  // 只有檔頭、IHDR、IEND 標記，但段落與 CRC 都不對的假 PNG
  const fake = Buffer.alloc(40); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(fake); fake.write('IHDR', 12, 'latin1'); fake.writeUInt32BE(1, 16); fake.writeUInt32BE(1, 20); fake.write('IEND', 32, 'latin1');
  assert.equal((await call('POST', '/api/admin/config', { logo: 'data:image/png;base64,' + fake.toString('base64') })).status, 400);
  assert.equal((await call('POST', '/api/admin/config', { logo: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==' })).status, 200);
  assert.match((await call('GET', '/api/admin/state')).data.game.logo, /^\/api\/logo\?v=/);
});

test('隨機模式改小範圍：舊排定清單不擋存檔', async t => {
  const { call, login } = await boot(t);
  await login();
  await call('POST', '/api/admin/config', { mode: 'scripted', queue: '88 95 10' });
  const r = await call('POST', '/api/admin/config', { mode: 'random', min: 1, max: 50, queue: '88 95 10' });
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.game.queue, [10]);
  assert.equal((await call('POST', '/api/admin/config', { mode: 'scripted', queue: '88' })).status, 400);
});

test('登入一次可以用 48 小時', async t => {
  const { call, login, clock } = await boot(t);
  await login();
  clock.t += 48 * 3600 * 1000 - 1000;
  assert.equal((await call('GET', '/api/admin/state')).status, 200);
  clock.t += 2000;
  assert.equal((await call('GET', '/api/admin/state')).status, 401);
});

test('大螢幕連上但從沒回報：也列出來，後台超過 15 秒會亮「畫面停住」', async t => {
  const { stream, login, call, clock } = await boot(t);
  const screen = await stream('/api/events?role=screen');
  await screen.next();
  await login();
  assert.deepEqual((await call('GET', '/api/admin/state')).data.screenStats, [{ fps: 0, at: clock.t, ok: false }]);
  screen.close();
});

test('伺服器時鐘被往回調一小時：鎖仍只有 9 秒；往前跳也不會提早解鎖', async t => {
  const m = { t: 0 };
  const { call, login, clock } = await boot(t, {}, { mono: () => m.t });
  clock.t = Date.UTC(2026, 10, 28);
  await login();
  { const r0 = await call('POST', '/api/admin/draw', { force: true }); assert.equal(r0.status, 200, JSON.stringify(r0.data)); }
  clock.t -= 60 * 60 * 1000;
  assert.equal((await call('POST', '/api/admin/draw', { force: true })).data.error, 'busy');
  m.t += DRAW_MS;
  { const r1 = await call('POST', '/api/admin/draw', { force: true }); assert.equal(r1.status, 200, JSON.stringify(r1.data)); }
  clock.t += 2 * 60 * 60 * 1000; // 時鐘往前跳，實際只過 1 秒
  m.t += 1000;
  assert.equal((await call('POST', '/api/admin/draw', { force: true })).data.error, 'busy');
});

test('伺服器重開時存檔的開球時間在未來（時鐘被往回調過）不會卡住', async t => {
  const { call, login, clock, store, config } = await boot(t);
  clock.t = Date.UTC(2026, 10, 28);
  await login();
  assert.equal((await call('POST', '/api/admin/draw', { force: true })).status, 200);
  const app2 = createApp({ config, store, now: () => clock.t - 60 * 60 * 1000, rng: () => 0 });
  await new Promise(r => app2.server.listen(0, '127.0.0.1', r));
  t.after(() => app2.close());
  const base2 = `http://127.0.0.1:${app2.server.address().port}`;
  const pw = await fetch(base2 + '/auth/password', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"password":"test-password-1"}' });
  const cookie = pw.headers.get('set-cookie').split(';')[0];
  const again = await fetch(base2 + '/api/admin/draw', { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: '{"force":true}' });
  assert.equal(again.status, 200);
});

test('其他後台即時收到的剩餘鎖定時間正確：第一顆、第二顆、清空後第一顆', { timeout: 10000 }, async t => {
  const m = { t: 0 };
  const { call, login, stream, clock } = await boot(t, {}, { mono: () => m.t });
  await login();
  const admin = await stream('/api/admin/events');
  const lockAfter = async action => {
    const r = await action();
    assert.equal(r.status, 200, JSON.stringify(r.data));
    let s; do { s = await admin.next(); } while (typeof s.lockedUntil !== 'number' || s.game?.drawn?.length !== r.data.game.drawn.length);
    return [r.data.lockedUntil - r.data.now, s.lockedUntil - s.now];
  };
  const draw = () => call('POST', '/api/admin/draw', { force: true });
  assert.deepEqual(await lockAfter(draw), [DRAW_MS, DRAW_MS]);
  clock.t += 10000; m.t += 10000;
  assert.deepEqual(await lockAfter(draw), [DRAW_MS, DRAW_MS]);
  clock.t += 10000; m.t += 10000;
  assert.equal((await call('POST', '/api/admin/reset', { confirm: true })).status, 200);
  assert.deepEqual(await lockAfter(draw), [DRAW_MS, DRAW_MS]);
  admin.close();
});
