// Small lookups shared by the website's sections.
import type pg from 'pg';

export type Row = Record<string, any>;
export type Form = Record<string, string>;
export const str = (f: Form, k: string) => (f[k] ?? '').trim() || null;

export async function findProject(pool: pg.Pool, code: string): Promise<Row | undefined> {
  const r = await pool.query(
    `SELECT p.*, c.name AS client_name FROM project p LEFT JOIN client c ON c.id = p.client_id WHERE lower(p.code) = lower($1)`, [code]);
  return r.rows[0];
}

/** yyyy-mm-dd for <input type="date">, from a pg date (a local-midnight Date). */
export const isoDate = (d: Date | null | undefined) => (d ? d.toLocaleDateString('sv-SE') : '');

/** Runs fn in one transaction on its own connection. */
export async function tx<T>(pool: pg.Pool, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const out = await fn(c);
    await c.query('COMMIT');
    return out;
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  } finally {
    c.release();
  }
}
