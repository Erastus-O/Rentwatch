// Runs in a worker thread and owns the one Postgres connection. The main thread sends one statement at a time and
// waits (Atomics.wait) for the answer, so the rest of the server keeps its synchronous database interface.
// driver 'pg': a real server (Supabase), from DATABASE_URL. driver 'pglite': Postgres compiled to WebAssembly, in memory
// (tests and local runs).
import { workerData } from 'node:worker_threads';

const { driver, url, signal, port } = workerData;
const flag = new Int32Array(signal);
let db;

async function open() {
  if (driver === 'pglite') {
    const { PGlite } = await import('@electric-sql/pglite');
    const { citext } = await import('@electric-sql/pglite/contrib/citext');
    db = new PGlite({ extensions: { citext }, parsers: { 20: Number, 1700: Number } });
    await db.waitReady;
    return {
      query: async (sql, params) => { const r = await db.query(sql, params); return { rows: r.rows, rowCount: r.affectedRows ?? r.rows.length }; },
      exec: async sql => { await db.exec(sql); },
      close: () => db.close(),
    };
  }
  const pg = (await import('pg')).default;
  pg.types.setTypeParser(20, Number);
  pg.types.setTypeParser(1700, Number);
  const ssl = /localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: false };
  db = new pg.Client({ connectionString: url, ssl, application_name: 'rentwatch' });
  await db.connect();
  // RentWatch's tables live in their own schema, which Supabase's public API (PostgREST) does not expose.
  const schema = (workerData.schema || 'rentwatch').replace(/[^a-z_]/g, '');
  await db.query(`CREATE SCHEMA IF NOT EXISTS ${schema}`);
  await db.query(`CREATE EXTENSION IF NOT EXISTS citext WITH SCHEMA extensions`).catch(() => db.query('CREATE EXTENSION IF NOT EXISTS citext'));
  await db.query(`SET search_path TO ${schema}, extensions, public`);
  return {
    query: async (sql, params) => { const r = await db.query(sql, params); return { rows: r.rows, rowCount: r.rowCount ?? 0 }; },
    exec: async sql => { await db.query(sql); },
    close: () => db.end(),
  };
}

const ready = open();
port.on('message', async msg => {
  let out;
  try {
    const conn = await ready;
    if (msg.op === 'query') out = { ok: true, ...(await conn.query(msg.sql, msg.params)) };
    else if (msg.op === 'exec') { await conn.exec(msg.sql); out = { ok: true }; }
    else if (msg.op === 'close') { await conn.close(); out = { ok: true }; }
  } catch (e) {
    out = { ok: false, error: { message: e.message, code: e.code, detail: e.detail, constraint: e.constraint } };
  }
  port.postMessage(out);
  Atomics.store(flag, 0, 1);
  Atomics.notify(flag, 0);
});
