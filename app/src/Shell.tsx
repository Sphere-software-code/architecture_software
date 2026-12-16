// The frame of every signed-in screen: the menu down the left (a bar along the top on a phone), the page beside it.
import { Link, Outlet, useLoaderData, useLocation, type LoaderFunctionArgs } from 'react-router';
import { load } from './api.ts';
import { Avatar, Icon, type MeData } from './ui.tsx';

export const shellLoader = ({ request }: LoaderFunctionArgs) => load<MeData>('/me', request);

const NAV: [string, string, string][] = [['/today', 'Today', 'today'], ['/projects', 'Projects', 'projects'], ['/people', 'People', 'people'], ['/vendors', 'Vendors', 'vendors']];

export function Shell() {
  const { me, access, today } = useLoaderData<typeof shellLoader>();
  const { pathname } = useLocation();
  const nav = NAV.filter(([, , key]) => key !== 'people' || access.people !== 'none');
  return <>
    <aside className="sticky top-0 z-40 flex items-center gap-2 border-b border-line bg-surface px-3 py-2 lg:h-dvh lg:w-[252px] lg:shrink-0 lg:flex-col lg:items-stretch lg:gap-0 lg:border-r lg:border-b-0 lg:p-0">
      <Link to="/today" className="flex min-w-0 shrink-0 items-center gap-3 text-fg no-underline lg:px-5 lg:pt-[18px] lg:pb-4">
        <span aria-hidden="true" className="display grid size-9 shrink-0 place-items-center rounded-lg bg-accent text-[13px] text-on-accent">AS</span>
        <span className="hidden min-w-0 flex-col items-start gap-1 lg:flex"><span className="display text-[17px]">Architecture software</span><span className="tag">Internal</span></span>
      </Link>
      <nav aria-label="Menu" className="flex min-w-0 flex-1 gap-1 overflow-x-auto [scrollbar-width:none] lg:flex-none lg:flex-col lg:px-3 lg:pb-3">
        {nav.map(([href, label, key]) => {
          const on = pathname === href || pathname.startsWith(`${href}/`);
          return <Link key={key} to={href} aria-current={on ? 'page' : undefined}
            className={`${on ? 'bg-accent-soft font-semibold text-accent shadow-[inset_0_0_0_1.5px_var(--accent)]' : 'text-fg hover:bg-fill'} flex min-h-10 shrink-0 items-center gap-3 rounded-md px-3 text-[15px] no-underline lg:min-h-11`}>
            <Icon name={key} size={19} strong={on} className={on ? '' : 'text-muted'} />
            <span className={`${key === 'today' ? '' : 'max-sm:hidden'} truncate lg:flex-1`}>{label}</span>
            {key === 'today' && today ? <span className="grid h-5 min-w-5 place-items-center rounded-full bg-accent px-1.5 text-[11px] leading-none font-semibold text-on-accent tabular-nums">{today}<span className="sr-only">{today === 1 ? ' open task' : ' open tasks'}</span></span> : null}
          </Link>;
        })}
      </nav>
      <div className="flex shrink-0 items-center gap-2 lg:mt-auto lg:border-t lg:border-line lg:p-3">
        {/* Sign-in is a page of the server (it sets the cookie), so this is a full page load. */}
        <a href="/signin" title="Switch profile" className="flex min-h-11 min-w-0 flex-1 items-center gap-2.5 rounded-md px-2 text-fg no-underline hover:bg-fill">
          <Avatar name={me.full_name} size="sm" /><span className="hidden min-w-0 flex-1 lg:block"><span className="block truncate text-sm font-medium">{me.full_name}</span>
            <span className="block truncate text-[13px] text-muted">{access.label}</span></span><span className="hidden text-muted lg:inline"><Icon name="switch" size={16} /></span></a>
      </div>
    </aside>
    <main className="@container min-w-0 flex-1 px-4 py-6 lg:px-8 lg:py-8"><div className="mx-auto max-w-[1180px]"><Outlet /></div></main>
  </>;
}
