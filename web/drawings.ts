// Section 7: the drawings register. Each drawing sheet has revisions; only one revision at a time is
// issued for construction (GFC), and issuing a new one marks the old one superseded (database rule 6).
import type { Context, Hono } from 'hono';
import { html } from 'hono/html';
import type pg from 'pg';
import { allowed } from '../scripts/lib/vocab.ts';
import { type Form, type Row, findProject, str, tx } from './data.ts';
import { vocabOf } from './intake-web.ts';
import { drawingsSwitch } from './files.ts';
import { addButton, addDialog, dbMessage, errorBox, fmtTime, input, okBox, page, select, textarea, toolbar, type Html, projectBar } from './ui.ts';

const words = (s: string | null | undefined) => (s ?? '').replaceAll('_', ' ');
const STATUS_TEXT: Record<string, string> = {
  draft: 'draft', for_review: 'for review', approved: 'approved',
  issued_for_construction: 'GFC: on site', superseded: 'superseded',
};
/** Statuses a person sets by hand; GFC goes through issue_for_construction(), superseded follows from it. */
const HAND_STATUSES = ['draft', 'for_review', 'approved'];

const MESSAGES: Record<string, string> = {
  drawing_project_id_number_key: 'Another drawing in this project already has that number.',
  drawing_number_check: 'The drawing needs a number, like A-101.',
  drawing_discipline_check: 'Pick a discipline from the list.',
  drawing_revision_drawing_id_revision_code_key: 'This drawing already has a revision with that code.',
  drawing_revision_revision_code_check: 'The revision needs a code, like R0.',
};
const message = (e: unknown) => MESSAGES[(e as { constraint?: string }).constraint ?? ''] ?? dbMessage(e);

/** R0 → R1, P2 → P3; anything else gets no suggestion. */
export function nextRevisionCode(last: string | null | undefined): string {
  if (!last) return 'R0';
  const m = /^(.*?)(\d+)$/.exec(last.trim());
  return m ? `${m[1]}${Number(m[2]) + 1}` : '';
}

const CSS = html`<style>.rv{display:inline-flex;align-items:center;gap:6px;font-size:12.5px;font-weight:500;padding:2px 8px;border-radius:999px;background:var(--fill);color:var(--muted);white-space:nowrap}
.rv::before{content:"";width:6px;height:6px;border-radius:50%;background:currentColor}
.rv.for_review{background:var(--wait-soft);color:var(--wait)}.rv.approved{background:var(--accent-soft);color:var(--accent)}
.rv.issued_for_construction{background:var(--ok);color:#fff}.rv.superseded{text-decoration:line-through}
.behind{color:var(--warn);font-weight:600}</style>`;
const pill = (status: string) => html`<span class="rv ${status}">${STATUS_TEXT[status] ?? words(status)}</span>`;

