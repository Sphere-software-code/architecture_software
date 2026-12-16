// Site visits (moved from web/visits.ts): each trip to site. Measurements and problems are recorded against a visit,
// by pasting shorthand notes, uploading the Excel template, or one at a time. Pasted notes and Excel files are
// checked first and shown as a preview ("Check before saving") with Save / Don't save.
import { useState, type FormEvent } from 'react';
import { Link, useLoaderData, useNavigate, useSearchParams, type LoaderFunctionArgs } from 'react-router';
import { formatFtIn } from '../../../../scripts/lib/length.ts';
import { load, post } from '../../api.ts';
import { ActResult, AddButton, Choice, Dialog, ErrorBox, Field, TextArea, Title, Toolbar, fmtDate, formValues, projectBase, useAct, useAddDialog, useCan, useProject, words } from '../../ui.tsx';
import { ErrorsBox, ExcelExample, FormExample, PasteExample, PlanTables, ShorthandGuide, type Checked, type Examples, type RowError } from './intake.tsx';

const METHOD = { paste: 'Pasted notes', excel: 'Excel', form: 'Form' } as Record<string, string>;

type VisitForm = { today: string; purposes: string[]; people: { id: number; full_name: string }[] };
type VisitRow = { id: number; visit_date: string; purpose: string; led_by: string | null; attendees: string | null; measurements: number; problems: number };
type ListData = { visits: VisitRow[]; form: VisitForm };

const baseOf = (code: string | undefined) => projectBase({ code: code ?? '' });
export const visitsLoader = ({ params, request }: LoaderFunctionArgs) => load<ListData>(`${baseOf(params.code)}/visits`, request);

/** Date, purpose, who led it, who else came, notes: the add form and the edit form. */
function VisitFields({ form, f }: { form: VisitForm; f: Partial<Record<string, string | number | null>> }) {
  return <>
    <Field name="visit_date" label="Date" value={f.visit_date ?? form.today} type="date" required />
    <Choice name="purpose" label="Purpose" options={form.purposes} value={f.purpose ?? 'survey'} />
    <Choice name="led_by_person_id" label="Led by" options={form.people.map((x) => [String(x.id), x.full_name] as [string, string])} value={f.led_by_person_id} blank="Not selected" />
    <Field name="attendees" label="Attendees" value={f.attendees} placeholder="client, electrician Ramesh" />
    <TextArea name="notes" label="Notes" value={f.notes} />
  </>;
}

// ------------------------------------------------------------ list + add

export function Visits() {
  const { visits: rows, form } = useLoaderData<typeof visitsLoader>();
  const p = useProject();
  const can = useCan().edit('visits');
  const base = projectBase(p);
  const [adding, setAdding] = useAddDialog(can && !rows.length);
  return <>
    <Title>{`Visits ${p.code}`}</Title>
    <h1>Site visits</h1>
    <Toolbar left="Open a visit to record its rooms, measurements and problems.">{can ? <AddButton label="Add a site visit" onClick={() => setAdding(true)} /> : null}</Toolbar>
    {rows.length ? <table><tbody><tr><th>Date</th><th>Purpose</th><th>Led by</th><th>Attendees</th><th>Measurements</th><th>Problems</th></tr>
      {rows.map((v) => <tr key={v.id}><td><Link to={`${base}/visits/${v.id}`}>{fmtDate(v.visit_date)}</Link></td><td>{words(v.purpose)}</td><td>{v.led_by ?? ''}</td>
        <td>{v.attendees ?? ''}</td><td>{v.measurements}</td><td>{v.problems}</td></tr>)}</tbody></table>
      : <p className="muted">No visits yet.</p>}
    {can ? <Dialog title="Add a site visit" open={adding} onClose={() => setAdding(false)}><AddVisit form={form} /></Dialog> : null}
  </>;
}

function AddVisit({ form }: { form: VisitForm }) {
  const p = useProject();
  const act = useAct();
  const navigate = useNavigate();
  const base = projectBase(p);
  // A to-do's "Add the survey visit" button opens this form with its purpose picked (visits?purpose=survey#add).
  const purpose = useSearchParams()[0].get('purpose') || 'survey';
  return <>
    <form key={purpose} className="grid card" onSubmit={async (e) => {
      e.preventDefault();
      const out = await act.run(() => post<{ id: number; ok: string }>(`${base}/visits`, formValues(e.currentTarget)));
      if (out) navigate(`${base}/visits/${out.id}?ok=${encodeURIComponent(out.ok)}`);
    }}>
      <ErrorBox msg={act.error} />
      <VisitFields form={form} f={{ purpose }} />
      <div><button disabled={act.busy}>Add visit</button></div></form>
    <p className="small muted">After adding the visit, record the rooms, measurements and problems found on site.</p>
  </>;
}

