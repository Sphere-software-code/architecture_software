// One task: who it is assigned to, its to-dos, moving it, its details (and editing them), what it waits on and what waits
// on it, the people and vendors on it, its alerts and its history. The database enforces the order of work.
import { Fragment, useRef } from 'react';
import { Link, useLoaderData, type LoaderFunctionArgs } from 'react-router';
import { FINISHED, STATUSES, STATUS_TEXT, column } from '../../../../web/lib/tasks-status.ts';
import { load, post } from '../../api.ts';
import { TodoBar } from '../../moves.tsx';
import { ActResult, Choice, Icon, Title, fmtDate, fmtTime, formValues, projectBase, useCan, useProject, words } from '../../ui.tsx';
import { TASKS_CSS } from './css.ts';
import { useActHere } from './act.ts';
import { TaskFields, type Lists, type Member } from './TaskFields.tsx';
import { TodoRow, type Todo } from './Todo.tsx';
import { ApprovalPill } from '../approvals/Approvals.tsx';

type Task = {
  task_no: number; name: string; status: string; stage_id: number | null; trade_id: number | null; space_id: number | null; owner_person_id: number | null;
  planned_start: string | null; planned_end: string | null; actual_start: string | null; actual_end: string | null; description: string | null; notes: string | null;
  trade: string | null; stage: string | null; owner: string | null; waiting_on: string | null; ready_to_start: boolean; todos_total: number; todos_done: number; room: string | null;
};
type Other = { task_no: number; name: string; status: string };
type Person = { id: number; role: string; who: string; is_vendor: boolean };
type Vendor = { id: number; name: string; city: string | null; fits: boolean; does: string };
type Data = {
  task: Task; todos: Todo[]; prereqs: Other[]; dependents: Other[]; others: Other[]; people: Person[]; team: Member[];
  alerts: { title: string; body: string | null; created_at: string; full_name: string }[];
  history: { occurred_at: string; what: string; full_name: string | null }[];
  vendors: Vendor[]; form: Omit<Lists, 'team'> | null;
  problems: { id: number; description: string; severity: string; status: string; room: string | null; site_visit_id: number; visit_date: string }[];
  approvals: { rows: { id: number; title: string; status: string; requested_at: string; decided_at: string | null; decision_note: string | null; approver: string }[];
    why: string | null; signoff: boolean };
  near: { prev: { no: number; name: string } | null; next: { no: number; name: string } | null };
};

export const taskLoader = ({ params, request }: LoaderFunctionArgs) =>
  load<Data>(`/projects/${encodeURIComponent(params.code ?? '')}/tasks/${encodeURIComponent(params.no ?? '')}`, request);

type Act = ReturnType<typeof useActHere>;
const ROLES: [string, string][] = [['doer', 'Responsible'], ['checker', 'Reviewer'], ['approver', 'Approver']];
const roleText = (r: string) => ROLES.find(([k]) => k === r)?.[1] ?? words(r);
/** A status as shown: "In progress" (the stored value stays in_progress). */
const statusText = (s: string) => words(STATUS_TEXT[s] ?? s);
/** What each status means, for the legend under "Move to" and the buttons' hover text. */
const STATUS_MEANS: Record<string, string> = {
  planned: 'not started', confirmed: 'agreed and scheduled (counts as started)', in_progress: 'under way', done: 'finished',
  verified: 'finished and checked', cancelled: 'not going ahead (counts as finished for dependent tasks)',
};

/** The status as a small pill beside the title: waiting and ready to start are planned tasks split by their prerequisites. */
function StatusPill({ t }: { t: Task }) {
  const k = column(t);
  return <span className={`st ${k === 'waiting' || k === 'ready' ? k : t.status}`}>{k === 'waiting' ? 'Waiting' : k === 'ready' ? 'Ready to start' : statusText(t.status)}</span>;
}

