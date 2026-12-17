// The flow of work end to end (migrations 002, 004, 009, 010): a project made from the full template is walked
// from brief to handover. Data does the to-dos it stands for, to-dos finish tasks, tasks move their stage, and
// problems hold back the task that fixes them. Every test runs in a transaction that is rolled back.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import type pg from 'pg';
import { pool, rolledBack, expectError, one, makeProject, signOff } from './helpers.ts';

after(() => pool.end());

async function setup(c: pg.PoolClient, code: string) {
  const projectId = await makeProject(c, code);
  await c.query(`SELECT create_tasks_from_templates($1, 'residential_interior_full')`, [projectId]);
  const task = (no: number) => one<{ id: number; status: string; stage: number }>(c,
    `SELECT t.id, t.status, s.sort_order::int AS stage FROM task t JOIN stage s ON s.id = t.stage_id WHERE t.project_id = $1 AND t.task_no = $2`, [projectId, no]);
  /** Stage number -> status, for every stage (no row yet = not_started). */
  const stages = async () => new Map((await c.query(`
      SELECT s.sort_order::int AS n, coalesce(ps.status, 'not_started') AS status FROM stage s
        LEFT JOIN project_stage ps ON ps.stage_id = s.id AND ps.project_id = $1 ORDER BY s.sort_order`, [projectId])).rows
    .map((r) => [r.n as number, r.status as string]));
  const stageId = async (n: number) => (await one<{ id: number }>(c, 'SELECT id FROM stage WHERE sort_order = $1', [n])).id;
  /** Tick a step's to-dos that people tick (the ones done by data are ticked by saving the data). */
  const tick = (no: number) => `UPDATE task_todo td SET done_at = now() FROM task t
      WHERE t.id = td.task_id AND t.project_id = ${projectId} AND t.task_no = ${no} AND td.needs IS NULL AND td.done_at IS NULL`;
  const visit = async (purpose: string) => (await one<{ id: number }>(c,
    `INSERT INTO site_visit (project_id, visit_date, purpose) VALUES ($1, current_date, $2) RETURNING id`, [projectId, purpose])).id;
  const problem = async (visitId: number, what: string, taskId: number | null = null) => (await one<{ id: number; task_id: number | null }>(c,
    `INSERT INTO observation (project_id, site_visit_id, category, severity, description, task_id)
     VALUES ($1, $2, 'other', 'medium', $3, $4) RETURNING id, task_id`, [projectId, visitId, what, taskId]));
  return { projectId, task, stages, stageId, tick, visit, problem };
}