// ------------------------------------------------------------ one visit

type Measurement = {
  id: number; room: string | null; element_type: string; element_label: string | null; dimension: string; value_mm: number; raw_text: string; source: string;
  notes: string | null; method: string | null; intake_batch_id: number | null;
};
type Problem = { id: number; room: string | null; category: string; severity: string; description: string; location_detail: string | null; action_needed: string | null; status: string;
  task: { no: number; name: string } | null };
type VisitData = {
  visit: {
    id: number; visit_date: string; purpose: string; led_by_person_id: number | null; led_by: string | null; attendees: string | null; notes: string | null;
    entered_by: string | null; batch_no: number | null;
  };
  measurements: Measurement[]; problems: Problem[]; rooms: string[];
  form: VisitForm & { sources: string[]; spaceTypes: string[]; elementTypes: string[]; dimensions: string[]; categories: string[]; severities: string[] };
  examples: Examples;
};

export const visitLoader = ({ params, request }: LoaderFunctionArgs) => load<VisitData>(`${baseOf(params.code)}/visits/${params.id}`, request);

/** What shows above the visit after a check or a save that found problems (the old page's "top"). */
type Top = { errors: RowError[]; rowWord: 'row' | 'line'; note: string };

export function Visit() {
  const d = useLoaderData<typeof visitLoader>();
  const p = useProject();
  const can = useCan().edit('visits');
  const act = useAct();
  const navigate = useNavigate();
  const [top, setTop] = useState<Top | null>(null);
  const [preview, setPreview] = useState<Checked | null>(null);
  const { visit: v, measurements: ms, problems: obs, form } = d;
  const base = projectBase(p);
  const url = `${base}/visits/${v.id}`;
  const toTop = () => window.scrollTo(0, 0);

  /** Runs a change on this visit; the page then shows its message at the top, as the old page did after reloading. */
  async function change<T>(fn: () => Promise<T>) {
    setTop(null);
    const out = await act.run(fn);
    toTop();
    return out;
  }
  const del = (what: string, id: number) => <form onSubmit={(e) => {
    e.preventDefault();
    if (confirm(`Delete this ${what}?`)) change(() => post(`${url}/delete-${what}/${id}`));
  }}><button className="btn light small" disabled={act.busy}>Delete</button></form>;

  async function checked(fn: () => Promise<Checked>) {
    setTop(null);
    const r = await act.run(fn);
    toTop();
    if (!r) return;
    if (r.errors.length) {
      setTop({ errors: r.errors, rowWord: r.rowWord, note: `The ${r.rowWord === 'line' ? 'notes are' : 'file is'} kept as import #${r.batchId}. ${r.rowWord === 'line' ? 'Correct them in the box below and check again.' : 'Correct the file and upload it again.'}` });
    } else setPreview(r);
  }
  /** The one-at-a-time forms: saved as soon as they pass the checks; the form empties once saved. */
  const addOne = (kind: 'room' | 'measurement' | 'problem') => async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const el = e.currentTarget;
    if (await change(() => post(`${url}/add-${kind}`, formValues(el)))) el.reset();
  };

  if (preview) return <Preview r={preview} visitDate={v.visit_date} url={url} act={act} back={() => setPreview(null)}
    save={async () => {
      const out = await change(() => post<{ ok?: string; errors?: RowError[] }>(`${url}/imports/${preview.batchId}/save`, { source: preview.source }));
      setPreview(null);
      if (out?.errors) setTop({ errors: out.errors, rowWord: 'row', note: 'The project changed after the check. For example, a room with the same name may have been added.' });
    }}
    discard={async () => { await change(() => post(`${url}/imports/${preview.batchId}/discard`)); setPreview(null); }} />;

  const sources = form.sources;
  const roomOpts = d.rooms.map((r) => [r, r] as [string, string]);
  return <>
    <Title>{`Visit ${fmtDate(v.visit_date)}`}</Title>
    <p className="small crumb"><Link to={`${base}/visits`}>Site visits</Link> /</p>
    <h1>Site visit · {fmtDate(v.visit_date)} <span className="muted">· {words(v.purpose)}</span></h1>
    <ActResult act={act} />
    {top ? <><ErrorsBox errors={top.errors} rowWord={top.rowWord} /><p className="small muted">{top.note}</p></> : null}
    <div className="card"><dl>
      <dt>Led by</dt><dd>{v.led_by ?? '—'}</dd><dt>Attendees</dt><dd>{v.attendees ?? '—'}</dd><dt>Notes</dt><dd>{v.notes ?? '—'}</dd>
      {v.entered_by ? <><dt>Created from</dt><dd>{METHOD[v.entered_by] ?? words(v.entered_by)} (import #{v.batch_no})</dd></> : null}
    </dl>
    {can ? <details style={{ marginTop: 10 }}><summary className="small">Edit visit details</summary>
      <form key={JSON.stringify(v)} className="grid" style={{ marginTop: 10 }} onSubmit={(e) => { e.preventDefault(); change(() => post(`${url}/edit`, formValues(e.currentTarget))); }}>
        <VisitFields form={form} f={{ ...v, led_by_person_id: v.led_by_person_id == null ? '' : String(v.led_by_person_id) }} /><div><button disabled={act.busy}>Save</button></div></form>
      {ms.length + obs.length === 0 ? <form style={{ marginTop: 10 }} onSubmit={async (e) => {
        e.preventDefault();
        if (!confirm('Delete this visit?')) return;
        const out = await change(() => post<{ ok: string }>(`${url}/delete`));
        if (out) navigate(`${base}/visits?ok=${encodeURIComponent(out.ok)}`);
      }}><button className="btn light" disabled={act.busy}>Delete this visit</button> <span className="small muted">Available while the visit has no measurements or problems.</span></form> : null}
    </details> : null}</div>

    <h2>Record findings</h2>
    <div className="parts">
      <div className="part"><b>Paste notes</b><div className="small muted">Type or paste notes in shorthand. A preview is shown before anything is saved.</div>
        {can ? <form style={{ marginTop: 8, display: 'grid', gap: 8 }} onSubmit={(e) => { e.preventDefault(); const f = formValues(e.currentTarget); checked(() => post<Checked>(`${url}/paste`, f)); }}>
          <textarea name="notes" rows={7} placeholder="Living 14'6 x 12', W1 4' x 5' sill 2'6, crack near balcony door" />
          <Choice name="source" label="Measured with" options={sources} value="tape" /><div><button disabled={act.busy}>Check notes</button></div></form> : null}
        <PasteExample ex={d.examples} /><ShorthandGuide /></div>

      <div className="part"><b>Upload the Excel template</b><div className="small muted">Sheets for rooms, measurements, problems and vendors. Every row is checked and shown as a preview first.</div>
        {can ? <form style={{ marginTop: 8, display: 'grid', gap: 8 }} onSubmit={(e) => { e.preventDefault(); const fd = new FormData(e.currentTarget); checked(() => post<Checked>(`${url}/excel`, fd)); }}>
          <input type="file" name="file" accept=".xlsx" required />
          <Choice name="source" label="Measured with (for rows left blank)" options={sources} value="tape" /><div><button disabled={act.busy}>Check file</button></div></form> : null}
        <p className="small"><a href="/intake-template.xlsx">Download the blank template</a></p><ExcelExample ex={d.examples} /></div>

      <div className="part"><b>One at a time</b><div className="small muted">Each entry is saved as soon as it passes the checks.</div>
        <details style={{ marginTop: 8 }}><summary>Add a room</summary><FormExample kind="room" />{can ? <form style={{ display: 'grid', gap: 8, marginTop: 8 }} onSubmit={addOne('room')}>
          <Field name="name" label="Name" required placeholder="Master bed" /><Choice name="space_type" label="Type" options={form.spaceTypes} blank="" />
          <Field name="floor_label" label="Floor" placeholder="1st" /><Field name="length" label="Length" placeholder="14'6 or 4420" /><Field name="width" label="Width" placeholder="12' or 3658" /><Field name="height" label="Height" placeholder="9'6 or 2896" />
          <Choice name="source" label="Measured with" options={sources} value="tape" /><div><button disabled={act.busy}>Add room</button></div></form> : null}</details>
        <details><summary>Add a measurement</summary><FormExample kind="measurement" />{can ? <form style={{ display: 'grid', gap: 8, marginTop: 8 }} onSubmit={addOne('measurement')}>
          <Choice name="space" label="Room" options={roomOpts} blank="No room" />
          <Choice name="element_type" label="Element" options={form.elementTypes} value="window" /><Field name="element_label" label="Label" placeholder="W1" />
          <Choice name="dimension" label="Dimension" options={form.dimensions} value="width" /><Field name="value" label="Size as measured" required placeholder="4' or 1219" />
          <Choice name="source" label="Measured with" options={sources} value="tape" /><Field name="notes" label="Notes" placeholder="Optional, e.g. taken at the sill, left side" /><div><button disabled={act.busy}>Add measurement</button></div></form> : null}</details>
        <details><summary>Add a problem</summary><FormExample kind="problem" />{can ? <form style={{ display: 'grid', gap: 8, marginTop: 8 }} onSubmit={addOne('problem')}>
          <Choice name="space" label="Room" options={roomOpts} blank="No room" />
          <Choice name="category" label="Category" options={form.categories} value="crack" /><Choice name="severity" label="Severity" options={form.severities} value="medium" />
          <Field name="description" label="Description" required placeholder="Leak under the sink" /><Field name="location_detail" label="Location" placeholder="below the tap" /><Field name="action_needed" label="Action needed" placeholder="plumber to replace trap" />
          <div><button disabled={act.busy}>Add problem</button></div></form> : null}</details></div>
    </div>

    <h2>Measurements on this visit ({ms.length})</h2>
    {ms.length ? <table><tbody><tr><th>Room</th><th>Element</th><th>Dimension</th><th>mm</th><th>ft-in</th><th>Entered as</th><th>Method</th><th>Notes</th><th>Added via</th><th></th></tr>
      {ms.map((m) => <tr key={m.id}><td>{m.room ?? ''}</td><td>{words(m.element_type)} {m.element_label ?? ''}</td><td>{words(m.dimension)}</td><td>{m.value_mm}</td>
        <td>{formatFtIn(m.value_mm)}</td><td>{m.raw_text}</td><td>{words(m.source)}</td><td className="small">{m.notes ?? ''}</td>
        <td className="small muted">{METHOD[m.method ?? ''] ?? ''}{m.intake_batch_id ? ` #${m.intake_batch_id}` : ''}</td><td>{can ? del('measurement', m.id) : null}</td></tr>)}</tbody></table>
      : <p className="muted">No measurements recorded yet.</p>}
    <h2>Problems on this visit ({obs.length})</h2>
    {obs.length ? <table><tbody><tr><th>Room</th><th>Category</th><th>Severity</th><th>Description</th><th>Location</th><th>Action</th><th>Fixed by</th><th>Status</th><th></th></tr>
      {obs.map((o) => <tr key={o.id}><td>{o.room ?? '—'}</td><td>{words(o.category)}</td><td>{words(o.severity)}</td><td>{o.description}</td><td>{o.location_detail ?? ''}</td>
        <td>{o.action_needed ?? ''}</td>
        <td>{o.task ? <Link to={`${base}/tasks/${o.task.no}`} className="small">#{o.task.no} {o.task.name}</Link> : <span className="muted">—</span>}</td>
        <td>{words(o.status)}</td><td>{can ? del('problem', o.id) : null}</td></tr>)}</tbody></table>
      : <p className="muted">No problems recorded yet.</p>}
    {obs.length ? <p className="small muted">Link each problem to the task that fixes it on the <Link to={`${base}/problems`}>Problems</Link> page.{v.purpose === 'snag' ? ' Problems found on a snag visit are linked to the snag task automatically.' : ''}</p> : null}
  </>;
}

// ------------------------------------------------------------ the preview: check before saving

function Preview({ r, visitDate, url, act, back, save, discard }: {
  r: Checked; visitDate: string; url: string; act: ReturnType<typeof useAct>; back: () => void; save: () => void; discard: () => void;
}) {
  const p = useProject();
  const base = projectBase(p);
  const n = r.plan.spaces.length + r.plan.measurements.length + r.plan.observations.length + r.plan.vendors.length;
  return <>
    <Title>Check before saving</Title>
    <p className="small crumb"><Link to={`${base}/visits`}>Site visits</Link> / <Link to={url} onClick={back}>{fmtDate(visitDate)}</Link> /</p>
    <h1>Check before saving</h1>
    <ActResult act={act} />
    {n === 0 ? <div className="err">Nothing to save. No rooms, measurements, problems or vendors were found.</div> : null}
    {r.assumptions.length ? <div className="card small"><b>Please check</b><ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>{r.assumptions.map((a, i) => <li key={i}>{a}</li>)}</ul></div> : null}
    <PlanTables plan={r.plan} rowWord={r.rowWord} />
    <div style={{ display: 'flex', gap: 10, marginTop: 18 }}>
      {n ? <form onSubmit={(e) => { e.preventDefault(); save(); }}><button disabled={act.busy}>Save to this visit</button></form> : null}
      <form onSubmit={(e) => { e.preventDefault(); discard(); }}><button className="btn light" disabled={act.busy}>Don't save</button></form></div>
    <p className="small muted">Import #{r.batchId}. Your {r.rowWord === 'line' ? 'notes are' : 'file is'} kept with the import either way.</p>
  </>;
}
