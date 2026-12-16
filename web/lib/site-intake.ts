// Turning pasted notes, an Excel file or a single form into rows: the website's side of scripts/lib/intake.ts.
// Same path as the commands: text as typed → validate() → preview → save in one transaction, tied to an intake_batch.
// (Moved from web/intake-web.ts without its HTML: the React screens draw the preview and the examples.)
import { createHash } from 'node:crypto';
import type pg from 'pg';
import type { Vocab } from '../../scripts/lib/vocab.ts';
import { parseShorthand } from '../../scripts/lib/shorthand.ts';
import { readWorkbook } from '../../scripts/import-excel.ts';
import {
  commitPlan, contextFor, createBatch, markParsed, markRejected, validate,
  type CommitCounts, type IntakeInput, type Plan, type RowError,
} from '../../scripts/lib/intake.ts';
import { UserError } from '../../scripts/lib/cli.ts';
import { tx } from '../data.ts';
import { vocabOf } from '../api/lib.ts';

export interface Checked { batchId: number; plan: Plan; errors: RowError[]; assumptions: string[] }

/** Keeps the text, checks it, and records the outcome on the batch. Errors leave the batch rejected. */
async function check(pool: pg.Pool, projectId: number, batch: Parameters<typeof createBatch>[1], input: IntakeInput,
  source: string, extraErrors: RowError[] = [], assumptions: string[] = []): Promise<Checked> {
  const batchId = await createBatch(pool, batch);
  const ctx = await contextFor(pool, await vocabOf(pool), projectId, source);
  const { plan, errors } = validate(input, ctx);
  const all = [...extraErrors, ...errors].sort((a, b) => a.row - b.row);
  await markParsed(pool, batchId, input, all);
  if (all.length) await markRejected(pool, batchId, 'problems found');
  return { batchId: Number(batchId), plan, errors: all, assumptions };
}

export async function checkPaste(pool: pg.Pool, projectId: number, notes: string, source: string): Promise<Checked> {
  const vocab = await vocabOf(pool);
  const ctx = await contextFor(pool, vocab, projectId, source);
  const parsed = parseShorthand(notes, vocab, ctx.existingSpaces);
  const input = { ...parsed.input, measurements: parsed.input.measurements.map((m) => ({ ...m, source })) };
  return check(pool, projectId, { project_id: projectId, method: 'paste', raw_text: notes, parser: 'shorthand v1' }, input, source, parsed.errors, parsed.assumptions);
}

export async function checkExcel(pool: pg.Pool, projectId: number, file: File, source: string): Promise<Checked | { fileError: string }> {
  const buffer = Buffer.from(await file.arrayBuffer());
  let input: IntakeInput;
  try {
    input = await readWorkbook(buffer);
  } catch (e) {
    // A missing column is explained by readWorkbook itself; anything else means it isn't an .xlsx at all.
    const why = e instanceof UserError ? (e as Error).message : 'It is not an Excel .xlsx file';
    return { fileError: `Could not read "${file.name}". ${why.replace(/^./, (ch) => ch.toUpperCase()).replace(/\.$/, '')}. Start from the template.` };
  }
  const sha = createHash('sha256').update(buffer).digest('hex');
  return check(pool, projectId, { project_id: projectId, method: 'excel', source_filename: file.name, source_sha256: sha, parser: 'import-excel v1' }, input, source);
}

/** One row typed into a form on the site: checked and, when clean, saved straight away. */
export async function saveOne(pool: pg.Pool, projectId: number, visitId: number, input: IntakeInput, source: string, typed: string): Promise<RowError[]> {
  const ctx = await contextFor(pool, await vocabOf(pool), projectId, source);
  const { plan, errors } = validate(input, ctx);
  if (errors.length) return errors;
  await tx(pool, async (c) => {
    const batchId = await createBatch(c, { project_id: projectId, method: 'form', raw_text: typed, parser: 'web form v1' });
    await markParsed(c, batchId, input, []);
    await commitPlan(c, plan, { batchId, projectId, visit: { id: visitId }, source });
  });
  return [];
}

/** Saves a checked batch after the person said yes. The rows are checked again: the project may have changed since. */
export async function saveBatch(pool: pg.Pool, projectId: number, visitId: number, batchId: number, source: string):
  Promise<{ counts: CommitCounts } | { errors: RowError[] } | { gone: string }> {
  const b = (await pool.query('SELECT status, parsed FROM intake_batch WHERE id = $1 AND project_id = $2', [batchId, projectId])).rows[0];
  if (!b) return { gone: 'That import is not in this project.' };
  if (b.status !== 'parsed') return { gone: `That import was already ${b.status}.` };
  const ctx = await contextFor(pool, await vocabOf(pool), projectId, source);
  const { plan, errors } = validate(b.parsed as IntakeInput, ctx);
  if (errors.length) {
    await markRejected(pool, batchId, 'problems found when saving');
    return { errors };
  }
  const counts = await tx(pool, (c) => commitPlan(c, plan, { batchId, projectId, visit: { id: visitId }, source }));
  return { counts };
}

export async function discardBatch(pool: pg.Pool, projectId: number, batchId: number): Promise<void> {
  await pool.query(`UPDATE intake_batch SET status = 'rejected', rejected_at = now(), notes = 'not saved'
                     WHERE id = $1 AND project_id = $2 AND status = 'parsed'`, [batchId, projectId]);
}

// ---------------------------------------------------------------- worked examples
// What to type for each way of adding rooms, sizes and problems, and what it turns into. The "turns into" part is
// worked out by the real note reader and checker every time the page is drawn, so it can't drift from what saving
// would do. Nothing here touches the database.

export const EXAMPLE_NOTES = `Living 14'6 x 12' x 9'6
W1 window 4' x 5' sill 2'6
D1 3' x 7'
crack high: near balcony door -> fill and repaint
Master bed 12' x 11'
W2 6' x 4'6 sill 3'
damp: below W2`;

const exampleCtx = (vocab: Vocab) => ({ vocab, existingSpaces: new Map<string, string>(), existingVendors: new Map<string, number>(), defaultSource: 'tape' });

/** The paste and Excel examples: what is typed and what the reader and checker make of it. */
export async function intakeExamples(pool: pg.Pool) {
  const vocab = await vocabOf(pool);
  const parsed = parseShorthand(EXAMPLE_NOTES, vocab, new Map());
  const p = validate(parsed.input, exampleCtx(vocab));
  const input: IntakeInput = {
    spaces: [{ row: 2, name: 'Living', space_type: 'living', floor_label: 'Ground', length: `14'6`, width: `12'`, height: `9'6` },
      { row: 3, name: 'Kitchen', space_type: 'kitchen', floor_label: 'Ground', length: '3050', width: '2.44m' }],
    measurements: [{ row: 2, space: 'Living', element_type: 'window', element_label: 'W1', dimension: 'width', value: `4'`, source: 'tape' },
      { row: 3, space: 'Living', element_type: 'window', element_label: 'W1', dimension: 'sill_height', value: `2'6`, source: 'laser' }],
    observations: [{ row: 2, space: 'Kitchen', category: 'leak', severity: 'high', description: 'Leak under the sink', location_detail: 'below the tap', action_needed: 'plumber to replace trap' }],
    vendors: [],
  };
  const x = validate(input, exampleCtx(vocab));
  return {
    paste: { notes: EXAMPLE_NOTES, plan: p.plan, errors: [...parsed.errors, ...p.errors] },
    excel: { input, plan: x.plan, errors: x.errors },
  };
}
export type IntakeExamples = Awaited<ReturnType<typeof intakeExamples>>;
