// Section 1: projects. List, add, edit, and a project page that shows every part a project has.
import { Hono } from 'hono';
import { html } from 'hono/html';
import type pg from 'pg';
import { allowed, loadVocab, type Vocab } from '../scripts/lib/vocab.ts';
import { dbMessage, errorBox, fmtDate, input, okBox, page, select, textarea, type Html, projectBar } from './ui.ts';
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
  { key: 'team', title: 'Team', what: 'Who from the studio works on it.', sql: 'SELECT count(*) FROM project_member WHERE project_id = $1 AND left_on IS NULL', href: 'team' },
  { key: 'stages', title: 'Stages done', what: 'Brief to handover, with planned and actual dates.', sql: `SELECT count(*) FROM project_stage WHERE project_id = $1 AND status IN ('done','skipped')`, href: 'stages' },
  { key: 'visits', title: 'Site visits', what: 'Trips to site, with what was measured and found.', sql: 'SELECT count(*) FROM site_visit WHERE project_id = $1', href: 'visits' },
  { key: 'spaces', title: 'Rooms', what: 'Rooms with their sizes and area.', sql: 'SELECT count(*) FROM space WHERE project_id = $1', href: 'rooms' },
  { key: 'measurements', title: 'Measurements', what: 'Every size taken on site.', sql: 'SELECT count(*) FROM measurement WHERE project_id = $1', href: 'measurements' },
  { key: 'observations', title: 'Open problems', what: 'Cracks, damp, leaks, and what to do about them.', sql: `SELECT count(*) FROM observation WHERE project_id = $1 AND status IN ('open','in_progress')`, href: 'problems' },
  { key: 'tasks', title: 'Tasks', what: 'The order of work: a step waits for the ones before it.', sql: 'SELECT count(*) FROM task WHERE project_id = $1', href: 'tasks' },
  { key: 'vendors', title: 'Vendors on tasks', what: 'Which vendor is on which task.', sql: 'SELECT count(DISTINCT task_id) FROM task_participant WHERE project_id = $1 AND vendor_id IS NOT NULL', href: 'vendors' },
  { key: 'drawings', title: 'Drawings', what: 'Revisions, and the one issued for construction.', sql: 'SELECT count(*) FROM drawing WHERE project_id = $1', href: 'drawings' },
  { key: 'approvals', title: 'Approvals', what: 'Client sign-offs on layout, design, BOQ and drawings.', sql: 'SELECT count(*) FROM approval WHERE project_id = $1' },
  { key: 'boq', title: 'BOQ', what: 'Bill of quantities: qty × rate by room and trade.', sql: 'SELECT count(*) FROM boq_item WHERE project_id = $1' },
  { key: 'messages', title: 'Messages', what: 'App, WhatsApp, email and call notes.', sql: 'SELECT count(*) FROM message WHERE project_id = $1' },
  { key: 'files', title: 'Files', what: 'Photos, drawings and documents.', sql: 'SELECT count(*) FROM file WHERE project_id = $1' },
  { key: 'imports', title: 'Imports', what: 'Every paste, Excel upload and form session.', sql: 'SELECT count(*) FROM intake_batch WHERE project_id = $1' },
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
    const body = html`<div class="head"><h1>Projects</h1><a class="btn" href="#add" onclick="document.getElementById('add').open=true">+ New project</a></div>
${okBox(c.req.query('ok'))}
${rows.length
  ? html`<table><tr><th>Project</th><th>Code</th><th>Client</th><th>City</th><th>Type</th><th>Status</th><th>Rooms</th><th>Visits</th><th>Tasks</th></tr>
