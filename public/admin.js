const $ = id => document.getElementById(id);
let state = null, clockOffset = 0, formLoaded = false, logo = '', dirty = false, formRev = 0, loggingOut = false;

async function api(method, path, body) {
  const res = await fetch(path, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  if (res.status === 401) { if (!loggingOut) location.href = '/admin'; throw new Error('unauthorized'); }
  const data = await res.json();
  if (!res.ok) throw Object.assign(new Error(data.message), { code: data.error });
  return data;
}

const serverNow = () => Date.now() + clockOffset;
const waiting = () => state && serverNow() < state.lockedUntil;

function notice(text, actionLabel, action) {
  $('notice').hidden = !text;
  $('noticeText').textContent = text || '';
  $('noticeAction').textContent = actionLabel || '';
  $('noticeAction').onclick = action || null;
}

function fillForm(g) {
  $('min').value = g.min; $('max').value = g.max;
  document.querySelector(`input[name=mode][value=${g.mode}]`).checked = true;
  setCells(g.queue);
  $('title').value = g.title;
  $('sound').checked = g.sound;
  document.querySelector(`input[name=style][value=${g.style || 'A'}]`).checked = true;
  logo = g.logo;
  showLogo(); showQueue();
  formLoaded = true; dirty = false; formRev = g.rev || 0;
}
// ---- 排定清單：一顆球一格。方向鍵／Enter／空白鍵換格，打滿兩位數自動跳下一格 ----
const cellInputs = () => [...$('queue').querySelectorAll('input')];
const cellValues = () => cellInputs().map(i => i.value).filter(Boolean);

function addCell(value = '') {
  const label = document.createElement('label');
  const input = Object.assign(document.createElement('input'), { type: 'text', inputMode: 'numeric', maxLength: 2, value: String(value), autocomplete: 'off' });
  input.setAttribute('aria-label', '排定號碼');
  label.append(input); $('queue').append(label);
  return input;
}
function setCells(numbers) {
  $('queue').replaceChildren();
  numbers.forEach(n => addCell(n));
  addCell();
  checkCells();
}
// 永遠保持最後有一格空的可以接著填；重複或超出範圍的標紅
function checkCells() {
  let inputs = cellInputs();
  while (inputs.length >= 2 && !inputs.at(-1).value && !inputs.at(-2).value) { inputs.pop().parentElement.remove(); }
  if (!inputs.length || inputs.at(-1).value) addCell();
  const min = Number($('min').value), max = Number($('max').value), seen = new Set();
  for (const i of cellInputs()) {
    const n = Number(i.value), bad = i.value !== '' && (!/^\d+$/.test(i.value) || n < min || n > max || seen.has(n));
    i.classList.toggle('filled', i.value !== '' && !bad);
    i.classList.toggle('bad', bad);
    if (i.value !== '') seen.add(n);
  }
}
function focusCell(index) {
  const inputs = cellInputs(), target = inputs[Math.max(0, Math.min(index, inputs.length - 1))];
  target.focus(); target.select();
}
$('queue').addEventListener('input', ev => {
  const input = ev.target, index = cellInputs().indexOf(input);
  input.value = input.value.replace(/\D/g, '').replace(/^0+/, '');
  checkCells();
  if (input.value.length === 2) focusCell(index + 1);
});
$('queue').addEventListener('keydown', ev => {
  const input = ev.target, inputs = cellInputs(), index = inputs.indexOf(input);
  if (index < 0) return;
  const atStart = input.selectionStart === 0 && input.selectionEnd === 0, atEnd = input.selectionStart === input.value.length;
  if (['ArrowRight', 'ArrowDown', 'Enter', ' '].includes(ev.key) && (ev.key !== 'ArrowRight' || atEnd || input.selectionEnd > input.selectionStart)) {
    ev.preventDefault();
    if (input.value || index < inputs.length - 1) focusCell(index + 1);
  } else if ((ev.key === 'ArrowLeft' && (atStart || input.selectionEnd > input.selectionStart)) || ev.key === 'ArrowUp') {
    ev.preventDefault(); focusCell(index - 1);
  } else if (ev.key === 'Backspace' && input.value === '' && index > 0) {
    // 空格按倒退鍵：刪掉這一格，回到前一格
    ev.preventDefault();
    if (index < inputs.length - 1) input.parentElement.remove();
    checkCells(); focusCell(index - 1);
  } else if (ev.key === 'Delete' && input.value === '' && index < inputs.length - 1) {
    ev.preventDefault(); input.parentElement.remove(); checkCells(); focusCell(index);
  }
});
// 一次貼上一串號碼：自動拆成一格一格
$('queue').addEventListener('paste', ev => {
  // 照分隔符號切開，不合法的也原樣留著並標紅，不會偷偷丟掉或改成別的號碼
  const nums = ev.clipboardData.getData('text').split(/[\s,，、;；]+/).filter(Boolean).map(t => /^\d+$/.test(t) ? String(Number(t)) : t.slice(0, 6));
  ev.preventDefault();
  if (!nums.length) return;
  dirty = true;
  // 在完整的格子（含中間空格）上操作，位置才不會錯：貼一個就取代這一格；貼一串就從這一格開始（這格有字就接在後面）
  const vals = cellInputs().map(i => i.value), index = cellInputs().indexOf(ev.target);
  if (nums.length === 1) vals[index] = nums[0];
  else if (vals[index]) vals.splice(index + 1, 0, ...nums);
  else vals.splice(index, 1, ...nums);
  setCells(vals.filter(Boolean));
  focusCell(cellInputs().length - 1);
});
for (const id of ['min', 'max']) $(id).addEventListener('input', checkCells);

const showQueue = () => { $('queue').hidden = document.querySelector('input[name=mode]:checked')?.value !== 'scripted'; };
const showLogo = () => { $('logoPreview').hidden = $('logoClear').hidden = !logo; if (logo) $('logoPreview').src = logo; };

function render(s) {
  state = s; clockOffset = s.now - Date.now();
  const g = s.game, n = g.drawn.length, total = g.max - g.min + 1;
  $('me').textContent = s.me;
  $('screens').textContent = s.screens ? `大螢幕已連線 ${s.screens}` : '大螢幕沒接上';
  $('screens').className = `pill ${s.screens ? 'on' : 'off'}`;
  $('latest').textContent = n ? g.drawn.at(-1) : '–';
  $('count').textContent = `已開 ${n} / ${total}`;
  $('drawn').replaceChildren(...g.drawn.map(v => Object.assign(document.createElement('li'), { textContent: v })));
  const locked = n > 0;
  $('fields').disabled = locked;
  // 沒在改的話就跟著別台後台的設定更新；正在改的不蓋掉，存檔時再比對版本
  if (!formLoaded || locked || !dirty) fillForm(g);
  $('allowBox').hidden = !s.isOwner;

  const scripted = g.mode === 'scripted';
  const queueDone = scripted && s.next === null && s.remainingCount > 0;
  $('next').hidden = !scripted || s.next === null;
  if (scripted && s.next !== null) {
    const left = g.queue.filter(v => !g.drawn.includes(v)).length;
    $('next').replaceChildren('下一顆 ', Object.assign(document.createElement('b'), { textContent: s.next }), `　剩 ${left} 顆`);
  }
  if (!s.remainingCount) notice('號碼已全部開完');
  else if (queueDone) notice('排定號碼已出完', '改用隨機繼續', () => api('POST', '/api/admin/switch-random').catch(fail));
  else if ($('noticeText').textContent !== '大螢幕沒接上' || s.screens) notice('');
  $('draw').dataset.blocked = !s.remainingCount || queueDone ? '1' : '';
  tick();
}

// 大螢幕順暢燈：取最卡的那一台。超過 15 秒沒回報＝畫面停住（視窗縮小、電腦睡著）
function smooth() {
  const stats = state.screenStats || [];
  // 剛連上 15 秒內還沒回報的先不算；超過 15 秒沒回報（含從沒回報過）就是畫面停住
  const worst = stats.reduce((w, s) => (serverNow() - s.at > 15000 ? -1 : s.ok ? Math.min(w, s.fps) : w), Infinity);
  if (!state.screens || worst === Infinity) { $('smooth').hidden = true; return; }
  const [cls, text] = worst < 0 ? ['off', '畫面停住'] : worst >= 40 ? ['on', '畫面順'] : worst >= 20 ? ['slow', '有點卡'] : ['off', '很卡'];
  $('smooth').hidden = false; $('smooth').className = `pill ${cls}`; $('smooth').textContent = text;
}

function tick() {
  if (!state) return;
  smooth();
  const left = state.lockedUntil - serverNow();
  $('draw').disabled = left > 0 || $('draw').dataset.blocked === '1';
  $('undo').disabled = left > 0 || !state.game.drawn.length;
  $('noticeAction').disabled = left > 0;
  $('draw').style.setProperty('--wait', left > 0 ? `${Math.min(100, left / state.drawMs * 100)}%` : '0%');
}
setInterval(tick, 100);

const fail = err => { if (err.code !== 'busy') notice(err.message); };

async function drawBall(force) {
  if (waiting()) return;
  $('draw').disabled = true;
  try { const next = await api('POST', '/api/admin/draw', { force }); notice(''); render(next); }
  catch (err) {
    if (err.code === 'no_screen') notice('大螢幕沒接上', '仍要開球', () => drawBall(true));
    else fail(err);
    tick();
  }
}
$('draw').onclick = () => drawBall(false);
$('undo').onclick = () => api('POST', '/api/admin/undo').then(render).catch(fail);

document.querySelectorAll('input[name=mode]').forEach(r => r.onchange = showQueue);
$('logoClear').onclick = () => { logo = ''; dirty = true; showLogo(); };
$('logoFile').onchange = async () => {
  const file = $('logoFile').files[0];
  if (!file) return;
  // 縮到長邊 512 以內再存，避免檔案太大
  let img;
  try { img = await createImageBitmap(file); }
  catch { $('logoFile').value = ''; $('configMsg').className = 'error'; $('configMsg').textContent = '這個檔案讀不出來，請換一張 PNG 或 JPG'; $('configMsg').hidden = false; return; }
  // 縮小並壓縮到 280 KB 以內：先試 WebP（保留透明），太大就再縮小
  let out = '';
  for (const side of [512, 384, 256, 192]) {
    const k = Math.min(1, side / Math.max(img.width, img.height));
    const c = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(img.width * k)), height: Math.max(1, Math.round(img.height * k)) });
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    out = c.toDataURL('image/webp', 0.9);
    if (!out.startsWith('data:image/webp')) out = c.toDataURL('image/png');
    if (out.length < 280 * 1024 * 1.37) break;
  }
  img.close();
  if (out.length >= 280 * 1024 * 1.37) { $('logoFile').value = ''; $('configMsg').className = 'error'; $('configMsg').textContent = '這張圖太複雜，請換一張簡單一點的 Logo'; $('configMsg').hidden = false; return; }
  logo = out;
  showLogo();
  $('logoFile').value = '';
};

