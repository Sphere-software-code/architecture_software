// Tick boxes and to-do rows, used by a task's page and by Today.
// A to-do's tick is one component (TodoTick) and a to-do on the task page is one row (TodoRow), so a different button
// can take the tick box's place later (to-dos that tick themselves when something is saved).
import type { ReactNode } from 'react';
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

/** What a to-do row needs. */
export type Todo = { id: number; text: string; person_id: number | null; done_at?: string | null; who?: string | null; ticked_by?: string | null };

/**
 * A to-do's tick box: ticks or unticks it (/todos/:id/tick|untick). The person it is for, or anyone who runs the
 * project, may tick it (canTickTodo); a finished-and-checked or cancelled task is locked.
 */
export function TodoTick({ x, ownerId, url, act, locked = false, tickTitle = 'Tick' }: {
  x: Todo; ownerId: number | null; url: string; act: Act; locked?: boolean; tickTitle?: string;
}) {
  const can = useCan();
  const mayTick = !locked && can.tickTodo(x.person_id, ownerId);
  return <TickBox label={x.text} done={!!x.done_at} title={x.done_at ? 'Untick' : tickTitle}
    disabled={mayTick ? undefined : 'Only the person it is for, or the project lead, can tick this'}
    onTick={() => { if (!act.busy) act.run(() => post(`${url}/todos/${x.id}/${x.done_at ? 'untick' : 'tick'}`)); }} />;
}

/** One to-do on a task's page: tick box, text, who it is for, when it was ticked, and Remove for those who manage to-dos. */
export function TodoRow({ x, owner, ownerId, url, act, locked, manage }: {
  x: Todo; owner: string | null; ownerId: number | null; url: string; act: Act; locked: boolean; manage: boolean;
}): ReactNode {
  return <li className={x.done_at ? 'done' : ''}>
    <TodoTick x={x} ownerId={ownerId} url={url} act={act} locked={locked} />
    <div className="min-w-0 flex-1"><div className="todo-text">{x.text}</div>
      <div className="text-[12.5px] text-muted">for {x.who ?? (owner ? `${owner} (task owner)` : 'the task owner')}
        {x.done_at ? ` · ticked${x.ticked_by ? ` by ${x.ticked_by}` : ''} ${fmtTime(x.done_at)}` : ''}</div></div>
    {manage ? <form className="m-0" onSubmit={(e) => { e.preventDefault(); act.run(() => post(`${url}/todos/${x.id}/remove`)); }}>
      <button className="text px-2 text-[13px] text-muted" title="Remove this to-do">Remove</button></form> : null}
  </li>;
}
