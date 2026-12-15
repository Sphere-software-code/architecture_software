// The one path every import takes, whatever the method (form, Excel, paste):
//   raw rows (text as typed) → validate() → Plan + row-level errors → preview() → commitPlan()
// Nothing is written while there are errors. Every written row carries intake_batch_id.
import type pg from 'pg';
import { parseLength, formatFtIn } from './length.ts';
import { allowed, matchChoice, matchTrade, type Db, type Vocab } from './vocab.ts';

// ---------------------------------------------------------------- input (all text, as typed)

type Text = string | null | undefined;

export interface SpaceIn { row: number; name: Text; space_type?: Text; floor_label?: Text; length?: Text; width?: Text; height?: Text; notes?: Text }
export interface MeasurementIn { row: number; space?: Text; element_type: Text; element_label?: Text; dimension: Text; value: Text; source?: Text; notes?: Text }
export interface ObservationIn { row: number; space?: Text; category: Text; severity: Text; description: Text; location_detail?: Text; action_needed?: Text }
export interface VendorIn {
  row: number; name: Text; vendor_type?: Text; contact_person?: Text; phone?: Text; whatsapp?: Text; email?: Text;
  city?: Text; gstin?: Text; trade: Text; design?: Text; supply?: Text; install?: Text; maintain?: Text; notes?: Text;
}
export interface IntakeInput { spaces: SpaceIn[]; measurements: MeasurementIn[]; observations: ObservationIn[]; vendors: VendorIn[] }

export const emptyInput = (): IntakeInput => ({ spaces: [], measurements: [], observations: [], vendors: [] });

// ---------------------------------------------------------------- plan (validated, converted)

export type Section = 'spaces' | 'measurements' | 'observations' | 'vendors';
export interface RowError { section: Section; row: number; field?: string; message: string }

interface Dim { mm: number; raw: string }
export interface SpacePlan { row: number; name: string; space_type: string | null; floor_label: string | null; length: Dim | null; width: Dim | null; height: Dim | null; notes: string | null }
export interface MeasurementPlan { row: number; space: string | null; element_type: string; element_label: string | null; dimension: string; value_mm: number; raw_text: string; source: string; notes: string | null }
export interface ObservationPlan { row: number; space: string | null; category: string; severity: string; description: string; location_detail: string | null; action_needed: string | null }
export interface VendorTradePlan { row: number; trade_id: number; trade: string; does_design: boolean; does_supply: boolean; does_install: boolean; does_maintain: boolean }
export interface VendorPlan {
  rows: number[]; name: string; existing_id: number | null; vendor_type: string; contact_person: string | null; phone: string | null;
  whatsapp: string | null; email: string | null; city: string | null; gstin: string | null; notes: string | null; trades: VendorTradePlan[];
}
export interface Plan { spaces: SpacePlan[]; measurements: MeasurementPlan[]; observations: ObservationPlan[]; vendors: VendorPlan[] }

export interface ValidateContext {
  vocab: Vocab;
  /** Spaces already in the project: lower-cased name → name as stored. */
  existingSpaces: Map<string, string>;
  /** Vendors already in the database: lower-cased name → id. */
  existingVendors: Map<string, number>;
  /** Used when a measurement row has no source. */
  defaultSource: string;
}

const clean = (t: Text): string | null => (t == null || String(t).trim() === '' ? null : String(t).trim());

export function parseYesNo(t: Text): boolean | null | 'bad' {
  const s = clean(t)?.toLowerCase();
  if (s == null) return null;
  if (['y', 'yes', 'true', '1', 'x', '✓'].includes(s)) return true;
  if (['n', 'no', 'false', '0', '-'].includes(s)) return false;
  return 'bad';
}

