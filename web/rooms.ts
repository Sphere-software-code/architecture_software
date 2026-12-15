// Section 4b: what the visits found, across the whole project: rooms, measurements, problems.
import type { Context, Hono } from 'hono';
import { html } from 'hono/html';
import type pg from 'pg';
import { allowed } from '../scripts/lib/vocab.ts';
import { formatFtIn, parseLength } from '../scripts/lib/length.ts';
import { type Form, type Row, findProject, str } from './data.ts';
import { excelExample, formExample, pasteExample, vocabOf } from './intake-web.ts';
import { canEdit } from './access.ts';
import { dbMessage, errorBox, fmtDate, input, okBox, page, select, textarea, type Html, projectBar } from './ui.ts';

const words = (s: string | null | undefined) => (s ?? '').replaceAll('_', ' ');
const size = (mm: number | null) => (mm ? html`${mm} <span class="muted small">(${formatFtIn(mm)})</span>` : '');
const SEVERITY_ORDER = `array_position(ARRAY['critical','high','medium','low'], o.severity)`;

export function addRoomRoutes(app: Hono, pool: pg.Pool): void {
  const base = (p: Row) => `/projects/${encodeURIComponent(p.code)}`;
  const crumbs = (p: Row, extra?: Html) => projectBar(p, extra);
  const say = (url: string, kind: 'ok' | 'err', msg: string) => `${url}?${kind}=${encodeURIComponent(msg)}`;
  const withProject = (h: (c: Context, p: Row) => Promise<Response>) => async (c: Context) => {
    const p = await findProject(pool, c.req.param('code')!);
    return p ? h(c, p) : c.notFound();
  };

  function measurementTable(ms: Row[], p: Row, withRoom: boolean): Html {
    if (!ms.length) return html`<p class="muted">None yet.</p>`;
    return html`<table><tr>${withRoom ? html`<th>Room</th>` : ''}<th>Element</th><th>Dimension</th><th>mm</th><th>ft-in</th><th>Typed</th><th>With</th><th>Visit</th><th>Notes</th></tr>
${ms.map((m) => html`<tr>${withRoom ? html`<td>${m.room ?? ''}</td>` : ''}<td>${words(m.element_type)} ${m.element_label ?? ''}</td><td>${words(m.dimension)}</td>
<td>${m.value_mm}</td><td>${formatFtIn(m.value_mm)}</td><td>${m.raw_text}</td><td>${m.source}</td>
<td><a href="${base(p)}/visits/${m.site_visit_id}">${fmtDate(m.visit_date)}</a></td><td class="small">${m.notes ?? ''}</td></tr>`)}</table>`;
  }

  const PROBLEM_TONE: Record<string, string> = { open: 'tone-late', in_progress: 'tone-info', resolved: 'tone-ok', wont_fix: 'tone-plain' };
  const PROBLEM_MOVES: Record<string, [string, string][]> = {
    open: [['in_progress', 'Being fixed'], ['resolved', 'Resolved']], in_progress: [['resolved', 'Resolved']],
    resolved: [['open', 'Reopen']], wont_fix: [['open', 'Reopen']],
  };

  async function problemTable(obs: Row[], p: Row, withRoom: boolean, back: string): Promise<Html> {
    if (!obs.length) return html`<p class="muted">None.</p>`;
    const statuses = allowed(await vocabOf(pool), 'observation.status');
    return html`<table><tr>${withRoom ? html`<th>Room</th>` : ''}<th>Severity</th><th>Category</th><th>What</th><th>Where</th><th>Action</th><th>Found</th><th>Status</th></tr>
${obs.map((o) => html`<tr>${withRoom ? html`<td>${o.room ?? 'whole site'}</td>` : ''}<td><span class="sev ${o.severity}">${o.severity}</span></td><td>${words(o.category)}</td>
<td>${o.description}</td><td>${o.location_detail ?? ''}</td><td>${o.action_needed ?? ''}</td>
<td><a href="${base(p)}/visits/${o.site_visit_id}">${fmtDate(o.visit_date)}</a></td>
<td><div class="flex flex-wrap items-center gap-1.5"><span class="pill ${PROBLEM_TONE[o.status] ?? 'tone-plain'}">${words(o.status)}</span>
${(PROBLEM_MOVES[o.status] ?? []).filter(([to]) => statuses.includes(to)).map(([to, text]) => html`<form method="post" action="${base(p)}/problems/${o.id}/status" class="m-0 inline">
<input type="hidden" name="back" value="${back}"><input type="hidden" name="status" value="${to}"><button class="light min-h-8 px-2.5 text-[12.5px]">${text}</button></form>`)}</div></td></tr>`)}</table>`;
  }

  const SEV_CSS = html`<style>.sev{display:inline-flex;align-items:center;gap:6px;font-size:12.5px;font-weight:500;padding:2px 8px;border-radius:999px;background:var(--fill);color:var(--muted)}
.sev::before{content:"";width:6px;height:6px;border-radius:50%;background:currentColor}
.sev.critical{background:var(--late);color:#fff}.sev.high{background:var(--late-soft);color:var(--late)}.sev.medium{background:var(--wait-soft);color:var(--wait)}.sev.low{background:var(--fill);color:var(--muted)}</style>`;

  const measurementsSql = (where: string) => `
    SELECT m.*, s.name AS room, v.visit_date FROM measurement m JOIN site_visit v ON v.id = m.site_visit_id LEFT JOIN space s ON s.id = m.space_id
     WHERE m.project_id = $1 ${where} ORDER BY s.name NULLS LAST, m.element_type = 'room' DESC, m.element_label NULLS FIRST, m.dimension, v.visit_date`;
  const problemsSql = (where: string) => `
    SELECT o.*, s.name AS room, v.visit_date FROM observation o JOIN site_visit v ON v.id = o.site_visit_id LEFT JOIN space s ON s.id = o.space_id
     WHERE o.project_id = $1 ${where} ORDER BY o.status IN ('resolved','wont_fix'), ${SEVERITY_ORDER}, v.visit_date, o.id`;

  // ------------------------------------------------------------ rooms

  app.get('/:code/rooms', withProject(async (c, p) => {
    const rows = (await pool.query(`
      SELECT s.*, (SELECT count(*) FROM measurement m WHERE m.space_id = s.id) AS measurements,
             (SELECT count(*) FROM observation o WHERE o.space_id = s.id AND o.status IN ('open','in_progress')) AS open_problems
        FROM space s WHERE s.project_id = $1 ORDER BY s.floor_label NULLS FIRST, s.name`, [p.id])).rows as Row[];
    const total = rows.reduce((a, r) => a + Number(r.area_sqft ?? 0), 0);
    const vocab = await vocabOf(pool);
    const lastVisit = (await pool.query('SELECT id, visit_date FROM site_visit WHERE project_id = $1 ORDER BY visit_date DESC, id DESC LIMIT 1', [p.id])).rows[0] as Row | undefined;
    const go = canEdit('visits')
      ? lastVisit ? html`<a class="btn" href="${base(p)}/visits/${lastVisit.id}">Add rooms on the visit of ${fmtDate(lastVisit.visit_date)}</a> <a class="btn light" href="${base(p)}/visits#add">New site visit</a>`
        : html`<a class="btn" href="${base(p)}/visits#add">Add a site visit first</a>`
      : '';
    const examples = html`<h2 class="mt-8">How to add rooms and sizes</h2>
<p class="text-muted">Rooms, sizes and problems are added on a site visit, in any of these ways. Each example shows what you type and what it is saved as.</p>
<div class="mb-4 flex flex-wrap gap-2">${go}</div>
${pasteExample(vocab)}${excelExample(vocab)}
<div class="example"><div class="example-head">One at a time <span class="tag">example, not saved</span></div>
<div class="flex flex-col gap-3"><div><b>Add a room</b>${formExample('room')}</div><div><b>Add a measurement</b>${formExample('measurement')}</div><div><b>Add a problem</b>${formExample('problem')}</div></div></div>`;
    const body = html`${crumbs(p)}<h1>Rooms</h1>${okBox(c.req.query('ok'))}
<p class="muted">Rooms are added on a <a href="${base(p)}/visits">site visit</a>, where they are measured. Sizes are kept in mm; area is length × width.</p>
${rows.length ? html`<table><tr><th>Room</th><th>Type</th><th>Floor</th><th>Length</th><th>Width</th><th>Height</th><th>Area (sq ft)</th><th>Measurements</th><th>Open problems</th></tr>
${rows.map((r) => html`<tr><td><a href="${base(p)}/rooms/${r.id}">${r.name}</a></td><td>${words(r.space_type)}</td><td>${r.floor_label ?? ''}</td>
<td>${size(r.length_mm)}</td><td>${size(r.width_mm)}</td><td>${size(r.height_mm)}</td><td>${r.area_sqft ? Number(r.area_sqft) : ''}</td>
<td>${r.measurements}</td><td>${r.open_problems}</td></tr>`)}
<tr><td colspan="6"><b>Total</b> <span class="small muted">(rooms with length and width)</span></td><td><b>${Math.round(total * 100) / 100}</b></td><td colspan="2"></td></tr></table>`
  : html`<p class="muted">No rooms yet.</p>`}${examples}`;
    return c.html(page(`Rooms ${p.code}`, 'projects', body));
  }));

  async function roomPage(c: Context, p: Row, id: string, error?: string, keep?: Form): Promise<Response> {
    const r = (await pool.query('SELECT * FROM space WHERE project_id = $1 AND id = $2', [p.id, id])).rows[0] as Row | undefined;
    if (!r) return c.notFound();
    const vocab = await vocabOf(pool);
    const ms = (await pool.query(measurementsSql('AND m.space_id = $2'), [p.id, r.id])).rows as Row[];
    const obs = (await pool.query(problemsSql('AND o.space_id = $2'), [p.id, r.id])).rows as Row[];
    const f: Form = keep ?? {
      name: r.name, space_type: r.space_type ?? '', floor_label: r.floor_label ?? '', notes: r.notes ?? '',
      length: r.length_mm ? String(r.length_mm) : '', width: r.width_mm ? String(r.width_mm) : '', height: r.height_mm ? String(r.height_mm) : '',
    };
    const url = `${base(p)}/rooms/${r.id}`;
    const body = html`${SEV_CSS}${crumbs(p, html`<a href="${base(p)}/rooms">Rooms</a> /`)}<h1>${r.name}</h1>
${okBox(c.req.query('ok'))}${errorBox(error)}
<div class="card"><dl><dt>Type</dt><dd>${words(r.space_type) || '—'}</dd><dt>Floor</dt><dd>${r.floor_label ?? '—'}</dd>
<dt>Size</dt><dd>${r.length_mm || r.width_mm ? html`${size(r.length_mm)} × ${size(r.width_mm)}${r.height_mm ? html` × ${size(r.height_mm)} high` : ''}` : '—'}</dd>
<dt>Area</dt><dd>${r.area_sqft ? `${Number(r.area_sqft)} sq ft` : '—'}</dd><dt>Notes</dt><dd>${r.notes ?? '—'}</dd></dl>
<details style="margin-top:10px" ${error ? 'open' : ''}><summary class="small">Edit room</summary>
<form method="post" action="${url}" class="grid" style="margin-top:10px">
${input('name', 'Name', f.name, { required: true })}${select('space_type', 'Type', allowed(vocab, 'space.space_type'), f.space_type, { blank: '' })}${input('floor_label', 'Floor', f.floor_label)}
${input('length', 'Length', f.length, { placeholder: `mm, or 14'6` })}${input('width', 'Width', f.width)}${input('height', 'Height', f.height)}${textarea('notes', 'Notes', f.notes)}
<div><button>Save</button></div></form>
<p class="small muted">Changing a size here corrects the room's size; the measurements taken on site below stay as recorded.</p></details></div>
<h2>Problems (${obs.length})</h2>${await problemTable(obs, p, false, url)}
<h2>Measurements (${ms.length})</h2>${measurementTable(ms, p, false)}`;
    return c.html(page(r.name, 'projects', body));
  }

  app.get('/:code/rooms/:id{[0-9]+}', withProject((c, p) => roomPage(c, p, c.req.param('id')!)));

  app.post('/:code/rooms/:id{[0-9]+}', withProject(async (c, p) => {
    const id = c.req.param('id')!;
    const f = (await c.req.parseBody()) as Form;
    const mm: Record<string, number | null> = {};
    const bad: string[] = [];
    for (const k of ['length', 'width', 'height']) {
      const t = str(f, k);
      if (!t) { mm[k] = null; continue; }
      const r = parseLength(t);
      if ('error' in r) bad.push(`${k}: ${r.error}`); else mm[k] = r.mm;
    }
    if (bad.length) return roomPage(c, p, id, `Not saved. ${bad.join('; ')}`, f);
    try {
      await pool.query(`UPDATE space SET name=$1, space_type=$2, floor_label=$3, length_mm=$4, width_mm=$5, height_mm=$6, notes=$7 WHERE id=$8 AND project_id=$9`,
        [str(f, 'name'), str(f, 'space_type'), str(f, 'floor_label'), mm.length, mm.width, mm.height, str(f, 'notes'), id, p.id]);
      return c.redirect(say(`${base(p)}/rooms/${id}`, 'ok', 'Saved.'));
    } catch (e) {
      const msg = (e as { constraint?: string }).constraint === 'space_project_id_name_key' ? 'Another room already has that name.' : dbMessage(e);
      return roomPage(c, p, id, `Not saved. ${msg}`, f);
    }
  }));

  // ------------------------------------------------------------ measurements, problems

  app.get('/:code/measurements', withProject(async (c, p) => {
    const ms = (await pool.query(measurementsSql(''), [p.id])).rows as Row[];
    const body = html`${crumbs(p)}<h1>Measurements</h1>
<p class="muted">Every size taken on site, with the text as it was typed. Add them on a <a href="${base(p)}/visits">site visit</a>.</p>
${measurementTable(ms, p, true)}`;
    return c.html(page(`Measurements ${p.code}`, 'projects', body));
  }));

  app.get('/:code/problems', withProject(async (c, p) => {
    const all = c.req.query('all') === '1';
    const obs = (await pool.query(problemsSql(all ? '' : `AND o.status IN ('open','in_progress')`), [p.id])).rows as Row[];
    const url = `${base(p)}/problems${all ? '?all=1' : ''}`;
    const body = html`${SEV_CSS}${crumbs(p)}<h1>Problems found</h1>${okBox(c.req.query('ok'))}${errorBox(c.req.query('err'))}
<p class="muted">${all ? html`All problems. <a href="${base(p)}/problems">Show only open ones</a>` : html`Open and in-progress problems, worst first. <a href="${base(p)}/problems?all=1">Show resolved ones too</a>`}</p>
${await problemTable(obs, p, true, url)}`;
    return c.html(page(`Problems ${p.code}`, 'projects', body));
  }));

  app.post('/:code/problems/:id{[0-9]+}/status', withProject(async (c, p) => {
    const f = (await c.req.parseBody()) as Form;
    const back = f.back?.startsWith(base(p)) ? f.back : `${base(p)}/problems`;
    const sep = back.includes('?') ? '&' : '?';
    try {
      await pool.query('UPDATE observation SET status = $1 WHERE id = $2 AND project_id = $3', [f.status, c.req.param('id'), p.id]);
      return c.redirect(`${back}${sep}ok=${encodeURIComponent(`Problem set to ${words(f.status)}.`)}`);
    } catch (e) {
      return c.redirect(`${back}${sep}err=${encodeURIComponent(dbMessage(e))}`);
    }
  }));
}
