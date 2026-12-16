// Section 5: tasks. The order of work: a board of what's waiting, ready, under way and finished;
// a page per task with its prerequisites, people, alerts and history. The database enforces the order.
import type { Context, Hono } from 'hono';
import { html, raw } from 'hono/html';
import type pg from 'pg';
import { today } from '../scripts/lib/cli.ts';
import { vendorOptions } from './vendors.ts';
import { type Form, type Row, findProject, isoDate, str, tx } from './data.ts';
import { canEdit, canMoveTask, canTickTodo } from './access.ts';
import { nextButton, taskPill, todoBar } from './moves.ts';
import { TODO_DATA_COLUMNS, TODO_NEEDS, linkTodo } from './todo-links.ts';
import { icon } from './icons.ts';
import { addButton, addDialog, dbMessage, errorBox, fmtDate, fmtTime, input, okBox, page, select, textarea, toolbar, type Html, projectBar } from './ui.ts';

const STATUS_TEXT: Record<string, string> = {
  planned: 'planned', confirmed: 'confirmed', in_progress: 'in progress', done: 'done', verified: 'verified', cancelled: 'cancelled',
};
const STATUSES = Object.keys(STATUS_TEXT);
const STATUS_HELP: Record<string, string> = {
  planned: 'not started yet', confirmed: 'agreed and booked (counts as started)', in_progress: 'work under way',
  done: 'finished', verified: 'finished and checked by the studio', cancelled: 'not happening (counts as finished for what waits on it)',
};
const COLUMNS: [string, string][] = [['waiting', 'Waiting'], ['ready', 'Ready to start'], ['confirmed', 'Confirmed'], ['in_progress', 'In progress'], ['done', 'Done']];
const DROP_STATUS: Record<string, string> = { waiting: 'planned', ready: 'planned', confirmed: 'confirmed', in_progress: 'in_progress', done: 'done', cancelled: 'cancelled' };

// Drag a card onto a column: posts the same status change as the "Move to" buttons, so the database's rules decide.
// The page reloads with the result; a refused move leaves the card where it was, with the reason on top.
const BOARD_JS = `(() => {
  const board = document.querySelector('[data-board]');
  if (!board) return;
  let dragged = null;
  board.addEventListener('dragstart', (e) => {
    const card = e.target.closest && e.target.closest('.tcard');
    if (!card) return;
    dragged = card;
    e.dataTransfer.setData('text/plain', card.dataset.no);
    e.dataTransfer.effectAllowed = 'move';
    card.classList.add('dragging');
    board.classList.toggle('drag-waiting', card.dataset.waiting === '1');
  });
  board.addEventListener('dragend', () => {
    if (dragged) dragged.classList.remove('dragging');
    board.classList.remove('drag-waiting');
    board.querySelectorAll('.over').forEach((x) => x.classList.remove('over'));
  });
  board.querySelectorAll('[data-drop]').forEach((col) => {
    col.addEventListener('dragover', (e) => { if (dragged) { e.preventDefault(); col.classList.add('over'); } });
    col.addEventListener('dragleave', (e) => { if (!col.contains(e.relatedTarget)) col.classList.remove('over'); });
    col.addEventListener('drop', (e) => {
      e.preventDefault();
      col.classList.remove('over');
      if (!dragged || col.dataset.drop === dragged.dataset.from) return;
      col.appendChild(dragged);
      const form = document.getElementById('move-form');
      form.action = board.dataset.base + '/tasks/' + dragged.dataset.no + '/status';
      form.querySelector('[name=status]').value = col.dataset.drop;
      form.submit();
    });
  });
})();`;

const column = (t: Row) =>
  t.status === 'planned' ? (t.waiting_on ? 'waiting' : 'ready') : t.status === 'verified' ? 'done' : t.status;

const CSS = html`<style>
.board{display:grid;grid-template-columns:repeat(5,minmax(178px,1fr));gap:12px;overflow-x:auto;padding-bottom:4px}
.board .col{max-height:64vh;overflow-y:auto}
.col{background:var(--fill);border-radius:10px;padding:10px}
.col h3{font-size:13px;font-weight:600;margin:2px 4px 10px;color:var(--fg);display:flex;align-items:center;gap:7px}
.col h3::before{content:"";width:8px;height:8px;border-radius:50%;background:var(--line-strong);flex:none}
.board .col:nth-child(1) h3::before{background:var(--wait)}.board .col:nth-child(2) h3::before{background:var(--ok)}
.board .col:nth-child(3) h3::before{background:#6F8BD6}.board .col:nth-child(4) h3::before{background:var(--accent)}
.board .col:nth-child(5) h3::before{background:var(--muted)}
.tcard{display:block;background:var(--surface);border:1px solid var(--line);border-radius:8px;padding:10px 12px;margin-bottom:8px;color:inherit;text-decoration:none;
box-shadow:var(--shadow);font-size:14px;line-height:1.4;transition:box-shadow .15s,border-color .15s}
.tcard b{color:var(--muted);font-family:var(--font-mono);font-size:12px;font-weight:500;margin-right:4px}
.tcard:hover{box-shadow:var(--shadow-up);border-color:var(--line-strong)}
.tcard .meta{font-size:12.5px;color:var(--muted);margin-top:4px}
.tcard .wait{display:inline-flex;align-items:center;gap:5px;font-size:12px;font-weight:500;color:var(--wait);background:var(--wait-soft);border-radius:999px;padding:1px 8px;margin-top:6px}
.tcard .wait::before{content:"";width:5px;height:5px;border-radius:50%;background:currentColor}
.tcard[draggable]{cursor:grab}.tcard.dragging{opacity:.45}
.col.over{outline:2px dashed var(--accent);outline-offset:-2px;background:var(--accent-soft)}
.refuse{display:none;font-size:12px;color:var(--late);margin:-4px 4px 8px}
.drag-waiting .col[data-started] .refuse{display:block}
.drag-waiting .col[data-started]{background:var(--late-soft)}
.cancel-zone{margin-top:12px;min-height:48px;border:1px dashed var(--line-strong);background:transparent}
.cancel-zone h3::before{display:none}
.prereq-pick{max-height:230px;overflow-y:auto;border:1px solid var(--line-strong);border-radius:8px;background:var(--surface);padding:8px 12px;columns:2 300px;margin-top:6px}
.prereq-pick label{flex-direction:row;align-items:baseline;gap:8px;font-size:14px;font-weight:400;color:var(--fg);padding:3px 0;break-inside:avoid}
.prereq-pick input{width:auto}
.st{display:inline-flex;align-items:center;gap:6px;font-size:12.5px;font-weight:500;padding:2px 8px;border-radius:999px;background:var(--fill);color:var(--muted);white-space:nowrap;vertical-align:middle}
.st::before{content:"";width:6px;height:6px;border-radius:50%;background:currentColor}
.st.ready,.st.verified{background:var(--ok-soft);color:var(--ok)}.st.waiting{background:var(--wait-soft);color:var(--wait)}
.st.confirmed,.st.in_progress{background:var(--accent-soft);color:var(--accent)}.st.cancelled{text-decoration:line-through}
.moves{display:flex;flex-wrap:wrap;gap:6px}
</style>`;

