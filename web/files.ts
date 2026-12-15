// Phase 4: design files. Upload any file to a project; the original is stored untouched, and a preview is made in
// the background (one at a time) where the type allows: DWG and DXF drawn in the browser, IFC in 3D, PDFs and
// pictures as images. Files sit under the Drawings rules (web/access.ts): who may change drawings may upload.
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { Readable } from 'node:stream';
import type { Context, Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { html, raw } from 'hono/html';
import type pg from 'pg';
import { type LocalStore, extOf, originalKey, sha256 } from '../scripts/lib/storage.ts';
import { KIND_TEXT, UNSHOWN, kindOf, makePreview, mimeOf } from '../scripts/lib/previews.ts';
import { canEdit, current } from './access.ts';
import { type Row, findProject } from './data.ts';
import { dbMessage, errorBox, fmtTime, okBox, page, projectBar, type Html } from './ui.ts';

export const MAX_UPLOAD_MB = 100;
const ACCEPT = '.dwg,.dxf,.pdf,.ifc,.jpg,.jpeg,.png,.webp,.gif,.tif,.tiff,.heic,.heif,.skp,.rvt,.rfa,.3dm,.pln,.xlsx,.docx,.zip,*/*';

export const fmtSize = (n: number) => (n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1024 ** 2).toFixed(n < 10 * 1024 ** 2 ? 1 : 0)} MB`);

const STATUS: Record<string, [string, string]> = {
  none: ['not started', 'tone-muted'], pending: ['preparing preview', 'tone-wait'], ready: ['preview ready', 'tone-ok'],
  failed: ['preview failed', 'tone-late'], not_supported: ['no preview for this type', 'tone-muted'],
};
const statusPill = (s: string) => html`<span class="pill ${STATUS[s]?.[1] ?? ''}">${STATUS[s]?.[0] ?? s}</span>`;

/** Drawings and Files share the Drawings tab: a two-link switch under the title. */
export const drawingsSwitch = (p: Row, on: 'drawings' | 'files', nFiles?: number) => html`<nav class="subnav">
<a href="/projects/${encodeURIComponent(p.code)}/drawings" ${on === 'drawings' ? raw('aria-current="page"') : ''}>Register</a>
<a href="/projects/${encodeURIComponent(p.code)}/files" ${on === 'files' ? raw('aria-current="page"') : ''}>Files${nFiles != null ? html` <span class="count">${nFiles}</span>` : ''}</a></nav>`;

/** Previews are made one at a time, in the background, so an upload never waits for a conversion. */
export function previewQueue(pool: pg.Pool, store: LocalStore) {
  const queue: number[] = [];
  let running = false;
  async function build(id: number) {
    const f = (await pool.query('SELECT * FROM file WHERE id = $1', [id])).rows[0];
    if (!f || f.preview_status !== 'pending') return;
    let r;
    try { r = await makePreview(store, f); } catch (e) { r = { status: 'failed' as const, note: `The preview could not be made: ${(e as Error).message}` }; }
    await pool.query(`UPDATE file SET preview_status = $2, preview_kind = $3, preview_storage_key = $4, thumb_storage_key = $5,
        preview_note = $6, preview_error = CASE WHEN $2 = 'failed' THEN $6 END WHERE id = $1`,
      [id, r.status, r.kind ?? null, r.previewKey ?? null, r.thumbKey ?? null, r.note ?? null]);
    console.log(`preview ${id} ${f.original_filename}: ${r.status}${r.note ? ` (${r.note.split('\n')[0]})` : ''}`);
  }
  async function drain() {
    running = true;
    while (queue.length) {
      const id = queue.shift()!;
      try { await build(id); } catch (e) { console.error(`preview ${id}`, e); }
    }
    running = false;
  }
  const add = (id: number) => { if (!queue.includes(id)) queue.push(id); if (!running) void drain(); };
  // After a restart: finish whatever was waiting.
  void pool.query(`SELECT id FROM file WHERE preview_status = 'pending' ORDER BY id`).then((r) => r.rows.forEach((x) => add(Number(x.id)))).catch(() => {});
  return add;
}

export type Saved = { id: number; name: string; existed: boolean };
export type FileService = { store: LocalStore; queue: (id: number) => void; save: (p: Row, file: File) => Promise<Saved> };

/** One per server: saves an upload (once per project: the same bytes find the existing file) and queues its preview. */
export function fileService(pool: pg.Pool, store: LocalStore): FileService {
  const queue = previewQueue(pool, store);
  async function save(p: Row, file: File): Promise<Saved> {
    const name = file.name.replace(/[\u0000-\u001f\\/]/g, '_').slice(-255) || 'file';
    const bytes = new Uint8Array(await file.arrayBuffer());
    const sha = sha256(bytes);
    const found = (await pool.query('SELECT id, original_filename FROM file WHERE project_id = $1 AND sha256 = $2', [p.id, sha])).rows[0];
    if (found) return { id: Number(found.id), name: found.original_filename, existed: true };
    const key = originalKey(p.id, sha, extOf(name));
    await store.put(key, bytes);
    const kind = kindOf(name);
    const what = UNSHOWN[extOf(name)];
    const r = await pool.query(`INSERT INTO file (project_id, original_filename, storage_key, sha256, mime_type, size_bytes, preview_status, preview_note, uploaded_by_person_id)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) ON CONFLICT DO NOTHING RETURNING id`,
      [p.id, name, key, sha, mimeOf(name), bytes.byteLength, kind === 'other' ? 'not_supported' : 'pending',
        kind === 'other' ? `${what ? `A ${what}: ` : ''}kept as uploaded; this site can't show it. Download it to open it.` : null, current()?.me.id ?? null]);
    if (!r.rowCount) {
      const again = (await pool.query('SELECT id, original_filename FROM file WHERE project_id = $1 AND sha256 = $2', [p.id, sha])).rows[0];
      return { id: Number(again.id), name: again.original_filename, existed: true };
    }
    if (kind !== 'other') queue(Number(r.rows[0].id));
    return { id: Number(r.rows[0].id), name, existed: false };
  }
  return { store, queue, save };
}

