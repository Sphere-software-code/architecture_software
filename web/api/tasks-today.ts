// Today: the first screen after signing in. Everyone gets their own tasks (with to-dos to tick), their alerts and their
// projects; the rest depends on the role: unassigned tasks grouped by project and what can start (owner, project lead), open
// problems on site (site supervisor), drawings not yet on site (designer), tasks still without a vendor (accounts).
// The number on Today in the menu comes from /api/me (counted in web/session.ts): the same tasks as "Your tasks".
import type { Hono } from 'hono';
import type { ApiDeps } from '../api.ts';
import { current } from '../access.ts';
import { PROJECT_EXTRAS } from '../data.ts';
import type { Row } from './lib.ts';
import { TODO_DATA_COLUMNS, withNeed } from '../lib/todo-need.ts';

/** The task_board columns the screens need (TaskPill, NextButton, TodoBar), plus the project's code and name. */
const BOARD = `b.task_id::int, b.task_no, b.name, b.status, b.trade, b.owner, b.waiting_on, b.ready_to_start, b.planned_end,
  b.todos_total, b.todos_done, t.owner_person_id::int, p.code, p.name AS project`;

export function todayApi(api: Hono, { pool }: ApiDeps): void {
  api.get('/today', async (c) => {
    const { me, access: a, projectIds: ids } = current()!;
    const scope = (col: string, n: number) => `($${n}::bigint[] IS NULL OR ${col} = ANY($${n}))`;

    const [todos, mine, doneToday, alerts, projects] = await Promise.all([
      pool.query(`SELECT td.id::int, td.text, td.task_id::int, td.person_id::int, ${TODO_DATA_COLUMNS} FROM task_todo td JOIN task t ON t.id = td.task_id
                   WHERE td.done_at IS NULL AND coalesce(td.person_id, t.owner_person_id) = $1 AND t.status NOT IN ('done','verified','cancelled')
                     AND ${scope('td.project_id', 2)} ORDER BY td.sort_order, td.id`, [me.id, ids]),
      pool.query(`SELECT ${BOARD}, (t.owner_person_id = $1) AS i_own
                    FROM task_board b JOIN task t ON t.id = b.task_id JOIN project p ON p.id = b.project_id
                   WHERE t.status NOT IN ('done','verified','cancelled') AND ${scope('b.project_id', 2)}
                     AND (t.owner_person_id = $1 OR EXISTS (SELECT 1 FROM task_todo td WHERE td.task_id = t.id AND td.done_at IS NULL AND td.person_id = $1))
                   ORDER BY p.id DESC, array_position(ARRAY['in_progress','confirmed','planned'], b.status), NOT b.ready_to_start, t.planned_end NULLS LAST, b.task_no`, [me.id, ids]),
      pool.query(`SELECT ${BOARD} FROM task_board b JOIN task t ON t.id = b.task_id JOIN project p ON p.id = b.project_id
                   WHERE t.owner_person_id = $1 AND t.status = 'done' AND (t.done_at AT TIME ZONE 'Asia/Kolkata')::date = (now() AT TIME ZONE 'Asia/Kolkata')::date
                     AND ${scope('b.project_id', 2)} ORDER BY t.done_at DESC`, [me.id, ids]),
      pool.query(`SELECT n.id::int, n.title, n.body, n.created_at, n.read_at, p.code, t.task_no, n.approval_id::int FROM notification n JOIN project p ON p.id = n.project_id
                    LEFT JOIN task t ON t.id = n.task_id WHERE n.person_id = $1 ORDER BY n.created_at DESC LIMIT 6`, [me.id]),
      pool.query(`SELECT p.code, p.name, p.city, p.target_handover_date, c.name AS client, ${PROJECT_EXTRAS},
                   (SELECT count(*) FROM task t WHERE t.project_id = p.id AND t.status NOT IN ('done','verified','cancelled') AND t.planned_end < current_date)::int AS late
                   FROM project p LEFT JOIN client c ON c.id = p.client_id WHERE p.status = 'active' AND ${scope('p.id', 1)} ORDER BY p.id DESC`, [ids]),
    ]);

    // The owner and project leads assign work: open tasks nobody has yet, grouped by project (newest project first),
    // each group with its count, how many can start now, its first five (ready to start first) and its team.
    type Group = { code: string; name: string; total: number; ready: number; rows: Row[] };
    let giveOut: { total: number; projects: (Group & { team: Row[] })[] } | null = null;
    if (a.tasks === 'all') {
      const r = await pool.query(`SELECT ${BOARD}, b.project_id::int FROM task_board b JOIN task t ON t.id = b.task_id JOIN project p ON p.id = b.project_id
          WHERE t.owner_person_id IS NULL AND t.status NOT IN ('done','verified','cancelled') AND p.status <> 'closed' AND ${scope('b.project_id', 1)}
          ORDER BY p.id DESC, NOT b.ready_to_start, b.task_no`, [ids]);
      const groups = new Map<number, Group>();
      for (const t of r.rows) {
        const g: Group = groups.get(t.project_id) ?? { code: t.code, name: t.project, total: 0, ready: 0, rows: [] as Row[] };
        g.total++;
        if (t.ready_to_start) g.ready++;
        if (g.rows.length < 5) g.rows.push(t);
        groups.set(t.project_id, g);
      }
      const teams = new Map<number, Row[]>();
      if (groups.size) {
        const t = await pool.query(`SELECT m.project_id::int, m.project_role, pe.id::int, pe.full_name FROM project_member m JOIN person pe ON pe.id = m.person_id
            WHERE m.left_on IS NULL AND pe.is_active AND m.project_id = ANY($1) ORDER BY pe.full_name`, [[...groups.keys()]]);
        for (const m of t.rows) teams.set(m.project_id, [...(teams.get(m.project_id) ?? []), { id: m.id, full_name: m.full_name, project_role: m.project_role }]);
      }
      giveOut = { total: r.rowCount ?? 0, projects: [...groups.entries()].map(([id, g]) => ({ ...g, team: teams.get(id) ?? [] })) };
    }

    // The part that depends on the role.
    let role: { kind: 'ready' | 'problems' | 'drawings' | 'vendors'; rows: Row[] } | null = null;
    if (a.tasks === 'all') {
      const r = await pool.query(`SELECT ${BOARD} FROM task_board b JOIN task t ON t.id = b.task_id JOIN project p ON p.id = b.project_id
        WHERE b.ready_to_start AND t.owner_person_id IS DISTINCT FROM $1 AND ${scope('b.project_id', 2)} ORDER BY p.id DESC, b.task_no LIMIT 8`, [me.id, ids]);
      role = { kind: 'ready', rows: r.rows };
    } else if (a.tabs.includes('problems') && a.site === 'edit' && me.role === 'site_supervisor') {
      const r = await pool.query(`SELECT o.id::int, o.severity, o.description, s.name AS room, p.code, p.name AS project FROM observation o JOIN project p ON p.id = o.project_id
        LEFT JOIN space s ON s.id = o.space_id
        WHERE o.status IN ('open','in_progress') AND ${scope('o.project_id', 1)}
        ORDER BY array_position(ARRAY['critical','high','medium','low'], o.severity), o.id LIMIT 8`, [ids]);
      role = { kind: 'problems', rows: r.rows };
    } else if (me.role === 'designer') {
      const r = await pool.query(`SELECT * FROM (SELECT d.id::int, d.number, d.title, p.code, p.name AS project,
          (SELECT r.revision_code FROM drawing_revision r WHERE r.drawing_id = d.id ORDER BY r.id DESC LIMIT 1) AS latest,
          (SELECT r.revision_code FROM drawing_revision r WHERE r.drawing_id = d.id AND r.status = 'issued_for_construction' LIMIT 1) AS gfc
        FROM drawing d JOIN project p ON p.id = d.project_id WHERE ${scope('d.project_id', 1)}) x
        WHERE latest IS DISTINCT FROM gfc ORDER BY code, number LIMIT 8`, [ids]);
      role = { kind: 'drawings', rows: r.rows };
    } else if (me.role === 'accounts') {
      const r = await pool.query(`SELECT p.code, p.name AS project, count(*)::int AS n FROM task k JOIN project p ON p.id = k.project_id
        WHERE k.trade_id IS NOT NULL AND k.status NOT IN ('done','verified','cancelled')
          AND NOT EXISTS (SELECT 1 FROM task_participant tp WHERE tp.task_id = k.id AND tp.vendor_id IS NOT NULL) AND ${scope('k.project_id', 1)}
        GROUP BY p.id ORDER BY p.id DESC`, [ids]);
      role = { kind: 'vendors', rows: r.rows };
    }

    return c.json({
      todos: todos.rows.map(withNeed), mine: mine.rows, doneToday: doneToday.rows, alerts: alerts.rows,
      projects: projects.rows.map((p) => ({
        code: p.code, name: p.name, stage_marks: p.stage_marks ?? '', stage_now: p.stage_now, stage_now_no: p.stage_now_no == null ? null : Number(p.stage_now_no),
        stages_done: Number(p.stages_done), stages_total: Number(p.stages_total), ready_tasks: Number(p.ready_tasks), open_problems: Number(p.open_problems), late: p.late,
      })),
      giveOut, role,
    });
  });
}
