// The React app (app/, built by Vite into web/public/app): the page every screen address answers with, and its files.
//
// The shell is the same for everyone and holds no data: the app then asks /api for what the person may see.
// Built files have their hash in the name, so browsers keep them for good.
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import type { Hono } from 'hono';
import { CSS_VER, PWA_HEAD } from './ui.ts';

const ENTRY = 'app/src/main.tsx';
type Chunk = { file: string; imports?: string[] };
const MANIFEST = (() => {
  try { return JSON.parse(readFileSync(new URL('./public/app/.vite/manifest.json', import.meta.url), 'utf8')) as Record<string, Chunk>; } catch { return null; }
})();

const SHELL = (() => {
  const entry = MANIFEST?.[ENTRY];
  if (!entry) return null;
  const preload = (entry.imports ?? []).map((k) => MANIFEST![k]?.file).filter(Boolean).map((f) => `<link rel="modulepreload" href="/app/${f}">`).join('');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Architecture software</title>
<link rel="preload" href="/fonts/geist-latin-wght-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/app.css?v=${CSS_VER}">
${PWA_HEAD}
<script type="module" src="/app/${entry.file}"></script>${preload}</head>
<body class="min-h-screen font-sans lg:flex lg:items-start"><div id="root" class="contents"></div>
<noscript><p style="padding:2rem">This site needs JavaScript.</p></noscript></body></html>`;
})();
if (!SHELL) console.warn('The React app is not built (web/public/app): run `npm run app` (npm run web does it for you).');

/** Built files, open before signing in like the stylesheet (they hold no data). */
export function spaAssets(app: Hono): void {
  app.get('/app/assets/:file{[A-Za-z0-9_-]+\\.js}', async (c) => {
    try {
      const body = await readFile(new URL(`./public/app/assets/${c.req.param('file')}`, import.meta.url));
      return c.body(body, 200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'public, max-age=31536000, immutable' });
    } catch { return c.notFound(); }
  });
}

/** Every other GET after sign-in: the React app draws the page (and says "not found" itself for unknown ones). */
export function spaPages(app: Hono): void {
  app.get('*', (c) => (SHELL ? c.html(SHELL, 200, { 'cache-control': 'no-cache' }) : c.text('The app is not built yet: run npm run app.', 503)));
}
