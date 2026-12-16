// Sign-in by picking who you are (no password: the site is reached only through an SSH tunnel), and the check on
// every request: who is asking, which projects they may open, and whether their role may change what they post.
import type { Context, Hono } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { html } from 'hono/html';
import type pg from 'pg';
import { ACCESS, ROLE_ORDER, accessOf, checkProjectRequest, checkTopRequest, requestCtx, visibleProjectIds, type Me, type Verdict } from './access.ts';
import { findProject } from './data.ts';
import { PWA_OPEN } from './pwa.ts';

const say = (url: string, kind: 'ok' | 'err', msg: string) => `${url}${url.includes('?') ? '&' : '?'}${kind}=${encodeURIComponent(msg)}`;
import { avatar, bare, errorBox, page } from './ui.ts';

const COOKIE = 'as_person';
/** The person id in the sign-in cookie, or 0 when it is missing or not a sane id (forged cookies get the sign-in page, not an error). */
const cookieId = (v: string | undefined) => (v && /^[1-9][0-9]{0,14}$/.test(v) ? Number(v) : 0);
/** Paths open before signing in. */
const OPEN = (path: string) => path === '/signin' || path === '/signin/first' || path === '/app.css' || path.startsWith('/fonts/') || path.startsWith('/app/assets/') || PWA_OPEN(path);

/** Where a refused change goes back to: the page it came from on this site, else the section's own page. */
function backPath(c: Context, fallback: string): string {
  const ref = c.req.header('referer');
  if (ref) {
    try {
      const u = new URL(ref);
      if (u.host === new URL(c.req.url).host) {
        u.searchParams.delete('ok');
        u.searchParams.delete('err');
        return u.pathname + u.search;
      }
    } catch { /* fall through */ }
  }
  return fallback;
}

