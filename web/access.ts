// Who is signed in, and what their role lets them see and change. Same split as the studio demo:
// owner sees everything; a project lead runs the projects they are on; designers and site supervisors work on their
// own projects and move their own tasks; accounts sees every project and keeps the vendors.
// Sign-in is "pick who you are" (no password: the site is reached only through an SSH tunnel), so this is about giving
// each person the right screens and stopping changes outside their role, not about keeping anyone out.
// The server checks every request against these rules (web/server.ts); the pages also hide what a role can't use.
import { AsyncLocalStorage } from 'node:async_hooks';
import type pg from 'pg';

import { ACCESS, ROLE_ORDER, accessOf, levelOf, sectionOf, type Access, type Tab } from './shared.ts';
export { ACCESS, ROLE_ORDER, accessOf, sectionOf, type Access, type Tab };

export interface Me { id: number; full_name: string; role: string }
interface Ctx { me: Me; access: Access; projectIds: number[] | null; readOnly: boolean; counts?: { today: number } }

/** The signed-in person for the request being answered (set by the server for every page). */
export const requestCtx = new AsyncLocalStorage<Ctx>();
export const current = () => requestCtx.getStore();

/** "a site supervisor", "someone in accounts", "the owner": for refusal messages. */
const who = (a: Access) => (a.label === 'Accounts' ? 'someone in accounts' : a.label === 'Owner' ? 'the owner' : `a ${a.label.toLowerCase()}`);
const cap = (t: string) => t[0].toUpperCase() + t.slice(1);

export type Verdict = { ok: true; readOnly: boolean } | { ok: false; why: string };

/**
 * May this role make this request? `rest` is the path after /projects/:code/ ('' for the overview).
 * `ownsTask` answers for a task number when a role that moves only its own tasks posts a status change.
 * Pure apart from that one question, so the tests can run it without a database.
 */
export async function checkProjectRequest(a: Access, method: string, rest: string, ownsTask: (no: string) => Promise<boolean>,
  ownsTodo: (no: string, todoId: string) => Promise<boolean> = async () => false): Promise<Verdict> {
  const s = sectionOf(rest);
  if (s === null) return { ok: true, readOnly: true };
  if (s === 'edit') return a.editProject ? { ok: true, readOnly: false } : { ok: false, why: `${cap(who(a))} can't change the project's details.` };
  if (!a.tabs.includes(s)) return { ok: false, why: `This part of the project isn't open to ${who(a)}.` };
  const write = method !== 'GET' && method !== 'HEAD';
  // Vendors put on a task from the task page belong to the vendors section.
  const onTaskVendors = /^tasks\/\d+\/vendors(\/|$)/.test(rest);
  const level = onTaskVendors ? a.vendors : levelOf(a, s);
  if (!write) return { ok: true, readOnly: level !== 'edit' };
  if (level === 'edit') return { ok: true, readOnly: false };
  // Ticking a to-do (or ticking it with data already saved): yours if it is given to you, or given to nobody on a task you own.
  const tick = /^tasks\/(\d+)\/todos\/(\d+)\/(tick|untick|link)$/.exec(rest);
  if (s === 'tasks' && a.tasks === 'own' && tick) {
    return (await ownsTodo(tick[1], tick[2])) ? { ok: true, readOnly: true }
      : { ok: false, why: 'You can tick only the to-dos given to you, or the unassigned ones on tasks you own.' };
  }
  const own = /^tasks\/(\d+)\/status$/.exec(rest);
  if (s === 'tasks' && !onTaskVendors && a.tasks === 'own' && own) {
    return (await ownsTask(own[1])) ? { ok: true, readOnly: true } : { ok: false, why: 'You can move only the tasks you own. Ask the project lead to change this one.' };
  }
  return { ok: false, why: `${cap(who(a))} can look at this but not change it.` };
}

/** Top-level pages: /projects, /people, /vendors, /today. */
export function checkTopRequest(a: Access, method: string, path: string): Verdict {
  const write = method !== 'GET' && method !== 'HEAD';
  if (path.startsWith('/people')) {
    if (a.people === 'none') return { ok: false, why: 'The people list is open to the owner and project leads.' };
    if (write && a.people !== 'edit') return { ok: false, why: 'Only the owner adds and changes people.' };
    return { ok: true, readOnly: a.people !== 'edit' };
  }
  if (path.startsWith('/vendors')) {
    if (write && a.vendorList !== 'edit') return { ok: false, why: 'Vendors are kept by the owner, project leads and accounts.' };
    return { ok: true, readOnly: a.vendorList !== 'edit' };
  }
  if (path === '/projects' && write && !a.createProject) return { ok: false, why: 'Only the owner adds projects.' };
  if (path === '/intake-template.xlsx') return { ok: true, readOnly: true };
  return { ok: true, readOnly: !a.createProject };
}

/** Projects this person may open: null means all of them. */
export async function visibleProjectIds(pool: pg.Pool, me: Me, a: Access): Promise<number[] | null> {
  if (a.allProjects) return null;
  return (await pool.query('SELECT project_id FROM project_member WHERE person_id = $1 AND left_on IS NULL', [me.id])).rows.map((r) => Number(r.project_id));
}
export const canSee = (projectId: number) => {
  const ids = current()?.projectIds;
  return ids == null || ids.includes(Number(projectId));
};
/** True when the signed-in person may change this project section (for hiding buttons). */
export const canEdit = (s: Tab | 'tasks-add' | 'project') => {
  const c = current();
  if (!c) return true;
  if (s === 'project') return c.access.editProject;
  if (s === 'tasks-add') return c.access.tasks === 'all';
  return c.access.tabs.includes(s) && levelOf(c.access, s) === 'edit';
};
/** May the signed-in person move this task (by its owner's person id)? */
/** May the signed-in person tick this to-do? Leads and the owner: any. Others: given to them, or unassigned on their own task. */
export const canTickTodo = (todoPersonId: number | string | null, taskOwnerId: number | string | null) => {
  const c = current();
  if (!c) return true;
  if (c.access.tasks === 'all') return true;
  const mine = todoPersonId ?? taskOwnerId;
  return mine != null && Number(mine) === c.me.id;
};

export const canMoveTask = (ownerId: number | string | null) => {
  const c = current();
  if (!c) return true;
  return c.access.tasks === 'all' || (ownerId != null && Number(ownerId) === c.me.id);
};
