// Task status as a pill and the one obvious next step as a button, in place of a dropdown of every status.
// Less common moves (back a step, cancel) stay on the task's own page and the board.
import { html } from 'hono/html';
import { canMoveTask } from './access.ts';

const NEXT: Record<string, [string, string]> = {
  planned: ['confirmed', 'Confirm'], confirmed: ['in_progress', 'Start'], in_progress: ['done', 'Mark done'], done: ['verified', 'Verify'],
};

/** Days late: planned end before today and not finished. */
export function daysLate(t: Record<string, any>): number {
  if (!t.planned_end || ['done', 'verified', 'cancelled'].includes(t.status)) return 0;
  const n = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(t.planned_end).setHours(0, 0, 0, 0)) / 86400000);
  return n > 0 ? n : 0;
}

/** Just the task numbers it waits on: "#3, #5" (the names show on hover). */
const waitNos = (t: Record<string, any>) => t.waiting_nos ?? (String(t.waiting_on).match(/#\d+/g)?.join(', ') || t.waiting_on);

/** "Ready to start", "Waits on #4, #5", "In progress"…, plus "Overdue by 3 days" when late. */
export function taskPill(t: Record<string, any>) {
  const late = daysLate(t);
  const main = t.status === 'planned'
    ? (t.ready_to_start || !t.waiting_on ? html`<span class="pill tone-ok">Ready to start</span>` : html`<span class="pill tone-wait" title="Waits on ${t.waiting_on}">Waits on ${waitNos(t)}</span>`)
    : t.status === 'confirmed' ? html`<span class="pill tone-info">Confirmed</span>`
    : t.status === 'in_progress' ? html`<span class="pill tone-info">In progress</span>`
    : t.status === 'verified' ? html`<span class="pill tone-ok">Verified</span>`
    : t.status === 'done' ? html`<span class="pill tone-plain">Done</span>`
    : html`<span class="pill tone-plain">Cancelled</span>`;
  return html`${main}${late ? html` <span class="pill tone-late">Overdue by ${late} day${late === 1 ? '' : 's'}</span>` : ''}`;
}

/** The next step as one button, if this person may move the task and it can move. `base` is the project's /projects/CODE. */
export function nextButton(base: string, t: Record<string, any>, back: string) {
  const n = NEXT[t.status];
  if (!n || (t.status === 'planned' && !(t.ready_to_start || !t.waiting_on)) || !canMoveTask(t.owner_person_id ?? null)) return '';
  return html`<form method="post" action="${base}/tasks/${t.task_no}/status" data-keep class="m-0 inline"><input type="hidden" name="status" value="${n[0]}">
<input type="hidden" name="back" value="${back}"><button class="light min-h-9 px-3 text-[13px]">${n[1]}</button></form>`;
}

/** "2/5" with a thin bar: a task's to-dos ticked. */
export function todoBar(done: number, total: number, cls = '') {
  if (!total) return '';
  const pct = Math.round((done / total) * 100);
  return html`<span class="todo-bar ${cls}" title="${done} of ${total} to-dos done"><span class="track"><span class="fill ${done === total ? 'full' : ''}" style="width:${pct}%"></span></span><span class="n">${done}/${total}</span></span>`;
}
