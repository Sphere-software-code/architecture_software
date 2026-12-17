// Approvals (migration 014): ask the client or a team member to sign off on a task (the client sign-off steps) or a
// drawing revision, then record the answer. The database keeps the rules: an answer is final (ask again for a new
// round), a sign-off step is completed only once its newest approval is approved, a revision follows its approval, and
// the approver and whoever asked are notified. The role gate (web/session.ts) judges these addresses as the Approvals
// section: the owner, project leads and designers change them; accounts and site supervisors only look.
import type { Hono } from 'hono';
import type { ApiDeps } from '../api.ts';
import { current } from '../access.ts';
import { str } from '../data.ts';
import { fail, formOf, notFound, withProject, type Row } from './lib.ts';

const ANSWERS: Record<string, string> = { approved: 'approved', changes_requested: 'sent back with changes requested', rejected: 'rejected' };
const words = (s: string | null | undefined) => (s ?? '').replaceAll('_', ' ').replace(/^./, (ch) => ch.toUpperCase());

/** Today in India, as the date pickers send it. */
const todayIST = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Kolkata' });
/** SQL for a picked day as a moment: today (or blank) = now; an earlier day = noon that day in India. */
const momentSql = (n: number) => `CASE WHEN $${n}::date IS NULL OR $${n}::date >= (now() AT TIME ZONE 'Asia/Kolkata')::date THEN now()
  ELSE ($${n}::date + time '12:00') AT TIME ZONE 'Asia/Kolkata' END`;
/** A picked day: null when blank; a reason when it can't be used. */
function dayOf(v: string | null, what: string): { day: string | null } | { error: string } {
  if (!v) return { day: null };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return { error: `The "${what}" date is not valid.` };
  if (v > todayIST()) return { error: `The "${what}" date can't be in the future.` };
  return { day: v };
}

/** One approval as the screens show it. Needs $1 = project id. */
const APPROVAL_SELECT = `
  SELECT a.id::int, a.title, a.status, a.notes, a.decision_note, a.requested_at, a.decided_at, a.approver_kind,
         CASE WHEN a.approver_kind = 'client' THEN coalesce(c.name, 'The client') ELSE ap.full_name END AS approver,
         rq.full_name AS asked_by, dc.full_name AS answered_by,
         t.task_no::int, t.name AS task_name, t.status AS task_status,
         d.id::int AS drawing_id, d.number AS drawing_number, d.title AS drawing_title, r.revision_code, r.status AS revision_status
    FROM approval a JOIN project p ON p.id = a.project_id LEFT JOIN client c ON c.id = p.client_id
    LEFT JOIN person ap ON ap.id = a.approver_person_id LEFT JOIN person rq ON rq.id = a.requested_by_person_id
    LEFT JOIN person dc ON dc.id = a.decided_by_person_id
    LEFT JOIN task t ON t.id = a.task_id
    LEFT JOIN drawing_revision r ON r.id = a.drawing_revision_id LEFT JOIN drawing d ON d.id = r.drawing_id`;

