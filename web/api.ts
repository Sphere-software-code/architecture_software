// The JSON API the React app (app/) reads and writes, mounted at /api.
//
// Every request has already passed web/session.ts: signed in, and allowed for this role, judged exactly as the page
// with the same address without /api. So /api/projects/SPH-1/tasks/4/status gets the checks the old form post to
// /projects/SPH-1/tasks/4/status had (a designer may move only their own task, and so on). Keep those address shapes.
//
// Writes are JSON (or multipart for uploads); anything else is refused, so another site can't post a plain form here.
// Each part of the app adds its own routes from its own file in web/api/.
import { Hono } from 'hono';
import type pg from 'pg';
import type { LocalStore } from '../scripts/lib/storage.ts';
import type { FileService } from './file-service.ts';
import { meApi } from './api/me.ts';
import { projectsApi } from './api/projects.ts';
import { peopleVendorsApi } from './api/people-vendors.ts';
import { projectBasicsApi } from './api/project-basics.ts';
import { siteApi } from './api/site.ts';
import { tasksApi } from './api/tasks.ts';
import { drawingsApi } from './api/drawings.ts';
import { approvalsApi } from './api/approvals.ts';

export interface ApiDeps { pool: pg.Pool; store: LocalStore; files: FileService }

export function apiRoutes(deps: ApiDeps): Hono {
  const api = new Hono();
  api.use('*', async (c, next) => {
    if (c.req.method !== 'GET' && c.req.method !== 'HEAD') {
      const type = c.req.header('content-type') ?? '';
      if (!type.startsWith('application/json') && !type.startsWith('multipart/form-data')) return c.json({ error: 'Send JSON.' }, 415);
    }
    await next();
    if (!c.res.headers.has('cache-control')) c.header('Cache-Control', 'no-store');
  });
  for (const add of [meApi, projectsApi, peopleVendorsApi, projectBasicsApi, siteApi, tasksApi, drawingsApi, approvalsApi]) add(api, deps);
  api.all('*', (c) => c.json({ error: 'There is nothing at this address.' }, 404));
  return api;
}
