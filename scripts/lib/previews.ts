// Previews of design files (Phase 4). The original is only ever read; what the browser shows is written under
// previews/. Each conversion is a separate program with a memory cap and a time limit, in a throwaway folder.
//
//   DWG   -> DXF with LibreDWG's dwg2dxf (drawn in the browser by dxf-viewer); dwg2SVG -> PNG thumbnail
//   DXF   -> shown as it is by dxf-viewer
//   PDF   -> first page as PNG (pdftoppm), plus a thumbnail
//   image -> resized WebP and a thumbnail (vipsthumbnail; turns phone photos upright)
//   IFC   -> shown as it is by the 3D viewer (web-ifc + three.js)
//   anything else (SketchUp, Revit, ...) -> not_supported: kept and downloadable, not shown
import { spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type LocalStore, extOf, previewKey } from './storage.ts';

export type Kind = 'dwg' | 'dxf' | 'pdf' | 'image' | 'ifc' | 'other';

const IMAGE = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.tif', '.tiff', '.heic', '.heif', '.avif', '.bmp']);

export function kindOf(name: string): Kind {
  const e = extOf(name);
  if (e === '.dwg') return 'dwg';
  if (e === '.dxf') return 'dxf';
  if (e === '.pdf') return 'pdf';
  if (e === '.ifc') return 'ifc';
  if (IMAGE.has(e)) return 'image';
  return 'other';
}

export const KIND_TEXT: Record<Kind, string> = {
  dwg: 'AutoCAD drawing (DWG)', dxf: 'CAD drawing (DXF)', pdf: 'PDF', image: 'Picture', ifc: 'BIM model (IFC)', other: 'File',
};

/** Common studio files we keep but can't show, by extension. */
export const UNSHOWN: Record<string, string> = {
  '.skp': 'SketchUp model', '.rvt': 'Revit model', '.rfa': 'Revit family', '.rte': 'Revit template', '.3dm': 'Rhino model',
  '.max': '3ds Max scene', '.3ds': '3ds model', '.pln': 'Archicad project', '.dgn': 'MicroStation drawing', '.nwd': 'Navisworks model',
  '.obj': '3D mesh', '.fbx': '3D model', '.stp': 'STEP model', '.step': 'STEP model', '.xlsx': 'Excel sheet', '.xls': 'Excel sheet',
  '.docx': 'Word document', '.doc': 'Word document', '.zip': 'ZIP archive', '.dwf': 'Design Web Format', '.bak': 'CAD backup',
};

export const MIME: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.pdf': 'application/pdf',
  '.svg': 'image/svg+xml', '.tif': 'image/tiff', '.tiff': 'image/tiff', '.heic': 'image/heic', '.heif': 'image/heif', '.avif': 'image/avif',
  '.bmp': 'image/bmp', '.dwg': 'image/vnd.dwg', '.dxf': 'image/vnd.dxf', '.ifc': 'application/x-step',
};
export const mimeOf = (name: string): string => MIME[extOf(name)] ?? 'application/octet-stream';

export type Preview = {
  status: 'ready' | 'failed' | 'not_supported';
  kind?: 'image' | 'dxf' | 'ifc';
  previewKey?: string;
  thumbKey?: string;
  note?: string;
};

type Ran = { code: number | null; stderr: string; timedOut: boolean };

/** Runs one converter: at most 2 GB of memory, `seconds` of CPU, and 1.5x that of wall time. */
function run(cmd: string, args: string[], cwd: string, opts: { stdoutTo?: string; seconds?: number } = {}): Promise<Ran> {
  const seconds = opts.seconds ?? 120;
  return new Promise((resolve, reject) => {
    const child = spawn('prlimit', [`--as=${2 * 1024 ** 3}`, `--cpu=${seconds}`, '--', cmd, ...args], {
      cwd, stdio: ['ignore', opts.stdoutTo ? 'pipe' : 'ignore', 'pipe'],
      env: { PATH: '/usr/local/bin:/usr/bin:/bin', LANG: 'C.UTF-8', HOME: cwd, LD_LIBRARY_PATH: '/usr/local/lib' },
    });
    let stderr = '';
    let timedOut = false;
    child.stderr!.on('data', (d) => { if (stderr.length < 64_000) stderr += String(d); });
    let pending = opts.stdoutTo ? 2 : 1;
    let code: number | null = null;
    const done = () => { if (--pending === 0) resolve({ code, stderr, timedOut }); };
    if (opts.stdoutTo) {
      const out = createWriteStream(opts.stdoutTo);
      out.on('finish', done);
      out.on('error', reject);
      child.stdout!.pipe(out);
    }
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, seconds * 1500);
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (c) => { clearTimeout(timer); code = c; done(); });
  });
}

const sizeOf = async (p: string) => { try { return (await stat(p)).size; } catch { return 0; } };

/**
 * dwg2SVG writes width="100%" height="100%" over the drawing's own units (often millions wide), which leaves vips no
 * size to draw at. Give it a real pixel size with the same proportions. Returns false if there is no viewBox.
 */
export async function sizeSvg(path: string, longSide = 1600): Promise<boolean> {
  if ((await sizeOf(path)) > 64 * 1024 ** 2) return false;
  const svg = await readFile(path, 'utf8');
  const m = /viewBox="\s*([-\d.e+]+)[\s,]+([-\d.e+]+)[\s,]+([-\d.e+]+)[\s,]+([-\d.e+]+)\s*"/i.exec(svg.slice(0, 4000));
  const w = Number(m?.[3]), h = Number(m?.[4]);
  if (!m || !(w > 0) || !(h > 0)) return false;
  const [W, H] = w >= h ? [longSide, Math.max(1, Math.round((longSide * h) / w))] : [Math.max(1, Math.round((longSide * w) / h)), longSide];
  const fixed = svg.replace(/width="100%"\s+height="100%"/, `width="${W}" height="${H}"`);
  if (fixed === svg) return false;
  await writeFile(path, fixed);
  return true;
}

