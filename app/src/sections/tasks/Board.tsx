// A project's tasks: a board of what's waiting, ready, under way and finished (drag a card to move it), or a list
// with the next step on each row; adding a task (also from the project's "+ Add" menu: tasks#add); steps from a template.
import { useState, type DragEvent } from 'react';
import { Link, useLoaderData, useNavigate, useSearchParams, type LoaderFunctionArgs } from 'react-router';
import { COLUMNS, DROP_STATUS, STATUS_TEXT, column } from '../../../../web/lib/tasks-status.ts';
import { load, post } from '../../api.ts';
import { NextButton, TaskPill, TodoBar } from '../../moves.tsx';
import { ActResult, AddButton, Dialog, ErrorBox, Title, Toolbar, fmtDate, fmtTime, formAll, formValues, projectBase, useAddDialog, useCan, useProject, useAct, words } from '../../ui.tsx';
import { TASKS_CSS } from './css.ts';
import { useActHere } from './act.ts';
import { TaskFields, type Lists } from './TaskFields.tsx';

export type BoardTask = {
  task_no: number; name: string; status: string; trade: string | null; stage: string | null; owner: string | null;
  waiting_on: string | null; waiting_nos: string | null; ready_to_start: boolean; planned_start: string | null; planned_end: string | null;
  todos_total: number; todos_done: number; space_id: number | null; owner_person_id: number | null; room: string | null;
};
type TemplateSet = { code: string; name: string; description: string | null; retired_on: string | null; steps: number; used: boolean };
type Alert = { title: string; body: string | null; created_at: string; full_name: string };
type Data = { tasks: BoardTask[]; sets: TemplateSet[]; alerts: Alert[]; form: Lists | null };

export const boardLoader = ({ params, request }: LoaderFunctionArgs) => load<Data>(`/projects/${encodeURIComponent(params.code ?? '')}/tasks`, request);

type Act = ReturnType<typeof useActHere>;

