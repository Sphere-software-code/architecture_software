// Writes the Excel intake template: sheets spaces, measurements, observations, vendors,
// with dropdowns built from the database's allowed values, plus a README and a lists sheet.
//   npm run excel-template                 -> templates/intake-template.xlsx
//   npm run excel-template -- my-file.xlsx
import ExcelJS from 'exceljs';
import { mkdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { makePool } from './db.ts';
import { loadVocab, allowed, type Vocab } from './lib/vocab.ts';
import { readArgs, run } from './lib/cli.ts';

export interface Column { header: string; key: string; width: number; note: string; list?: string; required?: boolean }

/** The columns of each sheet. The importer reads headers by key, so the order can change. */
export const SHEETS: Record<'spaces' | 'measurements' | 'observations' | 'vendors', Column[]> = {
  spaces: [
    { header: 'name', key: 'name', width: 20, required: true, note: 'Room or area as the client calls it: Living, Master bed, Kids toilet' },
    { header: 'space_type', key: 'space_type', width: 14, list: 'space.space_type', note: 'Optional. Pick from the list.' },
    { header: 'floor', key: 'floor_label', width: 10, note: 'Optional: Ground, 1st...' },
    { header: 'length', key: 'length', width: 10, note: "As measured: 14'6\", 4420, 4420mm or 4.42m. A bare number is mm." },
    { header: 'width', key: 'width', width: 10, note: 'Same as length.' },
    { header: 'height', key: 'height', width: 10, note: 'Floor to ceiling/slab. Same as length.' },
    { header: 'notes', key: 'notes', width: 30, note: 'Optional.' },
  ],
  measurements: [
    { header: 'space', key: 'space', width: 18, note: 'Name of a space on the spaces sheet, or one already in the project. Blank if not in a room.' },
    { header: 'element_type', key: 'element_type', width: 14, list: 'measurement.element_type', required: true, note: 'What was measured. Pick from the list.' },
    { header: 'element_label', key: 'element_label', width: 12, note: 'Optional: W1, D2, north wall' },
    { header: 'dimension', key: 'dimension', width: 14, list: 'measurement.dimension', required: true, note: 'Which size. Pick from the list.' },
    { header: 'value', key: 'value', width: 10, required: true, note: "As measured: 4', 2'6\", 1219, 1.22m. A bare number is mm." },
    { header: 'source', key: 'source', width: 8, list: 'measurement.source', note: 'tape, laser or app. Blank = tape (or the --source you give).' },
    { header: 'notes', key: 'notes', width: 30, note: 'Optional.' },
  ],
  observations: [
    { header: 'space', key: 'space', width: 18, note: 'Optional: a space name.' },
    { header: 'category', key: 'category', width: 16, list: 'observation.category', required: true, note: 'Pick from the list.' },
    { header: 'severity', key: 'severity', width: 10, list: 'observation.severity', required: true, note: 'low, medium, high or critical' },
    { header: 'description', key: 'description', width: 36, required: true, note: 'What you saw.' },
    { header: 'location_detail', key: 'location_detail', width: 26, note: 'Optional: near balcony door, 1 m from floor' },
    { header: 'action_needed', key: 'action_needed', width: 30, note: 'Optional.' },
  ],
  vendors: [
    { header: 'name', key: 'name', width: 24, required: true, note: 'One row per vendor AND trade. Repeat the name on a new row for another trade; contact details only need to be on the first row.' },
    { header: 'vendor_type', key: 'vendor_type', width: 12, list: 'vendor.vendor_type', note: 'company (default) or individual' },
    { header: 'contact_person', key: 'contact_person', width: 18, note: 'Optional.' },
    { header: 'phone', key: 'phone', width: 14, note: 'Optional.' },
    { header: 'whatsapp', key: 'whatsapp', width: 14, note: 'Optional.' },
    { header: 'email', key: 'email', width: 22, note: 'Optional.' },
    { header: 'city', key: 'city', width: 12, note: 'Optional.' },
    { header: 'gstin', key: 'gstin', width: 16, note: 'Optional.' },
    { header: 'trade', key: 'trade', width: 16, list: 'trade', required: true, note: 'Pick from the list.' },
    { header: 'design', key: 'design', width: 7, list: 'yn', note: 'Y if they design in this trade' },
    { header: 'supply', key: 'supply', width: 7, list: 'yn', note: 'Y if they sell / supply' },
    { header: 'install', key: 'install', width: 7, list: 'yn', note: 'Y if they install / execute' },
    { header: 'maintain', key: 'maintain', width: 8, list: 'yn', note: 'Y if they service / maintain' },
    { header: 'notes', key: 'notes', width: 30, note: 'Optional.' },
  ],
};

const ROWS_WITH_DROPDOWNS = 500;

export async function buildTemplate(vocab: Vocab, file: string): Promise<void> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'architecture_software';

  const readme = wb.addWorksheet('README');
  readme.getColumn(1).width = 110;
  [
    'How to fill this in',
    '',
    '1. One sheet per kind of thing: spaces, measurements, observations, vendors. Leave a sheet empty if you have nothing for it.',
    '2. Headers are in row 1; do not rename them. Hover a header to see what goes in it. Columns marked * are required.',
    "3. Lengths: type them as measured: 14'6\", 14' 6\", 4420, 4420mm, 4.42m. A bare number is millimetres. The text you type is kept.",
    '4. Dropdown columns only accept the listed values (the lists sheet shows them all).',
    '5. Import with:  npm run import-excel -- <this file> --project <code> [--visit-date 2026-12-16]',
    '   It checks every row first and lists all problems by sheet and row. Nothing is written until there are none and you say yes.',
    '6. Room sizes on the spaces sheet are also saved as measurements of the site visit, with the text as typed.',
  ].forEach((t, i) => { readme.getCell(i + 1, 1).value = t; });
  readme.getCell(1, 1).font = { bold: true, size: 14 };

  // Allowed values, one column per list, referenced by the dropdowns.
  const lists = new Map<string, string[]>([
    ['space.space_type', allowed(vocab, 'space.space_type')],
    ['measurement.element_type', allowed(vocab, 'measurement.element_type')],
    ['measurement.dimension', allowed(vocab, 'measurement.dimension')],
    ['measurement.source', allowed(vocab, 'measurement.source')],
    ['observation.category', allowed(vocab, 'observation.category')],
    ['observation.severity', allowed(vocab, 'observation.severity')],
    ['vendor.vendor_type', allowed(vocab, 'vendor.vendor_type')],
    ['trade', vocab.trades.map((t) => t.code)],
    ['yn', ['Y', 'N']],
  ]);
  const letter = (n: number) => String.fromCharCode(64 + n); // fewer than 26 lists
  const listRange = new Map<string, string>();
  [...lists.entries()].forEach(([key, values], i) => listRange.set(key, `lists!$${letter(i + 1)}$2:$${letter(i + 1)}$${values.length + 1}`));

  for (const [name, cols] of Object.entries(SHEETS)) {
    const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
    ws.columns = cols.map((c) => ({ header: c.required ? `${c.header}*` : c.header, key: c.key, width: c.width, style: { numFmt: '@' } }));
    const header = ws.getRow(1);
    header.font = { bold: true };
    cols.forEach((c, i) => { header.getCell(i + 1).note = c.note; });
    cols.forEach((c, i) => {
      if (!c.list) return;
      for (let r = 2; r <= ROWS_WITH_DROPDOWNS; r++) {
        ws.getCell(r, i + 1).dataValidation = {
          type: 'list', allowBlank: true, formulae: [listRange.get(c.list)!],
          showErrorMessage: true, errorTitle: c.header, error: 'Pick a value from the list',
        };
      }
    });
  }
  const listSheet = wb.addWorksheet('lists');
  [...lists.entries()].forEach(([key, values], i) => {
    listSheet.getColumn(i + 1).width = 24;
    listSheet.getCell(1, i + 1).value = key;
    listSheet.getCell(1, i + 1).font = { bold: true };
    values.forEach((v, j) => { listSheet.getCell(j + 2, i + 1).value = v; });
  });
  await mkdir(dirname(file), { recursive: true });
  await wb.xlsx.writeFile(file);
}

if (import.meta.main) {
  await run(async () => {
    const { positionals } = readArgs();
    const file = resolve(positionals[0] ?? join(import.meta.dirname, '..', 'templates', 'intake-template.xlsx'));
    const pool = makePool();
    try {
      await buildTemplate(await loadVocab(pool), file);
      console.log(`Template written: ${file}`);
    } finally {
      await pool.end();
    }
  });
}
