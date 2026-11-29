import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStore } from '../src/store.js';
import { newGame, draw } from '../src/game.js';

test('存檔重開後還在；備份；名單', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bingo-'));
  const path = join(dir, 't.db');
  let s = openStore(path);
  assert.deepEqual(s.load(), newGame());
  const g = draw({ ...newGame(), mode: 'scripted', queue: [9, 4] }, () => 0).state;
  s.save(g);
  s.close();
  s = openStore(path);
  assert.deepEqual(s.load(), g);
  s.backup('reset');
  assert.equal(s.backupCount(), 1);
  s.addAllow(' Amy@Example.com '); s.addAllow('amy@example.com'); s.addAllow('bob@example.com');
  assert.deepEqual(s.listAllow(), ['amy@example.com', 'bob@example.com']);
  s.removeAllow('AMY@example.com');
  assert.deepEqual(s.listAllow(), ['bob@example.com']);
  s.close();
  rmSync(dir, { recursive: true });
});
