import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseLength, formatFtIn } from '../scripts/lib/length.ts';

const mm = (s: string) => {
  const r = parseLength(s);
  return 'mm' in r ? r.mm : r.error;
};

test('feet and inches in the ways people type them', () => {
  for (const s of [`14'6`, `14'6"`, `14' 6"`, `14'-6"`, `14 ft 6 in`, `14ft6in`, `14′6″`, `14' 6''`]) assert.equal(mm(s), 4420, s);
  assert.equal(mm(`12'`), 3658);
  assert.equal(mm(`2'6`), 762);
  assert.equal(mm(`4'`), 1219);
  assert.equal(mm(`14.5'`), 4420);
  assert.equal(mm(`14'6 1/2"`), 4432);
  assert.equal(mm(`6"`), 152);
  assert.equal(mm(`30 in`), 762);
});

test('metric and bare millimetres', () => {
  assert.equal(mm('4420'), 4420);
  assert.equal(mm('4420mm'), 4420);
  assert.equal(mm('442 cm'), 4420);
  assert.equal(mm('4.42m'), 4420);
});

test('unclear input is refused with a reason', () => {
  assert.match(mm('14') as string, /no unit/);
  assert.match(mm(`14'13"`) as string, /under 12/);
  assert.match(mm('about 4m') as string, /could not be read as a length/);
  assert.match(mm('') as string, /empty/);
});

test('mm back to feet-inches for previews', () => {
  assert.equal(formatFtIn(4420), `14' 6"`);
  assert.equal(formatFtIn(762), `2' 6"`);
});