$('config').onsubmit = async ev => {
  ev.preventDefault();
  $('configMsg').hidden = true;
  const mode = document.querySelector('input[name=mode]:checked').value;
  try {
    formLoaded = false;
    render(await api('POST', '/api/admin/config', {
      min: Number($('min').value), max: Number($('max').value), mode,
      queue: cellValues().join(' '), // 改成隨機也保留排好的清單，切回排定不用重填
      title: $('title').value, ...(logo.startsWith('/api/logo') ? {} : { logo }), sound: $('sound').checked, style: document.querySelector('input[name=style]:checked').value, rev: formRev,
    }));
    $('configMsg').className = ''; $('configMsg').textContent = '已儲存'; $('configMsg').hidden = false;
    setTimeout(() => { $('configMsg').hidden = true; }, 2000);
  } catch (err) {
    formLoaded = true;
    if (err.code === 'conflict') { formLoaded = false; await api('GET', '/api/admin/state').then(render).catch(() => {}); }
    $('configMsg').className = 'error'; $('configMsg').textContent = err.message; $('configMsg').hidden = false;
  }
};

const askReset = on => { $('reset').hidden = on; $('resetConfirm').hidden = !on; };
$('reset').onclick = () => askReset(true);
$('resetNo').onclick = () => askReset(false);
$('resetYes').onclick = async () => {
  formLoaded = false;
  await api('POST', '/api/admin/reset', { confirm: true }).then(render).catch(fail);
  askReset(false); notice('');
};

