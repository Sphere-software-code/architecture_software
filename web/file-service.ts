// Saving uploaded files and making their previews: one service per server, used by the API (web/api/drawings.ts).
// The original is stored untouched (S3-style keys under UPLOADS_DIR); a preview is made in the background, one at a
// time, where the type allows. See docs/FILES.md.
import type pg from 'pg';
import { type LocalStore, extOf, originalKey, sha256 } from '../scripts/lib/storage.ts';
import { UNSHOWN, kindOf, makePreview, mimeOf } from '../scripts/lib/previews.ts';
import { current } from './access.ts';
import type { Row } from './data.ts';

export const MAX_UPLOAD_MB = 100;

export const fmtSize = (n: number) => (n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1024 ** 2).toFixed(n < 10 * 1024 ** 2 ? 1 : 0)} MB`);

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
