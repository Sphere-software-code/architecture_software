// People, the vendor list, a project's Vendors tab and putting vendors on tasks (from web/people.ts and web/vendors.ts).
// The role check has already run (web/session.ts): /api/people is judged as /people, /api/vendors as /vendors, and
// /api/projects/:code/tasks/:no/vendors... as the project's vendors section.
// The database refuses a vendor on a task whose trade they are not set up for; its message comes through.
import type { Hono } from 'hono';
import type pg from 'pg';
import type { ApiDeps } from '../api.ts';
import { str } from '../data.ts';
import { dbMessage } from '../ui.ts';
import { allowed } from '../../scripts/lib/vocab.ts';
import { fail, formOf, notFound, vocabOf, withProject, type Form, type Row } from './lib.ts';

const DOES = ['design', 'supply', 'install', 'maintain'] as const;
/** A vendor's role on a task, in the confirmation ("… added to #12 as reviewer."). The stored values stay doer, checker, approver. */
const ROLE_AS: Record<string, string> = { doer: 'the responsible vendor', checker: 'reviewer', approver: 'approver' };

const VENDOR_MESSAGES: Record<string, string> = {
  vendor_trade_does_something: 'Select at least one of Design, Supply, Install or Maintain.',
  vendor_trade_pkey: 'This vendor already has that trade. Change its scope in the Trades table instead.',
  vendor_name_check: 'The vendor needs a name.',
  task_participant_vendor_uq: 'That vendor already has that role on this task.',
};
const vendorError = (e: unknown) => VENDOR_MESSAGES[(e as { constraint?: string }).constraint ?? ''] ?? dbMessage(e);

/** A ticked box: the old form sent '1' when ticked, nothing otherwise (JSON false arrives as 'false'). */
const ticked = (v: string | undefined) => !!v && v !== 'false' && v !== '0';
const flags = (f: Form) => DOES.map((d) => ticked(f[`does_${d}`]));

const personValues = (f: Form) => [str(f, 'full_name'), f.role || 'designer', str(f, 'email'), str(f, 'phone'), str(f, 'notes')];
const vendorValues = (f: Form) => [str(f, 'name'), f.vendor_type || 'company', str(f, 'contact_person'), str(f, 'phone'), str(f, 'whatsapp'),
  str(f, 'email'), str(f, 'city'), str(f, 'address'), str(f, 'gstin'), str(f, 'notes')];

const roles = async (pool: pg.Pool) => allowed(await vocabOf(pool), 'person.role');
const trades = async (pool: pg.Pool) => (await pool.query('SELECT id::int, code, name FROM trade ORDER BY name')).rows as { id: number; code: string; name: string }[];

const asPerson = (p: Row) => ({
  id: Number(p.id), full_name: p.full_name as string, role: p.role as string, email: p.email as string | null, phone: p.phone as string | null,
  notes: p.notes as string | null, is_active: !!p.is_active,
});

