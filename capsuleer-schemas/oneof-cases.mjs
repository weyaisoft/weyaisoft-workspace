// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039
// trace: REQ-0007 REQ-0010 REQ-0011 REQ-0012 REQ-0014 REQ-0024 REQ-0037 ARC-0009 IMP-0007 TST-0022
// Ticket 1606: how a schema checker picks the branch it names when a value matches no branch of a oneOf, as capc does
// since ticket 1584 (crates/capsule-compiler/src/schema.rs, intended_alternative). The intended branch is the one branch
// whose discriminating constants match the value: a const or single-value enum on a property, found through properties,
// $ref and allOf, ignoring a constant every branch shares and using only the shallowest paths that tell branches apart.
// With no such branch, or more than one, the checker keeps its fewest-errors choice and its report.
// app-image.test.mjs and renderer-props.test.mjs run these cases on their own checkers.
import assert from 'node:assert/strict'

const loose = (name, extra = {}) => ({ type: 'object', required: ['name'], properties: { name: { const: name } }, ...extra })
const strict = name => ({ type: 'object', additionalProperties: false, required: ['name'],
  properties: { name: name, n: { type: 'integer', maximum: 1 } } })
// The intended branch has more errors than another, so a fewest-errors choice names the other one.
const plain = { oneOf: [strict({ const: 'a' }), loose('b')] }
const tooMany = { name: 'a', n: 2, x: 1, y: 1 }

// [what it shows, schema, value, a reason the report must contain, a reason it must not]
export const intendedCases = [
  ['a const discriminator names its branch over one with fewer errors', plain, tooMany, '$.n: above 1', '$.name: must be "b"'],
  ['a single-value enum is a discriminator', { oneOf: [strict({ enum: ['a'] }), loose('b')] }, tooMany, '$.n: above 1', '$.name: must be "b"'],
  ['a branch reached through $ref keeps its discriminator',
    { $defs: { A: strict({ const: 'a' }) }, oneOf: [{ $ref: '#/$defs/A' }, loose('b')] }, tooMany, '$.n: above 1', '$.name: must be "b"'],
  ['a discriminator inside allOf counts',
    { oneOf: [{ type: 'object', additionalProperties: false, properties: { name: {}, n: { maximum: 1 } }, allOf: [{ required: ['name'], properties: { name: { const: 'a' } } }] }, loose('b')] },
    tooMany, '$.n: above 1', '$.name: must be "b"'],
  ['a nested discriminator such as op.name counts',
    { oneOf: [{ type: 'object', properties: { op: strict({ const: 'a' }) } }, { type: 'object', properties: { op: loose('b') } }] },
    { op: tooMany }, '$.op.n: above 1', '$.op.name: must be "b"'],
  ['a constant every branch shares is not a discriminator, so a deeper one decides',
    { oneOf: [{ type: 'object', properties: { schema: { const: 's@1' }, op: strict({ const: 'a' }) } },
      { type: 'object', properties: { schema: { const: 's@1' }, op: loose('b') } }] },
    { schema: 's@1', op: tooMany }, '$.op.n: above 1', '$.op.name: must be "b"'],
  ['the shallowest discriminator decides, not a deeper constant the value contradicts',
    { oneOf: [{ type: 'object', additionalProperties: false, required: ['name'],
      properties: { name: { const: 'a' }, inner: { properties: { kind: { const: 'x' } } }, n: { maximum: 1 } } },
    { type: 'object', required: ['name'], properties: { name: { const: 'b' }, inner: { properties: { kind: { const: 'y' } } } } }] },
    { name: 'a', inner: { kind: 'y' }, n: 2, x: 1 }, '$.inner.kind: must be "x"', '$.name: must be "b"'],
]