export function validate(input: IntakeInput, ctx: ValidateContext): { plan: Plan; errors: RowError[] } {
  const errors: RowError[] = [];
  const plan: Plan = { spaces: [], measurements: [], observations: [], vendors: [] };
  const err = (section: Section, row: number, field: string | undefined, message: string) => errors.push({ section, row, field, message });
  const { vocab } = ctx;

  const choice = (section: Section, row: number, field: string, key: string, t: Text, required: boolean): string | null => {
    const v = clean(t);
    if (v == null) {
      if (required) err(section, row, field, 'required');
      return null;
    }
    const m = matchChoice(v, allowed(vocab, key));
    if ('error' in m) { err(section, row, field, m.error); return null; }
    return m.value;
  };
  const length = (section: Section, row: number, field: string, t: Text, required: boolean): Dim | null => {
    const v = clean(t);
    if (v == null) {
      if (required) err(section, row, field, 'required');
      return null;
    }
    const r = parseLength(v);
    if ('error' in r) { err(section, row, field, r.error); return null; }
    return { mm: r.mm, raw: v };
  };

  // Spaces: new names only, unique in the input.
  const newSpaces = new Map<string, string>();
  for (const s of input.spaces) {
    const name = clean(s.name);
    if (name == null) { err('spaces', s.row, 'name', 'required'); continue; }
    const key = name.toLowerCase();
    if (ctx.existingSpaces.has(key)) err('spaces', s.row, 'name', `"${name}" already exists in this project; leave it out, or give it another name`);
    else if (newSpaces.has(key)) err('spaces', s.row, 'name', `"${name}" is listed twice`);
    newSpaces.set(key, name);
    plan.spaces.push({
      row: s.row, name,
      space_type: choice('spaces', s.row, 'space_type', 'space.space_type', s.space_type, false),
      floor_label: clean(s.floor_label),
      length: length('spaces', s.row, 'length', s.length, false),
      width: length('spaces', s.row, 'width', s.width, false),
      height: length('spaces', s.row, 'height', s.height, false),
      notes: clean(s.notes),
    });
  }

  const spaceRef = (section: Section, row: number, t: Text): string | null => {
    const v = clean(t);
    if (v == null) return null;
    const found = newSpaces.get(v.toLowerCase()) ?? ctx.existingSpaces.get(v.toLowerCase());
    if (!found) err(section, row, 'space', `no space called "${v}" in this project or in this import`);
    return found ?? null;
  };

  for (const m of input.measurements) {
    const value = length('measurements', m.row, 'value', m.value, true);
    const p: MeasurementPlan = {
      row: m.row,
      space: spaceRef('measurements', m.row, m.space),
      element_type: choice('measurements', m.row, 'element_type', 'measurement.element_type', m.element_type, true) ?? '',
      element_label: clean(m.element_label),
      dimension: choice('measurements', m.row, 'dimension', 'measurement.dimension', m.dimension, true) ?? '',
      value_mm: value?.mm ?? 0,
      raw_text: value?.raw ?? '',
      source: choice('measurements', m.row, 'source', 'measurement.source', clean(m.source) ?? ctx.defaultSource, true) ?? '',
      notes: clean(m.notes),
    };
    plan.measurements.push(p);
  }

  for (const o of input.observations) {
    const description = clean(o.description);
    if (description == null) err('observations', o.row, 'description', 'required');
    plan.observations.push({
      row: o.row,
      space: spaceRef('observations', o.row, o.space),
      category: choice('observations', o.row, 'category', 'observation.category', o.category, true) ?? '',
      severity: choice('observations', o.row, 'severity', 'observation.severity', o.severity, true) ?? '',
      description: description ?? '',
      location_detail: clean(o.location_detail),
      action_needed: clean(o.action_needed),
    });
  }

  // Vendors: one input row per vendor + trade; rows with the same name are the same vendor.
  const byName = new Map<string, VendorPlan>();
  for (const v of input.vendors) {
    const name = clean(v.name);
    if (name == null) { err('vendors', v.row, 'name', 'required'); continue; }
    const key = name.toLowerCase();
    let vp = byName.get(key);
    if (!vp) {
      vp = {
        rows: [], name, existing_id: ctx.existingVendors.get(key) ?? null,
        vendor_type: choice('vendors', v.row, 'vendor_type', 'vendor.vendor_type', v.vendor_type, false) ?? 'company',
        contact_person: clean(v.contact_person), phone: clean(v.phone), whatsapp: clean(v.whatsapp),
        email: clean(v.email), city: clean(v.city), gstin: clean(v.gstin), notes: clean(v.notes), trades: [],
      };
      if (vp.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(vp.email)) err('vendors', v.row, 'email', `"${vp.email}" is not an email address`);
      byName.set(key, vp);
      plan.vendors.push(vp);
    }
    vp.rows.push(v.row);
    const tradeText = clean(v.trade);
    if (tradeText == null) { err('vendors', v.row, 'trade', 'required'); continue; }
    const trade = matchTrade(tradeText, vocab);
    if ('error' in trade) { err('vendors', v.row, 'trade', trade.error); continue; }
    if (vp.trades.some((t) => t.trade_id === trade.id)) { err('vendors', v.row, 'trade', `${trade.name} is listed twice for ${name}`); continue; }
    const flags: Record<string, boolean> = {};
    for (const f of ['design', 'supply', 'install', 'maintain'] as const) {
      const b = parseYesNo(v[f]);
      if (b === 'bad') err('vendors', v.row, f, `"${v[f]}" should be Y or N`);
      flags[f] = b === true;
    }
    if (!Object.values(flags).some(Boolean)) err('vendors', v.row, 'design/supply/install/maintain', 'mark at least one with Y');
    vp.trades.push({ row: v.row, trade_id: trade.id, trade: trade.name, does_design: flags.design, does_supply: flags.supply, does_install: flags.install, does_maintain: flags.maintain });
  }

  return { plan, errors };
}

