// Reads site notes written in a simple shorthand. No AI: fixed rules, so the same text always gives
// the same rows, and anything the rules can't read is reported by line instead of guessed.
//
//   Living 14'6 x 12' x 9'6           a room: name, then length x width [x height]  (or "h 9'6" for height)
//   W1 window 4' x 5' sill 2'6        an item in the current room: label and/or element, sizes, keywords
//   beam depth 1'2                    sizes by keyword: sill, lintel, h/height, w/width, l/length, d/depth,
//                                     dia, offset, thk
//   crack high: near balcony door -> fill and repaint     a problem: category [severity][:] text [-> action]
//   Kitchen                           a room name alone switches to that room (or adds it without sizes)
//
// Items and problems can also follow each other on one line, separated by commas or semicolons:
//   Living 14'6 x 12', window W1 4' x 5' sill 2'6, crack near balcony door
// A comma piece that doesn't start an item or a problem is part of the text before it.
// For a window/door/opening "A x B" is width x height; for a wall length x height; for a beam or column
// width x depth. Lines starting with # are ignored.
import { parseLength } from './length.ts';
import { allowed, type Vocab } from './vocab.ts';
import { emptyInput, type IntakeInput, type RowError, type Section } from './intake.ts';

type Tok =
  | { kind: 'len'; raw: string }
  | { kind: 'badlen'; raw: string; error: string }
  | { kind: 'word'; raw: string; w: string }
  | { kind: 'x' } | { kind: 'colon' } | { kind: 'arrow' };

