// The website. Private: it listens on 127.0.0.1 only, so it is reached through an SSH tunnel.
//   npm run web                      -> http://127.0.0.1:8181 on this server
//   npm run web -- --test            -> same, on the test database
import { Hono } from 'hono';
import { serve } from '@hono/node-server';
import { databaseUrl, dbName, makePool } from '../scripts/db.ts';
import { projectRoutes } from './projects.ts';
import { peopleRoutes } from './people.ts';

const port = Number(process.env.WEB_PORT || 8181);
const url = databaseUrl();
const pool = makePool(url);

const app = new Hono();
app.get('/', (c) => c.redirect('/projects'));
app.route('/projects', projectRoutes(pool));
app.route('/people', peopleRoutes(pool));
app.onError((err, c) => {
  console.error(err);
  return c.text(`Something went wrong: ${err.message}`, 500);
});

serve({ fetch: app.fetch, port, hostname: '127.0.0.1' }, () => {
  console.log(`Architecture software on http://127.0.0.1:${port} (database ${dbName(url)})`);
});