export function needsProject(plan: Plan): boolean {
  return plan.spaces.length + plan.measurements.length + plan.observations.length > 0;
}
export function needsVisit(plan: Plan): boolean {
  return plan.measurements.length + plan.observations.length > 0 || plan.spaces.some((s) => s.length || s.width || s.height);
}

// ---------------------------------------------------------------- context from the database

export async function contextFor(db: Db, vocab: Vocab, projectId: number | null, defaultSource: string): Promise<ValidateContext> {
  const existingSpaces = new Map<string, string>();
  if (projectId != null) {
    for (const r of (await db.query('SELECT name FROM space WHERE project_id = $1', [projectId])).rows) existingSpaces.set(r.name.toLowerCase(), r.name);
  }
  const existingVendors = new Map<string, number>();
  for (const r of (await db.query('SELECT id, name FROM vendor ORDER BY id')).rows) {
    if (!existingVendors.has(r.name.toLowerCase())) existingVendors.set(r.name.toLowerCase(), r.id);
  }
  return { vocab, existingSpaces, existingVendors, defaultSource };
}

// ---------------------------------------------------------------- preview

export function printTable(title: string, rows: Record<string, unknown>[]): void {
  if (rows.length === 0) return;
  const cols = Object.keys(rows[0]);
  const cell = (v: unknown) => {
    const s = v == null ? '' : String(v);
    return s.length > 42 ? s.slice(0, 41) + '…' : s;
  };
  const widths = cols.map((c) => Math.max(c.length, ...rows.map((r) => cell(r[c]).length)));
  const line = (vals: string[]) => vals.map((v, i) => v.padEnd(widths[i])).join('  ');
  console.log(`\n${title} (${rows.length})`);
  console.log(line(cols));
  console.log(line(widths.map((w) => '-'.repeat(w))));
  for (const r of rows) console.log(line(cols.map((c) => cell(r[c]))));
}

const dim = (d: Dim | null) => (d ? `${d.mm} mm (${formatFtIn(d.mm)}) ← ${d.raw}` : '');

