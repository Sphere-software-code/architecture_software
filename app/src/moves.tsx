// A task's status as a pill and the one obvious next step as a button, in place of a dropdown of every status (Today,
// the project Overview and Tasks all show them). Less common moves (back a step, cancel) stay on the task's own page.
import { post } from './api.ts';
import { useCan } from './ui.tsx';

/** The task fields these need (the task_board view's columns). Dates are 'YYYY-MM-DD'. */
export type TaskLike = {
  task_no: number; status: string; planned_end?: string | null; ready_to_start?: boolean | null;
  waiting_on?: string | null; waiting_nos?: string | null; owner_person_id?: number | string | null;
};

const NEXT: Record<string, [string, string]> = {
  planned: ['confirmed', 'Confirm'], confirmed: ['in_progress', 'Start'], in_progress: ['done', 'Mark done'], done: ['verified', 'Verify'],
};

/** Days late: planned end before today and not finished. */
export function daysLate(t: TaskLike): number {
  if (!t.planned_end || ['done', 'verified', 'cancelled'].includes(t.status)) return 0;
  const n = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(`${t.planned_end.slice(0, 10)}T00:00:00`).setHours(0, 0, 0, 0)) / 86400000);
  return n > 0 ? n : 0;
}

/** Just the task numbers it depends on: "#3, #5" (the names show on hover). */
const waitNos = (t: TaskLike) => t.waiting_nos ?? (String(t.waiting_on).match(/#\d+/g)?.join(', ') || t.waiting_on);
const ready = (t: TaskLike) => !!t.ready_to_start || !t.waiting_on;

/** "Ready to start", "Depends on #4, #5", "In progress"…, plus "Overdue by 3 days" when late. */
export function TaskPill({ t }: { t: TaskLike }) {
  const late = daysLate(t);
  const main = t.status === 'planned'
    ? (ready(t) ? <span className="pill tone-ok">Ready to start</span> : <span className="pill tone-wait" title={`Depends on ${t.waiting_on}`}>Depends on {waitNos(t)}</span>)
    : t.status === 'confirmed' ? <span className="pill tone-info">Confirmed</span>
    : t.status === 'in_progress' ? <span className="pill tone-info">In progress</span>
    : t.status === 'verified' ? <span className="pill tone-ok">Verified</span>
    : t.status === 'done' ? <span className="pill tone-plain">Done</span>
    : <span className="pill tone-plain">Cancelled</span>;
  return <>{main}{late ? <> <span className="pill tone-late">Overdue by {late} day{late === 1 ? '' : 's'}</span></> : null}</>;
}

/**
 * The next step as one button, if this person may move the task and it can move. `base` is the project's /projects/CODE.
 * It posts to /api<base>/tasks/<no>/status (web/api/tasks.ts); pass the page's useAct() so its message shows on the page.
 */
export function NextButton({ base, t, act }: { base: string; t: TaskLike; act: { run: (fn: () => Promise<unknown>) => Promise<unknown>; busy: boolean } }) {
  const can = useCan();
  const n = NEXT[t.status];
  if (!n || (t.status === 'planned' && !ready(t)) || !can.moveTask(t.owner_person_id ?? null)) return null;
  return <button type="button" className="light min-h-9 px-3 text-[13px]" disabled={act.busy}
    onClick={() => act.run(() => post(`${base}/tasks/${t.task_no}/status`, { status: n[0] }))}>{n[1]}</button>;
}

/** "2/5" with a thin bar: a task's to-dos ticked. */
export function TodoBar({ done, total, className = '' }: { done: number; total: number; className?: string }) {
  if (!total) return null;
  const pct = Math.round((done / total) * 100);
  return <span className={`todo-bar ${className}`} title={`${done} of ${total} to-dos done`}><span className="track">
    <span className={`fill ${done === total ? 'full' : ''}`} style={{ width: `${pct}%` }} /></span><span className="n">{done}/{total}</span></span>;
}
