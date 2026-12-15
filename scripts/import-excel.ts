// Imports a filled-in intake template. Checks every row first and lists all problems by sheet
// and row; writes nothing until there are none and you confirm.
//   npm run import-excel -- site.xlsx --project SPH-1 [--visit 3 | --visit-date 2026-12-16 --purpose survey]
//                                     [--source laser] [--by 1] [--check] [--yes]
//   --check  only validate and preview, never write
import ExcelJS from 'exceljs';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import { makePool } from './db.ts';
import { SHEETS } from './excel-template.ts';
import { loadVocab } from './lib/vocab.ts';
import {
  commitPlan, contextFor, createBatch, emptyInput, needsProject, needsVisit, preview, printErrors, validate, type IntakeInput,
} from './lib/intake.ts';
import { UserError, checkDate, confirm, readArgs, resolvePerson, resolveProject, run, today } from './lib/cli.ts';

/** Reads the four data sheets into text rows (Excel row numbers kept for error messages). */
export async function readWorkbook(buffer: Buffer): Promise<IntakeInput> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as unknown as ArrayBuffer);
  const input = emptyInput();
  for (const [sheetName, cols] of Object.entries(SHEETS) as [keyof IntakeInput, (typeof SHEETS)['spaces']][]) {
    const ws = wb.worksheets.find((w) => w.name.trim().toLowerCase() === sheetName);
    if (!ws) continue;
    // Map header text → column number, accepting the header or the key, with or without '*'.
    const colOf = new Map<string, number>();
    ws.getRow(1).eachCell((cell, n) => {
      const h = cell.text.replace('*', '').trim().toLowerCase();
      const c = cols.find((x) => x.header === h || x.key === h);
      if (c) colOf.set(c.key, n);
    });
    const missing = cols.filter((c) => c.required && !colOf.has(c.key)).map((c) => c.header);
    if (missing.length) throw new UserError(`Sheet "${sheetName}" is missing the column(s): ${missing.join(', ')}`);
    for (let r = 2; r <= ws.rowCount; r++) {
      const row = ws.getRow(r);
      const rec: Record<string, string | number> = { row: r };
      let any = false;
      for (const [key, n] of colOf) {
        const t = row.getCell(n).text?.trim() ?? '';
        if (t) { rec[key] = t; any = true; }
      }
      if (any) (input[sheetName] as unknown as Record<string, string | number>[]).push(rec);
    }
  }
  return input;
}

if (import.meta.main) {
  await run(async () => {
    const { flags, positionals } = readArgs({ check: { type: 'boolean' } });
    if (!positionals[0] || flags.help) {
      console.log('Usage: npm run import-excel -- <file.xlsx> --project CODE [--visit ID | --visit-date YYYY-MM-DD] [--source tape|laser|app] [--by PERSON] [--check] [--yes]');
      return;
    }
    const file = resolve(positionals[0]);
    const buffer = await readFile(file);
    const pool = makePool();
    try {
      const project = await resolveProject(pool, flags.project as string | undefined);
      const by = await resolvePerson(pool, flags.by as string | undefined);
      const vocab = await loadVocab(pool);
      const source = (flags.source as string | undefined) ?? 'tape';
      const input = await readWorkbook(buffer);
      const total = input.spaces.length + input.measurements.length + input.observations.length + input.vendors.length;
      console.log(`${basename(file)}: ${input.spaces.length} space, ${input.measurements.length} measurement, ${input.observations.length} observation and ${input.vendors.length} vendor row(s).`);
      if (total === 0) throw new UserError('Nothing to import: all four sheets are empty.');

      const { plan, errors } = validate(input, await contextFor(pool, vocab, project?.id ?? null, source));
      if (needsProject(plan) && !project) errors.unshift({ section: 'spaces', row: 0, message: 'This file has spaces, measurements or observations: add --project CODE' });
      if (errors.length) { printErrors(errors); process.exitCode = 1; return; }

      const visit = needsVisit(plan)
        ? flags.visit
          ? { id: Number(flags.visit) }
          : { date: checkDate((flags['visit-date'] as string | undefined) ?? today()), purpose: (flags.purpose as string | undefined) ?? 'survey', led_by: by }
        : null;
      preview(plan);
      if (visit) console.log(`\nSite visit: ${'id' in visit ? `existing #${visit.id}` : `new, ${visit.date} (${visit.purpose})`}`);
      if (flags.check) { console.log('\n--check: nothing written.'); return; }
      if (!(await confirm(`\nWrite this into ${project ? `project ${project.code}` : 'the vendor list'}?`, Boolean(flags.yes)))) {
        console.log('Nothing written.');
        return;
      }

      const sha256 = createHash('sha256').update(buffer).digest('hex');
      const c = await pool.connect();
      try {
        await c.query('BEGIN');
        if (by) await c.query(`SELECT set_config('app.person_id', $1, true)`, [String(by)]);
        const batchId = await createBatch(c, {
          project_id: project?.id ?? null, method: 'excel', source_filename: basename(file), source_sha256: sha256, parser: 'import-excel v1', created_by: by,
        });
        await c.query(`UPDATE intake_batch SET status = 'parsed', parsed = $2, parsed_at = now() WHERE id = $1`, [batchId, JSON.stringify(input)]);
        const counts = await commitPlan(c, plan, { batchId, projectId: project?.id ?? null, visit, source });
        await c.query('COMMIT');
        console.log(`\nWritten as intake batch #${batchId}:`, counts);
      } catch (e) {
        await c.query('ROLLBACK');
        throw e;
      } finally {
        c.release();
      }
    } finally {
      await pool.end();
    }
  });
}
