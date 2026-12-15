// Section 6: vendors and who works on which task. The vendor directory (with the trades each vendor is set up
// for, and whether they design, supply, install or maintain), and putting vendors on a project's tasks.
// The database refuses a vendor on a task whose trade they are not set up for.
import { Hono, type Context } from 'hono';
import { html } from 'hono/html';
import type pg from 'pg';
import { type Form, type Row, findProject, str } from './data.ts';
import { dbMessage, errorBox, input, okBox, page, select, textarea, type Html, projectBar } from './ui.ts';

const DOES = ['design', 'supply', 'install', 'maintain'] as const;
const doesText = (r: Row) => DOES.filter((d) => r[`does_${d}`]).join(', ');
const say = (url: string, kind: 'ok' | 'err', msg: string) => `${url}${url.includes('?') ? '&' : '?'}${kind}=${encodeURIComponent(msg)}`;
const ROLE_TEXT: Record<string, string> = { doer: 'does it', checker: 'checks it', approver: 'approves it' };

/** Vendor choices for a task: those set up for its trade first, the rest after (the database will refuse them). */
export async function vendorOptions(pool: pg.Pool, tradeId: number | null): Promise<Html> {
  const rows = (await pool.query(`
    SELECT v.id, v.name, v.city, vt.trade_id IS NOT NULL AS fits, vt.does_design, vt.does_supply, vt.does_install, vt.does_maintain
      FROM vendor v LEFT JOIN vendor_trade vt ON vt.vendor_id = v.id AND vt.trade_id = $1
     WHERE v.is_active ORDER BY v.name`, [tradeId])).rows as Row[];
  if (!rows.length) return html`<option value="">(no vendors yet)</option>`;
  const opt = (v: Row) => html`<option value="${v.id}">${v.name}${v.city ? ` (${v.city})` : ''}${v.fits && tradeId ? `: ${doesText(v)}` : ''}</option>`;
  if (tradeId == null) return html`<optgroup label="Any vendor (this task has no trade)">${rows.map(opt)}</optgroup>`;
  const fits = rows.filter((v) => v.fits);
  const rest = rows.filter((v) => !v.fits);
  return html`${fits.length ? html`<optgroup label="Set up for this trade">${fits.map(opt)}</optgroup>` : ''}
${rest.length ? html`<optgroup label="Not set up for this trade (the database will refuse)">${rest.map(opt)}</optgroup>` : ''}`;
}

const VENDOR_MESSAGES: Record<string, string> = {
  vendor_trade_does_something: 'Tick at least one of design, supply, install or maintain.',
  vendor_trade_pkey: 'This vendor already has that trade: change its ticks in the table instead.',
  vendor_name_check: 'The vendor needs a name.',
  task_participant_vendor_uq: 'That vendor already has that role on this task.',
};
const vendorError = (e: unknown) => VENDOR_MESSAGES[(e as { constraint?: string }).constraint ?? ''] ?? dbMessage(e);

// ---------------------------------------------------------------- the directory: /vendors

