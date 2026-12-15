// Section 1: projects. List, add, edit, and a project page that shows every part a project has.
import { Hono } from 'hono';
import { html } from 'hono/html';
import type pg from 'pg';
import { allowed, loadVocab, type Vocab } from '../scripts/lib/vocab.ts';
import { dbMessage, errorBox, fmtDate, input, okBox, page, select, textarea, type Html } from './ui.ts';
import { findProject as lookup } from './data.ts';
import { addTeamRoutes } from './team.ts';
import { addStageRoutes } from './stages.ts';
import { addVisitRoutes } from './visits.ts';
import { addRoomRoutes } from './rooms.ts';
import { addTaskRoutes } from './tasks.ts';
import { addProjectVendorRoutes } from './vendors.ts';
import { addDrawingRoutes } from './drawings.ts';

type Form = Record<string, string>;
const str = (f: Form, k: string) => (f[k] ?? '').trim() || null;

/** Each part of a project, in the order the screens for them will be built. */
const PARTS: { key: string; title: string; what: string; sql: string; href?: string }[] = [
  { key: 'team', title: 'Team', what: 'Who from the studio works on it, and in what role. Task owners must be on the team.', sql: 'SELECT count(*) FROM project_member WHERE project_id = $1 AND left_on IS NULL', href: 'team' },
  { key: 'stages', title: 'Stages done', what: 'The 10 stages (Brief → Handover) with planned and actual dates, and a timeline.', sql: `SELECT count(*) FROM project_stage WHERE project_id = $1 AND status IN ('done','skipped')`, href: 'stages' },
  { key: 'visits', title: 'Site visits', what: 'Each trip to site. Measurements and problems are recorded against a visit.', sql: 'SELECT count(*) FROM site_visit WHERE project_id = $1', href: 'visits' },
  { key: 'spaces', title: 'Rooms', what: 'Rooms and areas with their sizes in mm; area in sq ft is worked out.', sql: 'SELECT count(*) FROM space WHERE project_id = $1', href: 'rooms' },
  { key: 'measurements', title: 'Measurements', what: 'Every number taken on site, with the text as typed (14\'6") and how it was measured.', sql: 'SELECT count(*) FROM measurement WHERE project_id = $1', href: 'measurements' },
  { key: 'observations', title: 'Open problems', what: 'Cracks, damp, leaks... with severity and the action needed.', sql: `SELECT count(*) FROM observation WHERE project_id = $1 AND status IN ('open','in_progress')`, href: 'problems' },
  { key: 'tasks', title: 'Tasks', what: 'The order of work (31 steps from brief to handover, from a template), with the rule that a step waits for its prerequisites.', sql: 'SELECT count(*) FROM task WHERE project_id = $1', href: 'tasks' },
  { key: 'vendors', title: 'Vendors on tasks', what: 'Which vendor does, checks or approves each task; a vendor must have that trade.', sql: 'SELECT count(DISTINCT task_id) FROM task_participant WHERE project_id = $1 AND vendor_id IS NOT NULL', href: 'vendors' },
  { key: 'drawings', title: 'Drawings', what: 'The drawing register: sheets and revisions; site works only from the one revision issued for construction (GFC).', sql: 'SELECT count(*) FROM drawing WHERE project_id = $1', href: 'drawings' },
  { key: 'approvals', title: 'Approvals', what: 'Client sign-offs on layout, design and BOQ, and drawing approvals.', sql: 'SELECT count(*) FROM approval WHERE project_id = $1' },
  { key: 'boq', title: 'BOQ', what: 'Bill of quantities: lines by room and trade, qty × rate.', sql: 'SELECT count(*) FROM boq_item WHERE project_id = $1' },
  { key: 'messages', title: 'Messages', what: 'The project thread: app, WhatsApp, email and call notes.', sql: 'SELECT count(*) FROM message WHERE project_id = $1' },
  { key: 'files', title: 'Files', what: 'Photos, drawings and documents, with previews (later).', sql: 'SELECT count(*) FROM file WHERE project_id = $1' },
  { key: 'imports', title: 'Imports', what: 'Every form session, Excel upload or pasted note, so each row can be traced to where it came from.', sql: 'SELECT count(*) FROM intake_batch WHERE project_id = $1' },
];

