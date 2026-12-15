// Today: the first screen after signing in. Everyone sees their own tasks, their alerts and their projects;
// the rest depends on the role: what can start (owner, project lead), open problems on site (site supervisor),
// drawings not yet on site (designer), tasks still without a vendor (accounts).
import type { Hono } from 'hono';
import { html } from 'hono/html';
import type pg from 'pg';
import { current } from './access.ts';
import { PROJECT_EXTRAS } from './data.ts';
import { icon } from './icons.ts';
import { daysLate, nextButton, taskPill, todoBar } from './moves.ts';
import { errorBox, fmtDate, fmtTime, label, okBox, page, segments, stageLine, type Html } from './ui.ts';

const base = (code: string) => `/projects/${encodeURIComponent(code)}`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const SEV_TONE: Record<string, string> = { critical: 'tone-late', high: 'tone-late', medium: 'tone-wait', low: 'tone-plain' };

/** A white sheet of rows, or a quiet line when there is nothing. */
const rows = (items: Html[], empty: string) => items.length
  ? html`<div class="sheet divide-y divide-line">${items}</div>`
  : html`<div class="sheet px-4 py-3.5 text-[14px] text-muted">${empty}</div>`;

/** Open to-dos, grouped under their task, each with a tick box that comes back here. */
function todoList(list: Record<string, any>[]) {
  if (!list.length) return html`<div class="sheet px-4 py-3.5 text-[14px] text-muted">No to-dos for you. They show here when someone gives you one, or on tasks you own.</div>`;
  const groups: Record<string, any>[][] = [];
  for (const x of list) { const g = groups.at(-1); if (g && g[0].code === x.code && g[0].task_no === x.task_no) g.push(x); else groups.push([x]); }
  return html`<div class="sheet divide-y divide-line">${groups.map((g) => html`<div class="px-4 py-3">
<div class="text-[13px] text-muted"><a href="${base(g[0].code)}/tasks/${g[0].task_no}" class="font-medium text-fg no-underline hover:underline">#${g[0].task_no} ${g[0].task}</a> · <a href="${base(g[0].code)}" class="text-muted">${g[0].project}</a>
${g[0].waiting_on ? html` · <span class="pill tone-wait" title="Waits on ${g[0].waiting_on}">waits on ${(String(g[0].waiting_on).match(/#\d+/g) ?? []).join(', ')}</span>` : ''}</div>
<ul class="todos compact">${g.map((x) => html`<li><form method="post" action="${base(x.code)}/tasks/${x.task_no}/todos/${x.id}/tick" data-keep class="m-0"><input type="hidden" name="back" value="/today">
<button class="tick" aria-label="Tick: ${x.text}" title="Tick"></button></form><div class="todo-text min-w-0 flex-1">${x.text}</div></li>`)}</ul></div>`)}</div>`;
}

