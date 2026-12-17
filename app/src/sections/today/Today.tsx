// Today: the first screen after signing in. Everyone sees their own tasks (ticking them and their to-dos off), their
// notifications and their projects; the rest depends on the role: unassigned tasks grouped by project and what can
// start (owner, project lead), open problems (site supervisor), drawings awaiting issue (designer), tasks without a
// vendor (accounts). The number on Today in the menu (/api/me) counts the same tasks as "Your tasks" and reloads after each change.
import type { ReactNode } from 'react';
import { Link, useLoaderData, type LoaderFunctionArgs } from 'react-router';
import { load, post } from '../../api.ts';
import { NextButton, TaskPill, TodoBar, daysLate } from '../../moves.tsx';
import { ActResult, Flash, Icon, Label, Segments, StageLine, Title, fmtDate, fmtTime, formValues, useMe, words } from '../../ui.tsx';
import { useActHere } from '../tasks/act.ts';
import { TickBox, TodoDataButtons, TodoTick, type Todo } from '../tasks/Todo.tsx';

type BoardRow = {
  task_id: number; task_no: number; name: string; status: string; trade: string | null; owner: string | null; waiting_on: string | null;
  ready_to_start: boolean; planned_end: string | null; todos_total: number; todos_done: number; owner_person_id: number | null; code: string; project: string;
};
type Member = { id: number; full_name: string; project_role: string };
type Data = {
  todos: (Todo & { task_id: number })[];
  mine: (BoardRow & { i_own: boolean })[];
  doneToday: BoardRow[];
  alerts: { id: number; title: string; body: string | null; created_at: string; read_at: string | null; code: string; task_no: number | null; approval_id: number | null }[];
  projects: {
    code: string; name: string; stage_marks: string; stage_now: string | null; stage_now_no: number | null; stages_done: number; stages_total: number;
    ready_tasks: number; open_problems: number; late: number;
  }[];
  giveOut: { total: number; projects: { code: string; name: string; total: number; ready: number; rows: BoardRow[]; team: Member[] }[] } | null;
  role: { kind: 'ready'; rows: BoardRow[] } | { kind: 'problems'; rows: { id: number; severity: string; description: string; room: string | null; code: string; project: string }[] }
    | { kind: 'drawings'; rows: { id: number; number: string; title: string; code: string; project: string; latest: string | null; gfc: string | null }[] }
    | { kind: 'vendors'; rows: { code: string; project: string; n: number }[] } | null;
};

export const todayLoader = ({ request }: LoaderFunctionArgs) => load<Data>('/today', request);

type Act = ReturnType<typeof useActHere>;
const base = (code: string) => `/projects/${encodeURIComponent(code)}`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const SEV_TONE: Record<string, string> = { critical: 'tone-late', high: 'tone-late', medium: 'tone-wait', low: 'tone-plain' };
/** The footer's line on what each role has access to, addressed to the reader (display only; web/shared.ts ACCESS[role].sees
 * says the same about "they" and is the fallback for a role not listed here). */
const ACCESS_TEXT: Record<string, string> = {
  principal: 'You have access to every project and section, all tasks, the people list and the vendor list.',
  project_lead: 'You have full access to the projects you are on, including the team, stages, site records, tasks, vendors and drawings. You add and assign their tasks.',
  designer: 'You have access to the projects you are on. You add and revise drawings, record site visits and move your own tasks.',
  site_supervisor: 'You have access to the projects you are on. You record site visits, rooms, measurements and problems, move your own tasks and see the drawings issued for site.',
  accounts: 'You can view every project. You manage the vendor list, assign vendors to tasks and move your own tasks.',
};

/** A white sheet of rows, or a quiet line when there is nothing. */
const Rows = ({ items, empty }: { items: ReactNode[]; empty: string }) => (items.length
  ? <div className="sheet divide-y divide-line">{items}</div>
  : <div className="sheet px-4 py-3.5 text-[14px] text-muted">{empty}</div>);

