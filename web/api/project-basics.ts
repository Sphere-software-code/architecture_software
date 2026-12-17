// A project's Overview, Team, Stages and edit page (ported from web/projects.ts, web/team.ts and web/stages.ts).
// The role gate (web/session.ts) has already run: /api/projects/:code/overview is judged like the Overview (anyone on
// the project), team/... and stages/... by their sections, edit/... by editProject.
import type { Hono } from 'hono';
import type { ApiDeps } from '../api.ts';
import { current } from '../access.ts';
import { str, tx } from '../data.ts';
import { allowed } from '../../scripts/lib/vocab.ts';
import { today } from '../../scripts/lib/cli.ts';
import { dbMessage } from '../ui.ts';
import { saveProject } from './projects.ts';
import { fail, formOf, vocabOf, withProject, type Row } from './lib.ts';

/** Each part of a project, in the order the screens for them were built (the ones with no href are still to come). */
const PARTS: { key: string; title: string; sql: string; href?: string }[] = [
  { key: 'team', title: 'Team', sql: 'SELECT count(*) FROM project_member WHERE project_id = $1 AND left_on IS NULL', href: 'team' },
  { key: 'stages', title: 'Stages done', sql: `SELECT count(*) FROM project_stage WHERE project_id = $1 AND status IN ('done','skipped')`, href: 'stages' },
  { key: 'visits', title: 'Site visits', sql: 'SELECT count(*) FROM site_visit WHERE project_id = $1', href: 'visits' },
  { key: 'spaces', title: 'Rooms', sql: 'SELECT count(*) FROM space WHERE project_id = $1', href: 'rooms' },
  { key: 'measurements', title: 'Measurements', sql: 'SELECT count(*) FROM measurement WHERE project_id = $1', href: 'measurements' },
  { key: 'observations', title: 'Open problems', sql: `SELECT count(*) FROM observation WHERE project_id = $1 AND status IN ('open','in_progress')`, href: 'problems' },
  { key: 'tasks', title: 'Tasks', sql: 'SELECT count(*) FROM task WHERE project_id = $1', href: 'tasks' },
  { key: 'vendors', title: 'Vendors on tasks', sql: 'SELECT count(DISTINCT task_id) FROM task_participant WHERE project_id = $1 AND vendor_id IS NOT NULL', href: 'vendors' },
  { key: 'drawings', title: 'Drawings', sql: 'SELECT count(*) FROM drawing WHERE project_id = $1', href: 'drawings' },
  { key: 'approvals', title: 'Approvals waiting', sql: `SELECT count(*) FROM approval WHERE project_id = $1 AND status = 'pending'`, href: 'approvals' },
  { key: 'boq', title: 'BOQ', sql: '' },
  { key: 'files', title: 'Files', sql: '', href: 'files' },
  { key: 'imports', title: 'Imports', sql: '' },
];

/** What each role does, worded to follow the role's name ("Designer handles drawings…"; the People page says the same). */
const ROLE_HELP: Record<string, string> = {
  principal: 'runs the studio and signs off',
  project_lead: 'runs a project day to day and is notified when an unassigned task is ready to start',
  designer: 'handles drawings, selections and the BOQ',
  site_supervisor: 'handles measurements, checks and vendors on site',
  accounts: 'handles payments and invoices',
};

const STAGE_STATUSES = ['not_started', 'in_progress', 'done', 'skipped'];

interface StageRow {
  id: number; code: string; name: string; sort_order: number;
  status: string; planned_start: string; planned_end: string; actual_start: string; actual_end: string; notes: string;
  tasks: number; tasks_done: number;
}

