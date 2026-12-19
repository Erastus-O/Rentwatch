// Browser stand-in for node:sqlite's DatabaseSync, backed by sql.js (SQLite compiled to plain JavaScript).
import initSqlJs from 'sql.js/dist/sql-asm.js';

let SQL = null;
export async function loadSqlite() { SQL = await initSqlJs(); }

const norm = a => a.map(v => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v));

class Statement {
  constructor(db, sql) { this.db = db; this.sql = sql; }
  _run(args, each) {
    const s = this.db.prepare(this.sql);
    try { s.bind(norm(args)); while (s.step()) { if (each(s.getAsObject()) === false) break; } }
    finally { s.free(); }
  }
  get(...a) { let row; this._run(a, r => { row = r; return false; }); return row; }
  all(...a) { const rows = []; this._run(a, r => { rows.push(r); }); return rows; }
  run(...a) { this._run(a, () => {}); return { changes: this.db.getRowsModified(), lastInsertRowid: 0 }; }
}

export class DatabaseSync {
  constructor() { if (!SQL) throw new Error('loadSqlite() first'); this.db = new SQL.Database(); }
  exec(sql) { if (/^\s*PRAGMA journal_mode/i.test(sql)) return; this.db.exec(sql); }
  prepare(sql) { return new Statement(this.db, sql); }
  close() { this.db.close(); }
}
