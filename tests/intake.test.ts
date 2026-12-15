// Phase 3: the shared intake path (validate → commit) for form, Excel and paste. All rolled back.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pool, rolledBack, one, makeProject } from './helpers.ts';
import { loadVocab } from '../scripts/lib/vocab.ts';
import { commitPlan, contextFor, createBatch, emptyInput, validate } from '../scripts/lib/intake.ts';
import { buildTemplate } from '../scripts/excel-template.ts';
import { readWorkbook } from '../scripts/import-excel.ts';
import { parseShorthand } from '../scripts/lib/shorthand.ts';

after(() => pool.end());

test('validation reports every problem by section, row and field', async () => {
  const vocab = await loadVocab(pool);
  const ctx = { vocab, existingSpaces: new Map([['kitchen', 'Kitchen']]), existingVendors: new Map<string, number>(), defaultSource: 'tape' };
  const { errors } = validate({
    spaces: [{ row: 2, name: 'Kitchen' }, { row: 3, name: 'Bed 2', length: '14' }],
    measurements: [{ row: 2, space: 'Garage', element_type: 'windw', dimension: 'width', value: `4'` }],
    observations: [{ row: 2, category: 'crack', severity: 'urgent', description: '' }],
    vendors: [{ row: 2, name: 'Cool Air', trade: 'ac', design: 'maybe' }],
  }, ctx);
  const got = errors.map((e) => `${e.section}:${e.row}:${e.field}`);
  assert.deepEqual(got, [
    'spaces:2:name', 'spaces:3:length', 'measurements:2:space', 'measurements:2:element_type',
    'observations:2:description', 'observations:2:severity', 'vendors:2:design', 'vendors:2:design/supply/install/maintain',
  ]);
  assert.match(errors[0].message, /already exists/);
  assert.match(errors[1].message, /no unit/);
});

test('paste: the example notes become a room, three window sizes and a crack, traced to one batch', async () => {
  const notes = await readFile(join(import.meta.dirname, 'fixtures', 'site-notes.txt'), 'utf8');
  await rolledBack(async (c) => {
    const p = await makeProject(c, 'T-PASTE');
    const vocab = await loadVocab(c);
    const ctx = await contextFor(c, vocab, p, 'tape');
    const parsed = parseShorthand(notes, vocab, ctx.existingSpaces);
    assert.deepEqual(parsed.errors, []);
    const { plan, errors } = validate(parsed.input, ctx);
    assert.deepEqual(errors, []);
    assert.deepEqual([plan.spaces[0].length?.mm, plan.spaces[0].width?.mm], [4420, 3658]);
    assert.deepEqual(plan.measurements.map((m) => [m.dimension, m.value_mm]), [['width', 1219], ['height', 1524], ['sill_height', 762]]);

    const batchId = await createBatch(c, { project_id: p, method: 'paste', raw_text: notes, parser: 'shorthand v1' });
    const counts = await commitPlan(c, plan, { batchId, projectId: p, visit: { date: '2026-12-16', purpose: 'survey', led_by: null }, source: 'tape' });
    assert.equal(counts.measurements, 5); // 3 window sizes + the room's length and width
    assert.equal(counts.observations, 1);

    const traced = await one<{ n: number }>(c, `
      SELECT (SELECT count(*) FROM space WHERE intake_batch_id = $1) + (SELECT count(*) FROM measurement WHERE intake_batch_id = $1)
           + (SELECT count(*) FROM observation WHERE intake_batch_id = $1) + (SELECT count(*) FROM site_visit WHERE intake_batch_id = $1) AS n`, [batchId]);
    assert.equal(Number(traced.n), 8);
    const room = await one<{ raw_text: string; value_mm: number }>(c,
      `SELECT raw_text, value_mm FROM measurement WHERE intake_batch_id = $1 AND element_type = 'room' AND dimension = 'length'`, [batchId]);
    assert.deepEqual(room, { raw_text: `14'6`, value_mm: 4420 });
    assert.equal((await one<{ status: string }>(c, 'SELECT status FROM intake_batch WHERE id = $1', [batchId])).status, 'committed');
    assert.equal(Number((await one<{ area_sqft: string }>(c, `SELECT area_sqft FROM space WHERE project_id = $1`, [p])).area_sqft), 174.03);
  });
});

test('Excel: the template round-trips through the importer, vendors included', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'as-xlsx-'));
  const file = join(dir, 'template.xlsx');
  const vocab = await loadVocab(pool);
  await buildTemplate(vocab, file);

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(file);
  assert.deepEqual(wb.worksheets.map((w) => w.name), ['README', 'spaces', 'measurements', 'observations', 'vendors', 'lists']);
  // Type into rows 2, 3... as a person would (the dropdowns already reach row 500).
  const fill = (sheet: string, r: number, values: string[]) =>
    values.forEach((v, i) => { if (v) wb.getWorksheet(sheet)!.getCell(r, i + 1).value = v; });
  fill('spaces', 2, ['Master bed', 'bedroom', '1st', `13'`, `11'6"`, '2900']);
  fill('measurements', 2, ['Master bed', 'door', 'D1', 'width', `3'`, 'laser']);
  fill('observations', 2, ['Master bed', 'damp', 'high', 'Damp patch on outer wall']);
  fill('vendors', 2, ['Test Cooling Co', 'company', 'Ravi', '9800000000', '', '', 'Pune', '', 'ac_hvac', 'N', 'Y', 'Y', 'Y']);
  fill('vendors', 3, ['Test Cooling Co', '', '', '', '', '', '', '', 'electrical', '', '', 'Y', '']);
  const input = await readWorkbook(Buffer.from(await wb.xlsx.writeBuffer()));
  assert.equal(input.spaces[0].row, 2);

  await rolledBack(async (c) => {
    const p = await makeProject(c, 'T-XLSX');
    const { plan, errors } = validate(input, await contextFor(c, vocab, p, 'tape'));
    assert.deepEqual(errors, []);
    assert.equal(plan.observations[0].category, 'damp_seepage');
    assert.equal(plan.vendors.length, 1);
    assert.equal(plan.vendors[0].trades.length, 2);
    const batchId = await createBatch(c, { project_id: p, method: 'excel', source_filename: 'template.xlsx' });
    const counts = await commitPlan(c, plan, { batchId, projectId: p, visit: { date: '2026-12-16', purpose: 'survey', led_by: null }, source: 'tape' });
    assert.deepEqual([counts.spaces, counts.measurements, counts.observations, counts.vendors_new, counts.vendor_trades], [1, 4, 1, 1, 2]);
    const cap = await c.query(`SELECT trade_code, capability FROM vendor_capability WHERE vendor = 'Test Cooling Co' ORDER BY trade_code`);
    assert.deepEqual(cap.rows, [{ trade_code: 'ac_hvac', capability: 'executes' }, { trade_code: 'electrical', capability: 'executes' }]);
  });
});

test('nothing is written when the plan has no project or visit to go to', async () => {
  await rolledBack(async (c) => {
    const vocab = await loadVocab(c);
    const { plan } = validate({ ...emptyInput(), measurements: [{ row: 1, element_type: 'wall', dimension: 'length', value: '3000' }] },
      await contextFor(c, vocab, null, 'tape'));
    const batchId = await createBatch(c, { project_id: null, method: 'form' });
    await assert.rejects(commitPlan(c, plan, { batchId, projectId: null, visit: null, source: 'tape' }), /give a project/);
  });
});
