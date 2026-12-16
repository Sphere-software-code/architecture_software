// A task's fields, for the add form (Tasks) and the edit form (a task's page). Same fields and wording as the old pages.
import { Choice, Field, TextArea, words } from '../../ui.tsx';

export type Member = { id: number; full_name: string; project_role: string };
export type Lists = { stages: { id: number; name: string }[]; trades: { id: number; name: string }[]; rooms: { id: number; name: string }[]; team: Member[] };
type Val = string | number | null | undefined;

const opts = (rows: { id: number; name: string }[]) => rows.map((r) => [String(r.id), r.name] as [string, string]);

export function TaskFields({ lists: l, f: values, full }: { lists: Lists; f: Record<string, unknown>; full: boolean }) {
  const f = values as Record<string, Val>;
  const team = l.team.map((m) => [String(m.id), `${m.full_name} (${words(m.project_role)})`] as [string, string]);
  return <>
    <Field name="name" label="Task" value={f.name} required placeholder="Electrical rough-in" />
    <Choice name="stage_id" label="Stage" options={opts(l.stages)} value={f.stage_id} blank="" />
    <Choice name="trade_id" label="Trade" options={opts(l.trades)} value={f.trade_id} blank="(no trade)" />
    <Choice name="space_id" label="Room" options={opts(l.rooms)} value={f.space_id} blank="(whole project)" />
    <Choice name="owner_person_id" label="Owner (gets the alerts)" options={team} value={f.owner_person_id}
      blank={team.length ? '(none: project leads get the alerts)' : '(nobody on the team yet)'} />
    <Field name="planned_start" label="Planned start" type="date" value={f.planned_start} />
    <Field name="planned_end" label="Planned end" type="date" value={f.planned_end} />
    {full ? <><Field name="actual_start" label="Actual start" type="date" value={f.actual_start} />
      <Field name="actual_end" label="Actual end" type="date" value={f.actual_end} /></> : null}
    <TextArea name="description" label="What it involves" value={f.description} />
    {full ? <TextArea name="notes" label="Notes" value={f.notes} /> : null}
  </>;
}
