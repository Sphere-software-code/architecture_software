// Icons from Lucide (https://lucide.dev, ISC licence), the set the studio site uses. Generated; one entry per use.
import { raw } from 'hono/html';
import { ICON_PATHS } from './icon-paths.ts';

const PATHS = ICON_PATHS;
export type IconName = keyof typeof PATHS;

/** An inline SVG icon; size in px, thicker stroke when it marks the open page. */
export const icon = (name: string, size = 18, strong = false, cls = '') =>
  raw(`<svg class="shrink-0 ${cls}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${strong ? 2 : 1.75}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PATHS[name] ?? ''}</svg>`);
