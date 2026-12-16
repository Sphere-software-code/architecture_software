// Small helpers for the API files in web/api/.
import type { Context } from 'hono';
import type pg from 'pg';
import { loadVocab, type Vocab } from '../../scripts/lib/vocab.ts';
import { findProject, type Row } from '../data.ts';
import { dbMessage } from '../ui.ts';

export type { Row };
/** A form as the old pages read it: every value a string, blanks as ''. */
export type Form = Record<string, string>;

/** The request's JSON body as a Form (numbers and booleans become strings, null and missing become ''). */
export async function formOf(c: Context): Promise<Form> {
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  return Object.fromEntries(Object.entries(body ?? {}).map(([k, v]) => [k, v == null ? '' : Array.isArray(v) ? v.join(',') : String(v)]));
}
/** The request's JSON body as it was sent. */
export const jsonOf = async <T = Record<string, unknown>>(c: Context): Promise<T> => (await c.req.json().catch(() => ({}))) as T;

/** A refused or failed change: one readable sentence (database errors through dbMessage), status 400. */
export const fail = (c: Context, e: unknown, status: 400 | 404 | 409 | 413 | 422 = 400) =>
  c.json({ error: typeof e === 'string' ? e : dbMessage(e) }, status);
export const notFound = (c: Context, what = 'That') => c.json({ error: `${what} doesn't exist or has been deleted.` }, 404);

/**
 * Runs h with the project named by :code (case doesn't matter), or answers 404. The role check has already run.
 * The project row carries findProject's columns: stage progress (PROJECT_EXTRAS) and tab counts (TAB_COUNTS).
 */
export const withProject = (pool: pg.Pool, h: (c: Context, p: Row) => Promise<Response> | Response) => async (c: Context) => {
  const p = await findProject(pool, c.req.param('code') ?? '');
  return p ? h(c, p) : notFound(c, 'That project');
};

let vocabCache: Vocab | null = null;
/** The database's allowed values (CHECK lists), read once per server. */
export const vocabOf = async (pool: pg.Pool) => (vocabCache ??= await loadVocab(pool));