export function vendorRoutes(pool: pg.Pool): Hono {
  const app = new Hono();
  const trades = async () => (await pool.query('SELECT id, code, name FROM trade ORDER BY name')).rows as Row[];

  function vendorFields(f: Form, withActive: boolean): Html {
    return html`
${input('name', 'Name', f.name, { required: true, placeholder: 'Sharma Electricals' })}
${select('vendor_type', 'Company or individual', ['company', 'individual'], f.vendor_type ?? 'company')}
${input('contact_person', 'Contact person', f.contact_person)}${input('phone', 'Phone', f.phone)}${input('whatsapp', 'WhatsApp', f.whatsapp)}
${input('email', 'Email', f.email, { type: 'email' })}${input('city', 'City', f.city)}${input('address', 'Address', f.address)}${input('gstin', 'GSTIN', f.gstin)}
${withActive ? select('is_active', 'Still working with them?', [['true', 'yes, active'], ['false', 'no, inactive']], f.is_active ?? 'true') : ''}
${textarea('notes', 'Notes', f.notes)}`;
  }
  const vendorValues = (f: Form) => [str(f, 'name'), f.vendor_type || 'company', str(f, 'contact_person'), str(f, 'phone'), str(f, 'whatsapp'),
    str(f, 'email'), str(f, 'city'), str(f, 'address'), str(f, 'gstin'), str(f, 'notes')];
  const doesBoxes = (f: Form = {}) => html`<div style="display:flex;gap:12px;flex-wrap:wrap">${DOES.map((d) =>
    html`<label style="flex-direction:row;align-items:center;gap:4px"><input type="checkbox" name="does_${d}" value="1" style="width:auto" ${f[`does_${d}`] ? 'checked' : ''}>${d}</label>`)}</div>`;
  const flags = (f: Form) => DOES.map((d) => Boolean(f[`does_${d}`]));

  app.get('/', async (c) => {
    const tr = await trades();
    const only = c.req.query('trade');
    const rows = (await pool.query(`
      SELECT v.*, (SELECT string_agg(t.name || ' (' || concat_ws(', ', CASE WHEN vt.does_design THEN 'design' END, CASE WHEN vt.does_supply THEN 'supply' END,
                     CASE WHEN vt.does_install THEN 'install' END, CASE WHEN vt.does_maintain THEN 'maintain' END) || ')', ' · ' ORDER BY t.name)
                     FROM vendor_trade vt JOIN trade t ON t.id = vt.trade_id WHERE vt.vendor_id = v.id) AS trades,
             (SELECT count(DISTINCT tp.task_id) FROM task_participant tp JOIN task k ON k.id = tp.task_id
               WHERE tp.vendor_id = v.id AND k.status NOT IN ('done','verified','cancelled')) AS open_tasks
        FROM vendor v
       WHERE $1::text IS NULL OR EXISTS (SELECT 1 FROM vendor_trade vt JOIN trade t ON t.id = vt.trade_id WHERE vt.vendor_id = v.id AND t.code = $1)
       ORDER BY v.is_active DESC, v.name`, [only || null])).rows as Row[];
    const body = html`<div class="head"><h1>Vendors</h1><a class="btn" href="#add" onclick="document.getElementById('add').open=true">+ Add a vendor</a></div>${okBox(c.req.query('ok'))}${errorBox(c.req.query('err'))}
<p class="muted">Contractors and suppliers. Each is set up for the trades they work in, and whether they design, supply, install or maintain.
A vendor can only be put on a task whose trade they are set up for.</p>
<form method="get" style="display:flex;gap:8px;max-width:420px;margin-bottom:12px">
<select name="trade"><option value="">All trades</option>${tr.map((t) => html`<option value="${t.code}" ${t.code === only ? 'selected' : ''}>${t.name}</option>`)}</select><button class="btn light">Show</button></form>
${rows.length ? html`<table><tr><th>Vendor</th><th>Trades</th><th>City</th><th>Contact</th><th>Open tasks</th></tr>
${rows.map((v) => html`<tr class="${v.is_active ? '' : 'muted'}"><td><a href="/vendors/${v.id}">${v.name}</a>${v.is_active ? '' : ' (inactive)'}</td>
<td class="small">${v.trades ?? html`<span class="muted">no trades yet</span>`}</td><td>${v.city ?? ''}</td>
<td class="small">${[v.contact_person, v.phone, v.whatsapp && v.whatsapp !== v.phone ? `WhatsApp ${v.whatsapp}` : null].filter(Boolean).join(' · ')}</td><td>${v.open_tasks}</td></tr>`)}</table>`
  : html`<p class="muted">${only ? 'No vendors for that trade.' : 'No vendors yet. Add them below, or with the vendors sheet of the Excel template on a site visit.'}</p>`}
<details class="box" id="add" ${rows.length ? '' : 'open'}><summary>Add a vendor</summary>
<form method="post" action="/vendors" class="grid">${vendorFields({}, false)}
${select('trade_id', 'First trade', tr.map((t) => [String(t.id), t.name] as [string, string]), null, { blank: '(add trades later)' })}
<div><span class="small">In that trade they</span>${doesBoxes()}</div><div><button>Add vendor</button></div></form></details>`;
    return c.html(page('Vendors', 'vendors', body));
  });

  app.post('/', async (c) => {
    const f = (await c.req.parseBody()) as Form;
    try {
      const id = await (async () => {
        const db = await pool.connect();
        try {
          await db.query('BEGIN');
          const vid = (await db.query(`INSERT INTO vendor (name, vendor_type, contact_person, phone, whatsapp, email, city, address, gstin, notes)
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`, vendorValues(f))).rows[0].id;
          if (f.trade_id) await db.query(`INSERT INTO vendor_trade (vendor_id, trade_id, does_design, does_supply, does_install, does_maintain)
            VALUES ($1,$2,$3,$4,$5,$6)`, [vid, f.trade_id, ...flags(f)]);
          await db.query('COMMIT');
          return vid;
        } catch (e) {
          await db.query('ROLLBACK');
          throw e;
        } finally {
          db.release();
        }
      })();
      return c.redirect(say(`/vendors/${id}`, 'ok', 'Vendor added.'));
    } catch (e) {
      return c.redirect(say('/vendors', 'err', `Not added. ${vendorError(e)}`));
    }
  });

  app.get('/:id{[0-9]+}', async (c) => {
    const v = (await pool.query('SELECT * FROM vendor WHERE id = $1', [c.req.param('id')])).rows[0] as Row | undefined;
    if (!v) return c.notFound();
    const vt = (await pool.query(`SELECT vt.*, t.name FROM vendor_trade vt JOIN trade t ON t.id = vt.trade_id WHERE vt.vendor_id = $1 ORDER BY t.name`, [v.id])).rows as Row[];
    const missing = (await trades()).filter((t) => !vt.some((x) => x.trade_id === t.id));
    const tasks = (await pool.query(`
      SELECT p.code, k.task_no, k.name, k.status, tp.role, t.name AS trade FROM task_participant tp JOIN task k ON k.id = tp.task_id
        JOIN project p ON p.id = k.project_id LEFT JOIN trade t ON t.id = k.trade_id
       WHERE tp.vendor_id = $1 ORDER BY k.status IN ('done','verified','cancelled'), p.code, k.task_no`, [v.id])).rows as Row[];
    const f: Form = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x == null ? '' : String(x)]));
    const url = `/vendors/${v.id}`;
    const body = html`<p class="small"><a href="/vendors">Vendors</a> /</p><h1>${v.name}${v.is_active ? '' : ' (inactive)'}</h1>
${okBox(c.req.query('ok'))}${errorBox(c.req.query('err'))}
<div class="card"><dl><dt>Contact</dt><dd>${[v.contact_person, v.phone, v.whatsapp ? `WhatsApp ${v.whatsapp}` : null, v.email].filter(Boolean).join(' · ') || '—'}</dd>
<dt>Where</dt><dd>${[v.address, v.city].filter(Boolean).join(', ') || '—'}</dd><dt>GSTIN</dt><dd>${v.gstin ?? '—'}</dd><dt>Notes</dt><dd>${v.notes ?? '—'}</dd></dl>
<details style="margin-top:10px"><summary class="small">Edit details</summary>
<form method="post" action="${url}" class="grid" style="margin-top:10px">${vendorFields(f, true)}<div><button>Save</button></div></form></details></div>

<h2>Trades (${vt.length})</h2>
<p class="small muted">A trade can't be removed while the vendor is on an unfinished task of that trade.</p>
${vt.length ? html`<table><tr><th>Trade</th><th>They</th><th></th></tr>${vt.map((x) => html`<tr><td>${x.name}</td>
<td><form method="post" action="${url}/trades/${x.trade_id}" style="display:flex;gap:10px;align-items:center">${doesBoxes(Object.fromEntries(DOES.map((d) => [`does_${d}`, x[`does_${d}`] ? '1' : ''])))}
<button class="btn light">Save</button></form></td>
<td><form method="post" action="${url}/trades/${x.trade_id}/remove"><button class="btn light">Remove</button></form></td></tr>`)}</table>` : html`<p class="muted">None yet: this vendor can't be put on any task with a trade.</p>`}
${missing.length ? html`<form method="post" action="${url}/trades" class="card" style="display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin-top:10px">
<select name="trade_id" style="max-width:220px">${missing.map((t) => html`<option value="${t.id}">${t.name}</option>`)}</select>${doesBoxes()}<button>Add trade</button></form>` : ''}

