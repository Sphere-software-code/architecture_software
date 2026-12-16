// One drawing: its details (and editing them), its revisions with status, "Issue for construction" and delete, the
// revision's file (upload one, or attach one already uploaded), and adding a revision.
import { useState } from 'react';
import { Link, useLoaderData, useNavigate, type LoaderFunctionArgs } from 'react-router';
import { ApiError, load, post } from '../../api.ts';
import { ActResult, Choice, ErrorBox, Field, TextArea, Title, fmtTime, formValues, projectBase, useAct, useCan, useProject, words } from '../../ui.tsx';
import { HAND_STATUSES, STATUS_TEXT, nextRevisionCode } from '../../../../web/lib/drawings-names.ts';
import { DRAWING_ACCEPT, RevPill, RevStyles } from './common.tsx';
import type { Lists } from './Register.tsx';

type Rev = {
  id: number; revision_code: string; status: string; file_id: number | null; file_name: string | null; file_status: string | null;
  change_note: string | null; prepared_by: string | null; created_at: string | null; issued_at: string | null;
};
type Data = {
  drawing: { id: number; number: string; title: string; discipline: string; space_id: number | null; room: string | null; notes: string | null };
  revisions: Rev[]; files: [string, string][]; form: Lists;
};

export const drawingLoader = ({ params, request }: LoaderFunctionArgs) =>
  load<Data>(`/projects/${encodeURIComponent(params.code ?? '')}/drawings/${encodeURIComponent(params.id ?? '')}`, request);

