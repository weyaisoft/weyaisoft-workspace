'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { formatCents, toCents } = require('../src/money');

test('formatCents formats whole and fractional amounts', () => {
  assert.strictEqual(formatCents(1234), '$12.34');
  assert.strictEqual(formatCents(5), '$0.05');
  assert.strictEqual(formatCents(100), '$1.00');
});

test('toCents reads amounts without floating point', () => {
  assert.strictEqual(toCents('12.34'), 1234);
  assert.strictEqual(toCents('$0.1'), 10);
  assert.strictEqual(toCents('7'), 700);
  assert.throws(() => toCents('1.234'));
});
