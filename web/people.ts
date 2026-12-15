// The studio's people: everyone who can be put on a project team. Nobody is deleted: they are marked inactive.
import { Hono } from 'hono';
import { html } from 'hono/html';
import type pg from 'pg';
import { allowed, loadVocab } from '../scripts/lib/vocab.ts';
import { type Form, type Row, str } from './data.ts';
import { addButton, addDialog, dbMessage, errorBox, initials, input, okBox, page, select, textarea, type Html } from './ui.ts';

export const ROLE_HELP: Record<string, string> = {
  principal: 'runs the studio, signs off',
  project_lead: 'runs a project day to day; gets the "ready to start" alerts for tasks with no owner',
  designer: 'drawings, selections, BOQ',
  site_supervisor: 'on site: measurements, checks, vendors',
  accounts: 'payments and invoices',
};

export function peopleRoutes(pool: pg.Pool): Hono {
  const app = new Hono();
  const roles = async () => allowed(await loadVocab(pool), 'person.role');

  async function personForm(f: Form, action: string, submit: string, error?: string, withActive = false): Promise<Html> {
    return html`${errorBox(error)}
<form method="post" action="${action}" class="grid card">
  ${input('full_name', 'Full name', f.full_name, { required: true })}
  ${select('role', 'Usual role', (await roles()).map((r) => [r, `${r.replaceAll('_', ' ')}: ${ROLE_HELP[r] ?? ''}`] as [string, string]), f.role ?? 'designer')}
  ${input('email', 'Email', f.email, { type: 'email' })}
  ${input('phone', 'Phone', f.phone)}
  ${withActive ? select('is_active', 'Still with the studio?', [['true', 'yes, active'], ['false', 'no, inactive']], f.is_active ?? 'true') : ''}
  ${textarea('notes', 'Notes', f.notes)}
  <div><button>${submit}</button></div>
</form>`;
  }

  const values = (f: Form) => [str(f, 'full_name'), f.role || 'designer', str(f, 'email'), str(f, 'phone'), str(f, 'notes')];

  const ROLE_COLOR: Record<string, string> = {
    principal: 'bg-violet-50 text-violet-700', project_lead: 'bg-brand-50 text-brand-700', designer: 'bg-sky-50 text-sky-700',
    site_supervisor: 'bg-amber-50 text-amber-800', accounts: 'bg-stone-100 text-stone-600',
  };
  const AVATAR: Record<string, string> = {
    principal: 'bg-violet-100 text-violet-800', project_lead: 'bg-brand-100 text-brand-800', designer: 'bg-sky-100 text-sky-800',
    site_supervisor: 'bg-amber-100 text-amber-900', accounts: 'bg-stone-200 text-stone-700',
  };

  app.get('/', async (c) => {
    const all = (await pool.query(`
      SELECT p.*, (SELECT array_agg(pr.code ORDER BY pr.code) FROM project_member m JOIN project pr ON pr.id = m.project_id
                    WHERE m.person_id = p.id AND m.left_on IS NULL) AS projects,
             (SELECT count(*) FROM task t WHERE t.owner_person_id = p.id AND t.status NOT IN ('done','verified','cancelled')) AS open_tasks
        FROM person p ORDER BY p.is_active DESC, p.full_name`)).rows as Row[];
    const roleList = await roles();
    const only = roleList.includes(c.req.query('role') ?? '') ? c.req.query('role')! : '';
    const rows = only ? all.filter((r) => r.role === only) : all;
    const filter = (role: string, label: string, count: number) => html`<a href="/people${role ? `?role=${role}` : ''}"
 class="${role === only ? 'border-stone-900 bg-stone-900 text-white' : 'border-stone-200 bg-white text-stone-700 hover:border-stone-300'} rounded-full border px-3 py-1 text-[13px] font-medium hover:no-underline">${label} <span class="opacity-60">${count}</span></a>`;
    const cardOf = (r: Row) => html`<div class="${r.is_active ? '' : 'opacity-60'} flex flex-col rounded-xl border border-stone-200 bg-white p-4 shadow-xs">
<div class="flex items-start gap-3"><span class="${AVATAR[r.role] ?? 'bg-stone-200'} grid size-11 shrink-0 place-items-center rounded-full text-sm font-bold">${initials(r.full_name)}</span>
<div class="min-w-0 flex-1"><div class="truncate text-[15px] font-semibold">${r.full_name}</div>
<div class="mt-1 flex flex-wrap gap-1"><span class="${ROLE_COLOR[r.role] ?? 'bg-stone-100'} rounded-full px-2 py-0.5 text-[11px] font-semibold">${r.role.replaceAll('_', ' ')}</span>
${r.is_active ? '' : html`<span class="tag">inactive</span>`}</div></div>
<a class="btn light min-h-8 px-2.5 py-1 text-xs" href="/people/${r.id}">Edit</a></div>
<div class="mt-3 space-y-0.5 text-[13px] text-stone-600">${r.email ? html`<div class="truncate"><a href="mailto:${r.email}" class="text-stone-700">${r.email}</a></div>` : ''}
${r.phone ? html`<div>${r.phone}</div>` : ''}${!r.email && !r.phone ? html`<div class="text-stone-400">No contact details</div>` : ''}</div>
<div class="mt-auto flex flex-wrap items-center gap-1.5 border-t border-stone-100 pt-3 text-xs text-stone-500" style="margin-top:12px">
${r.projects?.length ? r.projects.map((code: string) => html`<a href="/projects/${encodeURIComponent(code)}" class="code hover:no-underline">${code}</a>`) : html`<span>Not on a project</span>`}
${Number(r.open_tasks) ? html`<span class="ml-auto">${r.open_tasks} open task${Number(r.open_tasks) === 1 ? '' : 's'}</span>` : ''}</div></div>`;
    const body = html`<div class="head"><div><h1>People</h1><p class="mt-0.5 mb-0 text-[13px] text-stone-500">Everyone at the studio who can be put on a project team</p></div>${addButton('Add a person')}</div>
${okBox(c.req.query('ok'))}
${all.length ? html`<div class="mb-3 flex flex-wrap gap-1.5">${filter('', 'All', all.length)}${roleList.filter((r) => all.some((x) => x.role === r)).map((r) => filter(r, r.replaceAll('_', ' '), all.filter((x) => x.role === r).length))}</div>
<div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">${rows.map(cardOf)}</div>`
  : html`<div class="rounded-xl border border-dashed border-stone-300 bg-white p-10 text-center"><p class="font-semibold">Nobody yet</p>
<p class="text-stone-500">Add the studio's people, then put them on project teams.</p>${addButton('Add a person')}</div>`}
<p class="mt-4 text-xs text-stone-500">${roleList.map((r, i) => html`${i ? ' · ' : ''}<b>${r.replaceAll('_', ' ')}</b>: ${ROLE_HELP[r] ?? ''}`)}</p>
${addDialog('Add a person', await personForm({}, '/people', 'Add person'), !all.length)}`;
    return c.html(page('People', 'people', body));
  });

  app.post('/', async (c) => {
    const f = (await c.req.parseBody()) as Form;
    try {
      await pool.query('INSERT INTO person (full_name, role, email, phone, notes) VALUES ($1,$2,$3,$4,$5)', values(f));
      return c.redirect(`/people?ok=${encodeURIComponent(`${str(f, 'full_name')} added.`)}`);
    } catch (e) {
      return c.html(page('People', 'people', html`<h1>Add a person</h1>${await personForm(f, '/people', 'Add person', dbMessage(e))}`), 400);
    }
  });

  app.get('/:id{[0-9]+}', async (c) => {
    const p = (await pool.query('SELECT * FROM person WHERE id = $1', [c.req.param('id')])).rows[0] as Row | undefined;
    if (!p) return c.notFound();
    const f: Form = Object.fromEntries(Object.entries(p).map(([k, v]) => [k, v == null ? '' : String(v)]));
    return c.html(page(p.full_name, 'people', html`<p class="small"><a href="/people">People</a> /</p><h1>${p.full_name}</h1>
${await personForm(f, `/people/${p.id}`, 'Save changes', undefined, true)}`));
  });

  app.post('/:id{[0-9]+}', async (c) => {
    const id = c.req.param('id');
    const f = (await c.req.parseBody()) as Form;
    try {
      await pool.query('UPDATE person SET full_name=$1, role=$2, email=$3, phone=$4, notes=$5, is_active=$6 WHERE id=$7', [...values(f), f.is_active !== 'false', id]);
      return c.redirect(`/people?ok=${encodeURIComponent('Saved.')}`);
    } catch (e) {
      return c.html(page('Edit person', 'people', html`<h1>Edit person</h1>${await personForm(f, `/people/${id}`, 'Save changes', dbMessage(e), true)}`), 400);
    }
  });

  return app;
}
