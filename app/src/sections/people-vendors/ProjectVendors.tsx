// A project's Vendors tab: which vendor does, checks or approves each task, and putting vendors on tasks.
// The database refuses a vendor on a task whose trade they are not set up for; the pop-up lists only those that fit.
import { useState } from 'react';
import { Link, useLoaderData, useSearchParams, type LoaderFunctionArgs, type ShouldRevalidateFunctionArgs } from 'react-router';
import { load, post } from '../../api.ts';
import { ActResult, AddButton, Dialog, ErrorBox, Title, Toolbar, formValues, projectBase, useAct, useAddDialog, useCan, useProject, words } from '../../ui.tsx';
import { ROLE_TEXT } from './Vendors.tsx';

type Task = {
  task_no: number; name: string; status: string; trade_id: number | null; trade: string | null;
  vendors: { id: number; vendor_id: number; name: string; role: string }[] | null;
};
type Data = { tasks: Task[]; vendors: { id: number; name: string; city: string | null; trades: number[] }[] };

export const projectVendorsLoader = ({ params, request }: LoaderFunctionArgs) =>
  load<Data>(`/projects/${encodeURIComponent(params.code ?? '')}/vendors`, request);
/** The show filter only changes the URL: no need to ask the server again. */
export const projectVendorsRevalidate = ({ currentUrl, nextUrl, formMethod, defaultShouldRevalidate }: ShouldRevalidateFunctionArgs) =>
  formMethod || currentUrl.pathname !== nextUrl.pathname ? defaultShouldRevalidate : false;

const ROLE_CHIP: Record<string, string> = { doer: 'bg-accent-soft text-accent', checker: 'bg-sky-50 text-sky-800', approver: 'bg-violet-50 text-violet-800' };

export function ProjectVendors() {
  const { tasks: all, vendors } = useLoaderData<typeof projectVendorsLoader>();
  const p = useProject();
  const can = useCan();
  const edit = can.edit('vendors');
  const act = useAct();
  const [q] = useSearchParams();
  const [adding, setAdding] = useAddDialog();
  const [taskNo, setTaskNo] = useState<number | null>(null);
  const base = projectBase(p);
  const url = `${base}/vendors`;
  const needsOne = (t: Task) => !!t.trade_id && !t.vendors && !['done', 'verified'].includes(t.status);
  const withVendor = all.filter((t) => t.vendors).length;
  const need = all.filter(needsOne).length;
  const asked = q.get('show') ?? '';
  const show = ['need', 'has', 'all'].includes(asked) ? asked : need ? 'need' : 'all';
  const tasks = show === 'need' ? all.filter(needsOne) : show === 'has' ? all.filter((t) => t.vendors) : all;
  const filter = (key: string, label: string, n: number) => <Link to={`${url}?show=${key}`}
    className={`${key === show ? 'border-fg bg-fg text-white' : 'border-line bg-white text-fg hover:border-fg'} rounded-full border px-3 py-1 text-[13px] font-medium hover:no-underline`}>
    {label} <span className="opacity-60">{n}</span></Link>;
  const open = (no: number | null) => { act.clear(); setTaskNo(no); setAdding(true); };

  return <>
    <Title>{`Vendors ${p.code}`}</Title>
    <h1>Vendors on tasks</h1>
    <ActResult act={act} />
    {all.length ? <>
      <Toolbar left={<><b className="text-fg">{withVendor}</b> of {all.length} tasks have a vendor{need ? <> · <b className="text-wait">{need}</b> open task{need === 1 ? ' needs' : 's need'} one</> : null}</>}>
        {edit ? <AddButton label="Add a vendor to a task" onClick={() => open(null)} /> : null}</Toolbar>
      <div className="mb-3 flex flex-wrap gap-1.5">{filter('need', 'Needs a vendor', need)}{filter('has', 'Has a vendor', withVendor)}{filter('all', 'All tasks', all.length)}</div>
      {tasks.length ? <table><thead><tr><th className="w-12">#</th><th>Task</th><th>Trade</th><th>Vendors</th><th></th></tr></thead><tbody>
        {tasks.map((t) => <tr key={t.task_no}><td className="text-muted">{t.task_no}</td>
          <td><Link to={`${base}/tasks/${t.task_no}`}>{t.name}</Link> <span className="text-xs text-muted">{words(t.status)}</span></td>
          <td className="text-[13px]">{t.trade ?? <span className="text-muted">No trade</span>}</td>
          <td><div className="flex flex-wrap gap-1.5">{(t.vendors ?? []).map((v) => <span key={v.id} className={`${ROLE_CHIP[v.role] ?? 'bg-fill'} inline-flex items-center gap-1 rounded-full py-0.5 pr-1 pl-2.5 text-xs font-semibold`}>
            <Link to={`/vendors/${v.vendor_id}`} className="text-inherit">{v.name}</Link><span className="font-normal opacity-75">{ROLE_TEXT[v.role]}</span>
            {edit ? <button type="button" disabled={act.busy} onClick={() => act.run(() => post(`${base}/tasks/${t.task_no}/vendors/${v.id}/remove`, {}))}
              className="grid size-5 min-h-0 place-items-center rounded-full border-0 bg-transparent p-0 text-sm leading-none text-current shadow-none hover:bg-black/10"
              title={`Remove ${v.name} from this task`} aria-label={`Remove ${v.name} from this task`}>×</button> : null}</span>)}
            {t.vendors ? null : <span className={`text-[13px] ${needsOne(t) ? 'text-wait' : 'text-muted'}`}>{needsOne(t) ? 'Needs a vendor' : 'No vendor'}</span>}</div></td>
          <td className="text-right">{edit ? <button type="button" className="light" onClick={() => open(t.task_no)}>Add vendor</button> : null}</td></tr>)}
      </tbody></table>
        : <p className="text-muted">{show === 'need' ? 'Every open task with a trade has a vendor.' : 'No tasks have a vendor yet.'}</p>}
    </> : <p className="muted">No tasks yet. Add them on the <Link to={`${base}/tasks`}>Tasks</Link> page first.</p>}
    <details className="box small mt-4"><summary>How this works</summary><ul>
      <li>A vendor can only be added to a task in a trade they are set up for on the <Link to="/vendors">Vendors</Link> page.</li>
      <li>A task's trade can't be changed to one that its vendors aren't set up for.</li>
      <li>A vendor's trade can't be removed while they are on an open task in that trade.</li></ul></details>
    <p className="small muted">Vendor not listed? Add it on the <Link to="/vendors">Vendors</Link> page.</p>
    {edit && all.length ? <Dialog title="Add a vendor to a task" open={adding} onClose={() => setAdding(false)}>
      <PutVendor tasks={all} vendors={vendors} first={taskNo ?? all[0].task_no} act={act} url={url} done={() => setAdding(false)} />
    </Dialog> : null}
  </>;
}

