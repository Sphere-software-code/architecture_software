// Section 1: projects. List, add, edit, and a project page that shows every part a project has.
import { Hono } from 'hono';
import { html } from 'hono/html';
import type pg from 'pg';
import { allowed, loadVocab, type Vocab } from '../scripts/lib/vocab.ts';
import { addButton, addDialog, dbMessage, errorBox, fmtDate, initials, input, okBox, page, select, textarea, type Html, projectBar } from './ui.ts';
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
      SELECT p.code, p.name, p.status, p.project_type, p.city, p.target_handover_date, c.name AS client,
             (SELECT count(*) FROM task t WHERE t.project_id = p.id AND t.status <> 'cancelled') AS tasks,
             (SELECT count(*) FROM task t WHERE t.project_id = p.id AND t.status IN ('done','verified')) AS done,
             (SELECT count(*) FROM task_board b WHERE b.project_id = p.id AND b.ready_to_start) AS ready,
             (SELECT count(*) FROM observation o WHERE o.project_id = p.id AND o.status IN ('open','in_progress')) AS problems,
             (SELECT count(*) FROM project_member m WHERE m.project_id = p.id AND m.left_on IS NULL) AS team,
             (SELECT st.name FROM project_stage ps JOIN stage st ON st.id = ps.stage_id
               WHERE ps.project_id = p.id AND ps.status = 'in_progress' ORDER BY st.sort_order LIMIT 1) AS stage
        FROM project p LEFT JOIN client c ON c.id = p.client_id ORDER BY p.id DESC`)).rows;
    const stat = (n: number, label: string, bad = false) => html`<div><div class="${bad && n ? 'text-red-700' : 'text-stone-900'} text-base font-semibold">${n}</div>
<div class="text-[11px] text-stone-500">${label}</div></div>`;
    const cardOf = (r: Record<string, any>) => {
      const pct = Number(r.tasks) ? Math.round((100 * Number(r.done)) / Number(r.tasks)) : 0;
      return html`<a href="/projects/${encodeURIComponent(r.code)}" class="block rounded-xl border border-stone-200 bg-white p-4 text-stone-900 shadow-xs transition hover:-translate-y-px hover:border-stone-300 hover:no-underline hover:shadow-md">
<div class="flex items-start justify-between gap-3"><div class="min-w-0"><div class="truncate text-[15px] font-semibold">${r.name}</div>
<div class="mt-0.5 truncate text-[13px] text-stone-500">${[r.client, r.city, r.project_type].filter(Boolean).join(' · ')}</div></div><span class="code shrink-0">${r.code}</span></div>
<div class="mt-3 flex flex-wrap items-center gap-2 text-[12px]"><span class="rounded-full bg-brand-50 px-2 py-0.5 font-semibold text-brand-700">${r.stage ?? 'No stage started'}</span>
${r.target_handover_date ? html`<span class="text-stone-500">Handover ${fmtDate(r.target_handover_date)}</span>` : ''}${r.status !== 'active' ? html`<span class="tag">${r.status.replaceAll('_', ' ')}</span>` : ''}</div>
<div class="mt-3"><div class="flex justify-between text-xs text-stone-500"><span>Tasks done</span><span class="font-semibold text-stone-700">${r.done} of ${r.tasks}</span></div>
<div class="mt-1 h-1.5 overflow-hidden rounded-full bg-stone-100"><div class="h-full rounded-full bg-brand-600" style="width:${pct}%"></div></div></div>
<div class="mt-3 grid grid-cols-3 gap-2 border-t border-stone-100 pt-3 text-center">${stat(Number(r.ready), 'ready to start')}${stat(Number(r.problems), 'open problems', true)}${stat(Number(r.team), 'on the team')}</div></a>`;
    };
    const body = html`<div class="head"><div><h1>Projects</h1><p class="mt-0.5 mb-0 text-[13px] text-stone-500">${rows.length} project${rows.length === 1 ? '' : 's'}</p></div>${addButton('New project')}</div>