<h2>On tasks (${tasks.length})</h2>
${tasks.length ? html`<table><tr><th>Project</th><th>Task</th><th>Trade</th><th>Role</th><th>Status</th></tr>
${tasks.map((k) => html`<tr><td><a href="/projects/${encodeURIComponent(k.code)}">${k.code}</a></td><td><a href="/projects/${encodeURIComponent(k.code)}/tasks/${k.task_no}">#${k.task_no} ${k.name}</a></td>
<td>${k.trade ?? ''}</td><td>${ROLE_TEXT[k.role]}</td><td>${k.status.replaceAll('_', ' ')}</td></tr>`)}</table>` : html`<p class="muted">Not on any task yet.</p>`}`;
    return c.html(page(v.name, 'vendors', body));
  });

  app.post('/:id{[0-9]+}', async (c) => {
    const id = c.req.param('id');
    const f = (await c.req.parseBody()) as Form;
    try {
      await pool.query(`UPDATE vendor SET name=$1, vendor_type=$2, contact_person=$3, phone=$4, whatsapp=$5, email=$6, city=$7, address=$8, gstin=$9, notes=$10,
        is_active=$11 WHERE id=$12`, [...vendorValues(f), f.is_active !== 'false', id]);
      return c.redirect(say(`/vendors/${id}`, 'ok', 'Saved.'));
    } catch (e) {
      return c.redirect(say(`/vendors/${id}`, 'err', `Not saved. ${vendorError(e)}`));
    }
  });

  app.post('/:id{[0-9]+}/trades', async (c) => {
    const id = c.req.param('id');
    const f = (await c.req.parseBody()) as Form;
    try {
      await pool.query(`INSERT INTO vendor_trade (vendor_id, trade_id, does_design, does_supply, does_install, does_maintain) VALUES ($1,$2,$3,$4,$5,$6)`,
        [id, f.trade_id, ...flags(f)]);
      return c.redirect(say(`/vendors/${id}`, 'ok', 'Trade added.'));
    } catch (e) {
      return c.redirect(say(`/vendors/${id}`, 'err', `Not added. ${vendorError(e)}`));
    }
  });

  app.post('/:id{[0-9]+}/trades/:trade{[0-9]+}', async (c) => {
    const { id, trade } = c.req.param();
    const f = (await c.req.parseBody()) as Form;
    try {
      await pool.query(`UPDATE vendor_trade SET does_design=$3, does_supply=$4, does_install=$5, does_maintain=$6 WHERE vendor_id=$1 AND trade_id=$2`,
        [id, trade, ...flags(f)]);
      return c.redirect(say(`/vendors/${id}`, 'ok', 'Saved.'));
    } catch (e) {
      return c.redirect(say(`/vendors/${id}`, 'err', `Not saved. ${vendorError(e)}`));
    }
  });

  app.post('/:id{[0-9]+}/trades/:trade{[0-9]+}/remove', async (c) => {
    const { id, trade } = c.req.param();
    try {
      await pool.query('DELETE FROM vendor_trade WHERE vendor_id = $1 AND trade_id = $2', [id, trade]);
      return c.redirect(say(`/vendors/${id}`, 'ok', 'Trade removed.'));
    } catch (e) {
      return c.redirect(say(`/vendors/${id}`, 'err', `Not removed. ${vendorError(e)}`));
    }
  });

  return app;
}

// ---------------------------------------------------------------- on a project: /projects/:code/vendors and the task page

export function addProjectVendorRoutes(app: Hono, pool: pg.Pool): void {
  const base = (p: Row) => `/projects/${encodeURIComponent(p.code)}`;
  const withProject = (h: (c: Context, p: Row) => Promise<Response>) => async (c: Context) => {
    const p = await findProject(pool, c.req.param('code')!);
    return p ? h(c, p) : c.notFound();
  };

  app.get('/:code/vendors', withProject(async (c, p) => {
    const tasks = (await pool.query(`
      SELECT k.id, k.task_no, k.name, k.status, k.trade_id, t.name AS trade,
             (SELECT json_agg(json_build_object('id', tp.id, 'vendor_id', v.id, 'name', v.name, 'role', tp.role) ORDER BY tp.role, v.name)
                FROM task_participant tp JOIN vendor v ON v.id = tp.vendor_id WHERE tp.task_id = k.id) AS vendors
        FROM task k LEFT JOIN trade t ON t.id = k.trade_id
       WHERE k.project_id = $1 AND k.status <> 'cancelled' ORDER BY k.task_no`, [p.id])).rows as Row[];
    const url = `${base(p)}/vendors`;
    const options = new Map<number | null, Html>();
    for (const t of tasks) if (!options.has(t.trade_id)) options.set(t.trade_id, await vendorOptions(pool, t.trade_id));
    const withVendor = tasks.filter((t) => t.vendors).length;
    const needs = tasks.filter((t) => t.trade_id && !t.vendors && !['done', 'verified'].includes(t.status));

    const body = html`${projectBar(p)}
