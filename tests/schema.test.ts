import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { pool, rolledBack, expectError, one, makeProject } from './helpers.ts';

after(() => pool.end());

test('reference lists are seeded', async () => {
  await rolledBack(async (c) => {
    assert.equal((await one<{ n: number }>(c, 'SELECT count(*)::int AS n FROM stage')).n, 10);
    assert.equal((await one<{ n: number }>(c, 'SELECT count(*)::int AS n FROM trade')).n, 15);
  });
});

test('space area is generated from mm (14\'6" x 12\' = 174 sq ft)', async () => {
  await rolledBack(async (c) => {
    const p = await makeProject(c, 'T-AREA');
    const s = await one<{ area_sqft: string }>(c,
      `INSERT INTO space (project_id, name, length_mm, width_mm) VALUES ($1, 'Living', 4420, 3658) RETURNING area_sqft`, [p]);
    assert.equal(Number(s.area_sqft), 174.03);
  });
});

test('BOQ amount = qty x rate', async () => {
  await rolledBack(async (c) => {
    const p = await makeProject(c, 'T-BOQ');
    const r = await one<{ amount: string }>(c,
      `INSERT INTO boq_item (project_id, line_no, trade_id, description, unit, qty, rate)
       SELECT $1, 1, id, 'Wiring points', 'point', 42, 650 FROM trade WHERE code = 'electrical' RETURNING amount`, [p]);
    assert.equal(Number(r.amount), 27300);
  });
});

test('a measurement cannot point at another project\'s room', async () => {
  await rolledBack(async (c) => {
    const a = await makeProject(c, 'T-A');
    const b = await makeProject(c, 'T-B');
    const roomInB = (await one<{ id: number }>(c, `INSERT INTO space (project_id, name) VALUES ($1, 'Kitchen') RETURNING id`, [b])).id;
    const visitInA = (await one<{ id: number }>(c, `INSERT INTO site_visit (project_id, visit_date) VALUES ($1, current_date) RETURNING id`, [a])).id;
    await expectError(c,
      `INSERT INTO measurement (project_id, site_visit_id, space_id, element_type, dimension, value_mm, raw_text, source)
       VALUES ($1, $2, $3, 'wall', 'length', 3000, '10''', 'tape')`,
      [a, visitInA, roomInB], /foreign key/);
  });
});

test('a task owner must be a member of that project', async () => {
  await rolledBack(async (c) => {
    const p = await makeProject(c, 'T-OWN');
    const who = (await one<{ id: number }>(c, `INSERT INTO person (full_name, role) VALUES ('Test Person', 'designer') RETURNING id`)).id;
    await expectError(c, `INSERT INTO task (project_id, task_no, name, owner_person_id) VALUES ($1, 1, 'X', $2)`, [p, who], /project_member/);
    await c.query(`INSERT INTO project_member (project_id, person_id, project_role) VALUES ($1, $2, 'designer')`, [p, who]);
    await c.query(`INSERT INTO task (project_id, task_no, name, owner_person_id) VALUES ($1, 1, 'X', $2)`, [p, who]);
  });
});

test('a vendor_trade row must say what the vendor does', async () => {
  await rolledBack(async (c) => {
    const v = (await one<{ id: number }>(c, `INSERT INTO vendor (name) VALUES ('Test Vendor') RETURNING id`)).id;
    await expectError(c, `INSERT INTO vendor_trade (vendor_id, trade_id) SELECT $1, id FROM trade WHERE code = 'plumbing'`,
      [v], /vendor_trade_does_something/);
  });
});
