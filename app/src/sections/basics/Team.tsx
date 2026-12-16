// A project's team: who works on it, in what role, since when. People who leave keep their history
// (ported from web/team.ts). The owner and the project's leads change it; other roles only look.
import { useState } from 'react';
import { Link, useLoaderData, type LoaderFunctionArgs } from 'react-router';
import { load, post } from '../../api.ts';
import { ActResult, AddButton, Avatar, Choice, Dialog, Field, Title, Toolbar, fmtDate, formValues, projectBase, useAct, useAddDialog, useCan, useProject } from '../../ui.tsx';

type Member = {
  person_id: number; project_role: string; joined_on: string; left_on: string | null; full_name: string;
  email: string | null; phone: string | null; is_active: boolean; owns: number;
};
type Data = {
  current: Member[]; past: (Member & { removable: boolean })[]; everyone: number;
  others: { id: number; full_name: string; role: string }[]; roles: { role: string; help: string }[]; today: string;
};

export const teamLoader = ({ params, request }: LoaderFunctionArgs) => load<Data>(`/projects/${encodeURIComponent(params.code ?? '')}/team`, request);

export function Team() {
  const d = useLoaderData<typeof teamLoader>();
  const p = useProject();
  const can = useCan();
  const act = useAct();
  const [adding, setAdding] = useAddDialog();
  const [changing, setChanging] = useState<Member | null>(null);
  const edit = can.edit('team');
  const base = `${projectBase(p)}/team`;
  const roleOptions = d.roles.map(({ role }) => [role, role.replaceAll('_', ' ')] as [string, string]);
  const hasLead = d.current.some((m) => m.project_role === 'project_lead');
  // Every change goes back to the page (as the old redirects did): the dialog closes and its message shows here.
  const send = (path: string, body: Record<string, string>) => {
    setAdding(false);
    setChanging(null);
    return act.run(() => post(`${base}${path}`, body));
  };

  return <>
    <Title>{`Team ${p.code}`}</Title>
    {/* Right under the project header, so hidden like the other section titles (.pbar + h1): the tab says it. */}
    <h1>Team</h1>
    <ActResult act={act} />
    <Toolbar left={`${d.current.length} on the team now`}>{edit ? <AddButton label="Add someone" onClick={() => setAdding(true)} /> : null}</Toolbar>
    {!hasLead && d.current.length ? <div className="err">No project lead on this team yet: alerts for tasks without an owner would reach nobody.</div> : null}

    {d.current.length
      ? <div className="sheet divide-y divide-line">{d.current.map((m) => <div key={m.person_id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
        <div className="flex min-w-0 flex-1 items-center gap-3"><Avatar name={m.full_name} /><div className="min-w-0">
          <div className="truncate font-semibold">{m.full_name}{m.is_active ? null : <> <span className="tag">inactive at studio</span></>}</div>
          <div className="text-[13px] text-muted">{[m.email, m.phone].filter(Boolean).join(' · ') || 'no contact details'}</div></div></div>
        <span className={`pill ${m.project_role === 'project_lead' ? 'tone-info' : 'tone-plain'} nodot`}>{m.project_role.replaceAll('_', ' ')}</span>
        <span className="w-28 text-[13px] text-muted">joined {fmtDate(m.joined_on)}</span><span className="w-20 text-[13px] text-muted">{m.owns} task{m.owns === 1 ? '' : 's'}</span>
        {edit ? <button type="button" className="light min-h-9 px-3 text-[13px]" disabled={act.busy} onClick={() => setChanging(m)}>Change</button> : null}</div>)}</div>
      : <p className="muted">Nobody yet.</p>}

    {edit ? <Dialog title={changing?.full_name ?? 'Change'} open={!!changing} onClose={() => setChanging(null)}>
      {changing ? <div key={changing.person_id} className="flex flex-col gap-5">
        <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); void send(`/${changing.person_id}/role`, formValues(e.currentTarget)); }}>
          <Choice name="project_role" label="Role on this project" options={roleOptions} value={changing.project_role} /><div><button>Save role</button></div></form>
        <form className="flex flex-wrap items-end gap-3 border-t border-line pt-4" onSubmit={(e) => { e.preventDefault(); void send(`/${changing.person_id}/leave`, formValues(e.currentTarget)); }}>
          <label className="w-48">Left the project on<input type="date" name="left_on" defaultValue={d.today} /></label>
          <button className="light">Mark as left</button><span className="text-[13px] text-muted">Their tasks stay with their name on them.</span></form>
      </div> : null}
    </Dialog> : null}

    {d.past.length ? <>
      <h2>Left the project ({d.past.length})</h2>
      <table><tbody><tr><th>Name</th><th>Role</th><th>Joined</th><th>Left</th><th>Tasks owned</th><th></th></tr>
        {d.past.map((m) => <tr key={m.person_id} className="muted"><td>{m.full_name}</td><td>{m.project_role.replaceAll('_', ' ')}</td><td>{fmtDate(m.joined_on)}</td><td>{fmtDate(m.left_on)}</td><td>{m.owns}</td>
          <td style={{ display: 'flex', gap: 6 }}>
            {edit ? <>
              <button type="button" className="btn light" disabled={act.busy} onClick={() => void send(`/${m.person_id}/rejoin`, {})}>Back on the team</button>
              {m.removable ? <button type="button" className="btn light" disabled={act.busy} title="Only possible when they have no tasks here"
                onClick={() => void send(`/${m.person_id}/remove`, {})}>Remove (added by mistake)</button> : null}
            </> : null}
          </td></tr>)}</tbody></table>
    </> : null}
    <details className="box small mt-4"><summary>Rules the database keeps</summary>
      <ul>
        <li>A task's owner must be on this team. Someone not on the team can't be assigned a task here.</li>
        <li>When a task with no owner becomes ready to start, the team's current <b>project leads</b> get the alert.</li>
        <li>People who leave are marked "left" with a date, not deleted, so the tasks they did still show who did them.</li>
      </ul>
    </details>
    <p className="small muted">Roles: {d.roles.map(({ role, help }, i) => <span key={role}>{i ? ' · ' : ''}<b>{role.replaceAll('_', ' ')}</b> {help}</span>)}</p>

    {edit ? <Dialog title="Add someone to the team" open={adding} onClose={() => setAdding(false)}>
      {d.others.length
        ? <form className="grid" onSubmit={(e) => { e.preventDefault(); void send('', formValues(e.currentTarget)); }}>
          <Choice name="person_id" label="Person" options={d.others.map((o) => [String(o.id), `${o.full_name} (${o.role.replaceAll('_', ' ')})`] as [string, string])} required />
          <Choice name="project_role" label="Role on this project" options={roleOptions} blank="(their usual role)" />
          <Field name="joined_on" label="Joined on" value={d.today} type="date" />
          <div><button>Add to team</button></div>
        </form>
        : <p className="muted">{d.everyone ? 'Everyone active at the studio is already on this team.' : 'Nobody at the studio yet.'}</p>}
      <p className="small">Someone missing? Add them on <Link to="/people">People</Link> first.</p>
    </Dialog> : null}
  </>;
}