// 遊戲規則：純函式，不碰檔案與網路。所有函式回傳新的 state。

export class GameError extends Error {
  constructor(code, message) { super(message || code); this.code = code; }
}

export const newGame = () => ({ min: 1, max: 99, mode: 'random', queue: [], drawn: [], title: '', logo: '', sound: true, style: 'A' });

export function parseQueue(text, min, max) {
  const numbers = [], errors = [], seen = new Set();
  for (const tok of String(text ?? '').split(/[\s,，、;；]+/).filter(Boolean)) {
    if (!/^\d+$/.test(tok)) { errors.push(`「${tok}」不是數字`); continue; }
    const n = Number(tok);
    if (n < min || n > max) { errors.push(`${n} 超出範圍 ${min}～${max}`); continue; }
    if (seen.has(n)) { errors.push(`${n} 重複`); continue; }
    seen.add(n); numbers.push(n);
  }
  return { numbers, errors };
}

export function configure(state, patch) {
  if (state.drawn.length) throw new GameError('locked', '已開球，設定鎖定中');
  if ('rev' in patch && patch.rev !== (state.rev || 0)) throw new GameError('conflict', '設定剛被別人改過，畫面已更新，請再確認一次');
  const next = { ...state, rev: (state.rev || 0) + 1 };
  const bad = msg => { throw new GameError('invalid', msg); };
  if ('min' in patch) next.min = patch.min;
  if ('max' in patch) next.max = patch.max;
  if (!Number.isInteger(next.min) || !Number.isInteger(next.max) || next.min < 1 || next.max > 99 || next.min >= next.max) bad('號碼範圍要在 1～99 之間，而且起號小於迄號');
  if ('mode' in patch) { if (!['random', 'scripted'].includes(patch.mode)) bad('開球方式不正確'); next.mode = patch.mode; }
  if ('title' in patch) {
    if (typeof patch.title !== 'string' || patch.title.trim().length > 60) bad('標題最多 60 個字');
    next.title = patch.title.trim();
  }
  if ('logo' in patch) { if (typeof patch.logo !== 'string') bad('Logo 格式不正確'); next.logo = patch.logo; }
  if ('sound' in patch) { if (typeof patch.sound !== 'boolean') bad('音效設定不正確'); next.sound = patch.sound; }
  if ('style' in patch) { if (!['A', 'B', 'C'].includes(patch.style)) bad('搖獎機造型不正確'); next.style = patch.style; }
  // 範圍改了以後，排定清單也要重新檢查
  const queueText = 'queue' in patch ? (Array.isArray(patch.queue) ? patch.queue.join(' ') : patch.queue) : state.queue.join(' ');
  const { numbers, errors } = parseQueue(queueText, next.min, next.max);
  // 隨機模式用不到排定清單：留下合法的、不擋存檔（例如改小號碼範圍時）
  if (errors.length && next.mode === 'scripted') bad(`排定清單有問題：${errors.join('；')}`);
  next.queue = numbers;
  return next;
}

export const remaining = state => {
  const drawn = new Set(state.drawn), out = [];
  for (let n = state.min; n <= state.max; n++) if (!drawn.has(n)) out.push(n);
  return out;
};

export const nextScripted = state => {
  const drawn = new Set(state.drawn);
  return state.queue.find(n => !drawn.has(n)) ?? null;
};

export function draw(state, rng) {
  const left = remaining(state);
  if (!left.length) throw new GameError('exhausted', '號碼已全部開完');
  let n;
  if (state.mode === 'scripted') {
    n = nextScripted(state);
    if (n === null) throw new GameError('queue_done', '排定號碼已出完');
  } else {
    n = left[rng(left.length)];
  }
  return { state: { ...state, drawn: [...state.drawn, n] }, n };
}

export function undo(state) {
  if (!state.drawn.length) throw new GameError('empty', '沒有可以撤回的球');
  return { state: { ...state, drawn: state.drawn.slice(0, -1) }, n: state.drawn.at(-1) };
}

export const switchToRandom = state => ({ ...state, mode: 'random' });

export const publicView = ({ min, max, drawn, title, logo, sound, style = 'A' }) => ({ min, max, drawn, title, logo, sound, style });
