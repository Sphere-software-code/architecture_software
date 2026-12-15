// Paste messy site notes; Claude turns them into rows, this script converts lengths to mm,
// shows a preview, and writes ONLY after you confirm. The raw text is always kept in intake_batch,
// even when parsing fails or you say no.
//   npm run paste -- --project SPH-1 [--file notes.txt] [--visit 3 | --visit-date 2026-12-16] [--source laser] [--by 1] [--yes]
//   (without --file it asks you to paste the notes and end them with a line holding just a dot)
//   --from-json parsed.json   skip Claude and use a saved parse (for testing without an API key)
//
// Claude only finds the structure and copies every length exactly as written ("14'6"); the conversion
// to mm is done here by the same parser the form and Excel use, so the arithmetic is never the model's.
import Anthropic from '@anthropic-ai/sdk';
import { readFile } from 'node:fs/promises';
import { text } from 'node:stream/consumers';
import { makePool } from './db.ts';
import { allowed, loadVocab, type Vocab } from './lib/vocab.ts';
import {
  commitPlan, contextFor, createBatch, markParsed, markRejected, preview, printErrors, validate, type IntakeInput,
} from './lib/intake.ts';
import { UserError, checkDate, confirm, prompter, readArgs, resolvePerson, resolveProject, run, today } from './lib/cli.ts';

export const MODEL = process.env.PASTE_MODEL || 'claude-opus-5-5';

/** What Claude must return. All strings; "" means not given. */
export interface ParsedNotes {
  spaces: { name: string; space_type: string; floor_label: string; length: string; width: string; height: string; notes: string }[];
  measurements: { space: string; element_type: string; element_label: string; dimension: string; value: string; notes: string }[];
  observations: { space: string; category: string; severity: string; description: string; location_detail: string; action_needed: string }[];
  assumptions: string[];
}

const obj = (fields: string[]) => ({
  type: 'object', additionalProperties: false, required: fields,
  properties: Object.fromEntries(fields.map((f) => [f, { type: 'string' }])),
});
export const SCHEMA = {
  type: 'object', additionalProperties: false, required: ['spaces', 'measurements', 'observations', 'assumptions'],
  properties: {
    spaces: { type: 'array', items: obj(['name', 'space_type', 'floor_label', 'length', 'width', 'height', 'notes']) },
    measurements: { type: 'array', items: obj(['space', 'element_type', 'element_label', 'dimension', 'value', 'notes']) },
    observations: { type: 'array', items: obj(['space', 'category', 'severity', 'description', 'location_detail', 'action_needed']) },
    assumptions: { type: 'array', items: { type: 'string' } },
  },
};

export function systemPrompt(vocab: Vocab): string {
  const list = (k: string) => allowed(vocab, k).join(', ');
  return `You turn an interior designer's rough site-visit notes into structured rows for a project database.
The notes come from Indian residential and office sites; lengths are usually in feet and inches (14'6 means 14 feet 6 inches).

Rules:
- Copy every length EXACTLY as written in the notes ("14'6", "12'", "2'6", "4420"). Never convert units or do arithmetic; the program converts.
- spaces: one per room or area mentioned. "Living 14'6 x 12'" means name "Living", length "14'6", width "12'" (first number is length, second is width).
  Height only if a ceiling or room height is given. space_type from: ${list('space.space_type')} (or "" if unclear).
  Do NOT repeat a room's length/width/height as measurements.
- measurements: every other number. One row per number. "window W1 4' x 5' sill 2'6" in the Living room gives three rows, all space "Living",
  element_type "window", element_label "W1": dimension "width" value "4'", dimension "height" value "5'", dimension "sill_height" value "2'6".
  For an opening, the first number is width and the second is height.
  element_type from: ${list('measurement.element_type')}. dimension from: ${list('measurement.dimension')}.
  space is the room the item belongs to (the room the note is about), or "" if none.
- observations: existing conditions or damage (cracks, damp, leaks, broken tiles, sagging ceilings...). category from: ${list('observation.category')}.
  severity from: ${list('observation.severity')}; if the notes don't say, judge it and add an assumption saying so.
  description: short, in the designer's words. location_detail: where exactly, if said. action_needed: only if the notes say what to do, else "".
- Use "" for anything not given. Do not invent rooms, numbers or problems that are not in the notes.
- assumptions: list every guess you made (a severity you judged, which room an item belongs to, how you read an unclear number), one short sentence each. Empty if none.`;
}