export function preview(plan: Plan, rowWord: 'row' | 'line' = 'row'): void {
  printTable('Spaces', plan.spaces.map((s) => ({
    [rowWord]: s.row, name: s.name, type: s.space_type, floor: s.floor_label, length: dim(s.length), width: dim(s.width), height: dim(s.height),
  })));
  printTable('Measurements', plan.measurements.map((m) => ({
    [rowWord]: m.row, space: m.space, element: [m.element_type, m.element_label].filter(Boolean).join(' '), dimension: m.dimension,
    mm: m.value_mm, 'ft-in': formatFtIn(m.value_mm), typed: m.raw_text, source: m.source,
  })));
  printTable('Observations', plan.observations.map((o) => ({
    [rowWord]: o.row, space: o.space, category: o.category, severity: o.severity, description: o.description, where: o.location_detail, action: o.action_needed,
  })));
  printTable('Vendors', plan.vendors.flatMap((v) => v.trades.map((t) => ({
    row: t.row, vendor: v.name, status: v.existing_id ? `existing #${v.existing_id}` : 'new', trade: t.trade,
    design: t.does_design ? 'Y' : '', supply: t.does_supply ? 'Y' : '', install: t.does_install ? 'Y' : '', maintain: t.does_maintain ? 'Y' : '',
    phone: v.phone,
  }))));
}

export function printErrors(errors: RowError[], rowWord: 'row' | 'line' = 'row'): void {
  console.log(`\n${errors.length} problem(s) found. Nothing was written.`);
  for (const e of errors) {
    const where = rowWord === 'line' ? `line ${e.row}` : `${e.section} row ${e.row}`;
    console.log(`  ${where}${e.field ? ` [${e.field}]` : ''}: ${e.message}`);
  }
}

// ---------------------------------------------------------------- intake_batch

export interface BatchInfo {
  project_id: number | null; method: 'form' | 'excel' | 'paste'; raw_text?: string | null;
  source_filename?: string | null; source_sha256?: string | null; parser?: string | null; created_by?: number | null;
}

