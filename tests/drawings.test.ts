// The drawings screen's revision code suggestion (the GFC rule itself is tested in rules.test.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextRevisionCode } from '../web/lib/drawings-names.ts';

test('suggests the next revision code', () => {
  assert.equal(nextRevisionCode(null), 'R0');
  assert.equal(nextRevisionCode('R0'), 'R1');
  assert.equal(nextRevisionCode('P9'), 'P10');
  assert.equal(nextRevisionCode('Rev 2'), 'Rev 3');
  assert.equal(nextRevisionCode('A'), '');
});
