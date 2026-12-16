// Today: the first screen after signing in. Everyone sees their own tasks, their alerts and their projects;
// the rest depends on the role: what can start (owner, project lead), open problems on site (site supervisor),
// drawings not yet on site (designer), tasks still without a vendor (accounts).
import type { Hono } from 'hono';
import { html, raw } from 'hono/html';
import type pg from 'pg';
import { current } from './access.ts';
import { PROJECT_EXTRAS } from './data.ts';
import { icon } from './icons.ts';
import { daysLate, nextButton, taskPill, todoBar } from './moves.ts';
import { errorBox, fmtDate, fmtTime, label, okBox, page, segments, stageLine, type Html } from './ui.ts';
import { TODO_DATA_COLUMNS, TODO_NEEDS } from './todo-links.ts';

const base = (code: string) => `/projects/${encodeURIComponent(code)}`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const SEV_TONE: Record<string, string> = { critical: 'tone-late', high: 'tone-late', medium: 'tone-wait', low: 'tone-plain' };

/** A white sheet of rows, or a quiet line when there is nothing. */
const rows = (items: Html[], empty: string) => items.length
  ? html`<div class="sheet divide-y divide-line">${items}</div>`
  : html`<div class="sheet px-4 py-3.5 text-[14px] text-muted">${empty}</div>`;

/** A tick box that posts to `action`, coming back to Today. */
const tickForm = (action: string, label: string, opts: { status?: string; done?: boolean; disabled?: string } = {}) => html`<form method="post" action="${action}" data-keep class="m-0">
<input type="hidden" name="back" value="/today">${opts.status ? html`<input type="hidden" name="status" value="${opts.status}">` : ''}
<button class="tick" ${opts.disabled ? raw('disabled') : ''} aria-label="${opts.done ? 'Untick' : 'Tick'}: ${label}" title="${opts.disabled ?? (opts.done ? 'Untick' : 'Tick it off')}">${opts.done ? raw('&#10003;') : ''}</button></form>`;

/** One of your to-dos. One done by data (migration 009) has no tick box: a button to where it is entered, and the data already saved, if any. */
function todoLine(url: string, projectUrl: string, x: Record<string, any>) {
  const need = x.needs ? TODO_NEEDS[x.needs] : undefined;
  if (!need) return html`<li>${tickForm(`${url}/todos/${x.id}/tick`, x.text)}<div class="todo-text min-w-0 flex-1">${x.text}</div></li>`;
  const found = x.data_found as { site_visit_id?: number; drawing_revision_id?: number; label: string } | null;
  return html`<li>${tickForm(`${url}/todos/${x.id}/tick`, x.text, { disabled: `Ticks itself when ${need.what} is saved` })}<div class="min-w-0 flex-1"><div class="todo-text">${x.text}</div>
<div class="mt-1 flex flex-wrap items-center gap-2"><a class="btn light min-h-8 px-3 text-[13px]" href="${projectUrl}/${need.path}">${need.button}</a>
${found ? html`<form method="post" action="${url}/todos/${x.id}/link" data-keep class="m-0"><input type="hidden" name="back" value="/today">${found.site_visit_id ? html`<input type="hidden" name="site_visit_id" value="${found.site_visit_id}">` : html`<input type="hidden" name="drawing_revision_id" value="${found.drawing_revision_id}">`}
<button class="text px-1 text-[13px]">or tick it with ${found.label}</button></form>` : ''}</div></div></li>`;
}

/**
 * Every task that is yours (you own it, or someone gave you to-dos on it), with a tick box, and your to-dos under
 * it. Ticking a task with no to-dos finishes it; a task with to-dos finishes with its last to-do (database rule).
 * Tasks you finished today stay at the bottom, ticked, so a wrong tick can be undone.
 */
