// The stages plan: the 10 stages (Brief → Handover) with status, planned and actual dates, on one page
// (ported from web/stages.ts). The owner and the project's leads change it; other roles see the plan as a table.
import type { FormEvent } from 'react';
import { useLoaderData, type LoaderFunctionArgs } from 'react-router';
import { load, post } from '../../api.ts';
import { ActResult, Title, fmtDate, formValues, projectBase, useAct, useCan, useProject } from '../../ui.tsx';

type Stage = {
  id: number; code: string; name: string; sort_order: number;
  status: string; planned_start: string; planned_end: string; actual_start: string; actual_end: string; notes: string;
  tasks: number; tasks_done: number;
};
type Data = { stages: Stage[]; warn: string[]; today: string; target_handover_date: string | null };

export const stagesLoader = ({ params, request }: LoaderFunctionArgs) => load<Data>(`/projects/${encodeURIComponent(params.code ?? '')}/stages`, request);

const STATUSES: [string, string][] = [['not_started', 'not started'], ['in_progress', 'in progress'], ['done', 'done'], ['skipped', 'skipped']];
/** A stage's status as a pill, and the buttons that move it on. */
const STAGE_TONE: Record<string, string> = { not_started: 'tone-plain', in_progress: 'tone-info', done: 'tone-ok', skipped: 'tone-plain' };
const StagePill = ({ st }: { st: string }) => <span className={`pill ${STAGE_TONE[st] ?? 'tone-plain'}`}>{(STATUSES.find(([v]) => v === st) ?? [st, st])[1]}</span>;
const STAGE_MOVES: Record<string, [string, string][]> = {
  not_started: [['in_progress', 'Start'], ['skipped', 'Skip']], in_progress: [['done', 'Mark done']], done: [['in_progress', 'Reopen']], skipped: [['not_started', 'Undo skip']],
};
/** A stage with tasks moves with them (migration 010): it starts with its first task and is done with its last, so its
 * Mark done shows only once they all are, and a finished one is reopened by reopening a task. Start and Skip stay. */
const followsTasks = (r: { tasks: number }) => r.tasks > 0;
const DAY = 86_400_000;
const toDay = (d: string | null) => (d ? Date.parse(`${d}T00:00:00Z`) / DAY : null);
const dayText = (n: number) => new Date(n * DAY).toISOString().slice(0, 10);

const CSS = `
.tl-row{display:grid;grid-template-columns:150px 1fr;align-items:center;gap:10px;margin:4px 0}
.tl-track{position:relative;height:18px;background:var(--fill);border-radius:6px}
.tl-plan{position:absolute;top:2px;height:6px;background:#AFC0EA;border-radius:3px}
.tl-act{position:absolute;top:10px;height:6px;background:var(--accent);border-radius:3px}
.tl-now{position:absolute;top:-2px;bottom:-2px;width:2px;background:var(--late)}
.key{display:inline-block;width:12px;height:6px;border-radius:3px;margin:0 3px 0 10px;vertical-align:middle}
.key.plan{background:#AFC0EA}.key.act{background:var(--accent)}.key.now{background:var(--late);width:2px;height:10px}
table.plan input{min-height:36px;padding:4px 8px;font-size:14px}
table.plan td{padding:6px}
`;

function Timeline({ rows, today }: { rows: Stage[]; today: string }) {
  const all = rows.flatMap((r) => [r.planned_start, r.planned_end, r.actual_start, r.actual_end].map(toDay)).filter((d): d is number => d != null);
  if (all.length < 2) return <p className="muted small">The timeline shows once some planned dates are in.</p>;
  const t = toDay(today)!;
  const lo = Math.min(...all, t), hi = Math.max(...all, t) + 1;
  const pct = (d: number) => `${(((d - lo) / (hi - lo)) * 100).toFixed(2)}%`;
  const bar = (a: string, b: string, cls: string) => {
    const s = toDay(a || b), e = toDay(b || a);
    return s == null || e == null ? null : <div className={cls} style={{ left: pct(s), width: `calc(${pct(e + 1)} - ${pct(s)})` }} />;
  };
  return <div className="card"><div className="small muted" style={{ display: 'flex', justifyContent: 'space-between' }}>
    <span>{fmtDate(dayText(lo))}</span><span><span className="key plan" /> planned <span className="key act" /> actual <span className="key now" /> today</span><span>{fmtDate(dayText(hi - 1))}</span></div>
    {rows.map((r) => <div key={r.id} className="tl-row"><div className="tl-name small">{r.name}</div><div className="tl-track">
      {bar(r.planned_start, r.planned_end, 'tl-plan')}{bar(r.actual_start, r.actual_end || (r.actual_start && r.status === 'in_progress' ? today : ''), 'tl-act')}
      <div className="tl-now" style={{ left: pct(t) }} /></div></div>)}</div>;
}

