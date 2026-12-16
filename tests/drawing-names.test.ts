import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextDrawingNumber, parseDrawingName } from '../web/lib/drawings-names.ts';

test('a drawing file name gives number, title and revision', () => {
  const cases: [string, ReturnType<typeof parseDrawingName>][] = [
    ['A-101 Living room R0.dwg', { number: 'A-101', title: 'Living room', revision: 'R0' }],
    ['A101_Living-room_Rev2.pdf', { number: 'A-101', title: 'Living-room', revision: 'R2' }],
    ['E-201_Electrical layout_Rev1.pdf', { number: 'E-201', title: 'Electrical layout', revision: 'R1' }],
    ['GF-01 Plan (P1).dwg', { number: 'GF-01', title: 'Plan', revision: 'P1' }],
    ['ID 104 - Kitchen elevations - R3.dwg', { number: 'ID-104', title: 'Kitchen elevations', revision: 'R3' }],
    ['Master bedroom wardrobe.dwg', { number: undefined, title: 'Master bedroom wardrobe', revision: undefined }],
    ['photo.png', { number: undefined, title: 'photo', revision: undefined }],
    ['A-101.dwg', { number: 'A-101', title: 'A-101', revision: undefined }],
    ['Room 2.pdf', { number: undefined, title: 'Room 2', revision: undefined }],
  ];
  for (const [name, want] of cases) assert.deepEqual(parseDrawingName(name), want, name);
});

test('the next drawing number follows the register', () => {
  assert.equal(nextDrawingNumber([]), 'A-101');
  assert.equal(nextDrawingNumber(['A-101', 'A-102']), 'A-103');
  assert.equal(nextDrawingNumber(['ID-01', 'ID-07', 'E-201']), 'ID-08');
  assert.equal(nextDrawingNumber(['free text']), 'A-101');
});