${okBox(c.req.query('ok'))}
${rows.length ? html`<div class="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">${rows.map(cardOf)}</div>`
  : html`<div class="rounded-xl border border-dashed border-stone-300 bg-white p-10 text-center"><p class="font-semibold">No projects yet</p>
<p class="text-stone-500">Add the first one to start planning it.</p>${addButton('New project')}</div>`}
${addDialog('New project', await projectForm({}, '/projects', 'Add project'), !rows.length)}`;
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
    const n = (key: string) => counts[PARTS.findIndex((part) => part.key === key)] ?? 0;
    const [stages, ready, underWay, problems, team, totals] = await Promise.all([
      pool.query(`SELECT st.name, ps.status, ps.planned_start FROM stage st LEFT JOIN project_stage ps ON ps.stage_id = st.id AND ps.project_id = $1
                   ORDER BY st.sort_order`, [p.id]),
      pool.query(`SELECT task_no, name, trade, owner FROM task_board WHERE project_id = $1 AND ready_to_start ORDER BY task_no`, [p.id]),
      pool.query(`SELECT task_no, name, trade, owner, status FROM task_board WHERE project_id = $1 AND status IN ('confirmed','in_progress') ORDER BY task_no`, [p.id]),
      pool.query(`SELECT o.description, o.severity, s.name AS room FROM observation o LEFT JOIN space s ON s.id = o.space_id
                   WHERE o.project_id = $1 AND o.status IN ('open','in_progress')
                   ORDER BY array_position(ARRAY['critical','high','medium','low'], o.severity), o.id LIMIT 5`, [p.id]),
      pool.query(`SELECT pe.full_name, m.project_role FROM project_member m JOIN person pe ON pe.id = m.person_id
                   WHERE m.project_id = $1 AND m.left_on IS NULL ORDER BY m.project_role, pe.full_name`, [p.id]),
      pool.query(`SELECT count(*) FILTER (WHERE status <> 'cancelled') AS total, count(*) FILTER (WHERE status IN ('done','verified')) AS done
                    FROM task WHERE project_id = $1`, [p.id]),
    ]);
    const base = `/projects/${encodeURIComponent(p.code)}`;
    const money = (v: string | null) => (v == null ? '' : `₹${Number(v).toLocaleString('en-IN')}`);
    const total = Number(totals.rows[0].total), done = Number(totals.rows[0].done);
    const pct = total ? Math.round((100 * done) / total) : 0;
    const st = stages.rows as Record<string, any>[];
    const finished = (x?: Record<string, any>) => x?.status === 'done' || x?.status === 'skipped';
    const DOT: Record<string, string> = {
      done: 'bg-brand-600 text-white', skipped: 'bg-stone-300 text-white', in_progress: 'bg-white text-brand-700 ring-2 ring-brand-600',
      not_started: 'bg-stone-100 text-stone-500 ring-1 ring-stone-200',
    };
    const stepper = html`<ol class="m-0 flex list-none overflow-x-auto p-0 pb-1">${st.map((x, i) => html`<li class="relative flex min-w-[74px] flex-1 flex-col items-center text-center">
${i ? html`<span class="${finished(st[i - 1]) ? 'bg-brand-600' : 'bg-stone-200'} absolute top-3 right-1/2 -left-1/2 h-0.5"></span>` : ''}
<span class="${DOT[x.status ?? 'not_started']} relative z-10 grid size-6 place-items-center rounded-full text-[11px] font-bold">${finished(x) ? '✓' : i + 1}</span>
<span class="${x.status === 'in_progress' ? 'font-semibold text-stone-900' : 'text-stone-500'} mt-1.5 px-1 text-[11.5px] leading-tight">${x.name}</span></li>`)}</ol>`;
    const SEV: Record<string, string> = { critical: 'bg-red-700 text-white', high: 'bg-red-50 text-red-700', medium: 'bg-amber-50 text-amber-800', low: 'bg-green-50 text-green-700' };
    const ROLE: Record<string, string> = { principal: 'bg-violet-50 text-violet-700', project_lead: 'bg-brand-50 text-brand-700', designer: 'bg-sky-50 text-sky-700',
      site_supervisor: 'bg-amber-50 text-amber-800', accounts: 'bg-stone-100 text-stone-600' };
    const panel = (title: Html | string, href: string, linkText: string, content: Html) => html`<section class="rounded-xl border border-stone-200 bg-white shadow-xs">
