// Vendors and who works on which task: the vendor directory (with the trades each vendor is set up for, and whether
// they design, supply, install or maintain). The owner, project leads and accounts keep it; everyone else looks.
import { Link, useLoaderData, useNavigate, useSearchParams, type LoaderFunctionArgs } from 'react-router';
import { load, post } from '../../api.ts';
import { ActResult, AddButton, Choice, Dialog, ErrorBox, Field, Flash, TextArea, Title, formValues, useAct, useAddDialog, useCan, words } from '../../ui.tsx';

export const DOES = ['design', 'supply', 'install', 'maintain'] as const;
/** A vendor's role on a task, as shown (the stored values stay doer, checker, approver). */
export const ROLE_TEXT: Record<string, string> = { doer: 'Responsible', checker: 'Reviewer', approver: 'Approver' };

type Trade = { id: number; code: string; name: string };
type ListData = {
  vendors: { id: number; name: string; is_active: boolean; trades: string | null; city: string | null; contact_person: string | null; phone: string | null; whatsapp: string | null; open_tasks: number }[];
  trades: Trade[];
};
type Vendor = {
  id: number; is_active: boolean; name: string; vendor_type: string | null; contact_person: string | null; phone: string | null; whatsapp: string | null;
  email: string | null; city: string | null; address: string | null; gstin: string | null; notes: string | null;
};
type VendorTrade = { trade_id: number; name: string; does_design: boolean; does_supply: boolean; does_install: boolean; does_maintain: boolean };
type OneData = {
  vendor: Vendor; trades: VendorTrade[]; missing: { id: number; name: string }[];
  tasks: { code: string; task_no: number; name: string; status: string; role: string; trade: string | null }[];
};

export const vendorsLoader = ({ request }: LoaderFunctionArgs) => {
  const trade = new URL(request.url).searchParams.get('trade');
  return load<ListData>(`/vendors${trade ? `?trade=${encodeURIComponent(trade)}` : ''}`, request);
};
export const vendorLoader = ({ params, request }: LoaderFunctionArgs) => load<OneData>(`/vendors/${params.id}`, request);

function VendorFields({ f, withActive }: { f: Partial<Vendor>; withActive: boolean }) {
  return <>
    <Field name="name" label="Name" value={f.name} required placeholder="Sharma Electricals" />
    <Choice name="vendor_type" label="Type" options={['company', 'individual']} value={f.vendor_type ?? 'company'} />
    <Field name="contact_person" label="Contact person" value={f.contact_person} /><Field name="phone" label="Phone" value={f.phone} /><Field name="whatsapp" label="WhatsApp" value={f.whatsapp} />
    <Field name="email" label="Email" value={f.email} type="email" /><Field name="city" label="City" value={f.city} /><Field name="address" label="Address" value={f.address} /><Field name="gstin" label="GSTIN" value={f.gstin} />
    {withActive ? <Choice name="is_active" label="Status" options={[['true', 'Active'], ['false', 'Inactive']]} value={f.is_active === false ? 'false' : 'true'} /> : null}
    <TextArea name="notes" label="Notes" value={f.notes} />
  </>;
}

/** The four ticks (design, supply, install, maintain); a ticked box sends '1'. */
const DoesBoxes = ({ f = {} }: { f?: Partial<Record<`does_${(typeof DOES)[number]}`, boolean>> }) => <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>{DOES.map((d) =>
  <label key={d} style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}><input type="checkbox" name={`does_${d}`} value="1" style={{ width: 'auto' }} defaultChecked={!!f[`does_${d}`]} />{words(d)}</label>)}</div>;

export function Vendors() {
  const { vendors: rows, trades } = useLoaderData<typeof vendorsLoader>();
  const can = useCan();
  const edit = can.access.vendorList === 'edit';
  const navigate = useNavigate();
  const [q, setQ] = useSearchParams();
  const only = q.get('trade') ?? '';
  const [adding, setAdding] = useAddDialog(edit && !rows.length && !only);
  const act = useAct();
  const add = edit ? <AddButton label="Add a vendor" onClick={() => setAdding(true)} /> : null;

  return <>
    <Title>Vendors</Title>
    <div className="head"><div><h1>Vendors</h1><p className="mt-0.5 mb-0 text-[13px] text-muted">Contractors and suppliers, and the trades they work in</p></div>{add}</div>
    <Flash />
    <form style={{ display: 'flex', gap: 8, maxWidth: 420, marginBottom: 12 }} onSubmit={(e) => {
      e.preventDefault();
      const t = formValues(e.currentTarget).trade;
      setQ(t ? { trade: t } : {});
    }}>
      <select name="trade" key={only} defaultValue={only}><option value="">All trades</option>{trades.map((t) => <option key={t.id} value={t.code}>{t.name}</option>)}</select><button className="btn light">Show</button></form>
    {rows.length ? <table><thead><tr><th>Vendor</th><th>Trades</th><th>City</th><th>Contact</th><th>Open tasks</th></tr></thead><tbody>
      {rows.map((v) => <tr key={v.id} className={v.is_active ? '' : 'muted'}><td><Link to={`/vendors/${v.id}`}>{v.name}</Link>{v.is_active ? '' : ' (inactive)'}</td>
        <td className="small">{v.trades ?? <span className="muted">No trades yet</span>}</td><td>{v.city ?? ''}</td>
        <td className="small">{[v.contact_person, v.phone, v.whatsapp && v.whatsapp !== v.phone ? `WhatsApp ${v.whatsapp}` : null].filter(Boolean).join(' · ')}</td><td>{v.open_tasks}</td></tr>)}
    </tbody></table>
      : <p className="muted">{only ? 'No vendors for that trade.' : 'No vendors yet. Add one here, or import them from the "vendors" sheet of the Excel template on a site visit.'}</p>}
    <p className="mt-3 text-xs text-muted">A vendor can only be added to a task in a trade they are set up for. In each trade, they can design, supply, install or maintain.</p>
    {edit ? <Dialog title="Add a vendor" open={adding} onClose={() => setAdding(false)}>
      <form className="grid" onSubmit={async (e) => {
        e.preventDefault();
        const out = await act.run(() => post<{ ok: string; id: number }>('/vendors', formValues(e.currentTarget)));
        if (out) { setAdding(false); navigate(`/vendors/${out.id}?ok=${encodeURIComponent(out.ok)}`); }
      }}>
        <ErrorBox msg={act.error} />
        <VendorFields f={{}} withActive={false} />
        <Choice name="trade_id" label="First trade" options={trades.map((t) => [String(t.id), t.name] as [string, string])} blank="Add trades later" />
        <div><span className="small">Scope in that trade</span><DoesBoxes /></div><div><button disabled={act.busy}>Add vendor</button></div></form>
    </Dialog> : null}
  </>;
}

