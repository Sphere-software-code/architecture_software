// Small helpers shared by the command-line tools.
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';
import type { Db } from './vocab.ts';

export type Flags = Record<string, string | boolean | undefined>;

/** Common flags: --project CODE, --visit ID, --visit-date, --purpose, --source, --by PERSON, --yes, --test. */
export function readArgs(extra: Record<string, { type: 'string' | 'boolean' }> = {}): { flags: Flags; positionals: string[] } {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      project: { type: 'string' }, visit: { type: 'string' }, 'visit-date': { type: 'string' }, purpose: { type: 'string' },
      source: { type: 'string' }, by: { type: 'string' }, yes: { type: 'boolean' }, test: { type: 'boolean' }, help: { type: 'boolean' },
      ...extra,
    },
  });
  return { flags: values as Flags, positionals };
}

export class UserError extends Error {}

/** Prints a UserError plainly (no stack) and exits 1; anything else is a real bug and is rethrown. */
export async function run(main: () => Promise<void>): Promise<void> {
  try {
    await main();
  } catch (e) {
    if (e instanceof UserError) { console.error(`\n${e.message}`); process.exitCode = 1; return; }
    const pgErr = e as { code?: string; message: string; hint?: string };
    if (pgErr.code && /^[0-9A-Z]{5}$/.test(pgErr.code)) {
      console.error(`\nThe database refused this: ${pgErr.message}${pgErr.hint ? `\n${pgErr.hint}` : ''}`);
      process.exitCode = 1;
      return;
    }
    throw e;
  }
}

export async function resolveProject(db: Db, code: string | undefined): Promise<{ id: number; code: string; name: string } | null> {
  if (!code) return null;
  const r = await db.query('SELECT id, code, name FROM project WHERE lower(code) = lower($1)', [code]);
  if (r.rowCount) return r.rows[0];
  const all = (await db.query('SELECT code FROM project ORDER BY id')).rows.map((x) => x.code);
  throw new UserError(`No project with code "${code}". Projects: ${all.length ? all.join(', ') : '(none yet)'}\nAdd one with: npm run add-project -- ${code} "Project name"`);
}

/** --by takes a person id or email; the id goes to app.person_id so the activity log knows who did it. */
export async function resolvePerson(db: Db, by: string | undefined): Promise<number | null> {
  if (!by) return null;
  const r = /^\d+$/.test(by)
    ? await db.query('SELECT id FROM person WHERE id = $1', [Number(by)])
    : await db.query('SELECT id FROM person WHERE lower(email) = lower($1)', [by]);
  if (!r.rowCount) throw new UserError(`No person "${by}" (give an id from the person table, or an email).`);
  return r.rows[0].id;
}

export const today = (): string => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Kolkata' });

export function checkDate(s: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s))) throw new UserError(`"${s}" is not a date like 2026-12-16`);
  return s;
}

/**
 * Line-by-line prompts that also work when answers are piped in (handy for scripted runs).
 * ask() returns null when input ends.
 */
export function prompter() {
  const rl = createInterface({ input: process.stdin, terminal: process.stdin.isTTY });
  const lines = rl[Symbol.asyncIterator]();
  return {
    async ask(question: string, fallback?: string): Promise<string | null> {
      process.stdout.write(fallback ? `${question} [${fallback}]: ` : question === '>' ? '> ' : `${question}: `);
      const { value, done } = await lines.next();
      if (done) { process.stdout.write('\n'); return null; }
      if (!process.stdin.isTTY) process.stdout.write(`${value}\n`);
      const answer = String(value).trim();
      return answer === '' && fallback !== undefined ? fallback : answer;
    },
    close: () => rl.close(),
  };
}

export async function confirm(question: string, assumeYes: boolean): Promise<boolean> {
  if (assumeYes) { console.log(`${question} yes (--yes)`); return true; }
  const p = prompter();
  const a = await p.ask(`${question} (y/N)`);
  p.close();
  return /^y(es)?$/i.test(a ?? '');
}