test('the 31 steps run brief to handover: data ticks to-dos, to-dos finish tasks, tasks finish stages', async () => {
  await rolledBack(async (c) => {
    const s = await setup(c, 'FLOW-1');
    // Every prerequisite comes earlier in the list, so walking the steps in number order is a valid order of work.
    const backwards = await c.query(`SELECT 1 FROM task_dependency d JOIN task a ON a.id = d.task_id JOIN task b ON b.id = d.depends_on_task_id
                                       WHERE a.project_id = $1 AND b.task_no >= a.task_no`, [s.projectId]);
    assert.equal(backwards.rowCount, 0);
    assert.ok([...(await s.stages()).values()].every((st) => st === 'not_started'), 'a new project has no stage under way');

    const lastOfStage = new Map((await c.query(`SELECT s.sort_order::int AS n, max(t.task_no)::int AS last FROM task t JOIN stage s ON s.id = t.stage_id
                                                 WHERE t.project_id = $1 GROUP BY s.sort_order`, [s.projectId])).rows.map((r) => [r.n, r.last]));
    let revision = 0;
    let dampProblem = 0;
    for (let n = 1; n <= 31; n++) {
      // The data each step stands for, saved where the studio saves it.
      if (n === 2) {
        const v = await s.visit('survey');
        const room = (await one<{ id: number }>(c, `INSERT INTO space (project_id, name) VALUES ($1, 'Bathroom') RETURNING id`, [s.projectId])).id;
        await c.query(`INSERT INTO measurement (project_id, site_visit_id, space_id, element_type, dimension, value_mm, raw_text, source)
                       VALUES ($1, $2, $3, 'wall', 'length', 2400, '8''', 'tape')`, [s.projectId, v, room]);
        // Damp found on the survey: the waterproofing (step 16) is the task that fixes it.
        dampProblem = (await s.problem(v, 'Damp patch behind the WC', (await s.task(16)).id)).id;
      }
      if (n === 3) {
        const d = (await one<{ id: number }>(c, `INSERT INTO drawing (project_id, number, title, discipline) VALUES ($1, 'A-101', 'Layout', 'interior') RETURNING id`, [s.projectId])).id;
        revision = (await one<{ id: number }>(c, `INSERT INTO drawing_revision (project_id, drawing_id, revision_code) VALUES ($1, $2, 'R0') RETURNING id`, [s.projectId, d])).id;
      }
      if (n === 7) await c.query('SELECT issue_for_construction($1)', [revision]);
      if (n === 16) {
        await expectError(c, s.tick(16), [], /Task #16 Waterproofing wet areas has 1 problem still open/);
        assert.equal((await s.task(16)).status, 'planned', 'the refused tick left the task as it was');
        await c.query(`UPDATE observation SET status = 'resolved' WHERE id = $1`, [dampProblem]);
      }
      if (n === 21) await s.visit('measurement');
      if (n === 30) {
        const snag = await s.visit('snag');
        assert.equal((await s.task(30)).status, 'in_progress', 'the snag visit started the snag task');
        const a = await s.problem(snag, 'Chipped tile in the kitchen');
        const b = await s.problem(snag, 'Wardrobe door rubs');
        const snagTask = (await s.task(30)).id;
        assert.deepEqual([a.task_id, b.task_id], [snagTask, snagTask], 'problems found on a snag visit go to the snag task');
        await expectError(c, s.tick(30), [], /Task #30 Snag list & fixes has 2 problems still open/);
        await c.query(`UPDATE observation SET status = 'resolved' WHERE id = $1`, [a.id]);
        await expectError(c, s.tick(30), [], /has 1 problem still open/);
        await c.query(`UPDATE observation SET status = 'wont_fix' WHERE id = $1`, [b.id]);
      }
      if (n === 31) await s.visit('handover');

      if (n === 4) {
        // A client sign-off step (migration 014): every to-do ticked, but it waits for the approved answer.
        await c.query(s.tick(4));
        assert.equal((await s.task(4)).status, 'in_progress', 'step 4 waits for its approval');
      }
      await signOff(c, s.projectId, n);
      await c.query(s.tick(n));
      const t = await s.task(n);
      assert.equal(t.status, 'done', `step ${n} finished by its last to-do`);
      const now = await s.stages();
      const stageDone = lastOfStage.get(t.stage) === n;
      assert.equal(now.get(t.stage), stageDone ? 'done' : 'in_progress', `after step ${n}, stage ${t.stage}`);
      for (const [stage, status] of now) {
        if (stage < t.stage) assert.equal(status, 'done', `after step ${n}, earlier stage ${stage} is done`);
        if (stage > t.stage) assert.equal(status, 'not_started', `after step ${n}, later stage ${stage} has not started`);
      }
    }

    const left = await one<{ open: number; unlinked: number; open_problems: number; undated: number }>(c, `SELECT
        (SELECT count(*) FROM task WHERE project_id = $1 AND status <> 'done') AS open,
        (SELECT count(*) FROM task_todo td JOIN task t ON t.id = td.task_id WHERE t.project_id = $1 AND td.needs IS NOT NULL
            AND td.site_visit_id IS NULL AND td.drawing_revision_id IS NULL) AS unlinked,
        (SELECT count(*) FROM observation WHERE project_id = $1 AND status IN ('open','in_progress')) AS open_problems,
        (SELECT count(*) FROM project_stage WHERE project_id = $1 AND (actual_start IS NULL OR actual_end IS NULL)) AS undated`, [s.projectId]);
    assert.deepEqual(left, { open: 0, unlinked: 0, open_problems: 0, undated: 0 },
      'every task done, every data to-do linked to its visit or drawing, no problem left open, every stage dated');
  });
});

test('a stage with tasks is done when its last task is, not by hand; skipped stays skipped; reopening reopens', async () => {
  await rolledBack(async (c) => {
    const s = await setup(c, 'FLOW-2');
    const brief = await s.stageId(1);
    const survey = await s.stageId(2);
    await expectError(c, `INSERT INTO project_stage (project_id, stage_id, status) VALUES ($1, $2, 'done')`, [s.projectId, brief],
      /The Brief stage has 1 task still open/);
    await c.query(`INSERT INTO project_stage (project_id, stage_id, status) VALUES ($1, $2, 'in_progress')`, [s.projectId, brief]);
    await expectError(c, `UPDATE project_stage SET status = 'done' WHERE project_id = $1 AND stage_id = $2`, [s.projectId, brief],
      /The Brief stage has 1 task still open/);
    // The stages page saves every row with ON CONFLICT: a row that is already done stays saveable.
    await c.query(s.tick(1));
    assert.equal((await s.stages()).get(1), 'done');
    await c.query(`INSERT INTO project_stage (project_id, stage_id, status) VALUES ($1, $2, 'done')
                   ON CONFLICT (project_id, stage_id) DO UPDATE SET status = project_stage.status`, [s.projectId, brief]);

    // Unticking a to-do of a finished task reopens the task, and its stage with it.
    await c.query(`UPDATE task_todo SET done_at = NULL WHERE id = (SELECT min(td.id) FROM task_todo td WHERE td.task_id = $1)`, [(await s.task(1)).id]);
    assert.equal((await s.task(1)).status, 'in_progress');
    assert.equal((await s.stages()).get(1), 'in_progress');
    await c.query(s.tick(1));

    // Skipped is the studio's call: finishing its tasks doesn't undo it.
    await c.query(`INSERT INTO project_stage (project_id, stage_id, status) VALUES ($1, $2, 'skipped')`, [s.projectId, survey]);
    await s.visit('survey');
    await c.query(s.tick(2));
    assert.equal((await s.task(2)).status, 'done');
    assert.equal((await s.stages()).get(2), 'skipped');

    // A task added to a finished stage reopens it; moved out again, the stage is done again.
    const extra = (await one<{ id: number }>(c, `INSERT INTO task (project_id, name, stage_id) VALUES ($1, 'Second brief meeting', $2) RETURNING id`, [s.projectId, brief])).id;
    assert.equal((await s.stages()).get(1), 'in_progress', 'a new open task reopens its stage');
    await c.query(`UPDATE task SET stage_id = $2 WHERE id = $1`, [extra, await s.stageId(3)]);
    assert.equal((await s.stages()).get(1), 'done', 'moved to another stage, the first is done again');
    assert.equal((await s.stages()).get(3), 'not_started', 'nothing in Concept has started, so it stays as planned');

    // A stage with no tasks is still marked by hand.
    const plain = await makeProject(c, 'FLOW-2B');
    await c.query(`INSERT INTO project_stage (project_id, stage_id, status) VALUES ($1, $2, 'done')`, [plain, brief]);
  });
});

test('problems and the task that fixes them', async () => {
  await rolledBack(async (c) => {
    const s = await setup(c, 'FLOW-3');
    await c.query(s.tick(1));
    const survey = await s.visit('survey');
    assert.equal((await s.problem(survey, 'Crack over the window')).task_id, null, 'only problems found on a snag visit link by themselves');
    const snagEarly = await s.visit('snag');
    // Snag task #30 is open (planned) even this early, so it takes the problem; that is what the studio asked for.
    assert.equal((await s.problem(snagEarly, 'Loose skirting')).task_id, (await s.task(30)).id);

    // A finished task can't take an open problem; a closed one is fine (the record of what fixed it).
    await expectError(c, `INSERT INTO observation (project_id, site_visit_id, category, severity, description, task_id)
                          VALUES ($1, $2, 'crack', 'low', 'Hairline crack', $3)`, [s.projectId, survey, (await s.task(1)).id],
      /Task #1 Brief & requirements is done, so it can't take an open problem/);
    await c.query(`INSERT INTO observation (project_id, site_visit_id, category, severity, description, task_id, status)
                   VALUES ($1, $2, 'crack', 'low', 'Hairline crack, filled', $3, 'resolved')`, [s.projectId, survey, (await s.task(1)).id]);

    // A task in another project can't be linked at all.
    const other = await setup(c, 'FLOW-3B');
    await expectError(c, `UPDATE observation SET task_id = $1 WHERE project_id = $2 AND description = 'Crack over the window'`,
      [(await other.task(16)).id, s.projectId], /foreign key/);
  });
});