export function addSession(app: Hono, pool: pg.Pool): void {
  app.get('/signin', async (c) => {
    const people = (await pool.query('SELECT id, full_name, role FROM person WHERE is_active ORDER BY full_name')).rows as Me[];
    const signedIn = cookieId(getCookie(c, COOKIE)) || null;
    const groups = ROLE_ORDER.map((r) => [r, people.filter((x) => x.role === r)] as const).filter(([, list]) => list.length);
    const body = html`<div class="mb-8 flex items-center gap-3"><span class="display grid size-10 place-items-center rounded-lg bg-accent text-[14px] text-on-accent">AS</span>
<span class="display text-[19px]">Architecture software</span></div>
<h1 class="text-[34px]">Who are you?</h1>
<p class="-mt-2 max-w-[60ch] text-muted">Pick your name. Each role sees its own screens and can change only what that role looks after.
There is no password: only people with access to the studio's server can open this site.</p>
${errorBox(c.req.query('err'))}
${people.length ? html`${groups.map(([role, list]) => html`<section class="mt-7">
<div class="mb-2.5 flex flex-wrap items-baseline gap-x-3"><span class="label-mono">${ACCESS[role].label}</span><span class="text-[13px] text-muted">${ACCESS[role].short}</span></div>
<div class="grid gap-2 sm:grid-cols-2">${list.map((x) => html`<form method="post" action="/signin" class="m-0"><input type="hidden" name="person_id" value="${x.id}">
<button class="light h-auto min-h-16 w-full justify-start gap-3 px-3.5 py-3 text-left">${avatar(x.full_name)}<span class="min-w-0 flex-1">
<span class="block truncate text-[15px] font-semibold">${x.full_name}</span><span class="block text-[13px] font-normal text-muted">${ACCESS[role].label}</span></span>
${Number(x.id) === signedIn ? html`<span class="pill tone-info">Signed in</span>` : ''}</button></form>`)}</div></section>`)}`
  : html`<div class="sheet mt-6 p-5"><h3 class="mb-1">Nobody at the studio yet</h3><p class="text-muted">Add yourself as the owner to start. You can add everyone else on the People page.</p>
<form method="post" action="/signin/first" class="mt-3 flex max-w-md gap-2"><input name="full_name" required placeholder="Your full name"><button>Start</button></form></div>`}`;
    return c.html(bare('Sign in', body));
  });

  app.post('/signin', async (c) => {
    const f = await c.req.parseBody();
    const me = (await pool.query('SELECT id FROM person WHERE id = $1 AND is_active', [Number(f.person_id) || 0])).rows[0];
    if (!me) return c.redirect(say('/signin', 'err', 'That person is not on the studio list any more.'));
    setCookie(c, COOKIE, String(me.id), { path: '/', httpOnly: true, sameSite: 'Lax', maxAge: 60 * 60 * 24 * 60 });
    return c.redirect('/today');
  });

  app.post('/signin/first', async (c) => {
    const f = await c.req.parseBody();
    const name = String(f.full_name ?? '').trim();
    const someone = (await pool.query('SELECT 1 FROM person WHERE is_active LIMIT 1')).rowCount;
    if (someone) return c.redirect('/signin');
    if (!name) return c.redirect(say('/signin', 'err', 'Type your name.'));
    const id = (await pool.query("INSERT INTO person (full_name, role) VALUES ($1, 'principal') RETURNING id", [name])).rows[0].id;
    setCookie(c, COOKIE, String(id), { path: '/', httpOnly: true, sameSite: 'Lax', maxAge: 60 * 60 * 24 * 60 });
    return c.redirect('/today');
  });

  app.get('/signout', (c) => {
    deleteCookie(c, COOKIE, { path: '/' });
    return c.redirect('/signin');
  });

  app.use('*', async (c, next) => {
    if (OPEN(c.req.path)) return next();
    // The React app's API (web/api.ts) is judged exactly as the page with the same address: /api/projects/X/tasks is
    // /projects/X/tasks. Its answers are JSON: 401 when nobody is signed in, 403 with the reason when the role may not.
    const api = c.req.path === '/api' || c.req.path.startsWith('/api/');
    const path = api ? c.req.path.slice(4) || '/' : c.req.path;
    const id = cookieId(getCookie(c, COOKIE));
    const me = id ? ((await pool.query('SELECT id, full_name, role FROM person WHERE id = $1 AND is_active', [id])).rows[0] as Me | undefined) : undefined;
    if (!me) return api ? c.json({ error: 'Pick who you are first.', signin: true }, 401) : c.redirect('/signin');
    me.id = Number(me.id);
    const access = accessOf(me.role);
    const projectIds = await visibleProjectIds(pool, me, access);
    const today = Number((await pool.query(`
      SELECT count(*) FROM task t WHERE t.status NOT IN ('done','verified','cancelled') AND ($2::bigint[] IS NULL OR t.project_id = ANY($2))
         AND (t.owner_person_id = $1 OR EXISTS (SELECT 1 FROM task_todo td WHERE td.task_id = t.id AND td.done_at IS NULL AND td.person_id = $1))`,
      [me.id, projectIds])).rows[0].count);
    const ctx = { me, access, projectIds, readOnly: true, counts: { today } };

    return requestCtx.run(ctx, async () => {
      const write = c.req.method !== 'GET' && c.req.method !== 'HEAD';
      const m = /^\/projects\/([^/]+)(?:\/(.*))?$/.exec(path);
      let verdict: Verdict;
      let fallback = '/today';
      if (m) {
        const p = await findProject(pool, decodeURIComponent(m[1]));
        fallback = p ? `/projects/${encodeURIComponent(p.code)}` : '/projects';
        if (p && projectIds && !projectIds.includes(Number(p.id))) {
          if (api) return c.json({ error: `You are not on the team of ${p.name}, so you can't open it. The project lead can add you to its team.`, notYours: true }, 403);
          return c.html(page('Not your project', 'projects', html`<h1>Not one of your projects</h1>
<p class="text-muted">You are not on the team of <b>${p.name}</b>, so you can't open it. The project lead can add you to its team.</p>
<p><a href="/projects">Your projects</a></p>`), 403);
        }
        verdict = p ? await checkProjectRequest(access, c.req.method, m[2] ?? '', async (no) =>
          !!(await pool.query('SELECT 1 FROM task WHERE project_id = $1 AND task_no = $2 AND owner_person_id = $3', [p.id, Number(no), me.id])).rowCount,
          async (no, todoId) => !!(await pool.query(`SELECT 1 FROM task_todo td JOIN task t ON t.id = td.task_id
             WHERE t.project_id = $1 AND t.task_no = $2 AND td.id = $3 AND coalesce(td.person_id, t.owner_person_id) = $4`, [p.id, Number(no), Number(todoId), me.id])).rowCount)
          : { ok: true, readOnly: true };
      } else {
        verdict = checkTopRequest(access, c.req.method, path);
      }
      if (!verdict.ok) {
        if (api) return c.json({ error: verdict.why }, 403);
        if (write) return c.redirect(say(backPath(c, fallback), 'err', verdict.why));
        return c.html(page('Not open to you', 'projects', html`<h1>Not open to you</h1><p class="text-muted">${verdict.why}</p>
<p><a href="${fallback}">Go back</a></p>`), 403);
      }
      ctx.readOnly = verdict.readOnly;
      await next();
    });
  });
}

