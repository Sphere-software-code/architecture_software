// Pasted notes, the Excel template and the one-at-a-time forms: the preview before saving, the list of problems a check
// found, the guide to the shorthand and the worked examples (moved from web/intake-web.ts). The examples' "It becomes"
// part is worked out on the server by the real note reader and checker (web/lib/site-intake.ts intakeExamples).
import type { ReactNode } from 'react';
import { formatFtIn, parseLength } from '../../../../scripts/lib/length.ts';
import { words } from '../../ui.tsx';

// The shapes of scripts/lib/intake.ts, as the API sends them.
type Dim = { mm: number; raw: string };
export type SpacePlan = { row: number; name: string; space_type: string | null; floor_label: string | null; length: Dim | null; width: Dim | null; height: Dim | null; notes: string | null };
export type MeasurementPlan = { row: number; space: string | null; element_type: string; element_label: string | null; dimension: string; value_mm: number; raw_text: string; source: string; notes: string | null };
export type ObservationPlan = { row: number; space: string | null; category: string; severity: string; description: string; location_detail: string | null; action_needed: string | null };
export type VendorPlan = {
  rows: number[]; name: string; existing_id: number | null; phone: string | null;
  trades: { row: number; trade: string; does_design: boolean; does_supply: boolean; does_install: boolean; does_maintain: boolean }[];
};
export type Plan = { spaces: SpacePlan[]; measurements: MeasurementPlan[]; observations: ObservationPlan[]; vendors: VendorPlan[] };
export type RowError = { section: string; row: number; field?: string; message: string };
type Text = string | null | undefined;
export type Examples = {
  paste: { notes: string; plan: Plan; errors: RowError[] };
  excel: {
    input: { spaces: Record<string, Text>[]; measurements: Record<string, Text>[]; observations: Record<string, Text>[] };
    plan: Plan; errors: RowError[];
  };
};
/** What a paste or Excel check answers (POST .../paste, .../excel). */
export type Checked = { batchId: number; plan: Plan; errors: RowError[]; assumptions: string[]; rowWord: 'row' | 'line'; source: string };

const ftin = (d: Dim | null) => (d ? <>{d.mm} mm <span className="muted">({formatFtIn(d.mm)}) ← {d.raw}</span></> : '');

/** "2 errors found. Nothing was saved." and one line per error. */
export function ErrorsBox({ errors, rowWord }: { errors: RowError[]; rowWord: 'row' | 'line' }) {
  return <div className="err"><b>{errors.length} error{errors.length > 1 ? 's' : ''} found. Nothing was saved.</b>{'\n'}
    {errors.map((e, i) => <span key={i}>{`\n${rowWord === 'line' ? `Line ${e.row}` : `Row ${e.row} of the ${e.section} sheet`}${e.field ? ` [${e.field}]` : ''}: ${e.message}`}</span>)}</div>;
}

/** The rows a check would save, table by table. */
export function PlanTables({ plan, rowWord }: { plan: Plan; rowWord: 'row' | 'line' }) {
  const rw = rowWord === 'line' ? 'Line' : 'Row';
  return <>
    {plan.spaces.length ? <><h2>Rooms ({plan.spaces.length})</h2><table><tbody><tr><th>{rw}</th><th>Name</th><th>Type</th><th>Floor</th><th>Length</th><th>Width</th><th>Height</th></tr>
      {plan.spaces.map((s, i) => <tr key={i}><td>{s.row}</td><td>{s.name}</td><td>{words(s.space_type)}</td><td>{s.floor_label ?? ''}</td><td>{ftin(s.length)}</td><td>{ftin(s.width)}</td><td>{ftin(s.height)}</td></tr>)}</tbody></table></> : null}
    {plan.measurements.length ? <><h2>Measurements ({plan.measurements.length})</h2><table><tbody><tr><th>{rw}</th><th>Room</th><th>Element</th><th>Dimension</th><th>mm</th><th>ft-in</th><th>Entered as</th><th>Method</th><th>Notes</th></tr>
      {plan.measurements.map((m, i) => <tr key={i}><td>{m.row}</td><td>{m.space ?? ''}</td><td>{[words(m.element_type), m.element_label].filter(Boolean).join(' ')}</td><td>{words(m.dimension)}</td>
        <td>{m.value_mm}</td><td>{formatFtIn(m.value_mm)}</td><td>{m.raw_text}</td><td>{words(m.source)}</td><td>{m.notes ?? ''}</td></tr>)}</tbody></table></> : null}
    {plan.observations.length ? <><h2>Problems ({plan.observations.length})</h2><table><tbody><tr><th>{rw}</th><th>Room</th><th>Category</th><th>Severity</th><th>Description</th><th>Location</th><th>Action</th></tr>
      {plan.observations.map((o, i) => <tr key={i}><td>{o.row}</td><td>{o.space ?? ''}</td><td>{words(o.category)}</td><td>{words(o.severity)}</td><td>{o.description}</td><td>{o.location_detail ?? ''}</td><td>{o.action_needed ?? ''}</td></tr>)}</tbody></table></> : null}
    {plan.vendors.length ? <><h2>Vendors ({plan.vendors.length})</h2><table><tbody><tr><th>{rw}</th><th>Vendor</th><th>New or existing</th><th>Trade</th><th>Design</th><th>Supply</th><th>Install</th><th>Maintain</th><th>Phone</th></tr>
      {plan.vendors.flatMap((v, i) => v.trades.map((t, j) => <tr key={`${i}-${j}`}><td>{t.row}</td><td>{v.name}</td><td>{v.existing_id ? `Existing (#${v.existing_id})` : 'New'}</td><td>{words(t.trade)}</td>
        <td>{t.does_design ? 'Yes' : ''}</td><td>{t.does_supply ? 'Yes' : ''}</td><td>{t.does_install ? 'Yes' : ''}</td><td>{t.does_maintain ? 'Yes' : ''}</td><td>{v.phone ?? ''}</td></tr>))}</tbody></table></> : null}
  </>;
}

