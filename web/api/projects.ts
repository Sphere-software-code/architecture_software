// Projects: the list (with the numbers on each card), adding one, the header every project page shows, and the
// one-click status change in that header. Editing a project's details is in project-basics.ts.
import type { Hono } from 'hono';
import type { ApiDeps } from '../api.ts';
import { current, type Access } from '../access.ts';
import { PROJECT_EXTRAS, str } from '../data.ts';
import { PROJECT_STATUSES, projectStatusText } from '../shared.ts';
import type pg from 'pg';
import { allowed } from '../../scripts/lib/vocab.ts';
import { fail, formOf, vocabOf, withProject, type Form, type Row } from './lib.ts';

/** Writes the form into project (insert when id is null). Returns the project code.  */
export async function saveProject(pool: pg.Pool, f: Form, id: number | null): Promise<string> {
  const code = str(f, 'code');
  const name = str(f, 'name');
  if (!code || !name) throw new Error('Code and project name are required.');
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    let clientId: number | null = f.client_id ? Number(f.client_id) : null;
    const newClient = str(f, 'new_client');
    if (newClient) clientId = (await c.query('INSERT INTO client (name) VALUES ($1) RETURNING id', [newClient])).rows[0].id;
    const values = [code, name, clientId, f.project_type || 'residential', f.status || 'active', str(f, 'city'), str(f, 'site_address'),
      str(f, 'carpet_area_sqft'), str(f, 'budget_amount'), str(f, 'start_date'), str(f, 'target_handover_date'), str(f, 'notes')];
    if (id == null) {
      await c.query(`INSERT INTO project (code, name, client_id, project_type, status, city, site_address, carpet_area_sqft, budget_amount,
                       start_date, target_handover_date, notes) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`, values);
    } else {
      await c.query(`UPDATE project SET code=$1, name=$2, client_id=$3, project_type=$4, status=$5, city=$6, site_address=$7,
                       carpet_area_sqft=$8, budget_amount=$9, start_date=$10, target_handover_date=$11, notes=$12 WHERE id=$13`, [...values, id]);
    }
    await c.query('COMMIT');
    return code;
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  } finally {
    c.release();
  }
}

/** What the header of every project page needs, as numbers and plain dates. The budget only for roles that see money. */
export function projectHead(p: Row, a: Access) {
  const n = (k: string) => Number(p[k] ?? 0);
  return {
    id: Number(p.id), code: p.code as string, name: p.name as string, status: p.status as string, project_type: p.project_type as string | null,
    client_id: p.client_id == null ? null : Number(p.client_id), client_name: (p.client_name ?? null) as string | null,
    city: p.city as string | null, site_address: p.site_address as string | null,
    carpet_area_sqft: p.carpet_area_sqft == null ? null : Number(p.carpet_area_sqft),
    budget_amount: a.money && p.budget_amount != null ? Number(p.budget_amount) : null,
    start_date: p.start_date as string | null, target_handover_date: p.target_handover_date as string | null, notes: p.notes as string | null,
    stage_marks: (p.stage_marks ?? '') as string, stage_now: (p.stage_now ?? null) as string | null,
    stage_now_no: p.stage_now_no == null ? null : Number(p.stage_now_no), stages_done: n('stages_done'), stages_total: n('stages_total'),
    ready_tasks: n('ready_tasks'), open_problems: n('open_problems'),
    counts: { team: n('n_team'), visits: n('n_visits'), rooms: n('n_rooms'), tasks: n('n_tasks'), vendors: n('n_vendors'), drawings: n('n_drawings'), messages: n('n_messages') },
  };
}
export type ProjectHead = ReturnType<typeof projectHead>;

export function projectsApi(api: Hono, { pool }: ApiDeps): void {
  api.get('/projects', async (c) => {
    const ctx = current()!;
    const rows = (await pool.query(`
      SELECT p.code, p.name, p.status, p.project_type, p.city, p.target_handover_date, c.name AS client, ${PROJECT_EXTRAS},
             (SELECT count(*) FROM task t WHERE t.project_id = p.id AND t.status IN ('done','verified'))::int AS done,
             (SELECT count(*) FROM task t WHERE t.project_id = p.id AND t.status NOT IN ('done','verified','cancelled'))::int AS pending,
             (SELECT count(*) FROM task t WHERE t.project_id = p.id AND t.status NOT IN ('done','verified','cancelled') AND t.planned_end < current_date)::int AS late
        FROM project p LEFT JOIN client c ON c.id = p.client_id
       WHERE $1::bigint[] IS NULL OR p.id = ANY($1) ORDER BY p.id DESC`, [ctx.projectIds])).rows;
    const projects = rows.map((r) => ({
      code: r.code, name: r.name, status: r.status, project_type: r.project_type, city: r.city, client: r.client,
      target_handover_date: r.target_handover_date, stage_marks: r.stage_marks ?? '', stage_now: r.stage_now,
      stage_now_no: r.stage_now_no == null ? null : Number(r.stage_now_no), stages_done: Number(r.stages_done), stages_total: Number(r.stages_total),
      done: r.done, pending: r.pending, late: r.late, open_problems: Number(r.open_problems),
    }));
    const create = ctx.access.createProject;
    const vc = create ? await vocabOf(pool) : null;
    return c.json({
      projects, allProjects: ctx.access.allProjects, canCreate: create,
      form: vc ? {
        clients: (await pool.query('SELECT id::int, name FROM client ORDER BY name')).rows as { id: number; name: string }[],
        types: allowed(vc, 'project.project_type'), statuses: allowed(vc, 'project.status'),
      } : null,
    });
  });

  // Add a project (owner only: the role check in session.ts). Answers with its code, to open it.
  api.post('/projects', async (c) => {
    try {
      return c.json({ code: await saveProject(pool, await formOf(c), null) }, 201);
    } catch (e) {
      return fail(c, e);
    }
  });

  // The header every project page shows.
  api.get('/projects/:code', withProject(pool, (c, p) => c.json(projectHead(p, current()!.access))));

  // The status menu in the header (owner and project leads: session.ts treats edit/... as the project's details).
  api.post('/projects/:code/edit/status', withProject(pool, async (c, p) => {
    const status = String((await formOf(c)).status ?? '');
    if (!PROJECT_STATUSES.some(([k]) => k === status)) return fail(c, 'That is not a status a project can have.');
    try {
      if (status !== p.status) await pool.query('UPDATE project SET status = $1 WHERE id = $2', [status, p.id]);
      return c.json({ ok: `Status changed to ${projectStatusText(status)}.` });
    } catch (e) {
      return fail(c, e);
    }
  }));
}
