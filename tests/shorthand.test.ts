// The shorthand rules for pasted notes (no database writes; reads the allowed values only).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { pool } from './helpers.ts';
import { loadVocab } from '../scripts/lib/vocab.ts';
import { parseShorthand } from '../scripts/lib/shorthand.ts';

after(() => pool.end());
const vocab = await loadVocab(pool);
const parse = (text: string, existing: string[] = []) =>
  parseShorthand(text, vocab, new Map(existing.map((n) => [n.toLowerCase(), n])));

test('the one-line example: room, window with three sizes, problem', () => {
  const r = parse(`Living 14'6 x 12', window W1 4' x 5' sill 2'6, crack near balcony door`);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.input.spaces.map((s) => [s.name, s.length, s.width]), [['Living', `14'6`, `12'`]]);
  assert.deepEqual(r.input.measurements.map((m) => [m.space, m.element_type, m.element_label, m.dimension, m.value]), [
    ['Living', 'window', 'W1', 'width', `4'`], ['Living', 'window', 'W1', 'height', `5'`], ['Living', 'window', 'W1', 'sill_height', `2'6`],
  ]);
  assert.deepEqual(r.input.observations.map((o) => [o.space, o.category, o.severity, o.description]),
    [['Living', 'crack', 'medium', 'crack near balcony door']]);
  assert.match(r.assumptions[0], /no severity given/);
});

test('one item per line, keywords, labels, heights, severities and actions', () => {
  const r = parse([
    `# Flat 4B, first visit`,
    `Master bed 13' x 11'6" h 9'6`,
    `D1 3' x 7'`,
    `beam depth 1'2 near window`,
    `damp high: outer wall behind wardrobe -> treat before putty`,
    `Bedroom 2 3350 x 3000`,
    `ceiling 9'`,
    `Electrical room 6' x 4'`,
    `Kitchen`,
    `leak: under sink, needs new trap`,
  ].join('\n'), ['Kitchen']);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.input.spaces.map((s) => [s.row, s.name, s.length, s.width, s.height]), [
    [2, 'Master bed', `13'`, `11'6"`, `9'6`], [6, 'Bedroom 2', '3350', '3000', null], [8, 'Electrical room', `6'`, `4'`, null],
  ]);
  assert.deepEqual(r.input.measurements.map((m) => [m.row, m.space, m.element_type, m.element_label, m.dimension, m.value, m.notes]), [
    [3, 'Master bed', 'door', 'D1', 'width', `3'`, null], [3, 'Master bed', 'door', 'D1', 'height', `7'`, null],
    [4, 'Master bed', 'beam', null, 'depth', `1'2`, 'near window'],
    [7, 'Bedroom 2', 'ceiling', null, 'height', `9'`, null],
  ]);
  assert.deepEqual(r.input.observations.map((o) => [o.row, o.space, o.category, o.severity, o.description, o.action_needed]), [
    [5, 'Master bed', 'damp_seepage', 'high', 'damp outer wall behind wardrobe', 'treat before putty'],
    [10, 'Kitchen', 'leak', 'medium', 'leak under sink, needs new trap', null],
  ]);
});

test('what the rules cannot read is reported by line, never guessed', () => {
  const r = parse([`Living 14'6`, `W1 4'`, `beam 1'2`, `Hall 12' x 10'13`, `door 3' x 7'6 x 4" x 2'`].join('\n'));
  assert.deepEqual(r.errors.map((e) => [e.row, e.message.slice(0, 30)]), [
    [1, `"Living 14'6": give length x w`],
    [2, `what is 4'? Write sizes as A x`],
    [3, `what is 1'2? Write sizes as A `],
    [4, `"10'13": inches must be under `],
    [5, 'too many sizes for a door'],
  ]);
});
