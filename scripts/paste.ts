// Paste site notes written in the shorthand (see scripts/lib/shorthand.ts or the README), get a preview,
// and write ONLY after you confirm. No AI: fixed rules, so the same notes always give the same rows.
// The raw text is always kept in intake_batch, even when the notes have problems or you say no.
//   npm run paste -- --project SPH-1 [--file notes.txt] [--visit 3 | --visit-date 2026-12-16] [--source laser] [--by 1] [--yes]
//   --check   only show what would be written; nothing is saved, not even the notes
//   (without --file it asks you to paste the notes and end them with a line holding just a dot)
import { readFile } from 'node:fs/promises';
import { text } from 'node:stream/consumers';
import { makePool } from './db.ts';
import { loadVocab } from './lib/vocab.ts';
import { parseShorthand } from './lib/shorthand.ts';
import { commitPlan, contextFor, createBatch, markParsed, markRejected, preview, printErrors, validate } from './lib/intake.ts';
import { UserError, checkDate, confirm, prompter, readArgs, resolvePerson, resolveProject, run, today } from './lib/cli.ts';

export const PARSER = 'shorthand v1';

if (import.meta.main) {
  await run(async () => {
    const { flags } = readArgs({ file: { type: 'string' }, check: { type: 'boolean' } });
    if (flags.help) {
      console.log('Usage: npm run paste -- --project CODE [--file notes.txt] [--visit ID | --visit-date YYYY-MM-DD] [--source tape|laser|app] [--by PERSON] [--check] [--yes]');
      return;
    }
    const pool = makePool();
    try {
      const project = await resolveProject(pool, flags.project as string | undefined);
      if (!project) throw new UserError('Give the project: --project CODE');
      const by = await resolvePerson(pool, flags.by as string | undefined);
      const source = (flags.source as string | undefined) ?? 'tape';
      const visitDate = flags.visit ? null : checkDate((flags['visit-date'] as string | undefined) ?? today());

      let notes: string;
      if (flags.file) notes = await readFile(flags.file as string, 'utf8');
      else if (process.stdin.isTTY) {
        console.log('Paste the site notes, then type a line with just a dot (.) and press Enter:');
        const p = prompter();
        const lines: string[] = [];
        for (let l = await p.ask('>'); l !== null && l !== '.'; l = await p.ask('>')) lines.push(l);
        p.close();
        notes = lines.join('\n');
      } else {
        notes = await text(process.stdin); // piped: the confirmation can't be answered, so --yes is needed to write
        if (!flags.yes && !flags.check) console.log('Notes were piped in, so the confirmation below cannot be answered: use --file, or --yes to write without asking.');
      }
      if (!notes.trim()) throw new UserError('No notes given.');

      const check = Boolean(flags.check);
      const batchId = check ? null : await createBatch(pool, { project_id: project.id, method: 'paste', raw_text: notes, parser: PARSER, created_by: by });
      if (batchId) console.log(`Notes saved as intake batch #${batchId}.`);

      const vocab = await loadVocab(pool);
      const ctx = await contextFor(pool, vocab, project.id, source);
      const parsed = parseShorthand(notes, vocab, ctx.existingSpaces);
      const validated = validate({ ...parsed.input, measurements: parsed.input.measurements.map((m) => ({ ...m, source })) }, ctx);
      const errors = [...parsed.errors, ...validated.errors].sort((a, b) => a.row - b.row);
      if (batchId) await markParsed(pool, batchId, parsed.input, errors);
      if (errors.length) {
        printErrors(errors, 'line');
        if (batchId) await markRejected(pool, batchId, 'problems in the notes');
        process.exitCode = 1;
        return;
      }

      const { plan } = validated;
      preview(plan, 'line');
      if (parsed.assumptions.length) {
        console.log('\nCheck these:');
        for (const a of parsed.assumptions) console.log(`  - ${a}`);
      }
      const visit = flags.visit ? { id: Number(flags.visit) } : { date: visitDate!, purpose: (flags.purpose as string | undefined) ?? 'survey', led_by: by };
      console.log(`\nSite visit: ${'id' in visit ? `existing #${visit.id}` : `new, ${visit.date} (${visit.purpose})`}`);
      if (check || batchId == null) { console.log('\n--check: nothing written.'); return; }

      if (!(await confirm(`\nWrite this into project ${project.code}?`, Boolean(flags.yes)))) {
        await markRejected(pool, batchId, 'not confirmed');
        console.log(`Nothing written. The notes stay in intake batch #${batchId} (status rejected).`);
        return;
      }
      const c = await pool.connect();
      try {
        await c.query('BEGIN');
        if (by) await c.query(`SELECT set_config('app.person_id', $1, true)`, [String(by)]);
        const counts = await commitPlan(c, plan, { batchId, projectId: project.id, visit, source });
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
