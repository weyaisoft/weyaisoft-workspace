'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { importLegacy } = require('../src/legacy/importer');

test('importLegacy reads one record per line', () => {
  const out = importLegacy('03/02/2021|ACME|1500');
  assert.strictEqual(out.length, 1);
  assert.strictEqual(out[0].customer, 'ACME');
  assert.strictEqual(out[0].amountCents, 1500);
  assert.strictEqual(out[0].date.toISOString().slice(0, 10), '2021-02-03');
});
