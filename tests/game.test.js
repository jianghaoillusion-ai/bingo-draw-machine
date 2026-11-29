import test from 'node:test';
import assert from 'node:assert/strict';
import { newGame, configure, parseQueue, draw, undo, switchToRandom, remaining, nextScripted, publicView, GameError } from '../src/game.js';

const first = () => 0;
const code = fn => { try { fn(); } catch (e) { assert.ok(e instanceof GameError); return e.code; } return null; };

test('預設 1～99、隨機', () => {
  const g = newGame();
  assert.deepEqual([g.min, g.max, g.mode, g.drawn.length], [1, 99, 'random', 0]);
  assert.equal(remaining(g).length, 99);
});

test('隨機抽 99 次不重複，第 100 次 exhausted', () => {
  let g = newGame();
  for (let i = 0; i < 99; i++) g = draw(g, n => Math.floor(Math.random() * n)).state;
  assert.equal(new Set(g.drawn).size, 99);
  assert.equal(code(() => draw(g, first)), 'exhausted');
});

test('範圍可改，只抽範圍內', () => {
  let g = configure(newGame(), { min: 10, max: 12 });
  const seen = [];
  for (let i = 0; i < 3; i++) { const r = draw(g, first); g = r.state; seen.push(r.n); }
  assert.deepEqual(seen.sort(), [10, 11, 12]);
  for (const bad of [{ min: 0 }, { max: 100 }, { min: 5, max: 5 }, { min: 1.5 }]) assert.equal(code(() => configure(newGame(), bad)), 'invalid');
});

test('排定：照順序、出完 queue_done、改隨機後續抽不重複', () => {
  let g = configure(newGame(), { min: 1, max: 5, mode: 'scripted', queue: '4 2' });
  assert.equal(nextScripted(g), 4);
  let r = draw(g, first); assert.equal(r.n, 4);
  r = draw(r.state, first); assert.equal(r.n, 2);
  assert.equal(nextScripted(r.state), null);
  assert.equal(code(() => draw(r.state, first)), 'queue_done');
  g = switchToRandom(r.state);
  for (let i = 0; i < 3; i++) g = draw(g, first).state;
  assert.deepEqual([...g.drawn].sort(), [1, 2, 3, 4, 5]);
});

test('撤回：號碼回到可抽，排定的下一顆回到被撤回那顆', () => {
  let g = configure(newGame(), { mode: 'scripted', queue: '7,3,9' });
  g = draw(g, first).state; g = draw(g, first).state;
  const u = undo(g);
  assert.equal(u.n, 3);
  assert.deepEqual(u.state.drawn, [7]);
  assert.equal(nextScripted(u.state), 3);
  assert.equal(code(() => undo(newGame())), 'empty');
});

test('開出第一顆後設定鎖定', () => {
  const g = draw(newGame(), first).state;
  assert.equal(code(() => configure(g, { title: 'x' })), 'locked');
});

test('parseQueue：各種分隔符與錯誤逐項指出', () => {
  const r = parseQueue('5，12、 7\n7 100 abc', 1, 99);
  assert.deepEqual(r.numbers, [5, 12, 7]);
  assert.equal(r.errors.length, 3);
  assert.match(r.errors.join('|'), /7.*重複/);
  assert.match(r.errors.join('|'), /100.*範圍/);
  assert.match(r.errors.join('|'), /abc.*數字/);
  assert.equal(code(() => configure(newGame(), { mode: 'scripted', queue: '1 1' })), 'invalid');
  assert.deepEqual(parseQueue('', 1, 99), { numbers: [], errors: [] });
});

test('標題長度與型別', () => {
  assert.equal(configure(newGame(), { title: '  尾牙  ' }).title, '尾牙');
  assert.equal(code(() => configure(newGame(), { title: 'x'.repeat(61) })), 'invalid');
  assert.equal(code(() => configure(newGame(), { sound: 'yes' })), 'invalid');
  assert.equal(code(() => configure(newGame(), { mode: 'magic' })), 'invalid');
});

test('不改動傳入的 state；publicView 不含模式與清單', () => {
  const g = configure(newGame(), { mode: 'scripted', queue: '1 2' });
  const before = JSON.stringify(g);
  draw(g, first);
  assert.equal(JSON.stringify(g), before);
  const v = publicView(g);
  assert.deepEqual(Object.keys(v).sort(), ['drawn', 'logo', 'max', 'min', 'sound', 'style', 'title']);
});

test('搖獎機造型只能是 A、B、C，舊資料沒有這欄時當成 A', () => {
  assert.equal(configure(newGame(), { style: 'C' }).style, 'C');
  assert.equal(code(() => configure(newGame(), { style: 'D' })), 'invalid');
  const { style, ...old } = newGame();
  assert.equal(publicView(old).style, 'A');
});

test('設定版本號：每存一次加一，帶舊版本號會被擋', () => {
  const a = configure(newGame(), { title: 'x' });
  assert.equal(a.rev, 1);
  assert.equal(configure(a, { title: 'y', rev: 1 }).rev, 2);
  assert.equal(code(() => configure(a, { title: 'y', rev: 0 })), 'conflict');
});