const FT_IN = /\d+(?:\.\d+)?\s*(?:'|′|’|ft\b|feet\b|foot\b)(?:\s*-?\s*\d+(?:\.\d+)?(?:\s+\d+\/\d+)?\s*(?:"|″|”|''|in\b|inch(?:es)?\b)?)?/y;
const INCH = /\d+(?:\.\d+)?(?:\s+\d+\/\d+)?\s*(?:"|″|”|''|in\b|inch(?:es)?\b)/y;
const METRIC = /\d+(?:\.\d+)?\s*(?:mm|cm|m)\b/y;
const NUMBER = /\d+(?:\.\d+)?/y;
const WORD = /[A-Za-z][A-Za-z0-9&/_'-]*/y;

export function tokenize(s: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  const at = (re: RegExp) => { re.lastIndex = i; const m = re.exec(s); return m ? m[0] : null; };
  while (i < s.length) {
    const ch = s[i];
    if (/\s|[.,()]/.test(ch)) { i++; continue; }
    if (s.startsWith('->', i) || ch === '→') { out.push({ kind: 'arrow' }); i += ch === '→' ? 1 : 2; continue; }
    if (ch === ':') { out.push({ kind: 'colon' }); i++; continue; }
    // "x" means "by" only right after a length ("4' x 5'", "4'x5'"); otherwise it's a letter ("X9").
    const prev = out.at(-1);
    if (/[x×*]/i.test(ch) && (prev?.kind === 'len' || prev?.kind === 'badlen') && (i + 1 >= s.length || /[\s\d]/.test(s[i + 1]))) {
      out.push({ kind: 'x' }); i++; continue;
    }
    const len = at(FT_IN) ?? at(INCH) ?? at(METRIC);
    if (len) { push(len.trim()); i += len.length; continue; }
    const num = at(NUMBER);
    if (num) {
      // Small bare numbers are part of names ("Bedroom 2"); big ones are millimetres.
      if (/^\d+$/.test(num) && Number(num) < 100) out.push({ kind: 'word', raw: num, w: num });
      else push(num);
      i += num.length;
      continue;
    }
    const word = at(WORD);
    if (word) { out.push({ kind: 'word', raw: word, w: word.toLowerCase().replace(/'s$/, '') }); i += word.length; continue; }
    i++;
  }
  return out;

  function push(raw: string) {
    const r = parseLength(raw);
    out.push('mm' in r ? { kind: 'len', raw } : { kind: 'badlen', raw, error: r.error });
  }
}

// ---------------------------------------------------------------- words the rules know

const ELEMENT_WORDS: Record<string, string> = {
  window: 'window', windows: 'window', win: 'window', door: 'door', doors: 'door', opening: 'opening', openings: 'opening',
  wall: 'wall', walls: 'wall', ceiling: 'ceiling', floor: 'floor', beam: 'beam', beams: 'beam', column: 'column', col: 'column',
  pillar: 'column', niche: 'niche', shaft: 'shaft', duct: 'shaft', fixture: 'fixture',
};
const LABEL = /^(w|d|o|op|b|c|col|n|s|v)\d+[a-z]?$/i;
const LABEL_ELEMENT: Record<string, string> = { w: 'window', v: 'window', d: 'door', o: 'opening', op: 'opening', b: 'beam', c: 'column', col: 'column', n: 'niche', s: 'shaft' };
const DEFAULT_ORDER: Record<string, string[]> = {
  window: ['width', 'height', 'depth'], door: ['width', 'height', 'depth'], opening: ['width', 'height', 'depth'],
  niche: ['width', 'height', 'depth'], fixture: ['width', 'height', 'depth'], wall: ['length', 'height', 'thickness'],
  beam: ['width', 'depth'], column: ['width', 'depth'], shaft: ['length', 'width', 'depth'],
  floor: ['length', 'width'], ceiling: ['length', 'width'], other: ['length', 'width', 'height'],
};
const KEYWORDS: Record<string, string> = {
  sill: 'sill_height', lintel: 'lintel_height', h: 'height', ht: 'height', height: 'height', w: 'width', wd: 'width', width: 'width',
  l: 'length', len: 'length', length: 'length', d: 'depth', dp: 'depth', depth: 'depth', dia: 'diameter', diameter: 'diameter',
  offset: 'offset', off: 'offset', thk: 'thickness', thick: 'thickness', thickness: 'thickness',
};
const CATEGORY_WORDS: Record<string, string> = {
  crack: 'crack', cracks: 'crack', cracked: 'crack', damp: 'damp_seepage', dampness: 'damp_seepage', seepage: 'damp_seepage',
  leak: 'leak', leaks: 'leak', leakage: 'leak', leaking: 'leak', structural: 'structural', electrical: 'electrical',
  plumbing: 'plumbing', damage: 'surface_damage', damaged: 'surface_damage', broken: 'surface_damage', chipped: 'surface_damage',
  surface: 'surface_damage', uneven: 'uneven_floor', pest: 'pest', pests: 'pest', termite: 'pest', termites: 'pest',
  existing: 'existing_fixture', note: 'other', other: 'other',
};
const SEVERITY_WORDS: Record<string, string> = {
  low: 'low', minor: 'low', medium: 'medium', med: 'medium', moderate: 'medium', high: 'high', major: 'high', serious: 'high',
  critical: 'critical', urgent: 'critical', severe: 'critical',
};

type Kind = 'space' | 'item' | 'problem' | 'more';

function kindOf(toks: Tok[], lineStart: boolean): Kind {
  const first = toks[0];
  if (!first) return 'more';
  if (first.kind === 'word') {
    // "crack: 2' long" is a problem; "Electrical room 10' x 8'" is a room (sizes, no colon).
    const hasColon = toks.some((t) => t.kind === 'colon');
    const hasSizes = toks.some((t) => t.kind === 'len' || t.kind === 'badlen' || t.kind === 'x');
    if (CATEGORY_WORDS[first.w] && (hasColon || !hasSizes)) return 'problem';
    if (LABEL.test(first.raw) || ELEMENT_WORDS[first.w]) return 'item';
  }
  return lineStart ? 'space' : 'more';
}

export interface ShorthandResult { input: IntakeInput; errors: RowError[]; assumptions: string[] }

/** existingSpaces: lower-cased name → name, for rooms already in the project. */
export function parseShorthand(text: string, vocab: Vocab, existingSpaces: Map<string, string>): ShorthandResult {
  const input = emptyInput();
  const errors: RowError[] = [];
  const assumptions: string[] = [];
  const err = (section: Section, line: number, message: string, field?: string) => errors.push({ section, row: line, field, message });
  const knownSpaces = new Map(existingSpaces);
  let current: string | null = null;
  const elementTypes = allowed(vocab, 'measurement.element_type');

  // Lines → pieces; a piece that starts nothing new is glued back onto the one before it.
  const segments: { line: number; text: string; kind: Kind }[] = [];
  text.split(/\r?\n/).forEach((lineText, idx) => {
    if (/^\s*(#|$)/.test(lineText)) return;
    lineText.split(/[,;]/).forEach((piece, p) => {
      if (!piece.trim()) return;
      const kind = kindOf(tokenize(piece), p === 0);
      const prev = segments.at(-1);
      if (kind === 'more' && prev && prev.line === idx + 1) prev.text += `,${piece}`;
      else segments.push({ line: idx + 1, text: piece.trim(), kind: kind === 'more' ? 'space' : kind });
    });
  });

  for (const seg of segments) {
    const toks = tokenize(seg.text);
    for (const t of toks) if (t.kind === 'badlen') err(seg.kind === 'space' ? 'spaces' : 'measurements', seg.line, t.error);
    if (seg.kind === 'problem') problem(seg.line, seg.text);
    else if (seg.kind === 'item') item(seg.line, toks);
    else space(seg.line, toks);
  }
  return { input, errors, assumptions };

  function space(line: number, toks: Tok[]) {
    const nameParts: string[] = [];
    let i = 0;
    const isHeightKey = (k: number) => toks[k].kind === 'word' && KEYWORDS[(toks[k] as { w: string }).w] === 'height' && toks[k + 1]?.kind === 'len';
    while (i < toks.length && toks[i].kind === 'word' && !isHeightKey(i)) nameParts.push((toks[i++] as { raw: string }).raw);
    const name = nameParts.join(' ');
    if (!name) { err('spaces', line, 'a room line must start with the room name'); return; }
    const sizes: string[] = [];
    let height: string | null = null;
    const notes: string[] = [];
    for (; i < toks.length; i++) {
      const t = toks[i];
      if (t.kind === 'len' && (sizes.length === 0 || toks[i - 1]?.kind === 'x')) sizes.push(t.raw);
      else if (t.kind === 'word' && KEYWORDS[t.w] === 'height' && toks[i + 1]?.kind === 'len') height = (toks[++i] as { raw: string }).raw;
      else if (t.kind === 'word') notes.push(t.raw);
      else if (t.kind === 'len') err('spaces', line, `what is ${t.raw}? Write room sizes as length x width [x height]`);
    }
    if (sizes.length === 1 && !errors.some((e) => e.row === line)) err('spaces', line, `"${name} ${sizes[0]}": give length x width`);
    if (sizes.length > 3) err('spaces', line, 'a room takes at most length x width x height');
    const key = name.toLowerCase();
    const hasSizes = sizes.length > 0 || height != null;
    if (!hasSizes && knownSpaces.has(key)) { current = knownSpaces.get(key)!; return; }
    if (!hasSizes) assumptions.push(`line ${line}: "${name}" is a new room with no sizes (check the spelling if you meant an existing one)`);
    input.spaces.push({ row: line, name, length: sizes[0], width: sizes[1], height: sizes[2] ?? height, notes: notes.join(' ') || null });
    knownSpaces.set(key, name);
    current = name;
  }

  function item(line: number, toks: Tok[]) {
    let label: string | null = null;
    let element: string | null = null;
    let i = 0;
    for (; i < Math.min(2, toks.length); i++) {
      const t = toks[i];
      if (t.kind !== 'word') break;
      if (!label && LABEL.test(t.raw)) label = t.raw.toUpperCase();
      else if (!element && ELEMENT_WORDS[t.w]) element = ELEMENT_WORDS[t.w];
      else break;
    }
    if (!element && label) element = LABEL_ELEMENT[label.match(/^[a-z]+/i)![0].toLowerCase()] ?? null;
    if (!element || !elementTypes.includes(element)) { err('measurements', line, `can't tell what "${label ?? ''}" is: add window, door, beam...`, 'element_type'); return; }
    const order = DEFAULT_ORDER[element] ?? DEFAULT_ORDER.other;
    const dims = new Map<string, string>();
    const notes: string[] = [];
    const add = (dimension: string, raw: string) => {
      if (dims.has(dimension)) err('measurements', line, `${dimension} is given twice`, 'dimension');
      dims.set(dimension, raw);
    };
    let group = 0;
    for (; i < toks.length; i++) {
      const t = toks[i];
      if (t.kind === 'len') {
        const inGroup = group > 0 && toks[i - 1]?.kind === 'x';
        const startsGroup = toks[i + 1]?.kind === 'x';
        if (inGroup || startsGroup) {
          if (group >= order.length) { err('measurements', line, `too many sizes for a ${element}`); continue; }
          add(order[group++], t.raw);
        } else if (element === 'ceiling') add('height', t.raw);
        else err('measurements', line, `what is ${t.raw}? Write sizes as A x B, or name them (sill, h, w, depth...)`, 'dimension');
      } else if (t.kind === 'word' && KEYWORDS[t.w] && toks[i + 1]?.kind === 'len') {
        add(KEYWORDS[t.w], (toks[++i] as { raw: string }).raw);
      } else if (t.kind === 'word') notes.push(t.raw);
    }
    if (dims.size === 0) {
      if (!errors.some((e) => e.row === line)) err('measurements', line, `no sizes for ${[element, label].filter(Boolean).join(' ')}`);
      return;
    }
    for (const [dimension, value] of dims) {
      input.measurements.push({ row: line, space: current, element_type: element, element_label: label, dimension, value, notes: notes.join(' ') || null });
    }
  }

  function problem(line: number, textIn: string) {
    const [main, action] = textIn.split(/->|→/);
    const words = main.replace(':', ' ').split(/\s+/).filter(Boolean);
    const category = CATEGORY_WORDS[words[0].toLowerCase()];
    const sevIdx = words.findIndex((w) => SEVERITY_WORDS[w.toLowerCase()]);
    let severity: string;
    if (sevIdx >= 0) { severity = SEVERITY_WORDS[words[sevIdx].toLowerCase()]; words.splice(sevIdx, 1); }
    else { severity = 'medium'; assumptions.push(`line ${line}: no severity given for "${words.join(' ')}", set to medium`); }
    input.observations.push({
      row: line, space: current, category, severity,
      description: words.join(' '), location_detail: null, action_needed: action?.trim() || null,
    });
  }
}