export function Board() {
  const { tasks, sets, alerts, form } = useLoaderData<typeof boardLoader>();
  const p = useProject();
  const base = projectBase(p);
  const can = useCan();
  const act = useActHere();
  const [q] = useSearchParams();
  const view = q.get('view') === 'list' ? 'list' : 'board';
  // ?owner=none: only the open tasks nobody is assigned to (the Today page links here per project).
  const unassignedOnly = q.get('owner') === 'none';
  const unassigned = tasks.filter((t) => t.owner_person_id == null && !['done', 'verified', 'cancelled'].includes(t.status));
  const shown = unassignedOnly ? unassigned : tasks;
  const href = (v: string, only: boolean) => {
    const qs = new URLSearchParams({ ...(v === 'list' ? { view: 'list' } : {}), ...(only ? { owner: 'none' } : {}) }).toString();
    return `${base}/tasks${qs ? `?${qs}` : ''}`;
  };
  const mayAdd = can.edit('tasks-add');
  const [adding, setAdding] = useAddDialog();
  const counts = Object.fromEntries(COLUMNS.map(([k]) => [k, tasks.filter((t) => column(t) === k).length]));
  const add = mayAdd ? <AddButton label="Add a task" onClick={() => setAdding(true)} /> : null;

  return <>
    <Title>{`Tasks ${p.code}`}</Title>
    <h1>Tasks</h1>
    <style>{TASKS_CSS}</style>
    <ActResult act={act} />
    {tasks.length ? <>
      <Toolbar left={<><span className="mr-2 inline-flex rounded-md border border-line-strong bg-white p-0.5 align-middle">{(['board', 'list'] as const).map((v) =>
        <Link key={v} to={href(v, unassignedOnly)} preventScrollReset
          className={`${view === v ? 'bg-fg text-white' : 'text-muted hover:bg-fill'} rounded px-2.5 py-1 text-[13px] font-semibold capitalize hover:no-underline`}>{v}</Link>)}</span>
        {' '}<b className="text-fg">{tasks.length}</b> {tasks.length === 1 ? 'task' : 'tasks'} · <b className="text-fg">{counts.ready}</b> ready to start · <b className="text-fg">{counts.waiting}</b> waiting
        {unassigned.length || unassignedOnly ? <>{' · '}<Link to={href(view, !unassignedOnly)} preventScrollReset
          className={`rounded px-2 py-0.5 text-[13px] font-semibold hover:no-underline ${unassignedOnly ? 'bg-fg text-white' : 'border border-line-strong text-fg hover:bg-fill'}`}
          aria-pressed={unassignedOnly}>{unassignedOnly ? `Unassigned (${unassigned.length}) ✕` : `Unassigned (${unassigned.length})`}</Link></> : null}</>}>{add}</Toolbar>
      {unassignedOnly && !unassigned.length ? <p className="muted">All open tasks are assigned. <Link to={href(view, false)}>Show all tasks</Link></p>
        : view === 'board' ? <BoardView tasks={shown} base={base} act={act} /> : <ListView tasks={shown} base={base} act={act} />}
    </> : <Toolbar left="No tasks yet. Start from a template below, or add tasks one by one.">{add}</Toolbar>}
    {mayAdd && form ? <Dialog title="Add a task" open={adding} onClose={() => setAdding(false)}><AddTask tasks={tasks} form={form} base={base} /></Dialog> : null}
    <details className="box" open={!tasks.length}><summary>{tasks.length ? 'Add steps from a template' : 'Start from a template'}</summary>
      {sets.map((s) => <div className="card" key={s.code}><b>{s.name}</b> <span className="muted small">({s.steps} steps{s.retired_on ? `, replaced on ${fmtDate(s.retired_on)}` : ''})</span>
        {s.description ? <div className="small muted">{s.description}</div> : null}
        {s.used ? <p className="small" style={{ margin: '8px 0 0' }}>Already added to this project.</p>
          : mayAdd ? <form style={{ marginTop: 8 }} onSubmit={(e) => { e.preventDefault(); act.run(() => post(`${base}/tasks/from-template`, { set: s.code })); }}>
            <button disabled={act.busy}>Add these {s.steps} steps with their prerequisites</button> <span className="small muted">Task numbers continue after any existing tasks.</span>
            {tasks.length ? <div className="small" style={{ marginTop: 6, color: 'var(--warn)' }}>This project already has {tasks.length} {tasks.length === 1 ? 'task' : 'tasks'}. Adding these steps may create duplicates.</div> : null}</form>
          : null}</div>)}
    </details>
    {alerts.length ? <details className="box"><summary>Recent notifications ({alerts.length})</summary><table><tbody><tr><th>When</th><th>To</th><th>Notification</th></tr>
      {alerts.map((a, i) => <tr key={i}><td className="small">{fmtTime(a.created_at)}</td><td>{a.full_name}</td><td>{a.title}<div className="small muted">{a.body}</div></td></tr>)}</tbody></table></details> : null}
    <details className="box small"><summary>How this works</summary>
      <ul style={{ margin: 0, paddingLeft: 18 }}>
        <li>A task can't be confirmed, started or completed until all its prerequisites are finished.</li>
        <li>Done, Verified and Cancelled tasks count as finished.</li>
        <li>Once a dependent task has started, its finished prerequisite can't be reopened. Add a new task instead, such as a snag fix.</li>
        <li>Prerequisites can't form a loop.</li>
        <li>A task that has already started can't get a new unfinished prerequisite.</li>
        <li>When a task's last prerequisite is finished, its owner is notified that it can start. Without an owner, the project leads are notified.</li>
        <li>Task owners and people on a task must be on the project team.</li></ul></details>
  </>;
}

/**
 * Drag a card onto a column: posts the same status change as the "Move to" buttons, so the database's rules decide.
 * The card moves at once; a refused move puts it back where it was, with the reason on top.
 */