<h1>Vendors on tasks</h1>${okBox(c.req.query('ok'))}${errorBox(c.req.query('err'))}
<div class="card small"><b>Rules the database keeps</b><ul style="margin:6px 0 0;padding-left:18px">
<li>A vendor can only be put on a task whose trade they are set up for (on the <a href="/vendors">Vendors</a> page).</li>
<li>A task's trade can't be changed to one its vendors don't have.</li>
<li>A vendor's trade can't be removed while they are on an unfinished task of that trade.</li></ul></div>
${tasks.length ? html`<p class="muted">${withVendor} of ${tasks.length} tasks have a vendor.${needs.length ? ` ${needs.length} unfinished tasks with a trade still have none.` : ''}</p>
<table><tr><th>#</th><th>Task</th><th>Trade</th><th>Vendors</th><th>Put a vendor on it</th></tr>
${tasks.map((t) => html`<tr><td>${t.task_no}</td><td><a href="${base(p)}/tasks/${t.task_no}">${t.name}</a> <span class="small muted">${t.status.replaceAll('_', ' ')}</span></td>
<td class="small">${t.trade ?? html`<span class="muted">none</span>`}</td>
<td>${(t.vendors as Row[] | null ?? []).map((v) => html`<div style="display:flex;gap:6px;align-items:center;margin-bottom:4px"><a href="/vendors/${v.vendor_id}">${v.name}</a>
<span class="small muted">${ROLE_TEXT[v.role]}</span><form method="post" action="${base(p)}/tasks/${t.task_no}/vendors/${v.id}/remove"><input type="hidden" name="back" value="${url}">
<button class="btn light small" style="padding:2px 8px">×</button></form></div>`)}</td>
<td><form method="post" action="${base(p)}/tasks/${t.task_no}/vendors" style="display:flex;gap:6px"><input type="hidden" name="back" value="${url}">
<select name="vendor_id" style="max-width:230px">${options.get(t.trade_id)}</select>
<select name="role" style="width:110px"><option value="doer">does it</option><option value="checker">checks it</option><option value="approver">approves it</option></select>
<button class="btn light">Add</button></form></td></tr>`)}</table>`
  : html`<p class="muted">No tasks yet: add them on the <a href="${base(p)}/tasks">Tasks</a> page first.</p>`}
