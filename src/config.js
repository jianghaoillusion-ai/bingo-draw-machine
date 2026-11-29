// 環境設定與開機自檢。密碼與密鑰只從環境變數讀。
import { randomBytes } from 'node:crypto';

export function loadConfig(env = process.env) {
  const production = env.NODE_ENV === 'production';
  const c = {
    production,
    port: Number(env.PORT || 8140),
    host: env.HOST || '127.0.0.1',
    dbPath: env.DB_PATH || 'data/bingo-draw.db',
    sessionSecret: env.SESSION_SECRET || '',
    ownerEmails: (env.OWNER_EMAILS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean),
    googleClientId: env.GOOGLE_CLIENT_ID || '',
    googleClientSecret: env.GOOGLE_CLIENT_SECRET || '',
    publicUrl: (env.PUBLIC_URL || '').replace(/\/$/, ''),
    adminPassword: env.ADMIN_PASSWORD || '',
    // 前面有自己的反向代理（Caddy、Nginx）時才設 1，才會相信 X-Forwarded-For 的來源位址
    trustProxy: env.TRUST_PROXY === '1',
    // 選用：接自家的登入中心（白名單在登入中心管）
    authCenterUrl: (env.AUTH_CENTER_URL || '').replace(/\/$/, ''),
    ssoGame: env.SSO_GAME_SLUG || '',
    ssoClientSecret: env.SSO_CLIENT_SECRET || '',
    // 只給本機測試用：後台免登入。正式環境設了會拒絕啟動。
    openAdmin: env.OPEN_ADMIN === '1',
    development: env.NODE_ENV === 'development',
  };
  // 正式環境或網址是 https：cookie 只走加密連線、開 HSTS
  c.secure = production || c.publicUrl.startsWith('https://');
  // 後台免登入只准在明確標成開發環境時開，忘了設環境也不會打開
  if (c.openAdmin && !c.development) throw new Error('OPEN_ADMIN（後台免登入）只能在 NODE_ENV=development 時使用');
  c.ssoEnabled = Boolean(c.authCenterUrl && c.ssoGame && c.ssoClientSecret);
  c.googleEnabled = Boolean(c.googleClientId && c.googleClientSecret && c.publicUrl && c.ownerEmails.length);
  if (production) {
    if (c.openAdmin) throw new Error('正式環境不可以開 OPEN_ADMIN（後台免登入）');
    if (c.sessionSecret.length < 32) throw new Error('SESSION_SECRET 至少要 32 個字元');
    if (!c.googleEnabled && !c.adminPassword && !c.ssoEnabled) throw new Error('登入中心、Google 登入、ADMIN_PASSWORD 至少要設定一種');
    if (c.adminPassword && c.adminPassword.length < 10) throw new Error('ADMIN_PASSWORD 至少要 10 個字元');
  } else if (!c.sessionSecret) {
    // 沒設就每次開機隨機產生（重開後要重新登入），不能用寫死的值，否則別人能偽造登入
    c.sessionSecret = randomBytes(32).toString('hex');
  }
  return c;
}
