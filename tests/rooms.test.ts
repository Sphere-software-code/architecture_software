// A room is a real room (migration 012): something that covers the whole project has no room (space_id null),
// never a stand-in room called "Whole project". Every test runs in a transaction that is rolled back.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { pool, rolledBack, expectError, one, makeProject } from './helpers.ts';

after(() => pool.end());

test('a stand-in room such as "Whole project" is refused; real rooms are fine', async () => {
  await rolledBack(async (c) => {
    const p = await makeProject(c, 'ROOM-1');
    for (const name of ['Whole project', '  whole site ', 'The entire house', 'All rooms', 'N/A', '-']) {
      await expectError(c, 'INSERT INTO space (project_id, name) VALUES ($1, $2)', [p, name], /space_name_is_a_room/);
    }
    for (const name of ['Kitchen', 'Master bedroom', 'Bathroom 2', 'Whole-house store room']) {
      await c.query('INSERT INTO space (project_id, name) VALUES ($1, $2)', [p, name]);
    }
    const kitchen = (await one<{ id: number }>(c, `SELECT id FROM space WHERE project_id = $1 AND name = 'Kitchen'`, [p])).id;
    await expectError(c, `UPDATE space SET name = 'Whole project' WHERE id = $1`, [kitchen], /space_name_is_a_room/);
  });
});

test('tasks made from the template have no room', async () => {
  await rolledBack(async (c) => {
    const p = await makeProject(c, 'ROOM-2');
    await c.query(`SELECT create_tasks_from_templates($1, 'residential_interior_full')`, [p]);
    const r = await one<{ total: number; with_room: number }>(c,
      'SELECT count(*)::int AS total, count(space_id)::int AS with_room FROM task WHERE project_id = $1', [p]);
    assert.deepEqual(r, { total: 31, with_room: 0 });
  });
});