// [what it shows, schema, value, the whole report today's choice gives, which stays]
export const fallbackCases = [
  ['no branch\'s discriminator matches', plain, { name: 'c', n: 2, x: 1 }, '$: matches none of oneOf (closest: $.name: must be "b")'],
  ['the value has no discriminator', plain, { n: 2 }, '$: matches none of oneOf (closest: $: missing "name")'],
  ['the value is not an object', plain, 7, '$: matches none of oneOf (closest: $: expected object, got integer)'],
  ['two branches\' discriminators match',
    { oneOf: [{ ...loose('t'), additionalProperties: false, required: ['name', 'a'], properties: { name: { const: 't' }, a: {} } },
      { ...loose('t'), additionalProperties: false, required: ['name', 'b'], properties: { name: { const: 't' }, b: {} } }, loose('u')] },
    { name: 't' }, '$: matches none of oneOf (closest: $: missing "a")'],
  ['the branches have no discriminator', { oneOf: [{ type: 'string', maxLength: 2 }, { type: 'integer', maximum: 5 }] }, 'abc',
    '$: matches none of oneOf (closest: $: longer than 2)'],
  ['a value matching two branches', { oneOf: [loose('x'), { type: 'object' }] }, { name: 'x' }, '$: matches 2 of oneOf'],
]

// Additional port regressions: property refs, missing optional refs, JSON equality and distinct path segments.
intendedCases.push(
  ['a referenced property enum identifies its branch',
    { $defs: { Tag: { enum: ['a'] } }, oneOf: [strict({ $ref: '#/$defs/Tag' }), loose('b')] },
    tooMany, '$.n: above 1', '$.name: must be "b"'],
  ['an unresolved ref on an absent optional property supplies no discriminator',
    { oneOf: [{ ...strict({ const: 'a' }), properties: { ...strict({ const: 'a' }).properties, unused: { $ref: '#/$defs/Absent' } } }, loose('b')] },
    tooMany, '$.n: above 1', '$.name: must be "b"'],
  ['numeric aliases use JSON numeric equality', { oneOf: [strict({ enum: [1] }), loose('b')] },
    { ...tooMany, name: JSON.parse('1e0') }, '$.n: above 1', '$.name: must be "b"'],
  ['null is a matching constant rather than a missing property', { oneOf: [strict({ const: null }), loose('b')] },
    { ...tooMany, name: null }, '$.n: above 1', '$.name: must be "b"'],
  ['a dotted property name is distinct from a nested path',
    { oneOf: [{ type: 'object', additionalProperties: false, properties: { 'a.b': { const: 'flat' }, n: { maximum: 1 } } },
      { type: 'object', properties: { a: { properties: { b: { const: 'nested' } } } } }] },
    { 'a.b': 'flat', n: 2, a: { b: 'wrong' }, x: 1 }, '$.n: above 1', '$.a.b: must be "nested"'],
)
fallbackCases.push(
  ['data inside a multi-value enum branch does not identify an unknown op',
    { oneOf: [{ ...strict({ enum: ['a', 'c'] }), properties: { ...strict({ enum: ['a', 'c'] }).properties,
      value_type: { properties: { kind: { const: 'list' } } } } }, loose('b')] },
    { name: 'unknown', n: 2, x: 1, y: 1, value_type: { kind: 'list' } }, '$: matches none of oneOf (closest: $.name: must be "b")'],
)

// check(schema, value, path, base, errs) is the checker under test, validate.mjs's keyword subset.
export function assertIntendedBranches(check, checker) {
  const run = (schema, value) => { const errs = []; check(schema, value, '$', schema, errs); return errs }
  assert.deepEqual(run(plain, { name: 'a', n: 1 }), [], `${checker}: a value matching its branch is accepted`)
  for (const [shows, schema, value, want, not] of intendedCases) {
    const errs = run(schema, value)
    assert(errs.some(e => e.includes(want)), `${checker}: ${shows}: the report names "${want}"; got ${JSON.stringify(errs)}`)
    assert(!errs.some(e => e.includes(not)), `${checker}: ${shows}: the report doesn't name "${not}"; got ${JSON.stringify(errs)}`)
  }
  for (const [shows, schema, value, report] of fallbackCases)
    assert.deepEqual(run(schema, value), [report], `${checker}: ${shows}: keeps today's choice and report`)
  return intendedCases.length + fallbackCases.length + 1
}