export async function parseWithClaude(notes: string, vocab: Vocab): Promise<ParsedNotes> {
  // An empty ANTHROPIC_API_KEY= line in .env would hide other credentials from the SDK.
  if (process.env.ANTHROPIC_API_KEY === '') delete process.env.ANTHROPIC_API_KEY;
  const client = new Anthropic();
  let response;
  try {
    response = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'medium', format: { type: 'json_schema', schema: SCHEMA } },
      system: systemPrompt(vocab),
      messages: [{ role: 'user', content: `<site_notes>\n${notes}\n</site_notes>` }],
    });
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) throw new UserError('Claude rejected the API key: put a valid ANTHROPIC_API_KEY in .env');
    if (e instanceof Anthropic.RateLimitError) throw new UserError('Claude API rate limit hit; try again in a minute.');
    if (e instanceof Anthropic.APIError) throw new UserError(`Claude API error ${e.status ?? ''}: ${e.message}`);
    if (e instanceof Error && /credentials|api.?key|apiKey/i.test(e.message)) throw new UserError('No Claude API key: put ANTHROPIC_API_KEY=... in .env');
    throw e;
  }
  if (response.stop_reason === 'refusal') throw new UserError('Claude declined to parse these notes.');
  if (response.stop_reason === 'max_tokens') throw new UserError('The notes were too long to parse in one go; split them.');
  const textBlock = response.content.find((b) => b.type === 'text');
  if (!textBlock || textBlock.type !== 'text') throw new UserError('Claude returned no text.');
  return JSON.parse(textBlock.text) as ParsedNotes;
}

/** Claude's rows → the same text rows the Excel importer produces (row = item number in each list). */
export function toInput(p: ParsedNotes, source: string): IntakeInput {
  return {
    spaces: p.spaces.map((s, i) => ({ row: i + 1, ...s })),
    measurements: p.measurements.map((m, i) => ({ row: i + 1, ...m, source })),
    observations: p.observations.map((o, i) => ({ row: i + 1, ...o })),
    vendors: [],
  };
}

if (import.meta.main) {
  await run(async () => {
    const { flags } = readArgs({ file: { type: 'string' }, 'from-json': { type: 'string' } });
    if (flags.help) {
      console.log('Usage: npm run paste -- --project CODE [--file notes.txt] [--visit ID | --visit-date YYYY-MM-DD] [--source tape|laser|app] [--by PERSON] [--yes] [--from-json parsed.json]');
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
        notes = await text(process.stdin); // piped: there is no way to answer the confirmation, so --yes is needed
        if (!flags.yes) console.log('Notes were piped in, so the confirmation below cannot be answered: use --file, or --yes to write without asking.');
      }
      if (!notes.trim()) throw new UserError('No notes given.');

      // Keep the raw text first, whatever happens next.
      const parser = flags['from-json'] ? `from-json ${flags['from-json']}` : MODEL;
      const batchId = await createBatch(pool, { project_id: project.id, method: 'paste', raw_text: notes, parser, created_by: by });
      console.log(`Notes saved as intake batch #${batchId}. Parsing with ${parser}...`);

      const vocab = await loadVocab(pool);
      let parsed: ParsedNotes;
      try {
        parsed = flags['from-json']
          ? JSON.parse(await readFile(flags['from-json'] as string, 'utf8'))
          : await parseWithClaude(notes, vocab);
      } catch (e) {
        await markRejected(pool, batchId, `parse failed: ${(e as Error).message}`);
        throw e;
      }
      const { plan, errors } = validate(toInput(parsed, source), await contextFor(pool, vocab, project.id, source));
      await markParsed(pool, batchId, parsed, errors);
      if (errors.length) {
        printErrors(errors);
        await markRejected(pool, batchId, 'validation errors');
        process.exitCode = 1;
        return;
      }

      preview(plan);
      if (parsed.assumptions.length) {
        console.log('\nAssumptions Claude made (check these):');
        for (const a of parsed.assumptions) console.log(`  - ${a}`);
      }
      const visit = flags.visit ? { id: Number(flags.visit) } : { date: visitDate!, purpose: (flags.purpose as string | undefined) ?? 'survey', led_by: by };
      console.log(`\nSite visit: ${'id' in visit ? `existing #${visit.id}` : `new, ${visit.date} (${visit.purpose})`}`);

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
