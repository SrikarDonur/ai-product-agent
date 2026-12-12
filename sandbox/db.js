// Read-only investigation database for the sandbox app.
// Builds an in-memory SQLite DB from the sandbox data files, then switches it to query_only,
// so SQLite itself (not a regex) refuses INSERT/UPDATE/DELETE/DROP.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';

const appRoot = new URL('./app/', import.meta.url);
const readJson = path => JSON.parse(readFileSync(new URL(path, appRoot), 'utf8'));

export function openSandboxDb() {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE payments (id TEXT PRIMARY KEY, customer TEXT NOT NULL, settled_at TEXT, amount_paise INTEGER NOT NULL, status TEXT NOT NULL);
    CREATE TABLE call_attempts (id TEXT PRIMARY KEY, agent TEXT NOT NULL, customer TEXT NOT NULL, attempted_at TEXT NOT NULL, result TEXT NOT NULL);
    CREATE TABLE config (key TEXT PRIMARY KEY, value TEXT NOT NULL, owner TEXT NOT NULL);
  `);
  const insertPayment = db.prepare('INSERT INTO payments VALUES (?, ?, ?, ?, ?)');
  for (const p of readJson('data/payments.json')) insertPayment.run(p.id, p.customer, p.settledAt, p.amountPaise, p.status);
  const insertCall = db.prepare('INSERT INTO call_attempts VALUES (?, ?, ?, ?, ?)');
  for (const c of readJson('data/call_attempts.json')) insertCall.run(c.id, c.agent, c.customer, c.attemptedAt, c.result);
  const config = readJson('config.json');
  const insertConfig = db.prepare('INSERT INTO config VALUES (?, ?, ?)');
  insertConfig.run('business_timezone', config.businessTimezone, 'Engineering');
  insertConfig.run('calling_window_start', config.callingWindow.start, config.callingWindow.owner);
  insertConfig.run('calling_window_end', config.callingWindow.end, config.callingWindow.owner);
  db.exec('PRAGMA query_only = ON');
  return db;
}
