// Phase 4: storing design files and making previews. Files go to a temporary folder; database rows roll back.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocalStore, originalKey, previewKey, sha256 } from '../scripts/lib/storage.ts';
import { kindOf, makePreview, summarise } from '../scripts/lib/previews.ts';
import { pool, rolledBack, expectError, makeProject } from './helpers.ts';

after(() => pool.end());
const has = (cmd: string) => spawnSync('sh', ['-c', `command -v ${cmd}`]).status === 0;

/** A one-page PDF, written by hand (pdftoppm repairs the missing cross-reference table). */
const PDF = `%PDF-1.4
1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj
2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj
3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj
4 0 obj << /Length 44 >> stream
BT /F1 24 Tf 72 760 Td (Ground floor) Tj ET
endstream endobj
5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj
trailer << /Root 1 0 R >>
%%EOF
`;
/** A 2x2 PNG. */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==', 'base64');

test('storage keys: S3-style, and nothing outside the store', async () => {
  const s = new LocalStore('/srv/x');
  const sha = 'a'.repeat(64);
  assert.equal(originalKey(7, sha, '.dwg', new Date('2026-03-09T10:00:00Z')), `originals/p7/2026/03/${sha}.dwg`);
  assert.equal(previewKey(7, sha, '.thumb.png'), `previews/p7/${sha}.thumb.png`);
  assert.equal(s.path(`originals/p7/2026/03/${sha}.dwg`), `/srv/x/originals/p7/2026/03/${sha}.dwg`);
  for (const bad of ['../etc/passwd', 'originals/p7/../../x', 'originals/p7//x', '/etc/passwd', 'other/p7/x', 'originals/x', 'originals/p7/A.DWG'])
    assert.throws(() => s.path(bad), /Not a storage key/, bad);
});

test('kinds by extension', () => {
  assert.deepEqual(['a.DWG', 'b.dxf', 'c.Pdf', 'd.ifc', 'e.jpeg', 'f.HEIC', 'g.skp', 'h.rvt', 'noext'].map(kindOf),
    ['dwg', 'dxf', 'pdf', 'ifc', 'image', 'image', 'other', 'other', 'other']);
});

test('converter complaints are boiled down to a few lines', () => {
  const s = summarise('Warning: unhandled entity 123\nWarning: unhandled entity 456\nok line\nERROR 0x1F bad\n');
  assert.match(s, /Warning: unhandled entity # \(x2\)/);
  assert.match(s, /ERROR # bad/);
  assert.doesNotMatch(s, /ok line/);
});

test('previews: PDF first page, a picture, an unsupported type; the original is untouched', { skip: !has('pdftoppm') || !has('vipsthumbnail') }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'store-'));
  try {
    const s = new LocalStore(root);
    const put = async (name: string, data: Uint8Array, ext: string) => {
      const sha = sha256(data), key = originalKey(1, sha, ext);
      await s.put(key, data);
      return { project_id: 1, sha256: sha, storage_key: key, original_filename: name };
    };
    const pdf = await put('Plan.pdf', Buffer.from(PDF), '.pdf');
    const r1 = await makePreview(s, pdf);
    assert.equal(r1.status, 'ready', r1.note);
    assert.equal(r1.kind, 'image');
    assert.ok(await s.has(r1.previewKey!) && await s.has(r1.thumbKey!));
    assert.equal(sha256(await (await import('node:fs/promises')).readFile(s.path(pdf.storage_key))), pdf.sha256, 'original unchanged');

    const r2 = await makePreview(s, await put('site.png', PNG, '.png'));
    assert.equal(r2.status, 'ready', r2.note);
    assert.match(r2.previewKey!, /\.webp$/);

    const r3 = await makePreview(s, await put('Model.skp', Buffer.from('x'), '.skp'));
    assert.equal(r3.status, 'not_supported');
    assert.match(r3.note!, /SketchUp/);

    const r4 = await makePreview(s, await put('broken.pdf', Buffer.from('not a pdf'), '.pdf'));
    assert.equal(r4.status, 'failed');
    assert.match(r4.note!, /Reading the PDF failed/);

    const r5 = await makePreview(s, await put('m.ifc', Buffer.from('ISO-10303-21;'), '.ifc'));
    assert.equal(r5.status, 'ready');
    assert.equal(r5.kind, 'ifc');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('DWG: converted to DXF with a thumbnail (set DWG_SAMPLE to a .dwg to run)', { skip: !process.env.DWG_SAMPLE || !has('dwg2dxf') }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'store-'));
  try {
    const s = new LocalStore(root);
    const data = await (await import('node:fs/promises')).readFile(process.env.DWG_SAMPLE!);
    const sha = sha256(data), key = originalKey(1, sha, '.dwg');
    await s.put(key, data);
    const r = await makePreview(s, { project_id: 1, sha256: sha, storage_key: key, original_filename: 'sample.dwg' });
    assert.equal(r.status, 'ready', r.note);
    assert.equal(r.kind, 'dxf');
    assert.match(r.previewKey!, /\.dxf$/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('database: one copy of the same bytes per project; a ready preview says how to show it', async () => {
  await rolledBack(async (c) => {
    const p = await makeProject(c, 'F-DB');
    const sha = 'b'.repeat(64);
    const add = (name: string, key: string, status = 'none', kind: string | null = null, pkey: string | null = null) =>
      c.query(`INSERT INTO file (project_id, original_filename, storage_key, sha256, mime_type, size_bytes, preview_status, preview_kind, preview_storage_key)
               VALUES ($1, $2, $3, $4, 'image/png', 1, $5, $6, $7)`, [p, name, key, sha, status, kind, pkey]);
    await add('a.png', `originals/p${p}/2026/12/${sha}.png`);
    await expectError(c, `INSERT INTO file (project_id, original_filename, storage_key, sha256, mime_type, size_bytes) VALUES ($1, 'copy.png', 'k2', $2, 'image/png', 1)`,
      [p, sha], /file_project_sha256_key/);
    await expectError(c, `INSERT INTO file (project_id, original_filename, storage_key, sha256, mime_type, size_bytes, preview_status, preview_storage_key)
      VALUES ($1, 'c.png', 'k3', $2, 'image/png', 1, 'ready', 'x')`, [p, 'c'.repeat(64)], /file_ready_has_kind/);
  });
});
