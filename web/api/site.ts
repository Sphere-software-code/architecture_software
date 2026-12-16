// Site visits, rooms, measurements and problems, with paste and Excel (moved from web/visits.ts, web/rooms.ts and
// web/intake-web.ts). Each trip to site is a visit; measurements and problems are recorded against a visit, by pasting
// shorthand notes, uploading the Excel template, or one at a time. Rooms, measurements and problems are also listed
// across the whole project.
import type { Context, Hono } from 'hono';
import type pg from 'pg';
import type { ApiDeps } from '../api.ts';
import { allowed } from '../../scripts/lib/vocab.ts';
import { parseLength } from '../../scripts/lib/length.ts';
import { today } from '../../scripts/lib/cli.ts';
import { emptyInput, type IntakeInput } from '../../scripts/lib/intake.ts';
import { str } from '../data.ts';
import { dbMessage } from '../ui.ts';
import { checkExcel, checkPaste, discardBatch, intakeExamples, saveBatch, saveOne, type Checked } from '../lib/site-intake.ts';
import { todosTickedBy } from '../todo-links.ts';
import { fail, formOf, notFound, vocabOf, withProject, type Form, type Row } from './lib.ts';

/** A stored value as shown: 'in_progress' -> 'In progress' (as words() in app/src/ui.tsx). */
const words = (s: string | null | undefined) => (s ?? '').replaceAll('_', ' ').replace(/^./, (ch) => ch.toUpperCase());
/** One checked row's problem as a sentence: "Name is required." or "Value: \"12x\" could not be read as a length." */
const rowProblem = (e: { field?: string; message: string }) =>
  e.field ? (e.message === 'required' ? `${words(e.field)} is required.` : `${words(e.field)}: ${e.message}.`) : `${e.message}.`;
const MAX_UPLOAD = 5 * 1024 * 1024;
const SEVERITY_ORDER = `array_position(ARRAY['critical','high','medium','low'], o.severity)`;
const num = (x: unknown) => (x == null ? null : Number(x));

/** A measurement as the screens show it (the visit's own list, a room's, the project's). */
const measurementOut = (m: Row) => ({
  id: Number(m.id), room: (m.room ?? null) as string | null, element_type: m.element_type as string, element_label: (m.element_label ?? null) as string | null,
  dimension: m.dimension as string, value_mm: Number(m.value_mm), raw_text: m.raw_text as string, source: m.source as string, notes: (m.notes ?? null) as string | null,
  method: (m.method ?? null) as string | null, intake_batch_id: num(m.intake_batch_id), site_visit_id: Number(m.site_visit_id), visit_date: (m.visit_date ?? null) as string | null,
});
/** A problem (observation) as the screens show it. */
const problemOut = (o: Row) => ({
  id: Number(o.id), room: (o.room ?? null) as string | null, category: o.category as string, severity: o.severity as string, description: o.description as string,
  location_detail: (o.location_detail ?? null) as string | null, action_needed: (o.action_needed ?? null) as string | null, status: o.status as string,
  site_visit_id: Number(o.site_visit_id), visit_date: (o.visit_date ?? null) as string | null,
  // The task that fixes it (migration 010): that task can't be done while the problem is open.
  task: o.task_no == null ? null : { no: Number(o.task_no), name: o.task_name as string, status: o.task_status as string },
});

const measurementsSql = (where: string) => `
  SELECT m.*, s.name AS room, v.visit_date FROM measurement m JOIN site_visit v ON v.id = m.site_visit_id LEFT JOIN space s ON s.id = m.space_id
   WHERE m.project_id = $1 ${where} ORDER BY s.name NULLS LAST, m.element_type = 'room' DESC, m.element_label NULLS FIRST, m.dimension, v.visit_date`;
const problemsSql = (where: string) => `
  SELECT o.*, s.name AS room, v.visit_date, t.task_no, t.name AS task_name, t.status AS task_status
    FROM observation o JOIN site_visit v ON v.id = o.site_visit_id LEFT JOIN space s ON s.id = o.space_id LEFT JOIN task t ON t.id = o.task_id
   WHERE o.project_id = $1 ${where} ORDER BY o.status IN ('resolved','wont_fix'), ${SEVERITY_ORDER}, v.visit_date, o.id`;

