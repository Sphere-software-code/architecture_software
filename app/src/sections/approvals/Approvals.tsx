// A project's approvals (migration 014): ask the client or a team member to sign off on a task or a drawing revision,
// then record the answer. Waiting ones first, then the answered ones. A client sign-off step is completed only once
// its newest approval is approved; the database keeps that rule and the rest (answers are final, revisions follow).
import { useState } from 'react';
import { Link, useLoaderData, useSearchParams, type LoaderFunctionArgs } from 'react-router';
import { load, post } from '../../api.ts';
import { ActResult, AddButton, Choice, Dialog, ErrorBox, Field, Label, TextArea, Title, Toolbar, fmtTime, formValues, projectBase, useAct, useAddDialog, useCan, useProject } from '../../ui.tsx';

export type Approval = {
  id: number; title: string; status: string; notes: string | null; decision_note: string | null; requested_at: string; decided_at: string | null;
  approver_kind: string; approver: string; asked_by: string | null; answered_by: string | null;
  task_no: number | null; task_name: string | null; task_status: string | null;
  drawing_id: number | null; drawing_number: string | null; drawing_title: string | null; revision_code: string | null; revision_status: string | null;
};
type Form = { tasks: [string, string][]; revisions: [string, string][]; approvers: [string, string][]; today: string };
type Data = { approvals: Approval[]; unasked: { task_no: number; name: string; status: string; why: string }[]; form: Form | null };

export const approvalsLoader = ({ params, request }: LoaderFunctionArgs) => load<Data>(`/projects/${encodeURIComponent(params.code ?? '')}/approvals`, request);

/** An approval's status as a pill. */
const STATUS: Record<string, [string, string]> = {
  pending: ['Waiting for answer', 'tone-wait'], approved: ['Approved', 'tone-ok'], changes_requested: ['Changes requested', 'tone-info'],
  rejected: ['Rejected', 'tone-late'], withdrawn: ['Withdrawn', 'tone-plain'],
};
export const ApprovalPill = ({ status }: { status: string }) => <span className={`pill ${STATUS[status]?.[1] ?? 'tone-plain'}`}>{STATUS[status]?.[0] ?? status}</span>;

/** What an approval is for, as a link: the task or the drawing. */
function ForWhat({ a, base }: { a: Approval; base: string }) {
  if (a.task_no) return <Link to={`${base}/tasks/${a.task_no}`}>#{a.task_no} {a.task_name}</Link>;
  if (a.drawing_id) return <Link to={`${base}/drawings/${a.drawing_id}`}>{a.drawing_number} {a.revision_code} · {a.drawing_title}</Link>;
  return <span className="text-muted">Nothing in particular</span>;
}

