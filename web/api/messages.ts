// Messages between people on a project (migration 011): the Messages tab, and the conversation on each task page.
// A message is written by someone on the team, or logged by them when a client or vendor said it (a WhatsApp, an
// email, a call). The people it is for ("tell") get an alert on Today, and so does the owner of the task it is about;
// the database checks that everyone involved can see the project and writes the alerts.
import type { Hono } from 'hono';
import type pg from 'pg';
import type { ApiDeps } from '../api.ts';
import { current } from '../access.ts';
import { tx } from '../data.ts';
import { fail, jsonOf, notFound, withProject, type Row } from './lib.ts';

export const MESSAGE_CHANNELS: [string, string][] = [['whatsapp', 'WhatsApp'], ['call_note', 'a call'], ['email', 'an email']];
const FROM_KINDS = ['client', 'vendor', 'other'];

export type MessageOut = {
  id: number; body: string; sent_at: string; channel: string; from_kind: string; from: string; logged_by: string | null;
  task: { no: number; name: string } | null; tell: string[]; alerted: string[]; mine: boolean;
};

/** A project's messages, newest first; only the ones about one task when taskId is given. */
export async function listMessages(pool: pg.Pool, projectId: unknown, taskId: unknown = null): Promise<MessageOut[]> {
  const me = current()!.me.id;
  const rows = (await pool.query(`
    SELECT g.id::int, g.body, g.sent_at, g.channel, g.sender_kind, g.sender_person_id::int, g.logged_by_person_id::int,
           coalesce(pe.full_name, v.name, g.sender_name, 'Someone') AS from_name, lb.full_name AS logged_by, t.task_no, t.name AS task_name,
           coalesce((SELECT array_agg(mp.full_name ORDER BY mp.full_name) FROM message_mention mm JOIN person mp ON mp.id = mm.person_id
                      WHERE mm.message_id = g.id), '{}') AS tell,
           coalesce((SELECT array_agg(np.full_name ORDER BY np.full_name) FROM notification n JOIN person np ON np.id = n.person_id
                      WHERE n.message_id = g.id), '{}') AS alerted
      FROM message g LEFT JOIN person pe ON pe.id = g.sender_person_id LEFT JOIN vendor v ON v.id = g.sender_vendor_id
      LEFT JOIN person lb ON lb.id = g.logged_by_person_id LEFT JOIN task t ON t.id = g.task_id
     WHERE g.project_id = $1 AND ($2::bigint IS NULL OR g.task_id = $2)
     ORDER BY g.sent_at DESC, g.id DESC LIMIT 300`, [projectId, taskId])).rows as Row[];
  return rows.map((r) => ({
    id: r.id as number, body: r.body as string, sent_at: r.sent_at as string, channel: r.channel as string, from_kind: r.sender_kind as string,
    from: r.from_name as string, logged_by: (r.logged_by ?? null) as string | null,
    task: r.task_no == null ? null : { no: Number(r.task_no), name: r.task_name as string },
    tell: r.tell as string[], alerted: r.alerted as string[], mine: r.sender_person_id === me || r.logged_by_person_id === me,
  }));
}

/** Who a message can be for: the team first, then the owner and accounts (who see every project). Never yourself. */
export async function tellable(pool: pg.Pool, projectId: unknown): Promise<{ id: number; full_name: string; role: string; on_team: boolean }[]> {
  return (await pool.query(`
    SELECT pe.id::int, pe.full_name, coalesce(m.project_role, pe.role) AS role, m.person_id IS NOT NULL AS on_team FROM person pe
      LEFT JOIN project_member m ON m.person_id = pe.id AND m.project_id = $1 AND m.left_on IS NULL
     WHERE pe.is_active AND pe.id <> $2 AND (m.person_id IS NOT NULL OR pe.role IN ('principal', 'accounts'))
     ORDER BY m.person_id IS NULL, array_position(ARRAY['principal','project_lead','designer','site_supervisor','accounts'], coalesce(m.project_role, pe.role)),
              pe.full_name`, [projectId, current()!.me.id])).rows as { id: number; full_name: string; role: string; on_team: boolean }[];
}

/** "A", "A and B", "A, B and C". */
const listText = (names: string[]) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