export function peopleVendorsApi(api: Hono, { pool }: ApiDeps): void {
  // ---------------------------------------------------------------- people: /people

  api.get('/people', async (c) => {
    const rows = (await pool.query(`
      SELECT p.*, (SELECT array_agg(pr.code ORDER BY pr.code) FROM project_member m JOIN project pr ON pr.id = m.project_id
                    WHERE m.person_id = p.id AND m.left_on IS NULL) AS projects,
             (SELECT count(*) FROM task t WHERE t.owner_person_id = p.id AND t.status NOT IN ('done','verified','cancelled'))::int AS open_tasks
        FROM person p ORDER BY p.is_active DESC, p.full_name`)).rows as Row[];
    return c.json({
      people: rows.map((r) => ({ ...asPerson(r), projects: (r.projects ?? []) as string[], open_tasks: Number(r.open_tasks) })),
      roles: await roles(pool),
    });
  });

  api.post('/people', async (c) => {
    const f = await formOf(c);
    try {
      await pool.query('INSERT INTO person (full_name, role, email, phone, notes) VALUES ($1,$2,$3,$4,$5)', personValues(f));
      return c.json({ ok: `${str(f, 'full_name')} added.` });
    } catch (e) {
      return fail(c, e);
    }
  });

  api.get('/people/:id{[0-9]+}', async (c) => {
    const p = (await pool.query('SELECT * FROM person WHERE id = $1', [c.req.param('id')])).rows[0] as Row | undefined;
    if (!p) return notFound(c, 'That person');
    return c.json({ person: asPerson(p), roles: await roles(pool) });
  });

  api.post('/people/:id{[0-9]+}', async (c) => {
    const f = await formOf(c);
    try {
      await pool.query('UPDATE person SET full_name=$1, role=$2, email=$3, phone=$4, notes=$5, is_active=$6 WHERE id=$7',
        [...personValues(f), f.is_active !== 'false', c.req.param('id')]);
      return c.json({ ok: 'Changes saved.' });
    } catch (e) {
      return fail(c, e);
    }
  });

  // ---------------------------------------------------------------- the vendor directory: /vendors

  api.get('/vendors', async (c) => {
    const only = c.req.query('trade') || null;
    const rows = (await pool.query(`
      SELECT v.*, (SELECT string_agg(t.name || ' (' || concat_ws(', ', CASE WHEN vt.does_design THEN 'design' END, CASE WHEN vt.does_supply THEN 'supply' END,
                     CASE WHEN vt.does_install THEN 'install' END, CASE WHEN vt.does_maintain THEN 'maintain' END) || ')', ' · ' ORDER BY t.name)
                     FROM vendor_trade vt JOIN trade t ON t.id = vt.trade_id WHERE vt.vendor_id = v.id) AS trades,
             (SELECT count(DISTINCT tp.task_id) FROM task_participant tp JOIN task k ON k.id = tp.task_id
               WHERE tp.vendor_id = v.id AND k.status NOT IN ('done','verified','cancelled'))::int AS open_tasks
        FROM vendor v
       WHERE $1::text IS NULL OR EXISTS (SELECT 1 FROM vendor_trade vt JOIN trade t ON t.id = vt.trade_id WHERE vt.vendor_id = v.id AND t.code = $1)
       ORDER BY v.is_active DESC, v.name`, [only])).rows as Row[];
    return c.json({
      vendors: rows.map((v) => ({
        id: Number(v.id), name: v.name as string, is_active: !!v.is_active, trades: v.trades as string | null, city: v.city as string | null,
        contact_person: v.contact_person as string | null, phone: v.phone as string | null, whatsapp: v.whatsapp as string | null, open_tasks: Number(v.open_tasks),
      })),
      trades: await trades(pool),
    });
  });

  // Add a vendor, with its first trade if one was picked (one transaction). Answers with its id, to open it.
  api.post('/vendors', async (c) => {
    const f = await formOf(c);
    const db = await pool.connect();
    try {
      await db.query('BEGIN');
      const id = Number((await db.query(`INSERT INTO vendor (name, vendor_type, contact_person, phone, whatsapp, email, city, address, gstin, notes)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`, vendorValues(f))).rows[0].id);
      if (f.trade_id) await db.query(`INSERT INTO vendor_trade (vendor_id, trade_id, does_design, does_supply, does_install, does_maintain)
        VALUES ($1,$2,$3,$4,$5,$6)`, [id, f.trade_id, ...flags(f)]);
      await db.query('COMMIT');
      return c.json({ ok: 'Vendor added.', id });
    } catch (e) {
      await db.query('ROLLBACK');
      return fail(c, `Vendor not added. ${vendorError(e)}`);
    } finally {
      db.release();
    }
  });

  api.get('/vendors/:id{[0-9]+}', async (c) => {
    const v = (await pool.query('SELECT * FROM vendor WHERE id = $1', [c.req.param('id')])).rows[0] as Row | undefined;
    if (!v) return notFound(c, 'That vendor');
    const vt = (await pool.query(`SELECT vt.*, t.name FROM vendor_trade vt JOIN trade t ON t.id = vt.trade_id WHERE vt.vendor_id = $1 ORDER BY t.name`, [v.id])).rows as Row[];
    const missing = (await trades(pool)).filter((t) => !vt.some((x) => Number(x.trade_id) === t.id));
    const tasks = (await pool.query(`
      SELECT p.code, k.task_no, k.name, k.status, tp.role, t.name AS trade FROM task_participant tp JOIN task k ON k.id = tp.task_id
        JOIN project p ON p.id = k.project_id LEFT JOIN trade t ON t.id = k.trade_id
       WHERE tp.vendor_id = $1 ORDER BY k.status IN ('done','verified','cancelled'), p.code, k.task_no`, [v.id])).rows as Row[];
    const keys = ['name', 'vendor_type', 'contact_person', 'phone', 'whatsapp', 'email', 'city', 'address', 'gstin', 'notes'] as const;
    return c.json({
      vendor: { id: Number(v.id), is_active: !!v.is_active, ...Object.fromEntries(keys.map((k) => [k, (v[k] ?? null) as string | null])) },
      trades: vt.map((x) => ({ trade_id: Number(x.trade_id), name: x.name as string, ...Object.fromEntries(DOES.map((d) => [`does_${d}`, !!x[`does_${d}`]])) })),
      missing: missing.map((t) => ({ id: t.id, name: t.name })),
      tasks: tasks.map((k) => ({ code: k.code as string, task_no: Number(k.task_no), name: k.name as string, status: k.status as string, role: k.role as string, trade: k.trade as string | null })),
    });
  });

  api.post('/vendors/:id{[0-9]+}', async (c) => {
    const f = await formOf(c);
    try {
      await pool.query(`UPDATE vendor SET name=$1, vendor_type=$2, contact_person=$3, phone=$4, whatsapp=$5, email=$6, city=$7, address=$8, gstin=$9, notes=$10,
        is_active=$11 WHERE id=$12`, [...vendorValues(f), f.is_active !== 'false', c.req.param('id')]);
      return c.json({ ok: 'Changes saved.' });
    } catch (e) {
      return fail(c, `Changes not saved. ${vendorError(e)}`);
    }
  });

  api.post('/vendors/:id{[0-9]+}/trades', async (c) => {
    const f = await formOf(c);
    try {
      await pool.query(`INSERT INTO vendor_trade (vendor_id, trade_id, does_design, does_supply, does_install, does_maintain) VALUES ($1,$2,$3,$4,$5,$6)`,
        [c.req.param('id'), f.trade_id || null, ...flags(f)]);
      return c.json({ ok: 'Trade added.' });
    } catch (e) {
      return fail(c, `Trade not added. ${vendorError(e)}`);
    }
  });

  api.post('/vendors/:id{[0-9]+}/trades/:trade{[0-9]+}', async (c) => {
    const { id, trade } = c.req.param();
    const f = await formOf(c);
    try {
      await pool.query(`UPDATE vendor_trade SET does_design=$3, does_supply=$4, does_install=$5, does_maintain=$6 WHERE vendor_id=$1 AND trade_id=$2`,
        [id, trade, ...flags(f)]);
      return c.json({ ok: 'Scope saved.' });
    } catch (e) {
      return fail(c, `Scope not saved. ${vendorError(e)}`);
    }
  });

  api.post('/vendors/:id{[0-9]+}/trades/:trade{[0-9]+}/remove', async (c) => {
    const { id, trade } = c.req.param();
    try {
      await pool.query('DELETE FROM vendor_trade WHERE vendor_id = $1 AND trade_id = $2', [id, trade]);
      return c.json({ ok: 'Trade removed.' });
    } catch (e) {
      return fail(c, `Trade not removed. ${vendorError(e)}`);
    }
  });

  // ---------------------------------------------------------------- on a project: /projects/:code/vendors and the task page

  api.get('/projects/:code/vendors', withProject(pool, async (c, p) => {
    const all = (await pool.query(`
      SELECT k.id, k.task_no, k.name, k.status, k.trade_id, t.name AS trade,
             (SELECT json_agg(json_build_object('id', tp.id, 'vendor_id', v.id, 'name', v.name, 'role', tp.role) ORDER BY tp.role, v.name)
                FROM task_participant tp JOIN vendor v ON v.id = tp.vendor_id WHERE tp.task_id = k.id) AS vendors
        FROM task k LEFT JOIN trade t ON t.id = k.trade_id
       WHERE k.project_id = $1 AND k.status <> 'cancelled' ORDER BY k.task_no`, [p.id])).rows as Row[];
    const vendors = (await pool.query(`
      SELECT v.id, v.name, v.city, coalesce(string_agg(vt.trade_id::text, ' '), '') AS trades
        FROM vendor v LEFT JOIN vendor_trade vt ON vt.vendor_id = v.id
       WHERE v.is_active GROUP BY v.id ORDER BY v.name`)).rows as Row[];
    return c.json({
      tasks: all.map((t) => ({
        task_no: Number(t.task_no), name: t.name as string, status: t.status as string, trade_id: t.trade_id == null ? null : Number(t.trade_id), trade: t.trade as string | null,
        vendors: t.vendors ? (t.vendors as Row[]).map((v) => ({ id: Number(v.id), vendor_id: Number(v.vendor_id), name: v.name as string, role: v.role as string })) : null,
      })),
      // Each active vendor with the ids of the trades they are set up for (the pop-up lists only those fitting the task).
      vendors: vendors.map((v) => ({ id: Number(v.id), name: v.name as string, city: v.city as string | null, trades: (v.trades as string).split(' ').filter(Boolean).map(Number) })),
    });
  }));

  // The tab's pop-up: a task and a vendor.
  api.post('/projects/:code/vendors', withProject(pool, async (c, p) => {
    const f = await formOf(c);
    if (!f.task_no || !f.vendor_id) return fail(c, 'Select a task and a vendor.');
    const role = f.role || 'doer';
    try {
      const r = await pool.query(`INSERT INTO task_participant (project_id, task_id, role, vendor_id)
        SELECT $1, id, $3, $4 FROM task WHERE project_id = $1 AND task_no = $2
        RETURNING (SELECT name FROM vendor WHERE id = $4) AS name`, [p.id, f.task_no, role, f.vendor_id]);
      if (!r.rowCount) return fail(c, `There is no task #${f.task_no} on this project.`);
      return c.json({ ok: `${r.rows[0].name} added to #${f.task_no} as ${ROLE_AS[role] ?? role}.` });
    } catch (e) {
      return fail(c, `Vendor not added. ${vendorError(e)}`);
    }
  }));

  // The task page: { vendor_id, role } (role defaults to 'doer').
  api.post('/projects/:code/tasks/:no{[0-9]+}/vendors', withProject(pool, async (c, p) => {
    const no = c.req.param('no')!;
    const f = await formOf(c);
    if (!f.vendor_id) return fail(c, 'Select a vendor.');
    try {
      const r = await pool.query(`INSERT INTO task_participant (project_id, task_id, role, vendor_id)
        SELECT $1, id, $3, $4 FROM task WHERE project_id = $1 AND task_no = $2
        RETURNING (SELECT name FROM vendor WHERE id = $4) AS name`, [p.id, no, f.role || 'doer', f.vendor_id]);
      if (!r.rowCount) return fail(c, `There is no task #${no} on this project.`);
      return c.json({ ok: `${r.rows[0].name ?? 'Vendor'} added to #${no}.` });
    } catch (e) {
      return fail(c, vendorError(e));
    }
  }));

  // Take a vendor off a task. :id is the task_participant row's id (the `id` in each task's vendors), not the vendor's.
  api.post('/projects/:code/tasks/:no{[0-9]+}/vendors/:id{[0-9]+}/remove', withProject(pool, async (c, p) => {
    const no = c.req.param('no')!;
    try {
      await pool.query(`DELETE FROM task_participant WHERE id = $1 AND vendor_id IS NOT NULL
                         AND task_id = (SELECT id FROM task WHERE project_id = $2 AND task_no = $3)`, [c.req.param('id'), p.id, no]);
      return c.json({ ok: `Vendor removed from #${no}.` });
    } catch (e) {
      return fail(c, e);
    }
  }));
}