/** Things worth a second look on the stages plan. None of these is a database rule: they never stop a save. */
function stageChecks(rows: StageRow[], handover: string): string[] {
  const out: string[] = [];
  rows.forEach((r, i) => {
    if (r.status === 'done' && r.tasks > r.tasks_done) out.push(`${r.name} is marked Done, but ${r.tasks - r.tasks_done} of its ${r.tasks} tasks are not completed.`);
    if (r.status === 'in_progress' || r.status === 'done') {
      const before = rows.slice(0, i).filter((e) => e.status === 'not_started').map((e) => e.name);
      if (before.length) out.push(`${r.name} has started, but the earlier stage${before.length > 1 ? 's' : ''} ${before.join(', ')} ${before.length > 1 ? 'have' : 'has'} not.`);
    }
    if (handover && r.planned_end && r.planned_end > handover) out.push(`${r.name} is planned to end after the target handover date (${new Date(`${handover}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })}).`);
    const prev = rows.slice(0, i).reverse().find((e) => e.planned_end && e.status !== 'skipped');
    if (prev && r.planned_start && r.planned_start < prev.planned_start) out.push(`${r.name} is planned to start before ${prev.name} starts.`);
  });
  return out;
}

/** A pg DATE (a 'YYYY-MM-DD' string on this server) for a date input: '' when empty. */
const day = (d: unknown) => (d == null ? '' : typeof d === 'string' ? d.slice(0, 10) : (d as Date).toLocaleDateString('sv-SE'));

export function projectBasicsApi(api: Hono, { pool }: ApiDeps): void {
  // ------------------------------------------------------------ the Overview
  api.get('/projects/:code/overview', withProject(pool, async (c, p) => {
    const counted = PARTS.filter((part) => part.sql);
    const counts = await Promise.all(counted.map(async (part) => Number((await pool.query(part.sql, [p.id])).rows[0].count)));
    const n = Object.fromEntries(counted.map((part, i) => [part.key, counts[i]]));
    const taskCols = `b.task_no::int, b.name, b.status, b.trade, b.owner, b.waiting_on, b.ready_to_start, b.todos_done::int, b.todos_total::int,
                      t.owner_person_id::int, t.planned_end`;
    const [stages, ready, underWay, problems, team, totals, approvals] = await Promise.all([
      pool.query(`SELECT st.sort_order::int, st.name, coalesce(ps.status, 'not_started') AS status, ps.planned_start, ps.planned_end FROM stage st
                   LEFT JOIN project_stage ps ON ps.stage_id = st.id AND ps.project_id = $1 ORDER BY st.sort_order`, [p.id]),
      pool.query(`SELECT ${taskCols} FROM task_board b JOIN task t ON t.id = b.task_id WHERE b.project_id = $1 AND b.ready_to_start ORDER BY b.task_no`, [p.id]),
      pool.query(`SELECT ${taskCols} FROM task_board b JOIN task t ON t.id = b.task_id WHERE b.project_id = $1 AND b.status IN ('confirmed','in_progress') ORDER BY b.task_no`, [p.id]),
      pool.query(`SELECT o.description, o.severity, s.name AS room FROM observation o LEFT JOIN space s ON s.id = o.space_id
                   WHERE o.project_id = $1 AND o.status IN ('open','in_progress')
                   ORDER BY array_position(ARRAY['critical','high','medium','low'], o.severity), o.id LIMIT 5`, [p.id]),
      pool.query(`SELECT pe.full_name, m.project_role FROM project_member m JOIN person pe ON pe.id = m.person_id
                   WHERE m.project_id = $1 AND m.left_on IS NULL ORDER BY array_position(ARRAY['principal','project_lead','designer','site_supervisor','accounts'], m.project_role), pe.full_name`, [p.id]),
      pool.query(`SELECT count(*) FILTER (WHERE status <> 'cancelled')::int AS total, count(*) FILTER (WHERE status IN ('done','verified'))::int AS done
                    FROM task WHERE project_id = $1`, [p.id]),
      pool.query(`SELECT a.id::int, a.title, a.requested_at, CASE WHEN a.approver_kind = 'client' THEN coalesce(c.name, 'The client') ELSE ap.full_name END AS approver
                    FROM approval a JOIN project p ON p.id = a.project_id LEFT JOIN client c ON c.id = p.client_id LEFT JOIN person ap ON ap.id = a.approver_person_id
                   WHERE a.project_id = $1 AND a.status = 'pending' ORDER BY a.requested_at, a.id LIMIT 5`, [p.id]),
    ]);
    const money = current()!.access.money;
    // Only the first 6 of each task list show; the rest is a count.
    const list = (rows: Row[]) => ({ count: rows.length, rows: rows.slice(0, 6) });
    return c.json({
      counts: n,
      stages: stages.rows,
      ready: list(ready.rows), underWay: list(underWay.rows),
      problems: problems.rows,
      approvals: approvals.rows,
      team: team.rows,
      tasksTotal: totals.rows[0].total as number, tasksDone: totals.rows[0].done as number,
      // At a glance. The budget only for roles that see money.
      glance: {
        target_handover_date: day(p.target_handover_date) || null, start_date: day(p.start_date) || null,
        budget_amount: money && p.budget_amount != null ? Number(p.budget_amount) : null,
        carpet_area_sqft: p.carpet_area_sqft == null ? null : Number(p.carpet_area_sqft), notes: (p.notes ?? null) as string | null,
      },
      later: PARTS.filter((part) => !part.href).map((part) => part.title),
    });
  }));

  // ------------------------------------------------------------ Edit the project's details (editProject only: the gate)
  api.get('/projects/:code/edit', withProject(pool, async (c, p) => {
    const money = current()!.access.money;
    const vc = await vocabOf(pool);
    const s = (v: unknown) => (v == null ? '' : String(v));
    return c.json({
      code: p.code as string,
      fields: {
        code: s(p.code), name: s(p.name), client_id: s(p.client_id), project_type: s(p.project_type), status: s(p.status), city: s(p.city),
        site_address: s(p.site_address), carpet_area_sqft: s(p.carpet_area_sqft), budget_amount: money ? s(p.budget_amount) : '',
        start_date: day(p.start_date), target_handover_date: day(p.target_handover_date), notes: s(p.notes),
      },
      money,
      clients: (await pool.query('SELECT id::int, name FROM client ORDER BY name')).rows as { id: number; name: string }[],
      types: allowed(vc, 'project.project_type'), statuses: allowed(vc, 'project.status'),
    });
  }));

  // Saves the details. The code may change: the answer says the new one, to go to.
  api.post('/projects/:code/edit', withProject(pool, async (c, p) => {
    const f = await formOf(c);
    // A role that doesn't see money never sent the budget: keep the one saved.
    if (!current()!.access.money) f.budget_amount = p.budget_amount == null ? '' : String(p.budget_amount);
    try {
      const code = await saveProject(pool, f, p.id);
      return c.json({ ok: 'Changes saved.', code });
    } catch (e) {
      return fail(c, e);
    }
  }));

  // ------------------------------------------------------------ Team
  api.get('/projects/:code/team', withProject(pool, async (c, p) => {
    const members = (await pool.query(`
      SELECT m.person_id::int, m.project_role, m.joined_on, m.left_on, pe.full_name, pe.email, pe.phone, pe.is_active,
             (SELECT count(*) FROM task t WHERE t.project_id = m.project_id AND t.owner_person_id = m.person_id)::int AS owns,
             (SELECT count(*) FROM task_participant tp WHERE tp.project_id = m.project_id AND tp.person_id = m.person_id)::int AS takes_part
        FROM project_member m JOIN person pe ON pe.id = m.person_id
       WHERE m.project_id = $1 ORDER BY m.left_on IS NOT NULL, m.project_role, pe.full_name`, [p.id])).rows as Row[];
    const others = (await pool.query(`
      SELECT id::int, full_name, role FROM person WHERE is_active
         AND id NOT IN (SELECT person_id FROM project_member WHERE project_id = $1) ORDER BY full_name`, [p.id])).rows as Row[];
    const roles = allowed(await vocabOf(pool), 'project_member.project_role');
    return c.json({
      current: members.filter((m) => !m.left_on).map(({ takes_part: _t, ...m }) => m),
      // Someone who owns or takes part in no task here may be removed (added by mistake).
      past: members.filter((m) => m.left_on).map(({ takes_part, ...m }) => ({ ...m, removable: m.owns + takes_part === 0 })),
      everyone: members.length,
      others, roles: roles.map((r) => ({ role: r, help: ROLE_HELP[r] ?? '' })), today: today(),
    });
  }));

  api.post('/projects/:code/team', withProject(pool, async (c, p) => {
    const f = await formOf(c);
    try {
      const r = await pool.query(`
        INSERT INTO project_member (project_id, person_id, project_role, joined_on)
        SELECT $1, pe.id, coalesce($3, pe.role), coalesce($4::date, current_date) FROM person pe WHERE pe.id = $2
        RETURNING (SELECT full_name FROM person WHERE id = $2) AS name`, [p.id, str(f, 'person_id'), str(f, 'project_role'), str(f, 'joined_on')]);
      return c.json({ ok: `${r.rows[0]?.name ?? 'Person'} added to the team.` });
    } catch (e) {
      return fail(c, e);
    }
  }));

  api.post('/projects/:code/team/:person{[0-9]+}/:action{role|leave|rejoin|remove}', withProject(pool, async (c, p) => {
    const person = c.req.param('person');
    const action = c.req.param('action');
    const f = await formOf(c);
    try {
      const ok = await tx(pool, async (db) => {
        const name = (await db.query('SELECT full_name FROM person WHERE id = $1', [person])).rows[0]?.full_name ?? 'Person';
        const where = 'WHERE project_id = $1 AND person_id = $2';
        if (action === 'role') {
          await db.query(`UPDATE project_member SET project_role = $3 ${where}`, [p.id, person, f.project_role]);
          return `${name}'s role on this project changed to ${String(f.project_role).replaceAll('_', ' ').replace(/^./, (ch) => ch.toUpperCase())}.`;
        }
        if (action === 'leave') {
          await db.query(`UPDATE project_member SET left_on = coalesce($3::date, current_date) ${where}`, [p.id, person, str(f, 'left_on')]);
          return `${name} marked as left.`;
        }
        if (action === 'rejoin') {
          await db.query(`UPDATE project_member SET left_on = NULL ${where}`, [p.id, person]);
          return `${name} rejoined the team.`;
        }
        await db.query(`DELETE FROM project_member ${where}`, [p.id, person]);
        return `${name} removed from the team.`;
      });
      return c.json({ ok });
    } catch (e) {
      const err = e as { code?: string };
      return fail(c, err.code === '23503' ? 'This person owns or is on tasks in this project, so they can only be marked as left, not removed.' : e);
    }
  }));

  // ------------------------------------------------------------ Stages: the 10 stages (Brief → Handover) on one page
  async function loadStages(projectId: number): Promise<StageRow[]> {
    const rows = (await pool.query(`
      SELECT s.id::int, s.code, s.name, s.sort_order::int, coalesce(ps.status, 'not_started') AS status,
             ps.planned_start, ps.planned_end, ps.actual_start, ps.actual_end, ps.notes,
             (SELECT count(*) FROM task t WHERE t.project_id = $1 AND t.stage_id = s.id AND t.status <> 'cancelled')::int AS tasks,
             (SELECT count(*) FROM task t WHERE t.project_id = $1 AND t.stage_id = s.id AND t.status IN ('done','verified'))::int AS tasks_done
        FROM stage s LEFT JOIN project_stage ps ON ps.stage_id = s.id AND ps.project_id = $1
       ORDER BY s.sort_order`, [projectId])).rows as Row[];
    return rows.map((r) => ({
      ...r, notes: r.notes ?? '',
      planned_start: day(r.planned_start), planned_end: day(r.planned_end), actual_start: day(r.actual_start), actual_end: day(r.actual_end),
    })) as StageRow[];
  }

  api.get('/projects/:code/stages', withProject(pool, async (c, p) => {
    const rows = await loadStages(p.id);
    return c.json({ stages: rows, warn: stageChecks(rows, day(p.target_handover_date)), today: today(), target_handover_date: day(p.target_handover_date) || null });
  }));

  api.post('/projects/:code/stages', withProject(pool, async (c, p) => {
    const f = await formOf(c);
    const stages = (await pool.query('SELECT id, name FROM stage ORDER BY sort_order')).rows as { id: number; name: string }[];
    // Statuses come from the database, never from the page: an old copy of the page must not undo a stage someone else moved.
    // Only the button pressed ("move") changes a status.
    const saved = new Map((await pool.query(`SELECT stage_id, status FROM project_stage WHERE project_id = $1`, [p.id])).rows.map((r) => [Number(r.stage_id), r.status as string]));
    const now = today();

    const plan = stages.map((s) => {
      const get = (k: string) => str(f, `s${s.id}_${k}`);
      const moved = /^(\d+):(\w+)$/.exec(str(f, 'move') ?? '');
      const status = moved && Number(moved[1]) === Number(s.id) && STAGE_STATUSES.includes(moved[2]) ? moved[2] : saved.get(Number(s.id)) ?? 'not_started';
      const row = { stage: s, status, moved: !!moved && Number(moved[1]) === Number(s.id), planned_start: get('planned_start'), planned_end: get('planned_end'),
        actual_start: get('actual_start'), actual_end: get('actual_end'), notes: get('notes') };
      if ((status === 'in_progress' || status === 'done') && !row.actual_start) row.actual_start = row.actual_end && row.actual_end < now ? row.actual_end : now;
      if (status === 'done' && !row.actual_end) row.actual_end = row.actual_start! > now ? row.actual_start : now;
      return row;
    });
    const problems = plan.flatMap((r) => [
      r.planned_start && r.planned_end && r.planned_end < r.planned_start ? `The planned end of ${r.stage.name} is before its planned start.` : null,
      r.actual_start && r.actual_end && r.actual_end < r.actual_start ? `The actual end of ${r.stage.name} is before its actual start.` : null,
    ]).filter(Boolean);
    if (problems.length) return fail(c, `Plan not saved.\n${problems.join('\n')}`);

    try {
      await tx(pool, async (db) => {
        for (const r of plan) {
          await db.query(`
            INSERT INTO project_stage (project_id, stage_id, status, planned_start, planned_end, actual_start, actual_end, notes)
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
            ON CONFLICT (project_id, stage_id) DO UPDATE SET status = CASE WHEN $9 THEN EXCLUDED.status ELSE project_stage.status END, planned_start = EXCLUDED.planned_start,
              planned_end = EXCLUDED.planned_end, actual_start = EXCLUDED.actual_start, actual_end = EXCLUDED.actual_end, notes = EXCLUDED.notes`,
            [p.id, r.stage.id, r.status, r.planned_start, r.planned_end, r.actual_start, r.actual_end, r.notes, r.moved]);
        }
      });
      return c.json({ ok: 'Plan saved.' });
    } catch (e) {
      return fail(c, `Plan not saved. ${dbMessage(e)}`);
    }
  }));
}