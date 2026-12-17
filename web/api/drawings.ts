// Drawings, revisions and design files (ported from web/drawings.ts and web/files.ts).
//
// The drawings register: each drawing sheet has revisions; only one revision at a time is issued for construction
// (GFC), and issuing a new one marks the old one superseded (database rule 6).
// Design files: upload any file to a project; the original is stored untouched, and a preview is made in the
// background (one at a time, web/file-service.ts) where the type allows. Files sit under the Drawings rules
// (web/shared.ts): who may change drawings may upload.
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { Readable } from 'node:stream';
import type { Context, Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type pg from 'pg';
import type { ApiDeps } from '../api.ts';
import { current } from '../access.ts';
import { str, tx } from '../data.ts';
import { dbMessage } from '../ui.ts';
import { MAX_UPLOAD_MB, fmtSize, uploadsIn } from '../file-service.ts';
import { extOf } from '../../scripts/lib/storage.ts';
import { KIND_TEXT, kindOf } from '../../scripts/lib/previews.ts';
import { allowed } from '../../scripts/lib/vocab.ts';
import { HAND_STATUSES, STATUS_TEXT, nextDrawingNumber, nextRevisionCode, parseDrawingName } from '../lib/drawings-names.ts';
import { fail, formOf, notFound, vocabOf, withProject, type Form, type Row } from './lib.ts';

/** A stored value as shown: 'project_lead' -> 'Project lead' (as words() in app/src/ui.tsx). */
const words = (s: string | null | undefined) => (s ?? '').replaceAll('_', ' ').replace(/^./, (ch) => ch.toUpperCase());

const MESSAGES: Record<string, string> = {
  drawing_project_id_number_key: 'Another drawing in this project already has that number.',
  drawing_number_check: 'The drawing needs a number, such as A-101.',
  drawing_discipline_check: 'Select a discipline from the list.',
  drawing_revision_drawing_id_revision_code_key: 'This drawing already has a revision with that code.',
  drawing_revision_revision_code_check: 'The revision needs a code, such as R0.',
};
const message = (e: unknown) => MESSAGES[(e as { constraint?: string }).constraint ?? ''] ?? dbMessage(e);

/** A change's body: multipart (uploads, with the old field names) or JSON. Fields as strings, files by field name. */
async function bodyOf(c: Context): Promise<{ f: Form; ups: (field: string) => File[] }> {
  if ((c.req.header('content-type') ?? '').startsWith('multipart/form-data')) {
    const body = await c.req.parseBody({ all: true });
    const f = Object.fromEntries(Object.entries(body).filter(([, v]) => typeof v === 'string')) as Form;
    return { f, ups: (field) => uploadsIn(body[field]) };
  }
  return { f: await formOf(c), ups: () => [] };
}

const iso = (t: unknown) => (t instanceof Date ? t.toISOString() : t == null ? null : String(t));

export function drawingsApi(api: Hono, { pool, files }: ApiDeps): void {
  const store = files.store;
  const P = '/projects/:code';

  async function lists(p: Row) {
    const [vocab, rooms, team] = await Promise.all([
      vocabOf(pool),
      pool.query('SELECT id, name FROM space WHERE project_id = $1 ORDER BY name', [p.id]),
      pool.query(`SELECT pe.id, pe.full_name, m.project_role FROM project_member m JOIN person pe ON pe.id = m.person_id
                   WHERE m.project_id = $1 AND m.left_on IS NULL ORDER BY pe.full_name`, [p.id]),
    ]);
    return {
      disciplines: allowed(vocab, 'drawing.discipline'),
      rooms: rooms.rows.map((r) => [String(r.id), r.name] as [string, string]),
      team: team.rows.map((r) => [String(r.id), `${r.full_name} (${words(r.project_role)})`] as [string, string]),
    };
  }
  const nFilesOf = async (p: Row) => Number((await pool.query('SELECT count(*) FROM file WHERE project_id = $1', [p.id])).rows[0].count);

  // ------------------------------------------------------------ register

  api.get(`${P}/drawings`, withProject(pool, async (c, p) => {
    const rows = (await pool.query(`
      SELECT d.id, d.number, d.title, d.discipline, s.name AS room,
             (SELECT count(*) FROM drawing_revision r WHERE r.drawing_id = d.id)::int AS revisions,
             latest.revision_code AS latest_code, latest.status AS latest_status,
             gfc.revision_code AS gfc_code, gfc.issued_at AS gfc_issued_at
        FROM drawing d LEFT JOIN space s ON s.id = d.space_id
        LEFT JOIN LATERAL (SELECT revision_code, status FROM drawing_revision r WHERE r.drawing_id = d.id ORDER BY r.created_at DESC, r.id DESC LIMIT 1) latest ON true
        LEFT JOIN LATERAL (SELECT revision_code, issued_at FROM drawing_revision r WHERE r.drawing_id = d.id AND r.status = 'issued_for_construction') gfc ON true
       WHERE d.project_id = $1 ORDER BY d.discipline, d.number`, [p.id])).rows as Row[];
    return c.json({
      drawings: rows.map((r) => ({
        id: Number(r.id), number: r.number as string, title: r.title as string, discipline: r.discipline as string, room: (r.room ?? null) as string | null,
        revisions: r.revisions, latest_code: r.latest_code ?? null, latest_status: r.latest_status ?? null,
        gfc_code: r.gfc_code ?? null, gfc_issued_at: iso(r.gfc_issued_at),
      })),
      nFiles: await nFilesOf(p),
      nextNo: nextDrawingNumber(rows.map((r) => String(r.number))),
      form: await lists(p),
    });
  }));

  // Add drawings: files (each becomes a drawing, or the next revision of the drawing its name points at), or no file
  // and a title. Answers the drawing to open when there is one.
  api.post(`${P}/drawings`, withProject(pool, async (c, p) => {
    const { f, ups: upsOf } = await bodyOf(c);
    const ups = upsOf('files');
    f.prepared_by_person_id = (await preparedBy(p, f)) ?? '';
    if (!ups.length) {
      // No file: number (or the next free one) and a title.
      if (!str(f, 'title')) return fail(c, 'Drawing not saved. Select the drawing file or enter a title.');
      try {
        const id = await tx(pool, async (cl) => {
          const all = (await cl.query('SELECT number FROM drawing WHERE project_id = $1', [p.id])).rows.map((r) => String(r.number));
          const d = (await cl.query(`INSERT INTO drawing (project_id, number, title, discipline, space_id, notes) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
            [p.id, str(f, 'number') ?? nextDrawingNumber(all), str(f, 'title'), f.discipline || 'interior', str(f, 'space_id'), str(f, 'notes')])).rows[0].id;
          await cl.query(`INSERT INTO drawing_revision (project_id, drawing_id, revision_code, prepared_by_person_id, change_note) VALUES ($1,$2,$3,$4,'First issue')`,
            [p.id, d, str(f, 'first_revision') ?? 'R0', str(f, 'prepared_by_person_id')]);
          return Number(d);
        });
        return c.json({ ok: 'Drawing added. Upload its file to the revision when it is ready.', id });
      } catch (e) {
        return fail(c, `Drawing not saved. ${message(e)}`);
      }
    }
    let saved;
    try {
      saved = [];
      for (const u of ups) saved.push(await files.save(p, u));
    } catch (e) {
      return fail(c, `Files not saved. ${dbMessage(e)}`);
    }
    try {
      const placed = await tx(pool, async (cl) => {
        const out: Placed[] = [];
        for (const sv of saved) out.push(await placeFile(cl, p, sv, f, saved.length === 1));
        return out;
      });
      const made = placed.filter((x) => x.created), revs = placed.filter((x) => !x.created && !x.skipped), same = placed.filter((x) => x.skipped);
      const msg = [made.length ? `Added ${made.map((x) => `${x.number} (${x.code})`).join(', ')}.` : '',
        revs.length ? `Added revision${revs.length > 1 ? 's' : ''} ${revs.map((x) => `${x.number} ${x.code}`).join(', ')}.` : '',
        same.length ? `${same.map((x) => x.number).join(', ')} ${same.length > 1 ? 'are' : 'is'} already on the register.` : '',
        'Previews are being generated.'].filter(Boolean).join(' ');
      return c.json({ ok: msg, id: placed.length === 1 ? Number(placed[0].drawingId) : null });
    } catch (e) {
      return fail(c, `Not added to the register. ${message(e)} The file${saved.length > 1 ? 's are' : ' is'} kept under Files.`);
    }
  }));

  // A file already uploaded, put on the register in one press (from the file's page).
  api.post(`${P}/drawings/from-file/:fid{[0-9]+}`, withProject(pool, async (c, p) => {
    const file = (await pool.query('SELECT id, original_filename FROM file WHERE project_id = $1 AND id = $2', [p.id, c.req.param('fid')])).rows[0];
    if (!file) return notFound(c, 'That file');
    const f: Form = { discipline: 'interior', prepared_by_person_id: (await preparedBy(p, {} as Form)) ?? '' };
    try {
      const r = await tx(pool, (cl) => placeFile(cl, p, { id: Number(file.id), name: file.original_filename }, f));
      return c.json({ id: Number(r.drawingId), ok: r.skipped ? 'That file is already on this drawing.'
        : r.created ? `Added as ${r.number} (${r.code}). Check the number and title under Edit drawing.` : `Added as revision ${r.code} of ${r.number}.` });
    } catch (e) {
      return fail(c, message(e));
    }
  }));

  type Placed = { drawingId: number; number: string; code: string; created: boolean; skipped?: boolean };
  /**
   * One file onto the register. If its name (or the form) gives a number already on the register, it becomes that
   * drawing's next revision; otherwise it is a new drawing with its first revision. Revisions start as drafts.
   */
  async function placeFile(cl: pg.PoolClient, p: Row, file: { id: number; name: string }, o: Form, one = false): Promise<Placed> {
    const parsed = parseDrawingName(file.name);
    const number = (one ? str(o, 'number') : undefined) ?? parsed.number;
    const wantRev = (one ? str(o, 'first_revision') : undefined) ?? parsed.revision;
    const prepared = str(o, 'prepared_by_person_id');
    const existing = number ? (await cl.query('SELECT id, number FROM drawing WHERE project_id = $1 AND upper(number) = upper($2)', [p.id, number])).rows[0] : undefined;
    if (existing) {
      const revs = (await cl.query('SELECT revision_code, file_id FROM drawing_revision WHERE drawing_id = $1 ORDER BY created_at DESC, id DESC', [existing.id])).rows;
      if (revs.some((r) => Number(r.file_id) === file.id)) return { drawingId: existing.id, number: existing.number, code: '', created: false, skipped: true };
      const taken = new Set(revs.map((r) => String(r.revision_code).toUpperCase()));
      let code = wantRev && !taken.has(wantRev.toUpperCase()) ? wantRev : nextRevisionCode(revs[0]?.revision_code) || `R${revs.length}`;
      while (taken.has(code.toUpperCase())) code = nextRevisionCode(code) || `${code}+`;
      await cl.query(`INSERT INTO drawing_revision (project_id, drawing_id, revision_code, prepared_by_person_id, change_note, file_id) VALUES ($1,$2,$3,$4,$5,$6)`,
        [p.id, existing.id, code, prepared, `New file: ${file.name}`, file.id]);
      return { drawingId: existing.id, number: existing.number, code, created: false };
    }
    const all = (await cl.query('SELECT number FROM drawing WHERE project_id = $1', [p.id])).rows.map((r) => String(r.number));
    const num = number ?? nextDrawingNumber(all);
    const title = (one ? str(o, 'title') : undefined) ?? parsed.title;
    const code = wantRev ?? 'R0';
    const d = (await cl.query(`INSERT INTO drawing (project_id, number, title, discipline, space_id, notes) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [p.id, num, title, o.discipline || 'interior', str(o, 'space_id'), one ? str(o, 'notes') : null])).rows[0].id;
    await cl.query(`INSERT INTO drawing_revision (project_id, drawing_id, revision_code, prepared_by_person_id, change_note, file_id) VALUES ($1,$2,$3,$4,'First issue',$5)`,
      [p.id, d, code, prepared, file.id]);
    return { drawingId: Number(d), number: num, code, created: true };
  }

  /** Who prepared it: the form's choice, else the person adding it when they are on the team. */
  async function preparedBy(p: Row, f: Form) {
    if (str(f, 'prepared_by_person_id')) return str(f, 'prepared_by_person_id');
    const me = current()?.me.id;
    if (!me) return undefined;
    return (await pool.query('SELECT 1 FROM project_member WHERE project_id = $1 AND person_id = $2 AND left_on IS NULL', [p.id, me])).rowCount ? String(me) : undefined;
  }

  // ------------------------------------------------------------ one drawing

  api.get(`${P}/drawings/:id{[0-9]+}`, withProject(pool, async (c, p) => {
    const d = (await pool.query(`SELECT d.*, s.name AS room FROM drawing d LEFT JOIN space s ON s.id = d.space_id WHERE d.project_id = $1 AND d.id = $2`,
      [p.id, c.req.param('id')])).rows[0] as Row | undefined;
    if (!d) return notFound(c, 'That drawing');
    const revs = (await pool.query(`
      SELECT r.*, pe.full_name AS prepared_by, fl.original_filename AS file_name, fl.preview_status AS file_status
        FROM drawing_revision r LEFT JOIN person pe ON pe.id = r.prepared_by_person_id LEFT JOIN file fl ON fl.id = r.file_id
       WHERE r.drawing_id = $1 ORDER BY r.created_at DESC, r.id DESC`, [d.id])).rows as Row[];
    // The project's files, newest first, to attach to a revision (DWG and PDF first: what a drawing usually is).
    const fileList = ((await pool.query(`SELECT id, original_filename FROM file WHERE project_id = $1
        ORDER BY (lower(original_filename) ~ '\\.(dwg|pdf|dxf)$') DESC, uploaded_at DESC, id DESC`, [p.id])).rows as Row[])
      .map((x) => [String(x.id), x.original_filename] as [string, string]);
    return c.json({
      drawing: {
        id: Number(d.id), number: d.number as string, title: d.title as string, discipline: d.discipline as string,
        space_id: d.space_id == null ? null : Number(d.space_id), room: (d.room ?? null) as string | null, notes: (d.notes ?? null) as string | null,
      },
      revisions: revs.map((r) => ({
        id: Number(r.id), revision_code: r.revision_code as string, status: r.status as string,
        file_id: r.file_id == null ? null : Number(r.file_id), file_name: (r.file_name ?? null) as string | null, file_status: (r.file_status ?? null) as string | null,
        change_note: (r.change_note ?? null) as string | null, prepared_by: (r.prepared_by ?? null) as string | null,
        created_at: iso(r.created_at), issued_at: iso(r.issued_at),
      })),
      files: fileList,
      form: await lists(p),
    });
  }));

  api.post(`${P}/drawings/:id{[0-9]+}`, withProject(pool, async (c, p) => {
    const id = c.req.param('id');
    const f = await formOf(c);
    if (!str(f, 'title')) return fail(c, 'Changes not saved. The drawing needs a title.');
    try {
      await pool.query(`UPDATE drawing SET number=$1, title=$2, discipline=$3, space_id=$4, notes=$5 WHERE id=$6 AND project_id=$7`,
        [str(f, 'number') ?? '', str(f, 'title'), f.discipline, str(f, 'space_id'), str(f, 'notes'), id, p.id]);
      return c.json({ ok: 'Changes saved.' });
    } catch (e) {
      return fail(c, `Changes not saved. ${message(e)}`);
    }
  }));

  api.post(`${P}/drawings/:id{[0-9]+}/delete`, withProject(pool, async (c, p) => {
    const id = c.req.param('id');
    try {
      const gone = await tx(pool, async (cl) => {
        if (!(await cl.query('SELECT 1 FROM drawing WHERE id = $1 AND project_id = $2 FOR UPDATE', [id, p.id])).rowCount) return null;
        const issued = (await cl.query(`SELECT 1 FROM drawing_revision WHERE drawing_id = $1 AND project_id = $2 AND status IN ('issued_for_construction','superseded')`, [id, p.id])).rowCount;
        if (issued) return false;
        await cl.query('DELETE FROM drawing_revision WHERE drawing_id = $1 AND project_id = $2', [id, p.id]);
        await cl.query('DELETE FROM drawing WHERE id = $1 AND project_id = $2', [id, p.id]);
        return true;
      });
      if (gone === null) return notFound(c, 'That drawing');
      return gone ? c.json({ ok: 'Drawing deleted.' }) : fail(c, 'A revision of this drawing has been issued for construction, so the drawing stays in the register.');
    } catch (e) {
      return fail(c, `Drawing not deleted. ${message(e)}`);
    }
  }));

  // ------------------------------------------------------------ revisions

  // Add a revision: multipart with an optional `file`, or a `file_id` already uploaded.
  api.post(`${P}/drawings/:id{[0-9]+}/revisions`, withProject(pool, async (c, p) => {
    const id = c.req.param('id');
    const { f, ups } = await bodyOf(c);
    f.prepared_by_person_id = (await preparedBy(p, f)) ?? '';
    const up = ups('file')[0];
    try {
      if (up) f.file_id = String((await files.save(p, up)).id);
      await pool.query(`INSERT INTO drawing_revision (project_id, drawing_id, revision_code, prepared_by_person_id, change_note, file_id) VALUES ($1,$2,$3,$4,$5,$6)`,
        [p.id, id, str(f, 'revision_code') ?? '', str(f, 'prepared_by_person_id'), str(f, 'change_note'), str(f, 'file_id')]);
      return c.json({ ok: `Revision ${str(f, 'revision_code')} added as a draft.` });
    } catch (e) {
      return fail(c, `Revision not added. ${message(e)}`);
    }
  }));

  // Attach a file to a revision. One not on site yet can take any file; an issued one only fills a missing file
  // (sets issued before files could be uploaded), never swaps the file it went to site with.
  api.post(`${P}/drawings/:id{[0-9]+}/revisions/:rev{[0-9]+}/file`, withProject(pool, async (c, p) => {
    const id = c.req.param('id');
    const { f, ups } = await bodyOf(c);
    const up = ups('file')[0];
    if (!up && !str(f, 'file_id')) return fail(c, 'Select a file to attach.');
    try {
      const rev = (await pool.query(`SELECT 1 FROM drawing_revision WHERE project_id = $1 AND drawing_id = $2 AND id = $3
          AND (status IN ('draft','for_review','approved') OR file_id IS NULL)`, [p.id, id, c.req.param('rev')])).rowCount;
      if (!rev) return fail(c, 'An issued revision keeps the file it was issued with.');
      if (up) f.file_id = String((await files.save(p, up)).id);
      const r = await pool.query(`UPDATE drawing_revision SET file_id = $4 WHERE project_id = $1 AND drawing_id = $2 AND id = $3
          AND (status IN ('draft','for_review','approved') OR file_id IS NULL)`,
        [p.id, id, c.req.param('rev'), str(f, 'file_id')]);
      return r.rowCount ? c.json({ ok: up ? 'File attached. Its preview is being generated.' : 'File attached.' })
        : fail(c, 'An issued revision keeps the file it was issued with.');
    } catch (e) {
      return fail(c, message(e));
    }
  }));

  api.post(`${P}/drawings/:id{[0-9]+}/revisions/:rev{[0-9]+}/status`, withProject(pool, async (c, p) => {
    const { id, rev } = c.req.param() as { id: string; rev: string };
    const f = await formOf(c);
    if (!HAND_STATUSES.includes(f.status)) return fail(c, 'Use "Issue for construction" to put a revision on site.');
    const n = (await pool.query(`UPDATE drawing_revision SET status = $1 WHERE id = $2 AND drawing_id = $3 AND project_id = $4 AND status = ANY($5)`,
      [f.status, rev, id, p.id, HAND_STATUSES])).rowCount;
    return n ? c.json({ ok: `Status changed to ${STATUS_TEXT[f.status]}.` }) : fail(c, "That revision has been issued, so its status can't be changed.");
  }));

  api.post(`${P}/drawings/:id{[0-9]+}/revisions/:rev{[0-9]+}/issue`, withProject(pool, async (c, p) => {
    const { id, rev } = c.req.param() as { id: string; rev: string };
    try {
      const msg = await tx(pool, async (cl) => {
        const r = (await cl.query(`SELECT revision_code, status FROM drawing_revision WHERE id = $1 AND drawing_id = $2 AND project_id = $3`, [rev, id, p.id])).rows[0];
        if (!r || !HAND_STATUSES.includes(r.status)) return null;
        const old = (await cl.query(`SELECT revision_code FROM drawing_revision WHERE drawing_id = $1 AND status = 'issued_for_construction'`, [id])).rows[0];
        await cl.query('SELECT issue_for_construction($1)', [rev]);
        return `${r.revision_code} issued for construction.${old ? ` ${old.revision_code} is now superseded.` : ''}`;
      });
      return msg ? c.json({ ok: msg }) : fail(c, 'That revision has already been issued.');
    } catch (e) {
      return fail(c, message(e));
    }
  }));

  api.post(`${P}/drawings/:id{[0-9]+}/revisions/:rev{[0-9]+}/delete`, withProject(pool, async (c, p) => {
    const { id, rev } = c.req.param() as { id: string; rev: string };
    try {
      const n = (await pool.query(`DELETE FROM drawing_revision WHERE id = $1 AND drawing_id = $2 AND project_id = $3 AND status = 'draft'`, [rev, id, p.id])).rowCount;
      return n ? c.json({ ok: 'Draft revision deleted.' }) : fail(c, 'Only a draft revision can be deleted.');
    } catch (e) {
      return fail(c, `Revision not deleted. ${message(e)}`);
    }
  }));

  // ------------------------------------------------------------ files

  const findFile = async (p: Row, id: string | undefined) => (await pool.query(
    `SELECT f.*, pe.full_name AS uploaded_by FROM file f LEFT JOIN person pe ON pe.id = f.uploaded_by_person_id WHERE f.project_id = $1 AND f.id = $2`,
    [p.id, id])).rows[0] as Row | undefined;
  const fileOut = (f: Row) => {
    const kind = kindOf(f.original_filename);
    return {
      id: Number(f.id), original_filename: f.original_filename as string, ext: extOf(f.original_filename).slice(1) || 'file',
      kind, kind_text: KIND_TEXT[kind], size: fmtSize(Number(f.size_bytes)), preview_status: f.preview_status as string,
      has_thumb: !!f.thumb_storage_key, uploaded_by: (f.uploaded_by ?? null) as string | null, uploaded_at: iso(f.uploaded_at),
    };
  };

  api.get(`${P}/files`, withProject(pool, async (c, p) => {
    const rows = (await pool.query(`SELECT f.*, pe.full_name AS uploaded_by FROM file f LEFT JOIN person pe ON pe.id = f.uploaded_by_person_id
        WHERE f.project_id = $1 ORDER BY f.uploaded_at DESC, f.id DESC`, [p.id])).rows as Row[];
    return c.json({ files: rows.map(fileOut), maxMb: MAX_UPLOAD_MB });
  }));

  // Upload: multipart, field `files` (several). Too big for one go: 413 with the old sentence.
  api.post(`${P}/files`, bodyLimit({ maxSize: MAX_UPLOAD_MB * 1024 * 1024,
    onError: (c) => c.json({ error: `The upload is larger than ${MAX_UPLOAD_MB} MB. Upload fewer files at a time.` }, 413) }),
  withProject(pool, async (c, p) => {
    const { ups } = await bodyOf(c);
    const list = ups('files');
    if (!list.length) return fail(c, 'Select at least one file.');
    const added: string[] = [];
    const already: string[] = [];
    try {
      for (const file of list) {
        const r = await files.save(p, file);
        if (r.existed) already.push(r.name === file.name ? r.name : `${file.name} (same as ${r.name})`);
        else added.push(r.name);
      }
    } catch (e) {
      return fail(c, dbMessage(e));
    }
    const msg = [added.length ? `${added.length} file${added.length > 1 ? 's' : ''} added.${added.some((n) => kindOf(n) !== 'other') ? ' Previews are being generated.' : ''}` : '',
      already.length ? `${already.join(', ')} ${already.length > 1 ? 'were' : 'was'} already uploaded.` : ''].filter(Boolean).join(' ');
    return added.length ? c.json({ ok: msg }) : fail(c, msg);
  }));

  api.get(`${P}/files/:id{[0-9]+}`, withProject(pool, async (c, p) => {
    const f = await findFile(p, c.req.param('id'));
    if (!f) return notFound(c, 'That file');
    const usedBy = (await pool.query(`SELECT d.id, d.number, d.title, r.revision_code FROM drawing_revision r JOIN drawing d ON d.id = r.drawing_id
        WHERE r.project_id = $1 AND r.file_id = $2 ORDER BY d.number, r.revision_code`, [p.id, f.id])).rows as Row[];
    return c.json({
      file: {
        ...fileOut(f), preview_kind: (f.preview_kind ?? null) as string | null, preview_note: (f.preview_note ?? null) as string | null,
        storage_key: f.storage_key as string, sha256: f.sha256 as string,
      },
      usedBy: usedBy.map((d) => ({ id: Number(d.id), number: d.number as string, title: d.title as string, revision_code: d.revision_code as string })),
    });
  }));

  api.post(`${P}/files/:id{[0-9]+}/retry`, withProject(pool, async (c, p) => {
    const f = await findFile(p, c.req.param('id'));
    if (!f) return notFound(c, 'That file');
    await pool.query(`UPDATE file SET preview_status = 'pending', preview_error = NULL, preview_note = NULL WHERE id = $1 AND preview_status IN ('failed', 'ready')`, [f.id]);
    files.queue(Number(f.id));
    return c.json({ ok: 'The preview is being generated again.' });
  }));

  // The bytes. Keys are named by content, so they never change: cache them for a year. Nothing served here may run
  // as a page (sandbox), and originals always download.
  async function send(c: Context, key: string | null, type: string, download?: string) {
    if (!key) return notFound(c, 'That file');
    let size: number;
    try { size = (await stat(store.path(key))).size; } catch { return c.text('This file is missing from storage.', 404); }
    const headers: Record<string, string> = {
      'Content-Type': type, 'Content-Length': String(size), 'Cache-Control': 'private, max-age=31536000, immutable',
      'Content-Security-Policy': "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox", 'X-Content-Type-Options': 'nosniff',
    };
    if (download) headers['Content-Disposition'] = `attachment; filename="${download.replace(/[^\x20-\x7e]|"/g, '_')}"; filename*=UTF-8''${encodeURIComponent(download)}`;
    return new Response(Readable.toWeb(createReadStream(store.path(key))) as ReadableStream, { headers });
  }
  const PREVIEW_TYPE: Record<string, string> = { '.png': 'image/png', '.webp': 'image/webp', '.dxf': 'application/octet-stream', '.ifc': 'application/octet-stream' };
  const typeOfKey = (k: string) => PREVIEW_TYPE[extOf(k)] ?? 'application/octet-stream';
  api.get(`${P}/files/:id{[0-9]+}/original`, withProject(pool, async (c, p) => {
    const f = await findFile(p, c.req.param('id'));
    return f ? send(c, f.storage_key, 'application/octet-stream', f.original_filename) : notFound(c, 'That file');
  }));
  api.get(`${P}/files/:id{[0-9]+}/preview`, withProject(pool, async (c, p) => {
    const f = await findFile(p, c.req.param('id'));
    return f && f.preview_status === 'ready' ? send(c, f.preview_storage_key, typeOfKey(f.preview_storage_key)) : notFound(c, 'That preview');
  }));
  api.get(`${P}/files/:id{[0-9]+}/thumb`, withProject(pool, async (c, p) => {
    const f = await findFile(p, c.req.param('id'));
    return f?.thumb_storage_key ? send(c, f.thumb_storage_key, typeOfKey(f.thumb_storage_key)) : notFound(c, 'That thumbnail');
  }));
}
