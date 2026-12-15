// Phase 2: the order-of-work rules. Every test runs in a transaction that is rolled back.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import type pg from 'pg';
import { pool, rolledBack, expectError, one, makeProject } from './helpers.ts';

after(() => pool.end());

type Setup = { projectId: number; lead: number; designer: number; task: (no: number) => number };

/** A throwaway project with a lead and a designer, and the residential_interior tasks copied in. */
async function projectWithTemplates(c: pg.PoolClient, code: string): Promise<Setup> {
  const projectId = await makeProject(c, code);
  const lead = (await one<{ id: number }>(c, `INSERT INTO person (full_name, role) VALUES ('Lead ' || $1, 'project_lead') RETURNING id`, [code])).id;
  const designer = (await one<{ id: number }>(c, `INSERT INTO person (full_name, role) VALUES ('Designer ' || $1, 'designer') RETURNING id`, [code])).id;
  await c.query(`INSERT INTO project_member (project_id, person_id, project_role) VALUES ($1, $2, 'project_lead'), ($1, $3, 'designer')`,
    [projectId, lead, designer]);
  const made = await one<{ n: number }>(c, `SELECT create_tasks_from_templates($1, 'residential_interior') AS n`, [projectId]);
  assert.equal(made.n, 18);
  const ids = new Map<number, number>(
    (await c.query('SELECT task_no, id FROM task WHERE project_id = $1', [projectId])).rows.map((r) => [r.task_no, r.id]),
  );
  return { projectId, lead, designer, task: (no) => ids.get(no)! };
}

const setStatus = (c: pg.PoolClient, taskId: number, status: string) =>
  c.query('UPDATE task SET status = $2 WHERE id = $1', [taskId, status]);

test('create_tasks_from_templates copies 18 tasks and 27 prerequisites, once', async () => {
  await rolledBack(async (c) => {
    const s = await projectWithTemplates(c, 'T-TPL');
    const deps = await one<{ n: number }>(c, 'SELECT count(*)::int AS n FROM task_dependency WHERE project_id = $1', [s.projectId]);
    assert.equal(deps.n, 27);
    await expectError(c, `SELECT create_tasks_from_templates($1, 'residential_interior')`, [s.projectId], /already has tasks/);
  });
});