export const ShorthandGuide = () => <details className="small"><summary>How to write the notes</summary>
  <table style={{ marginTop: 8 }}><tbody><tr><th>Input</th><th>Meaning</th></tr>
    <tr><td><code>Living 14'6 x 12'</code></td><td>A room name, then its length x width. Add <code>x 9'6</code> or <code>h 9'6</code> for the height.</td></tr>
    <tr><td><code>W1 window 4' x 5' sill 2'6</code></td><td>An item in the current room. Give its label, element or both, then its sizes, then any named sizes.</td></tr>
    <tr><td><code>D1 3' x 7'</code></td><td>The label alone is enough for W (window), D (door), O (opening), B (beam), C (column), N (niche) and S (shaft).</td></tr>
    <tr><td><code>beam depth 1'2</code></td><td>Named sizes are sill, lintel, h, w, l, depth, dia, offset and thk.</td></tr>
    <tr><td><code>ceiling 9'</code></td><td>A ceiling's single size is its height.</td></tr>
    <tr><td><code>crack high: near balcony door -&gt; fill and repaint</code></td><td>A problem. Give the category, an optional severity, the description and an optional -&gt; action. Without a severity it is saved as Medium.</td></tr>
    <tr><td><code>Kitchen</code></td><td>A room name on its own switches to that room.</td></tr>
    <tr><td><code># anything</code></td><td>Ignored.</td></tr></tbody></table>
  <p>Sizes can be written as <code>14'6</code>, <code>14' 6"</code>, <code>14ft 6in</code>, <code>4420</code> (mm), <code>4.42m</code> or <code>442cm</code>. For a window, door or opening, A x B is width x height.
    For a wall it is length x height, and for a beam or column it is width x depth. Items can follow a room on the same line, separated by commas.
    Problem words are crack, damp/seepage, leak, structural, electrical, plumbing, damage/broken, uneven, pest/termite, existing and note.</p></details>;

// ---------------------------------------------------------------- worked examples