function renderAllow({ owners, allow }) {
  const row = (email, removable) => {
    const li = document.createElement('li');
    li.append(Object.assign(document.createElement('span'), { textContent: removable ? email : `${email}（管理員）` }));
    if (removable) {
      const b = Object.assign(document.createElement('button'), { className: 'btn', textContent: '移除' });
      b.onclick = () => api('DELETE', '/api/admin/allow', { email }).then(renderAllow).catch(fail);
      li.append(b);
    }
    return li;
  };
  $('allowList').replaceChildren(...owners.map(e => row(e, false)), ...allow.map(e => row(e, true)));
}
$('allowForm').onsubmit = ev => {
  ev.preventDefault();
  api('POST', '/api/admin/allow', { email: $('allowEmail').value }).then(d => { renderAllow(d); $('allowEmail').value = ''; }).catch(fail);
};
for (const ev of ['input', 'change']) $('config').addEventListener(ev, () => { dirty = true; });
// 登出：先關掉即時連線，避免斷線重連時又被送回後台、自動登入回去
$('logout').onclick = () => { loggingOut = true; events?.close(); return fetch('/auth/logout', { method: 'POST', headers: { 'content-type': 'application/json' } }).then(() => { location.href = '/login?e=out'; }); };

api('GET', '/api/admin/allow').then(renderAllow).catch(() => {});
// 即時連線：12 秒沒收到心跳就當作斷線，主動重連並重新拿一次狀態
let events, lastBeat = Date.now();
function connect() {
  events?.close();
  events = new EventSource('/api/admin/events');
  events.onmessage = ev => { lastBeat = Date.now(); render(JSON.parse(ev.data)); };
  // 後台的心跳會帶各台大螢幕最新的順暢度
  events.addEventListener('ping', ev => {
    lastBeat = Date.now();
    try { const p = JSON.parse(ev.data); if (state && p.screenStats) { state.screenStats = p.screenStats; clockOffset = p.now - Date.now(); smooth(); } } catch { /* 不是 JSON 就略過 */ }
  });
  events.onerror = () => { if (!loggingOut) api('GET', '/api/admin/state').then(render).catch(() => {}); };
  lastBeat = Date.now();
}
connect();
// 後台自己斷線也要看得到：連線燈改成「後台斷線」，接回來就恢復
setInterval(() => {
  if (loggingOut || Date.now() - lastBeat <= 12000) return;
  $('screens').textContent = '後台斷線，重新連線中'; $('screens').className = 'pill off'; $('smooth').hidden = true;
  connect();
}, 3000);
addEventListener('online', connect);