export function Drawing() {
  const { drawing: d, revisions: revs, files, form: l } = useLoaderData<typeof drawingLoader>();
  const p = useProject();
  const can = useCan();
  const edit = can.edit('drawings');
  const act = useAct();
  const navigate = useNavigate();
  const [deleting, setDeleting] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  const base = projectBase(p);
  const url = `${base}/drawings/${d.id}`;
  const gfc = revs.find((r) => r.status === 'issued_for_construction');
  const issued = revs.some((r) => ['issued_for_construction', 'superseded'].includes(r.status));

  // Deleting leaves this page, so it doesn't reload it first (that would say the drawing is gone).
  async function remove() {
    setDeleting({ busy: true, error: null });
    try {
      const out = await post<{ ok: string }>(`${url}/delete`);
      navigate(`${base}/drawings?ok=${encodeURIComponent(out.ok)}`);
    } catch (e) {
      setDeleting({ busy: false, error: e instanceof ApiError ? e.message : `Something went wrong: ${(e as Error).message}` });
    }
  }
  const upload = (rev: Rev, input: HTMLInputElement) => {
    const fd = new FormData();
    if (input.files?.[0]) fd.append('file', input.files[0]);
    void act.run(() => post(`${url}/revisions/${rev.id}/file`, fd)).then(() => { input.value = ''; });
  };

  const fileCell = (r: Rev) => r.file_id
    ? <Link to={`${base}/files/${r.file_id}`} className="small">{r.file_name}</Link>
    : edit
      ? <><form className="m-0" onSubmit={(e) => e.preventDefault()}>
        <label className="btn" style={{ cursor: 'pointer', whiteSpace: 'nowrap' }}>Upload file<input type="file" name="file" accept={DRAWING_ACCEPT} hidden onChange={(e) => upload(r, e.currentTarget)} /></label></form>
        {files.length ? <details className="small" style={{ marginTop: 6 }}><summary>or one already uploaded</summary>
          <form style={{ display: 'flex', gap: 6, marginTop: 6 }} onSubmit={(e) => { e.preventDefault(); void act.run(() => post(`${url}/revisions/${r.id}/file`, formValues(e.currentTarget))); }}>
            <select name="file_id" aria-label={`File for ${r.revision_code}`}>{files.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>
            <button className="btn light" disabled={act.busy}>Attach</button></form></details> : null}</>
      : <span className="small muted">none</span>;

  const revRow = (r: Rev) => <tr key={r.id}><td><b>{r.revision_code}</b></td><td><RevPill status={r.status} /></td><td>{fileCell(r)}</td><td className="small">{r.change_note ?? ''}</td>
    <td className="small">{r.prepared_by ?? ''}</td><td className="small">{fmtTime(r.created_at)}</td><td className="small">{r.issued_at ? fmtTime(r.issued_at) : ''}</td>
    <td>{HAND_STATUSES.includes(r.status) ? (edit ? <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
      <form style={{ display: 'flex', gap: 6 }} onSubmit={(e) => { e.preventDefault(); void act.run(() => post(`${url}/revisions/${r.id}/status`, formValues(e.currentTarget))); }}>
        <select name="status" defaultValue={r.status} key={r.status}>{HAND_STATUSES.map((s) => <option key={s} value={s}>{STATUS_TEXT[s]}</option>)}</select>
        <button className="btn light" disabled={act.busy}>Set</button></form>
      <form onSubmit={(e) => { e.preventDefault(); void act.run(() => post(`${url}/revisions/${r.id}/issue`)); }}><button disabled={act.busy}>Issue for construction</button></form>
      {r.status === 'draft' ? <form onSubmit={(e) => { e.preventDefault(); void act.run(() => post(`${url}/revisions/${r.id}/delete`)); }}><button className="btn light" disabled={act.busy}>Delete</button></form> : null}</div> : null)
      : <span className="small muted">{r.status === 'superseded' ? 'replaced on site' : 'the set site works from'}</span>}</td></tr>;

  return <>
    <Title>{`${d.number} ${p.code}`}</Title>
    <RevStyles />
    <p className="small crumb"><Link to={`${base}/drawings`}>Drawings</Link> /</p>
    <h1>{d.number} · {d.title}</h1>
    <ActResult act={act} />
    <ErrorBox msg={deleting.error} />
    <div className="card"><dl><dt>Discipline</dt><dd>{words(d.discipline)}</dd><dt>Room</dt><dd>{d.room ?? '—'}</dd>
      <dt>On site</dt><dd>{gfc ? <><b>{gfc.revision_code}</b>, issued {fmtTime(gfc.issued_at)}</> : 'Nothing issued for construction yet'}</dd>
      <dt>Notes</dt><dd>{d.notes ?? '—'}</dd></dl>
      {edit ? <details style={{ marginTop: 10 }}><summary className="small">Edit drawing</summary>
        <form className="grid" style={{ marginTop: 10 }} key={`${d.number}|${d.title}|${d.discipline}|${d.space_id}|${d.notes}`}
          onSubmit={(e) => { e.preventDefault(); void act.run(() => post(url, formValues(e.currentTarget))); }}>
          <Field name="number" label="Number" value={d.number} required placeholder="A-101" />
          <Field name="title" label="Title" value={d.title} required placeholder="Living room furniture layout" />
          <Choice name="discipline" label="Discipline" options={l.disciplines} value={d.discipline || 'interior'} required />
          <Choice name="space_id" label="Room" options={l.rooms} value={d.space_id} blank={l.rooms.length ? '(whole home or several rooms)' : '(no rooms yet)'} />
          <TextArea name="notes" label="Notes" value={d.notes} />
          <div><button disabled={act.busy}>Save</button></div></form>
        {issued ? null : <form style={{ marginTop: 8 }} onSubmit={(e) => { e.preventDefault(); void remove(); }}>
          <button className="btn light" disabled={deleting.busy}>Delete this drawing</button> <span className="small muted">only while nothing has been issued</span></form>}
      </details> : null}</div>
    <h2>Revisions ({revs.length})</h2>
    {revs.length ? <table><tbody><tr><th>Rev</th><th>Status</th><th>File</th><th>What changed</th><th>Prepared by</th><th>Added</th><th>Issued</th><th></th></tr>{revs.map(revRow)}</tbody></table>
      : <p className="muted">No revisions yet.</p>}
    <p className="small muted">Draft → for review → approved by hand. <b>Issue for construction</b> puts a revision on site and marks the one there now superseded, in one step.
      Client approvals on a revision come with the Approvals screen.</p>
    {edit ? <>
      <h2>Add a revision</h2>
      <form className="grid card" key={`${revs.length}|${revs[0]?.id}`} onSubmit={(e) => { e.preventDefault(); void act.run(() => post(`${url}/revisions`, new FormData(e.currentTarget))); }}>
        <label>File <span className="font-normal text-muted">(the DWG or PDF of this revision)</span><input type="file" name="file" accept={DRAWING_ACCEPT} className="mt-1 block w-full" /></label>
        <Field name="revision_code" label="Revision" value={nextRevisionCode(revs[0]?.revision_code)} required placeholder="R1" />
        <Choice name="prepared_by_person_id" label="Prepared by" options={l.team} blank="" />
        <TextArea name="change_note" label="What changed" />
        {files.length ? <Choice name="file_id" label="Or a file already uploaded" options={files} blank="none" /> : null}
        <div><button disabled={act.busy}>Add revision</button> <span className="small muted">starts as a draft</span></div></form>
    </> : null}
  </>;
}
