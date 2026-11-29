// 存檔：目前這一場的狀態、清空前備份、可登入名單。
import { DatabaseSync } from 'node:sqlite';
import { newGame } from './game.js';

export function openStore(dbPath) {
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS game (id INTEGER PRIMARY KEY CHECK (id = 1), json TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS backups (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, reason TEXT NOT NULL, json TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS allow (email TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS revoked (token TEXT PRIMARY KEY, exp INTEGER NOT NULL);
  `);
  const norm = email => String(email).trim().toLowerCase();
  return {
    load() {
      const row = db.prepare('SELECT json FROM game WHERE id = 1').get();
      return row ? { ...newGame(), ...JSON.parse(row.json) } : newGame();
    },
    save(state) {
      db.prepare('INSERT INTO game (id, json) VALUES (1, ?) ON CONFLICT (id) DO UPDATE SET json = excluded.json').run(JSON.stringify(state));
    },
    backup(reason) {
      db.prepare('INSERT INTO backups (at, reason, json) VALUES (?, ?, ?)').run(new Date().toISOString(), reason, JSON.stringify(this.load()));
    },
    backupCount: () => db.prepare('SELECT COUNT(*) AS c FROM backups').get().c,
    listAllow: () => db.prepare('SELECT email FROM allow ORDER BY email').all().map(r => r.email),
    addAllow: email => { db.prepare('INSERT OR IGNORE INTO allow (email) VALUES (?)').run(norm(email)); },
    removeAllow: email => { db.prepare('DELETE FROM allow WHERE email = ?').run(norm(email)); },
    // 登出過的登入憑證：到期前都不能再用
    revoke(token, exp, now) {
      if (!token) return;
      db.prepare('DELETE FROM revoked WHERE exp < ?').run(now);
      db.prepare('INSERT OR IGNORE INTO revoked (token, exp) VALUES (?, ?)').run(token, exp);
    },
    isRevoked: token => Boolean(token && db.prepare('SELECT 1 FROM revoked WHERE token = ?').get(token)),
    close: () => db.close(),
  };
}
