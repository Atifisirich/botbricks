import type { Pool, PoolClient, QueryResultRow } from "pg";

/** Anything with pg's query(); a Pool, a PoolClient or a test double. */
export interface Queryable { query<R extends QueryResultRow = any>(text: string, params?: unknown[]): Promise<{ rows: R[]; rowCount: number | null }> }
export type Db = Pick<Pool, "connect"> & Queryable;
export type Tx = PoolClient;

/** Run fn in a transaction on one connection; rolls back on throw. */
export async function withTx<T>(db: Db, fn: (c: Tx) => Promise<T>): Promise<T> {
  const c = await db.connect();
  try {
    await c.query("begin");
    const r = await fn(c);
    await c.query("commit");
    return r;
  } catch (e) {
    await c.query("rollback").catch(() => undefined);
    throw e;
  } finally { c.release(); }
}

export type Clock = () => Date;
export const systemClock: Clock = () => new Date();
