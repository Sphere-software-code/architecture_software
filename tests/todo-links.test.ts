// To-dos done by saving data (migration 009): a visit, a drawing or an issued revision ticks the to-do that needs it.
// Every test runs in a transaction that is rolled back.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import type pg from 'pg';
import { pool, rolledBack, expectError, one, makeProject, signOff } from './helpers.ts';

after(() => pool.end());

/** A project made from the full template, with tasks #1 (brief) done so #2 (survey) may start. */
async function setup(c: pg.PoolClient, code: string) {
  const projectId = await makeProject(c, code);
  await c.query(`SELECT create_tasks_from_templates($1, 'residential_interior_full')`, [projectId]);
  const todo = (step: number, sort: number) => one<{ id: number; needs: string | null; done_at: Date | null; site_visit_id: number | null; drawing_revision_id: number | null }>(c,
    `SELECT td.id, td.needs, td.done_at, td.site_visit_id, td.drawing_revision_id FROM task_todo td JOIN task t ON t.id = td.task_id
      WHERE t.project_id = $1 AND t.task_no = $2 AND td.sort_order = $3`, [projectId, step, sort]);
  const finishStep = async (no: number) => (await signOff(c, projectId, no), c.query(`UPDATE task_todo td SET done_at = now() FROM task t
      WHERE t.id = td.task_id AND t.project_id = $1 AND t.task_no = $2 AND td.needs IS NULL`, [projectId, no]));
  const visit = async (purpose: string) => (await one<{ id: number }>(c,
    `INSERT INTO site_visit (project_id, visit_date, purpose) VALUES ($1, current_date, $2) RETURNING id`, [projectId, purpose])).id;
  const taskStatus = async (no: number) => (await one<{ status: string }>(c, 'SELECT status FROM task WHERE project_id = $1 AND task_no = $2', [projectId, no])).status;
  return { projectId, todo, finishStep, visit, taskStatus };
}

test('the template marks six to-dos as done by data, and new tasks copy that', async () => {
  await rolledBack(async (c) => {
    const s = await setup(c, 'TL-1');
    const marked = (await c.query(`SELECT t.task_no, td.needs FROM task_todo td JOIN task t ON t.id = td.task_id
        WHERE t.project_id = $1 AND td.needs IS NOT NULL ORDER BY t.task_no`, [s.projectId])).rows;
    assert.deepEqual(marked.map((r) => `${r.task_no}:${r.needs}`),
      ['2:survey_visit', '3:drawing', '7:issued_drawing', '21:measurement_visit', '30:snag_visit', '31:handover_visit']);
  });
});

test('saving a survey visit ticks the survey to-do, links the visit and starts the task', async () => {
  await rolledBack(async (c) => {
    const s = await setup(c, 'TL-2');
    await s.finishStep(1);
    assert.equal(await s.taskStatus(1), 'done');
    const v = await s.visit('survey');
    const td = await s.todo(2, 1);
    assert.ok(td.done_at, 'ticked');
    assert.equal(Number(td.site_visit_id), v);
    assert.equal(await s.taskStatus(2), 'in_progress');
    const label = await one<{ l: string }>(c, 'SELECT todo_data_label($1, NULL) AS l', [v]);
    assert.match(label.l, /^the survey visit of \d+ \w+$/);
  });
});

test('a to-do whose task waits on another step stays open, and the visit is still saved', async () => {
  await rolledBack(async (c) => {
    const s = await setup(c, 'TL-3');
    const v = await s.visit('survey');  // step 1 not finished: step 2 can't start
    assert.ok(v);
    assert.equal((await s.todo(2, 1)).done_at, null);
    assert.equal(await s.taskStatus(2), 'planned');
    // Offered later instead.
    const found = await one<{ f: { site_visit_id: number; label: string } }>(c, `SELECT todo_data_found($1, 'survey_visit') AS f`, [s.projectId]);
    assert.equal(Number(found.f.site_visit_id), v);
    // A snag visit does nothing to the survey to-do.
    await s.finishStep(1);
    await s.visit('snag');
    assert.equal((await s.todo(2, 1)).done_at, null);
  });
});

