// Section 7: the drawings register. Each drawing sheet has revisions; only one revision at a time is
// issued for construction (GFC), and issuing a new one marks the old one superseded (database rule 6).
import type { Context, Hono } from 'hono';
import { html, raw } from 'hono/html';
import type pg from 'pg';
import { allowed } from '../scripts/lib/vocab.ts';
import { type Form, type Row, findProject, str, tx } from './data.ts';
import { vocabOf } from './intake-web.ts';
import { type FileService, drawingsSwitch, uploadsIn } from './files.ts';
import { current } from './access.ts';
import { canEdit } from './access.ts';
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

/**
 * What a file's name says about the drawing: "A-101 Living room R2.dwg" -> A-101, "Living room", R2.
 * Also "A101_Living-room_Rev2.pdf", "GF-01 Plan (P1).dwg". Anything it can't read is simply left out.
 */
export function parseDrawingName(fileName: string): { number?: string; title: string; revision?: string } {
  let s = fileName.replace(/\.[a-z0-9]{1,10}$/i, '').replace(/_+/g, ' ').replace(/\s+/g, ' ').trim();
  let revision: string | undefined;
  const rev = /(?:^|[\s\-.(\[]+)(?:rev(?:ision)?\.?\s*-?\s*(\d{1,2})|([RP])\s?-?(\d{1,2}))[)\]]?$/i.exec(s);
  if (rev) {
    revision = rev[1] != null ? `R${Number(rev[1])}` : `${rev[2].toUpperCase()}${Number(rev[3])}`;
    s = s.slice(0, rev.index).trim();
  }
  let number: string | undefined;
  const no = /^([A-Z]{1,3})\s?[-.]?\s?(\d{2,4}[A-Z]?)(?=$|[\s\-.])/i.exec(s);
  if (no) {
    number = `${no[1].toUpperCase()}-${no[2].toUpperCase()}`;
    s = s.slice(no[0].length);
  }
  const title = s.replace(/^[\s\-.:]+|[\s\-.:]+$/g, '').trim();
  return { number, title: title || number || fileName, revision };
}

/** The next free number in the register's own pattern: A-101, A-102 → A-103; an empty register starts at A-101. */
export function nextDrawingNumber(numbers: string[]): string {
  const parts = numbers.map((n) => /^([A-Z]{1,3})-(\d+)$/.exec(n)).filter((m): m is RegExpExecArray => !!m);
  if (!parts.length) return 'A-101';
  const counts = new Map<string, number>();
  for (const m of parts) counts.set(m[1], (counts.get(m[1]) ?? 0) + 1);
  const prefix = [...counts].sort((a, b) => b[1] - a[1])[0][0];
  const mine = parts.filter((m) => m[1] === prefix);
  const width = Math.max(...mine.map((m) => m[2].length));
  const next = Math.max(...mine.map((m) => Number(m[2]))) + 1;
  return `${prefix}-${String(next).padStart(width, '0')}`;
}

/** In the add form: choosing one file fills in number, title and revision from its name; several hide those fields. */
const ADD_JS = String.raw`(() => {
  const f = document.getElementById('add-drawing'); if (!f) return;
  const inp = f.querySelector('input[type=file]'), one = f.querySelector('[data-one]'), many = f.querySelector('[data-many]');
  const parse = (name) => {
    let s = name.replace(/\.[a-z0-9]{1,10}$/i, '').replace(/_+/g, ' ').replace(/\s+/g, ' ').trim(), revision, number;
    const rev = /(?:^|[\s\-.(\[]+)(?:rev(?:ision)?\.?\s*-?\s*(\d{1,2})|([RP])\s?-?(\d{1,2}))[)\]]?$/i.exec(s);
    if (rev) { revision = rev[1] != null ? 'R' + Number(rev[1]) : rev[2].toUpperCase() + Number(rev[3]); s = s.slice(0, rev.index).trim(); }
    const no = /^([A-Z]{1,3})\s?[-.]?\s?(\d{2,4}[A-Z]?)(?=$|[\s\-.])/i.exec(s);
    if (no) { number = no[1].toUpperCase() + '-' + no[2].toUpperCase(); s = s.slice(no[0].length); }
    return { number, title: s.replace(/^[\s\-.:]+|[\s\-.:]+$/g, '').trim(), revision };
  };
  inp.addEventListener('change', () => {
    const n = inp.files.length;
    one.hidden = n > 1; many.hidden = n <= 1;
    many.textContent = n + ' files: each becomes a drawing named from its file name, or the next revision of a drawing already here.';
    if (n !== 1) return;
    const r = parse(inp.files[0].name), e = f.elements;
    if (r.number) e.number.value = r.number;
    if (r.title) e.title.value = r.title;
    if (r.revision) e.first_revision.value = r.revision;
  });
})();`;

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

