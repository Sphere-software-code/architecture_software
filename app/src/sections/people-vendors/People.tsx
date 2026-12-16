// The studio's people: everyone who can be put on a project team. Nobody is deleted: they are marked inactive.
// The owner adds and edits; project leads and accounts look; the server keeps designers and site supervisors out.
import { Link, useLoaderData, useNavigate, useSearchParams, type LoaderFunctionArgs, type ShouldRevalidateFunctionArgs } from 'react-router';
import { load, post } from '../../api.ts';
import { AddButton, Choice, Dialog, ErrorBox, Field, Flash, TextArea, Title, formValues, initials, useAct, useAddDialog, useCan, words } from '../../ui.tsx';

/** What each role does, worded to follow the role's name ("Designer handles drawings…"). */
export const ROLE_HELP: Record<string, string> = {
  principal: 'runs the studio and signs off',
  project_lead: 'runs a project day to day and is notified when an unassigned task is ready to start',
  designer: 'handles drawings, selections and the BOQ',
  site_supervisor: 'handles measurements, checks and vendors on site',
  accounts: 'handles payments and invoices',
};
const ROLE_COLOR: Record<string, string> = {
  principal: 'bg-violet-50 text-violet-700', project_lead: 'bg-accent-soft text-accent', designer: 'bg-sky-50 text-sky-700',
  site_supervisor: 'bg-wait-soft text-wait', accounts: 'bg-fill text-muted',
};
const AVATAR: Record<string, string> = {
  principal: 'bg-violet-100 text-violet-800', project_lead: 'bg-accent-soft text-accent', designer: 'bg-sky-100 text-sky-800',
  site_supervisor: 'bg-amber-100 text-amber-900', accounts: 'bg-fill text-fg',
};

type Person = { id: number; full_name: string; role: string; email: string | null; phone: string | null; notes: string | null; is_active: boolean };
type ListData = { people: (Person & { projects: string[]; open_tasks: number })[]; roles: string[] };
type OneData = { person: Person; roles: string[] };

export const peopleLoader = ({ request }: LoaderFunctionArgs) => load<ListData>('/people', request);
/** The role filter only changes the URL: no need to ask the server again. */
export const peopleRevalidate = ({ currentUrl, nextUrl, formMethod, defaultShouldRevalidate }: ShouldRevalidateFunctionArgs) =>
  formMethod || currentUrl.pathname !== nextUrl.pathname ? defaultShouldRevalidate : false;
export const personLoader = ({ params, request }: LoaderFunctionArgs) => load<OneData>(`/people/${params.id}`, request);

/** The add and edit form. */
function PersonForm({ f, roles, action, submit, withActive, done }: {
  f: Partial<Person>; roles: string[]; action: string; submit: string; withActive?: boolean; done: (ok: string) => void;
}) {
  const act = useAct();
  return <form className="grid card" onSubmit={async (e) => {
    e.preventDefault();
    const out = await act.run(() => post<{ ok: string }>(action, formValues(e.currentTarget)));
    if (out) done(out.ok);
  }}>
    <ErrorBox msg={act.error} />
    <Field name="full_name" label="Full name" value={f.full_name} required />
    <Choice name="role" label="Default role" options={roles.map((r) => [r, ROLE_HELP[r] ? `${words(r)} — ${ROLE_HELP[r]}` : words(r)] as [string, string])} value={f.role ?? 'designer'} />
    <Field name="email" label="Email" value={f.email} type="email" />
    <Field name="phone" label="Phone" value={f.phone} />
    {withActive ? <Choice name="is_active" label="Status" options={[['true', 'Active'], ['false', 'Inactive']]} value={f.is_active === false ? 'false' : 'true'} /> : null}
    <TextArea name="notes" label="Notes" value={f.notes} />
    <div><button disabled={act.busy}>{submit}</button></div>
  </form>;
}

