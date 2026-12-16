// The drawings register: every drawing sheet with the revision on site (GFC) and the latest one, and "Add drawings"
// (files, each named like "A-101 Living room R1.dwg", or a number and title without a file).
import { useRef, useState } from 'react';
import { Link, useLoaderData, useNavigate, type LoaderFunctionArgs } from 'react-router';
import { load, post } from '../../api.ts';
import { AddButton, Choice, Dialog, ErrorBox, Field, TextArea, Title, Toolbar, fmtTime, projectBase, useAct, useAddDialog, useCan, useProject, words } from '../../ui.tsx';
import { drawingNameParts } from '../../../../web/lib/drawings-names.ts';
import { DRAWING_ACCEPT, DrawingsSwitch, RevPill, RevStyles } from './common.tsx';

export type Lists = { disciplines: string[]; rooms: [string, string][]; team: [string, string][] };
type Row = {
  id: number; number: string; title: string; discipline: string; room: string | null; revisions: number;
  latest_code: string | null; latest_status: string | null; gfc_code: string | null; gfc_issued_at: string | null;
};
type Data = { drawings: Row[]; nFiles: number; nextNo: string; form: Lists };

export const registerLoader = ({ params, request }: LoaderFunctionArgs) => load<Data>(`/projects/${encodeURIComponent(params.code ?? '')}/drawings`, request);

export function Register() {
  const { drawings: rows, nFiles, nextNo, form } = useLoaderData<typeof registerLoader>();
  const p = useProject();
  const can = useCan();
  const base = projectBase(p);
  const edit = can.edit('drawings');
  const [adding, setAdding] = useAddDialog();
  const onSite = rows.filter((r) => r.gfc_code).length;
  const behind = rows.filter((r) => r.gfc_code && r.latest_code !== r.gfc_code).length;
  return <>
    <Title>{`Drawings ${p.code}`}</Title>
    <RevStyles />
    <h1>Drawings</h1>
    <DrawingsSwitch base={base} on="drawings" nFiles={nFiles} />
    <Toolbar left={<>Site work uses only the revision marked <b>GFC</b> (Good for Construction). Each drawing has one, and issuing a newer revision supersedes it.</>}>
      {edit ? <AddButton label="Add drawings" onClick={() => setAdding(true)} /> : null}</Toolbar>
    {rows.length ? <>
      <p className="small">{onSite} of {rows.length} drawing{rows.length === 1 ? '' : 's'} issued for construction{behind ? <> · <span className="behind">{behind} with a newer revision not yet on site</span></> : null}</p>
      <table><tbody><tr><th>Number</th><th>Title</th><th>Discipline</th><th>Room</th><th>GFC revision</th><th>Latest revision</th><th>Revisions</th></tr>
        {rows.map((r) => <tr key={r.id}><td><Link to={`${base}/drawings/${r.id}`}><b>{r.number}</b></Link></td><td>{r.title}</td><td>{words(r.discipline)}</td><td>{r.room ?? ''}</td>
          <td>{r.gfc_code ? <><b>{r.gfc_code}</b> <span className="small muted">{fmtTime(r.gfc_issued_at)}</span></> : <span className="muted small">Not issued</span>}</td>
          <td>{r.latest_code ? <>{r.latest_code} <RevPill status={r.latest_status ?? ''} />{r.gfc_code && r.latest_code !== r.gfc_code ? <> <span className="small behind">Not yet on site</span></> : null}</>
            : <span className="muted small">No revisions</span>}</td>
          <td>{r.revisions}</td></tr>)}</tbody></table>
    </> : <p className="muted">No drawings yet.</p>}
    {edit ? <Dialog title="Add drawings" open={adding} onClose={() => setAdding(false)}><AddDrawings base={base} nextNo={nextNo} l={form} /></Dialog> : null}
  </>;
}

/** In the add form: choosing one file fills in number, title and revision from its name; several hide those fields. */
function AddDrawings({ base, nextNo, l }: { base: string; nextNo: string; l: Lists }) {
  const act = useAct();
  const navigate = useNavigate();
  const formRef = useRef<HTMLFormElement>(null);
  const [n, setN] = useState(0);
  const picked = (input: HTMLInputElement) => {
    const files = input.files;
    setN(files?.length ?? 0);
    if (!files || files.length !== 1 || !formRef.current) return;
    const r = drawingNameParts(files[0].name);
    const el = (name: string) => formRef.current!.elements.namedItem(name) as HTMLInputElement;
    if (r.number) el('number').value = r.number;
    if (r.title) el('title').value = r.title;
    if (r.revision) el('first_revision').value = r.revision;
  };
  return <form ref={formRef} className="flex flex-col gap-3" id="add-drawing" onSubmit={async (e) => {
    e.preventDefault();
    const out = await act.run(() => post<{ ok: string; id: number | null }>(`${base}/drawings`, new FormData(e.currentTarget)));
    if (out) navigate(`${base}/drawings${out.id ? `/${out.id}` : ''}?ok=${encodeURIComponent(out.ok)}`);
  }}>
    <ErrorBox msg={act.error} />
    <label>Drawing files <span className="font-normal text-muted">DWG, PDF or DXF. Select several files to add several drawings at once.</span>
      <input type="file" name="files" multiple accept={DRAWING_ACCEPT} className="mt-1 block w-full" onChange={(e) => picked(e.currentTarget)} /></label>
    <p className="small muted" style={{ margin: 0 }}>A file named like <b>A-101 Living room R1.dwg</b> fills in the number, title and revision. If the number is already in the register, the file is added as its next revision.</p>
    <div hidden={n > 1} className="grid gap-3 md:grid-cols-2"><Field name="number" label="Number" placeholder={`${nextNo} (next available)`} />
      <Field name="title" label="Title" placeholder="Taken from the file name, or enter a title" /></div>
    <p hidden={n <= 1} className="small" style={{ margin: 0 }}>{n > 1 ? `${n} files selected. Each becomes a new drawing named from its file name, or the next revision of an existing drawing.` : ''}</p>
    <div className="grid gap-3 md:grid-cols-2"><Choice name="discipline" label="Discipline" options={l.disciplines} value="interior" required />
      {l.rooms.length ? <Choice name="space_id" label="Room" options={l.rooms} blank="Whole home or several rooms" /> : null}</div>
    <details><summary className="small">More options (revision, prepared by, notes)</summary><div className="grid gap-3" style={{ marginTop: 8 }}>
      <Field name="first_revision" label="Revision" value="R0" placeholder="R0" />
      <Choice name="prepared_by_person_id" label="Prepared by" options={l.team} blank="Me" />
      <TextArea name="notes" label="Notes" /></div></details>
    <div><button disabled={act.busy}>{act.busy ? 'Adding…' : 'Add'}</button> <span className="small muted">Revisions start as drafts. Each file is also kept under Files.</span></div>
  </form>;
}
