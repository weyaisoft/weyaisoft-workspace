// trace: BRN-0007 REQ-0007 REQ-0011 REQ-0012 REQ-0014 REQ-0024 REQ-0025 ARC-0011 ARC-0014 IMP-0009 IMP-0010 TST-0007
// trace: BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {tokenize, expand, shareDefaults, restoreDefaults, appImages, breakdown, bytes} from './image-size.mjs';

const directory = new URL('../../capsuleer-schemas/examples/app-image/valid/', import.meta.url);
let fixtures = 0;
for (const file of readdirSync(directory).filter(f => f.endsWith('.json'))) {
  const image = JSON.parse(readFileSync(new URL(file, directory)));
  for (const local of [false, true]) assert.deepEqual(expand(tokenize(image, local)), image);
  assert.deepEqual(restoreDefaults(shareDefaults(image)), image);
  assert.equal(Object.values(breakdown(image).exclusive_bytes).reduce((a, b) => a + b, 0), bytes(image));
  fixtures++;
}
const capsule = id => ({declaration: {id, revision: 1, type: {id: 'app', version: 1},
  text: {description: 'x.a', title_key: 'same'}, values: {literal: {$relative: [0, []]}}},
  source: {capsule: id, path: ''}, ports: [], settings: {setting: {layers: {
    catalogue_default: {value: 1}, type_default: {empty: true}, own: {value: {capsule: 'x.a', path: ''}}
  }}}});
const image = {capsules: {'x.a': capsule('x.a'), 'y.a': capsule('y.a')}, programs: {}, scripts: {}, machines: {}, text: {}};
// A graph's state name can equal a JSON field name; it must not hide references.
for (const id of Object.keys(image.capsules)) image.machines[id] = {states: {value: {source: {capsule: id, path: '/machine/states/0'}}}};
assert.equal(Object.keys(tokenize(image, false).bodies).length, 2);
const packed = tokenize(image, true);
assert.equal(Object.keys(packed.bodies).length, 1, 'self source references become identical, prose/data stay literal');
assert.deepEqual(expand(packed), image);
image.capsules['x.a'].declaration.home = {capsule: 'y.a', host: 'children'};
for (const app of appImages(image)) assert.equal(Object.keys(app.image.capsules).length, 2, 'home ownership closure in both directions');
const namedValue = {capsules: {value: capsule('value')}, programs: {}, scripts: {}, machines: {}, text: {}};
const ordinaryName = {...namedValue, capsules: {other: capsule('other')}};
assert.equal(breakdown(namedValue).source_entries, breakdown(ordinaryName).source_entries, 'capsule id value does not hide source entries');
console.log(`Image analysis: ${fixtures} fixture round trips, positive body pooling, literal-data preservation, app closure and byte reconciliation passed.`);
