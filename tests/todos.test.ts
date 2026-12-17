// To-dos inside tasks (migration 004): ticking moves the task on the board, within the order-of-work rules.
// Every test runs in a transaction that is rolled back.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import type pg from 'pg';
import { pool, rolledBack, expectError, one, makeProject } from './helpers.ts';

after(() => pool.end());

/** A project with a lead and a designer, task #1 and task #2 that waits on #1, and to-dos on both. */
async function setup(c: pg.PoolClient, code: string) {
  const projectId = await makeProject(c, code);
  const lead = (await one<{ id: number }>(c, `INSERT INTO person (full_name, role) VALUES ('Lead ' || $1, 'project_lead') RETURNING id`, [code])).id;
  const designer = (await one<{ id: number }>(c, `INSERT INTO person (full_name, role) VALUES ('Designer ' || $1, 'designer') RETURNING id`, [code])).id;
  await c.query(`INSERT INTO project_member (project_id, person_id, project_role) VALUES ($1, $2, 'project_lead'), ($1, $3, 'designer')`, [projectId, lead, designer]);
  const a = (await one<{ id: number }>(c, `INSERT INTO task (project_id, name, owner_person_id) VALUES ($1, 'Survey', $2) RETURNING id`, [projectId, designer])).id;
  const b = (await one<{ id: number }>(c, `INSERT INTO task (project_id, name) VALUES ($1, 'Concept') RETURNING id`, [projectId])).id;
  await c.query('INSERT INTO task_dependency (project_id, task_id, depends_on_task_id) VALUES ($1, $2, $3)', [projectId, b, a]);
  const todo = async (task: number, text: string, person: number | null = null) =>
    (await one<{ id: number }>(c, 'INSERT INTO task_todo (project_id, task_id, text, person_id) VALUES ($1, $2, $3, $4) RETURNING id', [projectId, task, text, person])).id;
  return { projectId, lead, designer, a, b, todo };
}
const status = async (c: pg.PoolClient, id: number) => (await one<{ status: string; actual_start: Date | null; actual_end: Date | null }>(c, 'SELECT status, actual_start, actual_end FROM task WHERE id = $1', [id]));
const tick = (c: pg.PoolClient, id: number) => c.query('UPDATE task_todo SET done_at = now() WHERE id = $1', [id]);
const untick = (c: pg.PoolClient, id: number) => c.query('UPDATE task_todo SET done_at = NULL WHERE id = $1', [id]);

test('first tick starts the task, last tick finishes it, unticking reopens it', async () => {
  await rolledBack(async (c) => {
    const s = await setup(c, 'TD-1');
    const t1 = await s.todo(s.a, 'Measure rooms'), t2 = await s.todo(s.a, 'Photograph walls');
    assert.equal((await status(c, s.a)).status, 'planned');
    await tick(c, t1);
    const started = await status(c, s.a);
    assert.equal(started.status, 'in_progress');
    assert.ok(started.actual_start, 'actual start filled in');
    await tick(c, t2);
    const finished = await status(c, s.a);
    assert.equal(finished.status, 'done');
    assert.ok(finished.actual_end, 'actual end filled in');
    await untick(c, t2);
    assert.equal((await status(c, s.a)).status, 'in_progress');
  });
});