export async function createBatch(db: Db, b: BatchInfo): Promise<number> {
  const r = await db.query(
    `INSERT INTO intake_batch (project_id, method, raw_text, source_filename, source_sha256, parser, created_by_person_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
    [b.project_id, b.method, b.raw_text ?? null, b.source_filename ?? null, b.source_sha256 ?? null, b.parser ?? null, b.created_by ?? null]);
  return r.rows[0].id;
}

export async function markParsed(db: Db, batchId: number, parsed: unknown, errors: RowError[]): Promise<void> {
  await db.query(`UPDATE intake_batch SET status = 'parsed', parsed = $2, errors = $3, parsed_at = now() WHERE id = $1`,
    [batchId, JSON.stringify(parsed), errors.length ? JSON.stringify(errors) : null]);
}

export async function markRejected(db: Db, batchId: number, note: string): Promise<void> {
  await db.query(`UPDATE intake_batch SET status = 'rejected', rejected_at = now(), notes = $2 WHERE id = $1`, [batchId, note]);
}

// ---------------------------------------------------------------- commit

export type VisitChoice = { id: number } | { date: string; purpose: string; led_by: number | null } | null;

export interface CommitCounts { site_visit_id: number | null; spaces: number; measurements: number; observations: number; vendors_new: number; vendor_trades: number }

/**
 * Writes a validated plan inside the caller's transaction and marks the batch committed.
 * Room sizes of new spaces are also kept as 'room' measurements (with the text as typed) when there is a visit.
 */
export async function commitPlan(c: pg.PoolClient, plan: Plan, opts: { batchId: number; projectId: number | null; visit: VisitChoice; source: string }): Promise<CommitCounts> {
  const { batchId, projectId } = opts;
  if (needsProject(plan) && projectId == null) throw new Error('This import has spaces, measurements or observations: give a project.');
  let visitId: number | null = null;
  if (needsVisit(plan)) {
    if (!opts.visit) throw new Error('This import has measurements or observations: give a site visit.');
    if ('id' in opts.visit) {
      const ok = await c.query('SELECT 1 FROM site_visit WHERE id = $1 AND project_id = $2', [opts.visit.id, projectId]);
      if (!ok.rowCount) throw new Error(`Site visit ${opts.visit.id} is not in this project.`);
      visitId = opts.visit.id;
    } else {
      visitId = (await c.query(
        `INSERT INTO site_visit (project_id, visit_date, purpose, led_by_person_id, intake_batch_id) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [projectId, opts.visit.date, opts.visit.purpose, opts.visit.led_by, batchId])).rows[0].id;
    }
  }

  const spaceIds = new Map<string, number>();
  if (projectId != null) {
    for (const r of (await c.query('SELECT id, name FROM space WHERE project_id = $1', [projectId])).rows) spaceIds.set(r.name.toLowerCase(), r.id);
  }
  const counts: CommitCounts = { site_visit_id: visitId, spaces: 0, measurements: 0, observations: 0, vendors_new: 0, vendor_trades: 0 };
  const insertMeasurement = (m: Omit<MeasurementPlan, 'row'>) => c.query(
    `INSERT INTO measurement (project_id, site_visit_id, space_id, element_type, element_label, dimension, value_mm, raw_text, source, notes, intake_batch_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [projectId, visitId, m.space ? spaceIds.get(m.space.toLowerCase()) : null, m.element_type, m.element_label, m.dimension,
      m.value_mm, m.raw_text, m.source, m.notes, batchId]);

  for (const s of plan.spaces) {
    const id = (await c.query(
      `INSERT INTO space (project_id, name, space_type, floor_label, length_mm, width_mm, height_mm, notes, intake_batch_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
      [projectId, s.name, s.space_type, s.floor_label, s.length?.mm ?? null, s.width?.mm ?? null, s.height?.mm ?? null, s.notes, batchId])).rows[0].id;
    spaceIds.set(s.name.toLowerCase(), id);
    counts.spaces++;
    for (const [dimension, d] of [['length', s.length], ['width', s.width], ['height', s.height]] as const) {
      if (d && visitId != null) {
        await insertMeasurement({ space: s.name, element_type: 'room', element_label: null, dimension, value_mm: d.mm, raw_text: d.raw,
          source: opts.source, notes: 'room size from the space entry' });
        counts.measurements++;
      }
    }
  }
  for (const m of plan.measurements) { await insertMeasurement(m); counts.measurements++; }
  for (const o of plan.observations) {
    await c.query(
      `INSERT INTO observation (project_id, site_visit_id, space_id, category, severity, description, location_detail, action_needed, intake_batch_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [projectId, visitId, o.space ? spaceIds.get(o.space.toLowerCase()) : null, o.category, o.severity, o.description, o.location_detail, o.action_needed, batchId]);
    counts.observations++;
  }
  for (const v of plan.vendors) {
    let vendorId = v.existing_id;
    if (vendorId == null) {
      vendorId = (await c.query(
        `INSERT INTO vendor (name, vendor_type, contact_person, phone, whatsapp, email, city, gstin, notes, intake_batch_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
        [v.name, v.vendor_type, v.contact_person, v.phone, v.whatsapp, v.email, v.city, v.gstin, v.notes, batchId])).rows[0].id;
      counts.vendors_new++;
    }
    for (const t of v.trades) {
      await c.query(
        `INSERT INTO vendor_trade (vendor_id, trade_id, does_design, does_supply, does_install, does_maintain) VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (vendor_id, trade_id) DO UPDATE SET does_design = EXCLUDED.does_design, does_supply = EXCLUDED.does_supply,
           does_install = EXCLUDED.does_install, does_maintain = EXCLUDED.does_maintain`,
        [vendorId, t.trade_id, t.does_design, t.does_supply, t.does_install, t.does_maintain]);
      counts.vendor_trades++;
    }
  }

  await c.query(
    `UPDATE intake_batch SET status = 'committed', reviewed_at = coalesce(reviewed_at, now()), committed_at = now(),
            parsed = coalesce(parsed, $2) WHERE id = $1`, [batchId, JSON.stringify(plan)]);
  await c.query(
    `INSERT INTO activity_log (project_id, entity_type, entity_id, action, new_value, actor_person_id)
     VALUES ($1, 'intake_batch', $2, 'committed', $3, current_actor())`, [projectId, batchId, JSON.stringify(counts)]);
  return counts;
}
