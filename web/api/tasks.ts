// Tasks: the board of what's waiting, ready, under way and finished; a page per task with its to-dos, prerequisites,
// people, alerts and history; giving work out; tasks from a template. The database enforces the order of work, and
// its refusals come back as their readable sentences (fail -> dbMessage). Today's data is in tasks-today.ts.
// Every address is /api + the old page's address, so web/session.ts applies the old role checks to it.
import type { Context, Hono } from 'hono';
import type pg from 'pg';
import type { ApiDeps } from '../api.ts';
import { current } from '../access.ts';
import { str, tx } from '../data.ts';
import { dbMessage } from '../ui.ts';
import { today } from '../../scripts/lib/cli.ts';
import { STATUS_TEXT } from '../lib/tasks-status.ts';
import { fail, formOf, jsonOf, notFound, withProject, type Form, type Row } from './lib.ts';
import { todayApi } from './tasks-today.ts';
import { TODO_DATA_COLUMNS, linkTodo, withNeed } from '../lib/todo-need.ts';
import { listMessages, tellable } from './messages.ts';

const n = (f: Form, k: string) => (f[k] ? Number(f[k]) : null);
const num = (x: unknown) => (x == null ? null : Number(x));

/** Stages, trades, rooms and the team: the choices of the add and edit forms. */
async function lists(pool: pg.Pool, projectId: number) {
  const [stages, trades, rooms, team] = await Promise.all([
    pool.query('SELECT id::int, name FROM stage ORDER BY sort_order'),
    pool.query('SELECT id::int, name FROM trade ORDER BY name'),
    pool.query('SELECT id::int, name FROM space WHERE project_id = $1 ORDER BY name', [projectId]),
    pool.query(`SELECT pe.id::int, pe.full_name, m.project_role FROM project_member m JOIN person pe ON pe.id = m.person_id
                 WHERE m.project_id = $1 AND m.left_on IS NULL ORDER BY pe.full_name`, [projectId]),
  ]);
  return {
    stages: stages.rows as { id: number; name: string }[], trades: trades.rows as { id: number; name: string }[],
    rooms: rooms.rows as { id: number; name: string }[], team: team.rows as { id: number; full_name: string; project_role: string }[],
  };
}

/** The board's rows: the task_board view plus room, owner id and the numbers it still waits on. */
const loadTasks = async (pool: pg.Pool, projectId: number) => (await pool.query(`
  SELECT b.task_no, b.name, b.status, b.trade, b.stage, b.owner, b.waiting_on, b.ready_to_start, b.planned_start, b.planned_end,
         b.todos_total, b.todos_done, t.space_id::int, t.owner_person_id::int, s.name AS room,
         (SELECT string_agg('#' || x.task_no, ', ' ORDER BY x.task_no) FROM task_dependency d JOIN task x ON x.id = d.depends_on_task_id
           WHERE d.task_id = t.id AND NOT task_status_finished(x.status)) AS waiting_nos
    FROM task_board b JOIN task t ON t.id = b.task_id LEFT JOIN space s ON s.id = t.space_id
   WHERE b.project_id = $1 ORDER BY b.task_no`, [projectId])).rows as Row[];

/** One line of a task's history, in words. */
function historyText(h: Row): string {
  if (h.action === 'created') return `created as ${STATUS_TEXT[h.new_value?.status]}`;
  if (h.action === 'ticked' || h.action === 'unticked') return `${h.action} to-do: ${h.new_value?.todo}`;
  return `${STATUS_TEXT[h.old_value?.status] ?? '?'} → ${STATUS_TEXT[h.new_value?.status]}`;
}

/** Vendor choices for a task: those set up for its trade first, the rest after (the database will refuse them). No money. */
async function vendorChoices(pool: pg.Pool, tradeId: number | null) {
  const rows = (await pool.query(`
    SELECT v.id::int, v.name, v.city, vt.trade_id IS NOT NULL AS fits, vt.does_design, vt.does_supply, vt.does_install, vt.does_maintain
      FROM vendor v LEFT JOIN vendor_trade vt ON vt.vendor_id = v.id AND vt.trade_id = $1
     WHERE v.is_active ORDER BY v.name`, [tradeId])).rows as Row[];
  return rows.map((v) => ({
    id: v.id as number, name: v.name as string, city: (v.city ?? null) as string | null, fits: !!v.fits,
    does: (['design', 'supply', 'install', 'maintain'] as const).filter((d) => v[`does_${d}`]).join(', '),
  }));
}