export function VendorPage() {
  const { vendor: v, trades: vt, missing, tasks } = useLoaderData<typeof vendorLoader>();
  const can = useCan();
  const edit = can.access.vendorList === 'edit';
  const act = useAct();
  const url = `/vendors/${v.id}`;
  const send = (path: string, form?: HTMLFormElement) => act.run(() => post(path, form ? formValues(form) : {}));

  return <>
    <Title>{v.name}</Title>
    <p className="small"><Link to="/vendors">Vendors</Link> /</p><h1>{v.name}{v.is_active ? '' : ' (inactive)'}</h1>
    {act.ok || act.error ? <ActResult act={act} /> : <Flash />}
    <div className="card"><dl><dt>Contact</dt><dd>{[v.contact_person, v.phone, v.whatsapp ? `WhatsApp ${v.whatsapp}` : null, v.email].filter(Boolean).join(' · ') || '—'}</dd>
      <dt>Address</dt><dd>{[v.address, v.city].filter(Boolean).join(', ') || '—'}</dd><dt>GSTIN</dt><dd>{v.gstin ?? '—'}</dd><dt>Notes</dt><dd>{v.notes ?? '—'}</dd></dl>
      {edit ? <details style={{ marginTop: 10 }}><summary className="small">Edit details</summary>
        <form className="grid" style={{ marginTop: 10 }} onSubmit={(e) => { e.preventDefault(); send(url, e.currentTarget); }}>
          <VendorFields f={v} withActive /><div><button disabled={act.busy}>Save changes</button></div></form></details> : null}</div>

    <h2>Trades ({vt.length})</h2>
    <p className="small muted">A trade can't be removed while the vendor is on an open task in that trade.</p>
    {vt.length ? <table><thead><tr><th>Trade</th><th>Scope</th><th></th></tr></thead><tbody>{vt.map((x) => <tr key={x.trade_id}><td>{x.name}</td>
      <td>{edit ? <form style={{ display: 'flex', gap: 10, alignItems: 'center' }} onSubmit={(e) => { e.preventDefault(); send(`${url}/trades/${x.trade_id}`, e.currentTarget); }}>
        <DoesBoxes f={x} /><button className="btn light" disabled={act.busy}>Save</button></form>
        : words(DOES.filter((d) => x[`does_${d}`]).join(', '))}</td>
      <td>{edit ? <button className="btn light" type="button" disabled={act.busy} onClick={() => send(`${url}/trades/${x.trade_id}/remove`)}>Remove</button> : null}</td></tr>)}</tbody></table>
      : <p className="muted">No trades yet. This vendor can't be added to a task that has a trade.</p>}
    {edit && missing.length ? <form key={missing.map((t) => t.id).join()} className="card" style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', marginTop: 10 }}
      onSubmit={(e) => { e.preventDefault(); send(`${url}/trades`, e.currentTarget); }}>
      <select name="trade_id" style={{ maxWidth: 220 }}>{missing.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select><DoesBoxes /><button disabled={act.busy}>Add trade</button></form> : null}

    <h2>Tasks ({tasks.length})</h2>
    {tasks.length ? <table><thead><tr><th>Project</th><th>Task</th><th>Trade</th><th>Role</th><th>Status</th></tr></thead><tbody>
      {tasks.map((k) => <tr key={`${k.code}-${k.task_no}-${k.role}`}><td><Link to={`/projects/${encodeURIComponent(k.code)}`}>{k.code}</Link></td>
        <td><Link to={`/projects/${encodeURIComponent(k.code)}/tasks/${k.task_no}`}>#{k.task_no} {k.name}</Link></td>
        <td>{k.trade ?? ''}</td><td>{ROLE_TEXT[k.role]}</td><td>{words(k.status)}</td></tr>)}</tbody></table>
      : <p className="muted">Not on any tasks yet.</p>}
  </>;
}