test('a to-do that needs data cannot be ticked by hand, nor with the wrong kind of data', async () => {
  await rolledBack(async (c) => {
    const s = await setup(c, 'TL-4');
    await s.visit('snag');
    await s.finishStep(1);
    const td = await s.todo(2, 1);
    await expectError(c, 'UPDATE task_todo SET done_at = now() WHERE id = $1', [td.id], /done by saving a survey visit, so it can't be ticked by hand/);
    const snag = (await one<{ id: number }>(c, `SELECT id FROM site_visit WHERE project_id = $1 AND purpose = 'snag'`, [s.projectId])).id;
    await expectError(c, 'UPDATE task_todo SET done_at = now(), site_visit_id = $2 WHERE id = $1', [td.id, snag], /needs a survey visit: that is a snag visit/);
    // A measurement visit counts as the survey; pointing at it ticks the to-do.
    await c.query('SAVEPOINT before_measure');
    const m = (await one<{ id: number }>(c, `INSERT INTO site_visit (project_id, visit_date, purpose) VALUES ($1, current_date, 'measurement') RETURNING id`, [s.projectId])).id;
    assert.equal(Number((await s.todo(2, 1)).site_visit_id), m, 'ticked by the measurement visit itself');
    // Unticking drops the link; it can then be pointed at another visit by hand.
    await c.query('UPDATE task_todo SET done_at = NULL WHERE id = $1', [td.id]);
    assert.equal((await s.todo(2, 1)).site_visit_id, null);
    await c.query('UPDATE task_todo SET done_at = now(), site_visit_id = $2 WHERE id = $1', [td.id, m]);
    assert.ok((await s.todo(2, 1)).done_at);
  });
});

test('a new drawing ticks "draw the layouts"; issuing a revision ticks "stamp the set GFC"', async () => {
  await rolledBack(async (c) => {
    const s = await setup(c, 'TL-5');
    await s.finishStep(1);
    await s.visit('survey');
    await s.finishStep(2);
    assert.equal(await s.taskStatus(2), 'done');
    const d = (await one<{ id: number }>(c, `INSERT INTO drawing (project_id, number, title, discipline) VALUES ($1, 'A-101', 'Layout option A', 'interior') RETURNING id`, [s.projectId])).id;
    const r = (await one<{ id: number }>(c, `INSERT INTO drawing_revision (project_id, drawing_id, revision_code) VALUES ($1, $2, 'R0') RETURNING id`, [s.projectId, d])).id;
    assert.equal(Number((await s.todo(3, 1)).drawing_revision_id), r);
    // Step 7 waits on steps 3-6: issuing now leaves its to-do open.
    await c.query('SELECT issue_for_construction($1)', [r]);
    assert.equal((await s.todo(7, 3)).done_at, null);
    // Pointing it at a revision that is not issued is refused.
    const r1 = (await one<{ id: number }>(c, `INSERT INTO drawing_revision (project_id, drawing_id, revision_code) VALUES ($1, $2, 'R1') RETURNING id`, [s.projectId, d])).id;
    for (const no of [3, 4, 5, 6]) {
      await s.finishStep(no);
    }
    assert.equal(await s.taskStatus(6), 'done');
    const td7 = await s.todo(7, 3);
    await expectError(c, 'UPDATE task_todo SET done_at = now(), drawing_revision_id = $2 WHERE id = $1', [td7.id, r1], /needs a drawing revision issued for construction: that revision is draft/);
    await c.query('SELECT issue_for_construction($1)', [r1]);
    assert.equal(Number((await s.todo(7, 3)).drawing_revision_id), r1);
  });
});

test('a linked visit cannot be deleted while its to-do points at it', async () => {
  await rolledBack(async (c) => {
    const s = await setup(c, 'TL-6');
    await s.finishStep(1);
    const v = await s.visit('survey');
    await expectError(c, 'DELETE FROM site_visit WHERE id = $1', [v], /task_todo_site_visit_fk/);
  });
});