/** The pop-up: lists only the vendors set up for the chosen task's trade (any vendor when the task has no trade). */
function PutVendor({ tasks, vendors, first, act, url, done }: {
  tasks: Task[]; vendors: Data['vendors']; first: number; act: ReturnType<typeof useAct>; url: string; done: () => void;
}) {
  const [no, setNo] = useState(first);
  const [vendorId, setVendorId] = useState('');
  const t = tasks.find((x) => x.task_no === no);
  const fits = vendors.filter((v) => !t?.trade_id || v.trades.includes(t.trade_id));
  const chosen = fits.some((v) => String(v.id) === vendorId) ? vendorId : '';
  return <form className="flex flex-col gap-3" onSubmit={async (e) => {
    e.preventDefault();
    if (await act.run(() => post(url, formValues(e.currentTarget)))) done();
  }}>
    <ErrorBox msg={act.error} />
    <label><span className="lbl">Task</span><select name="task_no" required value={no} onChange={(e) => setNo(Number(e.target.value))}>
      {tasks.map((x) => <option key={x.task_no} value={x.task_no}>#{x.task_no} {x.name}{x.trade ? ` · ${x.trade}` : ''}</option>)}</select></label>
    <label><span className="lbl">Vendor</span><select name="vendor_id" required autoFocus value={chosen} onChange={(e) => setVendorId(e.target.value)}>
      <option value="">Select a vendor</option>{fits.map((v) => <option key={v.id} value={v.id}>{v.name}{v.city ? ` (${v.city})` : ''}</option>)}</select>
      <span className="text-xs font-normal text-muted">{t?.trade_id ? `Only vendors set up for ${t.trade} are listed.` : 'This task has no trade, so any vendor can be added.'}</span></label>
    {fits.length ? null : <p className="err m-0">No vendor is set up for <b>{t?.trade}</b> yet. Set one up on the <Link to="/vendors">Vendors</Link> page first.</p>}
    <fieldset className="m-0 border-0 p-0"><legend className="mb-1 text-[13px] font-medium text-fg">Role</legend>
      <div className="flex flex-wrap gap-2">{(['doer', 'checker', 'approver'] as const).map((r, i) => <label key={r} className="cursor-pointer flex-row items-center gap-2 rounded-md border border-line-strong bg-white px-3 py-2 font-medium has-[:checked]:border-accent has-[:checked]:bg-accent-soft">
        <input type="radio" name="role" value={r} defaultChecked={i === 0} />{ROLE_TEXT[r]}</label>)}</div></fieldset>
    <div><button disabled={act.busy}>Add to task</button></div></form>;
}