export function TaskPage() {
  const d = useLoaderData<typeof taskLoader>();
  const t = d.task;
  const p = useProject();
  const base = projectBase(p);
  const url = `${base}/tasks/${t.task_no}`;
  const can = useCan();
  const act = useActHere();
  // As on the old page, only those who change tasks (the owner and project leads) get the editing forms.
  const manageTasks = can.edit('tasks-add');
  const manageVendors = can.edit('vendors');
  const mayMove = can.moveTask(t.owner_person_id);
  const unfinished = d.prereqs.filter((x) => !FINISHED.includes(x.status));
  const send = (path: string, body: Record<string, unknown> = {}) => act.run(() => post(`${url}${path}`, body));
  const editRef = useRef<HTMLDetailsElement>(null);
  const statusCells = (x: Other) => <><td>#{x.task_no}</td><td><Link to={`${base}/tasks/${x.task_no}`}>{x.name}</Link></td><td>{statusText(x.status)}</td></>;

  return <>
    <Title>{`#${t.task_no} ${t.name}`}</Title>
    <style>{TASKS_CSS}</style>
    <TaskNav base={base} near={d.near} finished={['done', 'verified'].includes(t.status)} />
    <h1>#{t.task_no} {t.name} <StatusPill t={t} /></h1>
    <ActResult act={act} />
    {manageTasks && !FINISHED.includes(t.status) ? <GiveTo t={t} team={d.team} url={url} act={act} /> : null}
    <Todos t={t} todos={d.todos} team={d.team} url={url} act={act} base={base} waitingOn={unfinished} />
    {d.problems.length ? <FixesProblems base={base} problems={d.problems} /> : null}
    {d.approvals.signoff || d.approvals.rows.length ? <TaskApprovals base={base} no={t.task_no} a={d.approvals} /> : null}
    {mayMove ? null : <p className="small muted">Only the task owner or a project lead can change this task's status.</p>}
    {mayMove ? <div className="card"><b>Move to</b>
      {unfinished.length ? <p className="small" style={{ margin: '4px 0 8px', color: 'var(--warn)' }}>This task depends on {unfinished.map((x) => `#${x.task_no}`).join(', ')}, which {unfinished.length > 1 ? 'are' : 'is'} not finished. It can't move to Confirmed, In progress, Done or Verified until {unfinished.length > 1 ? 'those tasks are' : 'that task is'} done or cancelled.</p> : null}
      <div className="moves" style={{ marginTop: 6 }}>{STATUSES.filter((s) => s !== t.status).map((s) =>
        <form key={s} onSubmit={(e) => { e.preventDefault(); send('/status', { status: s }); }}><button className="btn light" title={words(STATUS_MEANS[s])} disabled={act.busy}>{statusText(s)}</button></form>)}</div>
      <p className="small muted" style={{ margin: '8px 0 0' }}>{STATUSES.map((s, i) => <Fragment key={s}>{i ? ' · ' : ''}<b>{statusText(s)}</b>: {STATUS_MEANS[s]}</Fragment>)}</p></div> : null}

    <div className="card"><dl>
      <dt>Stage</dt><dd>{t.stage ?? '—'}</dd><dt>Trade</dt><dd>{t.trade ?? '—'}</dd><dt>Room</dt><dd>{t.room ?? '—'}</dd>
      {t.room ? null : <><dt>Applies to</dt><dd><span className="muted">Whole project</span></dd></>}
      <dt>Owner</dt><dd>{t.owner ?? <span className="muted">Unassigned (project leads are notified)</span>}</dd>
      <dt>Planned</dt><dd>{t.planned_start ? fmtDate(t.planned_start) : '—'}{t.planned_end ? ` → ${fmtDate(t.planned_end)}` : ''}</dd>
      <dt>Actual</dt><dd>{t.actual_start ? fmtDate(t.actual_start) : '—'}{t.actual_end ? ` → ${fmtDate(t.actual_end)}` : ''}</dd>
      <dt>Description</dt><dd>{t.description ?? '—'}</dd><dt>Notes</dt><dd>{t.notes ?? '—'}</dd></dl>
      {manageTasks && d.form ? <details ref={editRef} style={{ marginTop: 10 }}><summary className="small">Edit task</summary>
        <form key={JSON.stringify(t)} className="grid" style={{ marginTop: 10 }} onSubmit={async (e) => {
          e.preventDefault();
          const out = await act.run(() => post(`${url}/edit`, formValues(e.currentTarget)));
          if (out && editRef.current) editRef.current.open = false;
        }}><TaskFields lists={{ ...d.form, team: d.team }} f={t} full /><div><button disabled={act.busy}>Save changes</button></div></form></details> : null}
    </div>

    <h2>Depends on ({d.prereqs.length})</h2>
    {d.prereqs.length ? <table><tbody><tr><th>#</th><th>Task</th><th>Status</th><th></th></tr>{d.prereqs.map((x) => <tr key={x.task_no}>{statusCells(x)}
      <td>{manageTasks ? <form onSubmit={(e) => { e.preventDefault(); send(`/prereq/${x.task_no}/remove`); }}><button className="btn light">Remove</button></form> : null}</td></tr>)}</tbody></table>
      : <p className="muted">No prerequisites. This task can start at any time.</p>}
    {d.others.length && manageTasks ? <form style={{ display: 'flex', gap: 8, marginTop: 10, maxWidth: 560 }} onSubmit={(e) => { e.preventDefault(); send('/prereq', formValues(e.currentTarget)); }}>
      <select name="prereq">{d.others.map((x) => <option key={x.task_no} value={x.task_no}>#{x.task_no} {x.name} ({statusText(x.status)})</option>)}</select>
      <button className="btn light" disabled={act.busy}>Add as prerequisite</button></form> : null}

    <h2>Required by ({d.dependents.length})</h2>
    {d.dependents.length ? <table><tbody><tr><th>#</th><th>Task</th><th>Status</th></tr>{d.dependents.map((x) => <tr key={x.task_no}>{statusCells(x)}</tr>)}</tbody></table>
      : <p className="muted">No tasks depend on this one.</p>}

    <h2>People on this task ({d.people.length})</h2>
    {d.people.length ? <table><tbody><tr><th>Role</th><th>Name</th><th></th></tr>{d.people.map((x) => <tr key={x.id}><td>{roleText(x.role)}</td>
      <td>{x.who}{x.is_vendor ? <> <span className="tag">Vendor</span></> : null}</td>
      {/* A vendor comes off through the vendors' address (accounts may do that too), a person through the task's. */}
      <td>{(x.is_vendor ? manageVendors : manageTasks) ? <form onSubmit={(e) => { e.preventDefault(); send(`/${x.is_vendor ? 'vendors' : 'people'}/${x.id}/remove`); }}>
        <button className="btn light">Remove</button></form> : null}</td></tr>)}</tbody></table>
      : <p className="muted">No one added yet.</p>}
    {d.team.length ? (manageTasks ? <form style={{ display: 'flex', gap: 8, marginTop: 10, maxWidth: 560 }} onSubmit={(e) => { e.preventDefault(); send('/people', formValues(e.currentTarget)); }}>
      <select name="person_id">{d.team.map((m) => <option key={m.id} value={m.id}>{m.full_name} ({words(m.project_role)})</option>)}</select>
      <select name="role">{ROLES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
      <button className="btn light" disabled={act.busy}>Add</button></form> : null)
      : <p className="small">Add people to the <Link to={`${base}/team`}>team</Link> first.</p>}
    {manageVendors ? <form style={{ display: 'flex', gap: 8, marginTop: 10, maxWidth: 640 }} onSubmit={(e) => { e.preventDefault(); send('/vendors', formValues(e.currentTarget)); }}>
      <select name="vendor_id"><VendorOptions vendors={d.vendors} tradeId={t.trade_id} /></select>
      <select name="role" style={{ width: 150 }}>{ROLES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
      <button className="btn light" disabled={act.busy}>Add vendor</button></form> : null}
    <p className="small muted">{t.trade ? `Vendors set up for ${t.trade} are listed first.` : 'This task has no trade, so any vendor can be added.'} <Link to="/vendors">All vendors</Link></p>

    <h2>Notifications ({d.alerts.length})</h2>
    {d.alerts.length ? <table><tbody><tr><th>When</th><th>To</th><th>Notification</th></tr>{d.alerts.map((a, i) => <tr key={i}><td className="small">{fmtTime(a.created_at)}</td><td>{a.full_name}</td>
      <td>{a.title}<div className="small muted">{a.body}</div></td></tr>)}</tbody></table>
      : <p className="muted">No notifications yet. One is sent when this task's last prerequisite is finished.</p>}

    <h2>History</h2>
    <table><tbody><tr><th>When</th><th>Change</th><th>By</th></tr>{d.history.map((h, i) => <tr key={i}><td className="small">{fmtTime(h.occurred_at)}</td>
      <td>{h.what}</td><td className="small muted">{h.full_name ?? '—'}</td></tr>)}</tbody></table>
  </>;
}

/** Vendor choices: those set up for the task's trade first, the rest after (the database will refuse them). */
function VendorOptions({ vendors, tradeId }: { vendors: Vendor[]; tradeId: number | null }) {
  if (!vendors.length) return <option value="">No vendors yet</option>;
  const opt = (v: Vendor) => <option key={v.id} value={v.id}>{v.name}{v.city ? ` (${v.city})` : ''}{v.fits && tradeId && v.does ? ` · ${words(v.does)}` : ''}</option>;
  if (tradeId == null) return <optgroup label="Any vendor (this task has no trade)">{vendors.map(opt)}</optgroup>;
  const fits = vendors.filter((v) => v.fits);
  const rest = vendors.filter((v) => !v.fits);
  return <>{fits.length ? <optgroup label="Set up for this trade">{fits.map(opt)}</optgroup> : null}
    {rest.length ? <optgroup label="Not set up for this trade (can't be added)">{rest.map(opt)}</optgroup> : null}</>;
}

/** "Assigned to": one button per team member; the owner and project leads only. The person gets an alert. */
function GiveTo({ t, team, url, act }: { t: Task; team: Member[]; url: string; act: Act }) {
  return <div className="mb-4 flex flex-wrap items-center gap-1.5 text-[14px]"><span className="mr-1 text-muted">Assigned to</span>
    {team.map((m) => {
      const on = m.id === t.owner_person_id;
      return <form key={m.id} className="m-0" onSubmit={(e) => { e.preventDefault(); if (!act.busy) act.run(() => post(`${url}/owner`, { person_id: on ? '' : m.id })); }}>
        <button className={`give ${on ? 'on' : ''}`} title={on ? `Unassign ${m.full_name}` : `Assign to ${m.full_name}`} aria-pressed={on}>{m.full_name}</button></form>;
    })}
    {team.length ? null : <span className="text-muted">No team members yet. Add people on the Team tab.</span>}</div>;
}

/** The task's approvals (migration 014): a sign-off step, or a task with an approval asked, is completed only once its
 * newest approval is approved. */
function TaskApprovals({ base, no, a }: { base: string; no: number; a: Data['approvals'] }) {
  const can = useCan();
  const open = can.access.tabs.includes('approvals');
  // The newest answer that counts (withdrawn ones don't) says what to do next: answer the waiting one, or ask (again).
  const latest = a.rows.find((r) => r.status !== 'withdrawn');
  const next: [string, string] | null = !can.edit('approvals') || latest?.status === 'approved' ? null
    : latest?.status === 'pending' ? [`${base}/approvals#a${latest.id}`, 'Record the answer']
    : [`${base}/approvals?for=task:${no}#add`, latest ? 'Ask again' : 'Ask for approval'];
  return <div className="card"><div className="label-mono">{a.signoff ? 'Client sign-off' : 'Approval'} · {a.why ? 'Not approved yet' : 'Approved'}</div>
    {a.rows.length ? <table className="mt-2"><tbody><tr><th>Approval</th><th>Approver</th><th>Answer</th><th>When</th><th>Note</th></tr>
      {a.rows.map((r) => <tr key={r.id}><td>{open ? <Link to={`${base}/approvals#a${r.id}`}>{r.title}</Link> : r.title}</td><td>{r.approver}</td>
        <td><ApprovalPill status={r.status} /></td><td className="whitespace-nowrap">{fmtTime(r.decided_at ?? r.requested_at)}</td><td>{r.decision_note ?? ''}</td></tr>)}</tbody></table> : null}
    <p className="mt-2 mb-0 text-[13px] text-muted">{a.why ? <>This task can't be completed yet: {a.why}. Its last to-do can still be ticked; the task completes when the approval is approved. </> : null}
      {next ? <Link to={next[0]}>{next[1]}</Link> : open ? <Link to={`${base}/approvals`}>View approvals</Link> : null}</p></div>;
}

/** The task's checklist: tick boxes, who each to-do is for, and (for those who manage tasks) adding and removing. */
/** The problems linked to this task (migration 010): it can't be marked done while any is open. */
function FixesProblems({ base, problems }: { base: string; problems: Data['problems'] }) {
  const open = problems.filter((o) => o.status === 'open' || o.status === 'in_progress').length;
  return <div className="card"><div className="label-mono">Problems this task fixes · {open ? `${open} still open` : 'All closed'}</div>
    <table className="mt-2"><tbody><tr><th>Problem</th><th>Room</th><th>Severity</th><th>Found</th><th>Status</th></tr>
      {problems.map((o) => <tr key={o.id}><td>{o.description}</td><td>{o.room ?? '—'}</td><td>{words(o.severity)}</td>
        <td><Link to={`${base}/visits/${o.site_visit_id}`}>{fmtDate(o.visit_date)}</Link></td><td>{o.status === 'wont_fix' ? 'Won\'t fix' : words(o.status)}</td></tr>)}</tbody></table>
    <p className="mt-2 mb-0 text-[13px] text-muted">{open ? 'This task can\'t be marked Done until these problems are resolved or marked Won\'t fix. ' : ''}Update them on <Link to={`${base}/problems`}>Problems</Link>.</p></div>;
}

/**
 * The task's to-dos. While a prerequisite is unfinished (`waitingOn`) the first tick would start the task and the
 * order of work refuses that, so the to-dos say what they wait on instead of offering ticks that fail.
 */
function Todos({ t, todos, team, url, act, base, waitingOn }: {
  t: Task; todos: Todo[]; team: Member[]; url: string; act: Act; base: string; waitingOn: Other[];
}) {
  const can = useCan();
  const done = todos.filter((x) => x.done_at).length;
  const locked = ['verified', 'cancelled'].includes(t.status);
  const manage = can.edit('tasks-add') && !locked;
  const blockers = locked || done === todos.length ? [] : waitingOn;
  const waiting = blockers.length ? blockers.map((x) => `#${x.task_no} ${x.name}`).join(', ') : null;
  return <section className="sheet mb-5 p-4">
    <div className="flex flex-wrap items-center justify-between gap-3"><div className="label-mono">To-dos{todos.length ? ` · ${done} of ${todos.length} done` : ''}</div>
      {todos.length ? <TodoBar done={done} total={todos.length} className="w-40" /> : null}</div>
    {waiting ? <p className="mt-2 mb-0 text-[13px]" style={{ color: 'var(--warn)' }}>Waiting on {blockers.map((x, i) =>
      <Fragment key={x.task_no}>{i ? ', ' : ''}<Link to={`${base}/tasks/${x.task_no}`}>#{x.task_no} {x.name}</Link></Fragment>)}.
      {' '}These to-dos can be ticked once {blockers.length > 1 ? 'those tasks are' : 'it is'} done or cancelled.
      {todos.some((x) => x.need && !x.done_at) ? ' Drawings and site visits you save in the meantime can be used to tick them then.' : ''}</p> : null}
    {todos.length ? <ul className="todos">{todos.map((x) =>
      <TodoRow key={x.id} x={x} owner={t.owner} ownerId={t.owner_person_id} url={url} act={act} locked={locked} manage={manage} waiting={waiting} />)}</ul>
      : <p className="mt-2 mb-0 text-muted">No to-dos yet.{manage ? ' Add them below. Ticking the first to-do starts the task and ticking the last one completes it.' : ''}</p>}
    {manage ? <form className="mt-3 grid gap-3 border-t border-line pt-3 md:grid-cols-[1fr_220px_auto] md:items-end" onSubmit={async (e) => {
      e.preventDefault();
      const f = e.currentTarget;
      if (await act.run(() => post(`${url}/todos`, formValues(f)))) f.reset();
    }}>
      <label>New to-dos <span className="font-normal text-muted">(one per line)</span>
        <textarea name="text" rows={2} maxLength={3000} placeholder={'Measure every room\nPhotograph each wall'} required /></label>
      <Choice name="person_id" label="Assign to" options={team.map((m) => [String(m.id), m.full_name] as [string, string])} blank={t.owner ? `${t.owner} (task owner)` : 'Task owner'} />
      <div><button disabled={act.busy}>Add</button></div></form> : null}
    {todos.length && !locked ? <p className="mt-3 mb-0 text-[13px] text-muted">Ticking the first to-do starts the task and ticking the last one completes it. Unticking moves it back to In progress.</p> : null}
  </section>;
}

/** Back to the list, and on to the task before or after by number; once this one is finished, the next stands out. */
function TaskNav({ base, near, finished }: { base: string; near: { prev: { no: number; name: string } | null; next: { no: number; name: string } | null }; finished: boolean }) {
  const { prev, next } = near;
  return <nav className="mb-3 flex flex-wrap items-center gap-2" aria-label="Tasks">
    <Link className="btn light min-h-9 px-3 text-[14px]" to={`${base}/tasks`}><Icon name="chevron" size={16} className="rotate-180" />All tasks</Link><span className="flex-1" />
    {prev ? <Link className="btn light min-h-9 px-3 text-[14px]" to={`${base}/tasks/${prev.no}`} title={`#${prev.no} ${prev.name}`} aria-label={`Previous task: #${prev.no} ${prev.name}`}>
      <Icon name="chevron" size={16} className="rotate-180" />#{prev.no}</Link> : null}
    {next ? <Link className={`btn ${finished ? '' : 'light'} min-h-9 min-w-0 px-3 text-[14px]`} to={`${base}/tasks/${next.no}`} title={`#${next.no} ${next.name}`} aria-label={`Next task: #${next.no} ${next.name}`}>
      {finished ? 'Next: ' : ''}#{next.no}<span className="max-w-[18rem] truncate max-sm:hidden">{next.name}</span><Icon name="chevron" size={16} /></Link> : null}
  </nav>;
}
