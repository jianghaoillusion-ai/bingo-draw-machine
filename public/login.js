const $ = id => document.getElementById(id);
const say = text => { $('msg').textContent = text; $('msg').hidden = false; };
const e = new URLSearchParams(location.search).get('e');
if (e === 'denied') say('這個帳號不在可登入名單內');
if (e === 'state') say('登入逾時，請再試一次');
if (e === 'down') say('登入服務暫時連不上，請稍後再試');
if (e === 'out') say('已登出');

fetch('/api/login-options').then(r => r.json()).then(o => {
  $('sso').hidden = !o.sso;
  $('google').hidden = !o.google;
  $('pw').hidden = !o.password;
});
$('pw').addEventListener('submit', async ev => {
  ev.preventDefault();
  const res = await fetch('/auth/password', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: $('password').value }) });
  if (res.ok) location.href = '/admin'; else say((await res.json()).message);
});