export function addDrawingRoutes(app: Hono, pool: pg.Pool, files: FileService): void {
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
    const nextNo = nextDrawingNumber(rows.map((r) => String(r.number)));
    const body = html`${CSS}${crumbs(p)}<h1>Drawings</h1>${drawingsSwitch(p, 'drawings', nFiles)}${okBox(c.req.query('ok'))}${keep ? '' : errorBox(error ?? c.req.query('err'))}
${toolbar(html`Site works only from the revision marked <b>GFC</b> (Good for Construction): one per drawing; issuing a newer one supersedes the old.`, addButton('Add drawings'))}
${rows.length ? html`<p class="small">${rows.length} drawing${rows.length === 1 ? '' : 's'} · ${onSite} issued for construction${behind ? html` · <span class="behind">${behind} with a newer revision not yet on site</span>` : ''}</p>
<table><tr><th>Number</th><th>Title</th><th>Discipline</th><th>Room</th><th>On site (GFC)</th><th>Latest revision</th><th>Revisions</th></tr>
${rows.map((r) => html`<tr><td><a href="${base(p)}/drawings/${r.id}"><b>${r.number}</b></a></td><td>${r.title}</td><td>${words(r.discipline)}</td><td>${r.room ?? ''}</td>
<td>${r.gfc_code ? html`<b>${r.gfc_code}</b> <span class="small muted">${fmtTime(r.gfc_issued_at)}</span>` : html`<span class="muted small">none issued</span>`}</td>
<td>${r.latest_code ? html`${r.latest_code} ${pill(r.latest_status)}${r.gfc_code && r.latest_code !== r.gfc_code ? html` <span class="small behind">not on site yet</span>` : ''}` : html`<span class="muted small">no revisions</span>`}</td>
<td>${r.revisions}</td></tr>`)}</table>` : html`<p class="muted">No drawings yet.</p>`}
${addDialog('Add drawings', html`${keep ? errorBox(error) : ''}<form method="post" action="${base(p)}/drawings" enctype="multipart/form-data" class="flex flex-col gap-3" id="add-drawing">
<label>Drawing files <span class="font-normal text-muted">(DWG, PDF or DXF; pick several to add several at once)</span>
<input type="file" name="files" multiple accept=".dwg,.dxf,.pdf,.ifc,.png,.jpg,.jpeg" class="mt-1 block w-full"></label>
<p class="small muted" style="margin:0">A file named like <b>A-101 Living room R1.dwg</b> fills in the number, title and revision. If that number is already on the register, the file becomes its next revision.</p>
<div data-one class="grid gap-3 md:grid-cols-2">${input('number', 'Number', f.number, { placeholder: `${nextNo} (the next free one)` })}${input('title', 'Title', f.title, { placeholder: 'from the file name, or type one' })}</div>
<p data-many hidden class="small" style="margin:0"></p>
<div class="grid gap-3 md:grid-cols-2">${select('discipline', 'Discipline', l.disciplines, f.discipline || 'interior', { required: true })}
${l.rooms.length ? select('space_id', 'Room', l.rooms, f.space_id, { blank: '(whole home or several rooms)' }) : ''}</div>
<details><summary class="small">More: revision, prepared by, notes</summary><div class="grid gap-3" style="margin-top:8px">
${input('first_revision', 'Revision', f.first_revision, { placeholder: 'R0' })}
${select('prepared_by_person_id', 'Prepared by', l.team, f.prepared_by_person_id, { blank: 'me' })}
${textarea('notes', 'Notes', f.notes)}</div></details>
<div><button>Add</button> <span class="small muted">revisions start as drafts; the file is also kept under Files</span></div></form>
<script>${raw(ADD_JS)}</script>`, !!keep)}`;
    return c.html(page(`Drawings ${p.code}`, 'projects', body));
  }

  app.get('/:code/drawings', withProject((c, p) => registerPage(c, p)));

  app.post('/:code/drawings', withProject(async (c, p) => {
    const body = await c.req.parseBody({ all: true });
    const f = formOf(body);
    const ups = uploadsIn(body.files);
    f.prepared_by_person_id = (await preparedBy(p, f)) ?? '';
    if (!ups.length) {
      // No file: number (or the next free one) and a title.
      if (!str(f, 'title')) return registerPage(c, p, 'Not saved. Pick the drawing file, or give the drawing a title.', f);
      try {
        const id = await tx(pool, async (cl) => {
          const all = (await cl.query('SELECT number FROM drawing WHERE project_id = $1', [p.id])).rows.map((r) => String(r.number));
          const d = (await cl.query(`INSERT INTO drawing (project_id, number, title, discipline, space_id, notes) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
            [p.id, str(f, 'number') ?? nextDrawingNumber(all), str(f, 'title'), f.discipline || 'interior', str(f, 'space_id'), str(f, 'notes')])).rows[0].id;
          await cl.query(`INSERT INTO drawing_revision (project_id, drawing_id, revision_code, prepared_by_person_id, change_note) VALUES ($1,$2,$3,$4,'First issue')`,
            [p.id, d, str(f, 'first_revision') ?? 'R0', str(f, 'prepared_by_person_id')]);
          return d;
        });
        return c.redirect(say(`${base(p)}/drawings/${id}`, 'ok', 'Drawing added. Upload its file on the revision when you have it.'));
      } catch (e) {
        return registerPage(c, p, `Not saved. ${message(e)}`, f);
      }
    }
    // Files: each becomes a drawing, or the next revision of the drawing its name points at.
    let saved;
    try {
      saved = [];
      for (const u of ups) saved.push(await files.save(p, u));
    } catch (e) {
      return registerPage(c, p, `Not saved. ${dbMessage(e)}`, f);
    }
    try {
      const placed = await tx(pool, async (cl) => {
        const out: Placed[] = [];
        for (const sv of saved) out.push(await placeFile(cl, p, sv, f, saved.length === 1));
        return out;
      });
      const made = placed.filter((x) => x.created), revs = placed.filter((x) => !x.created && !x.skipped), same = placed.filter((x) => x.skipped);
      const msg = [made.length ? `Added ${made.map((x) => `${x.number} (${x.code})`).join(', ')}.` : '',
        revs.length ? `New revision${revs.length > 1 ? 's' : ''}: ${revs.map((x) => `${x.number} ${x.code}`).join(', ')}.` : '',
        same.length ? `Already on the register: ${same.map((x) => x.number).join(', ')}.` : '',
        'Previews are being made.'].filter(Boolean).join(' ');
      return c.redirect(say(placed.length === 1 ? `${base(p)}/drawings/${placed[0].drawingId}` : `${base(p)}/drawings`, 'ok', msg));
    } catch (e) {
      return registerPage(c, p, `Not saved: ${message(e)} The file${saved.length > 1 ? 's are' : ' is'} kept under Files.`, f);
    }
  }));

  // A file already uploaded, put on the register in one press (from the file's page).
  app.post('/:code/drawings/from-file/:fid{[0-9]+}', withProject(async (c, p) => {
    const file = (await pool.query('SELECT id, original_filename FROM file WHERE project_id = $1 AND id = $2', [p.id, c.req.param('fid')])).rows[0];
    if (!file) return c.notFound();
    const f: Form = { discipline: 'interior', prepared_by_person_id: (await preparedBy(p, {} as Form)) ?? '' };
    try {
      const r = await tx(pool, (cl) => placeFile(cl, p, { id: Number(file.id), name: file.original_filename }, f));
      return c.redirect(say(`${base(p)}/drawings/${r.drawingId}`, 'ok', r.skipped ? 'That file is already on this drawing.'
        : r.created ? `Added as ${r.number} (${r.code}). Check the number and title under Edit drawing.` : `Added as revision ${r.code} of ${r.number}.`));
    } catch (e) {
      return c.redirect(say(`${base(p)}/files/${file.id}`, 'err', message(e)));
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
  const formOf = (body: Record<string, unknown>): Form => Object.fromEntries(Object.entries(body).filter(([, v]) => typeof v === 'string')) as Form;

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
      : canEdit('drawings')
        ? html`<form method="post" action="${url}/revisions/${r.id}/file" enctype="multipart/form-data" class="m-0">
<label class="btn" style="cursor:pointer;white-space:nowrap">Upload file<input type="file" name="file" accept=".dwg,.dxf,.pdf,.ifc,.png,.jpg,.jpeg" hidden onchange="this.form.submit()"></label></form>
${files.length ? html`<details class="small" style="margin-top:6px"><summary>or one already uploaded</summary><form method="post" action="${url}/revisions/${r.id}/file" style="display:flex;gap:6px;margin-top:6px"><select name="file_id" aria-label="File for ${r.revision_code}">${files.map(([v, t]) => html`<option value="${v}">${t}</option>`)}</select><button class="btn light">Attach</button></form></details>` : ''}`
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
<form method="post" action="${url}/revisions" class="grid card" enctype="multipart/form-data">
<label>File <span class="font-normal text-muted">(the DWG or PDF of this revision)</span><input type="file" name="file" accept=".dwg,.dxf,.pdf,.ifc,.png,.jpg,.jpeg" class="mt-1 block w-full"></label>
${input('revision_code', 'Revision', keep?.revision_code ?? nextRevisionCode(revs[0]?.revision_code), { required: true, placeholder: 'R1' })}
${select('prepared_by_person_id', 'Prepared by', l.team, keep?.prepared_by_person_id, { blank: '' })}
${textarea('change_note', 'What changed', keep?.change_note)}
${files.length ? select('file_id', 'Or a file already uploaded', files, keep?.file_id, { blank: 'none' }) : ''}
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
    const body = await c.req.parseBody({ all: true });
    const f = formOf(body);
    f.prepared_by_person_id = (await preparedBy(p, f)) ?? '';
    const up = uploadsIn(body.file)[0];
    try {
      if (up) f.file_id = String((await files.save(p, up)).id);
      await pool.query(`INSERT INTO drawing_revision (project_id, drawing_id, revision_code, prepared_by_person_id, change_note, file_id) VALUES ($1,$2,$3,$4,$5,$6)`,
        [p.id, id, str(f, 'revision_code') ?? '', str(f, 'prepared_by_person_id'), str(f, 'change_note'), str(f, 'file_id')]);
      return c.redirect(say(`${base(p)}/drawings/${id}`, 'ok', `Revision ${str(f, 'revision_code')} added as a draft.`));
    } catch (e) {
      return drawingPage(c, p, id, `Not saved. ${message(e)}`, f);
    }
  }));

  // Attach a file to a revision. One not on site yet can take any file; an issued one only fills a missing file
  // (sets issued before files could be uploaded), never swaps the file it went to site with.
  app.post('/:code/drawings/:id{[0-9]+}/revisions/:rev{[0-9]+}/file', withProject(async (c, p) => {
    const id = c.req.param('id')!;
    const body = await c.req.parseBody({ all: true });
    const f = formOf(body);
    const up = uploadsIn(body.file)[0];
    if (!up && !str(f, 'file_id')) return c.redirect(say(`${base(p)}/drawings/${id}`, 'err', 'Pick a file to attach.'));
    try {
      const rev = (await pool.query(`SELECT 1 FROM drawing_revision WHERE project_id = $1 AND drawing_id = $2 AND id = $3
          AND (status IN ('draft','for_review','approved') OR file_id IS NULL)`, [p.id, id, c.req.param('rev')])).rowCount;
      if (!rev) return c.redirect(say(`${base(p)}/drawings/${id}`, 'err', 'An issued revision keeps the file it was issued with.'));
      if (up) f.file_id = String((await files.save(p, up)).id);
      const r = await pool.query(`UPDATE drawing_revision SET file_id = $4 WHERE project_id = $1 AND drawing_id = $2 AND id = $3
          AND (status IN ('draft','for_review','approved') OR file_id IS NULL)`,
        [p.id, id, c.req.param('rev'), str(f, 'file_id')]);
      return c.redirect(say(`${base(p)}/drawings/${id}`, r.rowCount ? 'ok' : 'err', r.rowCount ? (up ? 'File attached. Its preview is being made.' : 'File attached.') : 'An issued revision keeps the file it was issued with.'));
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
