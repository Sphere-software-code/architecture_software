// The website. Private: it listens on 127.0.0.1 only, so it is reached through an SSH tunnel.
//   npm run web                      -> http://127.0.0.1:8181 on this server
//   npm run web -- --test            -> same, on the test database
import { Hono } from 'hono';
import type pg from 'pg';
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
import { addSession } from './session.ts';
import { current } from './access.ts';
import { todayRoutes } from './today.ts';

const port = Number(process.env.WEB_PORT || 8181);
const url = databaseUrl();
const pool = makePool(url);
// Who is acting: before a request uses a connection, the connection is told who is signed in (app.person_id, read
// by current_actor()), so the change log and "ticked by" record them; nobody signed in clears it. This runs in the
// request's own flow (after the connection is handed over), never in a pool event, which can fire while another
// request is running. A connection is only told again when the person changes.
type ActorClient = pg.PoolClient & { actorId?: string };
const rawConnect = pool.connect.bind(pool) as () => Promise<pg.PoolClient>;
pool.connect = (async () => {
  const c = (await rawConnect()) as ActorClient;
  const id = String(current()?.me.id ?? '');
  if (c.actorId !== id) {
    try { await c.query(`SELECT set_config('app.person_id', $1, false)`, [id]); c.actorId = id; } catch (e) { c.release(); throw e; }
  }
  return c;
}) as unknown as typeof pool.connect;
pool.query = (async (...args: unknown[]) => {
  const c = await (pool.connect as unknown as () => Promise<pg.PoolClient>)();
  try { return await (c.query as unknown as (...a: unknown[]) => Promise<unknown>)(...args); } finally { c.release(); }
}) as unknown as typeof pool.query;

const app = new Hono();
// A testing site on a public address: ask search engines to stay out (12-15), and keep pages out of other sites' frames.
app.use('*', async (c, next) => {
  await next();
  c.header('X-Robots-Tag', 'noindex, nofollow');
  c.header('X-Frame-Options', 'DENY');
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Referrer-Policy', 'same-origin');
});
app.get('/robots.txt', (c) => c.text('User-agent: *\nDisallow: /\n'));
app.get('/app.css', (c) => c.body(APP_CSS, 200, { 'content-type': 'text/css; charset=utf-8', 'cache-control': 'public, max-age=31536000, immutable' }));
if (!APP_CSS) console.warn('web/public/app.css is missing: run `npm run css` (npm run web does it for you).');
// The two typefaces the studio site uses, served from their npm packages.
const FONT_DIRS = ['../node_modules/@fontsource-variable/geist/files/', '../node_modules/@fontsource-variable/geist-mono/files/'];
app.get('/fonts/:file{[a-z0-9-]+\\.woff2}', async (c) => {
  for (const dir of FONT_DIRS) {
    try {
      const body = await readFile(new URL(dir + c.req.param('file'), import.meta.url));
      return c.body(body, 200, { 'content-type': 'font/woff2', 'cache-control': 'public, max-age=31536000, immutable' });
    } catch { /* try the next folder */ }
  }
  return c.notFound();
});
// Sign-in, then the check on every request below it: who is asking and what their role may see and change.
addSession(app, pool);
app.get('/', (c) => c.redirect('/today'));
todayRoutes(app, pool);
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
  // A number too big for its column, or not a number at all, in an address: that page can't exist.
  const code = (err as { code?: string }).code;
  if (code === '22003' || code === '22P02') return c.text('Not found: there is no such record.', 404);
  console.error(err);
  return c.text(`Something went wrong: ${err.message}`, 500);
});

serve({ fetch: app.fetch, port, hostname: '127.0.0.1' }, () => {
  console.log(`Architecture software on http://127.0.0.1:${port} (database ${dbName(url)})`);
});
