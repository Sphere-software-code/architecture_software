// Where uploaded files live. Local disk now, with S3-style keys so they can move to object storage later:
//   originals/p<project>/<yyyy>/<mm>/<sha256>.<ext>   the file exactly as uploaded, never changed
//   previews/p<project>/<sha256>.<suffix>             what the browser shows (DXF, PNG, WebP) and thumbnails
import { createHash } from 'node:crypto';
import { copyFile, mkdir, rename, stat, writeFile } from 'node:fs/promises';
import { dirname, extname, join } from 'node:path';

const KEY = /^(originals|previews)\/p[0-9]+\/[0-9a-z._/-]+$/;

export class LocalStore {
  readonly root: string;
  constructor(root: string) { this.root = root; }

  /** The disk path for a key; refuses anything that isn't one of our keys. */
  path(key: string): string {
    if (!KEY.test(key) || key.split('/').some((s) => s === '..' || s === '.' || s === '')) throw new Error(`Not a storage key: ${key}`);
    return join(this.root, key);
  }

  /** Writes to a temporary name first, so a key is either missing or complete. */
  async put(key: string, data: Uint8Array): Promise<void> {
    const p = this.path(key);
    await mkdir(dirname(p), { recursive: true });
    const tmp = `${p}.${process.pid}.${Date.now()}.part`;
    await writeFile(tmp, data, { mode: 0o644 });
    await rename(tmp, p);
  }

  async putFrom(key: string, from: string): Promise<void> {
    const p = this.path(key);
    await mkdir(dirname(p), { recursive: true });
    const tmp = `${p}.${process.pid}.${Date.now()}.part`;
    await copyFile(from, tmp);
    await rename(tmp, p);
  }

  async has(key: string): Promise<boolean> {
    try { return (await stat(this.path(key))).isFile(); } catch { return false; }
  }
}

export const sha256 = (data: Uint8Array): string => createHash('sha256').update(data).digest('hex');

/** ".dwg" from "Plan A (final).DWG"; '' when the extension is odd. */
export const extOf = (name: string): string => {
  const e = extname(name).toLowerCase();
  return /^\.[a-z0-9]{1,10}$/.test(e) ? e : '';
};

export const originalKey = (projectId: number, sha: string, ext: string, at = new Date()): string =>
  `originals/p${projectId}/${at.getUTCFullYear()}/${String(at.getUTCMonth() + 1).padStart(2, '0')}/${sha}${ext}`;

export const previewKey = (projectId: number, sha: string, suffix: string): string => `previews/p${projectId}/${sha}${suffix}`;