export function messagesApi(api: Hono, { pool }: ApiDeps): void {
  api.get('/projects/:code/messages', withProject(pool, async (c, p) => {
    const [messages, tell, tasks, vendors] = await Promise.all([
      listMessages(pool, p.id),
      tellable(pool, p.id),
      pool.query(`SELECT task_no, name FROM task WHERE project_id = $1 AND status <> 'cancelled' ORDER BY task_no`, [p.id]),
      // Vendors on this project's tasks first, then the rest of the list.
      pool.query(`SELECT v.id::int, v.name, EXISTS (SELECT 1 FROM task_participant tp JOIN task t ON t.id = tp.task_id
                    WHERE tp.vendor_id = v.id AND t.project_id = $1) AS on_project FROM vendor v ORDER BY 3 DESC, v.name`, [p.id]),
    ]);
    return c.json({ messages, tell, tasks: tasks.rows, vendors: vendors.rows, client: (p.client_name ?? null) as string | null, channels: MESSAGE_CHANNELS });
  }));

  // { body, task_no?, tell?: person ids, from?: 'me' | 'client' | 'vendor' | 'other', channel?, sender_name?, vendor_id? }
  api.post('/projects/:code/messages', withProject(pool, async (c, p) => {
    const f = await jsonOf<Record<string, unknown>>(c);
    const me = current()!.me.id;
    const text = (k: string) => (typeof f[k] === 'string' || typeof f[k] === 'number' ? String(f[k]).trim() : '');
    const body = text('body');
    if (!body) return fail(c, 'Write the message first.');
    const from = text('from') || 'me';
    if (from !== 'me' && !FROM_KINDS.includes(from)) return fail(c, 'Say who said it.');
    const channel = from === 'me' ? 'app' : text('channel');
    if (from !== 'me' && !MESSAGE_CHANNELS.some(([k]) => k === channel)) return fail(c, 'Say how they said it: WhatsApp, a call or an email.');
    const senderName = from === 'client' || from === 'other' ? text('sender_name') : '';
    if ((from === 'client' || from === 'other') && !senderName) return fail(c, from === 'client' ? "Write the client's name." : 'Write who said it.');
    const vendorId = from === 'vendor' ? text('vendor_id') : '';
    if (from === 'vendor' && !/^\d+$/.test(vendorId)) return fail(c, 'Pick the vendor who said it.');
    const taskNo = text('task_no');
    if (taskNo && !/^\d+$/.test(taskNo)) return fail(c, 'Pick a task.');
    const tellRaw = Array.isArray(f.tell) ? f.tell : typeof f.tell === 'string' && f.tell ? f.tell.split(',') : [];
    const tell = [...new Set(tellRaw.map((x) => String(x).trim()).filter((x) => /^\d+$/.test(x)).map(Number))].filter((id) => id !== me);

    try {
      const out = await tx(pool, async (db) => {
        const task = taskNo ? (await db.query('SELECT id, task_no, name FROM task WHERE project_id = $1 AND task_no = $2', [p.id, taskNo])).rows[0] as Row | undefined : null;
        if (taskNo && !task) return { error: `There is no task #${taskNo} on this project.` };
        if (vendorId && !(await db.query('SELECT 1 FROM vendor WHERE id = $1', [vendorId])).rowCount) return { error: 'That vendor is not on the list.' };
        const id = (await db.query(`
          INSERT INTO message (project_id, channel, sender_kind, sender_person_id, sender_vendor_id, sender_name, body, task_id, logged_by_person_id)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
          [p.id, channel, from === 'me' ? 'person' : from, from === 'me' ? me : null, vendorId || null, senderName || null, body, task?.id ?? null,
            from === 'me' ? null : me])).rows[0].id;
        for (const person of tell) await db.query('INSERT INTO message_mention (project_id, message_id, person_id) VALUES ($1, $2, $3)', [p.id, id, person]);
        const alerted = (await db.query(`SELECT pe.full_name FROM notification n JOIN person pe ON pe.id = n.person_id WHERE n.message_id = $1 ORDER BY pe.full_name`,
          [id])).rows.map((r) => r.full_name as string);
        return { ok: `${from === 'me' ? 'Sent' : 'Logged'}${task ? ` on #${task.task_no} ${task.name}` : ''}. ${alerted.length ? `${listText(alerted)} ${alerted.length > 1 ? 'get' : 'gets'} an alert.` : 'Nobody was alerted: pick people under "Tell" to alert them.'}` };
      });
      return 'error' in out ? fail(c, out.error!) : c.json(out);
    } catch (e) {
      return fail(c, e);
    }
  }));

  // Your own messages only (written or logged by you); their alerts go with them.
  api.post('/projects/:code/messages/:id{[0-9]+}/delete', withProject(pool, async (c, p) => {
    const me = current()!.me.id;
    const m = (await pool.query('SELECT sender_person_id, logged_by_person_id FROM message WHERE project_id = $1 AND id = $2', [p.id, c.req.param('id')])).rows[0] as Row | undefined;
    if (!m) return notFound(c, 'That message');
    if (Number(m.sender_person_id) !== me && Number(m.logged_by_person_id) !== me) return fail(c, 'You can delete only your own messages.', 409);
    try {
      await pool.query('DELETE FROM message WHERE project_id = $1 AND id = $2', [p.id, c.req.param('id')]);
      return c.json({ ok: 'Message deleted, with its alerts.' });
    } catch (e) {
      return fail(c, e);
    }
  }));
}