export function Approvals() {
  const d = useLoaderData<typeof approvalsLoader>();
  const p = useProject();
  const base = projectBase(p);
  const can = useCan();
  const edit = can.edit('approvals') && d.form != null;
  const act = useAct();
  const [q] = useSearchParams();
  const [asking, setAsking] = useAddDialog();
  const [askFor, setAskFor] = useState(q.get('for') ?? '');
  const [answering, setAnswering] = useState<Approval | null>(null);
  const waiting = d.approvals.filter((a) => a.status === 'pending');
  const answered = d.approvals.filter((a) => a.status !== 'pending');
  const ask = (target: string) => { act.clear(); setAskFor(target); setAsking(true); };
  const withdraw = (a: Approval) => {
    if (confirm(`Withdraw "${a.title}"? It will no longer count, and it can't be undone.`)) act.run(() => post(`${base}/approvals/${a.id}/withdraw`, {}));
  };

  return <>
    <Title>{`Approvals ${p.code}`}</Title>
    <style>{`.apr:target{outline:2px solid var(--accent);outline-offset:2px}`}</style>
    <h1>Approvals</h1>
    <ActResult act={act} />
    <Toolbar left="Ask the client or a team member to sign off, then record their answer here. A client sign-off step can be completed only once its newest approval is approved.">
      {edit ? <AddButton label="Ask for approval" onClick={() => ask('')} /> : null}</Toolbar>

    {d.unasked.length ? <section className="mb-7"><Label text="Needs an approval" n={d.unasked.length} />
      <div className="sheet divide-y divide-line">{d.unasked.map((t) => <div key={t.task_no} className="flex items-center gap-3 px-4 py-3 text-[14px]">
        <div className="min-w-0 flex-1"><Link to={`${base}/tasks/${t.task_no}`} className="font-medium">#{t.task_no} {t.name}</Link>
          <div className="text-[13px] text-muted">Can't be completed yet: {t.why}.</div></div>
        {edit ? <button type="button" className="light" onClick={() => ask(`task:${t.task_no}`)}>Ask for approval</button> : null}</div>)}</div></section> : null}

    <section className="mb-7"><Label text="Waiting for an answer" n={waiting.length} />{waiting.length
      ? <div className="flex flex-col gap-3">{waiting.map((a) => <div key={a.id} id={`a${a.id}`} className="apr sheet p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0"><div className="font-semibold">{a.title}</div>
            <div className="mt-1 text-[14px]"><ForWhat a={a} base={base} /></div>
            <div className="mt-1 text-[13px] text-muted">Approver: <b className="font-medium text-fg">{a.approver}</b> · asked {fmtTime(a.requested_at)}{a.asked_by ? ` by ${a.asked_by}` : ''}</div>
            {a.notes ? <div className="mt-1.5 text-[14px]">{a.notes}</div> : null}</div>
          <div className="flex flex-wrap items-center gap-2 sm:shrink-0"><ApprovalPill status={a.status} />
            {edit ? <><button type="button" onClick={() => { act.clear(); setAnswering(a); }}>Record answer</button>
              <button type="button" className="light" disabled={act.busy} onClick={() => withdraw(a)}>Withdraw</button></> : null}</div>
        </div></div>)}</div>
      : <div className="sheet px-4 py-3.5 text-[14px] text-muted">Nothing is waiting for an answer.</div>}</section>

    <section><Label text="Answered" n={answered.length} />{answered.length
      ? <div className="overflow-x-auto"><table><tbody><tr><th>Approval</th><th>For</th><th>Approver</th><th>Answer</th><th>When</th><th>Note</th></tr>
        {answered.map((a) => <tr key={a.id} id={`a${a.id}`} className="apr"><td><b className="font-medium">{a.title}</b></td><td><ForWhat a={a} base={base} /></td>
          <td>{a.approver}</td><td><ApprovalPill status={a.status} /></td>
          <td className="whitespace-nowrap">{fmtTime(a.decided_at)}{a.answered_by ? <div className="text-[12.5px] text-muted">recorded by {a.answered_by}</div> : null}</td>
          <td>{a.decision_note ?? ''}</td></tr>)}</tbody></table></div>
      : <div className="sheet px-4 py-3.5 text-[14px] text-muted">No answers recorded yet.</div>}</section>

    {edit && d.form ? <>
      <Dialog title="Ask for approval" open={asking} onClose={() => setAsking(false)}><AskForm key={askFor} act={act} base={base} f={d.form} target={askFor} done={() => setAsking(false)} /></Dialog>
      <Dialog title="Record the answer" open={answering != null} onClose={() => setAnswering(null)}>
        {answering ? <AnswerForm act={act} base={base} a={answering} today={d.form.today} done={() => setAnswering(null)} /> : null}</Dialog>
    </> : null}
  </>;
}

type Act = ReturnType<typeof useAct>;

function AskForm({ act, base, f, target, done }: { act: Act; base: string; f: Form; target: string; done: () => void }) {
  return <form className="flex flex-col gap-3" onSubmit={async (e) => {
    e.preventDefault();
    if (await act.run(() => post(`${base}/approvals`, formValues(e.currentTarget)))) done();
  }}>
    <ErrorBox msg={act.error} />
    <label><span className="lbl">For</span>
      <select name="for" defaultValue={target}>
        <option value="">Nothing in particular</option>
        {f.tasks.length ? <optgroup label="Tasks">{f.tasks.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</optgroup> : null}
        {f.revisions.length ? <optgroup label="Drawing revisions">{f.revisions.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</optgroup> : null}
      </select></label>
    <Choice name="approver" label="Who approves" options={f.approvers} value="client" />
    <Field name="title" label="Title" placeholder="Taken from the task or drawing if left empty" />
    <Field name="asked_on" label="Asked on" type="date" value={f.today} max={f.today} />
    <TextArea name="notes" label="What was sent, and how" placeholder="e.g. Layout PDF sent on WhatsApp" />
    <div><button disabled={act.busy}>{act.busy ? 'Saving…' : 'Ask for approval'}</button> <span className="small muted">A team member named as approver is notified.</span></div>
  </form>;
}

function AnswerForm({ act, base, a, today, done }: { act: Act; base: string; a: Approval; today: string; done: () => void }) {
  return <form className="flex flex-col gap-3" onSubmit={async (e) => {
    e.preventDefault();
    if (await act.run(() => post(`${base}/approvals/${a.id}/answer`, formValues(e.currentTarget)))) done();
  }}>
    <ErrorBox msg={act.error} />
    <div className="text-[14px]"><b>{a.title}</b><div className="text-muted">Approver: {a.approver}</div></div>
    <Choice name="status" label="Answer" options={[['approved', 'Approved'], ['changes_requested', 'Changes requested'], ['rejected', 'Rejected']]} value="approved" />
    <Field name="answered_on" label="Answered on" type="date" value={today} max={today} />
    <TextArea name="note" label="Note" placeholder="e.g. Client said yes on WhatsApp; wants the wardrobe moved 300 mm" />
    <div><button disabled={act.busy}>{act.busy ? 'Saving…' : 'Save answer'}</button> <span className="small muted">An answer can't be changed later. For another round, ask again.</span></div>
  </form>;
}
