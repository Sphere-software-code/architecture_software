// Design files: the project's uploads as tiles (with "Add files"), and one file's page with its preview: a picture,
// the DXF viewer (DWG and DXF) or the 3D viewer (IFC). Previews are made in the background; while one is being made
// the page looks again every few seconds, as the old pages did.
import { useEffect, useRef } from 'react';
import { Link, useLoaderData, useNavigate, useRevalidator, type LoaderFunctionArgs } from 'react-router';
import { load, post } from '../../api.ts';
import { ActResult, Title, fmtTime, projectBase, useAct, useCan, useProject } from '../../ui.tsx';
import { DrawingsSwitch, FileStatusPill, fileUrl } from './common.tsx';

const ACCEPT = '.dwg,.dxf,.pdf,.ifc,.jpg,.jpeg,.png,.webp,.gif,.tif,.tiff,.heic,.heif,.skp,.rvt,.rfa,.3dm,.pln,.xlsx,.docx,.zip,*/*';

type FileRow = {
  id: number; original_filename: string; ext: string; kind: string; kind_text: string; size: string; preview_status: string;
  has_thumb: boolean; uploaded_by: string | null; uploaded_at: string | null;
};
type ListData = { files: FileRow[]; maxMb: number };
type FileData = {
  file: FileRow & { preview_kind: string | null; preview_note: string | null; storage_key: string; sha256: string };
  usedBy: { id: number; number: string; title: string; revision_code: string }[];
};

export const filesLoader = ({ params, request }: LoaderFunctionArgs) => load<ListData>(`/projects/${encodeURIComponent(params.code ?? '')}/files`, request);
export const fileLoader = ({ params, request }: LoaderFunctionArgs) =>
  load<FileData>(`/projects/${encodeURIComponent(params.code ?? '')}/files/${encodeURIComponent(params.id ?? '')}`, request);

/** While a preview is being made: look again after `ms` (each new answer starts a new wait). */
function useLookAgain(waiting: boolean, ms: number, data: unknown) {
  const rv = useRevalidator();
  useEffect(() => {
    if (!waiting) return;
    const t = setTimeout(() => { void rv.revalidate(); }, ms);
    return () => clearTimeout(t);
  }, [waiting, ms, data]);
}

export function Files() {
  const data = useLoaderData<typeof filesLoader>();
  const { files, maxMb } = data;
  const p = useProject();
  const can = useCan();
  const act = useAct();
  const base = projectBase(p);
  const edit = can.edit('drawings');
  useLookAgain(files.some((f) => f.preview_status === 'pending'), 4000, data);
  return <>
    <Title>{`Files ${p.code}`}</Title>
    <h1>Files</h1>
    <DrawingsSwitch base={base} on="files" nFiles={files.length} />
    <ActResult act={act} />
    {edit ? <form key={act.ok ?? ''} className="sheet mb-5 flex flex-wrap items-end gap-3 p-4" onSubmit={(e) => {
      e.preventDefault();
      void act.run(() => post(`${base}/files`, new FormData(e.currentTarget)));
    }}>
      <label className="min-w-0 flex-1">Add files <span className="font-normal text-muted">(DWG, DXF, PDF, IFC, photos, or anything else; up to {maxMb} MB at a time)</span>
        <input type="file" name="files" multiple required accept={ACCEPT} className="mt-1 block w-full" /></label>
      <div><button disabled={act.busy}>{act.busy ? 'Uploading…' : 'Upload'}</button></div></form> : null}
    {files.length ? <div className="files">{files.map((f) => <Link key={f.id} className="file" to={`${base}/files/${f.id}`}>
      <span className="thumb">{f.has_thumb ? <img src={fileUrl(base, f.id, 'thumb')} alt="" loading="lazy" /> : <span className="ext">{f.ext}</span>}</span>
      <span className="name">{f.original_filename}</span>
      <span className="meta">{f.kind_text} · {f.size}</span>
      <span className="meta"><FileStatusPill status={f.preview_status} /></span>
      <span className="meta">{f.uploaded_by ?? 'someone'} · {fmtTime(f.uploaded_at)}</span></Link>)}</div>
      : <div className="sheet px-4 py-3.5 text-[14px] text-muted">No files yet.{edit ? ' Upload drawings, PDFs, models and site photos above.' : ''}</div>}
  </>;
}

