// The website. Private: it listens on 127.0.0.1 only, so it is reached through an SSH tunnel.
//   npm run web                      -> http://127.0.0.1:8181 on this server
//   npm run web -- --test            -> same, on the test database
import { Hono } from 'hono';
import { serve } from '@hono/node-server';
import { databaseUrl, dbName, makePool } from '../scripts/db.ts';
import { projectRoutes } from './projects.ts';
import { peopleRoutes } from './people.ts';
import { vendorRoutes } from './vendors.ts';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildTemplate } from '../scripts/excel-template.ts';
import { vocabOf } from './intake-web.ts';
import { APP_CSS } from './ui.ts';

const port = Number(process.env.WEB_PORT || 8181);
const url = databaseUrl();
const pool = makePool(url);

const app = new Hono();
app.get('/', (c) => c.redirect('/projects'));
app.get('/app.css', (c) => c.body(APP_CSS, 200, { 'content-type': 'text/css; charset=utf-8', 'cache-control': 'public, max-age=31536000, immutable' }));
if (!APP_CSS) console.warn('web/public/app.css is missing: run `npm run css` (npm run web does it for you).');
app.route('/projects', projectRoutes(pool));
app.route('/people', peopleRoutes(pool));
app.route('/vendors', vendorRoutes(pool));
app.get('/intake-template.xlsx', async (c) => {
  const dir = await mkdtemp(join(tmpdir(), 'intake-'));
  try {
    const file = join(dir, 'intake-template.xlsx');
    await buildTemplate(await vocabOf(pool), file);
    return c.body(await readFile(file), 200, {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': 'attachment; filename="intake-template.xlsx"',
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
app.onError((err, c) => {
  console.error(err);
  return c.text(`Something went wrong: ${err.message}`, 500);
});

serve({ fetch: app.fetch, port, hostname: '127.0.0.1' }, () => {
  console.log(`Architecture software on http://127.0.0.1:${port} (database ${dbName(url)})`);
});
