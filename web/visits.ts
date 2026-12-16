// Section 4a: site visits. Each trip to site; measurements and problems are recorded against a visit,
// by pasting shorthand notes, uploading the Excel template, or one at a time.
import type { Context, Hono } from 'hono';
import { html } from 'hono/html';
import type pg from 'pg';
import { allowed } from '../scripts/lib/vocab.ts';
import { formatFtIn } from '../scripts/lib/length.ts';
import { today } from '../scripts/lib/cli.ts';
import { emptyInput, type IntakeInput } from '../scripts/lib/intake.ts';
import { type Form, type Row, findProject, isoDate, str } from './data.ts';
import { SHORTHAND_GUIDE, excelExample, formExample, pasteExample, checkExcel, checkPaste, discardBatch, errorsHtml, planHtml, saveBatch, saveOne, vocabOf, type Checked } from './intake-web.ts';
import { addButton, addDialog, dbMessage, errorBox, fmtDate, input, okBox, page, select, textarea, toolbar, type Html, projectBar } from './ui.ts';
import { todosTickedBy } from './todo-links.ts';

const words = (s: string | null | undefined) => (s ?? '').replaceAll('_', ' ');
const MAX_UPLOAD = 5 * 1024 * 1024;
const METHOD = { paste: 'pasted notes', excel: 'Excel', form: 'form' } as Record<string, string>;

