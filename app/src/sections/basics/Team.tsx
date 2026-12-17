// A project's team: who works on it, in what role, since when. People who leave keep their history
// (ported from web/team.ts). The owner and the project's leads change it; other roles only look.
import { useState } from 'react';
import { Link, useLoaderData, type LoaderFunctionArgs } from 'react-router';
import { load, post } from '../../api.ts';
import { ActResult, AddButton, Avatar, Choice, Dialog, Field, Title, Toolbar, fmtDate, formValues, projectBase, useAct, useAddDialog, useCan, useProject, words } from '../../ui.tsx';

type Member = {
  person_id: number; project_role: string; joined_on: string; left_on: string | null; full_name: string;
  email: string | null; phone: string | null; is_active: boolean; owns: number;
};
type Data = {
  current: Member[]; past: (Member & { removable: boolean })[]; everyone: number;
  others: { id: number; full_name: string; role: string }[]; roles: { role: string; help: string }[]; today: string;
};

/** What each role does, as the line under the team shows it (display only; falls back to the server's ROLE_HELP in
 * web/api/project-basics.ts for a role not listed here). */
const ROLE_TEXT: Record<string, string> = {
  principal: 'runs the studio and signs off',
  project_lead: 'runs a project day to day and is notified when an unassigned task is ready to start',
  designer: 'handles drawings, selections and the BOQ',
  site_supervisor: 'handles measurements, checks and vendors on site',
  accounts: 'handles payments and invoices',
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
  const roleOptions = d.roles.map(({ role }) => [role, words(role)] as [string, string]);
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
    <Toolbar left={`${d.current.length} member${d.current.length === 1 ? '' : 's'}`}>{edit ? <AddButton label="Add member" onClick={() => setAdding(true)} /> : null}</Toolbar>
    {!hasLead && d.current.length ? <div className="err">This team has no project lead. Notifications for unassigned tasks will not reach anyone.</div> : null}

    {d.current.length
      ? <div className="sheet divide-y divide-line">{d.current.map((m) => <div key={m.person_id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
        <div className="flex min-w-0 flex-1 items-center gap-3"><Avatar name={m.full_name} /><div className="min-w-0">
          <div className="truncate font-semibold">{m.full_name}{m.is_active ? null : <> <span className="tag">Inactive at the studio</span></>}</div>
          <div className="text-[13px] text-muted">{[m.email, m.phone].filter(Boolean).join(' · ') || 'No contact details'}</div></div></div>
        <span className={`pill ${m.project_role === 'project_lead' ? 'tone-info' : 'tone-plain'} nodot`}>{words(m.project_role)}</span>
        <span className="w-28 text-[13px] text-muted">Joined {fmtDate(m.joined_on)}</span><span className="w-20 text-[13px] text-muted">{m.owns} task{m.owns === 1 ? '' : 's'}</span>
        {edit ? <button type="button" className="light min-h-9 px-3 text-[13px]" disabled={act.busy} onClick={() => setChanging(m)} title="Change their role, or mark them as left">Change</button> : null}</div>)}</div>
      : <p className="muted">No team members yet.</p>}

    {edit ? <Dialog title={changing?.full_name ?? 'Change'} open={!!changing} onClose={() => setChanging(null)}>
      {changing ? <div key={changing.person_id} className="flex flex-col gap-5">
        <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); void send(`/${changing.person_id}/role`, formValues(e.currentTarget)); }}>
          <Choice name="project_role" label="Role on this project" options={roleOptions} value={changing.project_role} /><div><button>Save role</button></div></form>
        <form className="flex flex-wrap items-end gap-3 border-t border-line pt-4" onSubmit={(e) => { e.preventDefault(); void send(`/${changing.person_id}/leave`, formValues(e.currentTarget)); }}>
          <label className="w-48">Left the project on<input type="date" name="left_on" defaultValue={d.today} /></label>
          <button className="light">Mark as left</button><span className="text-[13px] text-muted">Their tasks keep their name.</span></form>
      </div> : null}
    </Dialog> : null}

    {d.past.length ? <>
      <h2>Former members ({d.past.length})</h2>
      <table><tbody><tr><th>Name</th><th>Role</th><th>Joined</th><th>Left</th><th>Tasks owned</th><th></th></tr>
        {d.past.map((m) => <tr key={m.person_id} className="muted"><td>{m.full_name}</td><td>{words(m.project_role)}</td><td>{fmtDate(m.joined_on)}</td><td>{fmtDate(m.left_on)}</td><td>{m.owns}</td>
          <td style={{ display: 'flex', gap: 6 }}>
            {edit ? <>
              <button type="button" className="btn light" disabled={act.busy} onClick={() => void send(`/${m.person_id}/rejoin`, {})}>Add back to team</button>
              {m.removable ? <button type="button" className="btn light" disabled={act.busy} title="For someone added by mistake. Only possible when they have no tasks on this project."
                onClick={() => { if (confirm(`Remove ${m.full_name} from this project? They will no longer be listed on its team.`)) void send(`/${m.person_id}/remove`, {}); }}>Remove from project</button> : null}
            </> : null}
          </td></tr>)}</tbody></table>
    </> : null}
    <details className="box small mt-4"><summary>How this works</summary>
      <ul>
        <li>Only members of this team can be assigned tasks on this project.</li>
        <li>When an unassigned task becomes ready to start, the team's current project leads are notified.</li>
        <li>Members who leave are marked as left with a date, not deleted, so their past tasks still show their name.</li>
      </ul>
    </details>
    <p className="small muted">{d.roles.map(({ role, help }, i) => <span key={role}>{i ? ' · ' : ''}<b>{words(role)}</b> {ROLE_TEXT[role] ?? help}</span>)}</p>

    {edit ? <Dialog title="Add team member" open={adding} onClose={() => setAdding(false)}>
      {d.others.length
        ? <form className="grid" onSubmit={(e) => { e.preventDefault(); void send('', formValues(e.currentTarget)); }}>
          <Choice name="person_id" label="Person" options={d.others.map((o) => [String(o.id), `${o.full_name} (${words(o.role)})`] as [string, string])} required />
          <Choice name="project_role" label="Role on this project" options={roleOptions} blank="Their studio role" />
          <Field name="joined_on" label="Joined on" value={d.today} type="date" />
          <div><button>Add to team</button></div>
        </form>
        : <p className="muted">{d.everyone ? 'All active studio members are already on this team.' : 'No people have been added to the studio yet.'}</p>}
      <p className="small">To add someone new, first add them on the <Link to="/people">People</Link> page.</p>
    </Dialog> : null}
  </>;
}