export function todayRoutes(app: Hono, pool: pg.Pool): void {
  app.get('/today', async (c) => {
    const ctx = current()!;
    const { me, access: a, projectIds: ids } = ctx;
    const scope = (col: string, n: number) => `($${n}::bigint[] IS NULL OR ${col} = ANY($${n}))`;

    const [todos, mine, alerts, projects] = await Promise.all([
      pool.query(`SELECT td.id, td.text, t.task_no, t.name AS task, b.waiting_on, p.code, p.name AS project
                    FROM task_todo td JOIN task t ON t.id = td.task_id JOIN task_board b ON b.task_id = t.id JOIN project p ON p.id = td.project_id
                   WHERE td.done_at IS NULL AND coalesce(td.person_id, t.owner_person_id) = $1 AND t.status NOT IN ('verified','cancelled') AND ${scope('td.project_id', 2)}
                   ORDER BY p.id DESC, t.task_no, td.sort_order, td.id LIMIT 60`, [me.id, ids]),
      pool.query(`SELECT b.*, t.owner_person_id, t.planned_end, p.code, p.name AS project FROM task_board b JOIN task t ON t.id = b.task_id JOIN project p ON p.id = b.project_id
                   WHERE t.owner_person_id = $1 AND t.status NOT IN ('done','verified','cancelled') AND ${scope('b.project_id', 2)}
                   ORDER BY array_position(ARRAY['in_progress','confirmed','planned'], b.status), NOT b.ready_to_start, t.planned_end NULLS LAST, b.task_no`, [me.id, ids]),
      pool.query(`SELECT n.*, p.code FROM notification n JOIN project p ON p.id = n.project_id WHERE n.person_id = $1 ORDER BY n.created_at DESC LIMIT 6`, [me.id]),
      pool.query(`SELECT p.code, p.name, p.city, p.target_handover_date, c.name AS client, ${PROJECT_EXTRAS},
                   (SELECT count(*) FROM task t WHERE t.project_id = p.id AND t.status NOT IN ('done','verified','cancelled') AND t.planned_end < current_date) AS late
                   FROM project p LEFT JOIN client c ON c.id = p.client_id WHERE p.status = 'active' AND ${scope('p.id', 1)} ORDER BY p.id DESC`, [ids]),
    ]);

    // The part that depends on the role.
    let roleBlock: Html | string = '';
    if (a.tasks === 'all') {
      const r = await pool.query(`SELECT b.*, t.owner_person_id, t.planned_end, p.code, p.name AS project FROM task_board b JOIN task t ON t.id = b.task_id JOIN project p ON p.id = b.project_id
        WHERE b.ready_to_start AND t.owner_person_id IS DISTINCT FROM $1 AND ${scope('b.project_id', 2)} ORDER BY p.id DESC, b.task_no LIMIT 8`, [me.id, ids]);
      roleBlock = html`${label('Ready to start on your projects', r.rowCount)}${rows(r.rows.map((t) => html`<div class="flex items-center gap-3 px-4 py-3">
<div class="min-w-0 flex-1"><a href="${base(t.code)}/tasks/${t.task_no}" class="font-medium text-fg no-underline hover:underline">${t.name}</a>
<div class="mt-0.5 text-[13px] text-muted">#${t.task_no} · ${[t.trade, t.owner ? `owner ${t.owner}` : 'no owner yet'].filter(Boolean).join(' · ')} · <a href="${base(t.code)}" class="text-muted">${t.project}</a></div></div>
${nextButton(base(t.code), t, '/today')}</div>`), 'Nothing is ready to start: every open task waits on another, or is already moving.')}`;
    } else if (a.tabs.includes('problems') && a.site === 'edit' && me.role === 'site_supervisor') {
      const r = await pool.query(`SELECT o.*, s.name AS room, p.code, p.name AS project FROM observation o JOIN project p ON p.id = o.project_id LEFT JOIN space s ON s.id = o.space_id
        WHERE o.status IN ('open','in_progress') AND ${scope('o.project_id', 1)}
        ORDER BY array_position(ARRAY['critical','high','medium','low'], o.severity), o.id LIMIT 8`, [ids]);
      roleBlock = html`${label('Open problems on your sites', r.rowCount)}${rows(r.rows.map((o) => html`<a href="${base(o.code)}/problems" class="flex items-start gap-3 px-4 py-3 text-fg no-underline hover:bg-fill/60">
<span class="pill ${SEV_TONE[o.severity] ?? 'tone-plain'}">${o.severity}</span><span class="min-w-0 flex-1"><span class="font-medium">${o.description}</span>
<span class="mt-0.5 block text-[13px] text-muted">${[o.room ?? 'whole site', o.project].join(' · ')}</span></span>${icon('chevron', 18, false, 'mt-0.5 text-muted')}</a>`),
        'No open problems on your sites.')}`;
    } else if (me.role === 'designer') {
      const r = await pool.query(`SELECT * FROM (SELECT d.id, d.number, d.title, p.code, p.name AS project,
          (SELECT r.revision_code FROM drawing_revision r WHERE r.drawing_id = d.id ORDER BY r.id DESC LIMIT 1) AS latest,
          (SELECT r.revision_code FROM drawing_revision r WHERE r.drawing_id = d.id AND r.status = 'issued_for_construction' LIMIT 1) AS gfc
        FROM drawing d JOIN project p ON p.id = d.project_id WHERE ${scope('d.project_id', 1)}) x
        WHERE latest IS DISTINCT FROM gfc ORDER BY code, number LIMIT 8`, [ids]);
      roleBlock = html`${label('Drawings not on site yet', r.rowCount)}${rows(r.rows.map((d) => html`<a href="${base(d.code)}/drawings/${d.id}" class="flex items-center gap-3 px-4 py-3 text-fg no-underline hover:bg-fill/60">
<span class="font-mono text-[13px] text-muted">${d.number}</span><span class="min-w-0 flex-1"><span class="font-medium">${d.title}</span>
<span class="mt-0.5 block text-[13px] text-muted">${d.gfc ? `On site: ${d.gfc} · newer: ${d.latest}` : d.latest ? `${d.latest} not issued for construction yet` : 'No revision yet'} · ${d.project}</span></span>${icon('chevron', 18, false, 'text-muted')}</a>`),
        'Every drawing on your projects has its latest revision on site.')}`;
    } else if (me.role === 'accounts') {
      const r = await pool.query(`SELECT p.code, p.name AS project, count(*) AS n FROM task k JOIN project p ON p.id = k.project_id
        WHERE k.trade_id IS NOT NULL AND k.status NOT IN ('done','verified','cancelled')
          AND NOT EXISTS (SELECT 1 FROM task_participant tp WHERE tp.task_id = k.id AND tp.vendor_id IS NOT NULL) AND ${scope('k.project_id', 1)}
        GROUP BY p.id ORDER BY p.id DESC`, [ids]);
      roleBlock = html`${label('Tasks that need a vendor', r.rows.reduce((s, x) => s + Number(x.n), 0))}${rows(r.rows.map((x) => html`<a href="${base(x.code)}/vendors" class="flex items-center gap-3 px-4 py-3 text-fg no-underline hover:bg-fill/60">
<span class="min-w-0 flex-1 font-medium">${x.project}</span><span class="pill tone-wait">${plural(Number(x.n), 'task')}</span>${icon('chevron', 18, false, 'text-muted')}</a>`),
        'Every unfinished task with a trade has a vendor.')}`;
    }

    const hour = Number(new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', hour12: false }).format(new Date()));
    const greet = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
    const day = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short' }).format(new Date());
    const first = me.full_name.split(/\s+/)[0];

    const body = html`<h1 class="mb-1">Today</h1>
<p class="text-[14px] text-muted">${greet}, ${first}. ${day}. <span class="max-sm:hidden">· Signed in as ${a.label.toLowerCase()}: ${a.short.toLowerCase()}.</span></p>
${okBox(c.req.query('ok'))}${errorBox(c.req.query('err'))}
<div class="mt-6 grid grid-cols-1 gap-x-8 gap-y-7 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
<div class="flex min-w-0 flex-col gap-7">
<section>${label('Your to-dos', todos.rowCount)}${todoList(todos.rows)}</section>
<section>${label('Your tasks', mine.rowCount)}${rows(mine.rows.map((t) => html`<div class="flex items-start gap-3 px-4 py-3">
<div class="min-w-0 flex-1"><a href="${base(t.code)}/tasks/${t.task_no}" class="font-semibold text-fg no-underline hover:underline">${t.name}</a>
<div class="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px]">${taskPill(t)}${todoBar(Number(t.todos_done ?? 0), Number(t.todos_total ?? 0))}<a href="${base(t.code)}" class="text-muted">${t.project}</a>
${t.planned_end && !daysLate(t) ? html`<span class="text-muted">due ${fmtDate(t.planned_end)}</span>` : ''}</div></div>
${nextButton(base(t.code), t, '/today')}</div>`), 'Nothing is yours right now. Tasks show here when you are their owner.')}</section>
${roleBlock ? html`<section>${roleBlock}</section>` : ''}
</div>
<div class="flex min-w-0 flex-col gap-7">
<section><div class="flex items-baseline justify-between">${label(a.allProjects ? 'Projects' : 'Your projects', projects.rowCount)}<a href="/projects" class="text-[14px]">See all</a></div>
${rows(projects.rows.map((p) => html`<a href="${base(p.code)}" class="flex items-center gap-3 px-4 py-3.5 text-fg no-underline hover:bg-fill/60">
<span class="min-w-0 flex-1"><span class="block font-semibold">${p.name}</span>
<span class="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px]">${segments(p.stage_marks, 'w-[110px]')}${stageLine(p)}</span>
<span class="mt-1.5 flex flex-wrap gap-1.5">${Number(p.late) ? html`<span class="pill tone-late">${plural(Number(p.late), 'task')} overdue</span>` : html`<span class="pill tone-ok">Nothing overdue</span>`}
${Number(p.open_problems) ? html`<span class="pill tone-wait">${plural(Number(p.open_problems), 'open problem')}</span>` : ''}
${Number(p.ready_tasks) ? html`<span class="pill tone-info">${Number(p.ready_tasks)} ready to start</span>` : ''}</span></span>${icon('chevron', 18, false, 'text-muted')}</a>`),
  a.allProjects ? 'No active projects.' : 'You are not on a project team yet. The project lead adds you on the Team section of a project.')}</section>
<section>${label('Alerts for you', alerts.rowCount)}${rows(alerts.rows.map((n) => html`<a href="${base(n.code)}/tasks" class="flex items-start gap-3 px-4 py-3 text-fg no-underline hover:bg-fill/60">
<span class="mt-0.5 grid size-8 shrink-0 place-items-center rounded-md ${n.read_at ? 'bg-fill text-muted' : 'bg-accent-soft text-accent'}">${icon('bell', 16)}</span>
<span class="min-w-0 flex-1"><span class="block font-medium">${n.title}</span><span class="mt-0.5 block text-[13px] text-muted">${n.body ?? ''} · ${fmtTime(n.created_at)}</span></span></a>`),
  'No alerts. You get one when a task you own can start.')}</section>
</div></div>
<p class="mt-10 border-t border-line pt-4 text-[13px] text-muted">${a.sees} <a href="/signin" class="text-muted">Switch person</a></p>`;
    return c.html(page('Today', 'today', body));
  });
}
