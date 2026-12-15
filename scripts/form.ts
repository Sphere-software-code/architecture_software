// Form-style entry: add a site visit, then spaces, measurements and observations one at a time.
// Each entry is checked field by field and saved as soon as it is complete. The whole session is one
// intake batch, whose raw_text keeps every answer as typed.
//   npm run form -- --project SPH-1 [--visit 3] [--by 1] [--source laser]
//   --practice   nothing is kept: the session runs in one transaction that is rolled back at the end
import type pg from 'pg';
import { makePool } from './db.ts';
import { formatFtIn, parseLength } from './lib/length.ts';
import { allowed, loadVocab, matchChoice, type Vocab } from './lib/vocab.ts';
import { commitPlan, contextFor, createBatch, emptyInput, printErrors, printTable, validate, type IntakeInput, type VisitChoice } from './lib/intake.ts';
import { UserError, checkDate, prompter, readArgs, resolvePerson, resolveProject, run, today } from './lib/cli.ts';

class Quit extends Error {}

if (import.meta.main) {
  await run(async () => {
    const { flags } = readArgs({ practice: { type: 'boolean' } });
    if (flags.help) {
      console.log('Usage: npm run form -- --project CODE [--visit ID] [--by PERSON] [--source tape|laser|app] [--practice]');
      return;
    }
    const pool = makePool();
    const c = await pool.connect();
    const p = prompter();
    const practice = Boolean(flags.practice);
    try {
      const project = await resolveProject(c, flags.project as string | undefined);
      if (!project) throw new UserError('Give the project: --project CODE');
      const by = await resolvePerson(c, flags.by as string | undefined);
      const vocab = await loadVocab(c);
      let source = (flags.source as string | undefined) ?? 'tape';
      if (practice) { await c.query('BEGIN'); console.log('Practice mode: nothing from this session will be kept.'); }
      console.log(`Project ${project.code}: ${project.name}`);

      // Ask one field until it's valid. Blank returns null (unless required); end of input quits.
      const field = async (label: string, opts: { required?: boolean; choices?: string[]; length?: boolean; fallback?: string } = {}): Promise<string | null> => {
        for (;;) {
          const shown = opts.choices ? `${label} (${opts.choices.join(', ')})` : label;
          const a = await p.ask(shown, opts.fallback);
          if (a === null || a === 'q!') throw new Quit();
          if (a === '') { if (opts.required) { console.log('  required'); continue; } return null; }
          if (opts.choices) {
            const m = matchChoice(a, opts.choices);
            if ('error' in m) { console.log(`  ${m.error}`); continue; }
            if (m.value !== a) console.log(`  = ${m.value}`);
            return m.value;
          }
          if (opts.length) {
            const r = parseLength(a);
            if ('error' in r) { console.log(`  ${r.error}`); continue; }
            console.log(`  = ${r.mm} mm (${formatFtIn(r.mm)})`);
          }
          return a;
        }
      };

      // Site visit: an existing one, or a new one created with the first entry that needs it.
      let visit: VisitChoice;
      const visits = (await c.query('SELECT id, visit_date::text AS date, purpose FROM site_visit WHERE project_id = $1 ORDER BY visit_date DESC, id DESC LIMIT 5', [project.id])).rows;
      if (flags.visit) visit = { id: Number(flags.visit) };
      else {
        if (visits.length) console.log(`Recent visits: ${visits.map((v) => `#${v.id} ${v.date} ${v.purpose}`).join(';  ')}`);
        const chosen = visits.length ? await field('Visit id to add to, or Enter for a new visit') : null;
        if (chosen) visit = { id: Number(chosen) };
        else {
          const date = checkDate((await field('Visit date', { fallback: today() }))!);
          const purpose = (await field('Purpose', { choices: allowed(vocab, 'site_visit.purpose'), fallback: 'survey' }))!;
          visit = { date, purpose, led_by: by };
        }
      }

      let batchId: number | null = null;
      const save = async (input: IntakeInput, transcript: string) => {
        const { plan, errors } = validate(input, await contextFor(c, vocab, project.id, source));
        if (errors.length) { printErrors(errors); return; }
        await c.query(practice ? 'SAVEPOINT entry' : 'BEGIN');
        try {
          if (by) await c.query(`SELECT set_config('app.person_id', $1, true)`, [String(by)]);
          if (batchId == null) batchId = await createBatch(c, { project_id: project.id, method: 'form', raw_text: '', parser: 'form v1', created_by: by });
          await c.query(`UPDATE intake_batch SET raw_text = raw_text || $2 || E'\\n' WHERE id = $1`, [batchId, transcript]);
          const counts = await commitPlan(c, plan, { batchId, projectId: project.id, visit, source });
          if (counts.site_visit_id != null && visit && !('id' in visit)) {
            console.log(`  (site visit #${counts.site_visit_id} created)`);
            visit = { id: counts.site_visit_id };
          }
          await c.query(practice ? 'RELEASE SAVEPOINT entry' : 'COMMIT');
          console.log(`  saved (${[counts.spaces && `${counts.spaces} space`, counts.measurements && `${counts.measurements} measurement`, counts.observations && `${counts.observations} observation`].filter(Boolean).join(', ')})`);
        } catch (e) {
          await c.query(practice ? 'ROLLBACK TO SAVEPOINT entry' : 'ROLLBACK');
          const err = e as { message: string; hint?: string };
          console.log(`  not saved: ${err.message}${err.hint ? ` (${err.hint})` : ''}`);
        }
      };
      const spaceNames = async () => (await c.query('SELECT name FROM space WHERE project_id = $1 ORDER BY id', [project.id])).rows.map((r) => r.name as string);
      const askSpace = async (): Promise<string | null> => {
        const names = await spaceNames();
        if (!names.length) return null;
        return field('Space', { choices: names });
      };
      const line = (kind: string, rec: Record<string, string | null>) =>
        `${kind}: ${Object.entries(rec).filter(([, v]) => v).map(([k, v]) => `${k}=${v}`).join(', ')}`;

      for (;;) {
        const what = await p.ask('\nAdd [s]pace, [m]easurement, [o]bservation, [l]ist, [q]uit');
        if (what === null || /^q/i.test(what)) break;
        try {
          if (/^s/i.test(what)) {
            const rec = {
              name: await field('Name', { required: true }),
              space_type: await field('Type', { choices: allowed(vocab, 'space.space_type') }),
              floor_label: await field('Floor'),
              length: await field('Length', { length: true }),
              width: await field('Width', { length: true }),
              height: await field('Height', { length: true }),
              notes: await field('Notes'),
            };
            await save({ ...emptyInput(), spaces: [{ row: 1, ...rec }] }, line('space', rec));
          } else if (/^m/i.test(what)) {
            const rec = {
              space: await askSpace(),
              element_type: await field('Element', { required: true, choices: allowed(vocab, 'measurement.element_type') }),
              element_label: await field('Label (W1, D2...)'),
              dimension: await field('Dimension', { required: true, choices: allowed(vocab, 'measurement.dimension') }),
              value: await field('Value', { required: true, length: true }),
              source: await field('Source', { choices: allowed(vocab, 'measurement.source'), fallback: source }),
              notes: await field('Notes'),
            };
            source = rec.source ?? source;
            await save({ ...emptyInput(), measurements: [{ row: 1, ...rec }] }, line('measurement', rec));
          } else if (/^o/i.test(what)) {
            const rec = {
              space: await askSpace(),
              category: await field('Category', { required: true, choices: allowed(vocab, 'observation.category') }),
              severity: await field('Severity', { required: true, choices: allowed(vocab, 'observation.severity') }),
              description: await field('Description', { required: true }),
              location_detail: await field('Where exactly'),
              action_needed: await field('Action needed'),
            };
            await save({ ...emptyInput(), observations: [{ row: 1, ...rec }] }, line('observation', rec));
          } else if (/^l/i.test(what)) {
            await list(c, project.id, visit && 'id' in visit ? visit.id : null);
          } else console.log('  type s, m, o, l or q');
        } catch (e) {
          if (e instanceof Quit) break;
          throw e;
        }
      }
      if (practice) { await c.query('ROLLBACK'); console.log('Practice session rolled back: nothing kept.'); }
      if (batchId != null && !practice) console.log(`Session saved as intake batch #${batchId}.`);
    } finally {
      p.close();
      c.release();
      await pool.end();
    }
  });
}

async function list(c: pg.PoolClient, projectId: number, visitId: number | null): Promise<void> {
  printTable('Spaces', (await c.query(
    `SELECT name, space_type AS type, length_mm, width_mm, height_mm, area_sqft FROM space WHERE project_id = $1 ORDER BY id`, [projectId])).rows);
  if (visitId == null) return;
  printTable(`Measurements in visit #${visitId}`, (await c.query(
    `SELECT s.name AS space, m.element_type || coalesce(' ' || m.element_label, '') AS element, m.dimension, m.value_mm AS mm, m.raw_text AS typed, m.source
       FROM measurement m LEFT JOIN space s ON s.id = m.space_id WHERE m.site_visit_id = $1 ORDER BY m.id`, [visitId])).rows);
  printTable(`Observations in visit #${visitId}`, (await c.query(
    `SELECT s.name AS space, o.category, o.severity, o.description FROM observation o LEFT JOIN space s ON s.id = o.space_id
      WHERE o.site_visit_id = $1 ORDER BY o.id`, [visitId])).rows);
}
