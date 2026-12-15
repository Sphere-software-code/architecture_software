// The studio's people: everyone who can be put on a project team. Nobody is deleted: they are marked inactive.
import { Hono } from 'hono';
import { html } from 'hono/html';
import type pg from 'pg';
import { allowed, loadVocab } from '../scripts/lib/vocab.ts';
import { type Form, type Row, str } from './data.ts';
import { dbMessage, errorBox, input, okBox, page, select, textarea, type Html } from './ui.ts';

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

  app.get('/', async (c) => {
    const rows = (await pool.query(`
      SELECT p.*, (SELECT string_agg(pr.code, ', ' ORDER BY pr.code) FROM project_member m JOIN project pr ON pr.id = m.project_id
                    WHERE m.person_id = p.id AND m.left_on IS NULL) AS projects
        FROM person p ORDER BY p.is_active DESC, p.full_name`)).rows as Row[];
    const body = html`<div class="head"><h1>People</h1><a class="btn" href="#add" onclick="document.getElementById('add').open=true">+ Add a person</a></div>
<p class="muted">Everyone at the studio who can be put on a project team. Their usual role is a default; each project can give them a different one.</p>
${okBox(c.req.query('ok'))}
${rows.length
  ? html`<table><tr><th>Name</th><th>Usual role</th><th>Email</th><th>Phone</th><th>On projects now</th><th></th></tr>
${rows.map((r) => html`<tr class="${r.is_active ? '' : 'muted'}"><td>${r.full_name}${r.is_active ? '' : ' (inactive)'}</td><td>${r.role.replaceAll('_', ' ')}</td>
<td>${r.email ?? ''}</td><td>${r.phone ?? ''}</td><td>${r.projects ?? ''}</td><td><a class="btn light" href="/people/${r.id}">Edit</a></td></tr>`)}</table>`
  : html`<p class="muted">Nobody yet. Add the studio's people below.</p>`}
<details class="box" id="add" ${rows.length ? '' : 'open'}><summary>Add a person</summary>${await personForm({}, '/people', 'Add person')}</details>`;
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