export function addVisitRoutes(app: Hono, pool: pg.Pool): void {
  const crumbs = (p: Row, extra?: Html) =>
    projectBar(p, extra);
  const visitsUrl = (p: Row) => `/projects/${encodeURIComponent(p.code)}/visits`;
  const visitUrl = (p: Row, id: number | string) => `${visitsUrl(p)}/${id}`;
  const say = (url: string, kind: 'ok' | 'err', msg: string) => `${url}?${kind}=${encodeURIComponent(msg)}`;
  const people = async () => (await pool.query('SELECT id, full_name FROM person WHERE is_active ORDER BY full_name')).rows as Row[];

  async function visitFields(f: Form): Promise<Html> {
    const vocab = await vocabOf(pool);
    return html`
${input('visit_date', 'Date', f.visit_date ?? today(), { type: 'date', required: true })}
${select('purpose', 'Purpose', allowed(vocab, 'site_visit.purpose'), f.purpose ?? 'survey')}
${select('led_by_person_id', 'Led by', (await people()).map((x) => [String(x.id), x.full_name] as [string, string]), f.led_by_person_id, { blank: '(nobody picked)' })}
${input('attendees', 'Who else came', f.attendees, { placeholder: 'client, electrician Ramesh' })}
${textarea('notes', 'Notes', f.notes)}`;
  }
  const visitValues = (f: Form) => [str(f, 'visit_date'), f.purpose || 'survey', str(f, 'led_by_person_id'), str(f, 'attendees'), str(f, 'notes')];

  async function getVisit(p: Row, id: string) {
    return (await pool.query(`SELECT v.*, pe.full_name AS led_by, b.method AS entered_by, b.id AS batch_no
      FROM site_visit v LEFT JOIN person pe ON pe.id = v.led_by_person_id LEFT JOIN intake_batch b ON b.id = v.intake_batch_id
      WHERE v.project_id = $1 AND v.id = $2`, [p.id, id])).rows[0] as Row | undefined;
  }

  // ------------------------------------------------------------ list + add

  app.get('/:code/visits', async (c) => {
    const p = await findProject(pool, c.req.param('code'));
    if (!p) return c.notFound();
    const rows = (await pool.query(`
      SELECT v.*, pe.full_name AS led_by,
             (SELECT count(*) FROM measurement m WHERE m.site_visit_id = v.id) AS measurements,
             (SELECT count(*) FROM observation o WHERE o.site_visit_id = v.id) AS problems
        FROM site_visit v LEFT JOIN person pe ON pe.id = v.led_by_person_id
       WHERE v.project_id = $1 ORDER BY v.visit_date DESC, v.id DESC`, [p.id])).rows as Row[];
    const body = html`${crumbs(p)}<h1>Site visits</h1>
${okBox(c.req.query('ok'))}${errorBox(c.req.query('err'))}
${toolbar('Each trip to site. Open a visit to record its rooms, measurements and problems.', addButton('Add a site visit'))}
${rows.length ? html`<table><tr><th>Date</th><th>Purpose</th><th>Led by</th><th>Who else came</th><th>Measurements</th><th>Problems</th></tr>
${rows.map((v) => html`<tr><td><a href="${visitUrl(p, v.id)}">${fmtDate(v.visit_date)}</a></td><td>${words(v.purpose)}</td><td>${v.led_by ?? ''}</td>
<td>${v.attendees ?? ''}</td><td>${v.measurements}</td><td>${v.problems}</td></tr>`)}</table>`
  : html`<p class="muted">No visits yet.</p>`}
${addDialog('Add a site visit', html`<form method="post" action="${visitsUrl(p)}" class="grid card">${await visitFields({ purpose: c.req.query('purpose') ?? 'survey' })}<div><button>Add visit</button></div></form>
<p class="small muted">After adding it you record the rooms, sizes and problems found on it.</p>`, !rows.length)}`;
    return c.html(page(`Visits ${p.code}`, 'projects', body));
  });

  app.post('/:code/visits', async (c) => {
    const p = await findProject(pool, c.req.param('code'));
    if (!p) return c.notFound();
    const f = (await c.req.parseBody()) as Form;
    try {
      const id = (await pool.query(`INSERT INTO site_visit (project_id, visit_date, purpose, led_by_person_id, attendees, notes)
        VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`, [p.id, ...visitValues(f)])).rows[0].id;
      const ticked = await todosTickedBy(pool, { site_visit_id: id });
      return c.redirect(say(visitUrl(p, id), 'ok', `Visit added. Now record what you found.${ticked.length ? ` It ticked off ${ticked.join('; ')}.` : ''}`));
    } catch (e) {
      return c.redirect(say(visitsUrl(p), 'err', dbMessage(e)));
    }
  });

  // ------------------------------------------------------------ one visit

  async function visitPage(c: Context, p: Row, v: Row, top: Html | string = '', keep: Form = {}): Promise<Response> {
    const vocab = await vocabOf(pool);
    const sources = allowed(vocab, 'measurement.source');
    const rooms = (await pool.query('SELECT id, name FROM space WHERE project_id = $1 ORDER BY name', [p.id])).rows as Row[];
    const roomOpts = rooms.map((r) => r.name as string);
    const ms = (await pool.query(`
      SELECT m.*, s.name AS room, b.method FROM measurement m LEFT JOIN space s ON s.id = m.space_id LEFT JOIN intake_batch b ON b.id = m.intake_batch_id
       WHERE m.site_visit_id = $1 ORDER BY s.name NULLS LAST, m.element_type = 'room' DESC, m.element_label NULLS FIRST, m.id`, [v.id])).rows as Row[];
    const obs = (await pool.query(`
      SELECT o.*, s.name AS room, b.method FROM observation o LEFT JOIN space s ON s.id = o.space_id LEFT JOIN intake_batch b ON b.id = o.intake_batch_id
       WHERE o.site_visit_id = $1 ORDER BY array_position(ARRAY['critical','high','medium','low'], o.severity), o.id`, [v.id])).rows as Row[];
    const url = visitUrl(p, v.id);
    const del = (what: string, id: number) => html`<form method="post" action="${url}/delete-${what}/${id}" onsubmit="return confirm('Delete this ${what}?')"><button class="btn light small">Delete</button></form>`;

    const body = html`${crumbs(p, html`<a href="${visitsUrl(p)}">Site visits</a> /`)}
<h1>Site visit · ${fmtDate(v.visit_date)} <span class="muted">(${words(v.purpose)})</span></h1>
${okBox(c.req.query('ok'))}${errorBox(c.req.query('err'))}${top}
<div class="card"><dl>
  <dt>Led by</dt><dd>${v.led_by ?? '—'}</dd><dt>Who else came</dt><dd>${v.attendees ?? '—'}</dd><dt>Notes</dt><dd>${v.notes ?? '—'}</dd>
  ${v.entered_by ? html`<dt>Created by</dt><dd>${METHOD[v.entered_by] ?? v.entered_by} (import #${v.batch_no})</dd>` : ''}
</dl>
<details style="margin-top:10px"><summary class="small">Edit visit details</summary>
<form method="post" action="${url}/edit" class="grid" style="margin-top:10px">${await visitFields(Object.fromEntries(Object.entries({
  ...v, visit_date: isoDate(v.visit_date) }).map(([k, x]) => [k, x == null ? '' : String(x)])))}<div><button>Save</button></div></form>
${ms.length + obs.length === 0 ? html`<form method="post" action="${url}/delete" style="margin-top:10px" onsubmit="return confirm('Delete this visit?')"><button class="btn light">Delete this visit</button> <span class="small muted">only while nothing is recorded on it</span></form>` : ''}
</details></div>

<h2>Record what you found</h2>
<div class="parts">
<div class="part"><b>Paste notes</b><div class="small muted">Write or paste notes in the shorthand. You see a preview before anything is saved.</div>
<form method="post" action="${url}/paste" style="margin-top:8px;display:grid;gap:8px">
<textarea name="notes" rows="7" placeholder="Living 14'6 x 12', W1 4' x 5' sill 2'6, crack near balcony door">${keep.notes ?? ''}</textarea>
${select('source', 'Measured with', sources, keep.source ?? 'tape')}<div><button>Check the notes</button></div></form>${pasteExample(vocab)}${SHORTHAND_GUIDE}</div>

<div class="part"><b>Upload the Excel template</b><div class="small muted">Rooms, measurements, problems and vendors sheets. Every row is checked; you see a preview first.</div>
<form method="post" action="${url}/excel" enctype="multipart/form-data" style="margin-top:8px;display:grid;gap:8px">
<input type="file" name="file" accept=".xlsx" required>
${select('source', 'Measured with (when a row leaves it blank)', sources, 'tape')}<div><button>Check the file</button></div></form>
<p class="small"><a href="/intake-template.xlsx">Download the empty template</a></p>${excelExample(vocab)}</div>

<div class="part"><b>One at a time</b><div class="small muted">Saved as soon as it passes the checks.</div>
<details style="margin-top:8px"><summary>Add a room</summary>${formExample('room')}<form method="post" action="${url}/add-room" style="display:grid;gap:8px;margin-top:8px">
${input('name', 'Name', keep.name, { required: true, placeholder: 'Master bed' })}${select('space_type', 'Type', allowed(vocab, 'space.space_type'), keep.space_type, { blank: '' })}
${input('floor_label', 'Floor', keep.floor_label, { placeholder: '1st' })}${input('length', 'Length', keep.length, { placeholder: `14'6 or 4420` })}${input('width', 'Width', keep.width, { placeholder: `12' or 3658` })}${input('height', 'Height', keep.height, { placeholder: `9'6 or 2896` })}
${select('source', 'Measured with', sources, 'tape')}<div><button>Add room</button></div></form></details>
<details><summary>Add a measurement</summary>${formExample('measurement')}<form method="post" action="${url}/add-measurement" style="display:grid;gap:8px;margin-top:8px">
${select('space', 'Room', roomOpts.map((r) => [r, r] as [string, string]), keep.space, { blank: '(not one room)' })}
${select('element_type', 'Element', allowed(vocab, 'measurement.element_type'), keep.element_type ?? 'window')}${input('element_label', 'Label', keep.element_label, { placeholder: 'W1' })}
${select('dimension', 'Dimension', allowed(vocab, 'measurement.dimension'), keep.dimension ?? 'width')}${input('value', 'Size as measured', keep.value, { required: true, placeholder: `4' or 1219` })}
${select('source', 'Measured with', sources, keep.source ?? 'tape')}${input('notes', 'Notes', keep.notes_m, { placeholder: 'optional: taken at the sill, left side' })}<div><button>Add measurement</button></div></form></details>
<details><summary>Add a problem</summary>${formExample('problem')}<form method="post" action="${url}/add-problem" style="display:grid;gap:8px;margin-top:8px">
${select('space', 'Room', roomOpts.map((r) => [r, r] as [string, string]), keep.space, { blank: '(whole site)' })}
${select('category', 'Category', allowed(vocab, 'observation.category'), keep.category ?? 'crack')}${select('severity', 'Severity', allowed(vocab, 'observation.severity'), keep.severity ?? 'medium')}
${input('description', 'What', keep.description, { required: true, placeholder: 'Leak under the sink' })}${input('location_detail', 'Where exactly', keep.location_detail, { placeholder: 'below the tap' })}${input('action_needed', 'Action needed', keep.action_needed, { placeholder: 'plumber to replace trap' })}
<div><button>Add problem</button></div></form></details></div>
</div>

<h2>Measurements on this visit (${ms.length})</h2>
${ms.length ? html`<table><tr><th>Room</th><th>Element</th><th>Dimension</th><th>mm</th><th>ft-in</th><th>Typed</th><th>With</th><th>Notes</th><th>From</th><th></th></tr>
${ms.map((m) => html`<tr><td>${m.room ?? ''}</td><td>${words(m.element_type)} ${m.element_label ?? ''}</td><td>${words(m.dimension)}</td><td>${m.value_mm}</td>
<td>${formatFtIn(m.value_mm)}</td><td>${m.raw_text}</td><td>${m.source}</td><td class="small">${m.notes ?? ''}</td>
<td class="small muted">${METHOD[m.method] ?? ''}${m.intake_batch_id ? ` #${m.intake_batch_id}` : ''}</td><td>${del('measurement', m.id)}</td></tr>`)}</table>`
  : html`<p class="muted">None yet.</p>`}
<h2>Problems found on this visit (${obs.length})</h2>
${obs.length ? html`<table><tr><th>Room</th><th>Category</th><th>Severity</th><th>What</th><th>Where</th><th>Action</th><th>Status</th><th></th></tr>
${obs.map((o) => html`<tr><td>${o.room ?? 'whole site'}</td><td>${words(o.category)}</td><td>${o.severity}</td><td>${o.description}</td><td>${o.location_detail ?? ''}</td>
<td>${o.action_needed ?? ''}</td><td>${words(o.status)}</td><td>${del('problem', o.id)}</td></tr>`)}</table>`
  : html`<p class="muted">None yet.</p>`}`;
    return c.html(page(`Visit ${fmtDate(v.visit_date)}`, 'projects', body));
  }

  // Every route below needs the project and the visit.
  const withVisit = (handler: (c: Context, p: Row, v: Row) => Promise<Response>) => async (c: Context) => {
    const p = await findProject(pool, c.req.param('code')!);
    const v = p && (await getVisit(p, c.req.param('id')!));
    if (!p || !v) return c.notFound();
    return handler(c, p, v);
  };

  app.get('/:code/visits/:id{[0-9]+}', withVisit((c, p, v) => visitPage(c, p, v)));

  app.post('/:code/visits/:id{[0-9]+}/edit', withVisit(async (c, p, v) => {
    const f = (await c.req.parseBody()) as Form;
    try {
      await pool.query('UPDATE site_visit SET visit_date=$1, purpose=$2, led_by_person_id=$3, attendees=$4, notes=$5 WHERE id=$6', [...visitValues(f), v.id]);
      return c.redirect(say(visitUrl(p, v.id), 'ok', 'Saved.'));
    } catch (e) {
      return c.redirect(say(visitUrl(p, v.id), 'err', dbMessage(e)));
    }
  }));

  app.post('/:code/visits/:id{[0-9]+}/delete', withVisit(async (c, p, v) => {
    try {
      await pool.query('DELETE FROM site_visit WHERE id = $1', [v.id]);
      return c.redirect(say(visitsUrl(p), 'ok', 'Visit deleted.'));
    } catch {
      return c.redirect(say(visitUrl(p, v.id), 'err', 'Something is recorded on this visit, so it cannot be deleted.'));
    }
  }));

  for (const [what, table] of [['measurement', 'measurement'], ['problem', 'observation']] as const) {
    app.post(`/:code/visits/:id{[0-9]+}/delete-${what}/:row{[0-9]+}`, withVisit(async (c, p, v) => {
      try {
        const r = await pool.query(`DELETE FROM ${table} WHERE id = $1 AND site_visit_id = $2`, [c.req.param('row'), v.id]);
        return c.redirect(say(visitUrl(p, v.id), 'ok', r.rowCount ? `The ${what} was deleted.` : `That ${what} was not on this visit.`));
      } catch (e) {
        const linked = (e as { code?: string }).code === '23503';
        return c.redirect(say(visitUrl(p, v.id), 'err', linked ? `That ${what} has photos, approvals or a task linked to it, so it stays.` : dbMessage(e)));
      }
    }));
  }

  // ------------------------------------------------------------ paste and Excel: check → preview → save or discard

  function previewPage(c: Context, p: Row, v: Row, r: Checked, rowWord: 'row' | 'line', source: string, notes?: string): Promise<Response> {
    const url = visitUrl(p, v.id);
    if (r.errors.length) {
      return visitPage(c, p, v, html`${errorsHtml(r.errors, rowWord)}<p class="small muted">The ${rowWord === 'line' ? 'notes are' : 'file is'} kept as import #${r.batchId}.
${rowWord === 'line' ? 'Fix them in the box below and check again.' : 'Fix the file and upload it again.'}</p>`, { notes: notes ?? '', source });
    }
    const n = r.plan.spaces.length + r.plan.measurements.length + r.plan.observations.length + r.plan.vendors.length;
    const body = html`${crumbs(p, html`<a href="${visitsUrl(p)}">Site visits</a> / <a href="${url}">${fmtDate(v.visit_date)}</a> /`)}
<h1>Check before saving</h1>
${n === 0 ? html`<div class="err">Nothing to save: no rooms, measurements, problems or vendors were found.</div>` : ''}
${r.assumptions.length ? html`<div class="card small"><b>Check these</b><ul style="margin:6px 0 0;padding-left:18px">${r.assumptions.map((a) => html`<li>${a}</li>`)}</ul></div>` : ''}
${planHtml(r.plan, rowWord)}
<div style="display:flex;gap:10px;margin-top:18px">
${n ? html`<form method="post" action="${url}/imports/${r.batchId}/save"><input type="hidden" name="source" value="${source}"><button>Save these into the visit</button></form>` : ''}
<form method="post" action="${url}/imports/${r.batchId}/discard"><button class="btn light">Don't save</button></form></div>
<p class="small muted">Import #${r.batchId}. Your ${rowWord === 'line' ? 'notes are' : 'file is'} kept with it either way.</p>`;
    return Promise.resolve(c.html(page('Check before saving', 'projects', body)));
  }

  app.post('/:code/visits/:id{[0-9]+}/paste', withVisit(async (c, p, v) => {
    const f = (await c.req.parseBody()) as Form;
    const notes = (f.notes ?? '').replace(/\r\n/g, '\n');
    const source = f.source || 'tape';
    if (!notes.trim()) return c.redirect(say(visitUrl(p, v.id), 'err', 'The notes box was empty.'));
    return previewPage(c, p, v, await checkPaste(pool, p.id, notes, source), 'line', source, notes);
  }));

  app.post('/:code/visits/:id{[0-9]+}/excel', withVisit(async (c, p, v) => {
    const body = await c.req.parseBody();
    const file = body.file;
    const source = String(body.source || 'tape');
    if (!(file instanceof File) || file.size === 0) return c.redirect(say(visitUrl(p, v.id), 'err', 'Pick a file to upload.'));
    if (file.size > MAX_UPLOAD) return c.redirect(say(visitUrl(p, v.id), 'err', 'That file is over 5 MB.'));
    const r = await checkExcel(pool, p.id, file, source);
    if ('fileError' in r) return c.redirect(say(visitUrl(p, v.id), 'err', r.fileError));
    return previewPage(c, p, v, r, 'row', source);
  }));

  app.post('/:code/visits/:id{[0-9]+}/imports/:batch{[0-9]+}/save', withVisit(async (c, p, v) => {
    const f = (await c.req.parseBody()) as Form;
    const r = await saveBatch(pool, p.id, v.id, Number(c.req.param('batch')), f.source || 'tape');
    if ('gone' in r) return c.redirect(say(visitUrl(p, v.id), 'err', r.gone));
    if ('errors' in r) return visitPage(c, p, v, html`${errorsHtml(r.errors, 'row')}<p class="small muted">The project changed since the check (for example a room with that name was added).</p>`);
    const k = r.counts;
    const parts = [[k.spaces, 'room'], [k.measurements, 'measurement'], [k.observations, 'problem'], [k.vendors_new, 'new vendor'], [k.vendor_trades, 'vendor trade']]
      .filter(([n]) => n).map(([n, w]) => `${n} ${w}${n === 1 ? '' : 's'}`);
    return c.redirect(say(visitUrl(p, v.id), 'ok', `Saved: ${parts.join(', ') || 'nothing'} (import #${c.req.param('batch')}).`));
  }));

  app.post('/:code/visits/:id{[0-9]+}/imports/:batch{[0-9]+}/discard', withVisit(async (c, p, v) => {
    await discardBatch(pool, p.id, Number(c.req.param('batch')));
    return c.redirect(say(visitUrl(p, v.id), 'ok', `Not saved. The text stays in import #${c.req.param('batch')}.`));
  }));

  // ------------------------------------------------------------ one at a time

  const one = (kind: 'room' | 'measurement' | 'problem') => withVisit(async (c, p, v) => {
    const f = (await c.req.parseBody()) as Form;
    const inp: IntakeInput = emptyInput();
    const source = f.source || 'tape';
    if (kind === 'room') inp.spaces.push({ row: 1, name: f.name, space_type: f.space_type, floor_label: f.floor_label, length: f.length, width: f.width, height: f.height });
    if (kind === 'measurement') inp.measurements.push({ row: 1, space: f.space, element_type: f.element_type, element_label: f.element_label, dimension: f.dimension, value: f.value, source, notes: f.notes });
    if (kind === 'problem') inp.observations.push({ row: 1, space: f.space, category: f.category, severity: f.severity, description: f.description, location_detail: f.location_detail, action_needed: f.action_needed });
    const typed = Object.entries(f).filter(([k, x]) => typeof x === 'string' && x.trim() && k !== 'source').map(([k, x]) => `${k}: ${x}`).join('\n');
    const errors = await saveOne(pool, p.id, v.id, inp, source, `${kind}\n${typed}`);
    if (errors.length) return visitPage(c, p, v, html`<div class="err">Not saved: ${errors.map((e) => `${e.field ? `${e.field}: ` : ''}${e.message}`).join('; ')}</div>`,
      { ...f, notes: '', notes_m: f.notes ?? '' });
    return c.redirect(say(visitUrl(p, v.id), 'ok', `${kind[0].toUpperCase()}${kind.slice(1)} added.`));
  });
  app.post('/:code/visits/:id{[0-9]+}/add-room', one('room'));
  app.post('/:code/visits/:id{[0-9]+}/add-measurement', one('measurement'));
  app.post('/:code/visits/:id{[0-9]+}/add-problem', one('problem'));
}
