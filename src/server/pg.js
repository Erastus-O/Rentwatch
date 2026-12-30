// Postgres behind the same synchronous interface as the SQLite wrapper in db.js (get, all, run, exec, tx, close).
//
// The server was written for node:sqlite, which is synchronous. Rather than rewrite every call, a worker thread owns
// the Postgres connection and the main thread waits for each statement's answer. Each server instance handles one
// statement at a time, as it did with SQLite; Postgres handles concurrency between instances.
//
// SQL is written once, in the SQLite dialect used across the codebase, and translated here:
//   ?  → $1, $2 …            INSERT OR IGNORE → INSERT … ON CONFLICT DO NOTHING
//   rowid → _rid             BEGIN IMMEDIATE  → BEGIN
//   INTEGER → BIGINT         TEXT … COLLATE NOCASE → CITEXT       every table gets a _rid BIGSERIAL (insertion order)
// Inside a transaction every write runs under a savepoint, so a statement that fails (for example a unique
// violation the code catches and handles) undoes only itself, as in SQLite. Postgres errors are reworded to SQLite's
// ("UNIQUE constraint failed: …") because the code recognises those messages.
import { Worker, MessageChannel, receiveMessageOnPort } from 'node:worker_threads';

const WORKER = new URL('./pg-worker.js', import.meta.url);

// Replaces ? placeholders with $n, skipping quoted strings.
export function placeholders(sql) {
  let n = 0, out = '', q = null;
  for (let i = 0; i < sql.length; i++) {
    const c = sql[i];
    if (q) { out += c; if (c === q) q = null; continue; }
    if (c === "'" || c === '"') { q = c; out += c; continue; }
    out += c === '?' ? '$' + ++n : c;
  }
  return out;
}
export function translate(sql) {
  let s = sql.replace(/\bBEGIN IMMEDIATE\b/gi, 'BEGIN').replace(/\browid\b/g, '_rid');
  if (/^\s*INSERT OR IGNORE INTO/i.test(s)) s = s.replace(/INSERT OR IGNORE INTO/i, 'INSERT INTO').replace(/;?\s*$/, ' ON CONFLICT DO NOTHING');
  if (/^\s*INSERT OR REPLACE INTO/i.test(s)) throw new Error('INSERT OR REPLACE is not supported on Postgres; use ON CONFLICT … DO UPDATE.');
  return placeholders(s);
}
// Schema (CREATE TABLE / INDEX) from the SQLite dialect.
export function translateDdl(sql) {
  return sql
    .replace(/^\s*PRAGMA[^;]*;\s*$/gim, '')
    .replace(/CREATE TABLE IF NOT EXISTS (\w+) \(/g, 'CREATE TABLE IF NOT EXISTS $1 (\n  _rid BIGSERIAL,')
    .replace(/\bTEXT((?:\s+NOT NULL)?(?:\s+UNIQUE)?)\s+COLLATE NOCASE/g, 'CITEXT$1')
    .replace(/\bINTEGER\b/g, 'BIGINT');
}
const SQLITE_WORDING = { 23505: 'UNIQUE constraint failed', 23514: 'CHECK constraint failed', 23502: 'NOT NULL constraint failed', 23503: 'FOREIGN KEY constraint failed' };

export function openPg({ driver = 'pg', url, schema = process.env.RW_PG_SCHEMA || 'rentwatch' } = {}) {
  if (driver === 'pg' && !url) throw new Error('DATABASE_URL is required for Postgres.');
  const signal = new SharedArrayBuffer(4), flag = new Int32Array(signal);
  const { port1, port2 } = new MessageChannel();
  const worker = new Worker(WORKER, { workerData: { driver, url, schema, signal, port: port2 }, transferList: [port2] });
  worker.unref();
  function call(msg) {
    Atomics.store(flag, 0, 0);
    port1.postMessage(msg);
    // Wait for the worker. 60 s covers a cold connection; a statement taking longer is a fault, not a wait.
    if (Atomics.wait(flag, 0, 0, 60000) === 'timed-out') throw new Error('The database did not answer in time.');
    // The worker posts its answer before it raises the flag, but a message between threads can become readable a moment
    // after the flag (seen under load in the test suite): wait briefly for it rather than failing the statement.
    let res = receiveMessageOnPort(port1)?.message;
    for (let i = 0; !res && i < 400; i++) { Atomics.wait(flag, 0, 1, 5); res = receiveMessageOnPort(port1)?.message; }
    if (!res) throw new Error('No answer from the database worker.');
    if (!res.ok) {
      const e = new Error(SQLITE_WORDING[res.error.code] ? `${SQLITE_WORDING[res.error.code]}: ${res.error.constraint || ''} ${res.error.detail || res.error.message}` : res.error.message);
      e.code = res.error.code;
      throw e;
    }
    return res;
  }
  const clean = params => params.map(p => (p === undefined ? null : typeof p === 'boolean' ? (p ? 1 : 0) : p));
  let depth = 0, sp = 0;
  const query = (sql, params) => {
    const text = translate(sql);
    const write = depth > 0 && /^\s*(INSERT|UPDATE|DELETE)/i.test(text);
    if (!write) return call({ op: 'query', sql: text, params: clean(params) });
    const name = 'sp' + ++sp;
    call({ op: 'exec', sql: 'SAVEPOINT ' + name });
    try { const r = call({ op: 'query', sql: text, params: clean(params) }); call({ op: 'exec', sql: 'RELEASE SAVEPOINT ' + name }); return r; }
    catch (e) { try { call({ op: 'exec', sql: 'ROLLBACK TO SAVEPOINT ' + name }); } catch { /* the transaction is already aborted */ } throw e; }
  };
  const wrapper = {
    driver,
    get: (sql, ...a) => query(sql, a).rows[0],
    all: (sql, ...a) => query(sql, a).rows,
    run: (sql, ...a) => ({ changes: query(sql, a).rowCount }),
    // exec is used for schema (CREATE …) and for multi-statement maintenance (DELETE …; DELETE …).
    exec: sql => {
      if (/^\s*BEGIN/i.test(sql) || /^\s*(COMMIT|ROLLBACK)/i.test(sql)) return call({ op: 'exec', sql: translate(sql) });
      return call({ op: 'exec', sql: /CREATE\s+(TABLE|UNIQUE INDEX|INDEX)/i.test(sql) ? translateDdl(sql) : sql });
    },
    tx(fn) {
      if (depth > 0) return fn();
      depth++;
      call({ op: 'exec', sql: 'BEGIN' });
      try { const r = fn(); call({ op: 'exec', sql: 'COMMIT' }); return r; }
      catch (e) { try { call({ op: 'exec', sql: 'ROLLBACK' }); } catch { /* connection lost */ } throw e; }
      finally { depth--; }
    },
    close: () => { try { call({ op: 'close' }); } finally { worker.terminate(); } },
  };
  if (driver === 'pglite') call({ op: 'exec', sql: 'CREATE EXTENSION IF NOT EXISTS citext' });
  return wrapper;
}
