// Adds a project, so the form, Excel import and paste have somewhere to write.
//   npm run add-project -- SPH-1 "Sharma residence, Bandra" [--city Mumbai] [--type residential] [--client "Mr Sharma"]
import { makePool } from './db.ts';
import { allowed, loadVocab, matchChoice } from './lib/vocab.ts';
import { UserError, readArgs, run } from './lib/cli.ts';

await run(async () => {
  const { flags, positionals } = readArgs({ city: { type: 'string' }, type: { type: 'string' }, client: { type: 'string' }, address: { type: 'string' } });
  const [code, name] = positionals;
  if (!code || !name || flags.help) {
    console.log('Usage: npm run add-project -- CODE "Project name" [--city CITY] [--type residential|office|retail|hospitality|other] [--client "Client name"] [--address "Site address"]');
    return;
  }
  const pool = makePool();
  try {
    const vocab = await loadVocab(pool);
    const type = flags.type ? matchChoice(flags.type as string, allowed(vocab, 'project.project_type')) : { value: 'residential' };
    if ('error' in type) throw new UserError(`--type ${type.error}`);
    const exists = await pool.query('SELECT 1 FROM project WHERE lower(code) = lower($1)', [code]);
    if (exists.rowCount) throw new UserError(`A project with code "${code}" already exists.`);
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      let clientId: number | null = null;
      if (flags.client) clientId = (await c.query('INSERT INTO client (name) VALUES ($1) RETURNING id', [flags.client])).rows[0].id;
      const p = (await c.query(
        `INSERT INTO project (code, name, client_id, project_type, status, city, site_address) VALUES ($1, $2, $3, $4, 'active', $5, $6) RETURNING id`,
        [code, name, clientId, type.value, flags.city ?? null, flags.address ?? null])).rows[0];
      await c.query('COMMIT');
      console.log(`Project ${code} added (id ${p.id}). Next: npm run form -- --project ${code}`);
    } catch (e) {
      await c.query('ROLLBACK');
      throw e;
    } finally {
      c.release();
    }
  } finally {
    await pool.end();
  }
});
