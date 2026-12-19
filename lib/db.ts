import net from "node:net";
import pg, { Pool, type PoolClient, type QueryResultRow } from "pg";

net.setDefaultAutoSelectFamilyAttemptTimeout(2000);
// Keep DATE columns as plain YYYY-MM-DD strings so no timezone shifts a night.
pg.types.setTypeParser(1082, (v) => v);

const g = globalThis as unknown as { __pool?: Pool };

export const pool =
  g.__pool ??
  new Pool({ connectionString: process.env.DATABASE_URL, max: 8, connectionTimeoutMillis: 15000 });
g.__pool = pool;

export type Db = Pool | PoolClient;

export async function q<T extends QueryResultRow = QueryResultRow>(text: string, params: unknown[] = [], db: Db = pool) {
  const r = await db.query<T>(text, params);
  return r.rows;
}

export async function q1<T extends QueryResultRow = QueryResultRow>(text: string, params: unknown[] = [], db: Db = pool) {
  const rows = await q<T>(text, params, db);
  return rows[0] ?? null;
}

export async function tx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    const out = await fn(c);
    await c.query("COMMIT");
    return out;
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

export const audit = (db: Db, entity: string, entityId: string, action: string, actor: string | null, detail: Record<string, unknown> = {}) =>
  db.query("INSERT INTO audit_log (entity, entity_id, action, actor, detail) VALUES ($1, $2, $3, $4, $5)", [entity, entityId, action, actor, detail]);