export function projectRoutes(pool: pg.Pool): Hono {
  const app = new Hono();
  let vocab: Vocab | null = null;
  const getVocab = async () => (vocab ??= await loadVocab(pool));

  const clients = async () => (await pool.query('SELECT id, name FROM client ORDER BY name')).rows as { id: number; name: string }[];

  async function projectForm(f: Form, action: string, submit: string, error?: string): Promise<Html> {
    const vc = await getVocab();
    const cl = await clients();
    return html`${errorBox(error)}
<form method="post" action="${action}" class="grid card">
  ${input('code', 'Code (short, unique)', f.code, { required: true, placeholder: 'SPH-1' })}
  ${input('name', 'Project name', f.name, { required: true, placeholder: 'Sharma residence, Bandra' })}
  ${select('client_id', 'Client', cl.map((c) => [String(c.id), c.name] as [string, string]), f.client_id, { blank: '(none / new below)' })}
  ${input('new_client', 'or a new client', f.new_client, { placeholder: 'Client name' })}
  ${select('project_type', 'Type', allowed(vc, 'project.project_type'), f.project_type ?? 'residential')}
  ${select('status', 'Status', allowed(vc, 'project.status'), f.status ?? 'active')}
  ${input('city', 'City', f.city)}
  ${input('site_address', 'Site address', f.site_address)}
  ${input('carpet_area_sqft', 'Carpet area (sq ft)', f.carpet_area_sqft, { type: 'number', step: '0.01' })}
  ${input('budget_amount', 'Budget (₹)', f.budget_amount, { type: 'number', step: '0.01' })}
  ${input('start_date', 'Start date', f.start_date, { type: 'date' })}
  ${input('target_handover_date', 'Target handover', f.target_handover_date, { type: 'date' })}
  ${textarea('notes', 'Notes', f.notes)}
  <div><button>${submit}</button></div>
</form>`;
  }

  /** Writes the form into project (insert when id is null). Returns the project code. */
  async function save(f: Form, id: number | null): Promise<string> {
    const code = str(f, 'code');
    const name = str(f, 'name');
    if (!code || !name) throw new Error('Code and project name are required.');
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      let clientId: number | null = f.client_id ? Number(f.client_id) : null;
      const newClient = str(f, 'new_client');
      if (newClient) clientId = (await c.query('INSERT INTO client (name) VALUES ($1) RETURNING id', [newClient])).rows[0].id;
      const values = [code, name, clientId, f.project_type || 'residential', f.status || 'active', str(f, 'city'), str(f, 'site_address'),
        str(f, 'carpet_area_sqft'), str(f, 'budget_amount'), str(f, 'start_date'), str(f, 'target_handover_date'), str(f, 'notes')];
      if (id == null) {
        await c.query(`INSERT INTO project (code, name, client_id, project_type, status, city, site_address, carpet_area_sqft, budget_amount,
                         start_date, target_handover_date, notes) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`, values);
      } else {
        await c.query(`UPDATE project SET code=$1, name=$2, client_id=$3, project_type=$4, status=$5, city=$6, site_address=$7,
                         carpet_area_sqft=$8, budget_amount=$9, start_date=$10, target_handover_date=$11, notes=$12 WHERE id=$13`, [...values, id]);
      }
      await c.query('COMMIT');
      return code;
    } catch (e) {
      await c.query('ROLLBACK');
      throw e;
    } finally {
      c.release();
    }
  }

  const findProject = (code: string) => lookup(pool, code);

  app.get('/', async (c) => {
    const rows = (await pool.query(`
      SELECT p.code, p.name, p.status, p.project_type, p.city, c.name AS client,
             (SELECT count(*) FROM space s WHERE s.project_id = p.id) AS rooms,
             (SELECT count(*) FROM site_visit v WHERE v.project_id = p.id) AS visits,
             (SELECT count(*) FROM task t WHERE t.project_id = p.id) AS tasks
        FROM project p LEFT JOIN client c ON c.id = p.client_id ORDER BY p.id DESC`)).rows;
    const body = html`<h1>Projects</h1>
${okBox(c.req.query('ok'))}
${rows.length
  ? html`<table><tr><th>Code</th><th>Name</th><th>Client</th><th>City</th><th>Type</th><th>Status</th><th>Rooms</th><th>Visits</th><th>Tasks</th></tr>
${rows.map((r) => html`<tr><td><a href="/projects/${encodeURIComponent(r.code)}">${r.code}</a></td><td>${r.name}</td><td>${r.client ?? ''}</td>
<td>${r.city ?? ''}</td><td>${r.project_type}</td><td>${r.status.replaceAll('_', ' ')}</td><td>${r.rooms}</td><td>${r.visits}</td><td>${r.tasks}</td></tr>`)}</table>`
  : html`<p class="muted">No projects yet. Add your first one below.</p>`}
<h2>Add a project</h2>
${await projectForm({}, '/projects', 'Add project')}`;
    return c.html(page('Projects', 'projects', body));
  });

  app.post('/', async (c) => {
    const f = (await c.req.parseBody()) as Form;
    try {
      const code = await save(f, null);
      return c.redirect(`/projects/${encodeURIComponent(code)}?ok=${encodeURIComponent('Project added.')}`);
    } catch (e) {
      return c.html(page('Projects', 'projects', html`<h1>Add a project</h1>${await projectForm(f, '/projects', 'Add project', dbMessage(e))}`), 400);
    }
  });

  app.get('/:code', async (c) => {
    const p = await findProject(c.req.param('code'));
    if (!p) return c.html(page('Not found', 'projects', html`<p>No project with that code. <a href="/projects">All projects</a></p>`), 404);
    const counts = await Promise.all(PARTS.map(async (part) => Number((await pool.query(part.sql, [p.id])).rows[0].count)));
    const nextPart = PARTS.findIndex((part) => !part.href);
    const money = (n: string | null) => (n == null ? '' : `₹${Number(n).toLocaleString('en-IN')}`);
    const body = html`<p class="small"><a href="/projects">Projects</a> /</p>
<h1>${p.code} · ${p.name}</h1>
${okBox(c.req.query('ok'))}
<div class="card"><dl>
  <dt>Client</dt><dd>${p.client_name ?? '—'}</dd>
  <dt>Type</dt><dd>${p.project_type}</dd>
  <dt>Status</dt><dd>${p.status.replaceAll('_', ' ')}</dd>
  <dt>Site</dt><dd>${[p.site_address, p.city].filter(Boolean).join(', ') || '—'}</dd>
  <dt>Carpet area</dt><dd>${p.carpet_area_sqft ? `${Number(p.carpet_area_sqft)} sq ft` : '—'}</dd>
  <dt>Budget</dt><dd>${money(p.budget_amount) || '—'}</dd>
  <dt>Dates</dt><dd>${p.start_date ? `start ${fmtDate(p.start_date)}` : ''}${p.target_handover_date ? ` · handover ${fmtDate(p.target_handover_date)}` : ''}${!p.start_date && !p.target_handover_date ? '—' : ''}</dd>
  <dt>Notes</dt><dd>${p.notes ?? '—'}</dd>
</dl><p style="margin:14px 0 0"><a class="btn light" href="/projects/${encodeURIComponent(p.code)}/edit">Edit details</a></p></div>

<h2>What a project holds</h2>
<p class="muted small">Every part below is already in the database with its rules. The screens come one at a time, in this order.</p>
<div class="parts">
${PARTS.map((part, i) => html`<div class="part"><div><span class="n">${counts[i]}</span> <b>${part.title}</b></div>
<div class="small muted">${part.what}</div>
<div style="margin-top:6px">${part.href
  ? html`<a class="btn light" href="/projects/${encodeURIComponent(p.code)}/${part.href}">Open</a>`
  : html`<span class="tag ${i === nextPart ? 'next' : ''}">${i === nextPart ? 'next screen' : 'screen later'}</span>`}</div></div>`)}
</div>`;
    return c.html(page(p.code, 'projects', body));
  });

  app.get('/:code/edit', async (c) => {
    const p = await findProject(c.req.param('code'));
    if (!p) return c.notFound();
    const iso = (d: Date | null) => (d ? d.toLocaleDateString('sv-SE') : '');
    const f: Form = Object.fromEntries(Object.entries({
      ...p, client_id: p.client_id ?? '', start_date: iso(p.start_date), target_handover_date: iso(p.target_handover_date),
    }).map(([k, val]) => [k, val == null ? '' : String(val)]));
    return c.html(page(`Edit ${p.code}`, 'projects', html`<p class="small"><a href="/projects">Projects</a> / <a href="/projects/${encodeURIComponent(p.code)}">${p.code}</a> /</p>
<h1>Edit ${p.code}</h1>${await projectForm(f, `/projects/${encodeURIComponent(p.code)}/edit`, 'Save changes')}`));
  });

  app.post('/:code/edit', async (c) => {
    const p = await findProject(c.req.param('code'));
    if (!p) return c.notFound();
    const f = (await c.req.parseBody()) as Form;
    try {
      const code = await save(f, p.id);
      return c.redirect(`/projects/${encodeURIComponent(code)}?ok=${encodeURIComponent('Saved.')}`);
    } catch (e) {
      return c.html(page(`Edit ${p.code}`, 'projects', html`<h1>Edit ${p.code}</h1>${await projectForm(f, `/projects/${encodeURIComponent(p.code)}/edit`, 'Save changes', dbMessage(e))}`), 400);
    }
  });

  addTeamRoutes(app, pool);
  addStageRoutes(app, pool);
  addVisitRoutes(app, pool);
  addRoomRoutes(app, pool);
  addTaskRoutes(app, pool);
  addProjectVendorRoutes(app, pool);
  addDrawingRoutes(app, pool);
  return app;
}
