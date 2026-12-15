import pg from 'pg';

// Bigint ids come back as strings by default; they fit in a JS number for any realistic row count.
pg.types.setTypeParser(pg.types.builtins.INT8, (v) => Number(v));

/** Pick the database: --test uses TEST_DATABASE_URL, otherwise DATABASE_URL (both from .env). */
export function databaseUrl(argv: string[] = process.argv): string {
  const key = argv.includes('--test') ? 'TEST_DATABASE_URL' : 'DATABASE_URL';
  const url = process.env[key];
  if (!url) throw new Error(`${key} is not set. Run scripts/setup-db.sh or copy .env.example to .env.`);
  return url;
}

export function makePool(url = databaseUrl()): pg.Pool {
  return new pg.Pool({ connectionString: url, max: 4 });
}

/** Run fn inside BEGIN/COMMIT on one client; ROLLBACK on error. */
export async function inTransaction<T>(pool: pg.Pool, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

export function dbName(url: string): string {
  return new URL(url).pathname.slice(1);
}
