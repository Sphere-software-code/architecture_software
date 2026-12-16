// To-dos done by saving data (migration 009). The rules live in the database: a to-do with `needs` ticks itself when
// a matching visit, drawing or issued revision is saved, and can't be ticked by hand without one. This file only says
// where each kind of data is entered, and links a to-do to data saved before it could tick. No HTML here: the page
// files and the API both use it.
import type pg from 'pg';

export interface TodoNeed {
  /** "a survey visit": used in sentences. */
  what: string;
  /** The button that takes you to where it is entered. */
  button: string;
  /** Where, after /projects/:code/ ("#add" opens that page's add form). */
  path: string;
}

export const TODO_NEEDS: Record<string, TodoNeed> = {
  survey_visit:      { what: 'a survey visit',      button: 'Add the survey visit',      path: 'visits?purpose=survey#add' },
  measurement_visit: { what: 'a measurement visit', button: 'Add the measurement visit', path: 'visits?purpose=measurement#add' },
  snag_visit:        { what: 'a snag visit',        button: 'Add the snag visit',        path: 'visits?purpose=snag#add' },
  handover_visit:    { what: 'a handover visit',    button: 'Add the handover visit',    path: 'visits?purpose=handover#add' },
  drawing:           { what: 'a drawing',           button: 'Add the drawings',          path: 'drawings#add' },
  issued_drawing:    { what: 'a drawing issued for construction', button: 'Issue a drawing for construction', path: 'drawings' },
};

/**
 * Columns to add to a query over task_todo aliased `td`:
 * needs, data_label ("the survey visit of 14 Dec", once ticked with it) and data_found (while open: the latest data
 * on the project that would do it, as { site_visit_id | drawing_revision_id, label }, or null).
 */
export const TODO_DATA_COLUMNS = `td.needs, todo_data_label(td.site_visit_id, td.drawing_revision_id) AS data_label,
  CASE WHEN td.needs IS NOT NULL AND td.done_at IS NULL THEN todo_data_found(td.project_id, td.needs) END AS data_found`;

/**
 * Tick an open to-do with data already saved: a site_visit_id or a drawing_revision_id (one of them).
 * Returns the sentence for the person ("Ticked with the survey visit of 14 Dec."), null when the to-do is gone or
 * already ticked. A wrong kind of data, or a task that can't start yet, comes back as the database's error.
 */
export async function linkTodo(db: pg.Pool | pg.PoolClient, taskId: number | string, todoId: number | string,
  data: { site_visit_id?: string | number | null; drawing_revision_id?: string | number | null }): Promise<string | null> {
  const visit = data.site_visit_id ? Number(data.site_visit_id) : null;
  const revision = data.drawing_revision_id ? Number(data.drawing_revision_id) : null;
  if (!visit === !revision) throw new Error('Select the site visit or drawing revision that completed this to-do.');
  const r = await db.query(`UPDATE task_todo SET done_at = now(), site_visit_id = $3, drawing_revision_id = $4
      WHERE id = $1 AND task_id = $2 AND done_at IS NULL AND needs IS NOT NULL
      RETURNING todo_data_label(site_visit_id, drawing_revision_id) AS label`, [todoId, taskId, visit, revision]);
  return r.rowCount ? `Ticked with ${r.rows[0].label}.` : null;
}

/** After saving data: the to-dos it ticked, as "#2 Measure every room…" lines for the message shown next. */
export async function todosTickedBy(db: pg.Pool | pg.PoolClient, data: { site_visit_id?: number; drawing_revision_id?: number }): Promise<string[]> {
  const r = await db.query(`SELECT t.task_no, td.text FROM task_todo td JOIN task t ON t.id = td.task_id
      WHERE ($1::bigint IS NOT NULL AND td.site_visit_id = $1) OR ($2::bigint IS NOT NULL AND td.drawing_revision_id = $2)
      ORDER BY t.task_no, td.sort_order`, [data.site_visit_id ?? null, data.drawing_revision_id ?? null]);
  return r.rows.map((x) => `#${x.task_no} ${x.text}`);
}
