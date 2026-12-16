// Who is signed in, and what their role lets them see and change. Same split as the studio demo:
// owner sees everything; a project lead runs the projects they are on; designers and site supervisors work on their
// own projects and move their own tasks; accounts sees every project and keeps the vendors.
// Sign-in is "pick who you are" (no password: the site is reached only through an SSH tunnel), so this is about giving
// each person the right screens and stopping changes outside their role, not about keeping anyone out.
// The server checks every request against these rules (web/server.ts); the pages also hide what a role can't use.
import { AsyncLocalStorage } from 'node:async_hooks';
import type pg from 'pg';

export type Tab = '' | 'team' | 'stages' | 'visits' | 'rooms' | 'problems' | 'tasks' | 'vendors' | 'drawings';
type Level = 'edit' | 'view';

export interface Access {
  /** Shown beside a person's name. */
  label: string;
  /** A few words on the sign-in screen. */
  short: string;
  /** In full, on the sign-in screen and the Today page. */
  sees: string;
  /** Every project; otherwise only the ones they are on the team of. */
  allProjects: boolean;
  createProject: boolean;
  /** Sees budgets and amounts. */
  money: boolean;
  /** The project's own details (name, client, dates, budget). */
  editProject: boolean;
  /** The studio's people list: 'none' leaves it out of the menu. */
  people: Level | 'none';
  /** The vendor list (their trades and contacts). */
  vendorList: Level;
  /** Project sections they see, in order. */
  tabs: Tab[];
  team: Level;
  stages: Level;
  /** Site visits, rooms, measurements and problems. */
  site: Level;
  drawings: Level;
  /** Putting vendors on tasks. */
  vendors: Level;
  /** Tasks: add, edit and move any task on their projects, or only move the ones they own. */
  tasks: 'all' | 'own';
}

const ALL_TABS: Tab[] = ['', 'team', 'stages', 'visits', 'rooms', 'problems', 'tasks', 'vendors', 'drawings'];

export const ACCESS: Record<string, Access> = {
  principal: {
    label: 'Owner', short: 'Everything',
    sees: 'Every project and every section, everyone’s tasks, the people list and the vendors.',
    allProjects: true, createProject: true, money: true, editProject: true, people: 'edit', vendorList: 'edit', tabs: ALL_TABS,
    team: 'edit', stages: 'edit', site: 'edit', drawings: 'edit', vendors: 'edit', tasks: 'all',
  },
  project_lead: {
    label: 'Project lead', short: 'The projects they lead',
    sees: 'The projects they are on, end to end: team, stages, site, tasks, vendors and drawings. They add and assign the tasks there.',
    allProjects: false, createProject: false, money: true, editProject: true, people: 'view', vendorList: 'edit', tabs: ALL_TABS,
    team: 'edit', stages: 'edit', site: 'edit', drawings: 'edit', vendors: 'edit', tasks: 'all',
  },
  designer: {
    label: 'Designer', short: 'Their projects: drawings and design',
    sees: 'The projects they are on. They add and revise drawings, record site visits, and move their own tasks.',
    allProjects: false, createProject: false, money: false, editProject: false, people: 'none', vendorList: 'view',
    tabs: ['', 'tasks', 'drawings', 'visits', 'rooms', 'problems', 'stages', 'team'],
    team: 'view', stages: 'view', site: 'edit', drawings: 'edit', vendors: 'view', tasks: 'own',
  },
  site_supervisor: {
    label: 'Site supervisor', short: 'Their own sites',
    sees: 'The projects they are on: site visits, rooms, sizes and problems to record, their own tasks to move, and the drawings issued for site.',
    allProjects: false, createProject: false, money: false, editProject: false, people: 'none', vendorList: 'view',
    tabs: ['', 'tasks', 'visits', 'rooms', 'problems', 'drawings', 'stages', 'team'],
    team: 'view', stages: 'view', site: 'edit', drawings: 'view', vendors: 'view', tasks: 'own',
  },
  accounts: {
    label: 'Accounts', short: 'Vendors across every project',
    sees: 'Every project to look at. They keep the vendor list, put vendors on tasks, and move their own tasks.',
    allProjects: true, createProject: false, money: true, editProject: false, people: 'view', vendorList: 'edit',
    tabs: ['', 'tasks', 'vendors', 'stages', 'team'],
    team: 'view', stages: 'view', site: 'view', drawings: 'view', vendors: 'edit', tasks: 'own',
  },
};
export const ROLE_ORDER = Object.keys(ACCESS);
export const accessOf = (role: string): Access => ACCESS[role] ?? ACCESS.designer;

export interface Me { id: number; full_name: string; role: string }
interface Ctx { me: Me; access: Access; projectIds: number[] | null; readOnly: boolean; counts?: { today: number } }

/** The signed-in person for the request being answered (set by the server for every page). */
export const requestCtx = new AsyncLocalStorage<Ctx>();
export const current = () => requestCtx.getStore();

/** The project section a path under /projects/:code/ belongs to ('edit' is the project's own details). */
export function sectionOf(rest: string): Tab | 'edit' | null {
  const seg = rest.split('/')[0] ?? '';
  if (seg === 'measurements') return 'rooms';
  // Design files share the Drawings rules: who may change drawings may upload.
  if (seg === 'files') return 'drawings';
  if (seg === 'edit') return 'edit';
  return (ALL_TABS as string[]).includes(seg) ? (seg as Tab) : null;
}

const levelOf = (a: Access, s: Tab): Level => (s === '' ? 'view' : s === 'tasks' ? (a.tasks === 'all' ? 'edit' : 'view')
  : s === 'visits' || s === 'rooms' || s === 'problems' ? a.site : a[s]);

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
