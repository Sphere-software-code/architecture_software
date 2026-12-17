// The residential_interior_full template (seeds/004): the order the 2026-12-15 research called for.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import type pg from 'pg';
import { pool, rolledBack, expectError, one, makeProject, signOff } from './helpers.ts';

after(() => pool.end());

async function copied(c: pg.PoolClient) {
  const projectId = await makeProject(c, 'T-FULL');
  const made = await one<{ n: number }>(c, `SELECT create_tasks_from_templates($1, 'residential_interior_full') AS n`, [projectId]);
  const byName = new Map<string, { id: number; no: number }>(
    (await c.query('SELECT id, task_no, name FROM task WHERE project_id = $1', [projectId])).rows.map((r) => [r.name, { id: r.id, no: r.task_no }]));
  const waitsOn = async (name: string) => (await c.query(`
    SELECT p.name FROM task_dependency d JOIN task p ON p.id = d.depends_on_task_id WHERE d.task_id = $1 ORDER BY p.task_no`,
    [byName.get(name)!.id])).rows.map((r) => r.name);
  return { projectId, made: made.n, byName, waitsOn };
}

test('copies 31 steps and 36 prerequisites; the first set is retired but kept', async () => {
  await rolledBack(async (c) => {
    const { projectId, made } = await copied(c);
    assert.equal(made, 31);
    assert.equal(Number((await one<{ n: string }>(c, 'SELECT count(*) AS n FROM task_dependency WHERE project_id = $1', [projectId])).n), 36);
    const sets = (await c.query('SELECT code, retired_on IS NOT NULL AS retired FROM task_template_set ORDER BY code')).rows;
    assert.deepEqual(sets, [{ code: 'residential_interior', retired: true }, { code: 'residential_interior_full', retired: false }]);
  });
});

test('the order: design and work orders first, ceiling before floor, ponding test before tiling, final coat after fittings', async () => {
  await rolledBack(async (c) => {
    const { waitsOn } = await copied(c);
    assert.deepEqual(await waitsOn('Demolition'), ['Vendor work orders']);
    assert.deepEqual(await waitsOn('Flooring & wall tiling'), ['Waterproofing ponding test (24-48 h)', 'Wall putty & primer']);
    assert.deepEqual(await waitsOn('Wall putty & primer'), ['False ceiling']);
    assert.deepEqual(await waitsOn('Carpentry / modular furniture install'), ['Flooring & wall tiling', 'Check sizes for carpentry & modular']);
    assert.deepEqual(await waitsOn('Painting final coat & touch-ups'),
      ['Electrical final fix (switches, lights)', 'AC units install & commissioning', 'Sanitary fixtures']);
    assert.deepEqual(await waitsOn('Handover'), ['Snag list & fixes']);
  });
});

test('cancelling the AC work does not let the false ceiling start before the electrical first fix', async () => {
  await rolledBack(async (c) => {
    const { byName } = await copied(c);
    const no = (name: string) => byName.get(name)!;
    // Steps 1-12 form a chain: finish them in order, by ticking their to-dos (a task with open to-dos can't be
    // marked done by hand; the last tick finishes it). The to-dos done by data (migration 009) get their data:
    // the survey visit (step 2), a drawing (3), its revision issued for construction (7).
    const project = (await c.query('SELECT project_id FROM task WHERE id = $1', [no('Brief & requirements').id])).rows[0].project_id;
    let revision = 0;
    for (let n = 1; n <= 12; n++) {
      if (n === 2) await c.query(`INSERT INTO site_visit (project_id, visit_date, purpose) VALUES ($1, current_date, 'survey')`, [project]);
      if (n === 3) {
        const d = (await c.query(`INSERT INTO drawing (project_id, number, title, discipline) VALUES ($1, 'A-101', 'Layout', 'interior') RETURNING id`, [project])).rows[0].id;
        revision = (await c.query(`INSERT INTO drawing_revision (project_id, drawing_id, revision_code) VALUES ($1, $2, 'R0') RETURNING id`, [project, d])).rows[0].id;
      }
      if (n === 7) await c.query('SELECT issue_for_construction($1)', [revision]);
      await signOff(c, project, n);
      await c.query(`UPDATE task_todo SET done_at = now() WHERE needs IS NULL AND task_id = (SELECT id FROM task WHERE project_id = (SELECT project_id FROM task WHERE id = $1) AND task_no = $2)`, [no('Brief & requirements').id, n]);
      const st = (await c.query(`SELECT status FROM task WHERE project_id = (SELECT project_id FROM task WHERE id = $1) AND task_no = $2`, [no('Brief & requirements').id, n])).rows[0].status;
      assert.equal(st, 'done', `step ${n} finished by its last tick`);
    }
    await c.query(`UPDATE task SET status = 'cancelled' WHERE id = $1`, [no('AC first fix (copper piping, drain)').id]);
    await expectError(c, `UPDATE task SET status = 'in_progress' WHERE id = $1`, [no('False ceiling').id],
      /False ceiling cannot move to in_progress: waiting on #14 Electrical first fix/);
  });
});