/** The lines worth showing from a converter's complaints: errors and warnings, de-duplicated, at most 12. */
export function summarise(stderr: string): string {
  const lines = stderr.split('\n').map((l) => l.trim()).filter((l) => /error|warning|unhandled|unsupported|unknown|invalid|skip/i.test(l));
  const counts = new Map<string, number>();
  for (const l of lines) {
    const k = l.replace(/0x[0-9a-f]+|\b\d+\b/gi, '#').slice(0, 160);
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([l, n]) => (n > 1 ? `${l} (x${n})` : l)).join('\n');
}

const failWith = (what: string, r: Ran): Preview => ({
  status: 'failed',
  note: r.timedOut ? `${what} took too long and was stopped.` : `${what} failed${r.code != null ? ` (exit ${r.code})` : ''}.${summarise(r.stderr) ? `\n${summarise(r.stderr)}` : ''}`,
});

/** A small PNG/WebP for lists, from a picture or SVG; null if vips can't read it. */
async function thumbnail(src: string, out: string, tmp: string, size = 640): Promise<boolean> {
  const r = await run('vipsthumbnail', [src, '--size', `${size}x${size}`, '-o', `${out}[strip]`], tmp, { seconds: 60 });
  return r.code === 0 && (await sizeOf(out)) > 0;
}

export async function makePreview(store: LocalStore, f: { project_id: number; sha256: string; storage_key: string; original_filename: string }): Promise<Preview> {
  const kind = kindOf(f.original_filename);
  const original = store.path(f.storage_key);
  const pid = Number(f.project_id);
  if (kind === 'other') {
    const what = UNSHOWN[extOf(f.original_filename)];
    return { status: 'not_supported', note: `${what ? `A ${what}: ` : ''}kept as uploaded; this site can't show it. Download it to open it.` };
  }
  if (kind === 'dxf') return { status: 'ready', kind: 'dxf', previewKey: f.storage_key };
  if (kind === 'ifc') return { status: 'ready', kind: 'ifc', previewKey: f.storage_key };

  const tmp = await mkdtemp(join(tmpdir(), 'preview-'));
  try {
    if (kind === 'image') {
      const out = join(tmp, 'preview.webp');
      const r = await run('vipsthumbnail', [original, '--size', '1800x1800>', '-o', `${out}[Q=82,strip]`], tmp, { seconds: 90 });
      if (r.code !== 0 || !(await sizeOf(out))) return failWith('Reading the picture', r);
      const pk = previewKey(pid, f.sha256, '.webp');
      await store.putFrom(pk, out);
      const thumb = join(tmp, 'thumb.webp');
      const tk = (await thumbnail(out, thumb, tmp, 480)) ? previewKey(pid, f.sha256, '.thumb.webp') : undefined;
      if (tk) await store.putFrom(tk, thumb);
      return { status: 'ready', kind: 'image', previewKey: pk, thumbKey: tk };
    }

    if (kind === 'pdf') {
      const r = await run('pdftoppm', ['-png', '-f', '1', '-l', '1', '-singlefile', '-scale-to', '1800', original, join(tmp, 'page')], tmp, { seconds: 90 });
      const page = join(tmp, 'page.png');
      if (r.code !== 0 || !(await sizeOf(page))) return failWith('Reading the PDF', r);
      const pk = previewKey(pid, f.sha256, '.png');
      await store.putFrom(pk, page);
      const thumb = join(tmp, 'thumb.png');
      const tk = (await thumbnail(page, thumb, tmp)) ? previewKey(pid, f.sha256, '.thumb.png') : undefined;
      if (tk) await store.putFrom(tk, thumb);
      return { status: 'ready', kind: 'image', previewKey: pk, thumbKey: tk, note: summarise(r.stderr) || undefined };
    }

    // DWG: the drawing itself as DXF for the viewer, and an SVG of it turned into a thumbnail.
    const dxf = join(tmp, 'drawing.dxf');
    const r = await run('dwg2dxf', ['-y', '-o', dxf, original], tmp, { seconds: 180 });
    if (!(await sizeOf(dxf))) return failWith('Converting the DWG to DXF', r);
    const notes: string[] = [];
    if (r.code !== 0) notes.push(`dwg2dxf finished with exit ${r.code}: the DXF may be incomplete.`);
    const said = summarise(r.stderr);
    if (said) notes.push(said);
    const pk = previewKey(pid, f.sha256, '.dxf');
    await store.putFrom(pk, dxf);
    let tk: string | undefined;
    const svg = join(tmp, 'drawing.svg');
    const s = await run('dwg2SVG', [original], tmp, { stdoutTo: svg, seconds: 90 });
    if (s.code === 0 && (await sizeOf(svg)) > 200) {
      const thumb = join(tmp, 'thumb.png');
      if ((await sizeSvg(svg)) && (await thumbnail(svg, thumb, tmp))) {
        tk = previewKey(pid, f.sha256, '.thumb.png');
        await store.putFrom(tk, thumb);
      } else notes.push('No thumbnail: the SVG from dwg2SVG could not be turned into a picture.');
    } else notes.push('No thumbnail: dwg2SVG could not draw this file.');
    return { status: 'ready', kind: 'dxf', previewKey: pk, thumbKey: tk, note: notes.join('\n') || undefined };
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}
