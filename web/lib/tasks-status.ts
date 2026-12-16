// Task statuses in words, and the board's columns: shared by the tasks API (web/api/tasks.ts) and the React screens
// (app/src/sections/tasks, app/src/sections/today). Plain values only, no Node or browser imports.

export const STATUS_TEXT: Record<string, string> = {
  planned: 'Planned', confirmed: 'Confirmed', in_progress: 'In progress', done: 'Done', verified: 'Verified', cancelled: 'Cancelled',
};
export const STATUSES = Object.keys(STATUS_TEXT);
export const STATUS_HELP: Record<string, string> = {
  planned: 'Not started yet', confirmed: 'Agreed and booked (counts as started)', in_progress: 'Work under way',
  done: 'Work completed', verified: 'Completed and checked by the studio', cancelled: 'Not going ahead (counts as completed for tasks that depend on it)',
};
export const COLUMNS: [string, string][] = [['waiting', 'Waiting'], ['ready', 'Ready to start'], ['confirmed', 'Confirmed'], ['in_progress', 'In progress'], ['done', 'Done']];
/** The status a card dropped on a column gets. */
export const DROP_STATUS: Record<string, string> = { waiting: 'planned', ready: 'planned', confirmed: 'confirmed', in_progress: 'in_progress', done: 'done', cancelled: 'cancelled' };
/** Done, verified and cancelled count as finished. */
export const FINISHED = ['done', 'verified', 'cancelled'];

/** The board column a task sits in. */
export const column = (t: { status: string; waiting_on?: string | null }) =>
  t.status === 'planned' ? (t.waiting_on ? 'waiting' : 'ready') : t.status === 'verified' ? 'done' : t.status;