<p class="small">Vendor missing? Add them on <a href="/vendors">Vendors</a>.</p>`;
    return c.html(page(`Vendors ${p.code}`, 'projects', body));
  }));

  const backTo = (p: Row, f: Form, no: string) => (f.back?.startsWith(base(p)) ? f.back : `${base(p)}/tasks/${no}`);

  app.post('/:code/tasks/:no{[0-9]+}/vendors', withProject(async (c, p) => {
    const no = c.req.param('no')!;
    const f = (await c.req.parseBody()) as Form;
    const back = backTo(p, f, no);
    if (!f.vendor_id) return c.redirect(say(back, 'err', 'Pick a vendor.'));
    try {
      const r = await pool.query(`INSERT INTO task_participant (project_id, task_id, role, vendor_id)
        SELECT $1, id, $3, $4 FROM task WHERE project_id = $1 AND task_no = $2
        RETURNING (SELECT name FROM vendor WHERE id = $4) AS name`, [p.id, no, f.role || 'doer', f.vendor_id]);
      return c.redirect(say(back, 'ok', `${r.rows[0]?.name ?? 'Vendor'} put on #${no}.`));
    } catch (e) {
      return c.redirect(say(back, 'err', vendorError(e)));
    }
  }));

  app.post('/:code/tasks/:no{[0-9]+}/vendors/:id{[0-9]+}/remove', withProject(async (c, p) => {
    const no = c.req.param('no')!;
    const f = (await c.req.parseBody()) as Form;
    await pool.query(`DELETE FROM task_participant WHERE id = $1 AND vendor_id IS NOT NULL
                       AND task_id = (SELECT id FROM task WHERE project_id = $2 AND task_no = $3)`, [c.req.param('id'), p.id, no]);
    return c.redirect(say(backTo(p, f, no), 'ok', `Vendor taken off #${no}.`));
  }));
}
