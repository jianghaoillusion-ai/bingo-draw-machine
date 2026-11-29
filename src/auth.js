// 登入：簽章 cookie、Google 登入、臨時密碼登入。
import { createHmac, createHash, timingSafeEqual, randomBytes } from 'node:crypto';

// 登入一次可以用 48 小時
export const SESSION_MS = 48 * 60 * 60 * 1000;
const b64 = s => Buffer.from(s).toString('base64url');
const mac = (body, secret) => createHmac('sha256', secret).update(body).digest('base64url');
const same = (a, b) => { const x = createHash('sha256').update(a).digest(), y = createHash('sha256').update(b).digest(); return timingSafeEqual(x, y); };

export function signSession({ email, owner, sso = false }, secret, now) {
  const body = b64(JSON.stringify({ e: email, o: owner, s: sso, x: now + SESSION_MS }));
  return `${body}.${mac(body, secret)}`;
}

export function readSession(token, secret, now) {
  const parts = String(token || '').split('.'), [body, sig] = parts;
  if (parts.length !== 2 || !body || !sig || !same(sig, mac(body, secret))) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString());
    return p.x > now ? { email: p.e, owner: Boolean(p.o), sso: Boolean(p.s) } : null;
  } catch { return null; }
}

const safeDecode = v => { try { return decodeURIComponent(v); } catch { return ''; } };
export const parseCookies = header => Object.fromEntries(String(header || '').split(';').map(p => p.trim().split('=')).filter(p => p[0]).map(([k, ...v]) => [k, safeDecode(v.join('='))]));

export const checkPassword = (given, expected) => Boolean(expected) && typeof given === 'string' && same(given, expected);

// 同一來源連續失敗 5 次鎖 15 分鐘
export function makeLimiter(max = 5, lockMs = 15 * 60 * 1000) {
  const hits = new Map();
  return {
    blocked: (key, now) => (hits.get(key)?.until || 0) > now,
    fail(key, now) {
      const h = hits.get(key) || { n: 0, until: 0 };
      if (++h.n >= max) { h.until = now + lockMs; h.n = 0; }
      hits.set(key, h);
    },
    ok: key => hits.delete(key),
    // 來源太多時清掉已經解鎖的，避免名單無限長大
    prune(now) { if (hits.size > 5000) for (const [k, h] of hits) if (h.until <= now) hits.delete(k); },
  };
}

export const newState = () => randomBytes(16).toString('hex');

export function googleAuthUrl(config, state) {
  const q = new URLSearchParams({
    client_id: config.googleClientId, redirect_uri: `${config.publicUrl}/auth/google/callback`,
    response_type: 'code', scope: 'openid email', state, prompt: 'select_account',
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
}

// 用授權碼換身分。id_token 是直接從 Google 的 HTTPS 端點拿到的，所以只需檢查內容。
export async function googleEmail(config, code, fetchImpl = fetch) {
  const res = await fetchImpl('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code, client_id: config.googleClientId, client_secret: config.googleClientSecret,
      redirect_uri: `${config.publicUrl}/auth/google/callback`, grant_type: 'authorization_code',
    }),
  });
  if (!res.ok) return null;
  const { id_token } = await res.json();
  try {
    const p = JSON.parse(Buffer.from(String(id_token).split('.')[1], 'base64url').toString());
    if (p.aud !== config.googleClientId || !p.email_verified) return null;
    return String(p.email).toLowerCase();
  } catch { return null; }
}