export function Today() {
  const d = useLoaderData<typeof todayLoader>();
  const { me, access: a } = useMe();
  const act = useActHere();
  const hour = Number(new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', hour12: false }).format(new Date()));
  const greet = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const day = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short' }).format(new Date());
  const first = me.full_name.split(/\s+/)[0];

  return <>
    <Title>Today</Title>
    <h1 className="mb-1">Today</h1>
    <p className="text-[14px] text-muted">{greet}, {first} · {day}<span className="max-sm:hidden"> · {a.label}</span></p>
    <Flash />
    <ActResult act={act} />
    <div className="mt-6 grid grid-cols-1 gap-x-8 gap-y-7 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="flex min-w-0 flex-col gap-7">
        <section><Label text="My tasks" n={d.mine.length} /><MyTasks d={d} act={act} /></section>
        {d.giveOut ? <GiveOut g={d.giveOut} act={act} /> : null}
        {d.role ? <section><RoleBlock role={d.role} act={act} /></section> : null}
      </div>
      <div className="flex min-w-0 flex-col gap-7">
        <section><div className="flex items-baseline justify-between"><Label text={a.allProjects ? 'Active projects' : 'My projects'} n={d.projects.length} /><Link to="/projects" className="text-[14px]">View all</Link></div>
          <Rows items={d.projects.map((p) => <Link key={p.code} to={base(p.code)} className="flex items-center gap-3 px-4 py-3.5 text-fg no-underline hover:bg-fill/60">
            <span className="min-w-0 flex-1"><span className="block font-semibold">{p.name}</span>
              <span className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px]"><Segments marks={p.stage_marks} className="w-[110px]" /><StageLine p={p} /></span>
              <span className="mt-1.5 flex flex-wrap gap-1.5">{p.late ? <span className="pill tone-late">{plural(p.late, 'task')} overdue</span> : <span className="pill tone-ok">On schedule</span>}
                {p.open_problems ? <span className="pill tone-wait">{plural(p.open_problems, 'open problem')}</span> : null}
                {p.ready_tasks ? <span className="pill tone-info">{p.ready_tasks} ready to start</span> : null}</span></span><Icon name="chevron" size={18} className="text-muted" /></Link>)}
            empty={a.allProjects ? 'No active projects.' : "You are not on any project team yet. A project lead can add you from the project's Team tab."} /></section>
        <section><Label text="Notifications" n={d.alerts.length} />
          <Rows items={d.alerts.map((n) => <Link key={n.id} to={n.approval_id ? `${base(n.code)}/approvals#a${n.approval_id}` : `${base(n.code)}/tasks${n.task_no ? `/${n.task_no}` : ''}`} className="flex items-start gap-3 px-4 py-3 text-fg no-underline hover:bg-fill/60">
            <span className={`mt-0.5 grid size-8 shrink-0 place-items-center rounded-md ${n.read_at ? 'bg-fill text-muted' : 'bg-accent-soft text-accent'}`}><Icon name="bell" size={16} /></span>
            <span className="min-w-0 flex-1"><span className="block font-medium">{n.title}</span><span className="mt-0.5 block text-[13px] text-muted">{n.body ?? ''} · {fmtTime(n.created_at)}</span></span></Link>)}
            empty="No notifications. You are notified when a task is assigned to you, one of your tasks is ready to start, or an approval is asked of you or answered." /></section>
      </div>
    </div>
    <p className="mt-10 border-t border-line pt-4 text-[13px] text-muted">{ACCESS_TEXT[me.role] ?? a.sees} <a href="/signin" className="text-muted">Switch profile</a></p>
  </>;
}

/**
 * Every task that is yours (you own it, or someone gave you to-dos on it), with a tick box, and your to-dos under
 * it. Ticking a task with no to-dos finishes it; a task with to-dos finishes with its last to-do (database rule).
 * Tasks you finished today stay at the bottom, ticked, so a wrong tick can be undone.
 */