export function addDrawingRoutes(app: Hono, pool: pg.Pool): void {
  const base = (p: Row) => `/projects/${encodeURIComponent(p.code)}`;
  const crumbs = (p: Row, extra?: Html) => projectBar(p, extra);
  const say = (url: string, kind: 'ok' | 'err', msg: string) => `${url}?${kind}=${encodeURIComponent(msg)}`;
  const withProject = (h: (c: Context, p: Row) => Promise<Response>) => async (c: Context) => {
    const p = await findProject(pool, c.req.param('code')!);
    return p ? h(c, p) : c.notFound();
  };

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

  const drawingFields = (l: Awaited<ReturnType<typeof lists>>, f: Form) => html`
${input('number', 'Number', f.number, { required: true, placeholder: 'A-101' })}${input('title', 'Title', f.title, { required: true, placeholder: 'Living room furniture layout' })}
${select('discipline', 'Discipline', l.disciplines, f.discipline || 'interior', { required: true })}
${select('space_id', 'Room', l.rooms, f.space_id, { blank: l.rooms.length ? '(whole home or several rooms)' : '(no rooms yet)' })}
${textarea('notes', 'Notes', f.notes)}`;

  // ------------------------------------------------------------ register

  async function registerPage(c: Context, p: Row, error?: string, keep?: Form): Promise<Response> {
    const rows = (await pool.query(`
      SELECT d.*, s.name AS room,
             (SELECT count(*) FROM drawing_revision r WHERE r.drawing_id = d.id) AS revisions,
             latest.revision_code AS latest_code, latest.status AS latest_status,
             gfc.revision_code AS gfc_code, gfc.issued_at AS gfc_issued_at
        FROM drawing d LEFT JOIN space s ON s.id = d.space_id
        LEFT JOIN LATERAL (SELECT revision_code, status FROM drawing_revision r WHERE r.drawing_id = d.id ORDER BY r.created_at DESC, r.id DESC LIMIT 1) latest ON true
        LEFT JOIN LATERAL (SELECT revision_code, issued_at FROM drawing_revision r WHERE r.drawing_id = d.id AND r.status = 'issued_for_construction') gfc ON true
       WHERE d.project_id = $1 ORDER BY d.discipline, d.number`, [p.id])).rows as Row[];
    const onSite = rows.filter((r) => r.gfc_code).length;
    const behind = rows.filter((r) => r.gfc_code && r.latest_code !== r.gfc_code).length;
    const l = await lists(p);
    const f: Form = keep ?? { discipline: 'interior', first_revision: 'R0' };
    const nFiles = Number((await pool.query('SELECT count(*) FROM file WHERE project_id = $1', [p.id])).rows[0].count);
    const body = html`${CSS}${crumbs(p)}<h1>Drawings</h1>${drawingsSwitch(p, 'drawings', nFiles)}${okBox(c.req.query('ok'))}${keep ? '' : errorBox(error ?? c.req.query('err'))}
${toolbar(html`Site works only from the revision marked <b>GFC</b> (Good for Construction): one per drawing; issuing a newer one supersedes the old.`, addButton('Add a drawing'))}
${rows.length ? html`<p class="small">${rows.length} drawing${rows.length === 1 ? '' : 's'} · ${onSite} issued for construction${behind ? html` · <span class="behind">${behind} with a newer revision not yet on site</span>` : ''}</p>
<table><tr><th>Number</th><th>Title</th><th>Discipline</th><th>Room</th><th>On site (GFC)</th><th>Latest revision</th><th>Revisions</th></tr>
${rows.map((r) => html`<tr><td><a href="${base(p)}/drawings/${r.id}"><b>${r.number}</b></a></td><td>${r.title}</td><td>${words(r.discipline)}</td><td>${r.room ?? ''}</td>
<td>${r.gfc_code ? html`<b>${r.gfc_code}</b> <span class="small muted">${fmtTime(r.gfc_issued_at)}</span>` : html`<span class="muted small">none issued</span>`}</td>
<td>${r.latest_code ? html`${r.latest_code} ${pill(r.latest_status)}${r.gfc_code && r.latest_code !== r.gfc_code ? html` <span class="small behind">not on site yet</span>` : ''}` : html`<span class="muted small">no revisions</span>`}</td>
<td>${r.revisions}</td></tr>`)}</table>` : html`<p class="muted">No drawings yet.</p>`}
${addDialog('Add a drawing', html`${keep ? errorBox(error) : ''}<form method="post" action="${base(p)}/drawings" class="grid card">${drawingFields(l, f)}
${input('first_revision', 'First revision', f.first_revision, { placeholder: 'R0 (leave blank to add revisions later)' })}
${select('prepared_by_person_id', 'Prepared by', l.team, f.prepared_by_person_id, { blank: '' })}
<div><button>Add drawing</button> <span class="small muted">the first revision starts as a draft</span></div></form>
<p class="small muted">Upload the drawing files (DWG, PDF) under Files, then pick one on each revision.</p>`, !!keep)}`;
    return c.html(page(`Drawings ${p.code}`, 'projects', body));
  }

  app.get('/:code/drawings', withProject((c, p) => registerPage(c, p)));

  app.post('/:code/drawings', withProject(async (c, p) => {
    const f = (await c.req.parseBody()) as Form;
    if (!str(f, 'title')) return registerPage(c, p, 'Not saved. The drawing needs a title.', f);
    try {
      const id = await tx(pool, async (cl) => {
        const d = (await cl.query(`INSERT INTO drawing (project_id, number, title, discipline, space_id, notes) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
          [p.id, str(f, 'number') ?? '', str(f, 'title'), f.discipline, str(f, 'space_id'), str(f, 'notes')])).rows[0].id;
        if (str(f, 'first_revision')) {
          await cl.query(`INSERT INTO drawing_revision (project_id, drawing_id, revision_code, prepared_by_person_id, change_note) VALUES ($1,$2,$3,$4,'First issue')`,
            [p.id, d, str(f, 'first_revision'), str(f, 'prepared_by_person_id')]);
        }
        return d;
      });
      return c.redirect(say(`${base(p)}/drawings/${id}`, 'ok', 'Drawing added.'));
    } catch (e) {
      return registerPage(c, p, `Not saved. ${message(e)}`, f);
    }
  }));

  // ------------------------------------------------------------ one drawing

  async function drawingPage(c: Context, p: Row, id: string, error?: string, keep?: Form): Promise<Response> {
    const d = (await pool.query(`SELECT d.*, s.name AS room FROM drawing d LEFT JOIN space s ON s.id = d.space_id WHERE d.project_id = $1 AND d.id = $2`, [p.id, id])).rows[0] as Row | undefined;
    if (!d) return c.notFound();
    const revs = (await pool.query(`
      SELECT r.*, pe.full_name AS prepared_by, fl.original_filename AS file_name, fl.preview_status AS file_status
        FROM drawing_revision r LEFT JOIN person pe ON pe.id = r.prepared_by_person_id LEFT JOIN file fl ON fl.id = r.file_id
       WHERE r.drawing_id = $1 ORDER BY r.created_at DESC, r.id DESC`, [d.id])).rows as Row[];
    // The project's files, newest first, to attach to a revision (DWG and PDF first: what a drawing usually is).
    const files = ((await pool.query(`SELECT id, original_filename FROM file WHERE project_id = $1
        ORDER BY (lower(original_filename) ~ '\\.(dwg|pdf|dxf)$') DESC, uploaded_at DESC, id DESC`, [p.id])).rows as Row[])
      .map((x) => [String(x.id), x.original_filename] as [string, string]);
    const l = await lists(p);
    const gfc = revs.find((r) => r.status === 'issued_for_construction');
    const url = `${base(p)}/drawings/${d.id}`;
    const f: Form = keep ?? { number: d.number, title: d.title, discipline: d.discipline, space_id: d.space_id ? String(d.space_id) : '', notes: d.notes ?? '' };
    const issued = revs.some((r) => ['issued_for_construction', 'superseded'].includes(r.status));

    const fileCell = (r: Row) => r.file_id
      ? html`<a href="${base(p)}/files/${r.file_id}" class="small">${r.file_name}</a>`
      : HAND_STATUSES.includes(r.status) && files.length
        ? html`<form method="post" action="${url}/revisions/${r.id}/file" style="display:flex;gap:6px"><select name="file_id" aria-label="File for ${r.revision_code}">${files.map(([v, t]) => html`<option value="${v}">${t}</option>`)}</select><button class="btn light">Attach</button></form>`
        : html`<span class="small muted">none</span>`;
    const revRow = (r: Row) => html`<tr><td><b>${r.revision_code}</b></td><td>${pill(r.status)}</td><td>${fileCell(r)}</td><td class="small">${r.change_note ?? ''}</td>
<td class="small">${r.prepared_by ?? ''}</td><td class="small">${fmtTime(r.created_at)}</td><td class="small">${r.issued_at ? fmtTime(r.issued_at) : ''}</td>
<td>${HAND_STATUSES.includes(r.status) ? html`<div style="display:flex;gap:6px;flex-wrap:wrap">
<form method="post" action="${url}/revisions/${r.id}/status" style="display:flex;gap:6px"><select name="status">${HAND_STATUSES.map((s) => html`<option value="${s}" ${s === r.status ? 'selected' : ''}>${STATUS_TEXT[s]}</option>`)}</select><button class="btn light">Set</button></form>
<form method="post" action="${url}/revisions/${r.id}/issue"><button>Issue for construction</button></form>
${r.status === 'draft' ? html`<form method="post" action="${url}/revisions/${r.id}/delete"><button class="btn light">Delete</button></form>` : ''}</div>`
  : html`<span class="small muted">${r.status === 'superseded' ? 'replaced on site' : 'the set site works from'}</span>`}</td></tr>`;

    const body = html`${CSS}${crumbs(p, html`<a href="${base(p)}/drawings">Drawings</a> /`)}<h1>${d.number} · ${d.title}</h1>
${okBox(c.req.query('ok'))}${errorBox(error ?? c.req.query('err'))}
<div class="card"><dl><dt>Discipline</dt><dd>${words(d.discipline)}</dd><dt>Room</dt><dd>${d.room ?? '—'}</dd>
<dt>On site</dt><dd>${gfc ? html`<b>${gfc.revision_code}</b>, issued ${fmtTime(gfc.issued_at)}` : 'Nothing issued for construction yet'}</dd>
<dt>Notes</dt><dd>${d.notes ?? '—'}</dd></dl>
<details style="margin-top:10px" ${error && keep ? 'open' : ''}><summary class="small">Edit drawing</summary>
<form method="post" action="${url}" class="grid" style="margin-top:10px">${drawingFields(l, f)}<div><button>Save</button></div></form>
${issued ? '' : html`<form method="post" action="${url}/delete" style="margin-top:8px"><button class="btn light">Delete this drawing</button> <span class="small muted">only while nothing has been issued</span></form>`}</details></div>
<h2>Revisions (${revs.length})</h2>
${revs.length ? html`<table><tr><th>Rev</th><th>Status</th><th>File</th><th>What changed</th><th>Prepared by</th><th>Added</th><th>Issued</th><th></th></tr>${revs.map(revRow)}</table>`
  : html`<p class="muted">No revisions yet.</p>`}
<p class="small muted">Draft → for review → approved by hand. <b>Issue for construction</b> puts a revision on site and marks the one there now superseded, in one step.
Client approvals on a revision come with the Approvals screen.</p>
<h2>Add a revision</h2>
<form method="post" action="${url}/revisions" class="grid card">
${input('revision_code', 'Revision', keep?.revision_code ?? nextRevisionCode(revs[0]?.revision_code), { required: true, placeholder: 'R1' })}
${select('prepared_by_person_id', 'Prepared by', l.team, keep?.prepared_by_person_id, { blank: '' })}
${textarea('change_note', 'What changed', keep?.change_note)}
${files.length ? select('file_id', 'File', files, keep?.file_id, { blank: 'none yet' }) : html`<p class="small muted">Upload the drawing's DWG or PDF under <a href="${base(p)}/files">Files</a> to attach it here.</p>`}
<div><button>Add revision</button> <span class="small muted">starts as a draft</span></div></form>`;
    return c.html(page(`${d.number} ${p.code}`, 'projects', body));
  }

  app.get('/:code/drawings/:id{[0-9]+}', withProject((c, p) => drawingPage(c, p, c.req.param('id')!)));

  app.post('/:code/drawings/:id{[0-9]+}', withProject(async (c, p) => {
    const id = c.req.param('id')!;
    const f = (await c.req.parseBody()) as Form;
    if (!str(f, 'title')) return drawingPage(c, p, id, 'Not saved. The drawing needs a title.', f);
    try {
      await pool.query(`UPDATE drawing SET number=$1, title=$2, discipline=$3, space_id=$4, notes=$5 WHERE id=$6 AND project_id=$7`,
        [str(f, 'number') ?? '', str(f, 'title'), f.discipline, str(f, 'space_id'), str(f, 'notes'), id, p.id]);
      return c.redirect(say(`${base(p)}/drawings/${id}`, 'ok', 'Saved.'));
    } catch (e) {
      return drawingPage(c, p, id, `Not saved. ${message(e)}`, f);
    }
  }));

  app.post('/:code/drawings/:id{[0-9]+}/delete', withProject(async (c, p) => {
    const id = c.req.param('id')!;
    try {
      const gone = await tx(pool, async (cl) => {
        const issued = (await cl.query(`SELECT 1 FROM drawing_revision WHERE drawing_id = $1 AND project_id = $2 AND status IN ('issued_for_construction','superseded')`, [id, p.id])).rowCount;
        if (issued) return false;
        await cl.query('DELETE FROM drawing_revision WHERE drawing_id = $1 AND project_id = $2', [id, p.id]);
        await cl.query('DELETE FROM drawing WHERE id = $1 AND project_id = $2', [id, p.id]);
        return true;
      });
      return gone ? c.redirect(say(`${base(p)}/drawings`, 'ok', 'Drawing deleted.'))
        : c.redirect(say(`${base(p)}/drawings/${id}`, 'err', 'A revision of this drawing has been issued for construction, so it stays in the register.'));
    } catch (e) {
      return c.redirect(say(`${base(p)}/drawings/${id}`, 'err', `Not deleted. ${message(e)}`));
    }
  }));

  // ------------------------------------------------------------ revisions

  app.post('/:code/drawings/:id{[0-9]+}/revisions', withProject(async (c, p) => {
    const id = c.req.param('id')!;
    const f = (await c.req.parseBody()) as Form;
    try {
      await pool.query(`INSERT INTO drawing_revision (project_id, drawing_id, revision_code, prepared_by_person_id, change_note, file_id) VALUES ($1,$2,$3,$4,$5,$6)`,
        [p.id, id, str(f, 'revision_code') ?? '', str(f, 'prepared_by_person_id'), str(f, 'change_note'), str(f, 'file_id')]);
      return c.redirect(say(`${base(p)}/drawings/${id}`, 'ok', `Revision ${str(f, 'revision_code')} added as a draft.`));
    } catch (e) {
      return drawingPage(c, p, id, `Not saved. ${message(e)}`, f);
    }
  }));

  // Attach a file to a revision that isn't on site yet (an issued set stays as it was issued).
  app.post('/:code/drawings/:id{[0-9]+}/revisions/:rev{[0-9]+}/file', withProject(async (c, p) => {
    const id = c.req.param('id')!;
    const f = (await c.req.parseBody()) as Form;
    try {
      const r = await pool.query(`UPDATE drawing_revision SET file_id = $4 WHERE project_id = $1 AND drawing_id = $2 AND id = $3 AND status IN ('draft','for_review','approved')`,
        [p.id, id, c.req.param('rev'), str(f, 'file_id')]);
      return c.redirect(say(`${base(p)}/drawings/${id}`, r.rowCount ? 'ok' : 'err', r.rowCount ? 'File attached.' : 'An issued revision keeps the file it was issued with.'));
    } catch (e) {
      return c.redirect(say(`${base(p)}/drawings/${id}`, 'err', message(e)));
    }
  }));

  app.post('/:code/drawings/:id{[0-9]+}/revisions/:rev{[0-9]+}/status', withProject(async (c, p) => {
    const { id, rev } = c.req.param() as { id: string; rev: string };
    const f = (await c.req.parseBody()) as Form;
    if (!HAND_STATUSES.includes(f.status)) return c.redirect(say(`${base(p)}/drawings/${id}`, 'err', 'Use "Issue for construction" to put a revision on site.'));
    const n = (await pool.query(`UPDATE drawing_revision SET status = $1 WHERE id = $2 AND drawing_id = $3 AND project_id = $4 AND status = ANY($5)`,
      [f.status, rev, id, p.id, HAND_STATUSES])).rowCount;
    return c.redirect(n ? say(`${base(p)}/drawings/${id}`, 'ok', `Set to ${STATUS_TEXT[f.status]}.`)
      : say(`${base(p)}/drawings/${id}`, 'err', 'That revision has been issued, so its status stays.'));
  }));

  app.post('/:code/drawings/:id{[0-9]+}/revisions/:rev{[0-9]+}/issue', withProject(async (c, p) => {
    const { id, rev } = c.req.param() as { id: string; rev: string };
    try {
      const msg = await tx(pool, async (cl) => {
        const r = (await cl.query(`SELECT revision_code, status FROM drawing_revision WHERE id = $1 AND drawing_id = $2 AND project_id = $3`, [rev, id, p.id])).rows[0];
        if (!r || !HAND_STATUSES.includes(r.status)) return null;
        const old = (await cl.query(`SELECT revision_code FROM drawing_revision WHERE drawing_id = $1 AND status = 'issued_for_construction'`, [id])).rows[0];
        await cl.query('SELECT issue_for_construction($1)', [rev]);
        return `${r.revision_code} issued for construction.${old ? ` ${old.revision_code} is now superseded.` : ''}`;
      });
      return c.redirect(msg ? say(`${base(p)}/drawings/${id}`, 'ok', msg) : say(`${base(p)}/drawings/${id}`, 'err', 'That revision has already been issued.'));
    } catch (e) {
      return c.redirect(say(`${base(p)}/drawings/${id}`, 'err', message(e)));
    }
  }));

  app.post('/:code/drawings/:id{[0-9]+}/revisions/:rev{[0-9]+}/delete', withProject(async (c, p) => {
    const { id, rev } = c.req.param() as { id: string; rev: string };
    try {
      const n = (await pool.query(`DELETE FROM drawing_revision WHERE id = $1 AND drawing_id = $2 AND project_id = $3 AND status = 'draft'`, [rev, id, p.id])).rowCount;
      return c.redirect(n ? say(`${base(p)}/drawings/${id}`, 'ok', 'Draft revision deleted.') : say(`${base(p)}/drawings/${id}`, 'err', 'Only a draft revision can be deleted.'));
    } catch (e) {
      return c.redirect(say(`${base(p)}/drawings/${id}`, 'err', `Not deleted. ${message(e)}`));
    }
  }));
}