function myTasks(list: Record<string, any>[], todos: Record<string, any>[], done: Record<string, any>[]) {
  if (!list.length && !done.length) return html`<div class="sheet px-4 py-3.5 text-[14px] text-muted">Nothing is yours right now. Tasks show here when the project lead or the owner gives you one, or gives you a to-do.</div>`;
  const byTask = new Map<string, Record<string, any>[]>();
  for (const x of todos) byTask.set(String(x.task_id), [...(byTask.get(String(x.task_id)) ?? []), x]);
  const row = (t: Record<string, any>) => {
    const url = `${base(t.code)}/tasks/${t.task_no}`;
    const mine = byTask.get(String(t.task_id)) ?? [];
    const open = Number(t.todos_total) - Number(t.todos_done);
    const why = !t.i_own ? `Only ${t.owner ?? 'the project lead'} can tick the whole task: tick your to-dos`
      : open > 0 ? `${open} to-do${open > 1 ? 's' : ''} left: the last one you tick finishes it`
      : t.waiting_on ? `Waits on ${t.waiting_on}` : undefined;
    return html`<li><div class="flex items-start gap-3">${tickForm(`${url}/status`, `#${t.task_no} ${t.name}`, { status: 'done', disabled: why })}
<div class="min-w-0 flex-1"><a href="${url}" class="font-semibold text-fg no-underline hover:underline">#${t.task_no} ${t.name}</a>
<div class="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px]">${taskPill(t)}${todoBar(Number(t.todos_done ?? 0), Number(t.todos_total ?? 0))}<a href="${base(t.code)}" class="text-muted">${t.project}</a>
${!t.i_own ? html`<span class="text-muted">· ${t.owner ? `${t.owner}'s task` : 'nobody owns it'}</span>` : ''}${t.planned_end && !daysLate(t) ? html`<span class="text-muted">due ${fmtDate(t.planned_end)}</span>` : ''}</div>
${mine.length ? html`<ul class="todos compact">${mine.map((x) => todoLine(url, base(t.code), x))}</ul>` : ''}</div>
${t.i_own && !Number(t.todos_total) && ['planned', 'confirmed'].includes(t.status) && !t.waiting_on ? nextButton(base(t.code), t, '/today') : ''}</div></li>`;
  };
  return html`<div class="sheet px-4"><ul class="mytasks">${list.map(row)}
${done.map((t) => html`<li class="done"><div class="flex items-start gap-3">${Number(t.todos_total)
      ? tickForm(`${base(t.code)}/tasks/${t.task_no}`, `#${t.task_no} ${t.name}`, { done: true, disabled: 'Finished by its to-dos: untick one on the task page to reopen it' })
      : tickForm(`${base(t.code)}/tasks/${t.task_no}/status`, `#${t.task_no} ${t.name}`, { status: 'in_progress', done: true })}
<div class="min-w-0 flex-1"><a href="${base(t.code)}/tasks/${t.task_no}" class="todo-text text-muted">#${t.task_no} ${t.name}</a>
<div class="mt-0.5 text-[13px] text-muted">done today · ${t.project}</div></div></div></li>`)}</ul></div>`;
}

export function todayRoutes(app: Hono, pool: pg.Pool): void {
  app.get('/today', async (c) => {
    const ctx = current()!;
    const { me, access: a, projectIds: ids } = ctx;
    const scope = (col: string, n: number) => `($${n}::bigint[] IS NULL OR ${col} = ANY($${n}))`;

    const [todos, mine, doneToday, alerts, projects] = await Promise.all([
      pool.query(`SELECT td.id, td.text, td.task_id, ${TODO_DATA_COLUMNS} FROM task_todo td JOIN task t ON t.id = td.task_id
                   WHERE td.done_at IS NULL AND coalesce(td.person_id, t.owner_person_id) = $1 AND t.status NOT IN ('done','verified','cancelled')
                     AND ${scope('td.project_id', 2)} ORDER BY td.sort_order, td.id`, [me.id, ids]),
      pool.query(`SELECT b.*, t.owner_person_id, t.planned_end, p.code, p.name AS project, (t.owner_person_id = $1) AS i_own
                    FROM task_board b JOIN task t ON t.id = b.task_id JOIN project p ON p.id = b.project_id
                   WHERE t.status NOT IN ('done','verified','cancelled') AND ${scope('b.project_id', 2)}
                     AND (t.owner_person_id = $1 OR EXISTS (SELECT 1 FROM task_todo td WHERE td.task_id = t.id AND td.done_at IS NULL AND td.person_id = $1))
                   ORDER BY p.id DESC, array_position(ARRAY['in_progress','confirmed','planned'], b.status), NOT b.ready_to_start, t.planned_end NULLS LAST, b.task_no`, [me.id, ids]),
      pool.query(`SELECT b.*, p.code, p.name AS project FROM task_board b JOIN task t ON t.id = b.task_id JOIN project p ON p.id = b.project_id
                   WHERE t.owner_person_id = $1 AND t.status = 'done' AND (t.done_at AT TIME ZONE 'Asia/Kolkata')::date = (now() AT TIME ZONE 'Asia/Kolkata')::date
                     AND ${scope('b.project_id', 2)} ORDER BY t.done_at DESC`, [me.id, ids]),
      pool.query(`SELECT n.*, p.code, t.task_no FROM notification n JOIN project p ON p.id = n.project_id LEFT JOIN task t ON t.id = n.task_id WHERE n.person_id = $1 ORDER BY n.created_at DESC LIMIT 6`, [me.id]),
      pool.query(`SELECT p.code, p.name, p.city, p.target_handover_date, c.name AS client, ${PROJECT_EXTRAS},
                   (SELECT count(*) FROM task t WHERE t.project_id = p.id AND t.status NOT IN ('done','verified','cancelled') AND t.planned_end < current_date) AS late
                   FROM project p LEFT JOIN client c ON c.id = p.client_id WHERE p.status = 'active' AND ${scope('p.id', 1)} ORDER BY p.id DESC`, [ids]),
    ]);

    // The owner and project leads give out work: open tasks nobody has yet, with a button per team member.
    let giveOut: Html | string = '';
    if (a.tasks === 'all') {
      const r = await pool.query(`SELECT b.*, p.code, p.name AS project, b.project_id FROM task_board b JOIN task t ON t.id = b.task_id JOIN project p ON p.id = b.project_id
          WHERE t.owner_person_id IS NULL AND t.status NOT IN ('done','verified','cancelled') AND p.status <> 'closed' AND ${scope('b.project_id', 1)}
          ORDER BY p.id DESC, NOT b.ready_to_start, b.task_no`, [ids]);
      const shown = c.req.query('give') === 'all' ? r.rows : r.rows.slice(0, 8);
      const teams = new Map<string, Record<string, any>[]>();
      if (shown.length) {
        const t = await pool.query(`SELECT m.project_id, m.project_role, pe.id, pe.full_name FROM project_member m JOIN person pe ON pe.id = m.person_id
            WHERE m.left_on IS NULL AND pe.is_active AND m.project_id = ANY($1) ORDER BY pe.full_name`, [[...new Set(shown.map((x) => x.project_id))]]);
        for (const m of t.rows) teams.set(String(m.project_id), [...(teams.get(String(m.project_id)) ?? []), m]);
      }
      giveOut = html`<section>${label('Not given to anyone yet', r.rowCount)}${rows(shown.map((t) => {
        const team = teams.get(String(t.project_id)) ?? [];
        return html`<div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3">
<div class="min-w-0"><a href="${base(t.code)}/tasks/${t.task_no}" class="font-medium text-fg no-underline hover:underline">#${t.task_no} ${t.name}</a>
<div class="text-[13px] text-muted">${t.project}${t.ready_to_start ? ' · can start now' : ''}</div></div>
${team.length ? html`<form method="post" action="${base(t.code)}/tasks/${t.task_no}/owner" class="m-0 flex items-center gap-2" data-keep>
<input type="hidden" name="back" value="/today"><select name="person_id" required aria-label="Give #${t.task_no} to" style="min-width:14rem">
<option value="">Give to…</option>${team.map((m) => html`<option value="${m.id}">${m.full_name} · ${String(m.project_role).replaceAll('_', ' ')}</option>`)}</select><button class="btn light">Give</button></form>`
  : html`<a href="${base(t.code)}/team" class="text-[13px]">add people to the team first</a>`}</div>`;
      }),
        'Every open task has someone on it.')}
${(r.rowCount ?? 0) > shown.length ? html`<p class="mt-2 text-[13px]"><a href="/today?give=all">Show all ${r.rowCount}</a></p>` : ''}</section>`;
    }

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
<section>${label('Your tasks', mine.rowCount)}${myTasks(mine.rows, todos.rows, doneToday.rows)}</section>
${giveOut}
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
<section>${label('Alerts for you', alerts.rowCount)}${rows(alerts.rows.map((n) => html`<a href="${base(n.code)}/tasks${n.task_no ? `/${n.task_no}` : ''}" class="flex items-start gap-3 px-4 py-3 text-fg no-underline hover:bg-fill/60">
<span class="mt-0.5 grid size-8 shrink-0 place-items-center rounded-md ${n.read_at ? 'bg-fill text-muted' : 'bg-accent-soft text-accent'}">${icon('bell', 16)}</span>
<span class="min-w-0 flex-1"><span class="block font-medium">${n.title}</span><span class="mt-0.5 block text-[13px] text-muted">${n.body ?? ''} · ${fmtTime(n.created_at)}</span></span></a>`),
  'No alerts. You get one when someone gives you a task, or a task of yours can start.')}</section>
</div></div>
<p class="mt-10 border-t border-line pt-4 text-[13px] text-muted">${a.sees} <a href="/signin" class="text-muted">Switch person</a></p>`;
    return c.html(page('Today', 'today', body));
  });
}