function MyTasks({ d, act }: { d: Data; act: Act }) {
  if (!d.mine.length && !d.doneToday.length) return <div className="sheet px-4 py-3.5 text-[14px] text-muted">No tasks are assigned to you. Tasks appear here when a project lead assigns you a task or a to-do.</div>;
  const byTask = new Map<number, Data['todos']>();
  for (const x of d.todos) byTask.set(x.task_id, [...(byTask.get(x.task_id) ?? []), x]);
  const move = (t: BoardRow, status: string) => { if (!act.busy) act.run(() => post(`${base(t.code)}/tasks/${t.task_no}/status`, { status })); };
  return <div className="sheet px-4"><ul className="mytasks">
    {d.mine.map((t) => {
      const url = `${base(t.code)}/tasks/${t.task_no}`;
      const mine = byTask.get(t.task_id) ?? [];
      const open = t.todos_total - t.todos_done;
      const why = !t.i_own ? `Only ${t.owner ?? 'the project lead'} can complete this task. Tick your to-dos instead.`
        : open > 0 ? `${open} to-do${open > 1 ? 's' : ''} remaining. The task completes when the last one is ticked.`
        : t.waiting_on ? `Depends on ${t.waiting_on}` : undefined;
      return <li key={t.task_id}><div className="flex items-start gap-3"><TickBox label={`#${t.task_no} ${t.name}`} disabled={why} onTick={() => move(t, 'done')} />
        <div className="min-w-0 flex-1"><Link to={url} className="font-semibold text-fg no-underline hover:underline">#{t.task_no} {t.name}</Link>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px]"><TaskPill t={t} /><TodoBar done={t.todos_done} total={t.todos_total} /><Link to={base(t.code)} className="text-muted">{t.project}</Link>
            {!t.i_own ? <span className="text-muted">· {t.owner ? `Owner: ${t.owner}` : 'Unassigned'}</span> : null}{t.planned_end && !daysLate(t) ? <span className="text-muted">Due {fmtDate(t.planned_end)}</span> : null}</div>
          {mine.length ? <ul className="todos compact">{mine.map((x) => <li key={x.id}>
            <TodoTick x={x} ownerId={t.owner_person_id} url={url} act={act} tickTitle="Mark as done" waiting={t.waiting_on} />
            {x.need ? <div className="min-w-0 flex-1"><div className="todo-text">{x.text}</div><TodoDataButtons x={x} url={url} act={act} waiting={t.waiting_on} /></div>
              : <div className="todo-text min-w-0 flex-1">{x.text}</div>}</li>)}</ul> : null}</div>
        {t.i_own && !t.todos_total && ['planned', 'confirmed'].includes(t.status) && !t.waiting_on ? <NextButton base={base(t.code)} t={t} act={act} /> : null}</div></li>;
    })}
    {d.doneToday.map((t) => <li key={t.task_id} className="done"><div className="flex items-start gap-3">{t.todos_total
      ? <TickBox label={`#${t.task_no} ${t.name}`} done disabled="Completed by its to-dos. Untick one on the task page to reopen it." />
      : <TickBox label={`#${t.task_no} ${t.name}`} done onTick={() => move(t, 'in_progress')} />}
      <div className="min-w-0 flex-1"><Link to={`${base(t.code)}/tasks/${t.task_no}`} className="todo-text text-muted">#{t.task_no} {t.name}</Link>
        <div className="mt-0.5 text-[13px] text-muted">Completed today · {t.project}</div></div></div></li>)}
  </ul></div>;
}

/**
 * Unassigned tasks for the owner and project leads, one group per project: its count and how many can start now,
 * the first five (ready to start first) with an Assign picker of the project's team, and a link to all of them on
 * the project's board. One project opens by itself; with several, each opens on a click.
 */
const GROUP_CSS = '.ugroup>summary:hover{background:color-mix(in srgb,var(--fill) 60%,transparent)}';

