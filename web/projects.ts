// Section 1: projects. List, add, edit, and a project page that shows every part a project has.
import type { LocalStore } from '../scripts/lib/storage.ts';
import { addFileRoutes, fileService } from './files.ts';
import { Hono } from 'hono';
import { html } from 'hono/html';
import type pg from 'pg';
import { allowed, loadVocab, type Vocab } from '../scripts/lib/vocab.ts';
import { addButton, addDialog, avatar, dbMessage, errorBox, fmtDate, inDays, input, label, okBox, page, segments, select, stageLine, textarea, type Html, projectBar, PROJECT_STATUSES, projectStatusText } from './ui.ts';
import { canEdit, current } from './access.ts';
import { icon } from './icons.ts';
import { nextButton, taskPill, todoBar } from './moves.ts';
import { PROJECT_EXTRAS, findProject as lookup } from './data.ts';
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
  { key: 'files', title: 'Files', what: 'Photos, drawings and documents.', sql: 'SELECT count(*) FROM file WHERE project_id = $1', href: 'files' },
  { key: 'imports', title: 'Imports', what: 'Every paste, Excel upload and form session.', sql: 'SELECT count(*) FROM intake_batch WHERE project_id = $1' },
];

export function projectRoutes(pool: pg.Pool, store: LocalStore): Hono {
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
    const ctx = current();
    const ids = ctx?.projectIds ?? null;
    const all = (await pool.query(`
      SELECT p.code, p.name, p.status, p.project_type, p.city, p.target_handover_date, c.name AS client, ${PROJECT_EXTRAS},
             (SELECT count(*) FROM task t WHERE t.project_id = p.id AND t.status IN ('done','verified')) AS done,
             (SELECT count(*) FROM task t WHERE t.project_id = p.id AND t.status NOT IN ('done','verified','cancelled')) AS pending,
             (SELECT count(*) FROM task t WHERE t.project_id = p.id AND t.status NOT IN ('done','verified','cancelled') AND t.planned_end < current_date) AS late
        FROM project p LEFT JOIN client c ON c.id = p.client_id
       WHERE $1::bigint[] IS NULL OR p.id = ANY($1) ORDER BY p.id DESC`, [ids])).rows;
    const statuses = [...new Set(all.map((r) => r.status as string))];
    const show = statuses.includes(c.req.query('status') ?? '') ? c.req.query('status')! : '';
    const rows = show ? all.filter((r) => r.status === show) : all;
    const sum = (k: string) => all.reduce((t, r) => t + Number(r[k]), 0);
    const stat = (n: number, text: string, tone = '') => html`<div class="px-3.5 py-3"><div class="display text-[24px] tabular-nums ${n && tone ? tone : ''}">${n}</div><div class="mt-0.5 text-[12.5px] leading-tight text-muted">${text}</div></div>`;
    const pillLink = (key: string, text: string, n: number) => html`<a href="/projects${key ? `?status=${key}` : ''}" class="${key === show ? 'border-fg bg-fg font-medium text-surface' : 'border-line-strong bg-surface text-fg hover:border-fg'} inline-flex min-h-[34px] items-center rounded-full border px-[13px] text-[13px] whitespace-nowrap no-underline">${text}<span class="ml-1.5 opacity-70">${n}</span></a>`;
    const cardOf = (r: Record<string, any>) => html`<a href="/projects/${encodeURIComponent(r.code)}" class="sheet flex flex-col text-fg no-underline transition hover:border-line-strong hover:shadow-[0_4px_14px_rgba(18,24,38,.08)]">
<div class="px-4 pt-4 pb-3.5"><div class="flex items-start justify-between gap-3"><div class="display min-w-0 text-[20px]">${r.name}</div>${icon('chevron', 18, false, 'mt-1 text-muted')}</div>
<div class="mt-1 truncate text-[14px] text-muted">${[r.client, r.city, r.project_type].filter(Boolean).join(' · ') || r.code}</div>
${segments(r.stage_marks, 'mt-3.5')}<div class="mt-2 flex items-baseline justify-between gap-3 text-[14px]"><span class="min-w-0 truncate">${stageLine(r)}</span>
${(() => { const side = r.target_handover_date ? `Handover ${fmtDate(r.target_handover_date)}` : r.status !== 'active' ? projectStatusText(r.status) : '';
  return side ? html`<span class="shrink-0 text-[13px] text-muted">${side}</span>` : ''; })()}</div></div>
<div class="mt-auto grid grid-cols-4 divide-x divide-line border-t border-line">${stat(Number(r.done), 'Done')}${stat(Number(r.pending), 'Pending')}${stat(Number(r.late), 'Overdue', 'text-late')}${stat(Number(r.open_problems), 'Open problems', 'text-wait')}</div></a>`;
    const body = html`<div class="head"><h1>Projects</h1>${ctx?.access.createProject !== false ? addButton('New project') : ''}</div>
${okBox(c.req.query('ok'))}
${all.length ? html`${label(ctx?.access.allProjects === false ? 'Your projects' : 'Across the studio', new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short' }).format(new Date()))}
<div class="sheet mb-7 grid grid-cols-2 divide-line max-sm:divide-y sm:grid-cols-4 sm:divide-x">${stat(sum('done'), 'Tasks done')}${stat(sum('pending'), 'Pending')}${stat(sum('late'), 'Overdue', 'text-late')}${stat(sum('open_problems'), 'Open problems', 'text-wait')}</div>
<div class="mb-3 flex flex-wrap items-center justify-between gap-2">${label('Project by project')}<div class="flex flex-wrap gap-1.5">${pillLink('', 'All', all.length)}${statuses.length > 1 ? statuses.map((st) => pillLink(st, projectStatusText(st), all.filter((r) => r.status === st).length)) : ''}</div></div>
<div class="grid gap-4 md:grid-cols-2">${rows.map(cardOf)}</div>`
  : html`<div class="sheet p-10 text-center"><p class="display text-[20px]">${ctx?.access.allProjects === false ? 'You are not on a project yet' : 'No projects yet'}</p>
<p class="text-muted">${ctx?.access.allProjects === false ? 'The project lead adds you on the Team section of a project.' : 'Add the first one to start planning it.'}</p>${ctx?.access.createProject !== false ? addButton('New project') : ''}</div>`}
${ctx?.access.createProject !== false ? addDialog('New project', await projectForm({}, '/projects', 'Add project'), !all.length) : ''}`;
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
      pool.query(`SELECT st.sort_order, st.name, coalesce(ps.status, 'not_started') AS status, ps.planned_start, ps.planned_end FROM stage st
                   LEFT JOIN project_stage ps ON ps.stage_id = st.id AND ps.project_id = $1 ORDER BY st.sort_order`, [p.id]),
      pool.query(`SELECT b.*, t.owner_person_id, t.planned_end FROM task_board b JOIN task t ON t.id = b.task_id WHERE b.project_id = $1 AND b.ready_to_start ORDER BY b.task_no`, [p.id]),
      pool.query(`SELECT b.*, t.owner_person_id, t.planned_end FROM task_board b JOIN task t ON t.id = b.task_id WHERE b.project_id = $1 AND b.status IN ('confirmed','in_progress') ORDER BY b.task_no`, [p.id]),
      pool.query(`SELECT o.description, o.severity, s.name AS room FROM observation o LEFT JOIN space s ON s.id = o.space_id
                   WHERE o.project_id = $1 AND o.status IN ('open','in_progress')
                   ORDER BY array_position(ARRAY['critical','high','medium','low'], o.severity), o.id LIMIT 5`, [p.id]),
      pool.query(`SELECT pe.full_name, m.project_role FROM project_member m JOIN person pe ON pe.id = m.person_id
                   WHERE m.project_id = $1 AND m.left_on IS NULL ORDER BY array_position(ARRAY['principal','project_lead','designer','site_supervisor','accounts'], m.project_role), pe.full_name`, [p.id]),
      pool.query(`SELECT count(*) FILTER (WHERE status <> 'cancelled') AS total, count(*) FILTER (WHERE status IN ('done','verified')) AS done
                    FROM task WHERE project_id = $1`, [p.id]),
    ]);
    const base = `/projects/${encodeURIComponent(p.code)}`;
    const a = current()?.access;
    const money = (v: string | null) => (v == null ? '' : `₹${Number(v).toLocaleString('en-IN')}`);
    const total = Number(totals.rows[0].total), done = Number(totals.rows[0].done);
    const st = stages.rows as Record<string, any>[];
    const now = st.find((x) => x.status === 'in_progress');
    const stagesDone = st.filter((x) => x.status === 'done' || x.status === 'skipped').length;
    const nextPlanned = st.find((x) => x.status === 'not_started');
    const SEV: Record<string, string> = { critical: 'tone-late', high: 'tone-late', medium: 'tone-wait', low: 'tone-plain' };
    const sheetHead = (title: string, count: number | null, href: string, link: string) => html`<div class="mb-2.5 flex items-baseline justify-between gap-3">${label(title, count)}<a href="${href}" class="text-[14px]">${link}</a></div>`;
    const taskRows = (list: Record<string, any>[], empty: string) => list.length
      ? html`<div class="sheet divide-y divide-line">${list.slice(0, 6).map((t) => html`<div class="flex items-start gap-3 px-4 py-3">
<span class="mt-0.5 w-8 shrink-0 font-mono text-[12px] text-muted">#${t.task_no}</span>
<div class="min-w-0 flex-1"><a href="${base}/tasks/${t.task_no}" class="font-medium text-fg no-underline hover:underline">${t.name}</a>
<div class="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px]">${taskPill(t)}${todoBar(Number(t.todos_done ?? 0), Number(t.todos_total ?? 0))}<span class="text-muted">${[t.trade, t.owner].filter(Boolean).join(' · ')}</span></div></div>
${nextButton(base, t, base)}</div>`)}
${list.length > 6 ? html`<a href="${base}/tasks" class="block px-4 py-2.5 text-[14px]">${list.length - 6} more on the board</a>` : ''}</div>`
      : html`<div class="sheet px-4 py-3.5 text-[14px] text-muted">${empty}</div>`;
    const steps: [boolean, string, string, string, boolean][] = [
      [n('team') > 0, 'Add the team', `${base}/team#add`, 'who works on it; task alerts go to them', canEdit('team')],
      [st.some((x) => x.planned_start), 'Plan the stage dates', `${base}/stages`, 'brief to handover', canEdit('stages')],
      [n('visits') > 0, 'Record the first site visit', `${base}/visits#add`, 'rooms, sizes and problems', canEdit('visits')],
      [n('tasks') > 0, 'Add the order of work', `${base}/tasks`, 'start from the 31-step template', canEdit('tasks-add')],
      [n('drawings') > 0, 'Add the first drawing', `${base}/drawings#add`, 'and issue it for construction', canEdit('drawings')],
    ];
    const todo = steps.filter(([ok, , , , can]) => !ok && can);
    const glance: [string, Html | string][] = ([
      ['Handover target', p.target_handover_date ? html`<b class="font-semibold">${fmtDate(p.target_handover_date)}</b> <span class="text-muted">${inDays(p.target_handover_date)}</span>` : ''],
      ['Start', p.start_date ? fmtDate(p.start_date) : ''],
      ['Budget', a?.money !== false ? money(p.budget_amount) : ''],
      ['Carpet area', p.carpet_area_sqft ? `${Number(p.carpet_area_sqft).toLocaleString('en-IN')} sq ft` : ''],
      ['Site visits', n('visits') ? `${n('visits')} · ${n('spaces')} rooms · ${n('measurements')} sizes` : ''],
      ['Drawings', n('drawings') ? String(n('drawings')) : ''],
    ] as [string, Html | string][]).filter(([, v]) => v);
    const later = PARTS.filter((part) => !part.href);

    const body = html`${projectBar(p)}${okBox(c.req.query('ok'))}${errorBox(c.req.query('err'))}
<div class="grid grid-cols-1 gap-x-8 gap-y-7 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
<div class="flex min-w-0 flex-col gap-7">
<section>${label('Progress')}<div class="sheet p-4">
<div class="flex flex-wrap items-baseline justify-between gap-2"><div class="text-[16px] font-semibold">${now ? `Stage ${now.sort_order} of ${st.length}: ${now.name}` : stagesDone ? `${stagesDone} of ${st.length} stages done` : 'No stage started yet'}</div>
<a href="${base}/stages" class="text-[14px]">${canEdit('stages') ? 'Plan stages' : 'Stages'}</a></div>
<div class="mt-3.5 grid gap-x-[3px] gap-y-1.5" style="grid-template-columns:repeat(${st.length},minmax(0,1fr))">${st.map((x) => html`<div class="min-w-0" title="${String(x.sort_order).padStart(2, '0')} ${x.name}: ${x.status.replace('_', ' ')}">
<div class="h-[5px] rounded-full ${x.status === 'done' ? 'bg-accent' : x.status === 'skipped' ? 'bg-line-strong' : 'bg-line-strong/70'}" ${x.status === 'in_progress' ? html`style="background:linear-gradient(to right,var(--accent) 50%,color-mix(in srgb,var(--line-strong) 70%,transparent) 50%)"` : ''}></div>
<div class="mt-1.5 font-mono text-[11px] ${x.status === 'in_progress' ? 'font-medium text-fg' : 'text-muted'}">${String(x.sort_order).padStart(2, '0')}</div></div>`)}</div>
<div class="mt-3 text-[13px] text-muted">${stagesDone} of ${st.length} stages done${nextPlanned?.planned_start ? ` · next: ${nextPlanned.name} from ${fmtDate(nextPlanned.planned_start)}` : ''} · <b class="font-semibold text-fg">${done}</b> of ${total} tasks done</div></div></section>
${todo.length ? html`<section>${label('Get started', `${steps.length - todo.length} of ${steps.length} done`)}
<div class="grid gap-2 sm:grid-cols-2">${todo.map(([, text, href, note]) => html`<a href="${href}" class="sheet flex items-center gap-3 px-3.5 py-3 text-fg no-underline hover:border-accent">
<span class="grid size-8 shrink-0 place-items-center rounded-md bg-accent-soft text-accent">${icon('plus', 16)}</span><span class="min-w-0"><span class="block text-[14px] font-semibold">${text}</span><span class="block text-[13px] text-muted">${note}</span></span></a>`)}</div></section>` : ''}
<section>${sheetHead('Ready to start', ready.rowCount, `${base}/tasks`, 'Board')}${taskRows(ready.rows, 'Nothing is ready: every open task waits on another.')}</section>
<section>${sheetHead('Under way', underWay.rowCount, `${base}/tasks`, 'Board')}${taskRows(underWay.rows, 'Nothing has started yet.')}</section>
</div>
<div class="flex min-w-0 flex-col gap-7">
<section>${sheetHead('At a glance', null, `${base}/edit`, canEdit('project') ? 'Edit details' : '')}<div class="sheet grid grid-cols-2 gap-x-4 gap-y-3.5 p-4">
${glance.length ? glance.map(([k, v]) => html`<div class="min-w-0"><div class="text-[12.5px] text-muted">${k}</div><div class="mt-0.5 text-[14.5px]">${v}</div></div>`) : html`<div class="col-span-2 text-[14px] text-muted">No details yet.</div>`}
${p.notes ? html`<div class="col-span-2 border-t border-line pt-3 text-[14px] text-muted">${p.notes}</div>` : ''}</div></section>
<section>${sheetHead('Open problems', n('observations'), `${base}/problems`, 'All problems')}${problems.rowCount
  ? html`<div class="sheet divide-y divide-line">${problems.rows.map((o) => html`<div class="flex items-start gap-2.5 px-4 py-3 text-[14px]"><span class="pill ${SEV[o.severity] ?? 'tone-plain'}">${o.severity}</span>
<span class="min-w-0">${o.description}${o.room ? html` <span class="text-muted">· ${o.room}</span>` : ''}</span></div>`)}</div>`
  : html`<div class="sheet px-4 py-3.5 text-[14px] text-muted">None open.</div>`}</section>
<section>${sheetHead('Team', team.rowCount, `${base}/team`, canEdit('team') ? 'Manage' : 'Team')}${team.rowCount
  ? html`<div class="sheet divide-y divide-line">${team.rows.map((m) => html`<div class="flex items-center gap-3 px-4 py-2.5">${avatar(m.full_name, 'sm')}
<span class="min-w-0 flex-1 truncate text-[14.5px] font-medium">${m.full_name}</span><span class="text-[13px] text-muted">${m.project_role.replaceAll('_', ' ')}</span></div>`)}</div>`
  : html`<div class="sheet px-4 py-3.5 text-[14px] text-muted">Nobody yet.${canEdit('team') ? html` <a href="${base}/team#add">Add someone</a>` : ''}</div>`}</section>
</div></div>
<p class="mt-10 border-t border-line pt-4 text-[13px] text-muted">Still to come: ${later.map((part, i) => html`${i ? ', ' : ''}${part.title}${i === 0 ? ' (next)' : ''}`)}.</p>`;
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

  // One-click status change from the menu in the project header. Returns to the page it was changed from.
  app.post('/:code/edit/status', async (c) => {
    const p = await findProject(c.req.param('code'));
    if (!p) return c.notFound();
    const base = `/projects/${encodeURIComponent(p.code)}`;
    let back = base;
    try {
      const from = new URL(c.req.header('referer') ?? '');
      if (from.pathname === base || from.pathname.startsWith(`${base}/`)) back = from.pathname;
    } catch { /* no referer: the overview */ }
    const status = String((await c.req.parseBody()).status ?? '');
    if (!PROJECT_STATUSES.some(([k]) => k === status)) return c.redirect(`${back}?err=${encodeURIComponent('That is not a status a project can have.')}`);
    if (status === p.status) return c.redirect(back);
    try {
      await pool.query('UPDATE project SET status = $1 WHERE id = $2', [status, p.id]);
      return c.redirect(`${back}?ok=${encodeURIComponent(`Status changed to ${projectStatusText(status)}.`)}`);
    } catch (e) {
      return c.redirect(`${back}?err=${encodeURIComponent(dbMessage(e))}`);
    }
  });

  addTeamRoutes(app, pool);
  addStageRoutes(app, pool);
  addVisitRoutes(app, pool);
  addRoomRoutes(app, pool);
  addTaskRoutes(app, pool);
  addProjectVendorRoutes(app, pool);
  const files = fileService(pool, store);
  addDrawingRoutes(app, pool, files);
  addFileRoutes(app, pool, files);
  return app;
}
