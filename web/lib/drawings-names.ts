// Drawing numbers, titles and revision codes read from file names (moved from web/drawings.ts). Pure: the server
// uses them to put files on the register, the React add form to fill in its fields when one file is picked.

/** The parts a file's name gives, as written (the title may be empty). */
export function drawingNameParts(fileName: string): { number?: string; title: string; revision?: string } {
  let s = fileName.replace(/\.[a-z0-9]{1,10}$/i, '').replace(/_+/g, ' ').replace(/\s+/g, ' ').trim();
  let revision: string | undefined;
  const rev = /(?:^|[\s\-.(\[]+)(?:rev(?:ision)?\.?\s*-?\s*(\d{1,2})|([RP])\s?-?(\d{1,2}))[)\]]?$/i.exec(s);
  if (rev) {
    revision = rev[1] != null ? `R${Number(rev[1])}` : `${rev[2].toUpperCase()}${Number(rev[3])}`;
    s = s.slice(0, rev.index).trim();
  }
  let number: string | undefined;
  const no = /^([A-Z]{1,3})\s?[-.]?\s?(\d{2,4}[A-Z]?)(?=$|[\s\-.])/i.exec(s);
  if (no) {
    number = `${no[1].toUpperCase()}-${no[2].toUpperCase()}`;
    s = s.slice(no[0].length);
  }
  return { number, title: s.replace(/^[\s\-.:]+|[\s\-.:]+$/g, '').trim(), revision };
}

/**
 * What a file's name says about the drawing: "A-101 Living room R2.dwg" -> A-101, "Living room", R2.
 * Also "A101_Living-room_Rev2.pdf", "GF-01 Plan (P1).dwg". Anything it can't read is simply left out.
 */
export function parseDrawingName(fileName: string): { number?: string; title: string; revision?: string } {
  const r = drawingNameParts(fileName);
  return { number: r.number, title: r.title || r.number || fileName, revision: r.revision };
}

/** The next free number in the register's own pattern: A-101, A-102 → A-103; an empty register starts at A-101. */
export function nextDrawingNumber(numbers: string[]): string {
  const parts = numbers.map((n) => /^([A-Z]{1,3})-(\d+)$/.exec(n)).filter((m): m is RegExpExecArray => !!m);
  if (!parts.length) return 'A-101';
  const counts = new Map<string, number>();
  for (const m of parts) counts.set(m[1], (counts.get(m[1]) ?? 0) + 1);
  const prefix = [...counts].sort((a, b) => b[1] - a[1])[0][0];
  const mine = parts.filter((m) => m[1] === prefix);
  const width = Math.max(...mine.map((m) => m[2].length));
  const next = Math.max(...mine.map((m) => Number(m[2]))) + 1;
  return `${prefix}-${String(next).padStart(width, '0')}`;
}

/** R0 → R1, P2 → P3; anything else gets no suggestion. */
export function nextRevisionCode(last: string | null | undefined): string {
  if (!last) return 'R0';
  const m = /^(.*?)(\d+)$/.exec(last.trim());
  return m ? `${m[1]}${Number(m[2]) + 1}` : '';
}

/** Revision statuses as people read them. */
export const STATUS_TEXT: Record<string, string> = {
  draft: 'Draft', for_review: 'For review', approved: 'Approved',
  issued_for_construction: 'GFC (on site)', superseded: 'Superseded',
};
/** Statuses a person sets by hand; GFC goes through issue_for_construction(), superseded follows from it. */
export const HAND_STATUSES = ['draft', 'for_review', 'approved'];