const mmFt = (mm: number) => <><b className="font-medium">{mm} mm</b> <span className="text-muted">({formatFtIn(mm).replace(/ 0"$/, '')})</span></>;
const sqft = (l: number, w: number) => Math.round((l * w) / 92903.04 * 10) / 10;

/** "It becomes": one plain line per room, item and problem. */
function Becomes({ plan, errors }: { plan: Plan; errors: RowError[] }) {
  const items = new Map<string, MeasurementPlan[]>();
  for (const m of plan.measurements) { const k = `${m.space ?? ''}|${m.element_type}|${m.element_label ?? ''}`; items.set(k, [...(items.get(k) ?? []), m]); }
  return <ul className="example-out">
    {plan.spaces.map((r, i) => <li key={`r${i}`}><span className="tag">Room</span> <b>{r.name}</b>{r.floor_label ? <> <span className="text-muted">· {r.floor_label}</span></> : null}:{' '}
      {[r.length, r.width, r.height].filter(Boolean).map((d, j) => <span key={j}>{j ? ' × ' : ''}{mmFt(d!.mm)}</span>)}{r.length && r.width ? <> <span className="text-muted">= {sqft(r.length.mm, r.width.mm)} sq ft</span></> : null}</li>)}
    {[...items.values()].map((ms, i) => <li key={`m${i}`}><span className="tag">Size</span> {ms[0].space ? `${ms[0].space}, ` : ''}<b>{[words(ms[0].element_type), ms[0].element_label].filter(Boolean).join(' ')}</b>:{' '}
      {ms.map((m, j) => <span key={j}>{j ? ', ' : ''}{words(m.dimension)} {mmFt(m.value_mm)}</span>)}</li>)}
    {plan.observations.map((o, i) => <li key={`o${i}`}><span className="tag">Problem</span> {o.space ? `${o.space}, ` : ''}<b>{words(o.category)}</b> ({words(o.severity)}): {o.description}{o.location_detail ? `, ${o.location_detail}` : ''}{o.action_needed ? <> <span className="text-muted">→ {o.action_needed}</span></> : null}</li>)}
    {errors.map((e, i) => <li key={`e${i}`} className="text-late">Line {e.row}: {e.message}</li>)}</ul>;
}

const ExampleBox = ({ title, typed, out, stacked = false }: { title: string; typed: ReactNode; out: ReactNode; stacked?: boolean }) =>
  <div className="example"><div className="example-head">{title} <span className="tag">Example (not saved)</span></div>
    <div className={`example-grid ${stacked ? 'stacked' : ''}`}><div className="min-w-0"><div className="label-mono mb-1.5">Input</div>{typed}</div><div className="min-w-0"><div className="label-mono mb-1.5">Result</div>{out}</div></div></div>;

/** Pasted notes: the example text and what the reader makes of it. */
export const PasteExample = ({ ex }: { ex: Examples }) =>
  <ExampleBox title="Paste notes" typed={<pre className="example-in">{ex.paste.notes}</pre>} out={<Becomes plan={ex.paste.plan} errors={ex.paste.errors} />} />;

/** The Excel template: a few filled-in rows per sheet and what the checker makes of them. */
export function ExcelExample({ ex }: { ex: Examples }) {
  const input = ex.excel.input;
  const sheet = (name: string, head: string[], rows: Text[][]) => <div className="mb-2"><div className="text-[12px] text-muted">Sheet <b className="font-mono">{name}</b></div>
    <div className="overflow-x-auto"><table className="example-sheet"><tbody><tr>{head.map((h) => <th key={h}>{h}</th>)}</tr>{rows.map((r, i) => <tr key={i}>{r.map((x, j) => <td key={j}>{x ?? ''}</td>)}</tr>)}</tbody></table></div></div>;
  return <ExampleBox title="Excel template" stacked typed={<>
    {sheet('spaces', ['name', 'space_type', 'floor', 'length', 'width', 'height'], input.spaces.map((r) => [r.name, r.space_type, r.floor_label, r.length, r.width, r.height]))}
    {sheet('measurements', ['space', 'element_type', 'element_label', 'dimension', 'value', 'source'], input.measurements.map((m) => [m.space, m.element_type, m.element_label, m.dimension, m.value, m.source]))}
    {sheet('observations', ['space', 'category', 'severity', 'description', 'location_detail', 'action_needed'], input.observations.map((o) => [o.space, o.category, o.severity, o.description, o.location_detail, o.action_needed]))}
  </>} out={<Becomes plan={ex.excel.plan} errors={ex.excel.errors} />} />;
}

/** One line under each "one at a time" form: the example values, field by field, and what gets saved. */
export function FormExample({ kind }: { kind: 'room' | 'measurement' | 'problem' }) {
  const mm = (t: string) => { const r = parseLength(t); return 'mm' in r ? r.mm : 0; };
  const field = (label: string, value: string) => <span className="whitespace-nowrap">{label} <code>{value}</code></span>;
  const line = (fields: [string, string][]) => fields.map(([l, x], i) => <span key={l}>{i ? ' · ' : ''}{field(l, x)}</span>);
  if (kind === 'room') {
    const [l, w, h] = [`14'6`, `12'`, `9'6`].map(mm);
    return <div className="example-line"><span className="tag">Example</span> {line([['Name', 'Master bed'], ['Type', 'Bedroom'], ['Floor', '1st'], ['Length', `14'6`], ['Width', `12'`], ['Height', `9'6`]])}
      <div className="mt-1">Saved as {mmFt(l)} × {mmFt(w)} × {mmFt(h)} <span className="text-muted">= {sqft(l, w)} sq ft</span>. Plain numbers are read as mm (<code>4420</code>). Metres and centimetres also work (<code>4.42m</code>, <code>442cm</code>).</div></div>;
  }
  if (kind === 'measurement') return <div className="example-line"><span className="tag">Example</span> {line([['Room', 'Living'], ['Element', 'Window'], ['Label', 'W1'], ['Dimension', 'Sill height'], ['Size', `2'6`]])}
    <div className="mt-1">Saved as window W1 in Living, sill height {mmFt(mm(`2'6`))}. Each entry holds one size. For a window's width and height, add two entries, or paste <code>W1 4' x 5' sill 2'6</code> as notes.</div></div>;
  return <div className="example-line"><span className="tag">Example</span> {line([['Room', 'Kitchen'], ['Category', 'Leak'], ['Severity', 'High'], ['Description', 'Leak under the sink'], ['Location', 'below the tap'], ['Action needed', 'plumber to replace trap']])}
    <div className="mt-1">Saved as an open problem in the Kitchen. It stays on the Problems tab until it is marked resolved.</div></div>;
}
