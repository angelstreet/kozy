// The @libsql/client calls the backend makes, on an SQLite database held in memory by sql.js.
import type { BindParams, Database } from 'sql.js';

type Arg = string | number | bigint | boolean | null | Uint8Array | Date;
type Statement = string | { sql: string; args?: Arg[] };

let current: Database | null = null;
export const useDatabase = (database: Database) => { current = database; };
const open = () => {
  if (!current) throw new Error('The demo database is not open');
  return current;
};

function toSql(v: Arg | undefined) {
  if (v === undefined) throw new TypeError('undefined cannot be passed as argument to the database');
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'bigint') return Number(v);
  if (v instanceof Date) return v.valueOf();
  return v;
}

function run(statement: Statement) {
  const { sql, args = [] } = typeof statement === 'string' ? { sql: statement } : statement;
  const db = open();
  const prepared = db.prepare(sql);
  try {
    if (args.length) prepared.bind(args.map(toSql) as BindParams);
    const columns = prepared.getColumnNames();
    const rows: Record<string, unknown>[] = [];
    while (prepared.step()) {
      const row: Record<string, unknown> = Object.create(null);
      const values = prepared.get();
      columns.forEach((name, i) => { if (!(name in row)) row[name] = values[i]; });
      rows.push(row);
    }
    const reads = columns.length > 0;
    return {
      columns, rows,
      rowsAffected: reads ? 0 : db.getRowsModified(),
      lastInsertRowid: reads ? undefined : BigInt(db.exec('SELECT last_insert_rowid()')[0].values[0][0] as number),
    };
  } finally {
    prepared.free();
  }
}

export const createClient = () => ({
  execute: async (statement: Statement) => run(statement),
  executeMultiple: async (sql: string) => { open().exec(sql); },
  // All or nothing, like the real one. Nothing else can run in between: sql.js answers at once.
  batch: async (statements: Statement[]) => {
    open().run('BEGIN');
    try {
      const results = statements.map(run);
      open().run('COMMIT');
      return results;
    } catch (e) {
      open().run('ROLLBACK');
      throw e;
    }
  },
});