/** The uploads in a form field, without empty ones. */
export const uploadsIn = (v: unknown): File[] => ([] as unknown[]).concat(v ?? []).filter((x): x is File => x instanceof File && x.size > 0 && !!x.name);

export function addFileRoutes(app: Hono, pool: pg.Pool, files: FileService): void {
  const { store, queue: queuePreview } = files;
  const base = (p: Row) => `/projects/${encodeURIComponent(p.code)}`;
  const say = (url: string, kind: 'ok' | 'err', msg: string) => `${url}?${kind}=${encodeURIComponent(msg)}`;
  const withProject = (h: (c: Context, p: Row) => Promise<Response>) => async (c: Context) => {
    const p = await findProject(pool, c.req.param('code')!);
    return p ? h(c, p) : c.notFound();
  };
  const findFile = async (p: Row, id: string) => (await pool.query(
    `SELECT f.*, pe.full_name AS uploaded_by FROM file f LEFT JOIN person pe ON pe.id = f.uploaded_by_person_id WHERE f.project_id = $1 AND f.id = $2`,
    [p.id, id])).rows[0] as Row | undefined;

  app.get('/:code/files', withProject(async (c, p) => {
    const files = (await pool.query(`SELECT f.*, pe.full_name AS uploaded_by FROM file f LEFT JOIN person pe ON pe.id = f.uploaded_by_person_id
        WHERE f.project_id = $1 ORDER BY f.uploaded_at DESC, f.id DESC`, [p.id])).rows as Row[];
    const waiting = files.some((f) => f.preview_status === 'pending');
    const body = html`${projectBar(p)}<h1>Files</h1>${drawingsSwitch(p, 'files', files.length)}${okBox(c.req.query('ok'))}${errorBox(c.req.query('err'))}
${canEdit('drawings') ? html`<form method="post" action="${base(p)}/files" enctype="multipart/form-data" class="sheet mb-5 flex flex-wrap items-end gap-3 p-4">
<label class="min-w-0 flex-1">Add files <span class="font-normal text-muted">(DWG, DXF, PDF, IFC, photos, or anything else; up to ${MAX_UPLOAD_MB} MB at a time)</span>
<input type="file" name="files" multiple required accept="${ACCEPT}" class="mt-1 block w-full"></label><div><button>Upload</button></div></form>` : ''}
${files.length ? html`<div class="files">${files.map((f) => html`<a class="file" href="${base(p)}/files/${f.id}">
<span class="thumb">${f.thumb_storage_key ? html`<img src="${base(p)}/files/${f.id}/thumb" alt="" loading="lazy">` : html`<span class="ext">${extOf(f.original_filename).slice(1) || 'file'}</span>`}</span>
<span class="name">${f.original_filename}</span>
<span class="meta">${KIND_TEXT[kindOf(f.original_filename)]} · ${fmtSize(Number(f.size_bytes))}</span>
<span class="meta">${statusPill(f.preview_status)}</span>
<span class="meta">${f.uploaded_by ?? 'someone'} · ${fmtTime(f.uploaded_at)}</span></a>`)}</div>`
      : html`<div class="sheet px-4 py-3.5 text-[14px] text-muted">No files yet.${canEdit('drawings') ? ' Upload drawings, PDFs, models and site photos above.' : ''}</div>`}
${waiting ? raw('<script>setTimeout(() => location.reload(), 4000)</script>') : ''}`;
    return c.html(page(`Files ${p.code}`, 'projects', body));
  }));

  app.post('/:code/files', bodyLimit({ maxSize: MAX_UPLOAD_MB * 1024 * 1024, onError: (c) => c.redirect(say(`${c.req.path}`, 'err', `That is more than ${MAX_UPLOAD_MB} MB: upload fewer files at a time.`)) }),
    withProject(async (c, p) => {
      const back = `${base(p)}/files`;
      const form = await c.req.parseBody({ all: true });
      const list = uploadsIn(form.files);
      if (!list.length) return c.redirect(say(back, 'err', 'Pick at least one file.'));
      const added: string[] = [];
      const already: string[] = [];
      try {
        for (const file of list) {
          const r = await files.save(p, file);
          if (r.existed) already.push(r.name === file.name ? r.name : `${file.name} (same as ${r.name})`);
          else added.push(r.name);
        }
      } catch (e) {
        return c.redirect(say(back, 'err', dbMessage(e)));
      }
      const msg = [added.length ? `${added.length} file${added.length > 1 ? 's' : ''} added${added.some((n) => kindOf(n) !== 'other') ? ': previews are being made' : ''}.` : '',
        already.length ? `Already here: ${already.join(', ')}.` : ''].filter(Boolean).join(' ');
      return c.redirect(say(back, added.length ? 'ok' : 'err', msg));
    }));

  app.get('/:code/files/:id{[0-9]+}', withProject(async (c, p) => {
    const f = await findFile(p, c.req.param('id')!);
    if (!f) return c.notFound();
    const url = `${base(p)}/files/${f.id}`;
    const usedBy = (await pool.query(`SELECT d.id, d.number, d.title, r.revision_code FROM drawing_revision r JOIN drawing d ON d.id = r.drawing_id
        WHERE r.project_id = $1 AND r.file_id = $2 ORDER BY d.number, r.revision_code`, [p.id, f.id])).rows as Row[];
    const kind = kindOf(f.original_filename);
    let view: Html | string = '';
    if (f.preview_status === 'ready' && f.preview_kind === 'image') {
      view = html`<a href="${url}/preview" target="_blank" rel="noopener"><img class="preview-img" src="${url}/preview" alt="${f.original_filename}"></a>`;
    } else if (f.preview_status === 'ready' && f.preview_kind === 'dxf') {
      view = html`<div class="viewer" id="cad" data-url="${url}/preview" data-font="/viewer/font.ttf"><p class="viewer-msg">Loading the drawing…</p></div>
<p class="mt-2 text-[13px] text-muted">Scroll to zoom, drag to move.${kind === 'dwg' ? ' Drawn from a DXF that LibreDWG made from the DWG; the original is unchanged.' : ''}</p>
<script src="/viewer/dxf.js" defer></script>`;
    } else if (f.preview_status === 'ready' && f.preview_kind === 'ifc') {
      view = html`<div class="viewer" id="ifc" data-url="${url}/preview"><p class="viewer-msg">Loading the model…</p></div>
<p class="mt-2 text-[13px] text-muted">Drag to turn, right-drag to move, scroll to zoom.</p><script src="/viewer/ifc.js" defer></script>`;
    } else if (f.preview_status === 'pending') {
      view = html`<div class="sheet px-4 py-6 text-center text-muted">Making the preview…</div>${raw('<script>setTimeout(() => location.reload(), 3000)</script>')}`;
    } else if (f.preview_status === 'not_supported') {
      view = html`<div class="sheet px-4 py-4 text-[14px]">This site can't show this type of file. It is kept exactly as uploaded: download it to open it in its own program.
<p class="mb-0 mt-2 text-[13px] text-muted">A paid service could show more types: Autodesk's APS Model Derivative turns DWG, SketchUp, IFC, Revit and PDF files into its web viewer (see docs/FILES.md).</p></div>`;
    } else if (f.preview_status === 'failed') {
      view = html`<div class="sheet px-4 py-4 text-[14px]"><b>The preview could not be made.</b> The original is safe: download it below.</div>`;
    }
    const body = html`${projectBar(p, html`<a href="${base(p)}/files">Files</a> /`)}<h1 class="break-all">${f.original_filename}</h1>${okBox(c.req.query('ok'))}${errorBox(c.req.query('err'))}
<div class="mb-4 flex flex-wrap items-center gap-2 text-[14px]">${statusPill(f.preview_status)}<span class="text-muted">${KIND_TEXT[kind]} · ${fmtSize(Number(f.size_bytes))} · ${f.uploaded_by ?? 'someone'}, ${fmtTime(f.uploaded_at)}</span>
<a class="btn light ml-auto" href="${url}/original">Download original</a>
${canEdit('drawings') && !usedBy.length && ['dwg', 'dxf', 'pdf', 'ifc', 'image'].includes(kind) ? html`<form method="post" action="${base(p)}/drawings/from-file/${f.id}" class="m-0"><button title="Put it on the drawings register: number and title from the file name">Make it a drawing</button></form>` : ''}
${canEdit('drawings') && ['failed', 'ready'].includes(f.preview_status) && kind !== 'other' ? html`<form method="post" action="${url}/retry" class="m-0"><button class="btn light" title="Make the preview again">Make preview again</button></form>` : ''}</div>
${view}
${f.preview_note ? html`<details class="sheet mt-4 p-4" ${f.preview_status === 'failed' ? raw('open') : ''}><summary class="cursor-pointer text-[14px] font-medium">${f.preview_status === 'failed' ? 'What went wrong' : 'Notes from the conversion (what may look wrong)'}</summary>
<pre class="mt-2 mb-0 whitespace-pre-wrap text-[12.5px] text-muted">${f.preview_note}</pre></details>` : ''}
<div class="sheet mt-4 p-4 text-[13px] text-muted"><div>Stored as <code class="break-all">${f.storage_key}</code></div><div>SHA-256 <code class="break-all">${f.sha256}</code></div>
${usedBy.length ? html`<div class="mt-1">Used by ${usedBy.map((d, i) => html`${i ? ', ' : ''}<a href="${base(p)}/drawings/${d.id}">${d.number} ${d.revision_code}</a>`)}</div>` : ''}</div>`;
    return c.html(page(f.original_filename, 'projects', body));
  }));

  app.post('/:code/files/:id{[0-9]+}/retry', withProject(async (c, p) => {
    const f = await findFile(p, c.req.param('id')!);
    if (!f) return c.notFound();
    await pool.query(`UPDATE file SET preview_status = 'pending', preview_error = NULL, preview_note = NULL WHERE id = $1 AND preview_status IN ('failed', 'ready')`, [f.id]);
    queuePreview(Number(f.id));
    return c.redirect(say(`${base(p)}/files/${f.id}`, 'ok', 'Making the preview again.'));
  }));

  // The bytes. Keys are named by content, so they never change: cache them for a year. Nothing served here may run
  // as a page (sandbox), and originals always download.
  async function send(c: Context, key: string | null, type: string, download?: string) {
    if (!key) return c.notFound();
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
  app.get('/:code/files/:id{[0-9]+}/original', withProject(async (c, p) => {
    const f = await findFile(p, c.req.param('id')!);
    return f ? send(c, f.storage_key, 'application/octet-stream', f.original_filename) : c.notFound();
  }));
  app.get('/:code/files/:id{[0-9]+}/preview', withProject(async (c, p) => {
    const f = await findFile(p, c.req.param('id')!);
    return f && f.preview_status === 'ready' ? send(c, f.preview_storage_key, typeOfKey(f.preview_storage_key)) : c.notFound();
  }));
  app.get('/:code/files/:id{[0-9]+}/thumb', withProject(async (c, p) => {
    const f = await findFile(p, c.req.param('id')!);
    return f?.thumb_storage_key ? send(c, f.thumb_storage_key, typeOfKey(f.thumb_storage_key)) : c.notFound();
  }));
}