function GiveOut({ g, act }: { g: NonNullable<Data['giveOut']>; act: Act }) {
  const single = g.projects.length === 1;
  return <section><style>{GROUP_CSS}</style><Label text="Unassigned tasks" n={g.total} />
    {g.projects.length ? <div className="sheet divide-y divide-line">{g.projects.map((p) => <details key={p.code} className="ugroup" open={single}>
      <summary className="flex cursor-pointer items-center gap-3 px-4 py-3">
        <span className="min-w-0 flex-1 truncate font-semibold">{p.name}</span>
        {p.ready ? <span className="pill tone-info">{p.ready} ready to start</span> : null}
        <span className="pill tone-plain">{p.total} unassigned</span></summary>
      <div className="divide-y divide-line border-t border-line">
        {p.rows.map((t) => <div key={t.task_id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2.5 pr-4 pl-11">
          <div className="min-w-0"><Link to={`${base(p.code)}/tasks/${t.task_no}`} className="font-medium text-fg no-underline hover:underline">#{t.task_no} {t.name}</Link>
            <div className="text-[13px] text-muted">{t.ready_to_start ? 'Ready to start' : t.waiting_on ? `Depends on ${t.waiting_on}` : words(t.status)}</div></div>
          {p.team.length ? <form className="m-0 flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); const f = formValues(e.currentTarget); act.run(() => post(`${base(p.code)}/tasks/${t.task_no}/owner`, f)); }}>
            <select name="person_id" required aria-label={`Assign #${t.task_no} to`} style={{ minWidth: '13rem' }}>
              <option value="">Assign to…</option>{p.team.map((m) => <option key={m.id} value={m.id}>{m.full_name} · {words(m.project_role)}</option>)}</select>
            <button className="btn light" disabled={act.busy}>Assign</button></form>
            : <Link to={`${base(p.code)}/team`} className="text-[13px]">Add team members to assign</Link>}</div>)}
        {p.total > p.rows.length ? <div className="py-2.5 pr-4 pl-11 text-[13px]"><Link to={`${base(p.code)}/tasks?view=list&owner=none`}>View all {p.total} unassigned tasks in {p.name}</Link></div> : null}
      </div></details>)}</div>
      : <div className="sheet px-4 py-3.5 text-[14px] text-muted">All open tasks are assigned.</div>}</section>;
}

/** The part that depends on the role. */
function RoleBlock({ role, act }: { role: NonNullable<Data['role']>; act: Act }) {
  if (role.kind === 'ready') return <><Label text="Ready to start" n={role.rows.length} />
    <Rows items={role.rows.map((t) => <div key={t.task_id} className="flex items-center gap-3 px-4 py-3">
      <div className="min-w-0 flex-1"><Link to={`${base(t.code)}/tasks/${t.task_no}`} className="font-medium text-fg no-underline hover:underline">{t.name}</Link>
        <div className="mt-0.5 text-[13px] text-muted">#{t.task_no} · {[t.trade, t.owner ? `Owner: ${t.owner}` : 'Unassigned'].filter(Boolean).join(' · ')} · <Link to={base(t.code)} className="text-muted">{t.project}</Link></div></div>
      <NextButton base={base(t.code)} t={t} act={act} /></div>)}
      empty="No tasks are ready to start. Every open task is either in progress or waiting on another task." /></>;
  if (role.kind === 'problems') return <><Label text="Open problems" n={role.rows.length} />
    <Rows items={role.rows.map((o) => <Link key={o.id} to={`${base(o.code)}/problems`} className="flex items-start gap-3 px-4 py-3 text-fg no-underline hover:bg-fill/60">
      <span className={`pill ${SEV_TONE[o.severity] ?? 'tone-plain'}`}>{words(o.severity)}</span><span className="min-w-0 flex-1"><span className="font-medium">{o.description}</span>
        <span className="mt-0.5 block text-[13px] text-muted">{[o.room, o.project].filter(Boolean).join(' · ')}</span></span><Icon name="chevron" size={18} className="mt-0.5 text-muted" /></Link>)}
      empty="No open problems on your projects." /></>;
  if (role.kind === 'drawings') return <><Label text="Drawings awaiting issue" n={role.rows.length} />
    <Rows items={role.rows.map((x) => <Link key={x.id} to={`${base(x.code)}/drawings/${x.id}`} className="flex items-center gap-3 px-4 py-3 text-fg no-underline hover:bg-fill/60">
      <span className="font-mono text-[13px] text-muted">{x.number}</span><span className="min-w-0 flex-1"><span className="font-medium">{x.title}</span>
        <span className="mt-0.5 block text-[13px] text-muted">{x.gfc ? `Issued: ${x.gfc} · Latest: ${x.latest}` : x.latest ? `${x.latest} not yet issued for construction` : 'No revision yet'} · {x.project}</span></span>
      <Icon name="chevron" size={18} className="text-muted" /></Link>)}
      empty="All drawings have their latest revision issued for construction." /></>;
  return <><Label text="Tasks without a vendor" n={role.rows.reduce((s, x) => s + x.n, 0)} />
    <Rows items={role.rows.map((x) => <Link key={x.code} to={`${base(x.code)}/vendors`} className="flex items-center gap-3 px-4 py-3 text-fg no-underline hover:bg-fill/60">
      <span className="min-w-0 flex-1 font-medium">{x.project}</span><span className="pill tone-wait">{plural(x.n, 'task')}</span><Icon name="chevron" size={18} className="text-muted" /></Link>)}
      empty="All open tasks with a trade have a vendor." /></>;
}
