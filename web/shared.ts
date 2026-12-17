// Shared by the server (web/) and the React app (app/): plain values and functions, no Node or browser imports.

/** Where a project stands with its client, in the order it usually moves. Same values as project.status in the database. */
export const PROJECT_STATUSES: [string, string, string, string][] = [
  ['enquiry', 'Enquiry', 'Not yet signed', 'tone-wait'],
  ['active', 'Client', 'Active project', 'tone-ok'],
  ['on_hold', 'On hold', 'Temporarily paused', 'tone-plain'],
  ['completed', 'Completed', 'Handed over', 'tone-info'],
  ['cancelled', 'Cancelled', 'Did not proceed', 'tone-late'],
];
export const projectStatusText = (status: string) => PROJECT_STATUSES.find(([k]) => k === status)?.[1] ?? status.replaceAll('_', ' ');

// ---------------------------------------------------------------- who may see and change what (web/access.ts uses these)
// Same split as the studio demo: owner sees everything; a project lead runs the projects they are on; designers and site
// supervisors work on their own projects and move their own tasks; accounts sees every project and keeps the vendors.
export type Tab = '' | 'team' | 'stages' | 'visits' | 'rooms' | 'problems' | 'tasks' | 'vendors' | 'drawings' | 'approvals';
export type Level = 'edit' | 'view';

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
  /** Asking for approvals and recording the answers (the client's or a team member's). */
  approvals: Level;
  /** Putting vendors on tasks. */
  vendors: Level;
  /** Tasks: add, edit and move any task on their projects, or only move the ones they own. */
  tasks: 'all' | 'own';
}

const ALL_TABS: Tab[] = ['', 'team', 'stages', 'visits', 'rooms', 'problems', 'tasks', 'vendors', 'drawings', 'approvals'];

export const ACCESS: Record<string, Access> = {
  principal: {
    label: 'Owner', short: 'Everything',
    sees: 'Every project and every section, everyone’s tasks, the people list and the vendors.',
    allProjects: true, createProject: true, money: true, editProject: true, people: 'edit', vendorList: 'edit', tabs: ALL_TABS,
    team: 'edit', stages: 'edit', site: 'edit', drawings: 'edit', approvals: 'edit', vendors: 'edit', tasks: 'all',
  },
  project_lead: {
    label: 'Project lead', short: 'The projects they lead',
    sees: 'The projects they are on, end to end: team, stages, site, tasks, vendors and drawings. They add and assign the tasks there.',
    allProjects: false, createProject: false, money: true, editProject: true, people: 'view', vendorList: 'edit', tabs: ALL_TABS,
    team: 'edit', stages: 'edit', site: 'edit', drawings: 'edit', approvals: 'edit', vendors: 'edit', tasks: 'all',
  },
  designer: {
    label: 'Designer', short: 'Their projects, drawings and design',
    sees: 'The projects they are on. They add and revise drawings, ask for and record sign-offs, record site visits, and move their own tasks.',
    allProjects: false, createProject: false, money: false, editProject: false, people: 'none', vendorList: 'view',
    tabs: ['', 'tasks', 'drawings', 'approvals', 'visits', 'rooms', 'problems', 'stages', 'team'],
    team: 'view', stages: 'view', site: 'edit', drawings: 'edit', approvals: 'edit', vendors: 'view', tasks: 'own',
  },
  site_supervisor: {
    label: 'Site supervisor', short: 'Their own sites',
    sees: 'The projects they are on: site visits, rooms, sizes and problems to record, their own tasks to move, and the drawings issued for site.',
    allProjects: false, createProject: false, money: false, editProject: false, people: 'none', vendorList: 'view',
    tabs: ['', 'tasks', 'visits', 'rooms', 'problems', 'drawings', 'stages', 'team'],
    team: 'view', stages: 'view', site: 'edit', drawings: 'view', approvals: 'view', vendors: 'view', tasks: 'own',
  },
  accounts: {
    label: 'Accounts', short: 'Vendors across every project',
    sees: 'Every project to look at. They keep the vendor list, put vendors on tasks, and move their own tasks.',
    allProjects: true, createProject: false, money: true, editProject: false, people: 'view', vendorList: 'edit',
    tabs: ['', 'tasks', 'vendors', 'approvals', 'stages', 'team'],
    team: 'view', stages: 'view', site: 'view', drawings: 'view', approvals: 'view', vendors: 'edit', tasks: 'own',
  },
};
export const ROLE_ORDER = Object.keys(ACCESS);
export const accessOf = (role: string): Access => ACCESS[role] ?? ACCESS.designer;

/** The project section a path under /projects/:code/ belongs to ('edit' is the project's own details). */
export function sectionOf(rest: string): Tab | 'edit' | null {
  const seg = rest.split('/')[0] ?? '';
  if (seg === 'measurements') return 'rooms';
  // Design files share the Drawings rules: who may change drawings may upload.
  if (seg === 'files') return 'drawings';
  if (seg === 'edit') return 'edit';
  return (ALL_TABS as string[]).includes(seg) ? (seg as Tab) : null;
}

export const levelOf = (a: Access, s: Tab): Level => (s === '' ? 'view' : s === 'tasks' ? (a.tasks === 'all' ? 'edit' : 'view')
  : s === 'visits' || s === 'rooms' || s === 'problems' ? a.site : a[s]);


/** May this role change this project section? ('tasks-add': add and edit any task; 'project': the project's own details.) */
export const canEditFor = (a: Access, s: Tab | 'tasks-add' | 'project') =>
  s === 'project' ? a.editProject : s === 'tasks-add' ? a.tasks === 'all' : a.tabs.includes(s) && levelOf(a, s) === 'edit';
/** May this person move a task with this owner? */
export const canMoveTaskFor = (a: Access, meId: number, ownerId: number | string | null) =>
  a.tasks === 'all' || (ownerId != null && Number(ownerId) === meId);
/** May this person tick this to-do? Leads and the owner: any. Others: given to them, or unassigned on their own task. */
export const canTickTodoFor = (a: Access, meId: number, todoPersonId: number | string | null, taskOwnerId: number | string | null) => {
  if (a.tasks === 'all') return true;
  const mine = todoPersonId ?? taskOwnerId;
  return mine != null && Number(mine) === meId;
};

/** A project's sections, in the order the user asked for (12-15; on 12-16 Team moved last and Tasks into its place):
 * [path under the project, tab name, icon]. */
export const PROJECT_TABS: [Tab, string, string][] = [['', 'Overview', 'overview'], ['tasks', 'Tasks', 'tasks'], ['stages', 'Stages', 'stages'],
  ['visits', 'Site visits', 'visits'], ['rooms', 'Rooms', 'rooms'], ['problems', 'Problems', 'problems'],
  ['vendors', 'Vendors', 'vendors'], ['drawings', 'Drawings', 'drawings'], ['approvals', 'Approvals', 'approvals'], ['team', 'Team', 'team']];
