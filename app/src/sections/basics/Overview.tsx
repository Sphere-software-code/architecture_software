// A project's Overview: progress through the stages, the first steps still to take, the tasks ready to start and
// in progress, and at a glance its dates, open problems and team (ported from web/projects.ts GET /:code).
import type { ReactNode } from 'react';
import { Link, useLoaderData, type LoaderFunctionArgs } from 'react-router';
import { load } from '../../api.ts';
import { NextButton, TaskPill, TodoBar, type TaskLike } from '../../moves.tsx';
import { ActResult, Avatar, Icon, Label, Title, fmtDate, inDays, money, projectBase, useAct, useCan, useProject, words } from '../../ui.tsx';

type Task = TaskLike & { task_no: number; name: string; trade: string | null; owner: string | null; todos_done: number; todos_total: number };
type Data = {
  counts: Record<string, number>;
  stages: { sort_order: number; name: string; status: string; planned_start: string | null; planned_end: string | null }[];
  ready: { count: number; rows: Task[] }; underWay: { count: number; rows: Task[] };
  problems: { description: string; severity: string; room: string | null }[];
  approvals: { id: number; title: string; requested_at: string; approver: string }[];
  team: { full_name: string; project_role: string }[];
  tasksTotal: number; tasksDone: number;
  glance: { target_handover_date: string | null; start_date: string | null; budget_amount: number | null; carpet_area_sqft: number | null; notes: string | null };
  /** Parts of the app still to be built (not shown to users). */
  later: string[];
};

export const overviewLoader = ({ params, request }: LoaderFunctionArgs) => load<Data>(`/projects/${encodeURIComponent(params.code ?? '')}/overview`, request);