export function tasksApi(api: Hono, deps: ApiDeps): void {
  const { pool } = deps;
  todayApi(api, deps);

  // ------------------------------------------------------------ board / list

  api.get('/projects/:code/tasks', withProject(pool, async (c, p) => {
    const a = current()!.access;
    const [tasks, sets, alerts] = await Promise.all([
      loadTasks(pool, p.id),
      pool.query(`
        SELECT * FROM (
          SELECT s.code, s.name, s.description, s.retired_on, count(t.id)::int AS steps,
                 EXISTS (SELECT 1 FROM task x JOIN task_template tt ON tt.id = x.task_template_id WHERE x.project_id = $1 AND tt.template_set = s.code) AS used
            FROM task_template_set s LEFT JOIN task_template t ON t.template_set = s.code GROUP BY s.code) x
         WHERE retired_on IS NULL OR used ORDER BY retired_on IS NOT NULL, name`, [p.id]),
      pool.query(`
        SELECT n.title, n.body, n.created_at, pe.full_name FROM notification n JOIN person pe ON pe.id = n.person_id
         WHERE n.project_id = $1 ORDER BY n.created_at DESC, n.id DESC LIMIT 8`, [p.id]),
    ]);
    // The add form's choices go only to those who may add tasks (the owner and project leads).
    const form = a.tasks === 'all' ? await lists(pool, p.id) : null;
    return c.json({ tasks, sets: sets.rows, alerts: alerts.rows, form });
  }));

  api.post('/projects/:code/tasks/from-template', withProject(pool, async (c, p) => {
    const f = await formOf(c);
    const retired = (await pool.query('SELECT retired_on FROM task_template_set WHERE code = $1', [f.set])).rows[0]?.retired_on;
    if (retired) return fail(c, `That template was replaced on ${fmtDay(retired)}. Pick one from the list.`);
    try {
      const made = (await pool.query('SELECT create_tasks_from_templates($1, $2) AS n', [p.id, f.set])).rows[0].n;
      return c.json({ ok: `${made} tasks added with their prerequisites.` });
    } catch (e) {
      return fail(c, e);
    }
  }));

  // Add a task: { name, stage_id, trade_id, space_id, owner_person_id, planned_start, planned_end, description, waits_on: [task numbers] }.
  // Answers { ok, no }: the screen opens the new task's page with the message, as the old redirect did.
  api.post('/projects/:code/tasks', withProject(pool, async (c, p) => {
    const body = await jsonOf<Record<string, unknown>>(c);
    const f: Form = Object.fromEntries(Object.entries(body ?? {}).filter(([k]) => k !== 'waits_on').map(([k, v]) => [k, v == null ? '' : String(v)]));
    const waitsOn = [body?.waits_on ?? []].flat().map(Number).filter((x) => x > 0);
    try {
      const no = await tx(pool, async (db) => {
        const t = (await db.query(`INSERT INTO task (project_id, name, stage_id, trade_id, space_id, owner_person_id, planned_start, planned_end, description)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id, task_no`,
          [p.id, str(f, 'name'), n(f, 'stage_id'), n(f, 'trade_id'), n(f, 'space_id'), n(f, 'owner_person_id'), str(f, 'planned_start'), str(f, 'planned_end'), str(f, 'description')])).rows[0];
        if (waitsOn.length) await db.query(`INSERT INTO task_dependency (project_id, task_id, depends_on_task_id)
          SELECT $1, $2, id FROM task WHERE project_id = $1 AND task_no = ANY ($3::int[])`, [p.id, t.id, waitsOn]);
        return Number(t.task_no);
      });
      const waits = waitsOn.length ? ` It waits on ${waitsOn.sort((x, y) => x - y).map((x) => `#${x}`).join(', ')}.` : ' It waits on nothing, so it can start any time.';
      return c.json({ ok: `Task #${no} added.${waits}`, no }, 201);
    } catch (e) {
      return fail(c, e);
    }
  }));

  // ------------------------------------------------------------ one task

  const findTask = async (p: Row, no: string) =>
    (await pool.query(`SELECT t.id, t.task_no, t.name, t.status, t.stage_id::int, t.trade_id::int, t.space_id::int, t.owner_person_id::int,
                              t.planned_start, t.planned_end, t.actual_start, t.actual_end, t.description, t.notes,
                              b.trade, b.stage, b.owner, b.waiting_on, b.ready_to_start, b.todos_total, b.todos_done, s.name AS room
                         FROM task t JOIN task_board b ON b.task_id = t.id LEFT JOIN space s ON s.id = t.space_id
                        WHERE t.project_id = $1 AND t.task_no = $2`, [p.id, no])).rows[0] as Row | undefined;
  const withTask = (h: (c: Context, p: Row, t: Row) => Promise<Response>) => withProject(pool, async (c, p) => {
    const t = await findTask(p, c.req.param('no') ?? '');
    return t ? h(c, p, t) : notFound(c, 'That task');
  });

  api.get('/projects/:code/tasks/:no{[0-9]+}', withTask(async (c, p, t) => {
    const a = current()!.access;
    const [todos, prereqs, dependents, others, people, l, alerts, history, vendors, near, problems, messages, tell] = await Promise.all([
      pool.query(`SELECT td.id::int, td.text, td.person_id::int, td.done_at, pe.full_name AS who, tb.full_name AS ticked_by, ${TODO_DATA_COLUMNS}
          FROM task_todo td LEFT JOIN person pe ON pe.id = td.person_id LEFT JOIN person tb ON tb.id = td.done_by_person_id
         WHERE td.task_id = $1 ORDER BY td.sort_order, td.id`, [t.id]),
      pool.query(`SELECT x.task_no, x.name, x.status FROM task_dependency d JOIN task x ON x.id = d.depends_on_task_id WHERE d.task_id = $1 ORDER BY x.task_no`, [t.id]),
      pool.query(`SELECT x.task_no, x.name, x.status FROM task_dependency d JOIN task x ON x.id = d.task_id WHERE d.depends_on_task_id = $1 ORDER BY x.task_no`, [t.id]),
      pool.query(`SELECT task_no, name, status FROM task WHERE project_id = $1 AND id <> $2
                   AND id NOT IN (SELECT depends_on_task_id FROM task_dependency WHERE task_id = $2) ORDER BY task_no`, [p.id, t.id]),
      pool.query(`SELECT tp.id::int, tp.role, coalesce(pe.full_name, v.name) AS who, tp.vendor_id IS NOT NULL AS is_vendor
                    FROM task_participant tp LEFT JOIN person pe ON pe.id = tp.person_id LEFT JOIN vendor v ON v.id = tp.vendor_id
                   WHERE tp.task_id = $1 ORDER BY array_position(ARRAY['doer','checker','approver'], tp.role), tp.id`, [t.id]),
      lists(pool, p.id),
      pool.query(`SELECT n.title, n.body, n.created_at, pe.full_name FROM notification n JOIN person pe ON pe.id = n.person_id
                   WHERE n.task_id = $1 ORDER BY n.created_at DESC`, [t.id]),
      pool.query(`SELECT a.action, a.old_value, a.new_value, a.occurred_at, pe.full_name FROM activity_log a LEFT JOIN person pe ON pe.id = a.actor_person_id
                   WHERE (a.entity_type = 'task' AND a.entity_id = $1)
                      OR (a.entity_type = 'task_todo' AND a.project_id = $2 AND (a.new_value->>'task_no')::int = $3)
                   ORDER BY a.occurred_at DESC, a.id DESC`, [t.id, p.id, t.task_no]),
      vendorChoices(pool, num(t.trade_id)),
      // The task before and after by number, for the All tasks / previous / next row.
      pool.query(`SELECT (SELECT jsonb_build_object('no', task_no, 'name', name) FROM task WHERE project_id = $1 AND task_no < $2 ORDER BY task_no DESC LIMIT 1) AS prev,
                         (SELECT jsonb_build_object('no', task_no, 'name', name) FROM task WHERE project_id = $1 AND task_no > $2 ORDER BY task_no LIMIT 1) AS next`, [p.id, t.task_no]),
      // The problems this task fixes (migration 010): it can't be done while any is open.
      pool.query(`SELECT o.id::int, o.description, o.severity, o.status, s.name AS room, o.site_visit_id::int, v.visit_date
                    FROM observation o JOIN site_visit v ON v.id = o.site_visit_id LEFT JOIN space s ON s.id = o.space_id
                   WHERE o.task_id = $1 ORDER BY o.status IN ('resolved','wont_fix'), o.id`, [t.id]),
      // The conversation about this task (migration 011), and who a new message can be for.
      listMessages(pool, p.id, t.id),
      tellable(pool, p.id),
    ]);
    const { id: _id, ...task } = t;
    return c.json({
      task,
      todos: todos.rows.map(withNeed), prereqs: prereqs.rows, dependents: dependents.rows, others: others.rows, people: people.rows,
      team: l.team, alerts: alerts.rows,
      history: (history.rows as Row[]).map((h) => ({ occurred_at: h.occurred_at, what: historyText(h), full_name: h.full_name ?? null })),
      vendors,
      problems: problems.rows, messages, tell,
      near: near.rows[0] as { prev: { no: number; name: string } | null; next: { no: number; name: string } | null },
      // The edit form's choices go only to those who may edit tasks (the owner and project leads).
      form: a.tasks === 'all' ? { stages: l.stages, trades: l.trades, rooms: l.rooms } : null,
    });
  }));

  // "Given to": { person_id } ('' takes it back). The owner and project leads only (session.ts); the person gets an alert.
  api.post('/projects/:code/tasks/:no{[0-9]+}/owner', withTask(async (c, _p, t) => {
    const f = await formOf(c);
    try {
      const r = await pool.query(`UPDATE task SET owner_person_id = $2 WHERE id = $1 RETURNING (SELECT full_name FROM person WHERE id = $2) AS who`, [t.id, str(f, 'person_id')]);
      const who = r.rows[0]?.who as string | null;
      return c.json({ ok: who ? `#${t.task_no} given to ${who}: they will see it on their Today page.` : `#${t.task_no} is no longer given to anyone.` });
    } catch (e) { return fail(c, e); }
  }));

  // New to-dos: { text (one per line), person_id ('' = the task owner) }.
  api.post('/projects/:code/tasks/:no{[0-9]+}/todos', withTask(async (c, p, t) => {
    const f = await formOf(c);
    const lines = (f.text ?? '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
    if (!lines.length) return fail(c, 'Write at least one to-do.');
    try {
      await tx(pool, async (db) => {
        const start = Number((await db.query('SELECT coalesce(max(sort_order), 0) AS n FROM task_todo WHERE task_id = $1', [t.id])).rows[0].n);
        for (const [i, line] of lines.entries()) {
          await db.query('INSERT INTO task_todo (project_id, task_id, sort_order, text, person_id) VALUES ($1, $2, $3, $4, $5)',
            [p.id, t.id, start + i + 1, line, str(f, 'person_id')]);
        }
      });
      return c.json({ ok: `${lines.length} to-do${lines.length > 1 ? 's' : ''} added.` });
    } catch (e) { return fail(c, e); }
  }));

  // Tick a to-do that is done by data (migration 009) with data already saved: { site_visit_id } or { drawing_revision_id }.
  api.post('/projects/:code/tasks/:no{[0-9]+}/todos/:id{[0-9]+}/link', withTask(async (c, _p, t) => {
    const f = await formOf(c);
    try {
      const msg = await linkTodo(pool, t.id, c.req.param('id')!, { site_visit_id: str(f, 'site_visit_id'), drawing_revision_id: str(f, 'drawing_revision_id') });
      return msg ? c.json({ ok: msg }) : fail(c, 'That to-do is no longer open.');
    } catch (e) { return fail(c, e); }
  }));

  // Tick, untick or remove a to-do. Ticking the first starts the task and the last finishes it (database rule).
  api.post('/projects/:code/tasks/:no{[0-9]+}/todos/:id{[0-9]+}/:act{tick|untick|remove}', withTask(async (c, _p, t) => {
    const act = c.req.param('act');
    const id = c.req.param('id');
    try {
      const after = await tx(pool, async (db) => {
        const r = act === 'remove'
          ? await db.query('DELETE FROM task_todo WHERE id = $1 AND task_id = $2', [id, t.id])
          : await db.query(`UPDATE task_todo SET done_at = ${act === 'tick' ? 'now()' : 'NULL'} WHERE id = $1 AND task_id = $2`, [id, t.id]);
        if (!r.rowCount) return null;
        return (await db.query('SELECT status FROM task WHERE id = $1', [t.id])).rows[0].status as string;
      });
      if (after === null) return fail(c, 'That to-do is no longer there.');
      const moved = after !== t.status ? ` #${t.task_no} is now ${STATUS_TEXT[after] ?? after}.` : '';
      return c.json({ ok: `${act === 'tick' ? 'Ticked' : act === 'untick' ? 'Unticked' : 'Removed'}.${moved}`, status: after });
    } catch (e) { return fail(c, e); }
  }));

  // Move a task: { status }. Used by the board, the task page, NextButton (Overview, Today) and Today's tick boxes.
  api.post('/projects/:code/tasks/:no{[0-9]+}/status', withTask(async (c, p, t) => {
    const status = (await formOf(c)).status ?? '';
    try {
      // Moving forward fills today's date as the actual start/end when those are empty. Alerts written by the
      // database in the same transaction carry its timestamp, which is how they are counted.
      const unblocked = await tx(pool, async (db) => {
        await db.query(`UPDATE task SET status = $1,
            actual_start = CASE WHEN $1 IN ('in_progress','done','verified') THEN coalesce(actual_start, least($2::date, coalesce(actual_end, $2::date))) ELSE actual_start END,
            actual_end   = CASE WHEN $1 IN ('done','verified') THEN coalesce(actual_end, greatest($2::date, coalesce(actual_start, $2::date))) ELSE actual_end END
          WHERE id = $3`, [status, today(), t.id]);
        return Number((await db.query(`SELECT count(DISTINCT task_id) FROM notification WHERE project_id = $1 AND created_at = now()`, [p.id])).rows[0].count);
      });
      return c.json({ ok: `#${t.task_no} is now ${STATUS_TEXT[status] ?? status}.${unblocked ? ` ${unblocked} task${unblocked > 1 ? 's' : ''} can start now: alert${unblocked > 1 ? 's' : ''} sent.` : ''}` });
    } catch (e) {
      return fail(c, e);
    }
  }));

  api.post('/projects/:code/tasks/:no{[0-9]+}/edit', withTask(async (c, _p, t) => {
    const f = await formOf(c);
    try {
      await pool.query(`UPDATE task SET name=$1, stage_id=$2, trade_id=$3, space_id=$4, owner_person_id=$5, planned_start=$6, planned_end=$7,
          actual_start=$8, actual_end=$9, description=$10, notes=$11 WHERE id=$12`,
        [str(f, 'name'), n(f, 'stage_id'), n(f, 'trade_id'), n(f, 'space_id'), n(f, 'owner_person_id'), str(f, 'planned_start'), str(f, 'planned_end'),
          str(f, 'actual_start'), str(f, 'actual_end'), str(f, 'description'), str(f, 'notes'), t.id]);
      return c.json({ ok: 'Saved.' });
    } catch (e) {
      return fail(c, `Not saved. ${dbMessage(e)}`);
    }
  }));

  // Add a prerequisite: { prereq: task number }. The database refuses a circle, or an unfinished one on a task under way.
  api.post('/projects/:code/tasks/:no{[0-9]+}/prereq', withTask(async (c, p, t) => {
    const f = await formOf(c);
    try {
      await pool.query(`INSERT INTO task_dependency (project_id, task_id, depends_on_task_id)
        SELECT $1, $2, id FROM task WHERE project_id = $1 AND task_no = $3`, [p.id, t.id, f.prereq]);
      return c.json({ ok: `#${t.task_no} now waits on #${f.prereq}.` });
    } catch (e) {
      return fail(c, e);
    }
  }));

  api.post('/projects/:code/tasks/:no{[0-9]+}/prereq/:pre{[0-9]+}/remove', withTask(async (c, p, t) => {
    try {
      await pool.query(`DELETE FROM task_dependency WHERE task_id = $1 AND depends_on_task_id = (SELECT id FROM task WHERE project_id = $2 AND task_no = $3)`,
        [t.id, p.id, c.req.param('pre')]);
      return c.json({ ok: `#${t.task_no} no longer waits on #${c.req.param('pre')}.` });
    } catch (e) {
      return fail(c, e);
    }
  }));

  // A person from the team on the task: { person_id, role: doer | checker | approver }.
  api.post('/projects/:code/tasks/:no{[0-9]+}/people', withTask(async (c, p, t) => {
    const f = await formOf(c);
    try {
      await pool.query('INSERT INTO task_participant (project_id, task_id, role, person_id) VALUES ($1,$2,$3,$4)', [p.id, t.id, f.role, n(f, 'person_id')]);
      return c.json({ ok: 'Added.' });
    } catch (e) {
      return fail(c, e);
    }
  }));

  api.post('/projects/:code/tasks/:no{[0-9]+}/people/:id{[0-9]+}/remove', withTask(async (c, _p, t) => {
    try {
      await pool.query('DELETE FROM task_participant WHERE id = $1 AND task_id = $2', [c.req.param('id'), t.id]);
      return c.json({ ok: 'Removed.' });
    } catch (e) {
      return fail(c, e);
    }
  }));
}

/** 15 Dec 2026, from '2026-12-15' (the old fmtDate, for a refusal sentence). */
const fmtDay = (d: string | Date) => (typeof d === 'string' ? new Date(`${d}T00:00:00`) : d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
