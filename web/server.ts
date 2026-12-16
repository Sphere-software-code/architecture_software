// The website: the JSON API (web/api.ts) and the React app that draws every screen (app/, served by web/spa.ts).
// It listens on 127.0.0.1 only; the always-on service (port 8210) is published through the Cloudflare tunnel.
//   npm run web                      -> http://127.0.0.1:8181 on this server
//   npm run web -- --test            -> same, on the test database
import { Hono } from 'hono';
import pg from 'pg';
import { serve } from '@hono/node-server';
import { databaseUrl, dbName, makePool } from '../scripts/db.ts';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LocalStore } from '../scripts/lib/storage.ts';
import { buildTemplate } from '../scripts/excel-template.ts';
import { vocabOf } from './api/lib.ts';
import { apiRoutes } from './api.ts';
import { fileService } from './file-service.ts';
import { spaAssets, spaPages } from './spa.ts';
import { APP_CSS } from './ui.ts';
import { addSession } from './session.ts';
import { current } from './access.ts';
import { pwaRoutes } from './pwa.ts';

// Dates (Postgres DATE) travel as they are stored, 'YYYY-MM-DD', never as a Date at midnight in some time zone.
pg.types.setTypeParser(1082, (v: string) => v);

const port = Number(process.env.WEB_PORT || 8181);
const url = databaseUrl();
const pool = makePool(url);
// Uploaded files: UPLOADS_DIR (the always-on service: /var/lib/architecture_software/uploads), else uploads/ in the
// repo; the test database always gets its own folder, uploads-test/.
const testing = process.argv.includes('--test');
const store = new LocalStore(testing ? fileURLToPath(new URL('../uploads-test', import.meta.url))
  : process.env.UPLOADS_DIR || fileURLToPath(new URL('../uploads', import.meta.url)));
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
app.get('/favicon.ico', (c) => c.body(null, 204, { 'cache-control': 'public, max-age=86400' }));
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
// The in-browser viewers (built by `npm run client`), web-ifc's WebAssembly, and a TrueType font for text in DXFs.
const VIEWER: Record<string, [string, string]> = {
  'dxf.js': ['./public/viewer/dxf.js', 'text/javascript'], 'dxf-worker.js': ['./public/viewer/dxf-worker.js', 'text/javascript'],
  'ifc.js': ['./public/viewer/ifc.js', 'text/javascript'], 'web-ifc.wasm': ['../node_modules/web-ifc/web-ifc.wasm', 'application/wasm'],
  'font.ttf': ['file:///usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', 'font/ttf'],
};
app.get('/viewer/:file', async (c) => {
  const v = VIEWER[c.req.param('file')];
  if (!v) return c.notFound();
  try {
    return c.body(await readFile(new URL(v[0], import.meta.url)), 200, { 'content-type': v[1], 'cache-control': 'public, max-age=3600' });
  } catch { return c.text('Not built: run npm run client', 404); }
});
// Install as an app: manifest, icons, service worker and the no-connection page, open before signing in.
pwaRoutes(app);
// The React app's own files (they hold no data).
spaAssets(app);
// Sign-in, then the check on every request below it: who is asking and what their role may see and change.
addSession(app, pool);
app.get('/', (c) => c.redirect('/today'));
// One per server: saves uploads and makes their previews in the background (picks up waiting ones after a restart).
const files = fileService(pool, store);
app.route('/api', apiRoutes({ pool, store, files }));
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
// Every other address is a screen of the React app (last, so the routes above come first).
// File downloads moved to /api with the React app: old links (saved, shared, in alerts) still lead to the file.
app.get('/projects/:code/files/:id{[0-9]+}/:kind{original|preview|thumb}', (c) => c.redirect(`/api${c.req.path}${new URL(c.req.url).search}`, 301));
spaPages(app);
app.onError((err, c) => {
  // A number too big for its column, or not a number at all, in an address: that page can't exist.
  const code = (err as { code?: string }).code;
  const api = c.req.path.startsWith('/api/');
  if (code === '22003' || code === '22P02') return api ? c.json({ error: "This record doesn't exist." }, 404) : c.text("Not found. This record doesn't exist.", 404);
  console.error(err);
  return api ? c.json({ error: `Something went wrong. ${err.message}` }, 500) : c.text(`Something went wrong. ${err.message}`, 500);
});

serve({ fetch: app.fetch, port, hostname: '127.0.0.1' }, () => {
  console.log(`Architecture software on http://127.0.0.1:${port} (database ${dbName(url)})`);
});