export function FilePage() {
  const data = useLoaderData<typeof fileLoader>();
  const { file: f, usedBy } = data;
  const p = useProject();
  const can = useCan();
  const act = useAct();
  const navigate = useNavigate();
  const base = projectBase(p);
  const edit = can.edit('drawings');
  const kind = f.kind;
  useLookAgain(f.preview_status === 'pending', 3000, data);

  let view = null;
  if (f.preview_status === 'ready' && f.preview_kind === 'image') {
    view = <a href={fileUrl(base, f.id, 'preview')} target="_blank" rel="noopener"><img className="preview-img" src={fileUrl(base, f.id, 'preview')} alt={f.original_filename} /></a>;
  } else if (f.preview_status === 'ready' && f.preview_kind === 'dxf') {
    view = <><Viewer kind="dxf" url={fileUrl(base, f.id, 'preview')} />
      <p className="mt-2 text-[13px] text-muted">Scroll to zoom, drag to move.{kind === 'dwg' ? ' Drawn from a DXF that LibreDWG made from the DWG; the original is unchanged.' : ''}</p></>;
  } else if (f.preview_status === 'ready' && f.preview_kind === 'ifc') {
    view = <><Viewer kind="ifc" url={fileUrl(base, f.id, 'preview')} />
      <p className="mt-2 text-[13px] text-muted">Drag to turn, right-drag to move, scroll to zoom.</p></>;
  } else if (f.preview_status === 'pending') {
    view = <div className="sheet px-4 py-6 text-center text-muted">Making the preview…</div>;
  } else if (f.preview_status === 'not_supported') {
    view = <div className="sheet px-4 py-4 text-[14px]">This site can't show this type of file. It is kept exactly as uploaded: download it to open it in its own program.
      <p className="mb-0 mt-2 text-[13px] text-muted">A paid service could show more types: Autodesk's APS Model Derivative turns DWG, SketchUp, IFC, Revit and PDF files into its web viewer (see docs/FILES.md).</p></div>;
  } else if (f.preview_status === 'failed') {
    view = <div className="sheet px-4 py-4 text-[14px]"><b>The preview could not be made.</b> The original is safe: download it below.</div>;
  }

  return <>
    <Title>{f.original_filename}</Title>
    <p className="small crumb"><Link to={`${base}/files`}>Files</Link> /</p>
    <h1 className="break-all">{f.original_filename}</h1>
    <ActResult act={act} />
    <div className="mb-4 flex flex-wrap items-center gap-2 text-[14px]"><FileStatusPill status={f.preview_status} />
      <span className="text-muted">{f.kind_text} · {f.size} · {f.uploaded_by ?? 'someone'}, {fmtTime(f.uploaded_at)}</span>
      <a className="btn light ml-auto" href={fileUrl(base, f.id, 'original')}>Download original</a>
      {edit && !usedBy.length && ['dwg', 'dxf', 'pdf', 'ifc', 'image'].includes(kind) ? <form className="m-0" onSubmit={async (e) => {
        e.preventDefault();
        const out = await act.run(() => post<{ ok: string; id: number }>(`${base}/drawings/from-file/${f.id}`));
        if (out) navigate(`${base}/drawings/${out.id}?ok=${encodeURIComponent(out.ok)}`);
      }}><button disabled={act.busy} title="Put it on the drawings register: number and title from the file name">Make it a drawing</button></form> : null}
      {edit && ['failed', 'ready'].includes(f.preview_status) && kind !== 'other' ? <form className="m-0" onSubmit={(e) => {
        e.preventDefault();
        void act.run(() => post(`${base}/files/${f.id}/retry`));
      }}><button className="btn light" disabled={act.busy} title="Make the preview again">Make preview again</button></form> : null}</div>
    {view}
    {f.preview_note ? <details className="sheet mt-4 p-4" open={f.preview_status === 'failed'}><summary className="cursor-pointer text-[14px] font-medium">{f.preview_status === 'failed' ? 'What went wrong' : 'Notes from the conversion (what may look wrong)'}</summary>
      <pre className="mt-2 mb-0 whitespace-pre-wrap text-[12.5px] text-muted">{f.preview_note}</pre></details> : null}
    <div className="sheet mt-4 p-4 text-[13px] text-muted"><div>Stored as <code className="break-all">{f.storage_key}</code></div><div>SHA-256 <code className="break-all">{f.sha256}</code></div>
      {usedBy.length ? <div className="mt-1">Used by {usedBy.map((d, i) => <span key={`${d.id}-${d.revision_code}`}>{i ? ', ' : ''}<Link to={`${base}/drawings/${d.id}`}>{d.number} {d.revision_code}</Link></span>)}</div> : null}</div>
  </>;
}

/**
 * The in-browser viewers, as the old page loaded them: /viewer/dxf.js or /viewer/ifc.js (built by `npm run client`,
 * not bundled into the app) look for <div id="cad"> or <div id="ifc"> when they run, so the div is made here first and
 * the script added after it. Leaving the page removes both and lets go of the drawing's WebGL context.
 */
function Viewer({ kind, url }: { kind: 'dxf' | 'ifc'; url: string }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const host = box.current;
    if (!host) return;
    const el = document.createElement('div');
    el.className = 'viewer';
    el.id = kind === 'dxf' ? 'cad' : 'ifc';
    el.dataset.url = url;
    if (kind === 'dxf') el.dataset.font = '/viewer/font.ttf';
    const msg = document.createElement('p');
    msg.className = 'viewer-msg';
    msg.textContent = kind === 'dxf' ? 'Loading the drawing…' : 'Loading the model…';
    el.append(msg);
    host.append(el);
    const script = document.createElement('script');
    script.src = `/viewer/${kind}.js`;
    document.body.append(script);
    return () => {
      script.remove();
      el.id = '';
      for (const canvas of host.querySelectorAll('canvas')) {
        const gl = (canvas.getContext('webgl2') ?? canvas.getContext('webgl')) as WebGLRenderingContext | null;
        gl?.getExtension('WEBGL_lose_context')?.loseContext();
      }
      host.replaceChildren();
    };
  }, [kind, url]);
  return <div ref={box} />;
}
