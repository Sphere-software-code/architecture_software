// Applies migrations/*.sql in filename order, each in its own transaction, and records them in
// schema_migration. Refuses to run if an already-applied file was edited (checksum mismatch):
// change the schema with a new migration file instead.
//   npm run migrate            -> DATABASE_URL
//   node scripts/migrate.ts --test -> TEST_DATABASE_URL
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { databaseUrl, dbName, inTransaction, makePool } from './db.ts';

const dir = join(import.meta.dirname, '..', 'migrations');
const url = databaseUrl();
const pool = makePool(url);

try {
  await pool.query(`CREATE TABLE IF NOT EXISTS schema_migration (
    filename   text PRIMARY KEY,
    sha256     text NOT NULL,
    applied_at timestamptz NOT NULL DEFAULT now())`);
  const applied = new Map<string, string>(
    (await pool.query('SELECT filename, sha256 FROM schema_migration')).rows.map((r) => [r.filename, r.sha256]),
  );
  const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
  let ran = 0;
  for (const f of files) {
    const sql = await readFile(join(dir, f), 'utf8');
    const sum = createHash('sha256').update(sql).digest('hex');
    if (applied.has(f)) {
      if (applied.get(f) !== sum) throw new Error(`${f} was edited after it was applied. Write a new migration instead.`);
      continue;
    }
    await inTransaction(pool, async (c) => {
      await c.query(sql);
      await c.query('INSERT INTO schema_migration (filename, sha256) VALUES ($1, $2)', [f, sum]);
    });
    console.log(`applied ${f}`);
    ran++;
  }
  console.log(`${dbName(url)}: ${ran} migration(s) applied, ${files.length} in total.`);
} finally {
  await pool.end();
}
