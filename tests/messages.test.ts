// Communication between people (migration 011): who may write on a project, who is told, and logging what a client or
// vendor said. Every test runs in a transaction that is rolled back.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import type pg from 'pg';
import { pool, rolledBack, expectError, one, makeProject } from './helpers.ts';

after(() => pool.end());

async function setup(c: pg.PoolClient, code: string) {
  const projectId = await makeProject(c, code);
  const person = async (name: string, role: string, projectRole: string | null = role) => {
    const id = (await one<{ id: number }>(c, 'INSERT INTO person (full_name, role) VALUES ($1, $2) RETURNING id', [name, role])).id;
    if (projectRole) await c.query('INSERT INTO project_member (project_id, person_id, project_role) VALUES ($1, $2, $3)', [projectId, id, projectRole]);
    return id;
  };
  const lead = await person('Test Lead', 'project_lead');
  const designer = await person('Test Designer', 'designer');
  const supervisor = await person('Test Supervisor', 'site_supervisor');
  const task = (await one<{ id: number; task_no: number }>(c,
    `INSERT INTO task (project_id, name, owner_person_id) VALUES ($1, 'Kitchen layout', $2) RETURNING id, task_no`, [projectId, designer]));
  const write = async (from: number, body: string, taskId: number | null = null, tell: number[] = []) => {
    const id = (await one<{ id: number }>(c, `INSERT INTO message (project_id, channel, sender_kind, sender_person_id, body, task_id)
                                               VALUES ($1, 'app', 'person', $2, $3, $4) RETURNING id`, [projectId, from, body, taskId])).id;
    for (const p of tell) await c.query('INSERT INTO message_mention (project_id, message_id, person_id) VALUES ($1, $2, $3)', [projectId, id, p]);
    return id;
  };
  const alerts = async (personId: number) => (await c.query(`SELECT title, body, message_id::int FROM notification WHERE person_id = $1 AND kind = 'message' ORDER BY id`,
    [personId])).rows as { title: string; body: string; message_id: number }[];
  return { projectId, person, lead, designer, supervisor, task, write, alerts };
}

test('a message on a task tells its owner and the people it is for, never the writer, once each', async () => {
  await rolledBack(async (c) => {
    const s = await setup(c, 'MSG-1');
    const m = await s.write(s.lead, 'Client wants the hob on the island instead.', s.task.id, [s.supervisor, s.lead]);
    assert.deepEqual(await s.alerts(s.designer), [{ title: `Test Lead wrote on #${s.task.task_no} Kitchen layout`, body: 'Client wants the hob on the island instead.', message_id: m }]);
    assert.deepEqual((await s.alerts(s.supervisor)).map((a) => a.title), [`Test Lead to you, on #${s.task.task_no} Kitchen layout`]);
    assert.deepEqual(await s.alerts(s.lead), [], 'the writer is not told about their own message');
    // The owner, also named in the message, gets one alert, not two.
    await s.write(s.lead, 'Designer, please redo the elevation.', s.task.id, [s.designer]);
    assert.equal((await s.alerts(s.designer)).length, 2);
  });
});

test('only people who can see the project write there or are told; the owner and accounts see every project', async () => {
  await rolledBack(async (c) => {
    const s = await setup(c, 'MSG-2');
    const outsider = await s.person('Other Designer', 'designer', null);
    const accounts = await s.person('Test Accounts', 'accounts', null);
    await expectError(c, `INSERT INTO message (project_id, channel, sender_kind, sender_person_id, body) VALUES ($1, 'app', 'person', $2, 'hello')`,
      [s.projectId, outsider], /Other Designer is not on this project's team/);
    const m = await s.write(accounts, 'Advance paid to the carpenter.');
    await expectError(c, 'INSERT INTO message_mention (project_id, message_id, person_id) VALUES ($1, $2, $3)', [s.projectId, m, outsider],
      /Other Designer is not on this project's team, so they can't be told/);
    // Someone who has left the team can't write any more.
    await c.query('UPDATE project_member SET left_on = current_date WHERE project_id = $1 AND person_id = $2', [s.projectId, s.supervisor]);
    await expectError(c, `INSERT INTO message (project_id, channel, sender_kind, sender_person_id, body) VALUES ($1, 'app', 'person', $2, 'hello')`,
      [s.projectId, s.supervisor], /Test Supervisor is not on this project's team/);
  });
});

test("what a client or vendor said is logged by a studio person, and the alert names who said it", async () => {
  await rolledBack(async (c) => {
    const s = await setup(c, 'MSG-3');
    await expectError(c, `INSERT INTO message (project_id, channel, sender_kind, sender_name, body) VALUES ($1, 'whatsapp', 'client', 'Mrs Iyer', 'Can we see the tiles?')`,
      [s.projectId], /needs the person who logged it/);
    const m = (await one<{ id: number }>(c, `INSERT INTO message (project_id, channel, sender_kind, sender_name, body, task_id, logged_by_person_id)
        VALUES ($1, 'whatsapp', 'client', 'Mrs Iyer', 'Can we see the tiles on Saturday?', $2, $3) RETURNING id`, [s.projectId, s.task.id, s.lead])).id;
    await c.query('INSERT INTO message_mention (project_id, message_id, person_id) VALUES ($1, $2, $3)', [s.projectId, m, s.supervisor]);
    assert.deepEqual((await s.alerts(s.designer)).map((a) => a.title), [`Mrs Iyer wrote on #${s.task.task_no} Kitchen layout`]);
    assert.deepEqual((await s.alerts(s.supervisor)).map((a) => a.title), [`Mrs Iyer to you, on #${s.task.task_no} Kitchen layout`]);
    assert.deepEqual(await s.alerts(s.lead), [], 'the person who logged it is not told');
    // A vendor's call, on the project as a whole.
    const vendor = (await one<{ id: number }>(c, `INSERT INTO vendor (name) VALUES ('Test Carpentry') RETURNING id`)).id;
    const call = (await one<{ id: number }>(c, `INSERT INTO message (project_id, channel, sender_kind, sender_vendor_id, body, logged_by_person_id)
        VALUES ($1, 'call_note', 'vendor', $2, 'Laminate arrives Tuesday.', $3) RETURNING id`, [s.projectId, vendor, s.supervisor])).id;
    await c.query('INSERT INTO message_mention (project_id, message_id, person_id) VALUES ($1, $2, $3)', [s.projectId, call, s.lead]);
    assert.deepEqual((await s.alerts(s.lead)).map((a) => a.title), ['Test Carpentry to you, on MSG-3']);
  });
});

test('a long message is refused, and deleting a message takes its alerts with it', async () => {
  await rolledBack(async (c) => {
    const s = await setup(c, 'MSG-4');
    await expectError(c, `INSERT INTO message (project_id, channel, sender_kind, sender_person_id, body) VALUES ($1, 'app', 'person', $2, $3)`,
      [s.projectId, s.lead, 'x'.repeat(4001)], /message_body_length/);
    const m = await s.write(s.lead, 'Wrong project, sorry.', s.task.id, [s.supervisor]);
    assert.equal((await s.alerts(s.supervisor)).length, 1);
    await c.query('DELETE FROM message WHERE id = $1', [m]);
    assert.equal((await s.alerts(s.supervisor)).length, 0);
    assert.equal((await s.alerts(s.designer)).length, 0);
  });
});
