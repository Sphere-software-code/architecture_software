// Loads reference lists from seeds/*.sql (stages, trades, task templates). Every seed file is
// idempotent, so this can be re-run at any time. No project data is ever seeded.
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { databaseUrl, dbName, inTransaction, makePool } from './db.ts';

const dir = join(import.meta.dirname, '..', 'seeds');
const url = databaseUrl();
const pool = makePool(url);

try {
  const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
  await inTransaction(pool, async (c) => {
    for (const f of files) {
      await c.query(await readFile(join(dir, f), 'utf8'));
      console.log(`seeded ${f}`);
    }
  });
  console.log(`${dbName(url)}: ${files.length} seed file(s) loaded.`);
} finally {
  await pool.end();
}