export function addTaskRoutes(app: Hono, pool: pg.Pool): void {
  const base = (p: Row) => `/projects/${encodeURIComponent(p.code)}`;
  const crumbs = (p: Row, extra?: Html) => projectBar(p, extra);
  const say = (url: string, kind: 'ok' | 'err', msg: string) => `${url}${url.includes('?') ? '&' : '?'}${kind}=${encodeURIComponent(msg)}`;
  const withProject = (h: (c: Context, p: Row) => Promise<Response>) => async (c: Context) => {
    const p = await findProject(pool, c.req.param('code')!);
    return p ? h(c, p) : c.notFound();
  };
  const backTo = (p: Row, f: Form, fallback: string) => (f.back?.startsWith(base(p)) || f.back === '/today' ? f.back : fallback);

  const lists = async (projectId: number) => {
    const [stages, trades, rooms, team] = await Promise.all([
      pool.query('SELECT id, name FROM stage ORDER BY sort_order'),
      pool.query('SELECT id, name FROM trade ORDER BY name'),
      pool.query('SELECT id, name FROM space WHERE project_id = $1 ORDER BY name', [projectId]),
      pool.query(`SELECT pe.id, pe.full_name, m.project_role FROM project_member m JOIN person pe ON pe.id = m.person_id
                   WHERE m.project_id = $1 AND m.left_on IS NULL ORDER BY pe.full_name`, [projectId]),
    ]);
    const opts = (rows: Row[], label = (r: Row) => r.name as string) => rows.map((r) => [String(r.id), label(r)] as [string, string]);
    return {
      stages: opts(stages.rows), trades: opts(trades.rows), rooms: opts(rooms.rows),
      team: opts(team.rows, (r) => `${r.full_name} (${r.project_role.replaceAll('_', ' ')})`),
    };
  };

  async function taskFields(projectId: number, f: Form, full: boolean): Promise<Html> {
    const l = await lists(projectId);
    return html`
${input('name', 'Task', f.name, { required: true, placeholder: 'Electrical rough-in' })}
${select('stage_id', 'Stage', l.stages, f.stage_id, { blank: '' })}
${select('trade_id', 'Trade', l.trades, f.trade_id, { blank: '(no trade)' })}
${select('space_id', 'Room', l.rooms, f.space_id, { blank: '(whole project)' })}
${select('owner_person_id', 'Owner (gets the alerts)', l.team, f.owner_person_id, { blank: l.team.length ? '(none: project leads get the alerts)' : '(nobody on the team yet)' })}
${input('planned_start', 'Planned start', f.planned_start, { type: 'date' })}
${input('planned_end', 'Planned end', f.planned_end, { type: 'date' })}
${full ? html`${input('actual_start', 'Actual start', f.actual_start, { type: 'date' })}${input('actual_end', 'Actual end', f.actual_end, { type: 'date' })}` : ''}
${textarea('description', 'What it involves', f.description)}
${full ? textarea('notes', 'Notes', f.notes) : ''}`;
  }
  const n = (f: Form, k: string) => (f[k] ? Number(f[k]) : null);

  const loadTasks = async (projectId: number) => (await pool.query(`
    SELECT b.*, t.space_id, t.owner_person_id, s.name AS room,
           (SELECT string_agg('#' || x.task_no, ', ' ORDER BY x.task_no) FROM task_dependency d JOIN task x ON x.id = d.depends_on_task_id
             WHERE d.task_id = t.id AND NOT task_status_finished(x.status)) AS waiting_nos
      FROM task_board b JOIN task t ON t.id = b.task_id LEFT JOIN space s ON s.id = t.space_id
     WHERE b.project_id = $1 ORDER BY b.task_no`, [projectId])).rows as Row[];

  const pill = (t: Row) => {
    const k = column(t);
    return html`<span class="st ${k === 'waiting' || k === 'ready' ? k : t.status}">${k === 'waiting' ? 'waiting' : k === 'ready' ? 'ready to start' : STATUS_TEXT[t.status]}</span>`;
  };

  // ------------------------------------------------------------ board / list

  app.get('/:code/tasks', withProject(async (c, p) => {
    const tasks = await loadTasks(p.id);
    const view = c.req.query('view') === 'list' ? 'list' : 'board';
    const url = `${base(p)}/tasks${view === 'list' ? '?view=list' : ''}`;
    const sets = (await pool.query(`
      SELECT * FROM (
        SELECT s.code, s.name, s.description, s.retired_on, count(t.id) AS steps,
               EXISTS (SELECT 1 FROM task x JOIN task_template tt ON tt.id = x.task_template_id WHERE x.project_id = $1 AND tt.template_set = s.code) AS used
          FROM task_template_set s LEFT JOIN task_template t ON t.template_set = s.code GROUP BY s.code) x
       WHERE retired_on IS NULL OR used ORDER BY retired_on IS NOT NULL, name`, [p.id])).rows as Row[];
    const alerts = (await pool.query(`
      SELECT n.title, n.body, n.created_at, pe.full_name FROM notification n JOIN person pe ON pe.id = n.person_id
       WHERE n.project_id = $1 ORDER BY n.created_at DESC, n.id DESC LIMIT 8`, [p.id])).rows as Row[];
    const counts = Object.fromEntries(COLUMNS.map(([k]) => [k, tasks.filter((t) => column(t) === k).length]));
    const cancelled = tasks.filter((t) => t.status === 'cancelled');

    const rules = html`<details class="box small"><summary>How the order rules work</summary>
<ul style="margin:0;padding-left:18px">
<li>A task can't be confirmed, started or finished while a prerequisite is unfinished. Done, verified or cancelled counts as finished.</li>
<li>A finished task can't be reopened once something that waits on it has started: add a new task (say, a snag fix) instead.</li>
<li>Prerequisites can't go round in a circle, and a task already under way can't be given a new unfinished prerequisite.</li>
<li>When a task's last prerequisite finishes, its owner gets a "can start" alert (no owner: the project leads).</li>
<li>Owners and people on a task must be on the project team.</li></ul></details>`;

    const card = (t: Row) => html`<a class="tcard" href="${base(p)}/tasks/${t.task_no}" ${canMoveTask(t.owner_person_id) ? raw('draggable="true"') : ''} data-no="${t.task_no}"
 data-from="${DROP_STATUS[column(t)]}" data-waiting="${t.waiting_on ? '1' : ''}"><b>#${t.task_no}</b> ${t.name}
<div class="meta">${[t.trade, t.room, t.owner].filter(Boolean).join(' · ')}${t.status === 'verified' ? ' · verified' : ''}</div>
${t.waiting_nos ? html`<div class="wait">waits on ${t.waiting_nos}</div>` : ''}${Number(t.todos_total) ? html`<div class="mt-2">${todoBar(Number(t.todos_done), Number(t.todos_total))}</div>` : ''}</a>`;
    const boardHtml = html`<div data-board data-base="${base(p)}">
<p class="small muted" style="margin:0 0 8px">${canMoveTask(null) ? 'Drag a card to another column to change its status, or click it to open the task.' : 'Drag your own tasks to another column to change their status; click any card to open it.'}</p>
<div class="board">${COLUMNS.map(([k, title]) => html`<div class="col" data-drop="${DROP_STATUS[k]}" ${['confirmed', 'in_progress', 'done'].includes(k) ? raw('data-started') : ''}>
<h3>${title} (${counts[k]})</h3><div class="refuse">still waiting: the database will refuse</div>
${tasks.filter((t) => column(t) === k).map(card)}</div>`)}</div>
<div class="col cancel-zone" data-drop="cancelled"><h3>Cancelled (${cancelled.length}) <span class="muted" style="font-weight:400">drop a card here to cancel it; drag it back to Ready to restore it</span></h3>
<div style="display:flex;gap:8px;flex-wrap:wrap">${cancelled.map(card)}</div></div>
<form id="move-form" method="post" hidden><input name="status"><input name="back" value="${base(p)}/tasks"></form>
<script>${raw(BOARD_JS)}</script></div>`;

    const listHtml = html`<table><tr><th>#</th><th>Task</th><th>Stage</th><th>Trade</th><th>Owner</th><th>Planned</th><th>Status</th><th>Next step</th></tr>
${tasks.map((t) => html`<tr class="${t.status === 'cancelled' ? 'opacity-60' : ''}"><td class="font-mono text-[13px] text-muted">#${t.task_no}</td><td><a href="${base(p)}/tasks/${t.task_no}">${t.name}</a>${t.room ? html` <span class="small muted">(${t.room})</span>` : ''}</td>
<td class="small">${t.stage ?? ''}</td><td class="small">${t.trade ?? ''}</td><td class="small">${t.owner ?? ''}</td>
<td class="small whitespace-nowrap">${t.planned_start ? fmtDate(t.planned_start) : ''}${t.planned_end ? html` → ${fmtDate(t.planned_end)}` : ''}</td>
<td><div class="flex flex-wrap items-center gap-1.5">${taskPill(t)}${todoBar(Number(t.todos_done ?? 0), Number(t.todos_total ?? 0))}</div></td><td>${nextButton(base(p), t, url)}</td></tr>`)}</table>`;

    const addForm = addDialog('Add a task', html`<form method="post" action="${base(p)}/tasks" class="grid">${await taskFields(p.id, {}, false)}
${tasks.length ? html`<div style="grid-column:1/-1"><span class="small">Waits on <span class="muted">(tick the tasks that must finish first)</span></span>
<div class="prereq-pick">${[...tasks].sort((a, b) => Number(a.status === 'cancelled') - Number(b.status === 'cancelled') || a.task_no - b.task_no).map((t) => html`<label>
<input type="checkbox" name="waits_on" value="${t.task_no}"> #${t.task_no} ${t.name} <span class="muted">(${STATUS_TEXT[t.status]})</span></label>`)}</div></div>` : ''}
<div><button>Add task</button></div></form>`);

    const body = html`${CSS}${crumbs(p)}<h1>Tasks</h1>${okBox(c.req.query('ok'))}${errorBox(c.req.query('err'))}
${tasks.length ? html`${toolbar(html`<span class="mr-2 inline-flex rounded-md border border-line-strong bg-white p-0.5 align-middle">${(['board', 'list'] as const).map((v) => html`<a href="${base(p)}/tasks${v === 'list' ? '?view=list' : ''}"
 class="${view === v ? 'bg-fg text-white' : 'text-muted hover:bg-fill'} rounded px-2.5 py-1 text-[13px] font-semibold capitalize hover:no-underline">${v}</a>`)}</span>
<b class="text-fg">${tasks.length}</b> tasks · <b class="text-fg">${counts.ready}</b> ready to start · <b class="text-fg">${counts.waiting}</b> waiting`, addButton('Add a task'))}
${view === 'board' ? boardHtml : listHtml}` : toolbar('No tasks yet. Start from a template below, or add tasks one by one.', addButton('Add a task'))}
${addForm}
<details class="box" ${tasks.length ? '' : 'open'}><summary>${tasks.length ? 'Add steps from a template' : 'Start from a template'}</summary>
${sets.map((s) => html`<div class="card"><b>${s.name}</b> <span class="muted small">(${s.steps} steps${s.retired_on ? html`, replaced on ${fmtDate(s.retired_on)}` : ''})</span>${s.description ? html`<div class="small muted">${s.description}</div>` : ''}
${s.used ? html`<p class="small" style="margin:8px 0 0">Already added to this project.</p>`
  : html`<form method="post" action="${base(p)}/tasks/from-template" style="margin-top:8px"><input type="hidden" name="set" value="${s.code}">
<button>Add these ${s.steps} steps with their order</button> <span class="small muted">numbers continue after any tasks already here</span>
${tasks.length ? html`<div class="small" style="margin-top:6px;color:var(--warn)">This project already has ${tasks.length} tasks: adding these may give it a second copy of steps it has.</div>` : ''}</form>`}</div>`)}</details>
${alerts.length ? html`<h2>Latest alerts</h2><table><tr><th>When</th><th>To</th><th>Alert</th></tr>
${alerts.map((a) => html`<tr><td class="small">${fmtTime(a.created_at)}</td><td>${a.full_name}</td><td>${a.title}<div class="small muted">${a.body}</div></td></tr>`)}</table>` : ''}
${rules}`;
    return c.html(page(`Tasks ${p.code}`, 'projects', body));
  }));

  app.post('/:code/tasks/from-template', withProject(async (c, p) => {
    const f = (await c.req.parseBody()) as Form;
    const retired = (await pool.query('SELECT retired_on FROM task_template_set WHERE code = $1', [f.set])).rows[0]?.retired_on;
    if (retired) return c.redirect(say(`${base(p)}/tasks`, 'err', `That template was replaced on ${fmtDate(retired)}. Pick one from the list.`));
    try {
      const made = (await pool.query('SELECT create_tasks_from_templates($1, $2) AS n', [p.id, f.set])).rows[0].n;
      return c.redirect(say(`${base(p)}/tasks`, 'ok', `${made} tasks added with their prerequisites.`));
    } catch (e) {
      return c.redirect(say(`${base(p)}/tasks`, 'err', dbMessage(e)));
    }
  }));

  app.post('/:code/tasks', withProject(async (c, p) => {
    const body = await c.req.parseBody({ all: true });
    const f = Object.fromEntries(Object.entries(body).map(([k, v]) => [k, Array.isArray(v) ? String(v[0]) : String(v)])) as Form;
    const waitsOn = [body.waits_on ?? []].flat().map(Number).filter((x) => x > 0);
    try {
      const no = await tx(pool, async (db) => {
        const t = (await db.query(`INSERT INTO task (project_id, name, stage_id, trade_id, space_id, owner_person_id, planned_start, planned_end, description)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id, task_no`,
          [p.id, str(f, 'name'), n(f, 'stage_id'), n(f, 'trade_id'), n(f, 'space_id'), n(f, 'owner_person_id'), str(f, 'planned_start'), str(f, 'planned_end'), str(f, 'description')])).rows[0];
        if (waitsOn.length) await db.query(`INSERT INTO task_dependency (project_id, task_id, depends_on_task_id)
          SELECT $1, $2, id FROM task WHERE project_id = $1 AND task_no = ANY ($3::int[])`, [p.id, t.id, waitsOn]);
        return t.task_no as number;
      });
      const waits = waitsOn.length ? ` It waits on ${waitsOn.sort((a, b) => a - b).map((x) => `#${x}`).join(', ')}.` : ' It waits on nothing, so it can start any time.';
      return c.redirect(say(`${base(p)}/tasks/${no}`, 'ok', `Task #${no} added.${waits}`));
    } catch (e) {
      return c.redirect(say(`${base(p)}/tasks`, 'err', dbMessage(e)));
    }
  }));

  // ------------------------------------------------------------ one task

  const findTask = async (p: Row, no: string) =>
    (await pool.query(`SELECT b.*, t.*, s.name AS room FROM task t JOIN task_board b ON b.task_id = t.id LEFT JOIN space s ON s.id = t.space_id
                        WHERE t.project_id = $1 AND t.task_no = $2`, [p.id, no])).rows[0] as Row | undefined;
  const withTask = (h: (c: Context, p: Row, t: Row) => Promise<Response>) => withProject(async (c, p) => {
    const t = await findTask(p, c.req.param('no')!);
    return t ? h(c, p, t) : c.notFound();
  });

  app.get('/:code/tasks/:no{[0-9]+}', withTask(async (c, p, t) => {
    const url = `${base(p)}/tasks/${t.task_no}`;
    const todos = (await pool.query(`SELECT td.id, td.text, td.person_id, td.done_at, pe.full_name AS who, tb.full_name AS ticked_by, ${TODO_DATA_COLUMNS}
        FROM task_todo td LEFT JOIN person pe ON pe.id = td.person_id LEFT JOIN person tb ON tb.id = td.done_by_person_id
       WHERE td.task_id = $1 ORDER BY td.sort_order, td.id`, [t.id])).rows as Row[];
    const [prereqs, dependents, others, people, team, alerts, history, near] = await Promise.all([
      pool.query(`SELECT x.task_no, x.name, x.status FROM task_dependency d JOIN task x ON x.id = d.depends_on_task_id WHERE d.task_id = $1 ORDER BY x.task_no`, [t.id]),
      pool.query(`SELECT x.task_no, x.name, x.status FROM task_dependency d JOIN task x ON x.id = d.task_id WHERE d.depends_on_task_id = $1 ORDER BY x.task_no`, [t.id]),
      pool.query(`SELECT task_no, name, status FROM task WHERE project_id = $1 AND id <> $2
                   AND id NOT IN (SELECT depends_on_task_id FROM task_dependency WHERE task_id = $2) ORDER BY task_no`, [p.id, t.id]),
      pool.query(`SELECT tp.id, tp.role, coalesce(pe.full_name, v.name) AS who, tp.vendor_id IS NOT NULL AS is_vendor
                    FROM task_participant tp LEFT JOIN person pe ON pe.id = tp.person_id LEFT JOIN vendor v ON v.id = tp.vendor_id
                   WHERE tp.task_id = $1 ORDER BY array_position(ARRAY['doer','checker','approver'], tp.role), tp.id`, [t.id]),
      lists(p.id).then((l) => l.team),
      pool.query(`SELECT n.title, n.body, n.created_at, pe.full_name FROM notification n JOIN person pe ON pe.id = n.person_id
                   WHERE n.task_id = $1 ORDER BY n.created_at DESC`, [t.id]),
      pool.query(`SELECT a.action, a.old_value, a.new_value, a.occurred_at, pe.full_name FROM activity_log a LEFT JOIN person pe ON pe.id = a.actor_person_id
                   WHERE (a.entity_type = 'task' AND a.entity_id = $1)
                      OR (a.entity_type = 'task_todo' AND a.project_id = $2 AND (a.new_value->>'task_no')::int = $3)
                   ORDER BY a.occurred_at DESC, a.id DESC`, [t.id, p.id, t.task_no]),
      pool.query(`SELECT (SELECT jsonb_build_object('no', task_no, 'name', name) FROM task WHERE project_id = $1 AND task_no < $2 ORDER BY task_no DESC LIMIT 1) AS prev,
                         (SELECT jsonb_build_object('no', task_no, 'name', name) FROM task WHERE project_id = $1 AND task_no > $2 ORDER BY task_no LIMIT 1) AS next`, [p.id, t.task_no]),
    ]);
    const f: Form = Object.fromEntries(Object.entries({
      ...t, planned_start: isoDate(t.planned_start), planned_end: isoDate(t.planned_end), actual_start: isoDate(t.actual_start), actual_end: isoDate(t.actual_end),
    }).map(([k, x]) => [k, x == null ? '' : String(x)]));
    const when = fmtTime;
    const statusRow = (x: Row) => html`<tr><td>#${x.task_no}</td><td><a href="${base(p)}/tasks/${x.task_no}">${x.name}</a></td><td>${STATUS_TEXT[x.status]}</td>`;
    const unfinished = (prereqs.rows as Row[]).filter((x) => !['done', 'verified', 'cancelled'].includes(x.status));

    // Back to the list, and on to the task before or after; once this one is finished, the next stands out.
    const { prev, next } = near.rows[0] as { prev: { no: number; name: string } | null; next: { no: number; name: string } | null };
    const finished = ['done', 'verified'].includes(t.status);
    const nav = html`<nav class="mb-3 flex flex-wrap items-center gap-2" aria-label="Tasks">
<a class="btn light min-h-9 px-3 text-[14px]" href="${base(p)}/tasks">${icon('chevron', 16, false, 'rotate-180')}All tasks</a><span class="flex-1"></span>
${prev ? html`<a class="btn light min-h-9 px-3 text-[14px]" href="${base(p)}/tasks/${prev.no}" title="#${prev.no} ${prev.name}" aria-label="Previous task: #${prev.no} ${prev.name}">${icon('chevron', 16, false, 'rotate-180')}#${prev.no}</a>` : ''}
${next ? html`<a class="btn ${finished ? '' : 'light'} min-h-9 min-w-0 px-3 text-[14px]" href="${base(p)}/tasks/${next.no}" title="#${next.no} ${next.name}" aria-label="Next task: #${next.no} ${next.name}">${finished ? 'Next: ' : ''}#${next.no}<span class="max-w-[18rem] truncate max-sm:hidden">${next.name}</span>${icon('chevron', 16)}</a>` : ''}</nav>`;
    const body = html`${CSS}${crumbs(p)}${nav}
<h1>#${t.task_no} ${t.name} ${pill(t)}</h1>${okBox(c.req.query('ok'))}${errorBox(c.req.query('err'))}
${giveTo(url, t, team as Row[])}
${todoSection(url, t, todos, team as Row[])}
${canMoveTask(t.owner_person_id) ? '' : html`<p class="small muted">Only the task's owner or the project lead can move it.</p>`}
<div class="card" ${canMoveTask(t.owner_person_id) ? '' : raw('hidden')}><b>Move to</b>
${unfinished.length ? html`<p class="small" style="margin:4px 0 8px;color:var(--warn)">Waiting on ${unfinished.map((x) => `#${x.task_no}`).join(', ')}: the database will refuse confirmed, in progress, done and verified until ${unfinished.length > 1 ? 'those are' : 'that is'} finished or cancelled.</p>` : ''}
<div class="moves" style="margin-top:6px">${STATUSES.filter((s) => s !== t.status).map((s) => html`<form method="post" action="${url}/status" data-keep><input type="hidden" name="status" value="${s}">
<button class="btn light" title="${STATUS_HELP[s]}">${STATUS_TEXT[s]}</button></form>`)}</div>
<p class="small muted" style="margin:8px 0 0">${STATUSES.map((s, i) => html`${i ? ' · ' : ''}<b>${STATUS_TEXT[s]}</b>: ${STATUS_HELP[s]}`)}</p></div>

<div class="card"><dl>
<dt>Stage</dt><dd>${t.stage ?? '—'}</dd><dt>Trade</dt><dd>${t.trade ?? '—'}</dd><dt>Room</dt><dd>${t.room ?? 'whole project'}</dd>
<dt>Owner</dt><dd>${t.owner ?? html`<span class="muted">none: project leads get its alerts</span>`}</dd>
<dt>Planned</dt><dd>${t.planned_start ? fmtDate(t.planned_start) : '—'}${t.planned_end ? html` → ${fmtDate(t.planned_end)}` : ''}</dd>
<dt>Actual</dt><dd>${t.actual_start ? fmtDate(t.actual_start) : '—'}${t.actual_end ? html` → ${fmtDate(t.actual_end)}` : ''}</dd>
<dt>What it involves</dt><dd>${t.description ?? '—'}</dd><dt>Notes</dt><dd>${t.notes ?? '—'}</dd></dl>
<details style="margin-top:10px"><summary class="small">Edit task</summary>
<form method="post" action="${url}/edit" class="grid" style="margin-top:10px">${await taskFields(p.id, f, true)}<div><button>Save</button></div></form></details></div>

<h2>Waits on (${prereqs.rowCount})</h2>
${prereqs.rowCount ? html`<table><tr><th>#</th><th>Task</th><th>Status</th><th></th></tr>${(prereqs.rows as Row[]).map((x) => html`${statusRow(x)}
<td><form method="post" action="${url}/prereq/${x.task_no}/remove"><button class="btn light">Remove</button></form></td></tr>`)}</table>` : html`<p class="muted">Nothing: it can start any time.</p>`}
${others.rowCount ? html`<form method="post" action="${url}/prereq" style="display:flex;gap:8px;margin-top:10px;max-width:560px">
<select name="prereq">${(others.rows as Row[]).map((x) => html`<option value="${x.task_no}">#${x.task_no} ${x.name} (${STATUS_TEXT[x.status]})</option>`)}</select>
<button class="btn light">Add as prerequisite</button></form>` : ''}

<h2>Needed by (${dependents.rowCount})</h2>
${dependents.rowCount ? html`<table><tr><th>#</th><th>Task</th><th>Status</th></tr>${(dependents.rows as Row[]).map((x) => html`${statusRow(x)}</tr>`)}</table>` : html`<p class="muted">Nothing waits on this task.</p>`}

<h2>People on this task (${people.rowCount})</h2>
${people.rowCount ? html`<table><tr><th>Role</th><th>Who</th><th></th></tr>${(people.rows as Row[]).map((x) => html`<tr><td>${x.role}</td><td>${x.who}${x.is_vendor ? html` <span class="tag">vendor</span>` : ''}</td>
<td><form method="post" action="${url}/people/${x.id}/remove"><button class="btn light">Remove</button></form></td></tr>`)}</table>` : html`<p class="muted">Nobody yet.</p>`}
${team.length ? html`<form method="post" action="${url}/people" style="display:flex;gap:8px;margin-top:10px;max-width:560px">
<select name="person_id">${team.map(([id, label]) => html`<option value="${id}">${label}</option>`)}</select>
<select name="role"><option value="doer">does it</option><option value="checker">checks it</option><option value="approver">approves it</option></select>
<button class="btn light">Add</button></form>` : html`<p class="small">Add people to the <a href="${base(p)}/team">team</a> first.</p>`}
<form method="post" action="${url}/vendors" style="display:flex;gap:8px;margin-top:10px;max-width:640px">
<select name="vendor_id">${await vendorOptions(pool, t.trade_id)}</select>
<select name="role" style="width:130px"><option value="doer">does it</option><option value="checker">checks it</option><option value="approver">approves it</option></select>
<button class="btn light">Add vendor</button></form>
<p class="small muted">${t.trade ? `Vendors set up for ${t.trade} are listed first.` : 'This task has no trade, so any vendor can be put on it.'} <a href="/vendors">All vendors</a></p>

<h2>Alerts (${alerts.rowCount})</h2>
${alerts.rowCount ? html`<table><tr><th>When</th><th>To</th><th>Alert</th></tr>${(alerts.rows as Row[]).map((a) => html`<tr><td class="small">${when(a.created_at)}</td><td>${a.full_name}</td><td>${a.title}<div class="small muted">${a.body}</div></td></tr>`)}</table>`
  : html`<p class="muted">None yet. An alert is sent when this task's last prerequisite finishes.</p>`}

<h2>History</h2>
<table><tr><th>When</th><th>What</th><th>Who</th></tr>${(history.rows as Row[]).map((h) => html`<tr><td class="small">${when(h.occurred_at)}</td>
<td>${h.action === 'created' ? `created as ${STATUS_TEXT[h.new_value.status]}` : h.action === 'ticked' || h.action === 'unticked' ? `${h.action} to-do: ${h.new_value.todo}` : `${STATUS_TEXT[h.old_value?.status] ?? '?'} → ${STATUS_TEXT[h.new_value.status]}`}</td><td class="small muted">${h.full_name ?? '—'}</td></tr>`)}</table>`;
    return c.html(page(`#${t.task_no} ${t.name}`, 'projects', body));
  }));

  /** For a to-do done by data: go to where it is entered, or tick it with data already saved. */
  const todoDataButtons = (url: string, x: Row, need: { button: string; path: string }) => {
    const found = x.data_found as { site_visit_id?: number; drawing_revision_id?: number; label: string } | null;
    return html`<div class="mt-1.5 flex flex-wrap items-center gap-2"><a class="btn light min-h-8 px-3 text-[13px]" href="${url.replace(/\/tasks\/\d+$/, '')}/${need.path}">${need.button}</a>
${found ? html`<form method="post" action="${url}/todos/${x.id}/link" data-keep class="m-0">${found.site_visit_id ? html`<input type="hidden" name="site_visit_id" value="${found.site_visit_id}">` : html`<input type="hidden" name="drawing_revision_id" value="${found.drawing_revision_id}">`}
<button class="text px-1 text-[13px]">or tick it with ${found.label}</button></form>` : ''}</div>`;
  };

  /** The task's checklist: tick boxes, who each to-do is for, and (for leads) adding and removing. */
  function todoSection(url: string, t: Row, todos: Row[], team: Row[]): Html {
    const done = todos.filter((x) => x.done_at).length;
    const locked = ['verified', 'cancelled'].includes(t.status);
    const manage = canEdit('tasks-add') && !locked;
    return html`<section class="sheet mb-5 p-4">
<div class="flex flex-wrap items-center justify-between gap-3"><div class="label-mono">To-dos${todos.length ? ` · ${done} of ${todos.length} done` : ''}</div>${todos.length ? todoBar(done, todos.length, 'w-40') : ''}</div>
${todos.length ? html`<ul class="todos">${todos.map((x) => {
      const mayTick = !locked && canTickTodo(x.person_id, t.owner_person_id);
      const need = x.needs ? TODO_NEEDS[x.needs] : undefined;
      const byData = need && !x.done_at;
      return html`<li class="${x.done_at ? 'done' : ''}"><form method="post" action="${url}/todos/${x.id}/${x.done_at ? 'untick' : 'tick'}" data-keep class="m-0">
<button class="tick" ${mayTick && !byData ? '' : raw('disabled')} aria-label="${x.done_at ? 'Untick' : 'Tick'}: ${x.text}" title="${byData ? `Ticks itself when ${need.what} is saved` : mayTick ? (x.done_at ? 'Untick' : 'Tick') : 'Only the person it is for, or the project lead, can tick this'}">${x.done_at ? raw('&#10003;') : ''}</button></form>
<div class="min-w-0 flex-1"><div class="todo-text">${x.text}</div><div class="text-[12.5px] text-muted">for ${x.who ?? (t.owner ? `${t.owner} (task owner)` : 'the task owner')}${x.done_at ? html` · ticked${x.ticked_by ? ` by ${x.ticked_by}` : ''} ${fmtTime(x.done_at)}${x.data_label ? ` with ${x.data_label}` : ''}` : byData ? html` · ticks itself when ${need.what} is saved` : ''}</div>
${byData && mayTick ? todoDataButtons(url, x, need) : ''}</div>
${manage ? html`<form method="post" action="${url}/todos/${x.id}/remove" class="m-0"><button class="text px-2 text-[13px] text-muted" title="Remove this to-do">Remove</button></form>` : ''}</li>`;
    })}</ul>` : html`<p class="mt-2 mb-0 text-muted">No to-dos yet.${manage ? ' Add the steps below; ticking the first one starts the task and ticking the last one finishes it.' : ''}</p>`}
${manage ? html`<form method="post" action="${url}/todos" class="mt-3 grid gap-3 border-t border-line pt-3 md:grid-cols-[1fr_220px_auto] md:items-end">
<label>New to-dos <span class="font-normal text-muted">(one per line)</span><textarea name="text" rows="2" maxlength="3000" placeholder="Measure every room&#10;Photograph each wall" required></textarea></label>
${select('person_id', 'Give to', team.map((m) => [String(m.person_id ?? m.id), m.full_name] as [string, string]), '', { blank: t.owner ? `${t.owner} (task owner)` : 'the task owner' })}
<div><button>Add</button></div></form>` : ''}
${todos.length && !locked ? html`<p class="mt-3 mb-0 text-[13px] text-muted">The first tick starts the task, the last tick finishes it; unticking moves it back to in progress.</p>` : ''}</section>`;
  }

  const todoBack = (p: Row, t: Row, f: Form) => backTo(p, f, `${base(p)}/tasks/${t.task_no}`);

  /** "Given to": one button per team member; the owner and project leads only. The person gets an alert (migration 008). */
  function giveTo(url: string, t: Row, team: Row[]): Html | string {
    if (!canEdit('tasks-add') || ['done', 'verified', 'cancelled'].includes(t.status)) return '';
    return html`<div class="mb-4 flex flex-wrap items-center gap-1.5 text-[14px]"><span class="mr-1 text-muted">Given to</span>
${team.map((m) => {
      const on = String(m.id) === String(t.owner_person_id ?? '');
      return html`<form method="post" action="${url}/owner" class="m-0" data-keep><input type="hidden" name="person_id" value="${on ? '' : m.id}">
<button class="give ${on ? 'on' : ''}" title="${on ? `Take it back from ${m.full_name}` : `Give it to ${m.full_name}`}" aria-pressed="${on ? 'true' : 'false'}">${m.full_name}</button></form>`;
    })}${team.length ? '' : html`<span class="text-muted">nobody on the team yet: add people on the Team tab</span>`}</div>`;
  }

  app.post('/:code/tasks/:no{[0-9]+}/owner', withTask(async (c, p, t) => {
    const f = (await c.req.parseBody()) as Form;
    const back = backTo(p, f, `${base(p)}/tasks/${t.task_no}`);
    try {
      const r = await pool.query(`UPDATE task SET owner_person_id = $2 WHERE id = $1 RETURNING (SELECT full_name FROM person WHERE id = $2) AS who`, [t.id, str(f, 'person_id')]);
      const who = r.rows[0]?.who as string | null;
      return c.redirect(say(back, 'ok', who ? `#${t.task_no} given to ${who}: they will see it on their Today page.` : `#${t.task_no} is no longer given to anyone.`));
    } catch (e) { return c.redirect(say(back, 'err', dbMessage(e))); }
  }));

  app.post('/:code/tasks/:no{[0-9]+}/todos', withTask(async (c, p, t) => {
    const f = (await c.req.parseBody()) as Form;
    const lines = (f.text ?? '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
    const back = todoBack(p, t, f);
    if (!lines.length) return c.redirect(say(back, 'err', 'Write at least one to-do.'));
    try {
      await tx(pool, async (db) => {
        const start = Number((await db.query('SELECT coalesce(max(sort_order), 0) AS n FROM task_todo WHERE task_id = $1', [t.id])).rows[0].n);
        for (const [i, line] of lines.entries()) {
          await db.query('INSERT INTO task_todo (project_id, task_id, sort_order, text, person_id) VALUES ($1, $2, $3, $4, $5)',
            [p.id, t.id, start + i + 1, line, str(f, 'person_id')]);
        }
      });
      return c.redirect(say(back, 'ok', `${lines.length} to-do${lines.length > 1 ? 's' : ''} added.`));
    } catch (e) { return c.redirect(say(back, 'err', dbMessage(e))); }
  }));

  /** Tick a to-do that is done by data with data already saved (a visit or a drawing revision). */
  app.post('/:code/tasks/:no{[0-9]+}/todos/:id{[0-9]+}/link', withTask(async (c, p, t) => {
    const f = (await c.req.parseBody()) as Form;
    const back = todoBack(p, t, f);
    try {
      const msg = await linkTodo(pool, t.id, c.req.param('id')!, { site_visit_id: str(f, 'site_visit_id'), drawing_revision_id: str(f, 'drawing_revision_id') });
      return c.redirect(msg ? say(back, 'ok', msg) : say(back, 'err', 'That to-do is no longer open.'));
    } catch (e) { return c.redirect(say(back, 'err', dbMessage(e))); }
  }));

  app.post('/:code/tasks/:no{[0-9]+}/todos/:id{[0-9]+}/:act{tick|untick|remove}', withTask(async (c, p, t) => {
    const f = (await c.req.parseBody()) as Form;
    const back = todoBack(p, t, f);
    const act = c.req.param('act');
    try {
      const after = await tx(pool, async (db) => {
        const r = act === 'remove'
          ? await db.query('DELETE FROM task_todo WHERE id = $1 AND task_id = $2', [c.req.param('id'), t.id])
          : await db.query(`UPDATE task_todo SET done_at = ${act === 'tick' ? 'now()' : 'NULL'} WHERE id = $1 AND task_id = $2`, [c.req.param('id'), t.id]);
        if (!r.rowCount) return null;
        return (await db.query('SELECT status FROM task WHERE id = $1', [t.id])).rows[0].status as string;
      });
      if (after === null) return c.redirect(say(back, 'err', 'That to-do is no longer there.'));
      const moved = after !== t.status ? ` #${t.task_no} is now ${STATUS_TEXT[after] ?? after}.` : '';
      return c.redirect(say(back, 'ok', `${act === 'tick' ? 'Ticked' : act === 'untick' ? 'Unticked' : 'Removed'}.${moved}`));
    } catch (e) { return c.redirect(say(back, 'err', dbMessage(e))); }
  }));

  app.post('/:code/tasks/:no{[0-9]+}/status', withTask(async (c, p, t) => {
    const f = (await c.req.parseBody()) as Form;
    const back = backTo(p, f, `${base(p)}/tasks/${t.task_no}`);
    try {
      // Moving forward fills today's date as the actual start/end when those are empty. Alerts written by the
      // database in the same transaction carry its timestamp, which is how they are counted.
      const unblocked = await tx(pool, async (db) => {
        await db.query(`UPDATE task SET status = $1,
            actual_start = CASE WHEN $1 IN ('in_progress','done','verified') THEN coalesce(actual_start, least($2::date, coalesce(actual_end, $2::date))) ELSE actual_start END,
            actual_end   = CASE WHEN $1 IN ('done','verified') THEN coalesce(actual_end, greatest($2::date, coalesce(actual_start, $2::date))) ELSE actual_end END
          WHERE id = $3`, [f.status, today(), t.id]);
        return Number((await db.query(`SELECT count(DISTINCT task_id) FROM notification WHERE project_id = $1 AND created_at = now()`, [p.id])).rows[0].count);
      });
      return c.redirect(say(back, 'ok', `#${t.task_no} is now ${STATUS_TEXT[f.status] ?? f.status}.${unblocked ? ` ${unblocked} task${unblocked > 1 ? 's' : ''} can start now: alert${unblocked > 1 ? 's' : ''} sent.` : ''}`));
    } catch (e) {
      return c.redirect(say(back, 'err', dbMessage(e)));
    }
  }));

  app.post('/:code/tasks/:no{[0-9]+}/edit', withTask(async (c, p, t) => {
    const f = (await c.req.parseBody()) as Form;
    const url = `${base(p)}/tasks/${t.task_no}`;
    try {
      await pool.query(`UPDATE task SET name=$1, stage_id=$2, trade_id=$3, space_id=$4, owner_person_id=$5, planned_start=$6, planned_end=$7,
          actual_start=$8, actual_end=$9, description=$10, notes=$11 WHERE id=$12`,
        [str(f, 'name'), n(f, 'stage_id'), n(f, 'trade_id'), n(f, 'space_id'), n(f, 'owner_person_id'), str(f, 'planned_start'), str(f, 'planned_end'),
          str(f, 'actual_start'), str(f, 'actual_end'), str(f, 'description'), str(f, 'notes'), t.id]);
      return c.redirect(say(url, 'ok', 'Saved.'));
    } catch (e) {
      return c.redirect(say(url, 'err', `Not saved. ${dbMessage(e)}`));
    }
  }));

  app.post('/:code/tasks/:no{[0-9]+}/prereq', withTask(async (c, p, t) => {
    const f = (await c.req.parseBody()) as Form;
    const url = `${base(p)}/tasks/${t.task_no}`;
    try {
      await pool.query(`INSERT INTO task_dependency (project_id, task_id, depends_on_task_id)
        SELECT $1, $2, id FROM task WHERE project_id = $1 AND task_no = $3`, [p.id, t.id, f.prereq]);
      return c.redirect(say(url, 'ok', `#${t.task_no} now waits on #${f.prereq}.`));
    } catch (e) {
      return c.redirect(say(url, 'err', dbMessage(e)));
    }
  }));

  app.post('/:code/tasks/:no{[0-9]+}/prereq/:pre{[0-9]+}/remove', withTask(async (c, p, t) => {
    await pool.query(`DELETE FROM task_dependency WHERE task_id = $1 AND depends_on_task_id = (SELECT id FROM task WHERE project_id = $2 AND task_no = $3)`,
      [t.id, p.id, c.req.param('pre')]);
    return c.redirect(say(`${base(p)}/tasks/${t.task_no}`, 'ok', `#${t.task_no} no longer waits on #${c.req.param('pre')}.`));
  }));

  app.post('/:code/tasks/:no{[0-9]+}/people', withTask(async (c, p, t) => {
    const f = (await c.req.parseBody()) as Form;
    const url = `${base(p)}/tasks/${t.task_no}`;
    try {
      await pool.query('INSERT INTO task_participant (project_id, task_id, role, person_id) VALUES ($1,$2,$3,$4)', [p.id, t.id, f.role, n(f, 'person_id')]);
      return c.redirect(say(url, 'ok', 'Added.'));
    } catch (e) {
      return c.redirect(say(url, 'err', dbMessage(e)));
    }
  }));

  app.post('/:code/tasks/:no{[0-9]+}/people/:id{[0-9]+}/remove', withTask(async (c, p, t) => {
    await pool.query('DELETE FROM task_participant WHERE id = $1 AND task_id = $2', [c.req.param('id'), t.id]);
    return c.redirect(say(`${base(p)}/tasks/${t.task_no}`, 'ok', 'Removed.'));
  }));
}
