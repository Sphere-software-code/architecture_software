// What the visits found, across the whole project: rooms, measurements, problems (moved from web/rooms.ts).
import { Link, useLoaderData, type LoaderFunctionArgs } from 'react-router';
import { formatFtIn } from '../../../../scripts/lib/length.ts';
import { load, post } from '../../api.ts';
import { ActResult, Choice, Field, TextArea, Title, Toolbar, fmtDate, formValues, projectBase, useAct, useCan, useProject, words } from '../../ui.tsx';
import { ExcelExample, FormExample, PasteExample, type Examples } from './intake.tsx';

const baseOf = (code: string | undefined) => projectBase({ code: code ?? '' });
const size = (mm: number | null) => (mm ? <>{mm} <span className="muted small">({formatFtIn(mm)})</span></> : '');

type Measurement = {
  id: number; room: string | null; element_type: string; element_label: string | null; dimension: string; value_mm: number; raw_text: string; source: string;
  notes: string | null; site_visit_id: number; visit_date: string;
};
type Problem = {
  id: number; room: string | null; category: string; severity: string; description: string; location_detail: string | null; action_needed: string | null;
  status: string; site_visit_id: number; visit_date: string; task: { no: number; name: string; status: string } | null;
};
type FixTask = { task_no: number; name: string };

// The severity pills of the problem tables (the old pages' own style block). Put it after the h1: an h1 right under the
// project header is hidden (styles.css .pbar + h1), as on the old pages.
const SEV_CSS = `.sev{display:inline-flex;align-items:center;gap:6px;font-size:12.5px;font-weight:500;padding:2px 8px;border-radius:999px;background:var(--fill);color:var(--muted)}
.sev::before{content:"";width:6px;height:6px;border-radius:50%;background:currentColor}
.sev.critical{background:var(--late);color:#fff}.sev.high{background:var(--late-soft);color:var(--late)}.sev.medium{background:var(--wait-soft);color:var(--wait)}.sev.low{background:var(--fill);color:var(--muted)}`;
const SevCss = () => <style>{SEV_CSS}</style>;

function MeasurementTable({ ms, withRoom }: { ms: Measurement[]; withRoom: boolean }) {
  const base = projectBase(useProject());
  if (!ms.length) return <p className="muted">No measurements recorded yet.</p>;
  return <table><tbody><tr>{withRoom ? <th>Room</th> : null}<th>Element</th><th>Dimension</th><th>mm</th><th>ft-in</th><th>Entered as</th><th>Method</th><th>Visit</th><th>Notes</th></tr>
    {ms.map((m) => <tr key={m.id}>{withRoom ? <td>{m.room ?? ''}</td> : null}<td>{words(m.element_type)} {m.element_label ?? ''}</td><td>{words(m.dimension)}</td>
      <td>{m.value_mm}</td><td>{formatFtIn(m.value_mm)}</td><td>{m.raw_text}</td><td>{words(m.source)}</td>
      <td className="whitespace-nowrap"><Link to={`${base}/visits/${m.site_visit_id}`}>{fmtDate(m.visit_date)}</Link></td><td className="small">{m.notes ?? ''}</td></tr>)}</tbody></table>;
}

const PROBLEM_TONE: Record<string, string> = { open: 'tone-late', in_progress: 'tone-info', resolved: 'tone-ok', wont_fix: 'tone-plain' };
const PROBLEM_MOVES: Record<string, [string, string][]> = {
  open: [['in_progress', 'Mark in progress'], ['resolved', 'Resolve']], in_progress: [['resolved', 'Resolve']],
  resolved: [['open', 'Reopen']], wont_fix: [['open', 'Reopen']],
};