const SEV: Record<string, string> = { critical: 'tone-late', high: 'tone-late', medium: 'tone-wait', low: 'tone-plain' };
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function Overview() {
  const d = useLoaderData<typeof overviewLoader>();
  const p = useProject();
  const can = useCan();
  const act = useAct();
  const base = projectBase(p);
  const n = (key: string) => d.counts[key] ?? 0;
  const st = d.stages;
  const now = st.find((x) => x.status === 'in_progress');
  const stagesDone = st.filter((x) => x.status === 'done' || x.status === 'skipped').length;
  const nextPlanned = st.find((x) => x.status === 'not_started');
  const g = d.glance;

  const sheetHead = (title: string, count: number | null, href: string, link: string) =>
    <div className="mb-2.5 flex items-baseline justify-between gap-3"><Label text={title} n={count} />{link ? <Link to={href} className="text-[14px]">{link}</Link> : null}</div>;
  const taskRows = (list: { count: number; rows: Task[] }, empty: string) => list.count
    ? <div className="sheet divide-y divide-line">{list.rows.map((t) => <div key={t.task_no} className="flex items-start gap-3 px-4 py-3">
      <span className="mt-0.5 w-8 shrink-0 font-mono text-[12px] text-muted">#{t.task_no}</span>
      <div className="min-w-0 flex-1"><Link to={`${base}/tasks/${t.task_no}`} className="font-medium text-fg no-underline hover:underline">{t.name}</Link>
        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px]"><TaskPill t={t} /><TodoBar done={t.todos_done ?? 0} total={t.todos_total ?? 0} />
          <span className="text-muted">{[t.trade, t.owner].filter(Boolean).join(' · ')}</span></div></div>
      <NextButton base={base} t={t} act={act} /></div>)}
      {list.count > 6 ? <Link to={`${base}/tasks`} className="block px-4 py-2.5 text-[14px]">View {list.count - 6} more on the board</Link> : null}</div>
    : <div className="sheet px-4 py-3.5 text-[14px] text-muted">{empty}</div>;

  const steps: [boolean, string, string, string, boolean][] = [
    [n('team') > 0, 'Add the team', `${base}/team#add`, 'Team members receive task notifications', can.edit('team')],
    [st.some((x) => x.planned_start), 'Plan the stage dates', `${base}/stages`, 'From brief to handover', can.edit('stages')],
    [n('visits') > 0, 'Record the first site visit', `${base}/visits#add`, 'Rooms, measurements and problems', can.edit('visits')],
    [n('tasks') > 0, 'Add the work plan', `${base}/tasks`, 'Start from the 31-step template', can.edit('tasks-add')],
    [n('drawings') > 0, 'Add the first drawing', `${base}/drawings#add`, 'Then issue it for construction', can.edit('drawings')],
  ];
  const todo = steps.filter(([ok, , , , allowed]) => !ok && allowed);
  const glance = ([
    ['Target handover', g.target_handover_date ? <><b className="font-semibold">{fmtDate(g.target_handover_date)}</b> <span className="text-muted">{inDays(g.target_handover_date)}</span></> : ''],
    ['Start', g.start_date ? fmtDate(g.start_date) : ''],
    ['Budget', can.access.money ? money(g.budget_amount) : ''],
    ['Carpet area', g.carpet_area_sqft ? `${Number(g.carpet_area_sqft).toLocaleString('en-IN')} sq ft` : ''],
    ['Site visits', n('visits') ? `${n('visits')} · ${plural(n('spaces'), 'room')} · ${plural(n('measurements'), 'measurement')}` : ''],
    ['Drawings', n('drawings') ? String(n('drawings')) : ''],
  ] as [string, ReactNode][]).filter(([, v]) => v);

  return <>
    <Title>{p.code}</Title>
    <ActResult act={act} />
    <div className="grid grid-cols-1 gap-x-8 gap-y-7 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
      <div className="flex min-w-0 flex-col gap-7">
        <section><Label text="Progress" /><div className="sheet p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2"><div className="text-[16px] font-semibold">
            {now ? `Stage ${now.sort_order} of ${st.length}: ${now.name}` : stagesDone ? `${stagesDone} of ${st.length} stages done` : 'No stage started yet'}</div>
            <Link to={`${base}/stages`} className="text-[14px]">{can.edit('stages') ? 'Plan stages' : 'View stages'}</Link></div>
          <div className="mt-3.5 grid gap-x-[3px] gap-y-1.5" style={{ gridTemplateColumns: `repeat(${st.length},minmax(0,1fr))` }}>{st.map((x) =>
            <div key={x.sort_order} className="min-w-0" title={`${String(x.sort_order).padStart(2, '0')} ${x.name} · ${words(x.status)}`}>
              <div className={`h-[5px] rounded-full ${x.status === 'done' ? 'bg-accent' : x.status === 'skipped' ? 'bg-line-strong' : 'bg-line-strong/70'}`}
                style={x.status === 'in_progress' ? { background: 'linear-gradient(to right,var(--accent) 50%,color-mix(in srgb,var(--line-strong) 70%,transparent) 50%)' } : undefined} />
              <div className={`mt-1.5 font-mono text-[11px] ${x.status === 'in_progress' ? 'font-medium text-fg' : 'text-muted'}`}>{String(x.sort_order).padStart(2, '0')}</div></div>)}</div>
          <div className="mt-3 text-[13px] text-muted">{stagesDone} of {st.length} stages done{nextPlanned?.planned_start ? ` · Next: ${nextPlanned.name} from ${fmtDate(nextPlanned.planned_start)}` : ''} · <b className="font-semibold text-fg">{d.tasksDone}</b> of {d.tasksTotal} tasks done</div>
        </div></section>
        {todo.length ? <section><Label text="Get started" n={`${steps.length - todo.length} of ${steps.length} done`} />
          <div className="grid gap-2 sm:grid-cols-2">{todo.map(([, text, href, note]) => <Link key={text} to={href} className="sheet flex items-center gap-3 px-3.5 py-3 text-fg no-underline hover:border-accent">
            <span className="grid size-8 shrink-0 place-items-center rounded-md bg-accent-soft text-accent"><Icon name="plus" size={16} /></span>
            <span className="min-w-0"><span className="block text-[14px] font-semibold">{text}</span><span className="block text-[13px] text-muted">{note}</span></span></Link>)}</div></section> : null}
        <section>{sheetHead('Ready to start', d.ready.count, `${base}/tasks`, 'View all tasks')}{taskRows(d.ready, 'No tasks are ready to start.')}</section>
        <section>{sheetHead('In progress', d.underWay.count, `${base}/tasks`, 'View all tasks')}{taskRows(d.underWay, 'No tasks in progress.')}</section>
      </div>
      <div className="flex min-w-0 flex-col gap-7">
        <section>{sheetHead('At a glance', null, `${base}/edit`, can.edit('project') ? 'Edit details' : '')}<div className="sheet grid grid-cols-2 gap-x-4 gap-y-3.5 p-4">
          {glance.length ? glance.map(([k, v]) => <div key={k} className="min-w-0"><div className="text-[12.5px] text-muted">{k}</div><div className="mt-0.5 text-[14.5px]">{v}</div></div>)
            : <div className="col-span-2 text-[14px] text-muted">No details yet.</div>}
          {g.notes ? <div className="col-span-2 border-t border-line pt-3 text-[14px] text-muted">{g.notes}</div> : null}</div></section>
        {can.access.tabs.includes('approvals') ? <section>{sheetHead('Waiting for approval', n('approvals'), `${base}/approvals`, 'View all approvals')}{d.approvals.length
          ? <div className="sheet divide-y divide-line">{d.approvals.map((a) => <Link key={a.id} to={`${base}/approvals#a${a.id}`} className="block px-4 py-3 text-[14px] text-fg no-underline hover:bg-fill/60">
            <span className="font-medium">{a.title}</span><span className="block text-[13px] text-muted">{a.approver} · asked {fmtDate(a.requested_at)}</span></Link>)}</div>
          : <div className="sheet px-4 py-3.5 text-[14px] text-muted">Nothing is waiting for an approval.</div>}</section> : null}
        <section>{sheetHead('Open problems', n('observations'), `${base}/problems`, 'View all problems')}{d.problems.length
          ? <div className="sheet divide-y divide-line">{d.problems.map((o, i) => <div key={i} className="flex items-start gap-2.5 px-4 py-3 text-[14px]"><span className={`pill ${SEV[o.severity] ?? 'tone-plain'}`}>{words(o.severity)}</span>
            <span className="min-w-0">{o.description}{o.room ? <> <span className="text-muted">· {o.room}</span></> : null}</span></div>)}</div>
          : <div className="sheet px-4 py-3.5 text-[14px] text-muted">No open problems.</div>}</section>
        <section>{sheetHead('Team', d.team.length, `${base}/team`, can.edit('team') ? 'Manage team' : 'View team')}{d.team.length
          ? <div className="sheet divide-y divide-line">{d.team.map((m, i) => <div key={i} className="flex items-center gap-3 px-4 py-2.5"><Avatar name={m.full_name} size="sm" />
            <span className="min-w-0 flex-1 truncate text-[14.5px] font-medium">{m.full_name}</span><span className="text-[13px] text-muted">{words(m.project_role)}</span></div>)}</div>
          : <div className="sheet px-4 py-3.5 text-[14px] text-muted">No team members yet.{can.edit('team') ? <> <Link to={`${base}/team#add`}>Add member</Link></> : null}</div>}</section>
      </div>
    </div>
  </>;
}