${rows.map((r) => html`<tr><td><a href="/projects/${encodeURIComponent(r.code)}">${r.name}</a></td><td><span class="code">${r.code}</span></td><td>${r.client ?? ''}</td>
<td>${r.city ?? ''}</td><td>${r.project_type}</td><td>${r.status.replaceAll('_', ' ')}</td><td>${r.rooms}</td><td>${r.visits}</td><td>${r.tasks}</td></tr>`)}</table>`
  : html`<p class="muted">No projects yet. Add your first one below.</p>`}
<details class="box" id="add" ${rows.length ? '' : 'open'}><summary>New project</summary>${await projectForm({}, '/projects', 'Add project')}</details>`;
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
    const [stageNow, ready, underWay, problems] = await Promise.all([
      pool.query(`SELECT st.name, ps.status FROM project_stage ps JOIN stage st ON st.id = ps.stage_id
                   WHERE ps.project_id = $1 AND ps.status IN ('in_progress','not_started')
                   ORDER BY ps.status = 'in_progress' DESC, st.sort_order LIMIT 1`, [p.id]),
      pool.query('SELECT task_no, name FROM task_board WHERE project_id = $1 AND ready_to_start ORDER BY task_no', [p.id]),
      pool.query(`SELECT task_no, name, status FROM task WHERE project_id = $1 AND status IN ('confirmed','in_progress') ORDER BY task_no`, [p.id]),
      pool.query(`SELECT count(*) AS n, count(*) FILTER (WHERE severity IN ('critical','high')) AS bad FROM observation
                   WHERE project_id = $1 AND status IN ('open','in_progress')`, [p.id]),
    ]);
    const base = `/projects/${encodeURIComponent(p.code)}`;
    const money = (n: string | null) => (n == null ? '' : `₹${Number(n).toLocaleString('en-IN')}`);
    const facts = [p.client_name, p.project_type, p.status.replaceAll('_', ' '), [p.site_address, p.city].filter(Boolean).join(', '),
      p.carpet_area_sqft ? `${Number(p.carpet_area_sqft)} sq ft` : '', money(p.budget_amount),
      p.start_date ? `start ${fmtDate(p.start_date)}` : '', p.target_handover_date ? `handover ${fmtDate(p.target_handover_date)}` : ''].filter(Boolean);
    const taskList = (rows: Record<string, any>[]) => html`${rows.slice(0, 4).map((t) => html`<div class="small"><a href="${base}/tasks/${t.task_no}">#${t.task_no} ${t.name}</a></div>`)}
${rows.length > 4 ? html`<div class="small muted">and ${rows.length - 4} more</div>` : ''}`;
    const st = stageNow.rows[0];
    const pr = problems.rows[0];
    const built = PARTS.map((part, i) => ({ ...part, n: counts[i] })).filter((part) => part.href);
    const later = PARTS.filter((part) => !part.href);
    const body = html`${projectBar(p)}${okBox(c.req.query('ok'))}
<p class="small" style="margin-top:-6px">${facts.join(' · ') || 'No details yet.'} · <a href="${base}/edit">Edit details</a></p>
${p.notes ? html`<p class="small muted" style="margin-top:-6px">${p.notes}</p>` : ''}
<div class="now">
<a class="tile" href="${base}/stages"><span class="small muted">Stage now</span><b>${st ? st.name : 'No plan yet'}</b>
<span class="small muted">${st ? (st.status === 'in_progress' ? 'in progress' : 'next to start') : 'set dates on the Stages page'}</span></a>
<div class="tile"><a href="${base}/tasks" class="small muted">Ready to start</a><b>${ready.rowCount}</b>${taskList(ready.rows)}</div>
<div class="tile"><a href="${base}/tasks" class="small muted">Under way</a><b>${underWay.rowCount}</b>${taskList(underWay.rows)}</div>
<a class="tile" href="${base}/problems"><span class="small muted">Open problems</span><b>${pr.n}</b>
<span class="small ${Number(pr.bad) ? 'warn' : 'muted'}">${Number(pr.bad) ? `${pr.bad} high or critical` : 'none serious'}</span></a>
</div>
<h2>Sections</h2>
<div class="parts">${built.map((part) => html`<a class="part" href="${base}/${part.href}"><div><span class="n">${part.n}</span> <b>${part.title}</b></div>
<div class="small muted">${part.what}</div></a>`)}</div>
<p class="small muted" style="margin-top:14px">Still to come: ${later.map((part, i) => html`${i ? ', ' : ''}${part.title}${i === 0 ? ' (next)' : ''}`)}.</p>`;
    return c.html(page(p.code, 'projects', body));
  });

  app.get('/:code/edit', async (c) => {
    const p = await findProject(c.req.param('code'));
    if (!p) return c.notFound();
    const iso = (d: Date | null) => (d ? d.toLocaleDateString('sv-SE') : '');
    const f: Form = Object.fromEntries(Object.entries({
      ...p, client_id: p.client_id ?? '', start_date: iso(p.start_date), target_handover_date: iso(p.target_handover_date),
    }).map(([k, val]) => [k, val == null ? '' : String(val)]));
    return c.html(page(`Edit ${p.code}`, 'projects', html`${projectBar(p, 'Edit details')}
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