/** The task that fixes a problem: a link, and for those who edit problems a picker of the open tasks that saves at once. */
function FixedBy({ o, tasks, can, act }: { o: Problem; tasks: FixTask[]; can: boolean; act: ReturnType<typeof useAct> }) {
  const base = projectBase(useProject());
  const link = o.task ? <Link to={`${base}/tasks/${o.task.no}`} className="small">#{o.task.no} {o.task.name}</Link> : null;
  // Closed problems keep their task as a record; only an open one can be moved (the database refuses a finished task).
  if (!can || !['open', 'in_progress'].includes(o.status)) return link ?? <span className="muted">—</span>;
  const list = o.task && !tasks.some((t) => t.task_no === o.task!.no) ? [{ task_no: o.task.no, name: o.task.name }, ...tasks] : tasks;
  return <div className="flex flex-col gap-1">
    <select className="max-w-[230px] min-h-8 text-[12.5px]" aria-label={`Task that fixes: ${o.description}`} value={o.task?.no ?? ''} disabled={act.busy}
      onChange={(e) => { act.run(() => post(`${base}/problems/${o.id}/task`, { task_no: e.target.value })); }}>
      <option value="">No task</option>
      {list.map((t) => <option key={t.task_no} value={t.task_no}>#{t.task_no} {t.name}</option>)}
    </select>{link}</div>;
}

function ProblemTable({ obs, withRoom, statuses, tasks, act, empty }: { obs: Problem[]; withRoom: boolean; statuses: string[]; tasks: FixTask[]; act: ReturnType<typeof useAct>; empty: string }) {
  const base = projectBase(useProject());
  const can = useCan().edit('problems');
  if (!obs.length) return <p className="muted">{empty}</p>;
  return <table><tbody><tr>{withRoom ? <th>Room</th> : null}<th>Severity</th><th>Category</th><th>Description</th><th>Location</th><th>Action</th><th>Found</th><th>Fixed by</th><th>Status</th></tr>
    {obs.map((o) => <tr key={o.id}>{withRoom ? <td>{o.room ?? '—'}</td> : null}<td><span className={`sev ${o.severity}`}>{words(o.severity)}</span></td><td>{words(o.category)}</td>
      <td>{o.description}</td><td>{o.location_detail ?? ''}</td><td>{o.action_needed ?? ''}</td>
      <td className="whitespace-nowrap"><Link to={`${base}/visits/${o.site_visit_id}`}>{fmtDate(o.visit_date)}</Link></td>
      <td><FixedBy o={o} tasks={tasks} can={can} act={act} /></td>
      <td><div className="flex flex-wrap items-center gap-1.5"><span className={`pill ${PROBLEM_TONE[o.status] ?? 'tone-plain'}`}>{words(o.status)}</span>
        {can ? (PROBLEM_MOVES[o.status] ?? []).filter(([to]) => statuses.includes(to)).map(([to, text]) => <form key={to} className="m-0 inline"
          onSubmit={(e) => { e.preventDefault(); act.run(() => post(`${base}/problems/${o.id}/status`, { status: to })); }}>
          <button className="light min-h-8 px-2.5 text-[12.5px]" disabled={act.busy}>{text}</button></form>) : null}</div></td></tr>)}</tbody></table>;
}

// ------------------------------------------------------------ rooms

type RoomRow = {
  id: number; name: string; space_type: string | null; floor_label: string | null; length_mm: number | null; width_mm: number | null; height_mm: number | null;
  area_sqft: number | null; measurements: number; open_problems: number;
};
type RoomsData = { rooms: RoomRow[]; total: number; lastVisit: { id: number; visit_date: string } | null; examples: Examples };
export const roomsLoader = ({ params, request }: LoaderFunctionArgs) => load<RoomsData>(`${baseOf(params.code)}/rooms`, request);

export function Rooms() {
  const { rooms: rows, total, lastVisit, examples } = useLoaderData<typeof roomsLoader>();
  const p = useProject();
  const base = projectBase(p);
  const go = useCan().edit('visits')
    ? lastVisit ? <><Link className="btn" to={`${base}/visits/${lastVisit.id}`}>Add rooms to the {fmtDate(lastVisit.visit_date)} visit</Link> <Link className="btn light" to={`${base}/visits#add`}>New site visit</Link></>
      : <Link className="btn" to={`${base}/visits#add`}>Add a site visit first</Link>
    : null;
  return <>
    <Title>{`Rooms ${p.code}`}</Title>
    <h1>Rooms</h1>
    <p className="muted">Rooms are added and measured on a <Link to={`${base}/visits`}>site visit</Link>. Sizes are in mm, and area is length × width.</p>
    {rows.length ? <table><tbody><tr><th>Room</th><th>Type</th><th>Floor</th><th>Length</th><th>Width</th><th>Height</th><th>Area (sq ft)</th><th>Measurements</th><th>Open problems</th></tr>
      {rows.map((r) => <tr key={r.id}><td><Link to={`${base}/rooms/${r.id}`}>{r.name}</Link></td><td>{words(r.space_type)}</td><td>{r.floor_label ?? ''}</td>
        <td>{size(r.length_mm)}</td><td>{size(r.width_mm)}</td><td>{size(r.height_mm)}</td><td>{r.area_sqft ? r.area_sqft : ''}</td>
        <td>{r.measurements}</td><td>{r.open_problems}</td></tr>)}
      <tr><td colSpan={6}><b>Total area</b> <span className="small muted">(rooms with both length and width)</span></td><td><b>{total}</b></td><td colSpan={2}></td></tr></tbody></table>
      : <p className="muted">No rooms yet.</p>}
    <h2 className="mt-8">How to add rooms and measurements</h2>
    <p className="text-muted">Rooms, measurements and problems are recorded on a site visit in one of three ways. Each example shows the input and the saved result.</p>
    <div className="mb-4 flex flex-wrap gap-2">{go}</div>
    <PasteExample ex={examples} /><ExcelExample ex={examples} />
    <div className="example"><div className="example-head">One at a time <span className="tag">Example (not saved)</span></div>
      <div className="flex flex-col gap-3"><div><b>Add a room</b><FormExample kind="room" /></div><div><b>Add a measurement</b><FormExample kind="measurement" /></div><div><b>Add a problem</b><FormExample kind="problem" /></div></div></div>
  </>;
}

type RoomData = {
  room: { id: number; name: string; space_type: string | null; floor_label: string | null; length_mm: number | null; width_mm: number | null; height_mm: number | null; area_sqft: number | null; notes: string | null };
  measurements: Measurement[]; problems: Problem[]; spaceTypes: string[]; statuses: string[]; tasks: FixTask[];
};
export const roomLoader = ({ params, request }: LoaderFunctionArgs) => load<RoomData>(`${baseOf(params.code)}/rooms/${params.id}`, request);

export function Room() {
  const { room: r, measurements: ms, problems: obs, spaceTypes, statuses, tasks } = useLoaderData<typeof roomLoader>();
  const p = useProject();
  const base = projectBase(p);
  const act = useAct();
  const can = useCan().edit('rooms');
  const url = `${base}/rooms/${r.id}`;
  const mm = (x: number | null) => (x ? String(x) : '');
  return <>
    <Title>{r.name}</Title>
    <SevCss />
    <p className="small crumb"><Link to={`${base}/rooms`}>Rooms</Link> /</p>
    <h1>{r.name}</h1>
    <ActResult act={act} />
    <div className="card"><dl><dt>Type</dt><dd>{words(r.space_type) || '—'}</dd><dt>Floor</dt><dd>{r.floor_label ?? '—'}</dd>
      <dt>Size</dt><dd>{r.length_mm || r.width_mm ? <>{size(r.length_mm)} × {size(r.width_mm)}{r.height_mm ? <> × {size(r.height_mm)} high</> : null}</> : '—'}</dd>
      <dt>Area</dt><dd>{r.area_sqft ? `${r.area_sqft} sq ft` : '—'}</dd><dt>Notes</dt><dd>{r.notes ?? '—'}</dd></dl>
      {can ? <details style={{ marginTop: 10 }}><summary className="small">Edit room</summary>
        <form key={JSON.stringify(r)} className="grid" style={{ marginTop: 10 }} onSubmit={(e) => { e.preventDefault(); act.run(() => post(url, formValues(e.currentTarget))); }}>
          <Field name="name" label="Name" value={r.name} required /><Choice name="space_type" label="Type" options={spaceTypes} value={r.space_type ?? ''} blank="" /><Field name="floor_label" label="Floor" value={r.floor_label ?? ''} />
          <Field name="length" label="Length" value={mm(r.length_mm)} placeholder="mm, or 14'6" /><Field name="width" label="Width" value={mm(r.width_mm)} /><Field name="height" label="Height" value={mm(r.height_mm)} /><TextArea name="notes" label="Notes" value={r.notes ?? ''} />
          <div><button disabled={act.busy}>Save</button></div></form>
        <p className="small muted">Changing a size here corrects the room's size. The site measurements below stay as recorded.</p></details> : null}</div>
    <h2>Problems ({obs.length})</h2><ProblemTable obs={obs} withRoom={false} statuses={statuses} tasks={tasks} act={act} empty="No problems recorded in this room." />
    <h2>Measurements ({ms.length})</h2><MeasurementTable ms={ms} withRoom={false} />
  </>;
}

// ------------------------------------------------------------ measurements, problems

type MeasurementsData = { measurements: Measurement[] };
export const measurementsLoader = ({ params, request }: LoaderFunctionArgs) => load<MeasurementsData>(`${baseOf(params.code)}/measurements`, request);

export function Measurements() {
  const { measurements } = useLoaderData<typeof measurementsLoader>();
  const p = useProject();
  return <>
    <Title>{`Measurements ${p.code}`}</Title>
    <h1>Measurements</h1>
    <p className="muted">All measurements taken on site, with the original entry. Add measurements from a <Link to={`${projectBase(p)}/visits`}>site visit</Link>.</p>
    <MeasurementTable ms={measurements} withRoom />
  </>;
}

type ProblemsData = { all: boolean; problems: Problem[]; statuses: string[]; tasks: FixTask[] };
export const problemsLoader = ({ params, request }: LoaderFunctionArgs) =>
  load<ProblemsData>(`${baseOf(params.code)}/problems${new URL(request.url).searchParams.get('all') === '1' ? '?all=1' : ''}`, request);

export function Problems() {
  const { all, problems, statuses, tasks } = useLoaderData<typeof problemsLoader>();
  const p = useProject();
  const base = projectBase(p);
  const act = useAct();
  return <>
    <Title>{`Problems ${p.code}`}</Title>
    <h1>Problems</h1>
    <ActResult act={act} />
    <Toolbar left={all ? 'All problems, open ones first.' : 'Open and in-progress problems, most severe first.'}>
      {all ? <Link to={`${base}/problems`}>Show open only</Link> : <Link to={`${base}/problems?all=1`}>Show resolved</Link>}</Toolbar>
    <p className="small muted">Link each problem to the task that fixes it. That task cannot be completed while the problem is open. Problems found on a snag visit are linked to the snag task automatically.</p>
    <ProblemTable obs={problems} withRoom statuses={statuses} tasks={tasks} act={act} empty={all ? 'No problems recorded yet.' : 'No open problems.'} />
    <SevCss />
  </>;
}