export function People() {
  const { people: all, roles } = useLoaderData<typeof peopleLoader>();
  const can = useCan();
  const edit = can.access.people === 'edit';
  const navigate = useNavigate();
  const [q] = useSearchParams();
  const [adding, setAdding] = useAddDialog(edit && !all.length);
  const only = roles.includes(q.get('role') ?? '') ? q.get('role')! : '';
  const rows = only ? all.filter((r) => r.role === only) : all;
  const filter = (role: string, label: string, count: number) => <Link key={role || 'all'} to={`/people${role ? `?role=${role}` : ''}`}
    className={`${role === only ? 'border-fg bg-fg text-white' : 'border-line bg-white text-fg hover:border-fg'} rounded-full border px-3 py-1 text-[13px] font-medium hover:no-underline`}>
    {label} <span className="opacity-60">{count}</span></Link>;
  const add = edit ? <AddButton label="Add a person" onClick={() => setAdding(true)} /> : null;

  return <>
    <Title>People</Title>
    <div className="head"><div><h1>People</h1><p className="mt-0.5 mb-0 text-[13px] text-muted">Everyone at the studio who can be added to a project team</p></div>{add}</div>
    <Flash />
    {all.length ? <>
      <div className="mb-3 flex flex-wrap gap-1.5">{filter('', 'All', all.length)}
        {roles.filter((r) => all.some((x) => x.role === r)).map((r) => filter(r, words(r), all.filter((x) => x.role === r).length))}</div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">{rows.map((r) => <div key={r.id} className={`${r.is_active ? '' : 'opacity-60'} flex flex-col rounded-xl border border-line bg-white p-4 shadow-xs`}>
        <div className="flex items-start gap-3"><span className={`${AVATAR[r.role] ?? 'bg-fill'} grid size-11 shrink-0 place-items-center rounded-full text-sm font-bold`}>{initials(r.full_name)}</span>
          <div className="min-w-0 flex-1"><div className="truncate text-[15px] font-semibold">{r.full_name}</div>
            <div className="mt-1 flex flex-wrap gap-1"><span className={`${ROLE_COLOR[r.role] ?? 'bg-fill'} rounded-full px-2 py-0.5 text-[11px] font-semibold`}>{words(r.role)}</span>
              {r.is_active ? null : <span className="tag">Inactive</span>}</div></div>
          <Link className="btn light min-h-8 px-2.5 py-1 text-xs" to={`/people/${r.id}`}>Edit</Link></div>
        <div className="mt-3 space-y-0.5 text-[13px] text-muted">{r.email ? <div className="truncate"><a href={`mailto:${r.email}`} className="text-fg">{r.email}</a></div> : null}
          {r.phone ? <div>{r.phone}</div> : null}{!r.email && !r.phone ? <div className="text-muted">No contact details</div> : null}</div>
        <div className="mt-auto flex flex-wrap items-center gap-1.5 border-t border-line pt-3 text-xs text-muted" style={{ marginTop: 12 }}>
          {r.projects.length ? r.projects.map((code) => <Link key={code} to={`/projects/${encodeURIComponent(code)}`} className="code hover:no-underline">{code}</Link>) : <span>Not on any project</span>}
          {r.open_tasks ? <span className="ml-auto">{r.open_tasks} open task{r.open_tasks === 1 ? '' : 's'}</span> : null}</div>
      </div>)}</div>
    </> : <div className="rounded-xl border border-dashed border-line-strong bg-white p-10 text-center"><p className="font-semibold">No people yet</p>
      <p className="text-muted">Add the studio's people, then add them to project teams.</p>{add}</div>}
    <p className="mt-4 text-xs text-muted">{roles.map((r, i) => <span key={r}>{i ? ' · ' : ''}<b>{words(r)}</b> {ROLE_HELP[r] ?? ''}</span>)}</p>
    {edit ? <Dialog title="Add a person" open={adding} onClose={() => setAdding(false)}>
      <PersonForm f={{}} roles={roles} action="/people" submit="Add person" done={(ok) => { setAdding(false); navigate(`/people?ok=${encodeURIComponent(ok)}`); }} />
    </Dialog> : null}
  </>;
}

export function PersonPage() {
  const { person: p, roles } = useLoaderData<typeof personLoader>();
  const can = useCan();
  const navigate = useNavigate();
  return <>
    <Title>{p.full_name}</Title>
    <p className="small"><Link to="/people">People</Link> /</p><h1>{p.full_name}</h1>
    {can.access.people === 'edit'
      ? <PersonForm key={p.id} f={p} roles={roles} action={`/people/${p.id}`} submit="Save changes" withActive done={(ok) => navigate(`/people?ok=${encodeURIComponent(ok)}`)} />
      : null}
  </>;
}
