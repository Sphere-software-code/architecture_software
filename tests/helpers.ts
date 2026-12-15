import assert from 'node:assert/strict';
import type pg from 'pg';
import { makePool, databaseUrl } from '../scripts/db.ts';

export const pool = makePool(databaseUrl(['--test']));

/** Run a test body inside a transaction that is always rolled back, so tests leave no data. */
export async function rolledBack(fn: (c: pg.PoolClient) => Promise<void>): Promise<void> {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    await fn(c);
  } finally {
    await c.query('ROLLBACK');
    c.release();
  }
}

/** Expect a statement to fail (pattern matched against message + detail); keeps the transaction usable. */
export async function expectError(c: pg.PoolClient, sql: string, params: unknown[], pattern: RegExp): Promise<void> {
  await c.query('SAVEPOINT expect_error');
  try {
    await c.query(sql, params);
  } catch (e) {
    await c.query('ROLLBACK TO SAVEPOINT expect_error');
    const err = e as { message: string; detail?: string };
    assert.match(`${err.message} ${err.detail ?? ''}`, pattern);
    return;
  }
  assert.fail(`expected an error matching ${pattern}, but the statement succeeded: ${sql}`);
}

export async function one<T = Record<string, unknown>>(c: pg.PoolClient, sql: string, params: unknown[] = []): Promise<T> {
  const r = await c.query(sql, params);
  assert.equal(r.rowCount, 1, `expected one row from: ${sql}`);
  return r.rows[0] as T;
}

/** A throwaway project (rolled back with the test). */
export async function makeProject(c: pg.PoolClient, code: string): Promise<number> {
  return (await one<{ id: number }>(c, `INSERT INTO project (code, name) VALUES ($1, $1) RETURNING id`, [code])).id;
}
