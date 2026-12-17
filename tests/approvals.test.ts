// Approvals (migration 014): the client sign-off steps wait for an approved answer, to-dos never trip over that,
// answers are final, drawing revisions follow their approval, and the right people are notified.
// Every test runs in a transaction that is rolled back.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import type pg from 'pg';
import { pool, rolledBack, expectError, one, makeProject } from './helpers.ts';

after(() => pool.end());

async function setup(c: pg.PoolClient, code: string) {
  const projectId = await makeProject(c, code);
  await c.query(`SELECT create_tasks_from_templates($1, 'residential_interior_full')`, [projectId]);
  const task = (no: number) => one<{ id: number; status: string }>(c, 'SELECT id, status FROM task WHERE project_id = $1 AND task_no = $2', [projectId, no]);
  /** Finish steps 1..n-1 by hand (their to-dos ticked), so step n may start. */
  const reach = async (n: number) => {
    for (let no = 1; no < n; no++) {
      const t = await task(no);
      if (t.status === 'done') continue;
      await c.query('DELETE FROM task_todo WHERE task_id = $1', [t.id]);
      // A sign-off step before n gets its approved answer first.
      await c.query(`INSERT INTO approval (project_id, title, task_id, approver_kind, status)
        SELECT t.project_id, 'Earlier sign-off', t.id, 'client', 'approved' FROM task t JOIN task_template tt ON tt.id = t.task_template_id
         WHERE t.id = $1 AND tt.needs_approval`, [t.id]);
      await c.query(`UPDATE task SET status = 'done' WHERE id = $1`, [t.id]);
    }
  };
  const person = async (name: string) => (await one<{ id: number }>(c, `INSERT INTO person (full_name, role) VALUES ($1, 'project_lead') RETURNING id`, [name])).id;
  const ask = async (taskId: number | null, extra: Record<string, unknown> = {}) => (await one<{ id: number }>(c,
    `INSERT INTO approval (project_id, title, task_id, drawing_revision_id, approver_kind, approver_person_id, requested_by_person_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
    [projectId, extra.title ?? 'Sign-off', taskId, extra.revision ?? null, extra.person ? 'person' : 'client', extra.person ?? null, extra.by ?? null])).id;
  const answer = (id: number, status: string) => c.query('UPDATE approval SET status = $2 WHERE id = $1', [id, status]);
  return { projectId, task, reach, person, ask, answer };
}

/** Run as a person (what the website does for every request). */
const as = (c: pg.PoolClient, id: number) => c.query(`SELECT set_config('app.person_id', $1, true)`, [String(id)]);

test('the four client sign-off steps of the full template are marked as needing approval', async () => {
  const r = await pool.query(`SELECT step_no FROM task_template WHERE template_set = 'residential_interior_full' AND needs_approval ORDER BY step_no`);
  assert.deepEqual(r.rows.map((x) => x.step_no), [4, 6, 9, 31]);
});

test('a sign-off step can\'t be completed by hand until its newest approval is approved', async () => {
  await rolledBack(async (c) => {
    const s = await setup(c, 'APR-1');
    await s.reach(4);
    const t4 = await s.task(4);
    await c.query('DELETE FROM task_todo WHERE task_id = $1', [t4.id]);
    await c.query(`UPDATE task SET status = 'in_progress' WHERE id = $1`, [t4.id]);
    await expectError(c, `UPDATE task SET status = 'done' WHERE id = $1`, [t4.id], /no approval has been asked for yet/);

    const first = await s.ask(t4.id);
    await expectError(c, `UPDATE task SET status = 'done' WHERE id = $1`, [t4.id], /still waiting for an answer/);
    await s.answer(first, 'changes_requested');
    await expectError(c, `UPDATE task SET status = 'done' WHERE id = $1`, [t4.id], /came back with changes requested/);

    // A new round: the newest answer counts; a withdrawn one doesn't count at all.
    const second = await s.ask(t4.id);
    await s.answer(second, 'approved');
    const third = await s.ask(t4.id);
    await expectError(c, `UPDATE task SET status = 'done' WHERE id = $1`, [t4.id], /still waiting for an answer/);
    await s.answer(third, 'withdrawn');
    await c.query(`UPDATE task SET status = 'done' WHERE id = $1`, [t4.id]);
    assert.equal((await s.task(4)).status, 'done');
  });
});

test('an ordinary task is held back only once an approval is asked for it', async () => {
  await rolledBack(async (c) => {
    const s = await setup(c, 'APR-2');
    await s.reach(3);
    const t3 = await s.task(3);
    await c.query('DELETE FROM task_todo WHERE task_id = $1', [t3.id]);
    await c.query(`UPDATE task SET status = 'in_progress' WHERE id = $1`, [t3.id]);
    const a = await s.ask(t3.id, { title: 'Owner checks the layout options' });
    await expectError(c, `UPDATE task SET status = 'done' WHERE id = $1`, [t3.id], /Owner checks the layout options/);
    await s.answer(a, 'approved');
    await c.query(`UPDATE task SET status = 'done' WHERE id = $1`, [t3.id]);
  });
});

test('ticking the last to-do waits for the approval, and the approval then finishes the task', async () => {
  await rolledBack(async (c) => {
    const s = await setup(c, 'APR-3');
    await s.reach(4);
    const t4 = await s.task(4);
    await c.query('UPDATE task_todo SET done_at = now() WHERE task_id = $1', [t4.id]);
    assert.equal((await s.task(4)).status, 'in_progress', 'all ticked, but no approval yet: stays in progress (the tick is not refused)');
    const a = await s.ask(t4.id);
    await s.answer(a, 'approved');
    assert.equal((await s.task(4)).status, 'done', 'approved with every to-do ticked: done');
    assert.equal((await s.task(5)).status, 'planned');
  });
});

test('approved before the to-dos are ticked: the last tick finishes the task as usual', async () => {
  await rolledBack(async (c) => {
    const s = await setup(c, 'APR-4');
    await s.reach(6);
    const t6 = await s.task(6);
    await s.answer(await s.ask(t6.id), 'approved');
    assert.equal((await s.task(6)).status, 'planned', 'an answer with to-dos still open leaves the task alone');
    await c.query('UPDATE task_todo SET done_at = now() WHERE task_id = $1', [t6.id]);
    assert.equal((await s.task(6)).status, 'done');
  });
});

test('an answer is final, can\'t be in the future, and can\'t come before the ask', async () => {
  await rolledBack(async (c) => {
    const s = await setup(c, 'APR-5');
    const a = await s.ask(null, { title: 'Free-standing' });
    await s.answer(a, 'approved');
    const row = await one<{ decided_at: Date | null }>(c, 'SELECT decided_at FROM approval WHERE id = $1', [a]);
    assert.ok(row.decided_at, 'the answer is dated');
    await expectError(c, `UPDATE approval SET status = 'rejected' WHERE id = $1`, [a], /already approved/);
    await expectError(c, `UPDATE approval SET decision_note = 'later edit' WHERE id = $1`, [a], /can't change/);
    const b = await s.ask(null);
    await c.query(`UPDATE approval SET title = 'Renamed while waiting' WHERE id = $1`, [b]);
    await expectError(c, `UPDATE approval SET status = 'approved', decided_at = now() + interval '2 days' WHERE id = $1`, [b], /future/);
    await expectError(c, `UPDATE approval SET status = 'approved', decided_at = now() - interval '3 days' WHERE id = $1`, [b], /before the approval was asked for/);
  });
});

test('a drawing revision goes for review when asked about, and approved when approved', async () => {
  await rolledBack(async (c) => {
    const s = await setup(c, 'APR-6');
    const d = await one<{ id: number }>(c, `INSERT INTO drawing (project_id, number, title, discipline) VALUES ($1, 'A-101', 'Layout', 'interior') RETURNING id`, [s.projectId]);
    const r = await one<{ id: number }>(c, `INSERT INTO drawing_revision (project_id, drawing_id, revision_code) VALUES ($1, $2, 'R0') RETURNING id`, [s.projectId, d.id]);
    const status = async () => (await one<{ status: string }>(c, 'SELECT status FROM drawing_revision WHERE id = $1', [r.id])).status;
    assert.equal(await status(), 'draft');
    const a = await s.ask(null, { revision: r.id });
    assert.equal(await status(), 'for_review');
    await s.answer(a, 'approved');
    assert.equal(await status(), 'approved');
    await expectError(c, `INSERT INTO approval (project_id, title, task_id, drawing_revision_id, approver_kind) VALUES ($1, 'both', $2, $3, 'client')`,
      [s.projectId, (await s.task(1)).id, r.id], /approval_check/);
  });
});

test('the approver is told when asked, whoever asked is told the answer, and nobody is told about their own act', async () => {
  await rolledBack(async (c) => {
    const s = await setup(c, 'APR-7');
    const lead = await s.person('Lead (test)');
    const owner = await s.person('Owner (test)');
    const notes = async (person: number) => (await c.query('SELECT kind, title FROM notification WHERE person_id = $1 ORDER BY id', [person])).rows;
    await as(c, lead);
    const a = await s.ask(null, { title: 'Budget check', person: owner });
    assert.deepEqual(await notes(owner), [{ kind: 'approval_requested', title: 'Approval needed: Budget check' }]);
    const who = await one<{ requested_by_person_id: string }>(c, 'SELECT requested_by_person_id FROM approval WHERE id = $1', [a]);
    assert.equal(Number(who.requested_by_person_id), lead, 'who asked is the signed-in person');
    await as(c, owner);
    await s.answer(a, 'approved');
    assert.deepEqual(await notes(lead), [{ kind: 'approval_decided', title: 'Approved: Budget check' }]);
    const rec = await one<{ decided_by_person_id: string }>(c, 'SELECT decided_by_person_id FROM approval WHERE id = $1', [a]);
    assert.equal(Number(rec.decided_by_person_id), owner);
    // The lead records a client's answer to their own ask: no one to tell.
    await as(c, lead);
    const b = await s.ask(null, { title: 'Client ok' });
    await s.answer(b, 'approved');
    assert.equal((await notes(lead)).length, 1);
  });
});
