// Small lookups shared by the website's sections.
import type pg from 'pg';

export type Row = Record<string, any>;
export type Form = Record<string, string>;
export const str = (f: Form, k: string) => (f[k] ?? '').trim() || null;

/** Stage progress and counts shown on every project page (the header and the projects list). Needs alias p. */
export const PROJECT_EXTRAS = `
  (SELECT st.name FROM project_stage ps JOIN stage st ON st.id = ps.stage_id WHERE ps.project_id = p.id AND ps.status = 'in_progress' ORDER BY st.sort_order LIMIT 1) AS stage_now,
  (SELECT st.sort_order FROM project_stage ps JOIN stage st ON st.id = ps.stage_id WHERE ps.project_id = p.id AND ps.status = 'in_progress' ORDER BY st.sort_order LIMIT 1) AS stage_now_no,
  (SELECT count(*) FROM project_stage ps WHERE ps.project_id = p.id AND ps.status IN ('done','skipped')) AS stages_done,
  (SELECT count(*) FROM stage) AS stages_total,
  (SELECT string_agg(coalesce(ps.status, 'not_started'), ',' ORDER BY st.sort_order) FROM stage st
     LEFT JOIN project_stage ps ON ps.stage_id = st.id AND ps.project_id = p.id) AS stage_marks,
  (SELECT count(*) FROM task_board b WHERE b.project_id = p.id AND b.ready_to_start) AS ready_tasks,
  (SELECT count(*) FROM observation o WHERE o.project_id = p.id AND o.status IN ('open','in_progress')) AS open_problems`;

/** How many of each thing a project has: the numbers on its tabs (needs alias p). */
export const TAB_COUNTS = `
  (SELECT count(*) FROM project_member m WHERE m.project_id = p.id AND m.left_on IS NULL) AS n_team,
  (SELECT count(*) FROM site_visit v WHERE v.project_id = p.id) AS n_visits,
  (SELECT count(*) FROM space s WHERE s.project_id = p.id) AS n_rooms,
  (SELECT count(*) FROM task t WHERE t.project_id = p.id AND t.status <> 'cancelled') AS n_tasks,
  (SELECT count(DISTINCT tp.vendor_id) FROM task_participant tp JOIN task t ON t.id = tp.task_id WHERE t.project_id = p.id AND tp.vendor_id IS NOT NULL) AS n_vendors,
  (SELECT count(*) FROM drawing d WHERE d.project_id = p.id) AS n_drawings,
  (SELECT count(*) FROM approval a WHERE a.project_id = p.id AND a.status = 'pending') AS n_approvals`;

export async function findProject(pool: pg.Pool, code: string): Promise<Row | undefined> {
  const r = await pool.query(
    `SELECT p.*, c.name AS client_name, ${PROJECT_EXTRAS}, ${TAB_COUNTS} FROM project p LEFT JOIN client c ON c.id = p.client_id WHERE lower(p.code) = lower($1)`, [code]);
  return r.rows[0];
}

/** yyyy-mm-dd for <input type="date">, from a pg date (a local-midnight Date). */
export const isoDate = (d: Date | null | undefined) => (d ? d.toLocaleDateString('sv-SE') : '');

/** Runs fn in one transaction on its own connection. */
export async function tx<T>(pool: pg.Pool, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const out = await fn(c);
    await c.query('COMMIT');
    return out;
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  } finally {
    c.release();
  }
}