<div class="flex items-center justify-between border-b border-stone-100 px-4 py-2.5"><h2 class="m-0 text-sm">${title}</h2><a href="${href}" class="text-[13px]">${linkText}</a></div>
<div class="px-4 py-3">${content}</div></section>`;
    const taskRows = (rows: Record<string, any>[], empty: string) => rows.length
      ? html`<ul class="m-0 list-none divide-y divide-stone-100 p-0">${rows.slice(0, 6).map((t) => html`<li class="flex items-baseline gap-2 py-1.5">
<span class="w-8 shrink-0 text-xs font-semibold text-stone-400">#${t.task_no}</span><span class="min-w-0 flex-1"><a href="${base}/tasks/${t.task_no}" class="font-medium text-stone-900">${t.name}</a>
<span class="block text-xs text-stone-500">${[t.trade, t.owner].filter(Boolean).join(' · ') || 'no trade or owner yet'}</span></span>
${t.status ? html`<span class="${t.status === 'in_progress' ? 'bg-teal-50 text-teal-700' : 'bg-violet-50 text-violet-700'} shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold">${t.status === 'in_progress' ? 'in progress' : 'confirmed'}</span>` : ''}</li>`)}</ul>
${rows.length > 6 ? html`<p class="mt-1 mb-0 text-xs text-stone-500">and ${rows.length - 6} more</p>` : ''}`
      : html`<p class="m-0 text-[13px] text-stone-500">${empty}</p>`;
    const steps: [boolean, string, string, string][] = [
      [n('team') > 0, 'Add the team', `${base}/team#add`, 'who works on it; task alerts go to them'],
      [st.some((x) => x.planned_start), 'Plan the stage dates', `${base}/stages`, 'brief to handover'],
      [n('visits') > 0, 'Record the first site visit', `${base}/visits#add`, 'rooms, sizes and problems'],
      [n('tasks') > 0, 'Add the order of work', `${base}/tasks`, 'start from the 31-step template'],
      [n('drawings') > 0, 'Add the first drawing', `${base}/drawings#add`, 'and issue it for construction'],
    ];
    const todo = steps.filter(([ok]) => !ok).length;
    const facts: [string, string][] = ([
      ['Client', p.client_name], ['Type', p.project_type], ['Site', [p.site_address, p.city].filter(Boolean).join(', ')],
      ['Carpet area', p.carpet_area_sqft ? `${Number(p.carpet_area_sqft)} sq ft` : ''], ['Budget', money(p.budget_amount)],
      ['Start', p.start_date ? fmtDate(p.start_date) : ''], ['Handover', p.target_handover_date ? fmtDate(p.target_handover_date) : ''],
    ] as [string, string][]).filter(([, v]) => v);
    const chips: [string, string, number][] = [['visits', 'site visits', n('visits')], ['rooms', 'rooms', n('spaces')], ['measurements', 'measurements', n('measurements')],
      ['tasks', 'tasks', n('tasks')], ['vendors', 'tasks with a vendor', n('vendors')], ['drawings', 'drawings', n('drawings')]];
    const later = PARTS.filter((part) => !part.href);

    const body = html`${projectBar(p)}${okBox(c.req.query('ok'))}
<div class="grid grid-cols-1 gap-4 lg:grid-cols-3">
<div class="flex min-w-0 flex-col gap-4 lg:col-span-2">
<section class="rounded-xl border border-stone-200 bg-white p-4 shadow-xs">
<div class="mb-3 flex flex-wrap items-baseline justify-between gap-2"><h2 class="m-0 text-sm">Where the project is</h2><a href="${base}/stages" class="text-[13px]">Plan stages</a></div>
${stepper}
<div class="mt-4 flex items-center gap-3"><div class="h-2 flex-1 overflow-hidden rounded-full bg-stone-100"><div class="h-full rounded-full bg-brand-600" style="width:${pct}%"></div></div>
<span class="text-[13px] whitespace-nowrap text-stone-600"><b class="text-stone-900">${done}</b> of ${total} tasks done</span></div>
<div class="mt-3 flex flex-wrap gap-1.5">${chips.map(([href, label, v]) => html`<a href="${base}/${href}" class="rounded-full border border-stone-200 bg-stone-50 px-2.5 py-0.5 text-[12px] text-stone-600 hover:border-stone-300 hover:no-underline"><b class="text-stone-900">${v}</b> ${v === 1 ? label.replace(/s\b/, '') : label}</a>`)}</div>
</section>
${todo ? html`<section class="rounded-xl border border-brand-100 bg-brand-50/60 p-4">
<h2 class="m-0 mb-2 text-sm">Get started <span class="font-normal text-stone-500">· ${steps.length - todo} of ${steps.length} done</span></h2>
<div class="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">${steps.filter(([ok]) => !ok).map(([, label, href, note]) => html`<a href="${href}" class="flex items-center gap-2 rounded-lg border border-stone-200 bg-white px-3 py-2 text-stone-900 hover:border-brand-500 hover:no-underline">
<span class="size-5 shrink-0 rounded-full border-2 border-stone-300"></span><span><span class="block text-[13px] font-semibold">${label}</span><span class="block text-xs text-stone-500">${note}</span></span></a>`)}</div>
${todo < steps.length ? html`<p class="mt-2 mb-0 text-xs text-stone-500">Done: ${steps.filter(([ok]) => ok).map(([, label]) => label.replace(/^(Add|Plan|Record) the /, '')).join(' · ')}</p>` : ''}</section>` : ''}
<div class="grid gap-4 md:grid-cols-2">
${panel(html`Ready to start <span class="font-normal text-stone-400">${ready.rowCount}</span>`, `${base}/tasks`, 'Board', taskRows(ready.rows, 'Nothing is ready: every open task waits on another.'))}
${panel(html`Under way <span class="font-normal text-stone-400">${underWay.rowCount}</span>`, `${base}/tasks`, 'Board', taskRows(underWay.rows, 'Nothing has started yet.'))}
</div></div>
<div class="flex min-w-0 flex-col gap-4">
${panel('Details', `${base}/edit`, 'Edit', html`${facts.length ? html`<dl class="text-[13px]">${facts.map(([k, v]) => html`<dt>${k}</dt><dd class="m-0 text-stone-900">${v}</dd>`)}</dl>` : html`<p class="m-0 text-[13px] text-stone-500">No details yet.</p>`}
${p.notes ? html`<p class="mt-2 mb-0 text-[13px] text-stone-600">${p.notes}</p>` : ''}`)}
${panel(html`Open problems <span class="font-normal text-stone-400">${n('observations')}</span>`, `${base}/problems`, 'All', problems.rowCount
  ? html`<ul class="m-0 list-none space-y-2 p-0">${problems.rows.map((o) => html`<li class="flex items-start gap-2 text-[13px]"><span class="${SEV[o.severity] ?? 'bg-stone-100'} shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold">${o.severity}</span>
<span>${o.description}${o.room ? html` <span class="text-stone-500">· ${o.room}</span>` : ''}</span></li>`)}</ul>`
  : html`<p class="m-0 text-[13px] text-stone-500">None open.</p>`)}
${panel(html`Team <span class="font-normal text-stone-400">${team.rowCount}</span>`, `${base}/team`, 'Manage', team.rowCount
  ? html`<ul class="m-0 list-none space-y-2 p-0">${team.rows.map((m) => html`<li class="flex items-center gap-2.5"><span class="grid size-8 shrink-0 place-items-center rounded-full bg-stone-100 text-xs font-bold text-stone-600">${initials(m.full_name)}</span>
<span class="min-w-0 flex-1 truncate text-[13px] font-medium">${m.full_name}</span><span class="${ROLE[m.project_role] ?? 'bg-stone-100'} rounded-full px-2 py-0.5 text-[11px] font-semibold">${m.project_role.replaceAll('_', ' ')}</span></li>`)}</ul>`
  : html`<p class="m-0 text-[13px] text-stone-500">Nobody yet. <a href="${base}/team#add">Add someone</a></p>`)}
</div></div>
<p class="mt-4 text-xs text-stone-500">Still to come: ${later.map((part, i) => html`${i ? ', ' : ''}${part.title}${i === 0 ? ' (next)' : ''}`)}.</p>`;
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