export function siteApi(api: Hono, { pool }: ApiDeps): void {
  /** The tasks a problem can be linked to: the open ones (a finished task can't take an open problem). */
  const fixTasks = async (projectId: unknown) => (await pool.query(`SELECT task_no, name FROM task
      WHERE project_id = $1 AND status NOT IN ('done', 'verified', 'cancelled') ORDER BY task_no`, [projectId])).rows as { task_no: number; name: string }[];
  const people = async () => (await pool.query('SELECT id::int, full_name FROM person WHERE is_active ORDER BY full_name')).rows as { id: number; full_name: string }[];
  /** What the visit form needs: today's date, the purposes and who can lead it. */
  const visitForm = async () => ({ today: today(), purposes: allowed(await vocabOf(pool), 'site_visit.purpose'), people: await people() });
  const visitValues = (f: Form) => [str(f, 'visit_date'), f.purpose || 'survey', str(f, 'led_by_person_id'), str(f, 'attendees'), str(f, 'notes')];

  async function getVisit(p: Row, id: string) {
    return (await pool.query(`SELECT v.*, pe.full_name AS led_by, b.method AS entered_by, b.id AS batch_no
      FROM site_visit v LEFT JOIN person pe ON pe.id = v.led_by_person_id LEFT JOIN intake_batch b ON b.id = v.intake_batch_id
      WHERE v.project_id = $1 AND v.id = $2`, [p.id, id])).rows[0] as Row | undefined;
  }
  // Every visit route below needs the project and the visit.
  const withVisit = (handler: (c: Context, p: Row, v: Row) => Promise<Response>) => withProject(pool, async (c, p) => {
    const v = await getVisit(p, c.req.param('id')!);
    return v ? handler(c, p, v) : notFound(c, 'That site visit');
  });

  // ------------------------------------------------------------ visits: list + add

  api.get('/projects/:code/visits', withProject(pool, async (c, p) => {
    const rows = (await pool.query(`
      SELECT v.*, pe.full_name AS led_by,
             (SELECT count(*) FROM measurement m WHERE m.site_visit_id = v.id)::int AS measurements,
             (SELECT count(*) FROM observation o WHERE o.site_visit_id = v.id)::int AS problems
        FROM site_visit v LEFT JOIN person pe ON pe.id = v.led_by_person_id
       WHERE v.project_id = $1 ORDER BY v.visit_date DESC, v.id DESC`, [p.id])).rows as Row[];
    return c.json({
      visits: rows.map((v) => ({ id: Number(v.id), visit_date: v.visit_date as string, purpose: v.purpose as string, led_by: (v.led_by ?? null) as string | null,
        attendees: (v.attendees ?? null) as string | null, measurements: v.measurements as number, problems: v.problems as number })),
      form: await visitForm(),
    });
  }));

  api.post('/projects/:code/visits', withProject(pool, async (c, p) => {
    const f = await formOf(c);
    try {
      const id = (await pool.query(`INSERT INTO site_visit (project_id, visit_date, purpose, led_by_person_id, attendees, notes)
        VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`, [p.id, ...visitValues(f)])).rows[0].id;
      // A visit of the right purpose ticks the to-dos that wait for one (migration 009): say which.
      const ticked = await todosTickedBy(pool, { site_visit_id: Number(id) });
      return c.json({ id: Number(id), ok: `Site visit added. Now record what you found.${ticked.length ? ` This visit ticked off ${ticked.join('; ')}.` : ''}` }, 201);
    } catch (e) {
      return fail(c, e);
    }
  }));

  // ------------------------------------------------------------ one visit

  api.get('/projects/:code/visits/:id{[0-9]+}', withVisit(async (c, p, v) => {
    const vocab = await vocabOf(pool);
    const rooms = (await pool.query('SELECT id, name FROM space WHERE project_id = $1 ORDER BY name', [p.id])).rows as Row[];
    const ms = (await pool.query(`
      SELECT m.*, s.name AS room, b.method FROM measurement m LEFT JOIN space s ON s.id = m.space_id LEFT JOIN intake_batch b ON b.id = m.intake_batch_id
       WHERE m.site_visit_id = $1 ORDER BY s.name NULLS LAST, m.element_type = 'room' DESC, m.element_label NULLS FIRST, m.id`, [v.id])).rows as Row[];
    const obs = (await pool.query(`
      SELECT o.*, s.name AS room, b.method FROM observation o LEFT JOIN space s ON s.id = o.space_id LEFT JOIN intake_batch b ON b.id = o.intake_batch_id
       WHERE o.site_visit_id = $1 ORDER BY array_position(ARRAY['critical','high','medium','low'], o.severity), o.id`, [v.id])).rows as Row[];
    return c.json({
      visit: {
        id: Number(v.id), visit_date: v.visit_date as string, purpose: v.purpose as string, led_by_person_id: num(v.led_by_person_id), led_by: (v.led_by ?? null) as string | null,
        attendees: (v.attendees ?? null) as string | null, notes: (v.notes ?? null) as string | null, entered_by: (v.entered_by ?? null) as string | null, batch_no: num(v.batch_no),
      },
      measurements: ms.map(measurementOut), problems: obs.map(problemOut), rooms: rooms.map((r) => r.name as string),
      form: {
        ...(await visitForm()), sources: allowed(vocab, 'measurement.source'), spaceTypes: allowed(vocab, 'space.space_type'),
        elementTypes: allowed(vocab, 'measurement.element_type'), dimensions: allowed(vocab, 'measurement.dimension'),
        categories: allowed(vocab, 'observation.category'), severities: allowed(vocab, 'observation.severity'),
      },
      examples: await intakeExamples(pool),
    });
  }));

  api.post('/projects/:code/visits/:id{[0-9]+}/edit', withVisit(async (c, _p, v) => {
    const f = await formOf(c);
    try {
      await pool.query('UPDATE site_visit SET visit_date=$1, purpose=$2, led_by_person_id=$3, attendees=$4, notes=$5 WHERE id=$6', [...visitValues(f), v.id]);
      return c.json({ ok: 'Changes saved.' });
    } catch (e) {
      return fail(c, e);
    }
  }));

  api.post('/projects/:code/visits/:id{[0-9]+}/delete', withVisit(async (c, _p, v) => {
    try {
      await pool.query('DELETE FROM site_visit WHERE id = $1', [v.id]);
      return c.json({ ok: 'Site visit deleted.' });
    } catch {
      return fail(c, "This visit has records linked to it, so it can't be deleted.");
    }
  }));

  for (const [what, table] of [['measurement', 'measurement'], ['problem', 'observation']] as const) {
    api.post(`/projects/:code/visits/:id{[0-9]+}/delete-${what}/:row{[0-9]+}`, withVisit(async (c, _p, v) => {
      try {
        const r = await pool.query(`DELETE FROM ${table} WHERE id = $1 AND site_visit_id = $2`, [c.req.param('row'), v.id]);
        return c.json({ ok: r.rowCount ? `${words(what)} deleted.` : `That ${what} is not on this visit.` });
      } catch (e) {
        const linked = (e as { code?: string }).code === '23503';
        return fail(c, linked ? `That ${what} has photos, approvals or a task linked to it, so it can't be deleted.` : e);
      }
    }));
  }

  // ------------------------------------------------------------ paste and Excel: check → preview → save or discard
  // A check answers 200 with what it found: { batchId, plan, errors, assumptions, rowWord, source }. With errors the
  // batch is kept (rejected) and nothing can be saved; without, the screen shows the preview with Save / Don't save.

  const checked = (c: Context, r: Checked, rowWord: 'row' | 'line', source: string) => c.json({ ...r, rowWord, source });

  api.post('/projects/:code/visits/:id{[0-9]+}/paste', withVisit(async (c, p) => {
    const f = await formOf(c);
    const notes = (f.notes ?? '').replace(/\r\n/g, '\n');
    const source = f.source || 'tape';
    if (!notes.trim()) return fail(c, 'Paste or type your notes first.');
    return checked(c, await checkPaste(pool, p.id, notes, source), 'line', source);
  }));

  api.post('/projects/:code/visits/:id{[0-9]+}/excel', withVisit(async (c, p) => {
    const body = await c.req.parseBody().catch(() => ({} as Record<string, unknown>));
    const file = body.file;
    const source = String(body.source || 'tape');
    if (!(file instanceof File) || file.size === 0) return fail(c, 'Select a file to upload.');
    if (file.size > MAX_UPLOAD) return fail(c, 'That file is larger than 5 MB.', 413);
    const r = await checkExcel(pool, p.id, file, source);
    if ('fileError' in r) return fail(c, r.fileError);
    return checked(c, r, 'row', source);
  }));

  // Save answers { ok } or, when the project changed since the check, 200 { errors } (nothing saved, batch rejected).
  api.post('/projects/:code/visits/:id{[0-9]+}/imports/:batch{[0-9]+}/save', withVisit(async (c, p, v) => {
    const f = await formOf(c);
    const r = await saveBatch(pool, p.id, v.id, Number(c.req.param('batch')), f.source || 'tape');
    if ('gone' in r) return fail(c, r.gone);
    if ('errors' in r) return c.json({ errors: r.errors });
    const k = r.counts;
    const parts = [[k.spaces, 'room'], [k.measurements, 'measurement'], [k.observations, 'problem'], [k.vendors_new, 'new vendor'], [k.vendor_trades, 'vendor trade']]
      .filter(([n]) => n).map(([n, w]) => `${n} ${w}${n === 1 ? '' : 's'}`);
    return c.json({ ok: `${parts.length ? `Saved ${parts.join(', ')}` : 'Nothing to save'} (import #${c.req.param('batch')}).` });
  }));

  api.post('/projects/:code/visits/:id{[0-9]+}/imports/:batch{[0-9]+}/discard', withVisit(async (c, p) => {
    await discardBatch(pool, p.id, Number(c.req.param('batch')));
    return c.json({ ok: `Discarded. Nothing was saved, and the text is kept in import #${c.req.param('batch')}.` });
  }));

  // ------------------------------------------------------------ one at a time

  const one = (kind: 'room' | 'measurement' | 'problem') => withVisit(async (c, p, v) => {
    const f = await formOf(c);
    const inp: IntakeInput = emptyInput();
    const source = f.source || 'tape';
    if (kind === 'room') inp.spaces.push({ row: 1, name: f.name, space_type: f.space_type, floor_label: f.floor_label, length: f.length, width: f.width, height: f.height });
    if (kind === 'measurement') inp.measurements.push({ row: 1, space: f.space, element_type: f.element_type, element_label: f.element_label, dimension: f.dimension, value: f.value, source, notes: f.notes });
    if (kind === 'problem') inp.observations.push({ row: 1, space: f.space, category: f.category, severity: f.severity, description: f.description, location_detail: f.location_detail, action_needed: f.action_needed });
    const typed = Object.entries(f).filter(([k, x]) => typeof x === 'string' && x.trim() && k !== 'source').map(([k, x]) => `${k}: ${x}`).join('\n');
    try {
      const errors = await saveOne(pool, p.id, v.id, inp, source, `${kind}\n${typed}`);
      if (errors.length) return fail(c, `${words(kind)} not added. ${errors.map(rowProblem).join(' ')}`);
    } catch (e) {
      return fail(c, e);
    }
    return c.json({ ok: `${kind[0].toUpperCase()}${kind.slice(1)} added.` });
  });
  api.post('/projects/:code/visits/:id{[0-9]+}/add-room', one('room'));
  api.post('/projects/:code/visits/:id{[0-9]+}/add-measurement', one('measurement'));
  api.post('/projects/:code/visits/:id{[0-9]+}/add-problem', one('problem'));

  // ------------------------------------------------------------ rooms

  api.get('/projects/:code/rooms', withProject(pool, async (c, p) => {
    const rows = (await pool.query(`
      SELECT s.*, (SELECT count(*) FROM measurement m WHERE m.space_id = s.id)::int AS measurements,
             (SELECT count(*) FROM observation o WHERE o.space_id = s.id AND o.status IN ('open','in_progress'))::int AS open_problems
        FROM space s WHERE s.project_id = $1 ORDER BY s.floor_label NULLS FIRST, s.name`, [p.id])).rows as Row[];
    const total = rows.reduce((a, r) => a + Number(r.area_sqft ?? 0), 0);
    const lastVisit = (await pool.query('SELECT id, visit_date FROM site_visit WHERE project_id = $1 ORDER BY visit_date DESC, id DESC LIMIT 1', [p.id])).rows[0] as Row | undefined;
    return c.json({
      rooms: rows.map((r) => ({ id: Number(r.id), name: r.name as string, space_type: (r.space_type ?? null) as string | null, floor_label: (r.floor_label ?? null) as string | null,
        length_mm: num(r.length_mm), width_mm: num(r.width_mm), height_mm: num(r.height_mm), area_sqft: num(r.area_sqft),
        measurements: r.measurements as number, open_problems: r.open_problems as number })),
      total: Math.round(total * 100) / 100,
      lastVisit: lastVisit ? { id: Number(lastVisit.id), visit_date: lastVisit.visit_date as string } : null,
      examples: await intakeExamples(pool),
    });
  }));

  async function roomData(p: Row, id: string) {
    const r = (await pool.query('SELECT * FROM space WHERE project_id = $1 AND id = $2', [p.id, id])).rows[0] as Row | undefined;
    if (!r) return null;
    const vocab = await vocabOf(pool);
    const ms = (await pool.query(measurementsSql('AND m.space_id = $2'), [p.id, r.id])).rows as Row[];
    const obs = (await pool.query(problemsSql('AND o.space_id = $2'), [p.id, r.id])).rows as Row[];
    return {
      room: { id: Number(r.id), name: r.name as string, space_type: (r.space_type ?? null) as string | null, floor_label: (r.floor_label ?? null) as string | null,
        length_mm: num(r.length_mm), width_mm: num(r.width_mm), height_mm: num(r.height_mm), area_sqft: num(r.area_sqft), notes: (r.notes ?? null) as string | null },
      measurements: ms.map(measurementOut), problems: obs.map(problemOut),
      spaceTypes: allowed(vocab, 'space.space_type'), statuses: allowed(vocab, 'observation.status'), tasks: await fixTasks(p.id),
    };
  }

  api.get('/projects/:code/rooms/:id{[0-9]+}', withProject(pool, async (c, p) => {
    const d = await roomData(p, c.req.param('id')!);
    return d ? c.json(d) : notFound(c, 'That room');
  }));

  api.post('/projects/:code/rooms/:id{[0-9]+}', withProject(pool, async (c, p) => {
    const id = c.req.param('id')!;
    const f = await formOf(c);
    const mm: Record<string, number | null> = {};
    const bad: string[] = [];
    for (const k of ['length', 'width', 'height']) {
      const t = str(f, k);
      if (!t) { mm[k] = null; continue; }
      const r = parseLength(t);
      if ('error' in r) bad.push(`The ${k} ${r.error}.`); else mm[k] = r.mm;
    }
    if (bad.length) return fail(c, `Changes not saved. ${bad.join(' ')}`);
    try {
      await pool.query(`UPDATE space SET name=$1, space_type=$2, floor_label=$3, length_mm=$4, width_mm=$5, height_mm=$6, notes=$7 WHERE id=$8 AND project_id=$9`,
        [str(f, 'name'), str(f, 'space_type'), str(f, 'floor_label'), mm.length, mm.width, mm.height, str(f, 'notes'), id, p.id]);
      return c.json({ ok: 'Changes saved.' });
    } catch (e) {
      const msg = (e as { constraint?: string }).constraint === 'space_project_id_name_key' ? 'Another room already has that name.' : null;
      return fail(c, `Changes not saved. ${msg ?? dbMessage(e)}`);
    }
  }));

  // ------------------------------------------------------------ measurements, problems

  api.get('/projects/:code/measurements', withProject(pool, async (c, p) => {
    const ms = (await pool.query(measurementsSql(''), [p.id])).rows as Row[];
    return c.json({ measurements: ms.map(measurementOut) });
  }));

  api.get('/projects/:code/problems', withProject(pool, async (c, p) => {
    const all = c.req.query('all') === '1';
    const obs = (await pool.query(problemsSql(all ? '' : `AND o.status IN ('open','in_progress')`), [p.id])).rows as Row[];
    return c.json({ all, problems: obs.map(problemOut), statuses: allowed(await vocabOf(pool), 'observation.status'), tasks: await fixTasks(p.id) });
  }));

  // The task that fixes a problem: { task_no } ('' takes it off). The database refuses a finished task for an open problem.
  api.post('/projects/:code/problems/:id{[0-9]+}/task', withProject(pool, async (c, p) => {
    const f = await formOf(c);
    const no = str(f, 'task_no');
    if (no !== null && !/^\d+$/.test(no)) return fail(c, 'Select a task.');
    try {
      const t = no === null ? null
        : (await pool.query('SELECT id, task_no, name FROM task WHERE project_id = $1 AND task_no = $2', [p.id, no])).rows[0] as Row | undefined;
      if (no !== null && !t) return fail(c, `There is no task #${no} on this project.`);
      const r = await pool.query('UPDATE observation SET task_id = $1, updated_at = now() WHERE id = $2 AND project_id = $3', [t?.id ?? null, c.req.param('id'), p.id]);
      if (!r.rowCount) return notFound(c, 'That problem');
      return c.json({ ok: t ? `Problem linked to #${t.task_no} ${t.name}. That task can't be completed while the problem is open.` : 'Problem unlinked from its task.' });
    } catch (e) {
      return fail(c, e);
    }
  }));

  api.post('/projects/:code/problems/:id{[0-9]+}/status', withProject(pool, async (c, p) => {
    const f = await formOf(c);
    try {
      await pool.query('UPDATE observation SET status = $1 WHERE id = $2 AND project_id = $3', [f.status, c.req.param('id'), p.id]);
      return c.json({ ok: `Problem status changed to ${words(f.status)}.` });
    } catch (e) {
      return fail(c, e);
    }
  }));
}
