// Every screen inside a project: its header (name, client, status, "+ Add", stage progress) and one line of tabs,
// then the section. The header's data reloads after every change, so the tab counts stay right.
import { Link, Outlet, useLoaderData, useLocation, type LoaderFunctionArgs } from 'react-router';
import { PROJECT_STATUSES, PROJECT_TABS, projectStatusText } from '../../web/shared.ts';
import { load, post } from './api.ts';
import { ActResult, Flash, Icon, Menu, ProjectStatusPill, Segments, StageLine, capital, fmtDate, inDays, money, projectBase, useAct, useCan, words, type ProjectHead } from './ui.tsx';

export const projectLoader = ({ params, request }: LoaderFunctionArgs) => load<ProjectHead>(`/projects/${encodeURIComponent(params.code ?? '')}`, request);

export function ProjectLayout() {
  const p = useLoaderData<typeof projectLoader>();
  const can = useCan();
  const act = useAct();
  const { pathname } = useLocation();
  const base = projectBase(p);
  const adds: [string, string, string, boolean][] = [
    ['tasks#add', 'Task', 'A step in the work plan', can.edit('tasks-add')], ['visits#add', 'Site visit', 'Record rooms, measurements and problems', can.edit('visits')],
    ['drawings#add', 'Drawing', 'With its first revision', can.edit('drawings')], ['approvals#add', 'Approval', 'Ask the client or a team member to sign off', can.edit('approvals')],
    ['team#add', 'Team member', 'Someone from the studio', can.edit('team')],
  ].filter(([, , , ok]) => ok) as [string, string, string, boolean][];
  const tabs = PROJECT_TABS.filter(([k]) => can.access.tabs.includes(k));
  // The number on each tab is how many of that thing the project has (problems: the ones still open).
  const counts: Record<string, [string, string]> = {
    team: [String(p.counts.team), 'team members'], stages: [`${p.stages_done}/${p.stages_total}`, 'stages done'], visits: [String(p.counts.visits), 'visits'],
    rooms: [String(p.counts.rooms), 'rooms'], problems: [String(p.open_problems), 'open problems'], tasks: [String(p.counts.tasks), 'tasks'],
    vendors: [String(p.counts.vendors), 'vendors'], drawings: [String(p.counts.drawings), 'drawings'],
    approvals: [String(p.counts.approvals), 'approvals waiting for an answer'],
  };
  // The open tab: the longest tab address the page is under (Rooms also covers /measurements, Drawings /files).
  const hrefOf = (k: string) => (k ? `${base}/${k}` : base);
  const also = (k: string) => (k === 'rooms' ? [`${base}/measurements`] : k === 'drawings' ? [`${base}/files`] : []);
  const open = tabs.map(([k]) => k).filter((k) => {
    const h = hrefOf(k);
    return k === '' ? pathname === h || pathname === `${h}/` : pathname === h || pathname.startsWith(`${h}/`) || also(k).some((a) => pathname === a || pathname.startsWith(`${a}/`));
  }).sort((a, b) => hrefOf(b).length - hrefOf(a).length)[0];
  const facts = [words(p.project_type), p.carpet_area_sqft ? `${p.carpet_area_sqft.toLocaleString('en-IN')} sq ft` : '', can.access.money ? money(p.budget_amount) : ''].filter(Boolean);
  const where = [p.client_name, [p.site_address, capital(p.city)].filter(Boolean).join(', ')].filter(Boolean).join(' · ');

  return <>
    <div className="pbar mb-6">
      <Link to="/projects" className="inline-flex items-center gap-1.5 text-[14px] text-muted no-underline hover:text-fg"><Icon name="back" size={16} />All projects</Link>
      <div className="mt-3 flex items-start justify-between gap-3">
        <div className="min-w-0"><div className="display text-[30px] lg:text-[34px]">{p.name}</div>
          <div className="mt-1.5 text-[15px]">{where || <span className="text-muted">No client or site added yet</span>}</div>
          {facts.length ? <div className="mt-0.5 text-[13px] text-muted">{facts.join(' · ')}</div> : null}</div>
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2"><span className="code">{p.code}</span>
          {can.access.editProject
            ? <Menu label={`Change status (current: ${projectStatusText(p.status)})`} button={<><ProjectStatusPill status={p.status} /><Icon name="chevron" size={14} className="rotate-90 text-muted" /></>}
                summaryClassName="light min-h-8 gap-1.5 px-2">
                {PROJECT_STATUSES.map(([k, text, note]) => <button key={k} type="button" disabled={act.busy} aria-current={k === p.status ? 'true' : undefined}
                  onClick={() => k !== p.status && confirm(`Change ${p.name} from ${projectStatusText(p.status)} to ${text}?`) && act.run(() => post(`${base}/edit/status`, { status: k }), `Status changed to ${text}.`)}>
                  <span className="flex items-center gap-1.5">{text}{k === p.status ? <Icon name="check" size={14} className="text-accent" /> : null}</span><small>{k === p.status ? `${note} (current)` : note}</small></button>)}
              </Menu>
            : <ProjectStatusPill status={p.status} />}
          {adds.length ? <Menu button={<><Icon name="plus" size={16} />Add</>}>
            {adds.map(([href, label, note]) => <Link key={href} to={`${base}/${href}`}>{label}<small>{note}</small></Link>)}</Menu> : null}
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[14px]"><Segments marks={p.stage_marks} className="w-[150px]" /><StageLine p={p} />
        {p.target_handover_date ? <span className="text-muted">Handover {fmtDate(p.target_handover_date)}, {inDays(p.target_handover_date)}</span> : null}</div>
      <div className="mt-5 @container"><nav className="ptabs" aria-label="Project sections">
        {tabs.map(([k, l, ic]) => <Link key={k} to={hrefOf(k)} className={k === open ? 'on' : undefined} aria-current={k === open ? 'page' : undefined}>
          <Icon name={ic} size={20} /><span className="flex max-w-full items-baseline gap-1.5"><span className="truncate">{l}</span>
            {counts[k] ? <span className={`count ${k === 'problems' && counts[k][0] !== '0' ? 'alert' : ''}`} title={`${counts[k][0]} ${counts[k][1]}`}>{counts[k][0]}</span> : null}</span></Link>)}
      </nav></div>
    </div>
    <Flash />
    <ActResult act={act} />
    <Outlet />
  </>;
}
