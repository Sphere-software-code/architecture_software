// Pieces the drawings and files screens share: the Register / Files switch, the revision pill and its styles.
import { Link } from 'react-router';
import { STATUS_TEXT } from '../../../../web/lib/drawings-names.ts';
import { words } from '../../ui.tsx';

/** The revision pill's styles (the old register page's own <style>). */
export const RevStyles = () => <style>{`.rv{display:inline-flex;align-items:center;gap:6px;font-size:12.5px;font-weight:500;padding:2px 8px;border-radius:999px;background:var(--fill);color:var(--muted);white-space:nowrap}
.rv::before{content:"";width:6px;height:6px;border-radius:50%;background:currentColor}
.rv.for_review{background:var(--wait-soft);color:var(--wait)}.rv.approved{background:var(--accent-soft);color:var(--accent)}
.rv.issued_for_construction{background:var(--ok);color:#fff}.rv.superseded{text-decoration:line-through}
.behind{color:var(--warn);font-weight:600}`}</style>;

export const RevPill = ({ status }: { status: string }) => <span className={`rv ${status}`}>{STATUS_TEXT[status] ?? words(status)}</span>;

/** Drawings and Files share the Drawings tab: a two-link switch under the title. */
export const DrawingsSwitch = ({ base, on, nFiles }: { base: string; on: 'drawings' | 'files'; nFiles?: number }) => <nav className="subnav">
  <Link to={`${base}/drawings`} aria-current={on === 'drawings' ? 'page' : undefined}>Register</Link>
  <Link to={`${base}/files`} aria-current={on === 'files' ? 'page' : undefined}>Files{nFiles != null ? <> <span className="count">{nFiles}</span></> : null}</Link></nav>;

/** A file's preview state as a pill. */
const STATUS: Record<string, [string, string]> = {
  none: ['not started', 'tone-muted'], pending: ['preparing preview', 'tone-wait'], ready: ['preview ready', 'tone-ok'],
  failed: ['preview failed', 'tone-late'], not_supported: ['no preview for this type', 'tone-muted'],
};
export const FileStatusPill = ({ status }: { status: string }) => <span className={`pill ${STATUS[status]?.[1] ?? ''}`}>{STATUS[status]?.[0] ?? status}</span>;

/** What a file input accepts on the drawing forms. */
export const DRAWING_ACCEPT = '.dwg,.dxf,.pdf,.ifc,.png,.jpg,.jpeg';

/** The address of a file's bytes (the API serves them; the gate judges them like the old file addresses). */
export const fileUrl = (base: string, id: number, what: 'original' | 'preview' | 'thumb') => `/api${base}/files/${id}/${what}`;
