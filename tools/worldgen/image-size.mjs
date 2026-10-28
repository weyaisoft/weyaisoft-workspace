// trace: BRN-0007 REQ-0024 REQ-0025 ARC-0011 ARC-0014 IMP-0009 IMP-0010
// trace: BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039
// Observational format experiments. These objects are not app-image@1 replacements.
import {readFileSync, writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {gzipSync, brotliCompressSync, constants} from 'node:zlib';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
import {canonical} from '../../capsuleer-schemas/validate.mjs';

const clone = structuredClone;
const graphs = ['programs', 'scripts', 'machines'];
const defaults = ['catalogue_default', 'type_default'];
const esc = s => s.replaceAll('~', '~0').replaceAll('/', '~1');
const parts = p => p.split('/').slice(1).map(s => s.replaceAll('~1', '/').replaceAll('~0', '~'));
function at(object, path) { return parts(path).reduce((v, k) => v?.[k], object); }
function put(object, path, value) {
  const keys = parts(path), key = keys.pop();
  keys.reduce((v, k) => v[k], object)[key] = value;
}
export const encode = value => canonical(value) + '\n';
export const bytes = value => Buffer.byteLength(encode(value));
const sha = value => createHash('sha256').update(value).digest('hex');
const relative = value => value && typeof value === 'object' && Array.isArray(value.$relative);

// Only semantic reference sites, never arbitrary strings or user values. Compiled
// pins supply the typed declaration/value references that cannot be found by shape.
export function referencePaths(body) {
  const found = new Set();
  const add = p => { const v = at(body, p); if (typeof v === 'string' || relative(v)) found.add(p); };
  function compiled(v, path = '') {
    if (!v || typeof v !== 'object') return;
    if ((typeof v.capsule === 'string' || relative(v.capsule)) &&
        (Number.isInteger(v.revision) || typeof v.path === 'string')) add(path + '/capsule');
    for (const [key, child] of Object.entries(v)) {
      if (path === '/capsule' && ['declaration', 'text'].includes(key)) continue;
      if (/^\/capsule\/settings\/[^/]+\/layers\/[^/]+$/.test(path) && key === 'value') continue;
      compiled(child, path + '/' + esc(key));
    }
  }
  compiled(body);
  const d = body.capsule.declaration, root = '/capsule/declaration';
  for (const p of ['/family/of', '/verdict/capsule', '/finally']) add(root + p);
  for (const [i] of (d.wires || []).entries()) for (const end of ['from', 'to']) add(`${root}/wires/${i}/${end}/capsule`);
  for (const [i] of (d.flow || []).entries()) for (const end of ['from', 'to']) add(`${root}/flow/${i}/${end}`);
  for (const [i, state] of (d.machine?.states || []).entries()) for (const kind of ['entry', 'exit'])
    for (const [j] of (state[kind] || []).entries()) add(`${root}/machine/states/${i}/${kind}/${j}`);
  for (const [i] of (d.machine?.transitions || []).entries()) add(`${root}/machine/transitions/${i}/guard/capsule`);
  for (const kind of ['trace', 'test']) {
    const v = d[kind]; if (!v) continue;
    const p = root + '/' + kind;
    add(p + '/target/capsule');
    for (const key of ['access', 'steps', 'bindings', 'triggers']) for (const [i] of (v[key] || []).entries()) {
      add(`${p}/${key}/${i}/capsule`); if (key === 'access') add(`${p}/${key}/${i}`);
    }
    for (const [i] of (v.expect?.exits || []).entries()) add(`${p}/expect/exits/${i}/capsule`);
    for (const [i] of (v.effects?.responses || []).entries()) add(`${p}/effects/responses/${i}/capsule`);
    for (const [i, step] of (v.steps || []).entries()) for (const dir of ['inputs', 'outputs'])
      for (const port of Object.keys(step[dir] || {})) for (const key of ['source', 'handle'])
        add(`${p}/steps/${i}/${dir}/${esc(port)}/${key}/capsule`);
  }
  for (const p of Object.keys(body.capsule.pins || {})) {
    add('/capsule' + p);
    const k = parts(p);
    if (k[0] === 'declaration' && k[1] === 'values')
      add('/capsule/settings/' + esc(k[2]) + '/layers/own/value' + k.slice(3).map(x => '/' + esc(x)).join(''));
  }
  return [...found];
}
function bodyFor(image, id) {
  return {capsule: clone(image.capsules[id]), graphs: Object.fromEntries(graphs.filter(g => image[g]?.[id]).map(g => [g, clone(image[g][id])]))};
}
function makeRelative(id, target) {
  const own = id.split('.'), to = target.split('.'); let common = 0;
  while (common < own.length && common < to.length && own[common] === to[common]) common++;
  return {$relative: [own.length - common, to.slice(common)]};
}
function absolute(id, marker) {
  const [up, suffix] = marker.$relative;
  return [...id.split('.').slice(0, id.split('.').length - up), ...suffix].join('.');
}
export function tokenize(image, local = false) {
  const result = clone(image); delete result.capsules;
  for (const g of graphs) delete result[g];
  result.instances = []; result.bodies = {};
  const encodings = new Map();
  for (const id of Object.keys(image.capsules)) {
    const body = bodyFor(image, id), location = {};
    delete body.capsule.declaration.id;
    for (const [key, object] of [['declared_home', body.capsule.declaration], ['compiled_home', body.capsule]]) {
      if (Object.hasOwn(object, 'home')) { location[key] = object.home; delete object.home; }
    }
    if (local) for (const p of referencePaths(body)) {
      const target = at(body, p);
      if (typeof target === 'string' && Object.hasOwn(image.capsules, target)) put(body, p, makeRelative(id, target));
    }
    const encoded = canonical(body), token = sha(encoded);
    if (encodings.has(token)) assert.equal(encodings.get(token), encoded, 'hash collision');
    else { encodings.set(token, encoded); result.bodies[token] = body; }
    result.instances.push({id, location, token});
  }
  return result;
}
export function expand(packed) {
  const image = clone(packed); delete image.instances; delete image.bodies;
  image.capsules = {}; for (const g of graphs) image[g] = {};
  for (const {id, location, token} of packed.instances) {
    const body = clone(packed.bodies[token]);
    for (const p of referencePaths(body)) if (relative(at(body, p))) put(body, p, absolute(id, at(body, p)));
    body.capsule.declaration.id = id;
    if (Object.hasOwn(location, 'declared_home')) body.capsule.declaration.home = location.declared_home;
    if (Object.hasOwn(location, 'compiled_home')) body.capsule.home = location.compiled_home;
    image.capsules[id] = body.capsule;
    for (const [g, value] of Object.entries(body.graphs)) image[g][id] = value;
  }
  return image;
}
export function shareDefaults(image) {
  const out = clone(image); out.defaults = {};
  for (const c of Object.values(out.capsules)) {
    const type = canonical(c.declaration.type), pool = out.defaults[type] ||= {};
    for (const [key, setting] of Object.entries(c.settings || {})) if (setting.layers) {
      const layers = Object.fromEntries(defaults.map(k => [k, setting.layers[k]]));
      if (pool[key]) assert.deepEqual(pool[key], layers, 'same type must have same default layers');
      else pool[key] = layers;
      for (const k of defaults) delete setting.layers[k];
    }
  }
  return out;
}
export function restoreDefaults(image) {
  const out = clone(image); delete out.defaults;
  for (const c of Object.values(out.capsules)) for (const [key, s] of Object.entries(c.settings || {}))
    if (s.layers) Object.assign(s.layers, clone(image.defaults[canonical(c.declaration.type)][key]));
  return out;
}

export function appImages(image) {
  const ids = Object.keys(image.capsules), edges = new Map(ids.map(id => [id, new Set()]));
  for (const id of ids) {
    const body = bodyFor(image, id);
    for (const p of referencePaths(body)) {
      const target = at(body, p); if (edges.has(target)) edges.get(id).add(target);
    }
    const home = image.capsules[id].declaration.home?.capsule;
    if (edges.has(home)) { edges.get(home).add(id); edges.get(id).add(home); }
  }
  const roots = ids.filter(id => image.capsules[id].declaration.type.id === 'app');
  return roots.map(root => {
    const seen = new Set([root]), queue = [root];
    for (let i = 0; i < queue.length; i++) for (const target of edges.get(queue[i]))
      if (!seen.has(target)) { seen.add(target); queue.push(target); }
    const out = clone(image);
    out.capsules = Object.fromEntries([...seen].sort().map(id => [id, image.capsules[id]]));
    for (const g of graphs) out[g] = Object.fromEntries(Object.entries(image[g]).filter(([id]) => seen.has(id)));
    const strings = new Set();
    function scan(v) { if (typeof v === 'string') strings.add(v); else if (v && typeof v === 'object') Object.values(v).forEach(scan); }
    scan(out.capsules); for (const g of graphs) scan(out[g]);
    out.text = Object.fromEntries(Object.entries(image.text).map(([locale, entries]) =>
      [locale, Object.fromEntries(Object.entries(entries).filter(([key]) => strings.has(key)))]));
    return {root, image: out};
  });
}

// Allocate UTF-8 JSON bytes, including keys and separators, exactly once. Source
// entries take precedence over their containing section; declarations/data do not.
export function breakdown(image) {
  const rows = {}, add = (key, n) => { rows[key] = (rows[key] || 0) + n; };
  let sources = 0;
  function category(path, value, inherited) {
    if (inherited === 'source_map') return inherited;
    const data = path[0] === 'capsules' && (path[2] === 'declaration' ||
      (path[2] === 'settings' && path[4] === 'layers' && path[6] === 'value'));
    if (!data && path.at(-1) === 'source' && value && typeof value.path === 'string' &&
        ['capsule', 'type', 'catalogue', 'package', 'text'].some(k => typeof value[k] === 'string')) {
      sources++; return 'source_map';
    }
    if (path[0] === 'capsules' && path.length >= 3) {
      if (path[2] === 'declaration') return 'declarations';
      if (path[2] === 'ports') return 'compiled_ports';
      if (path[2] === 'pins') return 'residual_pins';
      if (['home', 'family'].includes(path[2])) return 'home_and_family';
      if (path[2] === 'settings') return path[4] === 'layers' && path.length >= 6 ? 'layer_' + path[5] : 'setting_policy_and_framing';
    }
    if (path[0] === 'capsules') return 'other_compiled_and_capsule_framing';
    if (graphs.includes(path[0])) return path[0] === 'machines' ? 'machines' : path[0].slice(0, -1) + '_graphs';
    if (path[0] === 'text') return 'text_table';
    return 'image_framing_and_versions';
  }
  function walk(v, path = [], inherited) {
    const cat = category(path, v, inherited);
    if (v === null || typeof v !== 'object') { add(cat, Buffer.byteLength(canonical(v))); return; }
    add(cat, 2);
    for (const [i, [key, child]] of Object.entries(v).entries()) {
      const next = [...path, key], childCat = category(next, child, cat);
      add(childCat, (i ? 1 : 0) + (Array.isArray(v) ? 0 : Buffer.byteLength(JSON.stringify(key)) + 1));
      // Avoid counting a source entry twice while assigning its key and contents.
      walk(child, next, childCat);
    }
  }
  walk(image); add('image_framing_and_versions', 1);
  assert.equal(Object.values(rows).reduce((a, b) => a + b, 0), bytes(image));
  return {exclusive_bytes: rows, source_entries: sources};
}
const compressed = value => {
  const buffer = Buffer.from(encode(value));
  return {bytes: buffer.length, gzip: gzipSync(buffer, {level: 6}).length,
    brotli: brotliCompressSync(buffer, {params: {[constants.BROTLI_PARAM_QUALITY]: 5}}).length};
};
export function analyze(image, raw) {
  assert.equal(raw.toString('utf8'), encode(image), 'input must be canonical image JSON with LF');
  const a = shareDefaults(image); assert.deepEqual(restoreDefaults(a), image);
  const summary = (value, compress = false) => ({...(compress ? compressed(value) : {bytes: bytes(value)}),
    distinct_bodies: value.bodies ? Object.keys(value.bodies).length : Object.keys(value.capsules).length});
  const variants = {current: summary(image, true), a: summary(a)};
  for (const [key, local] of [['b_absolute', false], ['b_relative', true]]) {
    const packed = tokenize(image, local); assert.deepEqual(expand(packed), image);
    variants[key] = summary(packed);
  }
  const whole = tokenize(a, true); assert.deepEqual(restoreDefaults(expand(whole)), image);
  variants.ab_world = summary(whole, true);
  const apps = appImages(image), union = new Set(), perApp = [];
  for (const {root, image: app} of apps) {
    Object.keys(app.capsules).forEach(id => union.add(id));
    const packed = tokenize(shareDefaults(app), true);
    assert.deepEqual(restoreDefaults(expand(packed)), app);
    perApp.push({root, capsules: Object.keys(app.capsules).length, c: summary(app), d: summary(packed, true)});
  }
  assert.ok(perApp.length, 'world has no app roots');
  const largest = perApp.reduce((a, b) => a.d.bytes > b.d.bytes ? a : b);
  const largestImage = apps.find(a => a.root === largest.root).image;
  const result = {input_sha256: sha(raw), capsules: Object.keys(image.capsules).length,
    ...breakdown(image), variants, apps: {count: apps.length, union_capsules: union.size,
      outside_capsules: Object.keys(image.capsules).length - union.size, per_app: perApp,
      sum_c_bytes: perApp.reduce((n, a) => n + a.c.bytes, 0), sum_d_bytes: perApp.reduce((n, a) => n + a.d.bytes, 0),
      sum_d_gzip: perApp.reduce((n, a) => n + a.d.gzip, 0), sum_d_brotli: perApp.reduce((n, a) => n + a.d.brotli, 0),
      largest: {...largest, d: {...largest.d, ...compressed(tokenize(shareDefaults(largestImage), true))}}}};
  return result;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 4, 'usage: node image-size.mjs image.json results.json');
  const raw = readFileSync(process.argv[2]), result = analyze(JSON.parse(raw), raw);
  writeFileSync(process.argv[3], JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify({capsules: result.capsules, variants: result.variants, apps: result.apps.count, largest: result.apps.largest}));
}
