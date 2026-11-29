// 選用：接自家的登入中心（OAuth 授權碼流程）。誰能登入由登入中心的白名單決定。
// 流程：/sso/start 轉到登入中心 → 登入中心帶一次性授權碼回 /sso/callback → 用遊戲密鑰換使用者。
export function createSso(config, fetchImpl = fetch) {
  return {
    startUrl: state => `${config.authCenterUrl}/sso/start?game=${encodeURIComponent(config.ssoGame)}&state=${encodeURIComponent(state)}`,
    // 回 { user } 或 { error }：denied＝不在白名單或授權碼無效，down＝登入中心連不上
    async exchange(code) {
      if (!code || code.length > 200) return { error: 'denied' };
      try {
        const res = await fetchImpl(`${config.authCenterUrl}/api/sso/token`, {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ game: config.ssoGame, clientSecret: config.ssoClientSecret, code }),
          signal: AbortSignal.timeout(10000),
        });
        if (res.status >= 500) return { error: 'down' };
        if (!res.ok) return { error: 'denied' };
        const data = await res.json();
        const user = data.game === config.ssoGame && data.user ? String(data.user.displayName || data.user.username || '').slice(0, 100) : '';
        return user ? { user } : { error: 'denied' };
      } catch { return { error: 'down' }; }
    },
  };
}
