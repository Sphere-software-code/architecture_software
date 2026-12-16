// Editing a project's details (owner and project leads: the role gate). The code may change: after saving, the page
// goes to the project's (new) address with "Saved." (ported from web/projects.ts GET+POST /:code/edit).
import { useState } from 'react';
import { useLoaderData, useNavigate, type LoaderFunctionArgs } from 'react-router';
import { projectStatusText } from '../../../../web/shared.ts';
import { ApiError, load, post } from '../../api.ts';
import { Choice, ErrorBox, Field, TextArea, Title, formValues, projectBase } from '../../ui.tsx';

type Data = {
  code: string; money: boolean;
  fields: Record<'code' | 'name' | 'client_id' | 'project_type' | 'status' | 'city' | 'site_address' | 'carpet_area_sqft' | 'budget_amount'
    | 'start_date' | 'target_handover_date' | 'notes', string>;
  clients: { id: number; name: string }[]; types: string[]; statuses: string[];
};

export const editLoader = ({ params, request }: LoaderFunctionArgs) => load<Data>(`/projects/${encodeURIComponent(params.code ?? '')}/edit`, request);

export function EditProject() {
  const { code, money, fields: f, clients, types, statuses } = useLoaderData<typeof editLoader>();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Not useAct: reloading this page's data before moving on would ask for the old code, which may be gone.
  async function save(form: HTMLFormElement) {
    setBusy(true);
    setError(null);
    try {
      const out = await post<{ ok: string; code: string }>(`${projectBase({ code })}/edit`, formValues(form));
      navigate(`${projectBase(out)}?ok=${encodeURIComponent(out.ok)}`);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : `Something went wrong (${(e as Error).message}).`);
    } finally {
      setBusy(false);
    }
  }
  return <>
    <Title>{`Edit ${code}`}</Title>
    <h1>Edit {code}</h1>
    <ErrorBox msg={error} />
    <form className="grid card" onSubmit={(e) => { e.preventDefault(); void save(e.currentTarget); }}>
      <Field name="code" label="Project code (short, unique)" value={f.code} required placeholder="SPH-1" />
      <Field name="name" label="Project name" value={f.name} required placeholder="Sharma residence, Bandra" />
      <Choice name="client_id" label="Client" options={clients.map((c) => [String(c.id), c.name] as [string, string])} value={f.client_id} blank="None" />
      <Field name="new_client" label="Or add a new client" placeholder="Client name" />
      <Choice name="project_type" label="Type" options={types} value={f.project_type || 'residential'} />
      <Choice name="status" label="Status" options={statuses.map((st) => [st, projectStatusText(st)] as [string, string])} value={f.status || 'active'} />
      <Field name="city" label="City" value={f.city} />
      <Field name="site_address" label="Site address" value={f.site_address} />
      <Field name="carpet_area_sqft" label="Carpet area (sq ft)" value={f.carpet_area_sqft} type="number" step="0.01" />
      {money ? <Field name="budget_amount" label="Budget (₹)" value={f.budget_amount} type="number" step="0.01" /> : null}
      <Field name="start_date" label="Start date" value={f.start_date} type="date" />
      <Field name="target_handover_date" label="Target handover" value={f.target_handover_date} type="date" />
      <TextArea name="notes" label="Notes" value={f.notes} />
      <div><button disabled={busy}>{busy ? 'Saving…' : 'Save changes'}</button></div>
    </form>
  </>;
}