export function approvalsApi(api: Hono, { pool }: ApiDeps): void {
  const P = '/projects/:code';

  /** Who may be named as approver: the client, then studio members who can answer in the app (the project's owner,
   * leads and designers, and every owner). [value, text] pairs, as the form's choices. */
  async function approvers(p: Row): Promise<[string, string][]> {
    const people = await pool.query(`
      SELECT pe.id::int, pe.full_name, coalesce(m.project_role, pe.role) AS role FROM person pe
        LEFT JOIN project_member m ON m.person_id = pe.id AND m.project_id = $1 AND m.left_on IS NULL
       WHERE pe.is_active AND ((m.person_id IS NOT NULL AND m.project_role IN ('principal', 'project_lead', 'designer')) OR pe.role = 'principal')
       ORDER BY array_position(ARRAY['principal', 'project_lead', 'designer'], coalesce(m.project_role, pe.role)), pe.full_name`, [p.id]);
    const client = p.client_name ? `The client (${p.client_name})` : 'The client';
    const roleText: Record<string, string> = { principal: 'Owner', project_lead: 'Project lead', designer: 'Designer' };
    return [['client', client], ...people.rows.map((r) => [String(r.id), `${r.full_name} (${roleText[r.role] ?? words(r.role)})`] as [string, string])];
  }

  // ------------------------------------------------------------ the list

  api.get(`${P}/approvals`, withProject(pool, async (c, p) => {
    const edit = current()!.access.approvals === 'edit';
    const [rows, unasked] = await Promise.all([
      pool.query(`${APPROVAL_SELECT} WHERE a.project_id = $1
        ORDER BY a.status <> 'pending', CASE WHEN a.status = 'pending' THEN a.requested_at END, coalesce(a.decided_at, a.requested_at) DESC, a.id DESC`, [p.id]),
      // Sign-off steps (and other tasks held by an approval) with nothing waiting for an answer: they need an ask.
      pool.query(`SELECT t.task_no::int, t.name, t.status, task_approval_problem(t.id) AS why FROM task t
                   WHERE t.project_id = $1 AND t.status NOT IN ('done', 'verified', 'cancelled') AND task_approval_problem(t.id) IS NOT NULL
                     AND NOT EXISTS (SELECT 1 FROM approval a WHERE a.task_id = t.id AND a.status = 'pending')
                   ORDER BY t.task_no`, [p.id]),
    ]);
    let form = null;
    if (edit) {
      const [tasks, revisions, who] = await Promise.all([
        pool.query(`SELECT t.task_no::int, t.name, coalesce(tt.needs_approval, false) AS signoff FROM task t LEFT JOIN task_template tt ON tt.id = t.task_template_id
                     WHERE t.project_id = $1 AND t.status NOT IN ('done', 'verified', 'cancelled') ORDER BY NOT coalesce(tt.needs_approval, false), t.task_no`, [p.id]),
        pool.query(`SELECT r.id::int, d.number, d.title, r.revision_code, r.status FROM drawing_revision r JOIN drawing d ON d.id = r.drawing_id
                     WHERE r.project_id = $1 AND r.status <> 'superseded' ORDER BY d.number, r.created_at DESC, r.id DESC`, [p.id]),
        approvers(p),
      ]);
      form = {
        tasks: tasks.rows.map((t) => [`task:${t.task_no}`, `#${t.task_no} ${t.name}${t.signoff ? ' (sign-off step)' : ''}`] as [string, string]),
        revisions: revisions.rows.map((r) => [`rev:${r.id}`, `${r.number} ${r.revision_code} · ${r.title} (${words(r.status)})`] as [string, string]),
        approvers: who,
        today: todayIST(),
      };
    }
    return c.json({ approvals: rows.rows, unasked: unasked.rows, form });
  }));

  // ------------------------------------------------------------ ask: { for: 'task:4' | 'rev:12' | '', approver: 'client' | person id, title, asked_on, notes }

  api.post(`${P}/approvals`, withProject(pool, async (c, p) => {
    const f = await formOf(c);
    const target = str(f, 'for') ?? '';
    const asked = dayOf(str(f, 'asked_on'), 'Asked on');
    if ('error' in asked) return fail(c, asked.error);
    let taskId: number | null = null;
    let revisionId: number | null = null;
    let title = str(f, 'title');
    const m = /^(task|rev):(\d+)$/.exec(target);
    if (target && !m) return fail(c, 'Choose what the approval is for from the list.');
    if (m?.[1] === 'task') {
      const t = (await pool.query('SELECT id, name FROM task WHERE project_id = $1 AND task_no = $2', [p.id, m[2]])).rows[0];
      if (!t) return notFound(c, 'That task');
      taskId = Number(t.id);
      title ??= t.name;
    } else if (m?.[1] === 'rev') {
      const r = (await pool.query(`SELECT r.id, d.number, d.title, r.revision_code FROM drawing_revision r JOIN drawing d ON d.id = r.drawing_id
                                    WHERE r.project_id = $1 AND r.id = $2`, [p.id, m[2]])).rows[0];
      if (!r) return notFound(c, 'That drawing revision');
      revisionId = Number(r.id);
      title ??= `${r.number} ${r.revision_code} ${r.title}`;
    }
    if (!title) return fail(c, 'Enter a title, or choose a task or drawing it is for.');
    const approver = str(f, 'approver') ?? 'client';
    let personId: number | null = null;
    if (approver !== 'client') {
      if (!(await approvers(p)).some(([v]) => v === approver)) return fail(c, 'Choose the approver from the list.');
      personId = Number(approver);
    }
    try {
      const r = await pool.query(`INSERT INTO approval (project_id, title, task_id, drawing_revision_id, approver_kind, approver_person_id, requested_at, notes)
        VALUES ($1, $2, $3, $4, $5, $6, ${momentSql(7)}, $8) RETURNING id`,
        [p.id, title, taskId, revisionId, personId ? 'person' : 'client', personId, asked.day, str(f, 'notes')]);
      const told = personId && personId !== current()!.me.id ? ' They have been notified.' : '';
      return c.json({ ok: `Approval asked for: ${title}.${told}`, id: Number(r.rows[0].id) });
    } catch (e) { return fail(c, e); }
  }));

  // ------------------------------------------------------------ answer: { status: approved | changes_requested | rejected, answered_on, note }

  api.post(`${P}/approvals/:id{[0-9]+}/answer`, withProject(pool, async (c, p) => {
    const f = await formOf(c);
    const status = str(f, 'status') ?? '';
    if (!ANSWERS[status]) return fail(c, 'Choose the answer: approved, changes requested or rejected.');
    const on = dayOf(str(f, 'answered_on'), 'Answered on');
    if ('error' in on) return fail(c, on.error);
    try {
      const r = await pool.query(`UPDATE approval SET status = $3, decided_at = ${momentSql(4)}, decision_note = $5
          WHERE project_id = $1 AND id = $2 RETURNING title, task_id`, [p.id, c.req.param('id'), status, on.day, str(f, 'note')]);
      const a = r.rows[0];
      if (!a) return notFound(c, 'That approval');
      let more = '';
      if (status === 'approved' && a.task_id) {
        const t = (await pool.query(`SELECT task_no, name, status, (SELECT count(*) FROM task_todo WHERE task_id = t.id AND done_at IS NULL)::int AS open
                                       FROM task t WHERE id = $1`, [a.task_id])).rows[0];
        more = t.status === 'done' ? ` Task #${t.task_no} ${t.name} is now completed.`
          : t.open ? ` Tick the ${t.open} remaining to-do${t.open === 1 ? '' : 's'} on #${t.task_no} to complete it.` : '';
      } else if (status !== 'approved') more = ' To try again, ask for approval again once the changes are made.';
      return c.json({ ok: `Recorded: ${a.title} was ${ANSWERS[status]}.${more}` });
    } catch (e) { return fail(c, e); }
  }));

  // ------------------------------------------------------------ withdraw (no longer needed): { note }

  api.post(`${P}/approvals/:id{[0-9]+}/withdraw`, withProject(pool, async (c, p) => {
    const f = await formOf(c);
    try {
      const r = await pool.query(`UPDATE approval SET status = 'withdrawn', decided_at = now(), decision_note = $3
          WHERE project_id = $1 AND id = $2 RETURNING title`, [p.id, c.req.param('id'), str(f, 'note')]);
      if (!r.rows[0]) return notFound(c, 'That approval');
      return c.json({ ok: `Withdrawn: ${r.rows[0].title}. It no longer counts.` });
    } catch (e) { return fail(c, e); }
  }));
}

export { APPROVAL_SELECT };
