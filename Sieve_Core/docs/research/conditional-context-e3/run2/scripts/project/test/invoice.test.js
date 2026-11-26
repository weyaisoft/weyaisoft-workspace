'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { parseInvoice, totals } = require('../src/invoice');

test('parseInvoice reads lines and counts bad ones', () => {
  const { lines, skipped } = parseInvoice('Pens,3,120\nbad line\nPaper,1,999\n');
  assert.strictEqual(lines.length, 2);
  assert.strictEqual(skipped, 1);
  assert.deepStrictEqual(lines[0], { description: 'Pens', quantity: 3, unitCents: 120 });
});

test('totals adds up cents and items', () => {
  const { lines } = parseInvoice('Pens,3,120\nPaper,1,999');
  assert.deepStrictEqual(totals(lines), { subtotalCents: 1359, itemCount: 4 });
});