function BoardView({ tasks, base, act }: { tasks: BoardTask[]; base: string; act: Act }) {
  const can = useCan();
  const [drag, setDrag] = useState<{ no: number; from: string; waiting: boolean } | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [moving, setMoving] = useState<{ no: number; to: string } | null>(null);
  const colOf = (t: BoardTask) => (moving?.no === t.task_no ? moving.to : column(t));
  const cancelled = tasks.filter((t) => colOf(t) === 'cancelled');

  const drop = (k: string) => ({
    onDragOver: (e: DragEvent) => { if (drag) { e.preventDefault(); setOver(k); } },
    onDragLeave: (e: DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver((o) => (o === k ? null : o)); },
    onDrop: async (e: DragEvent) => {
      e.preventDefault();
      setOver(null);
      const d = drag;
      setDrag(null);
      if (!d || DROP_STATUS[k] === d.from) return;
      setMoving({ no: d.no, to: k });
      await act.run(() => post(`${base}/tasks/${d.no}/status`, { status: DROP_STATUS[k] }));
      setMoving(null);
    },
  });

  const card = (t: BoardTask) => {
    const movable = can.moveTask(t.owner_person_id);
    return <Link key={t.task_no} to={`${base}/tasks/${t.task_no}`} className={`tcard ${drag?.no === t.task_no ? 'dragging' : ''}`} draggable={movable ? true : undefined}
      onDragStart={(e) => {
        if (!movable) return;
        e.dataTransfer.setData('text/plain', String(t.task_no));
        e.dataTransfer.effectAllowed = 'move';
        setDrag({ no: t.task_no, from: DROP_STATUS[column(t)], waiting: !!t.waiting_on });
      }}
      onDragEnd={() => { setDrag(null); setOver(null); }}>
      <b>#{t.task_no}</b> {t.name}
      <div className="meta">{[t.trade, t.room, t.owner].filter(Boolean).join(' · ')}{t.status === 'verified' ? ' · Verified' : ''}</div>
      {t.waiting_nos ? <div className="wait">Depends on {t.waiting_nos}</div> : null}
      {t.todos_total ? <div className="mt-2"><TodoBar done={t.todos_done} total={t.todos_total} /></div> : null}</Link>;
  };

  return <div className={drag?.waiting ? 'drag-waiting' : ''}>
    <p className="small muted" style={{ margin: '0 0 8px' }}>{can.moveTask(null)
      ? 'Drag a card to another column to change its status, or click it to open the task.' : 'Drag your own tasks to another column to change their status. Click any card to open it.'}</p>
    <div className="board">{COLUMNS.map(([k, title]) => {
      const list = tasks.filter((t) => colOf(t) === k);
      return <div key={k} className={`col ${over === k ? 'over' : ''}`} data-started={['confirmed', 'in_progress', 'done'].includes(k) ? '' : undefined} {...drop(k)}>
        <h3>{title} ({list.length})</h3><div className="refuse">Can't move here until its prerequisites are finished</div>
        {list.map(card)}</div>;
    })}</div>
    <div className={`col cancel-zone ${over === 'cancelled' ? 'over' : ''}`} {...drop('cancelled')}>
      <h3>Cancelled ({cancelled.length}) <span className="muted" style={{ fontWeight: 400 }}>Drop a card here to cancel it. Drag it back to Ready to start to restore it.</span></h3>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>{cancelled.map(card)}</div></div>
  </div>;
}

function ListView({ tasks, base, act }: { tasks: BoardTask[]; base: string; act: Act }) {
  return <table><tbody><tr><th>#</th><th>Task</th><th>Stage</th><th>Trade</th><th>Owner</th><th>Planned</th><th>Status</th><th>Next step</th></tr>
    {tasks.map((t) => <tr key={t.task_no} className={t.status === 'cancelled' ? 'opacity-60' : ''}><td className="font-mono text-[13px] text-muted">#{t.task_no}</td>
      <td><Link to={`${base}/tasks/${t.task_no}`}>{t.name}</Link>{t.room ? <> <span className="small muted">({t.room})</span></> : null}</td>
      <td className="small">{t.stage ?? ''}</td><td className="small">{t.trade ?? ''}</td><td className="small">{t.owner ?? ''}</td>
      <td className="small whitespace-nowrap">{t.planned_start ? fmtDate(t.planned_start) : ''}{t.planned_end ? ` → ${fmtDate(t.planned_end)}` : ''}</td>
      <td><div className="flex flex-wrap items-center gap-1.5"><TaskPill t={t} /><TodoBar done={t.todos_done ?? 0} total={t.todos_total ?? 0} /></div></td>
      <td><NextButton base={base} t={t} act={act} /></td></tr>)}</tbody></table>;
}

/** The add form: the task's fields and the tasks it waits on. Adding opens the new task's page with the message. */
function AddTask({ tasks, form, base }: { tasks: BoardTask[]; form: Lists; base: string }) {
  const act = useAct();
  const navigate = useNavigate();
  const sorted = [...tasks].sort((a, b) => Number(a.status === 'cancelled') - Number(b.status === 'cancelled') || a.task_no - b.task_no);
  return <form className="grid" onSubmit={async (e) => {
    e.preventDefault();
    const f = e.currentTarget;
    const body = { ...formValues(f), waits_on: formAll(f, 'waits_on').map(Number) };
    const out = await act.run(() => post<{ ok: string; no: number }>(`${base}/tasks`, body), () => null);
    if (out) navigate(`${base}/tasks/${out.no}?ok=${encodeURIComponent(out.ok)}`);
  }}>
    {act.error ? <div style={{ gridColumn: '1/-1' }}><ErrorBox msg={act.error} /></div> : null}
    <TaskFields lists={form} f={{}} full={false} />
    {tasks.length ? <div style={{ gridColumn: '1/-1' }}><span className="small">Depends on <span className="muted">(select the tasks that must be finished first)</span></span>
      <div className="prereq-pick">{sorted.map((t) => <label key={t.task_no}>
        <input type="checkbox" name="waits_on" value={t.task_no} /> #{t.task_no} {t.name} <span className="muted">({words(STATUS_TEXT[t.status])})</span></label>)}</div></div> : null}
    <div><button disabled={act.busy}>{act.busy ? 'Adding…' : 'Add task'}</button></div>
  </form>;
}