test('AC confirm is blocked while electrical first fix is planned, and the error names it', async () => {
  await rolledBack(async (c) => {
    const s = await projectWithTemplates(c, 'T-GATE');
    await expectError(c, `UPDATE task SET status = 'confirmed' WHERE id = $1`, [s.task(6)],
      /#6 AC first fix.*cannot move to confirmed: waiting on #5 Electrical first fix .*\(planned\)/);
  });
});

test('electrical done -> AC owner is notified -> AC confirm succeeds; every change is logged', async () => {
  await rolledBack(async (c) => {
    const s = await projectWithTemplates(c, 'T-FLOW');
    await c.query('UPDATE task SET owner_person_id = $2 WHERE id = $1', [s.task(6), s.designer]);
    await c.query(`SET LOCAL app.person_id = '${s.lead}'`);
    for (const no of [1, 2, 3, 5]) await setStatus(c, s.task(no), 'done');

    const n = await one<{ person_id: number; title: string }>(c,
      `SELECT person_id, title FROM notification WHERE task_id = $1 AND kind = 'task_unblocked'`, [s.task(6)]);
    assert.equal(n.person_id, s.designer);
    assert.match(n.title, /#6 AC first fix .* can start/);

    await setStatus(c, s.task(6), 'confirmed');

    // Tasks without an owner notify the project lead instead (#4 and #5 were unblocked by #3).
    const leadNotes = await one<{ n: number }>(c,
      `SELECT count(*)::int AS n FROM notification WHERE person_id = $1 AND task_id IN ($2, $3)`, [s.lead, s.task(4), s.task(5)]);
    assert.equal(leadNotes.n, 2);

    const log = await c.query(
      `SELECT action, old_value->>'status' AS old, new_value->>'status' AS new, actor_person_id
         FROM activity_log WHERE entity_type = 'task' AND entity_id = $1 ORDER BY id`, [s.task(6)]);
    assert.deepEqual(log.rows.map((r) => [r.action, r.old, r.new]),
      [['created', null, 'planned'], ['status_changed', 'planned', 'confirmed']]);
    assert.equal(log.rows[1].actor_person_id, s.lead);
  });
});

test('a dependency between tasks of two projects is rejected', async () => {
  await rolledBack(async (c) => {
    const a = await projectWithTemplates(c, 'T-XA');
    const b = await projectWithTemplates(c, 'T-XB');
    await expectError(c, 'INSERT INTO task_dependency (project_id, task_id, depends_on_task_id) VALUES ($1, $2, $3)',
      [a.projectId, a.task(13), b.task(5)], /foreign key/);
    await expectError(c, 'INSERT INTO task_dependency (project_id, task_id, depends_on_task_id) VALUES ($1, $2, $3)',
      [b.projectId, a.task(13), b.task(5)], /foreign key/);
  });
});

test('a dependency cycle is rejected, for tasks and for templates', async () => {
  await rolledBack(async (c) => {
    const s = await projectWithTemplates(c, 'T-CYC');
    await expectError(c, 'INSERT INTO task_dependency (project_id, task_id, depends_on_task_id) VALUES ($1, $2, $3)',
      [s.projectId, s.task(1), s.task(18)], /cycle: #1 Site survey & measurement needs #18 Handover needs .* needs #1 /);
    await expectError(c,
      `INSERT INTO task_template_dependency (template_set, task_template_id, depends_on_template_id)
       SELECT 'residential_interior', a.id, b.id FROM task_template a, task_template b
        WHERE a.template_set = 'residential_interior' AND a.step_no = 3
          AND b.template_set = 'residential_interior' AND b.step_no = 11`,
      [], /cycle in residential_interior: step 3 .* needs step 11 Painting/);
  });
});

test('a vendor without the task\'s trade is rejected', async () => {
  await rolledBack(async (c) => {
    const s = await projectWithTemplates(c, 'T-VEN');
    const plumber = (await one<{ id: number }>(c, `INSERT INTO vendor (name) VALUES ('Test Plumber') RETURNING id`)).id;
    const sparky = (await one<{ id: number }>(c, `INSERT INTO vendor (name) VALUES ('Test Electrician') RETURNING id`)).id;
    await c.query(`INSERT INTO vendor_trade (vendor_id, trade_id, does_install) SELECT $1, id, true FROM trade WHERE code = 'plumbing'`, [plumber]);
    await c.query(`INSERT INTO vendor_trade (vendor_id, trade_id, does_install) SELECT $1, id, true FROM trade WHERE code = 'electrical'`, [sparky]);

    const assign = `INSERT INTO task_participant (project_id, task_id, role, vendor_id) VALUES ($1, $2, 'doer', $3)`;
    await expectError(c, assign, [s.projectId, s.task(5), plumber], /Test Plumber" is not set up for trade "Electrical"/);
    await c.query(assign, [s.projectId, s.task(5), sparky]);

    // The electrician's trade can't be removed while they're on an open electrical task,
    // and the task's trade can't be changed to one they don't have.
    await expectError(c, `DELETE FROM vendor_trade WHERE vendor_id = $1`, [sparky], /still on open tasks/);
    await expectError(c, `UPDATE task SET trade_id = (SELECT id FROM trade WHERE code = 'painting') WHERE id = $1`,
      [s.task(5)], /not set up for trade "Painting"/);
  });
});

test('only one issued-for-construction revision per drawing; issue_for_construction supersedes the old one', async () => {
  await rolledBack(async (c) => {
    const p = await makeProject(c, 'T-IFC');
    const d = (await one<{ id: number }>(c,
      `INSERT INTO drawing (project_id, number, title, discipline) VALUES ($1, 'E-01', 'Lighting layout', 'electrical') RETURNING id`, [p])).id;
    const r0 = (await one<{ id: number }>(c,
      `INSERT INTO drawing_revision (project_id, drawing_id, revision_code, status) VALUES ($1, $2, 'R0', 'issued_for_construction') RETURNING id`,
      [p, d])).id;
    await expectError(c,
      `INSERT INTO drawing_revision (project_id, drawing_id, revision_code, status) VALUES ($1, $2, 'R1', 'issued_for_construction')`,
      [p, d], /E-01 rev R0 is already issued for construction/);

    const r1 = (await one<{ id: number }>(c,
      `INSERT INTO drawing_revision (project_id, drawing_id, revision_code, status) VALUES ($1, $2, 'R1', 'approved') RETURNING id`,
      [p, d])).id;
    await c.query('SELECT issue_for_construction($1)', [r1]);
    const rows = await c.query('SELECT id, status FROM drawing_revision WHERE drawing_id = $1 ORDER BY id', [d]);
    assert.deepEqual(rows.rows.map((r) => [r.id, r.status]), [[r0, 'superseded'], [r1, 'issued_for_construction']]);
  });
});

test('an unfinished prerequisite cannot be added to a task that has started', async () => {
  await rolledBack(async (c) => {
    const s = await projectWithTemplates(c, 'T-LATE');
    for (const no of [1, 2, 3]) await setStatus(c, s.task(no), 'done');
    await setStatus(c, s.task(4), 'confirmed');
    await expectError(c, 'INSERT INTO task_dependency (project_id, task_id, depends_on_task_id) VALUES ($1, $2, $3)',
      [s.projectId, s.task(4), s.task(6)], /#4 Plumbing first fix .* is already confirmed, so it cannot get the unfinished prerequisite #6 AC first fix/);
  });
});

test('a finished prerequisite cannot be reopened once a task depending on it has started', async () => {
  await rolledBack(async (c) => {
    const s = await projectWithTemplates(c, 'T-REOPEN');
    await setStatus(c, s.task(1), 'done');
    await setStatus(c, s.task(2), 'in_progress');
    await expectError(c, `UPDATE task SET status = 'in_progress' WHERE id = $1`, [s.task(1)],
      /#1 Site survey .* cannot go back to in_progress: .*#2 Demolition \(in_progress\)/);
  });
});

test('task_board shows what each task waits on', async () => {
  await rolledBack(async (c) => {
    const s = await projectWithTemplates(c, 'T-BOARD');
    const row = await one<{ waiting_on: string; ready_to_start: boolean }>(c,
      'SELECT waiting_on, ready_to_start FROM task_board WHERE task_id = $1', [s.task(8)]);
    assert.equal(row.waiting_on, '#4 Plumbing first fix (concealed), #5 Electrical first fix (conduits, wiring, points, DB), #7 Waterproofing wet areas');
    assert.equal(row.ready_to_start, false);
    assert.equal((await one<{ ready_to_start: boolean }>(c, 'SELECT ready_to_start FROM task_board WHERE task_id = $1', [s.task(1)])).ready_to_start, true);
  });
});
