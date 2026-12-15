// Turning pasted notes, an Excel file or a single form into rows: the website's side of scripts/lib/intake.ts.
// Same path as the commands: text as typed → validate() → preview → save in one transaction, tied to an intake_batch.
import { createHash } from 'node:crypto';
import { html } from 'hono/html';
import type pg from 'pg';
import { formatFtIn, parseLength } from '../scripts/lib/length.ts';
import { loadVocab, type Vocab } from '../scripts/lib/vocab.ts';
import { parseShorthand } from '../scripts/lib/shorthand.ts';
import { readWorkbook } from '../scripts/import-excel.ts';
import {
  commitPlan, contextFor, createBatch, markParsed, markRejected, validate,
  type CommitCounts, type IntakeInput, type MeasurementPlan, type Plan, type RowError,
} from '../scripts/lib/intake.ts';
import { tx } from './data.ts';
import { UserError } from '../scripts/lib/cli.ts';
import type { Html } from './ui.ts';

export interface Checked { batchId: number; plan: Plan; errors: RowError[]; assumptions: string[] }

let vocabCache: Vocab | null = null;
export const vocabOf = async (pool: pg.Pool) => (vocabCache ??= await loadVocab(pool));

/** Keeps the text, checks it, and records the outcome on the batch. Errors leave the batch rejected. */
async function check(pool: pg.Pool, projectId: number, batch: Parameters<typeof createBatch>[1], input: IntakeInput,
  source: string, extraErrors: RowError[] = [], assumptions: string[] = []): Promise<Checked> {
  const batchId = await createBatch(pool, batch);
  const ctx = await contextFor(pool, await vocabOf(pool), projectId, source);
  const { plan, errors } = validate(input, ctx);
  const all = [...extraErrors, ...errors].sort((a, b) => a.row - b.row);
  await markParsed(pool, batchId, input, all);
  if (all.length) await markRejected(pool, batchId, 'problems found');
  return { batchId, plan, errors: all, assumptions };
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
    const why = e instanceof UserError ? (e as Error).message : 'it is not an Excel .xlsx file';
    return { fileError: `Could not read "${file.name}": ${why}. Start from the template.` };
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

// ---------------------------------------------------------------- HTML

const ftin = (d: { mm: number; raw: string } | null) => (d ? html`${d.mm} mm <span class="muted">(${formatFtIn(d.mm)}) ← ${d.raw}</span>` : '');
const words = (s: string | null) => (s ?? '').replaceAll('_', ' ');

export function errorsHtml(errors: RowError[], rowWord: 'row' | 'line'): Html {
  return html`<div class="err"><b>${errors.length} problem${errors.length > 1 ? 's' : ''} found. Nothing was saved.</b>
${errors.map((e) => html`\n${rowWord === 'line' ? `line ${e.row}` : `${e.section} row ${e.row}`}${e.field ? ` [${e.field}]` : ''}: ${e.message}`)}</div>`;
}

export function planHtml(plan: Plan, rowWord: 'row' | 'line'): Html {
  const rw = rowWord === 'line' ? 'Line' : 'Row';
  return html`
${plan.spaces.length ? html`<h2>Rooms (${plan.spaces.length})</h2><table><tr><th>${rw}</th><th>Name</th><th>Type</th><th>Floor</th><th>Length</th><th>Width</th><th>Height</th></tr>
${plan.spaces.map((s) => html`<tr><td>${s.row}</td><td>${s.name}</td><td>${words(s.space_type)}</td><td>${s.floor_label ?? ''}</td><td>${ftin(s.length)}</td><td>${ftin(s.width)}</td><td>${ftin(s.height)}</td></tr>`)}</table>` : ''}
${plan.measurements.length ? html`<h2>Measurements (${plan.measurements.length})</h2><table><tr><th>${rw}</th><th>Room</th><th>Element</th><th>Dimension</th><th>mm</th><th>ft-in</th><th>Typed</th><th>Source</th><th>Notes</th></tr>
${plan.measurements.map((m) => html`<tr><td>${m.row}</td><td>${m.space ?? ''}</td><td>${[m.element_type, m.element_label].filter(Boolean).join(' ')}</td><td>${words(m.dimension)}</td>
<td>${m.value_mm}</td><td>${formatFtIn(m.value_mm)}</td><td>${m.raw_text}</td><td>${m.source}</td><td>${m.notes ?? ''}</td></tr>`)}</table>` : ''}
${plan.observations.length ? html`<h2>Problems (${plan.observations.length})</h2><table><tr><th>${rw}</th><th>Room</th><th>Category</th><th>Severity</th><th>Description</th><th>Where</th><th>Action</th></tr>
${plan.observations.map((o) => html`<tr><td>${o.row}</td><td>${o.space ?? ''}</td><td>${words(o.category)}</td><td>${o.severity}</td><td>${o.description}</td><td>${o.location_detail ?? ''}</td><td>${o.action_needed ?? ''}</td></tr>`)}</table>` : ''}
${plan.vendors.length ? html`<h2>Vendors (${plan.vendors.length})</h2><table><tr><th>${rw}</th><th>Vendor</th><th>New?</th><th>Trade</th><th>Design</th><th>Supply</th><th>Install</th><th>Maintain</th><th>Phone</th></tr>
${plan.vendors.flatMap((v) => v.trades.map((t) => html`<tr><td>${t.row}</td><td>${v.name}</td><td>${v.existing_id ? `already in (#${v.existing_id})` : 'new'}</td><td>${t.trade}</td>
<td>${t.does_design ? 'Y' : ''}</td><td>${t.does_supply ? 'Y' : ''}</td><td>${t.does_install ? 'Y' : ''}</td><td>${t.does_maintain ? 'Y' : ''}</td><td>${v.phone ?? ''}</td></tr>`))}</table>` : ''}`;
}

export const SHORTHAND_GUIDE = html`<details class="small"><summary>How to write the notes</summary>
<table style="margin-top:8px"><tr><th>Write</th><th>Means</th></tr>
<tr><td><code>Living 14'6 x 12'</code></td><td>a room: name, then length x width; add <code>x 9'6</code> or <code>h 9'6</code> for height</td></tr>
<tr><td><code>W1 window 4' x 5' sill 2'6</code></td><td>an item in the current room: label and/or element, sizes, then named sizes</td></tr>
<tr><td><code>D1 3' x 7'</code></td><td>the label alone is enough for W (window), D (door), O (opening), B (beam), C (column), N (niche), S (shaft)</td></tr>
<tr><td><code>beam depth 1'2</code></td><td>named sizes: sill, lintel, h, w, l, depth, dia, offset, thk</td></tr>
<tr><td><code>ceiling 9'</code></td><td>a ceiling's single size is its height</td></tr>
<tr><td><code>crack high: near balcony door -> fill and repaint</code></td><td>a problem: category, optional severity, text, optional -> action (no severity = medium)</td></tr>
<tr><td><code>Kitchen</code></td><td>a room name alone switches to that room</td></tr>
<tr><td><code># anything</code></td><td>ignored</td></tr></table>
<p>Sizes: <code>14'6</code>, <code>14' 6"</code>, <code>14ft 6in</code>, <code>4420</code> (mm), <code>4.42m</code>, <code>442cm</code>. For a window, door or opening A x B is width x height;
for a wall, length x height; for a beam or column, width x depth. Items can follow a room on one line, separated by commas.
Problem words: crack, damp/seepage, leak, structural, electrical, plumbing, damage/broken, uneven, pest/termite, existing, note.</p></details>`;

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
const mmFt = (mm: number) => html`<b class="font-medium">${mm} mm</b> <span class="text-muted">(${formatFtIn(mm).replace(/ 0"$/, '')})</span>`;
const sqft = (l: number, w: number) => Math.round((l * w) / 92903.04 * 10) / 10;

/** "It becomes": one plain line per room, item and problem. */
function becomes(plan: Plan, errors: RowError[]): Html {
  const items = new Map<string, MeasurementPlan[]>();
  for (const m of plan.measurements) { const k = `${m.space ?? ''}|${m.element_type}|${m.element_label ?? ''}`; items.set(k, [...(items.get(k) ?? []), m]); }
  return html`<ul class="example-out">
${plan.spaces.map((r) => html`<li><span class="tag">Room</span> <b>${r.name}</b>${r.floor_label ? html` <span class="text-muted">· ${r.floor_label}</span>` : ''}:
${[r.length, r.width, r.height].filter(Boolean).map((d, i) => html`${i ? ' × ' : ''}${mmFt(d!.mm)}`)}${r.length && r.width ? html` <span class="text-muted">= ${sqft(r.length.mm, r.width.mm)} sq ft</span>` : ''}</li>`)}
${[...items.values()].map((ms) => html`<li><span class="tag">Size</span> ${ms[0].space ? html`${ms[0].space}, ` : ''}<b>${[words(ms[0].element_type), ms[0].element_label].filter(Boolean).join(' ')}</b>:
${ms.map((m, i) => html`${i ? ', ' : ''}${words(m.dimension)} ${mmFt(m.value_mm)}`)}</li>`)}
${plan.observations.map((o) => html`<li><span class="tag">Problem</span> ${o.space ? html`${o.space}, ` : ''}<b>${words(o.category)}</b> (${o.severity}): ${o.description}${o.location_detail ? `, ${o.location_detail}` : ''}${o.action_needed ? html` <span class="text-muted">→ ${o.action_needed}</span>` : ''}</li>`)}
${errors.map((e) => html`<li class="text-late">line ${e.row}: ${e.message}</li>`)}</ul>`;
}

const exampleBox = (title: string, typed: Html, out: Html, stacked = false) => html`<div class="example"><div class="example-head">${title} <span class="tag">example, not saved</span></div>
<div class="example-grid ${stacked ? 'stacked' : ''}"><div class="min-w-0"><div class="label-mono mb-1.5">You type</div>${typed}</div><div class="min-w-0"><div class="label-mono mb-1.5">It becomes</div>${out}</div></div></div>`;

/** Pasted notes: the example text and what the reader makes of it. */
export function pasteExample(vocab: Vocab): Html {
  const parsed = parseShorthand(EXAMPLE_NOTES, vocab, new Map());
  const { plan, errors } = validate(parsed.input, exampleCtx(vocab));
  return exampleBox('Paste notes', html`<pre class="example-in">${EXAMPLE_NOTES}</pre>`, becomes(plan, [...parsed.errors, ...errors]));
}

/** The Excel template: a few filled-in rows per sheet and what the checker makes of them. */
export function excelExample(vocab: Vocab): Html {
  const input: IntakeInput = {
    spaces: [{ row: 2, name: 'Living', space_type: 'living', floor_label: 'Ground', length: `14'6`, width: `12'`, height: `9'6` },
      { row: 3, name: 'Kitchen', space_type: 'kitchen', floor_label: 'Ground', length: '3050', width: '2.44m' }],
    measurements: [{ row: 2, space: 'Living', element_type: 'window', element_label: 'W1', dimension: 'width', value: `4'`, source: 'tape' },
      { row: 3, space: 'Living', element_type: 'window', element_label: 'W1', dimension: 'sill_height', value: `2'6`, source: 'laser' }],
    observations: [{ row: 2, space: 'Kitchen', category: 'leak', severity: 'high', description: 'Leak under the sink', location_detail: 'below the tap', action_needed: 'plumber to replace trap' }],
    vendors: [],
  };
  const { plan, errors } = validate(input, exampleCtx(vocab));
  const sheet = (name: string, head: string[], rows: (string | null | undefined)[][]) => html`<div class="mb-2"><div class="text-[12px] text-muted">sheet <b class="font-mono">${name}</b></div>
<div class="overflow-x-auto"><table class="example-sheet"><tr>${head.map((h) => html`<th>${h}</th>`)}</tr>${rows.map((r) => html`<tr>${r.map((x) => html`<td>${x ?? ''}</td>`)}</tr>`)}</table></div></div>`;
  return exampleBox('Excel template', html`
${sheet('spaces', ['name', 'space_type', 'floor', 'length', 'width', 'height'], input.spaces.map((r) => [r.name, r.space_type, r.floor_label, r.length, r.width, r.height]))}
${sheet('measurements', ['space', 'element_type', 'element_label', 'dimension', 'value', 'source'], input.measurements.map((m) => [m.space, m.element_type, m.element_label, m.dimension, m.value, m.source]))}
${sheet('observations', ['space', 'category', 'severity', 'description', 'location_detail', 'action_needed'], input.observations.map((o) => [o.space, o.category, o.severity, o.description, o.location_detail, o.action_needed]))}`,
  becomes(plan, errors), true);
}

/** One line under each "one at a time" form: the example values, field by field, and what gets saved. */
export function formExample(kind: 'room' | 'measurement' | 'problem'): Html {
  const mm = (t: string) => { const r = parseLength(t); return 'mm' in r ? r.mm : 0; };
  const field = (label: string, value: string) => html`<span class="whitespace-nowrap">${label} <code>${value}</code></span>`;
  if (kind === 'room') {
    const [l, w, h] = [`14'6`, `12'`, `9'6`].map(mm);
    return html`<div class="example-line"><span class="tag">example</span> ${field('Name', 'Master bed')} · ${field('Type', 'bedroom')} · ${field('Floor', '1st')} · ${field('Length', `14'6`)} · ${field('Width', `12'`)} · ${field('Height', `9'6`)}
<div class="mt-1">saved as ${mmFt(l)} × ${mmFt(w)} × ${mmFt(h)} <span class="text-muted">= ${sqft(l, w)} sq ft</span>. Plain numbers are mm: <code>4420</code>; metres and cm work too: <code>4.42m</code>, <code>442cm</code>.</div></div>`;
  }
  if (kind === 'measurement') return html`<div class="example-line"><span class="tag">example</span> ${field('Room', 'Living')} · ${field('Element', 'window')} · ${field('Label', 'W1')} · ${field('Dimension', 'sill height')} · ${field('Size', `2'6`)}
<div class="mt-1">saved as: Living, window W1, sill height ${mmFt(mm(`2'6`))}. One size per entry: for a window's width and height, add it twice, or paste <code>W1 4' x 5' sill 2'6</code> in the notes.</div></div>`;
  return html`<div class="example-line"><span class="tag">example</span> ${field('Room', 'Kitchen')} · ${field('Category', 'leak')} · ${field('Severity', 'high')} · ${field('What', 'Leak under the sink')} · ${field('Where exactly', 'below the tap')} · ${field('Action needed', 'plumber to replace trap')}
<div class="mt-1">saved as an open problem in the Kitchen, and it shows on the Problems tab until someone marks it resolved.</div></div>`;
}