test('a tick cannot start a task that waits on an unfinished one; the error names it', async () => {
  await rolledBack(async (c) => {
    const s = await setup(c, 'TD-2');
    const t = await s.todo(s.b, 'Draw options');
    await expectError(c, 'UPDATE task_todo SET done_at = now() WHERE id = $1', [t], /waits on #1 Survey/);
  });
});

test('a task with open to-dos cannot be marked done by hand', async () => {
  await rolledBack(async (c) => {
    const s = await setup(c, 'TD-3');
    await s.todo(s.a, 'Measure rooms');
    await expectError(c, "UPDATE task SET status = 'done' WHERE id = $1", [s.a], /1 to-do still open/);
  });
});

test('adding a to-do to a finished task moves it back to in progress; verified tasks are locked', async () => {
  await rolledBack(async (c) => {
    const s = await setup(c, 'TD-4');
    const t = await s.todo(s.a, 'Measure rooms');
    await tick(c, t);
    assert.equal((await status(c, s.a)).status, 'done');
    await s.todo(s.a, 'One more photo');
    assert.equal((await status(c, s.a)).status, 'in_progress');
    await c.query('DELETE FROM task_todo WHERE task_id = $1 AND done_at IS NULL', [s.a]);
    assert.equal((await status(c, s.a)).status, 'done', 'removing the last open one finishes it');
    await c.query("UPDATE task SET status = 'verified' WHERE id = $1", [s.a]);
    await expectError(c, 'UPDATE task_todo SET done_at = NULL WHERE id = $1', [t], /is verified, so its to-dos can't change/);
  });
});

test('a to-do can only be assigned to someone on the project team, and remembers who ticked it', async () => {
  await rolledBack(async (c) => {
    const s = await setup(c, 'TD-5');
    const outsider = (await one<{ id: number }>(c, `INSERT INTO person (full_name, role) VALUES ('Outsider', 'designer') RETURNING id`)).id;
    await expectError(c, 'INSERT INTO task_todo (project_id, task_id, text, person_id) VALUES ($1, $2, $3, $4)', [s.projectId, s.a, 'x', outsider], /foreign key/);
    const t = await s.todo(s.a, 'Measure rooms', s.lead);
    await c.query(`SELECT set_config('app.person_id', $1, true)`, [String(s.lead)]);
    await tick(c, t);
    const r = await one<{ done_by_person_id: number }>(c, 'SELECT done_by_person_id FROM task_todo WHERE id = $1', [t]);
    assert.equal(Number(r.done_by_person_id), s.lead);
    const log = await one<{ n: number }>(c, `SELECT count(*)::int AS n FROM activity_log WHERE entity_type = 'task_todo' AND entity_id = $1 AND action = 'ticked' AND actor_person_id = $2`, [t, s.lead]);
    assert.equal(log.n, 1);
  });
});

test('tasks made from the full template get its starting to-dos; the board view counts them', async () => {
  await rolledBack(async (c) => {
    const projectId = await makeProject(c, 'TD-6');
    await c.query(`SELECT create_tasks_from_templates($1, 'residential_interior_full')`, [projectId]);
    const n = await one<{ tasks: number; todos: number; with: number }>(c, `SELECT count(DISTINCT t.id)::int AS tasks, count(td.id)::int AS todos,
        count(DISTINCT td.task_id)::int AS with FROM task t LEFT JOIN task_todo td ON td.task_id = t.id WHERE t.project_id = $1`, [projectId]);
    assert.equal(n.tasks, 31);
    assert.equal(n.with, 31, 'every step has a starting checklist');
    assert.ok(n.todos >= 80);
    const b = await one<{ todos_total: number; todos_done: number }>(c, 'SELECT todos_total, todos_done FROM task_board WHERE project_id = $1 AND task_no = 2', [projectId]);
    assert.equal(b.todos_total, 4);
    assert.equal(b.todos_done, 0);
  });
});

test('names and to-dos have length limits', async () => {
  await rolledBack(async (c) => {
    const s = await setup(c, 'TD-7');
    await expectError(c, 'INSERT INTO task (project_id, name) VALUES ($1, $2)', [s.projectId, 'x'.repeat(201)], /task_name_length/);
    await expectError(c, 'INSERT INTO task_todo (project_id, task_id, text) VALUES ($1, $2, $3)', [s.projectId, s.a, 'x'.repeat(301)], /task_todo_text_check/);
  });
});

test('assigning a task or to-dos alerts the person once; assigning it to yourself alerts nobody', async () => {
  await rolledBack(async (c) => {
    const s = await setup(c, 'TD-8');
    const made = await one<{ n: number }>(c, `SELECT count(*)::int AS n FROM notification WHERE kind = 'assigned' AND person_id = $1`, [s.designer]);
    assert.equal(made.n, 1, 'a task made with an owner alerts them');
    await c.query('DELETE FROM notification WHERE project_id = $1', [s.projectId]);
    await c.query(`SELECT set_config('app.person_id', $1, true)`, [String(s.lead)]);
    await c.query('UPDATE task SET owner_person_id = $2 WHERE id = $1', [s.b, s.designer]);
    await c.query('INSERT INTO task_todo (project_id, task_id, text, person_id) VALUES ($1, $2, $3, $4), ($1, $2, $5, $4)', [s.projectId, s.a, 'One', s.lead, 'Two']);
    await c.query('INSERT INTO task_todo (project_id, task_id, text, person_id) VALUES ($1, $2, $3, $4), ($1, $2, $5, $4)', [s.projectId, s.b, 'Three', s.lead, 'Four']);
    const alerts = (await c.query(`SELECT person_id, title FROM notification WHERE kind = 'assigned' AND project_id = $1 ORDER BY id`, [s.projectId])).rows;
    assert.equal(alerts.length, 1, 'only the designer, once; the lead gave the to-dos to themselves');
    assert.equal(Number(alerts[0].person_id), s.designer);
    assert.match(alerts[0].title, /^Lead TD-8 assigned you #2 Concept$/);
    await c.query(`SELECT set_config('app.person_id', $1, true)`, [String(s.designer)]);
    await c.query('INSERT INTO task_todo (project_id, task_id, text, person_id) VALUES ($1, $2, $3, $4), ($1, $2, $5, $4)', [s.projectId, s.a, 'Five', s.lead, 'Six']);
    const n = await one<{ n: number }>(c, `SELECT count(*)::int AS n FROM notification WHERE kind = 'assigned' AND person_id = $1`, [s.lead]);
    assert.equal(n.n, 1, 'two to-dos given in one go make one alert');
  });
});
