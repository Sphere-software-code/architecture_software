// Tick boxes and to-do rows, used by a task's page and by Today.
// A to-do's tick is one component (TodoTick) and a to-do on the task page is one row (TodoRow), so a different button
// can take the tick box's place later (to-dos that tick themselves when something is saved).
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { post } from '../../api.ts';
import { fmtTime, useCan } from '../../ui.tsx';

type Act = { run: (fn: () => Promise<unknown>) => Promise<unknown>; busy: boolean };

/** A square tick box in its own little form (the shared styles size it by that). `disabled` is the reason it can't be ticked. */
export function TickBox({ label, done = false, disabled, title, onTick }: {
  label: string; done?: boolean; disabled?: string; title?: string; onTick?: () => void;
}) {
  return <form className="m-0" onSubmit={(e) => { e.preventDefault(); if (!disabled) onTick?.(); }}>
    <button className="tick" disabled={!!disabled} aria-label={`${done ? 'Untick' : 'Tick'}: ${label}`} title={disabled ?? title ?? (done ? 'Untick' : 'Tick it off')}>
      {done ? '✓' : ''}</button></form>;
}

/** A to-do done by saving data (migration 009): what it waits for, the button's words, where (after /projects/CODE/). */
export type TodoNeed = { what: string; button: string; path: string };

/** What a to-do row needs. `need` is set for a to-do that ticks itself when a visit or drawing is saved. */
export type Todo = {
  id: number; text: string; person_id: number | null; done_at?: string | null; who?: string | null; ticked_by?: string | null;
  need?: TodoNeed | null; data_label?: string | null;
  data_found?: { site_visit_id?: number; drawing_revision_id?: number; label: string } | null;
};

/** Open and done by data: no tick box, a button to where the data is entered instead. */
const byData = (x: Todo) => !!x.need && !x.done_at;

/**
 * A to-do's tick box: ticks or unticks it (/todos/:id/tick|untick). The person it is for, or anyone who runs the
 * project, may tick it (canTickTodo); a finished-and-checked or cancelled task is locked.
 */
export function TodoTick({ x, ownerId, url, act, locked = false, tickTitle = 'Tick', waiting }: {
  x: Todo; ownerId: number | null; url: string; act: Act; locked?: boolean; tickTitle?: string; waiting?: string | null;
}) {
  const can = useCan();
  const mayTick = !locked && can.tickTodo(x.person_id, ownerId);
  return <TickBox label={x.text} done={!!x.done_at} title={x.done_at ? 'Untick' : tickTitle}
    disabled={waiting && !x.done_at ? `Waiting on ${waiting}. This can be ticked once that is done.`
      : byData(x) ? `Ticked automatically when ${x.need!.what} is saved` : mayTick ? undefined : 'Only the assigned person or a project lead can tick this'}
    onTick={() => { if (!act.busy) act.run(() => post(`${url}/todos/${x.id}/${x.done_at ? 'untick' : 'tick'}`)); }} />;
}

/**
 * For a to-do done by data: a button to where it is entered ("Add the survey visit"), and when the project already
 * has data that would do it, "or tick it with the survey visit of 14 Dec" (/todos/:id/link). `url` is the task's.
 * While the task waits on another task (`waiting`) the tick would be refused, so that button is left out.
 */
export function TodoDataButtons({ x, url, act, waiting }: { x: Todo; url: string; act: Act; waiting?: string | null }) {
  if (!byData(x)) return null;
  const found = waiting ? null : x.data_found;
  return <div className="mt-1.5 flex flex-wrap items-center gap-2">
    <Link className="btn light min-h-8 px-3 text-[13px]" to={`${url.replace(/\/tasks\/\d+$/, '')}/${x.need!.path}`}>{x.need!.button}</Link>
    {found ? <button type="button" className="text px-1 text-[13px]" disabled={act.busy}
      onClick={() => act.run(() => post(`${url}/todos/${x.id}/link`, found.site_visit_id ? { site_visit_id: found.site_visit_id } : { drawing_revision_id: found.drawing_revision_id }))}>
      Or tick it with {found.label}</button> : null}
  </div>;
}

/** One to-do on a task's page: tick box, text, who it is for, when it was ticked, and Remove for those who manage to-dos. */
export function TodoRow({ x, owner, ownerId, url, act, locked, manage, waiting }: {
  x: Todo; owner: string | null; ownerId: number | null; url: string; act: Act; locked: boolean; manage: boolean; waiting?: string | null;
}): ReactNode {
  const can = useCan();
  return <li className={x.done_at ? 'done' : ''}>
    <TodoTick x={x} ownerId={ownerId} url={url} act={act} locked={locked} waiting={waiting} />
    <div className="min-w-0 flex-1"><div className="todo-text">{x.text}</div>
      <div className="text-[12.5px] text-muted">Assigned to {x.who ?? (owner ? `${owner} (task owner)` : 'the task owner')}
        {x.done_at ? ` · Completed${x.ticked_by ? ` by ${x.ticked_by},` : ''} ${fmtTime(x.done_at)}${x.data_label ? `, with ${x.data_label}` : ''}`
          : byData(x) ? ` · Ticked automatically when ${x.need!.what} is saved` : ''}</div>
      {!locked && can.tickTodo(x.person_id, ownerId) ? <TodoDataButtons x={x} url={url} act={act} waiting={waiting} /> : null}</div>
    {manage ? <form className="m-0" onSubmit={(e) => { e.preventDefault(); act.run(() => post(`${url}/todos/${x.id}/remove`)); }}>
      <button className="text px-2 text-[13px] text-muted" title="Remove this to-do">Remove</button></form> : null}
  </li>;
}