const num = (n: number) => String(n).padStart(2, '0');

export function Stages() {
  const { stages: rows, warn, today, target_handover_date } = useLoaderData<typeof stagesLoader>();
  const p = useProject();
  const can = useCan();
  const act = useAct();
  const done = rows.filter((r) => r.status === 'done' || r.status === 'skipped').length;

  // Save the plan; Start, Mark done and Skip (the button pressed, "move") save the dates changed too.
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const body = formValues(e.currentTarget);
    const by = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    if (by?.name === 'move') body.move = by.value;
    void act.run(() => post(`${projectBase(p)}/stages`, body));
  };

  return <>
    <Title>{`Stages ${p.code}`}</Title>
    <h1>Stages plan</h1>
    <style>{CSS}</style>
    <ActResult act={act} />
    <p className="muted">{done} of {rows.length} stages done or skipped.{target_handover_date ? ` Target handover ${fmtDate(target_handover_date)}.` : ''} Setting a stage
      to <b>in progress</b> or <b>done</b> fills in today's date as its actual start or end if those are empty.</p>
    <Timeline rows={rows} today={today} />
    {warn.length ? <div className="card small"><b>Worth a look</b> <span className="muted">(reminders only; nothing here stops a save)</span>
      <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>{warn.map((w, i) => <li key={i}>{w}</li>)}</ul></div> : null}
    {can.edit('stages')
      // Keyed by the saved plan, so the fields show what was saved (dates the server filled in) after each save.
      ? <form key={JSON.stringify(rows)} onSubmit={submit}>
        <button className="sr-only" tabIndex={-1}>Save the plan</button>
        <table className="plan"><tbody><tr><th>Stage</th><th>Status</th><th>Planned <span className="font-normal normal-case">start, end</span></th><th>Actual <span className="font-normal normal-case">start, end</span></th><th>Tasks done</th><th>Notes</th></tr>
          {rows.map((r) => <tr key={r.id}><td><span className="font-mono text-[12px] text-muted">{num(r.sort_order)}</span> <b className="font-medium">{r.name}</b></td>
            <td className="min-w-[210px]"><div className="flex items-center gap-1.5 whitespace-nowrap"><StagePill st={r.status} />
              {(STAGE_MOVES[r.status] ?? []).filter(([to]) => !followsTasks(r) || (to === 'done' ? r.tasks_done === r.tasks : to !== 'in_progress' || r.status !== 'done')).map(([to, text]) => <button key={to} className="light min-h-8 px-2.5 text-[12.5px]" name="move" value={`${r.id}:${to}`} disabled={act.busy}>{text}</button>)}</div></td>
            {([['planned_start', 'planned_end'], ['actual_start', 'actual_end']] as const).map((pair) => <td key={pair[0]}><div className="flex w-[150px] flex-col gap-1.5">
              {pair.map((k) => <input key={k} type="date" aria-label={k.replace('_', ' ')} name={`s${r.id}_${k}`} defaultValue={r[k]} />)}</div></td>)}
            <td className="small whitespace-nowrap">{r.tasks ? `${r.tasks_done} of ${r.tasks}` : <span className="muted">none</span>}</td>
            <td><input className="min-w-36" name={`s${r.id}_notes`} defaultValue={r.notes} /></td></tr>)}
        </tbody></table>
        <p className="mt-3 flex flex-wrap items-center gap-3"><button disabled={act.busy}>Save the plan</button><span className="small muted">Start, Mark done and Skip save the dates you changed too. A stage with tasks moves by itself: it starts when its first task starts and is done when its last task is done.</span></p></form>
      : <table className="plan"><tbody><tr><th>Stage</th><th>Status</th><th>Planned</th><th>Actual</th><th>Tasks done</th><th>Notes</th></tr>
        {rows.map((r) => <tr key={r.id}><td><span className="font-mono text-[12px] text-muted">{num(r.sort_order)}</span> <b className="font-medium">{r.name}</b></td><td><StagePill st={r.status} /></td>
          <td className="small whitespace-nowrap">{r.planned_start ? fmtDate(r.planned_start) : '—'}{r.planned_end ? ` → ${fmtDate(r.planned_end)}` : ''}</td>
          <td className="small whitespace-nowrap">{r.actual_start ? fmtDate(r.actual_start) : '—'}{r.actual_end ? ` → ${fmtDate(r.actual_end)}` : ''}</td>
          <td className="small">{r.tasks ? `${r.tasks_done} of ${r.tasks}` : <span className="muted">none</span>}</td><td className="small">{r.notes}</td></tr>)}</tbody></table>}
  </>;
}